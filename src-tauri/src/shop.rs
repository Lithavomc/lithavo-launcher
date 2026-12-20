//! Boutique Lithavo (farm2win) : le solde d'éclats est recalculé à partir du journal des parties et des défis ; seuls
//! les achats sont enregistrés (shop.json). Rien ne s'achète avec de l'argent réel et rien ne quitte ce PC.
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::sync::Mutex;

use crate::data::{item_by_id, SHOP};
use crate::playstats::{date_of, day_key, midnight_of, next_midnight, noon_of, read_sessions, start_of_day, SessionLine};
use crate::role_state::role_of;
use crate::shared::{catalog, daily_bonus, economy, featured_price, item_id_of, pick_featured, price_of, role_items};
use crate::tr;
use crate::util::*;

#[derive(Clone, Debug)]
struct Purchase {
    id: String,
    price: f64,
    at: f64,
}

#[derive(Clone, Debug)]
struct Extra {
    amount: f64,
    at: f64,
    from: String,
}

#[derive(Clone, Debug)]
struct ShopFile {
    created: f64,
    gifts: Vec<String>,
    purchases: Vec<Purchase>,
    extras: Vec<Extra>,
    beta_weeks: Vec<String>,
}

impl ShopFile {
    fn to_json(&self) -> Value {
        let mut v = json!({
            "version": 1, "created": self.created, "gifts": self.gifts,
            "purchases": self.purchases.iter().map(|p| json!({ "id": p.id, "price": p.price, "at": p.at })).collect::<Vec<_>>(),
        });
        if !self.extras.is_empty() {
            v["extras"] = json!(self.extras.iter().map(|x| json!({ "kind": "partner-code", "amount": x.amount, "at": x.at, "from": x.from })).collect::<Vec<_>>());
        }
        if !self.beta_weeks.is_empty() {
            v["betaWeeks"] = json!(self.beta_weeks);
        }
        v
    }
}

fn file() -> std::path::PathBuf {
    p::root().join("shop.json")
}

static CACHE: Mutex<Option<ShopFile>> = Mutex::new(None);

fn finite(v: &Value) -> Option<f64> {
    v.as_f64().filter(|x| x.is_finite())
}

async fn read_or_create() -> Result<ShopFile> {
    match tokio::fs::read(file()).await {
        Ok(bytes) => {
            if let Ok(j) = serde_json::from_slice::<Value>(strip_bom_bytes(&bytes)) {
                let arr = |k: &str| j[k].as_array().cloned().unwrap_or_default();
                let re = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap();
                return Ok(ShopFile {
                    created: finite(&j["created"]).filter(|x| *x != 0.0).unwrap_or(now_ms() as f64),
                    gifts: arr("gifts").iter().filter_map(|x| x.as_str()).filter(|id| item_by_id(id).is_some()).map(String::from).collect(),
                    purchases: arr("purchases")
                        .iter()
                        .filter_map(|p| {
                            let id = p["id"].as_str()?;
                            item_by_id(id)?;
                            let price = finite(&p["price"]).filter(|x| *x >= 0.0)?;
                            let at = finite(&p["at"])?;
                            Some(Purchase { id: id.into(), price, at })
                        })
                        .collect(),
                    extras: arr("extras")
                        .iter()
                        .filter_map(|x| {
                            if x["kind"] != "partner-code" {
                                return None;
                            }
                            let amount = finite(&x["amount"]).filter(|a| *a >= 0.0 && *a <= 10_000.0)?;
                            Some(Extra { amount, at: finite(&x["at"])?, from: x["from"].as_str().unwrap_or("").chars().take(48).collect() })
                        })
                        .collect(),
                    beta_weeks: arr("betaWeeks").iter().filter_map(|w| w.as_str()).filter(|w| re.is_match(w)).map(String::from).collect(),
                });
            }
            // fichier illisible : gardé à côté pour pouvoir le récupérer, registre recréé
            let _ = tokio::fs::rename(file(), format!("{}.illisible-{}", file().to_string_lossy(), now_ms())).await;
        }
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
        Err(_) => {}
    }
    // ouverture de la boutique : ce qui était déjà équipé reste acquis
    let c = crate::settings::get()["cosmetics"].clone();
    let gifts: Vec<String> = c
        .as_object()
        .map(|o| {
            o.iter()
                .filter_map(|(slot, v)| item_id_of(slot, v))
                .filter(|id| item_by_id(id).map(|i| !truthy(&i["free"])).unwrap_or(false))
                .collect()
        })
        .unwrap_or_default();
    let f = ShopFile { created: now_ms() as f64, gifts, purchases: vec![], extras: vec![], beta_weeks: vec![] };
    write_json(&file(), &f.to_json(), true).await?;
    Ok(f)
}

