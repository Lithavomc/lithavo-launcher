//! Langue des textes produits par le moteur. Le texte source est le français ; l'anglais vient du dictionnaire
//! « texte français → traduction » de l'interface (src/shared/i18n-en.ts, exporté en JSON à la construction).
use std::collections::HashMap;
use std::fmt::Display;
use std::sync::LazyLock;

static EN: LazyLock<HashMap<String, String>> = LazyLock::new(|| serde_json::from_str(include_str!("../gen/i18n-en.json")).unwrap_or_default());

/// Langue du système (« fr-FR », « en-US »…).
pub fn system_locale() -> String {
    sys_locale::get_locales().next().or_else(sys_locale::get_locale).unwrap_or_default()
}

/// « auto » suit la langue de Windows : français si elle est française, anglais sinon.
pub fn resolve_lang(setting: &str, system: &str) -> &'static str {
    match setting {
        "fr" => "fr",
        "en" => "en",
        _ => {
            if system.to_ascii_lowercase().starts_with("fr") && system.chars().nth(2).map(|c| !c.is_ascii_alphanumeric() && c != '_').unwrap_or(true) {
                "fr"
            } else {
                "en"
            }
        }
    }
}

pub fn ui_lang() -> &'static str {
    resolve_lang(&crate::settings::get_str("language"), &system_locale())
}

pub fn ui_locale() -> &'static str {
    if ui_lang() == "en" {
        "en-GB"
    } else {
        "fr-FR"
    }
}

/// Remplace {0}, {1}… par les valeurs données.
pub fn format(text: &str, args: &[String]) -> String {
    if args.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len() + 16);
    let b = text.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'{' {
            if let Some(end) = text[i + 1..].find('}') {
                let inner = &text[i + 1..i + 1 + end];
                if !inner.is_empty() && inner.bytes().all(|c| c.is_ascii_digit()) {
                    if let Ok(n) = inner.parse::<usize>() {
                        if n < args.len() {
                            out.push_str(&args[n]);
                            i += end + 2;
                            continue;
                        }
                    }
                }
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub fn translate(lang: &str, fr: &str, args: &[String]) -> String {
    let base = if lang == "en" { EN.get(fr).map(String::as_str).unwrap_or(fr) } else { fr };
    format(base, args)
}

pub fn tr(fr: &str) -> String {
    translate(ui_lang(), fr, &[])
}

pub fn trf(fr: &str, args: &[&dyn Display]) -> String {
    let a: Vec<String> = args.iter().map(|x| x.to_string()).collect();
    translate(ui_lang(), fr, &a)
}

/// `tr!("Texte {0}", valeur)` : texte traduit dans la langue de l'interface.
#[macro_export]
macro_rules! tr {
    ($s:expr) => {
        $crate::i18n::tr($s)
    };
    // le `let` libère les valeurs empruntées tout de suite : le texte peut servir dans une fonction asynchrone
    ($s:expr, $($a:expr),+ $(,)?) => {{
        let texte: String = $crate::i18n::trf($s, &[$(&$a as &dyn std::fmt::Display),+]);
        texte
    }};
}
