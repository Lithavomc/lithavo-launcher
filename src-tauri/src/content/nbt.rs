//! Lecture et écriture NBT (format de données de Minecraft Java), sans perte : les champs inconnus sont relus et
//! réécrits à l'identique, dans leur ordre. Chaînes en « UTF-8 modifié » (DataOutput.writeUTF de Java).
use anyhow::{anyhow, Result};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use std::io::{Read, Write};

use crate::tr;

#[derive(Clone, Debug, PartialEq)]
pub enum Tag {
    Byte(i8),
    Short(i16),
    Int(i32),
    Long(i64),
    Float(f32),
    Double(f64),
    ByteArray(Vec<u8>),
    String(String),
    List(u8, Vec<Tag>),
    Compound(Compound),
    IntArray(Vec<i32>),
    LongArray(Vec<i64>),
}

/// Compound ordonné (l'ordre d'origine est gardé à l'écriture).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Compound(pub Vec<(String, Tag)>);

impl Compound {
    pub fn get(&self, k: &str) -> Option<&Tag> {
        self.0.iter().find(|(n, _)| n == k).map(|(_, t)| t)
    }
    pub fn get_mut(&mut self, k: &str) -> Option<&mut Tag> {
        self.0.iter_mut().find(|(n, _)| n == k).map(|(_, t)| t)
    }
    pub fn set(&mut self, k: &str, t: Tag) {
        match self.0.iter_mut().find(|(n, _)| n == k) {
            Some(e) => e.1 = t,
            None => self.0.push((k.to_string(), t)),
        }
    }
    pub fn remove(&mut self, k: &str) {
        self.0.retain(|(n, _)| n != k);
    }
    pub fn str(&self, k: &str) -> Option<&str> {
        match self.get(k) {
            Some(Tag::String(s)) => Some(s),
            _ => None,
        }
    }
    pub fn int(&self, k: &str) -> Option<i64> {
        match self.get(k) {
            Some(Tag::Byte(v)) => Some(*v as i64),
            Some(Tag::Short(v)) => Some(*v as i64),
            Some(Tag::Int(v)) => Some(*v as i64),
            Some(Tag::Long(v)) => Some(*v),
            _ => None,
        }
    }
}

impl Tag {
    pub fn id(&self) -> u8 {
        match self {
            Tag::Byte(_) => 1,
            Tag::Short(_) => 2,
            Tag::Int(_) => 3,
            Tag::Long(_) => 4,
            Tag::Float(_) => 5,
            Tag::Double(_) => 6,
            Tag::ByteArray(_) => 7,
            Tag::String(_) => 8,
            Tag::List(..) => 9,
            Tag::Compound(_) => 10,
            Tag::IntArray(_) => 11,
            Tag::LongArray(_) => 12,
        }
    }
}

fn decode_mutf8(b: &[u8]) -> String {
    let mut units: Vec<u16> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let a = b[i] as u16;
        i += 1;
        if a < 0x80 {
            units.push(a);
        } else if a & 0xe0 == 0xc0 {
            let c = *b.get(i).unwrap_or(&0) as u16;
            i += 1;
            units.push(((a & 0x1f) << 6) | (c & 0x3f));
        } else {
            let c2 = *b.get(i).unwrap_or(&0) as u16;
            let c3 = *b.get(i + 1).unwrap_or(&0) as u16;
            i += 2;
            units.push(((a & 0x0f) << 12) | ((c2 & 0x3f) << 6) | (c3 & 0x3f));
        }
    }
    String::from_utf16_lossy(&units)
}

fn encode_mutf8(s: &str) -> Result<Vec<u8>> {
    let mut out = vec![];
    for c in s.encode_utf16() {
        if (1..=0x7f).contains(&c) {
            out.push(c as u8);
        } else if c <= 0x7ff {
            out.push(0xc0 | (c >> 6) as u8);
            out.push(0x80 | (c & 0x3f) as u8);
        } else {
            out.push(0xe0 | (c >> 12) as u8);
            out.push(0x80 | ((c >> 6) & 0x3f) as u8);
            out.push(0x80 | (c & 0x3f) as u8);
        }
    }
    if out.len() > 0xffff {
        return Err(anyhow!(tr!("Chaîne NBT trop longue")));
    }
    Ok(out)
}