fn strip_bom_bytes(b: &[u8]) -> &[u8] {
    b.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(b)
}

async fn load() -> Result<ShopFile> {
    if let Some(f) = CACHE.lock().unwrap().clone() {
        return Ok(f);
    }
    let lock = key_lock("shop:load");
    let _g = lock.lock().await;
    if let Some(f) = CACHE.lock().unwrap().clone() {
        return Ok(f);
    }
    let f = read_or_create().await?;
    *CACHE.lock().unwrap() = Some(f.clone());
    Ok(f)
}

/// Objets possédés ; avec ceux du rôle Lithavo du compte actif, sauf pour les succès (qui ne comptent que la boutique).
fn owned_of(f: &ShopFile, with_role: bool) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let mut seen = HashSet::new();
    let mut push = |id: String| {
        if seen.insert(id.clone()) {
            out.push(id);
        }
    };
    for i in catalog() {
        if truthy(&i["free"]) {
            push(vstr(&i["id"]));
        }
    }
    for g in &f.gifts {
        push(g.clone());
    }
    for p in &f.purchases {
        push(p.id.clone());
    }
    if with_role {
        for i in role_items(&role_of(None).role) {
            push(vstr(&i["id"]));
        }
    }
    out
}

/// Objets débloqués (offerts, acquis à l'ouverture de la boutique, achetés).
pub async fn owned_items() -> HashSet<String> {
    match load().await {
        Ok(f) => owned_of(&f, true).into_iter().collect(),
        Err(_) => HashSet::new(),
    }
}

// ------------------------------------------------------------------ défis de la semaine

const WEEKLY_START: &str = "2026-12-14";
const WEEKLY_BONUS: f64 = 250.0;
const TIERS: [&str; 3] = ["easy", "medium", "hard"];

fn reward(tier: &str) -> f64 {
    match tier {
        "easy" => 150.0,
        "medium" => 300.0,
        "hard" => 600.0,
        _ => 400.0,
    }
}

type Goals = &'static [(&'static str, f64)];
/// Groupes de défis : en ajouter un avec sa semaine de départ, sans toucher aux anciens (le solde est recalculé).
const POOLS: &[(&str, [Goals; 3])] = &[(
    WEEKLY_START,
    [
        &[("days", 2.0), ("hours", 1.0), ("sessions", 3.0), ("unlock", 1.0), ("weekend", 0.5)],
        &[("days", 4.0), ("hours", 4.0), ("instances", 2.0), ("longest", 1.5), ("servers", 2.0)],
        &[("days", 6.0), ("hours", 10.0), ("longest", 3.0), ("weekend", 4.0)],
    ],
)];
const BETA_GOALS: Goals = &[("instances", 3.0), ("servers", 3.0), ("sessions", 6.0), ("longest", 2.0), ("days", 5.0)];

fn challenge(id: String, kind: &str, tier: &str, goal: f64) -> Value {
    json!({ "id": id, "kind": kind, "tier": tier, "goal": goal, "reward": reward(tier) })
}

/// Défis de la semaine : tirage déterministe, trois sortes différentes.
pub fn weekly_challenges(week: &str) -> Vec<Value> {
    let Some((_, goals)) = POOLS.iter().rev().find(|(from, _)| *from <= week) else { return vec![] };
    let mut h: u32 = 2166136261;
    for ch in week.encode_utf16() {
        h = (h ^ ch as u32).wrapping_mul(16777619);
    }
    let mut rand = || {
        h = (h ^ (h >> 15)).wrapping_mul(2246822507);
        h = (h ^ (h >> 13)).wrapping_mul(3266489909);
        h ^= h >> 16;
        h as f64 / 4294967296.0
    };
    let mut used: Vec<&str> = vec![];
    TIERS
        .iter()
        .enumerate()
        .map(|(i, tier)| {
            let choice: Vec<&(&str, f64)> = goals[i].iter().filter(|(k, _)| !used.contains(k)).collect();
            let (kind, goal) = *choice[(rand() * choice.len() as f64).floor() as usize];
            used.push(kind);
            challenge(format!("{week}:{tier}"), kind, tier, goal)
        })
        .collect()
}

