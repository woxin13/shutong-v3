//! Minimal hand-written PDF 1.4 writer: one full-page JPEG (`/DCTDecode`) per page.
//!
//! No external crate is used — the PDF is assembled byte-by-byte in memory and written once.
//! Page images are produced by the frontend (Canvas 2D → JPEG), the width/height are read back
//! from each JPEG's SOF segment.

use crate::error::{AppError, AppResult};
use std::path::Path;

/// A4 portrait at 72 dpi (points).
const MEDIA_W: &str = "595.28";
const MEDIA_H: &str = "841.89";

/// One page of an image-only PDF.
pub struct PdfPageImage {
    pub jpeg: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// Read the pixel size of a JPEG by walking its marker segments until a SOF marker is found.
///
/// Returns `None` for anything that is not a complete-enough JPEG header (no SOF before SOS).
pub fn jpeg_size(b: &[u8]) -> Option<(u32, u32)> {
    if b.len() < 4 || b[0] != 0xFF || b[1] != 0xD8 {
        return None;
    }
    let mut i = 2usize;
    while i + 1 < b.len() {
        if b[i] != 0xFF {
            return None;
        }
        // Skip fill bytes (0xFF padding) before the marker code.
        let mut j = i + 1;
        while j < b.len() && b[j] == 0xFF {
            j += 1;
        }
        if j >= b.len() {
            return None;
        }
        let marker = b[j];
        let seg = j + 1;
        // Standalone markers (no payload).
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            i = seg;
            continue;
        }
        // Start of scan: image data begins, no SOF was seen.
        if marker == 0xDA {
            return None;
        }
        if seg + 1 >= b.len() {
            return None;
        }
        let len = ((b[seg] as usize) << 8) | b[seg + 1] as usize;
        if len < 2 {
            return None;
        }
        let is_sof = matches!(marker, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF);
        if is_sof {
            if seg + 6 >= b.len() {
                return None;
            }
            let h = ((b[seg + 3] as u32) << 8) | b[seg + 4] as u32;
            let w = ((b[seg + 5] as u32) << 8) | b[seg + 6] as u32;
            if w == 0 || h == 0 {
                return None;
            }
            return Some((w, h));
        }
        i = seg + len;
    }
    None
}

/// Escape a PDF literal string (UTF-8 bytes are written as-is).
fn pdf_string(s: &str) -> String {
    s.replace('\\', "\\\\").replace('(', "\\(").replace(')', "\\)")
}

