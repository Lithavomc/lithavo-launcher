//! Statistiques de jeu : journal des sessions (une ligne JSON par partie) et statistiques des mondes lues dans les
//! fichiers du jeu. Tout reste sur ce PC.
use anyhow::Result;
use chrono::{Datelike, Local, NaiveDate, TimeZone, Timelike};
use serde_json::{json, Value};
use std::collections::HashMap;

use crate::util::*;

#[derive(Clone, Debug)]
pub struct SessionLine {
    /// instance
    pub i: String,
    /// nom de l'instance au moment de la partie
    pub n: String,
    /// début (ms)
    pub s: f64,
    /// durée (s)
    pub d: f64,
    pub c: bool,
    /// serveur rejoint directement
    pub v: Option<String>,
}

fn sessions_file() -> std::path::PathBuf {
    p::root().join("stats").join("sessions.jsonl")
}

pub async fn record_session(s: Value) -> Result<()> {
    let duration = s["duration"].as_f64().unwrap_or(0.0);
    if duration <= 0.0 {
        return Ok(());
    }
    let mut line = json!({ "i": s["instanceId"], "n": s["name"], "s": s["start"], "d": duration.round() as i64 });
    if truthy(&s["crashed"]) {
        line["c"] = json!(true);
    }
    if let Some(v) = s["server"].as_str().filter(|x| !x.is_empty()) {
        line["v"] = json!(v);
    }
    let f = sessions_file();
    ensure_dir(f.parent().unwrap()).await?;
    use tokio::io::AsyncWriteExt;
    let mut h = tokio::fs::OpenOptions::new().create(true).append(true).open(&f).await?;
    h.write_all(format!("{line}\n").as_bytes()).await?;
    Ok(())
}

pub async fn read_sessions() -> Vec<SessionLine> {
    let txt = tokio::fs::read(sessions_file()).await.map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
    let mut out = vec![];
    for l in txt.split('\n') {
        if l.trim().is_empty() {
            continue;
        }
        let Ok(j) = serde_json::from_str::<Value>(l) else { continue };
        let (Some(i), Some(s), Some(d)) = (j["i"].as_str(), j["s"].as_f64(), j["d"].as_f64()) else { continue };
        out.push(SessionLine { i: i.into(), n: vstr(&j["n"]), s, d, c: truthy(&j["c"]), v: j["v"].as_str().filter(|x| !x.is_empty()).map(String::from) });
    }
    out.sort_by(|a, b| a.s.partial_cmp(&b.s).unwrap_or(std::cmp::Ordering::Equal));
    out
}

// ------------------------------------------------------------------ dates locales (comme `Date` en JavaScript)

pub fn local(t: f64) -> chrono::DateTime<Local> {
    Local.timestamp_millis_opt(t as i64).single().unwrap_or_else(Local::now)
}

fn at_local(d: NaiveDate, h: u32) -> f64 {
    let ndt = d.and_hms_opt(h, 0, 0).unwrap();
    match Local.from_local_datetime(&ndt) {
        chrono::LocalResult::Single(x) => x.timestamp_millis() as f64,
        chrono::LocalResult::Ambiguous(a, _) => a.timestamp_millis() as f64,
        // heure inexistante (passage à l'heure d'été) : comme JavaScript, on avance d'une heure
        chrono::LocalResult::None => Local.from_local_datetime(&(ndt + chrono::Duration::hours(1))).earliest().map(|x| x.timestamp_millis() as f64).unwrap_or(0.0),
    }
}

pub fn day_key(t: f64) -> String {
    let d = local(t);
    format!("{:04}-{:02}-{:02}", d.year(), d.month(), d.day())
}

pub fn date_of(key: &str) -> NaiveDate {
    NaiveDate::parse_from_str(key, "%Y-%m-%d").unwrap_or_else(|_| Local::now().date_naive())
}

pub fn start_of_day(t: f64) -> f64 {
    at_local(local(t).date_naive(), 0)
}