pub fn beta_challenge(week: &str) -> Value {
    let mut h: u64 = 0;
    for ch in week.encode_utf16() {
        h = (h * 31 + ch as u64) % 4294967296;
    }
    let used: Vec<String> = weekly_challenges(week).iter().map(|c| vstr(&c["kind"])).collect();
    let pool: Vec<&(&str, f64)> = BETA_GOALS.iter().filter(|(k, _)| !used.iter().any(|u| u == k)).collect();
    let (kind, goal) = *pool[(h % pool.len() as u64) as usize];
    challenge(format!("{week}:beta"), kind, "beta", goal)
}

/// Lundi (AAAA-MM-JJ, heure locale) de la semaine qui contient cet instant.
pub fn week_of(t: f64) -> String {
    use chrono::Datelike;
    let d = crate::playstats::local(t).date_naive();
    let monday = d - chrono::Duration::days(d.weekday().num_days_from_monday() as i64);
    monday.format("%Y-%m-%d").to_string()
}

/// Bornes d'une semaine, justes aussi les semaines de changement d'heure.
pub fn week_range(week: &str) -> (f64, f64, Vec<String>) {
    let d = date_of(week);
    let days = (0..7).map(|i| (d + chrono::Duration::days(i)).format("%Y-%m-%d").to_string()).collect();
    (midnight_of(d), midnight_of(d + chrono::Duration::days(7)), days)
}

/// Semaines avec des défis, de la première (ou de `from`) à celle qui contient `now`.
pub fn weeks_until(now: f64, from: &str) -> Vec<String> {
    let last = week_of(now);
    let mut out = vec![];
    let mut d = date_of(if from > WEEKLY_START { from } else { WEEKLY_START });
    loop {
        let k = d.format("%Y-%m-%d").to_string();
        if k > last {
            break;
        }
        out.push(k);
        d += chrono::Duration::days(7);
    }
    out
}

// ------------------------------------------------------------------ calcul du solde

/// Temps de jeu compté : chevauchements fusionnés (deux jeux ouverts ne comptent qu'une fois).
fn play_intervals(sessions: &[&SessionLine], now: f64) -> Vec<(f64, f64)> {
    let mut iv: Vec<(f64, f64)> = sessions.iter().map(|s| (s.s, now.min(s.s + s.d * 1000.0))).filter(|(a, b)| b > a).collect();
    iv.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<(f64, f64)> = vec![];
    for (a, b) in iv {
        match out.last_mut() {
            Some(last) if a <= last.1 => last.1 = last.1.max(b),
            _ => out.push((a, b)),
        }
    }
    out
}

fn seconds_per_day(iv: &[(f64, f64)]) -> BTreeMap<String, f64> {
    let mut map = BTreeMap::new();
    for &(a, b) in iv {
        let mut t = a;
        while t < b {
            let next = b.min(next_midnight(t));
            *map.entry(day_key(t)).or_insert(0.0) += (next - t) / 1000.0;
            t = next;
        }
    }
    map
}

