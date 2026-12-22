//! Lecture minimale d'une classe Java (.class) : les fonctions et les champs qu'elle déclare. Rien n'est exécuté.
//! Sert à vérifier qu'une version d'un mod contient bien ce qu'un autre mod attend d'elle.

/// Ce qu'un mod cherche dans une classe : un nom, et sa signature quand le journal la donne.
#[derive(Clone, Debug, PartialEq)]
pub struct Member {
    pub name: String,
    pub desc: Option<String>,
}

struct Reader<'a> {
    b: &'a [u8],
    i: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let s = self.b.get(self.i..self.i.checked_add(n)?)?;
        self.i += n;
        Some(s)
    }
    fn u8(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }
    fn u16(&mut self) -> Option<usize> {
        let s = self.take(2)?;
        Some(u16::from_be_bytes([s[0], s[1]]) as usize)
    }
    fn u32(&mut self) -> Option<usize> {
        let s = self.take(4)?;
        Some(u32::from_be_bytes([s[0], s[1], s[2], s[3]]) as usize)
    }
}

/// Champs et fonctions déclarés (nom, signature) ; `None` si ce n'est pas une classe lisible.
pub fn members(b: &[u8]) -> Option<Vec<(String, String)>> {
    let mut r = Reader { b, i: 0 };
    if r.u32()? != 0xCAFE_BABE {
        return None;
    }
    r.take(4)?; // version du format
    let count = r.u16()?;
    let mut texts: Vec<Option<&[u8]>> = vec![None; count.max(1)];
    let mut i = 1;
    while i < count {
        match r.u8()? {
            1 => {
                let n = r.u16()?;
                texts[i] = Some(r.take(n)?);
            }
            3 | 4 | 9 | 10 | 11 | 12 | 17 | 18 => {
                r.take(4)?;
            }
            5 | 6 => {
                r.take(8)?;
                i += 1; // les nombres sur 8 octets occupent deux places
            }
            7 | 8 | 16 | 19 | 20 => {
                r.take(2)?;
            }
            15 => {
                r.take(3)?;
            }
            _ => return None,
        }
        i += 1;
    }
    let text = |k: usize| texts.get(k).copied().flatten().map(|t| String::from_utf8_lossy(t).into_owned());
    r.take(6)?; // accès, classe, classe parente
    let interfaces = r.u16()?;
    r.take(interfaces * 2)?;
    let mut out = vec![];
    for _ in 0..2 {
        for _ in 0..r.u16()? {
            r.take(2)?;
            let (name, desc) = (r.u16()?, r.u16()?);
            out.push((text(name)?, text(desc)?));
            for _ in 0..r.u16()? {
                r.take(2)?;
                let n = r.u32()?;
                r.take(n)?;
            }
        }
    }
    Some(out)
}

pub fn declares(b: &[u8], m: &Member) -> Option<bool> {
    let list = members(b)?;
    Some(list.iter().any(|(n, d)| *n == m.name && m.desc.as_ref().map(|x| x == d).unwrap_or(true)))
}

/// Fonction ou champ introuvable, d'après le message d'erreur de Mixin.
pub fn missing_member(text: &str) -> Option<Member> {
    use std::sync::LazyLock;
    static SHADOW: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"@\w+ (?:method|field) ([\w$<>]+)(\([^\s)]*\)[^\s]+)? .*?was not located in the target class").unwrap());
    static INJECT: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"could not find any targets matching '(?:L[^;']+;)?([\w$<>]+)(\([^')]*\)[^']+)?'").unwrap());
    let c = SHADOW.captures(text).or_else(|| INJECT.captures(text))?;
    Some(Member { name: c[1].to_string(), desc: c.get(2).map(|d| d.as_str().to_string()) })
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Petite classe valide avec un champ et une fonction.
    pub fn sample_class(field: (&str, &str), method: (&str, &str)) -> Vec<u8> {
        let mut b = vec![0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 65];
        let utf = |b: &mut Vec<u8>, s: &str| {
            b.push(1);
            b.extend((s.len() as u16).to_be_bytes());
            b.extend(s.as_bytes());
        };
        b.extend(9u16.to_be_bytes()); // 8 entrées, dont un long qui compte double
        utf(&mut b, "Exemple"); // 1
        b.extend([7, 0, 1]); // 2 : classe
        b.push(5); // 3 et 4 : long
        b.extend([0; 8]);
        for s in [field.0, field.1, method.0, method.1] {
            utf(&mut b, s); // 5, 6, 7, 8
        }
        b.extend([0, 33, 0, 2, 0, 2, 0, 0]);
        b.extend([0, 1, 0, 2, 0, 5, 0, 6, 0, 0]); // un champ sans attribut
        b.extend([0, 1, 0, 1, 0, 7, 0, 8, 0, 1, 0, 1, 0, 0, 0, 3, 9, 9, 9]); // une fonction, un attribut de 3 octets
        b.extend([0, 0]);
        b
    }

    #[test]
    fn lit_les_membres() {
        let c = sample_class(("scenes", "Ljava/util/List;"), ("currentScene", "()Lcom/x/Scene;"));
        assert_eq!(members(&c), Some(vec![("scenes".into(), "Ljava/util/List;".into()), ("currentScene".into(), "()Lcom/x/Scene;".into())]));
        let m = |n: &str, d: Option<&str>| Member { name: n.into(), desc: d.map(String::from) };
        assert_eq!(declares(&c, &m("currentScene", Some("()Lcom/x/Scene;"))), Some(true));
        assert_eq!(declares(&c, &m("currentScene", None)), Some(true));
        assert_eq!(declares(&c, &m("currentScene", Some("(J)Lcom/x/Scene;"))), Some(false));
        assert_eq!(declares(&c, &m("autre", None)), Some(false));
        assert_eq!(members(b"pas une classe"), None);
        assert_eq!(members(&c[..40]), None);
    }

    #[test]
    fn lit_les_messages_de_mixin() {
        let m = |t: &str| missing_member(t).map(|m| (m.name, m.desc));
        assert_eq!(
            m("InvalidMixinException @Shadow method currentScene()Lcom/moulberry/flashback/state/EditorScene; in flashbackextras.mixins.json:EditorStateMixin from mod flashbackextras was not located in the target class com.moulberry.flashback.state.EditorState."),
            Some(("currentScene".into(), Some("()Lcom/moulberry/flashback/state/EditorScene;".into())))
        );
        assert_eq!(m("@Shadow field scenes was not located in the target class com.x.Y. No refMap loaded."), Some(("scenes".into(), None)));
        assert_eq!(
            m("Critical injection failure: @Inject annotation on onRender could not find any targets matching 'render(Lnet/minecraft/class_332;F)V' in com.x.Y. Using refmap a.json"),
            Some(("render".into(), Some("(Lnet/minecraft/class_332;F)V".into())))
        );
        assert_eq!(m("Critical injection failure: @Inject annotation on a could not find any targets matching 'Lcom/x/Y;tick' in com.x.Y."), Some(("tick".into(), None)));
        assert_eq!(m("java.lang.NullPointerException"), None);
    }
}