/// minuit suivant (heure locale)
pub fn next_midnight(t: f64) -> f64 {
    at_local(local(t).date_naive() + chrono::Duration::days(1), 0)
}

pub fn noon_of(key: &str) -> f64 {
    at_local(date_of(key), 12)
}

pub fn midnight_of(d: NaiveDate) -> f64 {
    at_local(d, 0)
}

pub fn hour_of(t: f64) -> u32 {
    local(t).hour()
}

/// Répartit chaque session sur les jours qu'elle couvre.
fn per_day(sessions: &[SessionLine]) -> HashMap<String, f64> {
    let mut map = HashMap::new();
    for s in sessions {
        let mut t = s.s;
        let end = s.s + s.d * 1000.0;
        while t < end {
            let next = end.min(start_of_day(t) + 86400e3);
            *map.entry(day_key(t)).or_insert(0.0) += (next - t) / 1000.0;
            t = next;
        }
    }
    map
}

// ------------------------------------------------------------------ mondes

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.0)
}

/// Lit un fichier stats/<uuid>.json (format 1.13+ ou ancien format « stat.xxx »). (ticks, morts, mobs, cm, blocs)
pub fn parse_world_stats(j: &Value) -> (f64, f64, f64, f64, f64) {
    let custom = &j["stats"]["minecraft:custom"];
    if custom.is_object() {
        let mut cm = 0.0;
        for (k, v) in custom.as_object().unwrap() {
            if k.ends_with("_one_cm") && v.is_number() {
                cm += num(v);
            }
        }
        let ticks = custom.get("minecraft:play_time").or_else(|| custom.get("minecraft:play_one_minute")).map(num).unwrap_or(0.0);
        let mined: f64 = j["stats"]["minecraft:mined"].as_object().map(|o| o.values().map(num).sum()).unwrap_or(0.0);
        return (ticks, num(&custom["minecraft:deaths"]), num(&custom["minecraft:mob_kills"]), cm, mined);
    }
    let (mut cm, mut mined) = (0.0, 0.0);
    let re = regex::Regex::new(r"^stat\.\w+OneCm$").unwrap();
    if let Some(o) = j.as_object() {
        for (k, v) in o {
            if !v.is_number() {
                continue;
            }
            if re.is_match(k) {
                cm += num(v);
            }
            if k.starts_with("stat.mineBlock.") {
                mined += num(v);
            }
        }
    }
    (num(&j["stat.playOneMinute"]), num(&j["stat.deaths"]), num(&j["stat.mobKills"]), cm, mined)
}

async fn world_stats(instances: &[Value]) -> Vec<Value> {
    let mut out = vec![];
    for inst in instances {
        let id = vstr(&inst["id"]);
        let saves = crate::instances::game_dir_of(&id).join("saves");
        let Ok(mut rd) = tokio::fs::read_dir(&saves).await else { continue };
        while let Ok(Some(w)) = rd.next_entry().await {
            if !w.file_type().await.map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let dir = w.path();
            let Ok(mut sd) = tokio::fs::read_dir(dir.join("stats")).await else { continue };
            let mut sum = (0.0, 0.0, 0.0, 0.0, 0.0);
            let mut any = false;
            while let Ok(Some(f)) = sd.next_entry().await {
                if !f.file_name().to_string_lossy().ends_with(".json") {
                    continue;
                }
                any = true;
                if let Ok(j) = read_json::<Value>(&f.path()).await {
                    let s = parse_world_stats(&j);
                    sum.0 += s.0;
                    sum.1 += s.1;
                    sum.2 += s.2;
                    sum.3 += s.3;
                    sum.4 += s.4;
                }
            }
            if !any || sum.0 == 0.0 {
                continue;
            }
            let level = tokio::fs::metadata(dir.join("level.dat")).await.ok().map(|m| mtime_ms(&m));
            out.push(json!({
                "instanceId": id, "instanceName": inst["name"], "world": w.file_name().to_string_lossy(),
                "playTime": (sum.0 / 20.0).round(), "deaths": sum.1, "mobKills": sum.2,
                "distanceKm": (sum.3 / 1000.0).round() / 100.0, "blocksMined": sum.4, "lastPlayed": level,
            }));
        }
    }
    out.sort_by(|a, b| num(&b["playTime"]).partial_cmp(&num(&a["playTime"])).unwrap_or(std::cmp::Ordering::Equal));
    out
}