fn week_state(week: &str, counted: &[&SessionLine], per_day: &BTreeMap<String, f64>, f: &ShopFile, now: f64) -> (Value, f64) {
    let (start, end, days) = week_range(week);
    let in_week: Vec<&&SessionLine> = counted.iter().filter(|s| s.s >= start && s.s < end).collect();
    let seconds: Vec<f64> = days.iter().map(|d| per_day.get(d).copied().unwrap_or(0.0)).collect();
    let active = economy("activeDay");
    let progress = |kind: &str| -> f64 {
        match kind {
            "hours" => seconds.iter().sum::<f64>() / 3600.0,
            "days" => seconds.iter().filter(|s| **s >= active).count() as f64,
            "sessions" => in_week.iter().filter(|s| s.d >= active).count() as f64,
            "instances" => in_week.iter().map(|s| s.i.as_str()).collect::<HashSet<_>>().len() as f64,
            "longest" => in_week.iter().fold(0.0f64, |m, s| m.max(s.d)) / 3600.0,
            "servers" => in_week.iter().filter(|s| s.v.is_some() && s.d >= active).count() as f64,
            "weekend" => (seconds[5] + seconds[6]) / 3600.0,
            "unlock" => f.purchases.iter().filter(|p| p.at >= start && p.at < end).count() as f64,
            _ => 0.0,
        }
    };
    let state = |c: Value| -> Value {
        let goal = c["goal"].as_f64().unwrap_or(0.0);
        let pr = progress(c["kind"].as_str().unwrap_or(""));
        let mut v = c;
        v["progress"] = json!(goal.min(pr));
        v["done"] = json!(pr >= goal);
        v
    };
    let regular: Vec<Value> = weekly_challenges(week).into_iter().map(state).collect();
    let bonus_done = !regular.is_empty() && regular.iter().all(|i| truthy(&i["done"]));
    // Défi bêta en plus : la semaine en cours pour un rôle Lithavo, et les semaines où il a été réussi avec un rôle.
    let beta = (week == week_of(now) && !role_of(None).role.is_empty()) || f.beta_weeks.iter().any(|w| w == week);
    let mut items = regular;
    if beta {
        items.push(state(beta_challenge(week)));
    }
    let earned = items.iter().map(|i| if truthy(&i["done"]) { i["reward"].as_f64().unwrap_or(0.0) } else { 0.0 }).sum::<f64>() + if bonus_done { WEEKLY_BONUS } else { 0.0 };
    (json!({ "week": week, "until": end, "items": items, "bonus": WEEKLY_BONUS, "bonusDone": bonus_done }), earned)
}