/// Write `images` as a PDF (one page per image) and return the file size in bytes.
pub fn write_pdf(path: &Path, title: &str, version: &str, images: &[PdfPageImage]) -> AppResult<u64> {
    let n = images.len();
    let info_no = 3 + 3 * n;
    let mut objs: Vec<Vec<u8>> = Vec::new();
    // 1: Catalog
    objs.push(b"<< /Type /Catalog /Pages 2 0 R >>".to_vec());
    // 2: Pages
    let kids: Vec<String> = (0..n).map(|k| format!("{} 0 R", 3 + 3 * k)).collect();
    objs.push(format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), n).into_bytes());
    // 3+3k: Page, 4+3k: content stream, 5+3k: image XObject
    for (k, im) in images.iter().enumerate() {
        let page_no = 3 + 3 * k;
        let content_no = page_no + 1;
        let img_no = page_no + 2;
        objs.push(
            format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}] /Resources << /XObject << /Im0 {} 0 R >> >> /Contents {} 0 R >>",
                MEDIA_W, MEDIA_H, img_no, content_no
            )
            .into_bytes(),
        );
        let content = format!("q {} 0 0 {} 0 0 cm /Im0 Do Q", MEDIA_W, MEDIA_H).into_bytes();
        let mut c = format!("<< /Length {} >>\nstream\n", content.len()).into_bytes();
        c.extend_from_slice(&content);
        c.extend_from_slice(b"\nendstream");
        objs.push(c);
        let mut hdr = format!(
            "<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
            im.width,
            im.height,
            im.jpeg.len()
        )
        .into_bytes();
        hdr.extend_from_slice(&im.jpeg);
        hdr.extend_from_slice(b"\nendstream");
        objs.push(hdr);
    }
    // Info
    let now = chrono::Local::now().format("D:%Y%m%d%H%M%S").to_string();
    let creator = format!("数统 V{}", version);
    objs.push(
        format!(
            "<< /Title ({}) /Creator ({}) /Producer ({} · PDF 1.4) /CreationDate ({}) /ModDate ({}) >>",
            pdf_string(title),
            pdf_string(&creator),
            pdf_string(&creator),
            now,
            now
        )
        .into_bytes(),
    );

    // Serialise
    let mut out: Vec<u8> = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    let mut offsets: Vec<usize> = Vec::with_capacity(objs.len());
    for (i, o) in objs.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n", i + 1).as_bytes());
        out.extend_from_slice(o);
        out.extend_from_slice(b"\nendobj\n");
    }
    let xref_at = out.len();
    let total = objs.len() + 1;
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", total).as_bytes());
    for off in &offsets {
        out.extend_from_slice(format!("{:010} 00000 n \n", off).as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R /Info {} 0 R >>\nstartxref\n{}\n%%EOF\n",
            total, info_no, xref_at
        )
        .as_bytes(),
    );
    std::fs::write(path, &out).map_err(|e| AppError::io(format!("写入 PDF 失败：{}", e)))?;
    Ok(out.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_jpeg(w: u32, h: u32) -> Vec<u8> {
        let mut v: Vec<u8> = vec![0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08];
        v.push((h >> 8) as u8);
        v.push((h & 0xFF) as u8);
        v.push((w >> 8) as u8);
        v.push((w & 0xFF) as u8);
        v.extend_from_slice(&[0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
        v.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x08]);
        v.extend_from_slice(&[0x01, 0x02, 0x03, 0x04]);
        v
    }

    #[test]
    fn jpeg_size_reads_sof0() {
        let j = fake_jpeg(1240, 1754);
        assert_eq!(jpeg_size(&j), Some((1240, 1754)));
        assert_eq!(jpeg_size(b"not a jpeg at all"), None);
        // FFD8 followed directly by SOS → no SOF
        let no_sof = [0xFFu8, 0xD8, 0xFF, 0xDA, 0x00, 0x02];
        assert_eq!(jpeg_size(&no_sof), None);
        assert_eq!(jpeg_size(&[]), None);
    }

    #[test]
    fn write_pdf_structure() {
        let dir = std::env::temp_dir().join(format!("shutong_pdf_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("report.pdf");
        let imgs = vec![
            PdfPageImage { jpeg: fake_jpeg(1240, 1754), width: 1240, height: 1754 },
            PdfPageImage { jpeg: fake_jpeg(1240, 1754), width: 1240, height: 1754 },
        ];
        let bytes = write_pdf(&path, "测试报告", crate::APP_VERSION, &imgs).expect("write pdf");
        let raw = std::fs::read(&path).expect("read back");
        assert_eq!(bytes as usize, raw.len());
        assert!(raw.starts_with(b"%PDF-1.4"));
        assert!(raw.ends_with(b"%%EOF\n"));
        let s = String::from_utf8_lossy(&raw).to_string();
        assert!(s.contains("/Count 2"));
        assert_eq!(s.matches("/Type /Page ").count(), 2);
        assert_eq!(s.matches("/Subtype /Image").count(), 2);
        assert!(s.contains("/Filter /DCTDecode"));
        assert!(s.contains("/Creator (数统 V"));
        assert!(raw.windows(4).any(|w| w == b"xref"));
        // startxref points at the xref table
        let idx = s.rfind("startxref\n").expect("startxref");
        let off: usize = s[idx + "startxref\n".len()..].lines().next().unwrap().trim().parse().unwrap();
        assert_eq!(&raw[off..off + 4], b"xref");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_pdf_pages_reference_images() {
        let dir = std::env::temp_dir().join(format!("shutong_pdf_refs_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("refs.pdf");
        let imgs: Vec<PdfPageImage> = (0..2).map(|_| PdfPageImage { jpeg: fake_jpeg(1240, 1754), width: 1240, height: 1754 }).collect();
        write_pdf(&path, "t", crate::APP_VERSION, &imgs).expect("write pdf");
        let s = String::from_utf8_lossy(&std::fs::read(&path).unwrap()).to_string();
        // Pages: kids 3 0 R 6 0 R; page 1 → image 5, content 4; page 2 → image 8, content 7
        assert!(s.contains("/Kids [3 0 R 6 0 R]"));
        assert!(s.contains("/Im0 5 0 R"));
        assert!(s.contains("/Im0 8 0 R"));
        assert!(s.contains("/Contents 4 0 R"));
        assert!(s.contains("/Contents 7 0 R"));
        assert!(s.contains("/Info 9 0 R"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
