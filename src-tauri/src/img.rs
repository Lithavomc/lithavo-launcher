//! Images RGBA 8 bits : lecture et écriture PNG (textures du menu, skins, icônes).
use anyhow::{anyhow, Result};

use crate::tr;

#[derive(Clone, Debug)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    /// Pixels RGBA, 4 octets par pixel, ligne par ligne
    pub data: Vec<u8>,
}

impl Image {
    pub fn new(width: u32, height: u32) -> Image {
        Image { width, height, data: vec![0; (width * height * 4) as usize] }
    }

    #[inline]
    pub fn at(&self, x: u32, y: u32) -> usize {
        ((y * self.width + x) * 4) as usize
    }

    pub fn get(&self, x: u32, y: u32) -> [u8; 4] {
        let i = self.at(x, y);
        [self.data[i], self.data[i + 1], self.data[i + 2], self.data[i + 3]]
    }

    pub fn set(&mut self, x: u32, y: u32, px: [u8; 4]) {
        let i = self.at(x, y);
        self.data[i..i + 4].copy_from_slice(&px);
    }
}

pub fn create_image(width: u32, height: u32) -> Image {
    Image::new(width, height)
}

/// Encode en PNG RGBA 8 bits (filtre adaptatif).
pub fn encode_png(img: &Image) -> Vec<u8> {
    let mut out = vec![];
    {
        let mut enc = png::Encoder::new(&mut out, img.width, img.height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Balanced);
        enc.set_filter(png::Filter::Adaptive);
        let mut w = enc.write_header().expect("en-tête PNG");
        w.write_image_data(&img.data).expect("données PNG");
    }
    out
}

/// Décode un PNG (toutes profondeurs et palettes) en RGBA 8 bits.
pub fn decode_png(buf: &[u8]) -> Result<Image> {
    if buf.len() < 8 || &buf[..8] != b"\x89PNG\r\n\x1a\n" {
        return Err(anyhow!(tr!("PNG invalide")));
    }
    let mut dec = png::Decoder::new(std::io::Cursor::new(buf));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = dec.read_info().map_err(|_| anyhow!(tr!("PNG invalide")))?;
    let size = reader.output_buffer_size().ok_or_else(|| anyhow!(tr!("PNG invalide")))?;
    let mut raw = vec![0; size];
    let info = reader.next_frame(&mut raw).map_err(|_| anyhow!(tr!("PNG invalide")))?;
    let (w, h) = (info.width, info.height);
    if w == 0 || h == 0 {
        return Err(anyhow!(tr!("PNG sans en-tête")));
    }
    let raw = &raw[..info.buffer_size()];
    let mut img = Image::new(w, h);
    let n = (w * h) as usize;
    match info.color_type {
        png::ColorType::Rgba => img.data.copy_from_slice(&raw[..n * 4]),
        png::ColorType::Rgb => {
            for i in 0..n {
                img.data[i * 4..i * 4 + 3].copy_from_slice(&raw[i * 3..i * 3 + 3]);
                img.data[i * 4 + 3] = 255;
            }
        }
        png::ColorType::GrayscaleAlpha => {
            for i in 0..n {
                let g = raw[i * 2];
                img.data[i * 4..i * 4 + 4].copy_from_slice(&[g, g, g, raw[i * 2 + 1]]);
            }
        }
        png::ColorType::Grayscale => {
            for i in 0..n {
                let g = raw[i];
                img.data[i * 4..i * 4 + 4].copy_from_slice(&[g, g, g, 255]);
            }
        }
        png::ColorType::Indexed => return Err(anyhow!(tr!("PNG invalide"))),
    }
    Ok(img)
}