fn compute(sessions: &[SessionLine], f: &ShopFile, now: f64) -> Value {
    let counted: Vec<&SessionLine> = sessions.iter().filter(|s| s.d >= economy("minSession") && s.s <= now).collect();
    let iv = play_intervals(&counted, now);
    let per_day = seconds_per_day(&iv);
    let today = day_key(now);
    let (cap, per_minute, active) = (economy("dailyCap"), economy("perMinute"), economy("activeDay"));
    let (mut play, mut bonus, mut streak, mut best) = (0.0, 0.0, 0i64, 0i64);
    let mut last_active = f64::NAN;
    let mut today_info = json!({ "seconds": 0, "play": 0, "cap": cap, "bonus": 0, "active": false });
    for (key, &sec) in &per_day {
        let earn = cap.min((sec / 60.0).floor() * per_minute);
        play += earn;
        let mut b = 0.0;
        if sec >= active {
            let noon = noon_of(key);
            streak = if ((noon - last_active) / 86400e3).round() == 1.0 { streak + 1 } else { 1 };
            last_active = noon;
            best = best.max(streak);
            b = daily_bonus(streak) as f64;
            bonus += b;
        }
        if *key == today {
            today_info = json!({ "seconds": sec.round(), "play": earn, "cap": cap, "bonus": b, "active": b > 0.0 });
        }
    }
    // série en cours : elle finit aujourd'hui, ou hier (elle peut encore continuer aujourd'hui)
    let gap = ((noon_of(&today) - last_active) / 86400e3).round();
    let current = if gap == 0.0 || gap == 1.0 { streak } else { 0 };

    let owned = owned_of(f, true);
    let bought = owned_of(f, false);
    let total_seconds: f64 = iv.iter().map(|(s, e)| (e - s) / 1000.0).sum();
    let progress = |kind: &str| -> f64 {
        match kind {
            "sessions" => counted.len() as f64,
            "hours" => total_seconds / 3600.0,
            "streak" => best as f64,
            "instances" => counted.iter().map(|s| s.i.as_str()).collect::<HashSet<_>>().len() as f64,
            "longest" => counted.iter().fold(0.0f64, |m, s| m.max(s.d)) / 3600.0,
            "owned" => bought.len() as f64,
            "emotes" => bought.iter().filter(|id| id.starts_with("emote:")).count() as f64,
            "days" => per_day.values().filter(|s| **s >= active).count() as f64,
            _ => 0.0,
        }
    };
    let achievements: Vec<Value> = SHOP["ACHIEVEMENTS"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|a| {
            let goal = a["goal"].as_f64().unwrap_or(0.0);
            let pr = progress(a["kind"].as_str().unwrap_or(""));
            json!({ "id": a["id"], "goal": a["goal"], "reward": a["reward"], "progress": goal.min(pr), "done": pr >= goal })
        })
        .collect();
    let from_achievements: f64 = achievements.iter().map(|a| if truthy(&a["done"]) { a["reward"].as_f64().unwrap_or(0.0) } else { 0.0 }).sum();
    let spent: f64 = f.purchases.iter().map(|p| p.price).sum();

    // défis de la semaine : chaque semaine passée garde ce qu'elle a rapporté
    let first = counted.first().map(|s| s.s).unwrap_or(now).min(f.purchases.first().map(|p| p.at).unwrap_or(now));
    let weeks: Vec<(Value, f64)> = weeks_until(now, &week_of(first)).iter().map(|w| week_state(w, &counted, &per_day, f, now)).collect();
    let from_weekly: f64 = weeks.iter().map(|w| w.1).sum();
    let weekly = weeks.last().map(|w| w.0.clone()).unwrap_or_else(|| week_state(&week_of(now), &counted, &per_day, f, now).0);

    // vitrine du jour : tirée parmi les objets pas encore débloqués au début de la journée (un achat ne la rebat pas)
    let day_start = start_of_day(now);
    let mut owned_at_start: HashSet<String> = f.gifts.iter().cloned().collect();
    owned_at_start.extend(f.purchases.iter().filter(|p| p.at < day_start).map(|p| p.id.clone()));
    let candidates = |own: &HashSet<String>| -> Vec<Value> { catalog().into_iter().filter(|i| !truthy(&i["free"]) && !own.contains(i["id"].as_str().unwrap_or(""))).collect() };
    let featured: Vec<Value> = pick_featured(&today, &candidates(&owned_at_start)).iter().map(|i| json!({ "id": i["id"], "price": featured_price(i) })).collect();
    // aperçu pour les rôles : vitrines de demain et d'après-demain
    let mut owned_now: HashSet<String> = f.gifts.iter().cloned().collect();
    owned_now.extend(f.purchases.iter().map(|p| p.id.clone()));
    let upcoming = if role_of(None).role.is_empty() {
        Value::Null
    } else {
        let base = crate::playstats::local(now).date_naive();
        json!([1, 2]
            .iter()
            .map(|k| {
                let day = (base + chrono::Duration::days(*k)).format("%Y-%m-%d").to_string();
                let items: Vec<Value> = pick_featured(&day, &candidates(&owned_now)).iter().map(|i| json!({ "id": i["id"], "price": featured_price(i) })).collect();
                json!({ "day": day, "items": items })
            })
            .collect::<Vec<_>>())
    };
    let partner: f64 = f.extras.iter().map(|x| x.amount).sum();
    let total = play + bonus + from_achievements + from_weekly + partner;
    let mut out = json!({
        "balance": (total - spent).max(0.0),
        "earned": { "play": play, "bonus": bonus, "achievements": from_achievements, "weekly": from_weekly, "partner": partner, "total": total },
        "spent": spent,
        "today": today_info,
        "streak": current,
        "nextBonus": daily_bonus(current + 1),
        "owned": owned,
        "purchases": f.purchases.iter().map(|p| json!({ "id": p.id, "price": p.price, "at": p.at })).collect::<Vec<_>>(),
        "featured": featured,
        "featuredUntil": next_midnight(now),
        "achievements": achievements,
        "weekly": weekly,
    });
    if !upcoming.is_null() {
        out["upcoming"] = upcoming;
    }
    if let Some(s) = counted.first() {
        out["since"] = json!(s.s);
    }
    out
}