// ------------------------------------------------------------------ agrégats

pub async fn get_play_stats(days: u32) -> Value {
    let days = days.max(1);
    let sessions = read_sessions().await;
    let instances = crate::instances::list_instances().await;
    let worlds = world_stats(&instances).await;
    let now = now_ms() as f64;
    let from = start_of_day(now) - (days - 1) as f64 * 86400e3;
    let by_day = per_day(&sessions);
    let mut daily = vec![];
    for i in 0..days {
        // midi : insensible aux changements d'heure
        let t = from + i as f64 * 86400e3 + 3600e3 * 12.0;
        daily.push(json!({ "date": day_key(t), "seconds": by_day.get(&day_key(t)).copied().unwrap_or(0.0).round() }));
    }
    let recent: Vec<&SessionLine> = sessions.iter().filter(|s| s.s + s.d * 1000.0 >= from).collect();
    // Série de jours consécutifs avec au moins 5 minutes de jeu, jusqu'à aujourd'hui (ou hier)
    let mut streak = 0;
    let mut t = start_of_day(now) + 12.0 * 3600e3;
    if by_day.get(&day_key(t)).copied().unwrap_or(0.0) < 300.0 {
        t -= 86400e3;
    }
    while by_day.get(&day_key(t)).copied().unwrap_or(0.0) >= 300.0 {
        streak += 1;
        t -= 86400e3;
    }
    let mut by_hour = [0.0f64; 24];
    for s in &recent {
        by_hour[hour_of(s.s) as usize] += s.d;
    }
    let favorite = if recent.is_empty() {
        Value::Null
    } else {
        let max = by_hour.iter().cloned().fold(f64::MIN, f64::max);
        json!(by_hour.iter().position(|h| *h == max).unwrap_or(0))
    };
    let longest = sessions.iter().fold(None::<&SessionLine>, |best, s| match best {
        Some(b) if s.d <= b.d => Some(b),
        _ => Some(s),
    });
    let mut insts: Vec<&Value> = instances.iter().filter(|i| num(&i["playTime"]) > 0.0).collect();
    insts.sort_by(|a, b| num(&b["playTime"]).partial_cmp(&num(&a["playTime"])).unwrap_or(std::cmp::Ordering::Equal));
    let recent_time: f64 = daily.iter().map(|d| num(&d["seconds"])).sum();
    json!({
        "since": sessions.first().map(|s| s.s),
        "totalPlayTime": instances.iter().map(|i| num(&i["playTime"])).sum::<f64>(),
        "totalLaunches": instances.iter().map(|i| num(&i["launchCount"])).sum::<f64>(),
        "sessions": sessions.len(),
        "recentSessions": recent.len(),
        "recentPlayTime": recent_time,
        "averageSession": if recent.is_empty() { 0.0 } else { (recent.iter().map(|s| s.d).sum::<f64>() / recent.len() as f64).round() },
        "longestSession": longest.map(|s| json!({ "seconds": s.d, "name": s.n, "date": s.s })),
        "crashes": recent.iter().filter(|s| s.c).count(),
        "streak": streak,
        "favoriteHour": favorite,
        "daily": daily,
        "instances": insts.iter().map(|i| json!({ "id": i["id"], "name": i["name"], "playTime": i["playTime"], "launches": num(&i["launchCount"]), "lastPlayed": i["lastPlayed"], "loader": i["loader"], "gameVersion": i["gameVersion"] })).collect::<Vec<_>>(),
        "worlds": worlds,
        "recent": sessions.iter().rev().take(12).map(|s| json!({ "instanceId": s.i, "name": s.n, "start": s.s, "duration": s.d, "crashed": s.c, "server": s.v })).collect::<Vec<_>>(),
    })
}