struct Reader<'a> {
    b: &'a [u8],
    p: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let s = self.b.get(self.p..self.p + n).ok_or_else(|| anyhow!(tr!("Fichier NBT tronqué")))?;
        self.p += n;
        Ok(s)
    }
    fn u8(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }
    fn i32(&mut self) -> Result<i32> {
        let s = self.take(4)?;
        Ok(i32::from_be_bytes([s[0], s[1], s[2], s[3]]))
    }
    fn str(&mut self) -> Result<String> {
        let s = self.take(2)?;
        let len = u16::from_be_bytes([s[0], s[1]]) as usize;
        Ok(decode_mutf8(self.take(len)?))
    }
    fn len(&mut self) -> Result<usize> {
        let n = self.i32()?;
        if n < 0 || n > 1 << 24 {
            return Err(anyhow!(tr!("NBT invalide")));
        }
        Ok(n as usize)
    }
    fn payload(&mut self, t: u8, depth: u32) -> Result<Tag> {
        if depth > 512 {
            return Err(anyhow!(tr!("NBT trop imbriqué")));
        }
        Ok(match t {
            1 => Tag::Byte(self.u8()? as i8),
            2 => {
                let s = self.take(2)?;
                Tag::Short(i16::from_be_bytes([s[0], s[1]]))
            }
            3 => Tag::Int(self.i32()?),
            4 => Tag::Long(i64::from_be_bytes(self.take(8)?.try_into().unwrap())),
            5 => Tag::Float(f32::from_be_bytes(self.take(4)?.try_into().unwrap())),
            6 => Tag::Double(f64::from_be_bytes(self.take(8)?.try_into().unwrap())),
            7 => {
                let n = self.len()?;
                Tag::ByteArray(self.take(n)?.to_vec())
            }
            8 => Tag::String(self.str()?),
            9 => {
                let et = self.u8()?;
                let n = self.len()?;
                let mut v = Vec::with_capacity(n.min(4096));
                for _ in 0..n {
                    v.push(self.payload(et, depth + 1)?);
                }
                Tag::List(et, v)
            }
            10 => {
                let mut c = Compound::default();
                loop {
                    let ct = self.u8()?;
                    if ct == 0 {
                        break;
                    }
                    let name = self.str()?;
                    let v = self.payload(ct, depth + 1)?;
                    c.0.push((name, v));
                }
                Tag::Compound(c)
            }
            11 => {
                let n = self.len()?;
                let s = self.take(n * 4)?;
                Tag::IntArray(s.chunks(4).map(|c| i32::from_be_bytes([c[0], c[1], c[2], c[3]])).collect())
            }
            12 => {
                let n = self.len()?;
                let s = self.take(n * 8)?;
                Tag::LongArray(s.chunks(8).map(|c| i64::from_be_bytes(c.try_into().unwrap())).collect())
            }
            _ => return Err(anyhow!(tr!("Type NBT inconnu : {0}", t))),
        })
    }
}

/// Lit un fichier NBT (compressé gzip ou non) : (nom de la racine, compound racine, gzip).
pub fn read_nbt(buf: &[u8]) -> Result<(String, Compound, bool)> {
    let mut data = buf.to_vec();
    let mut gzip = false;
    if buf.len() > 2 && buf[0] == 0x1f && buf[1] == 0x8b {
        data.clear();
        GzDecoder::new(buf).read_to_end(&mut data)?;
        gzip = true;
    }
    let mut r = Reader { b: &data, p: 0 };
    if r.u8()? != 10 {
        return Err(anyhow!(tr!("Fichier NBT invalide (racine attendue)")));
    }
    let name = r.str()?;
    match r.payload(10, 0)? {
        Tag::Compound(c) => Ok((name, c, gzip)),
        _ => unreachable!(),
    }
}

fn write_str(out: &mut Vec<u8>, s: &str) -> Result<()> {
    let b = encode_mutf8(s)?;
    out.extend_from_slice(&(b.len() as u16).to_be_bytes());
    out.extend_from_slice(&b);
    Ok(())
}

fn write_payload(tag: &Tag, out: &mut Vec<u8>) -> Result<()> {
    match tag {
        Tag::Byte(v) => out.push(*v as u8),
        Tag::Short(v) => out.extend_from_slice(&v.to_be_bytes()),
        Tag::Int(v) => out.extend_from_slice(&v.to_be_bytes()),
        Tag::Long(v) => out.extend_from_slice(&v.to_be_bytes()),
        Tag::Float(v) => out.extend_from_slice(&v.to_be_bytes()),
        Tag::Double(v) => out.extend_from_slice(&v.to_be_bytes()),
        Tag::ByteArray(v) => {
            out.extend_from_slice(&(v.len() as i32).to_be_bytes());
            out.extend_from_slice(v);
        }
        Tag::String(s) => write_str(out, s)?,
        Tag::List(et, v) => {
            out.push(*et);
            out.extend_from_slice(&(v.len() as i32).to_be_bytes());
            for e in v {
                write_payload(e, out)?;
            }
        }
        Tag::Compound(c) => {
            for (name, child) in &c.0 {
                out.push(child.id());
                write_str(out, name)?;
                write_payload(child, out)?;
            }
            out.push(0);
        }
        Tag::IntArray(v) => {
            out.extend_from_slice(&(v.len() as i32).to_be_bytes());
            for x in v {
                out.extend_from_slice(&x.to_be_bytes());
            }
        }
        Tag::LongArray(v) => {
            out.extend_from_slice(&(v.len() as i32).to_be_bytes());
            for x in v {
                out.extend_from_slice(&x.to_be_bytes());
            }
        }
    }
    Ok(())
}

pub fn write_nbt(root: &Compound, name: &str, gzip: bool) -> Result<Vec<u8>> {
    let mut out = vec![10u8];
    write_str(&mut out, name)?;
    write_payload(&Tag::Compound(root.clone()), &mut out)?;
    if gzip {
        let mut e = GzEncoder::new(Vec::new(), flate2::Compression::default());
        e.write_all(&out)?;
        return Ok(e.finish()?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn roundtrip() {
        let mut c = Compound::default();
        c.set("name", Tag::String("Équipe é".into()));
        c.set("ip", Tag::String("exemple.fr".into()));
        c.set("hidden", Tag::Byte(1));
        let mut root = Compound::default();
        root.set("servers", Tag::List(10, vec![Tag::Compound(c.clone())]));
        let b = write_nbt(&root, "", false).unwrap();
        let (_, back, _) = read_nbt(&b).unwrap();
        assert_eq!(back, root);
    }
}