pub async fn shop_state() -> Result<Value> {
    let f = load().await?;
    let sessions = read_sessions().await;
    let st = compute(&sessions, &f, now_ms() as f64);
    // défi bêta réussi cette semaine : noté, pour que ses éclats restent acquis même si le rôle est retiré
    let week = vstr(&st["weekly"]["week"]);
    let beta_done = st["weekly"]["items"].as_array().map(|a| a.iter().any(|i| i["tier"] == "beta" && truthy(&i["done"]))).unwrap_or(false);
    if beta_done && !f.beta_weeks.contains(&week) {
        tauri::async_runtime::spawn(async move {
            let lock = key_lock("shop:buy");
            let _g = lock.lock().await;
            let Ok(mut g) = load().await else { return };
            if g.beta_weeks.contains(&week) {
                return;
            }
            g.beta_weeks.push(week);
            if write_json(&file(), &g.to_json(), true).await.is_ok() {
                *CACHE.lock().unwrap() = Some(g);
            }
        });
    }
    Ok(st)
}

pub async fn buy_item(id: &str) -> Result<Value> {
    let lock = key_lock("shop:buy");
    let _g = lock.lock().await;
    let it = item_by_id(id).ok_or_else(|| anyhow!(tr!("Objet inconnu.")))?;
    let mut f = load().await?;
    let st = shop_state().await?;
    if st["owned"].as_array().map(|a| a.iter().any(|x| x == id)).unwrap_or(false) {
        return Err(anyhow!(tr!("Vous possédez déjà cet objet.")));
    }
    if it["role"].as_str().map(|r| !r.is_empty()).unwrap_or(false) {
        return Err(anyhow!(tr!("Cet objet est réservé à un rôle Lithavo : il ne s’achète pas.")));
    }
    let price = st["featured"].as_array().and_then(|a| a.iter().find(|x| x["id"] == id)).and_then(|x| x["price"].as_f64()).unwrap_or(price_of(&it) as f64);
    let balance = st["balance"].as_f64().unwrap_or(0.0);
    if balance < price {
        return Err(anyhow!(tr!("Il vous manque {0} éclats : continuez à jouer pour en gagner.", price - balance)));
    }
    f.purchases.push(Purchase { id: id.into(), price, at: now_ms() as f64 });
    write_json(&file(), &f.to_json(), true).await?;
    *CACHE.lock().unwrap() = Some(f);
    shop_state().await
}

/// Ajoute les éclats d'un code partenaire, une fois que l'API a confirmé que ce compte ne l'avait jamais utilisé.
pub async fn add_partner_bonus(amount: f64, from: &str) -> Result<Value> {
    let lock = key_lock("shop:buy");
    let _g = lock.lock().await;
    let mut f = load().await?;
    f.extras.push(Extra { amount: amount.round().clamp(0.0, 10_000.0), at: now_ms() as f64, from: from.chars().take(48).collect() });
    write_json(&file(), &f.to_json(), true).await?;
    *CACHE.lock().unwrap() = Some(f);
    shop_state().await
}

// ------------------------------------------------------------------ après une partie

/// Solde avant la partie, pour annoncer ce qu'elle a rapporté.
pub async fn shop_snapshot() -> Option<Value> {
    shop_state().await.ok()
}

pub async fn announce_earnings(before: Option<Value>) {
    let Some(before) = before else { return };
    let Ok(after) = shop_state().await else { return };
    let gain = after["earned"]["total"].as_f64().unwrap_or(0.0) - before["earned"]["total"].as_f64().unwrap_or(0.0);
    if gain <= 0.0 {
        return;
    }
    let newly = |path: &[&str]| -> usize {
        let get = |v: &Value| -> Vec<Value> {
            let mut x = v;
            for k in path {
                x = &x[*k];
            }
            x.as_array().cloned().unwrap_or_default()
        };
        let b = get(&before);
        get(&after).iter().filter(|a| truthy(&a["done"]) && !b.iter().find(|x| x["id"] == a["id"]).map(|x| truthy(&x["done"])).unwrap_or(false)).count()
    };
    let done = newly(&["achievements"]) + newly(&["weekly", "items"]);
    let mut parts = vec![];
    if done > 0 {
        parts.push(if done == 1 { tr!("Défi réussi !") } else { tr!("{0} défis réussis !", done) });
    }
    parts.push(tr!("Solde : {0} éclats, à dépenser dans la boutique des cosmétiques.", after["balance"].as_f64().unwrap_or(0.0)));
    bus::emit("toast", json!({ "type": "success", "title": tr!("+{0} éclats gagnés", gain), "message": parts.join(" ") }));
}
