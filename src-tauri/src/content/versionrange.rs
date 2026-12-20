//! Comparaison de versions et d'intervalles de dépendances :
//! - prédicats Fabric / Quilt (« >=0.15 », « ~1.21.1 », « 1.21.x », « * », listes = OU, espaces = ET) ;
//! - intervalles Maven de Forge / NeoForge (« [1.20.1,1.21) », « (,2.0] », « [47,) »).
//! Règle de prudence : une version ou un intervalle illisible est considéré comme compatible.
use std::cmp::Ordering;

#[derive(Clone, Debug, PartialEq)]
enum Seg {
    Num(u64),
    Str(String),
}

struct Parsed {
    core: Vec<Seg>,
    pre: Vec<Seg>,
}

fn seg(x: &str) -> Seg {
    if !x.is_empty() && x.chars().all(|c| c.is_ascii_digit()) {
        Seg::Num(x.parse().unwrap_or(u64::MAX))
    } else {
        Seg::Str(x.to_lowercase())
    }
}

fn parse(v: &str) -> Option<Parsed> {
    let mut s = v.trim();
    if (s.starts_with('v') || s.starts_with('V')) && s[1..].starts_with(|c: char| c.is_ascii_digit()) {
        s = &s[1..];
    }
    // métadonnées de build ignorées
    let s = s.split('+').next().unwrap_or("");
    if !s.starts_with(|c: char| c.is_ascii_digit()) {
        return None;
    }
    let (core_part, pre_part) = match s.find('-') {
        Some(i) => (&s[..i], &s[i + 1..]),
        None => (s, ""),
    };
    let core: Vec<Seg> = core_part.split('.').filter(|x| !x.is_empty()).map(seg).collect();
    if !matches!(core.first(), Some(Seg::Num(_))) {
        return None;
    }
    let pre = if pre_part.is_empty() { vec![] } else { pre_part.split(['.', '-']).map(seg).collect() };
    Some(Parsed { core, pre })
}

fn cmp_seg(a: Option<&Seg>, b: Option<&Seg>) -> Ordering {
    match (a, b) {
        (None, None) => Ordering::Equal,
        (None, Some(Seg::Num(0))) | (Some(Seg::Num(0)), None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Less,
        (Some(_), None) => Ordering::Greater,
        (Some(Seg::Num(x)), Some(Seg::Num(y))) => x.cmp(y),
        // 1.2.3 > 1.2.beta
        (Some(Seg::Num(_)), Some(Seg::Str(_))) => Ordering::Greater,
        (Some(Seg::Str(_)), Some(Seg::Num(_))) => Ordering::Less,
        (Some(Seg::Str(x)), Some(Seg::Str(y))) => x.cmp(y),
    }
}

/// Ordre de deux versions ; None si l'une est illisible.
pub fn compare_versions(a: &str, b: &str) -> Option<Ordering> {
    let (x, y) = (parse(a)?, parse(b)?);
    for i in 0..x.core.len().max(y.core.len()) {
        let c = cmp_seg(x.core.get(i), y.core.get(i));
        if c != Ordering::Equal {
            return Some(c);
        }
    }
    match (x.pre.is_empty(), y.pre.is_empty()) {
        (true, true) => return Some(Ordering::Equal),
        // version finale > pré-version
        (true, false) => return Some(Ordering::Greater),
        (false, true) => return Some(Ordering::Less),
        _ => {}
    }
    for i in 0..x.pre.len().max(y.pre.len()) {
        let c = cmp_seg(x.pre.get(i), y.pre.get(i));
        if c != Ordering::Equal {
            return Some(c);
        }
    }
    Some(Ordering::Equal)
}

fn bump(v: &str, index: usize) -> Option<String> {
    let p = parse(v)?;
    let mut nums: Vec<u64> = p.core.iter().map(|x| if let Seg::Num(n) = x { *n } else { 0 }).collect();
    while nums.len() <= index {
        nums.push(0);
    }
    nums[index] += 1;
    Some(nums[..=index].iter().map(|n| n.to_string()).collect::<Vec<_>>().join("."))
}

/// Un seul prédicat (sans espace) : Some(vrai/faux), ou None si illisible.
fn predicate(version: &str, pred: &str) -> Option<bool> {
    let p = pred.trim();
    if p.is_empty() || p == "*" {
        return Some(true);
    }
    let ops = [">=", "<=", ">", "<", "=", "~", "^"];
    let op = ops.iter().find(|o| p.starts_with(**o)).copied().unwrap_or("");
    let target = p[op.len()..].trim();
    if target.is_empty() {
        return None;
    }
    // x-ranges : 1.21.x, 1.21.*, 1.x
    let is_x = |s: &str| s == "x" || s == "X" || s == "*";
    if target.split('.').any(is_x) {
        if !op.is_empty() && op != "=" {
            return None;
        }
        let prefix: Vec<&str> = target.split('.').filter(|s| !is_x(s)).collect();
        let pv = parse(version)?;
        return Some(prefix.iter().enumerate().all(|(i, s)| match pv.core.get(i) {
            Some(Seg::Num(n)) => s.parse::<u64>().ok() == Some(*n),
            Some(Seg::Str(x)) => *x == s.to_lowercase(),
            None => false,
        }));
    }
    let c = compare_versions(version, target)?;
    Some(match op {
        ">=" => c != Ordering::Less,
        "<=" => c != Ordering::Greater,
        ">" => c == Ordering::Greater,
        "<" => c == Ordering::Less,
        "" | "=" => c == Ordering::Equal,
        "~" => {
            let t = parse(target);
            let upper = bump(target, if t.map(|t| t.core.len() >= 2).unwrap_or(false) { 1 } else { 0 })?;
            let u = compare_versions(version, &upper)?;
            c != Ordering::Less && u == Ordering::Less
        }
        "^" => {
            // Fabric : même version majeure (plus tolérant que npm pour les versions 0.x)
            let upper = bump(target, 0)?;
            let u = compare_versions(version, &upper)?;
            c != Ordering::Less && u == Ordering::Less
        }
        _ => return None,
    })
}

/// Fabric : chaîne ou liste de chaînes (OU) ; dans une chaîne, prédicats séparés par des espaces (ET).
pub fn satisfies_fabric(version: &str, alts: &[String]) -> bool {
    if alts.is_empty() {
        return true;
    }
    let mut any_unknown = false;
    for alt in alts {
        let mut ok = Some(true);
        for part in alt.split_whitespace() {
            match predicate(version, part) {
                None => {
                    ok = None;
                    break;
                }
                Some(false) => {
                    ok = Some(false);
                    break;
                }
                Some(true) => {}
            }
        }
        match ok {
            Some(true) => return true,
            None => any_unknown = true,
            _ => {}
        }
    }
    any_unknown
}

/// « [1.20.1,1.21) » ; plusieurs intervalles séparés par des virgules = OU ; version seule = recommandée (tout accepté).
pub fn satisfies_maven(version: &str, spec: &str) -> bool {
    let s: String = spec.chars().filter(|c| !c.is_whitespace()).collect();
    if s.is_empty() || s == "*" || !s.contains(['[', '(']) {
        return true;
    }
    let re = regex::Regex::new(r"[\[(][^\])]*[\])]").unwrap();
    let ranges: Vec<&str> = re.find_iter(&s).map(|m| m.as_str()).collect();
    if ranges.is_empty() {
        return true;
    }
    let mut any_unknown = false;
    'outer: for r in ranges {
        let low_inc = r.starts_with('[');
        let high_inc = r.ends_with(']');
        let inner = &r[1..r.len() - 1];
        let (lo, hi) = match inner.split_once(',') {
            Some((a, b)) => (a, b),
            None => (inner, inner),
        };
        let mut ok = true;
        if !lo.is_empty() {
            let Some(c) = compare_versions(version, lo) else {
                any_unknown = true;
                continue 'outer;
            };
            if if low_inc { c == Ordering::Less } else { c != Ordering::Greater } {
                ok = false;
            }
        }
        if ok && !hi.is_empty() {
            let Some(c) = compare_versions(version, hi) else {
                any_unknown = true;
                continue 'outer;
            };
            if if high_inc { c == Ordering::Greater } else { c != Ordering::Less } {
                ok = false;
            }
        }
        if ok {
            return true;
        }
    }
    any_unknown
}

/// Version de Minecraft « release » comparable (1.21.1, 26.1…) ; les snapshots ne sont pas vérifiés.
pub fn is_release_version(v: &str) -> bool {
    regex::Regex::new(r"^\d+(\.\d+){1,3}$").unwrap().is_match(v)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ranges() {
        assert!(satisfies_fabric("1.21.1", &[">=1.21".into()]));
        assert!(!satisfies_fabric("1.20.4", &["~1.21".into()]));
        assert!(satisfies_fabric("1.21.4", &["1.21.x".into()]));
        assert!(satisfies_fabric("0.16.5", &[">=0.15.0".into()]));
        assert!(satisfies_maven("47.2.0", "[47,)"));
        assert!(!satisfies_maven("1.21", "[1.20.1,1.21)"));
        assert!(satisfies_maven("1.20.4", "[1.20.1,1.21)"));
        assert_eq!(compare_versions("1.0.0-beta.2", "1.0.0"), Some(Ordering::Less));
    }
}
