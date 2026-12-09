//! The year of an ID3v2 date that lofty dropped (KAN-97). Read leniently
//! (`ParsingMode::Relaxed`), lofty leaves out a date frame it cannot parse
//! ("12/22/2011", "2005.12.xx"), its text with it: the year is taken back
//! here when it reads simply, four digits at the start or the end.
//!
//! Only the tag at the start of the file, frame headers read one by one, a
//! frame skipped without being read: a cover of 10 MB costs a seek. A tag
//! unsynchronised, or a frame compressed or encrypted, gives no year.

use std::fs;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

use super::paths;

/// The date frames, by ID3v2 version: the recording time of v2.4 and the
/// year of v2.3 (some taggers write either in either), v2.2's year.
const DATE_FRAMES: &[&[u8]] = &[b"TDRC", b"TYER"];
const DATE_FRAME_V22: &[u8] = b"TYE";

/// A date longer than this is not a date: skipped unread.
const MAX_DATE_BYTES: u32 = 256;

/// The year the date frame of the file's ID3v2 tag gives; none without a
/// tag, a frame, or a year that reads simply.
pub(super) fn year(path: &Path) -> Option<u32> {
    let file = fs::File::open(paths::for_io(path)).ok()?;
    read_year(&mut io::BufReader::new(file)).ok().flatten()
}

fn read_year(reader: &mut (impl Read + Seek)) -> io::Result<Option<u32>> {
    let mut header = [0_u8; 10];
    reader.read_exact(&mut header)?;
    if &header[..3] != b"ID3" {
        return Ok(None);
    }
    let version = header[3];
    let flags = header[5];
    // Unsynchronised, the bytes need undoing first; v2.2 compressed.
    if flags & 0x80 != 0 || (version == 2 && flags & 0x40 != 0) {
        return Ok(None);
    }
    let size = u64::from(syncsafe(&header[6..10]));
    let mut at = 0_u64;
    if version >= 3 && flags & 0x40 != 0 {
        let mut extended = [0_u8; 4];
        reader.read_exact(&mut extended)?;
        // v2.3 does not count its own size, v2.4 does.
        let skip = if version == 3 {
            u64::from(u32::from_be_bytes(extended))
        } else {
            u64::from(syncsafe(&extended)).saturating_sub(4)
        };
        reader.seek(SeekFrom::Current(i64::try_from(skip).unwrap_or(i64::MAX)))?;
        at = skip + 4;
    }
    let (id_len, head_len) = if version == 2 { (3, 6) } else { (4, 10) };
    while at + head_len <= size {
        let mut head = [0_u8; 10];
        reader.read_exact(&mut head[..usize::try_from(head_len).unwrap_or(10)])?;
        at += head_len;
        let id = &head[..id_len];
        if id[0] == 0 {
            // Padding: no frame after it.
            return Ok(None);
        }
        let frame_size = match version {
            2 => u32::from_be_bytes([0, head[3], head[4], head[5]]),
            3 => u32::from_be_bytes([head[4], head[5], head[6], head[7]]),
            _ => syncsafe(&head[4..8]),
        };
        let plain = version == 2 || head[9] == 0;
        let wanted = if version == 2 {
            id == DATE_FRAME_V22
        } else {
            DATE_FRAMES.contains(&id)
        };
        if wanted && plain && frame_size <= MAX_DATE_BYTES {
            let mut data = vec![0_u8; usize::try_from(frame_size).unwrap_or(0)];
            reader.read_exact(&mut data)?;
            if let Some(year) = text(&data).as_deref().and_then(year_in) {
                return Ok(Some(year));
            }
        } else {
            reader.seek(SeekFrom::Current(i64::from(frame_size)))?;
        }
        at += u64::from(frame_size);
    }
    Ok(None)
}

/// Seven bits of each byte, as ID3v2 writes its sizes.
fn syncsafe(bytes: &[u8]) -> u32 {
    bytes
        .iter()
        .fold(0, |size, byte| (size << 7) | u32::from(byte & 0x7f))
}

/// The text of a text frame: its encoding byte, then the text. An odd
/// UTF-16 length loses its last byte.
fn text(data: &[u8]) -> Option<String> {
    let (&encoding, body) = data.split_first()?;
    let utf16 = |body: &[u8], big: bool| {
        let units: Vec<u16> = body
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&pair| {
                if big {
                    u16::from_be_bytes(pair)
                } else {
                    u16::from_le_bytes(pair)
                }
            })
            .collect();
        String::from_utf16_lossy(&units)
    };
    Some(match encoding {
        0 => body.iter().map(|&b| char::from(b)).collect(),
        1 => match body {
            [0xff, 0xfe, rest @ ..] => utf16(rest, false),
            [0xfe, 0xff, rest @ ..] => utf16(rest, true),
            _ => utf16(body, false),
        },
        2 => utf16(body, true),
        3 => String::from_utf8_lossy(body).into_owned(),
        _ => return None,
    })
}

/// Four digits at the start or the end of `text`, neither part of a longer
/// number: "12/22/2011", "2005.12.xx", "2012\02012". Not year 0.
fn year_in(text: &str) -> Option<u32> {
    let text = text.trim_matches(|c: char| c.is_whitespace() || c == '\0');
    let leading = text.bytes().take_while(u8::is_ascii_digit).count();
    let trailing = text.bytes().rev().take_while(u8::is_ascii_digit).count();
    let digits = if leading == 4 {
        &text[..4]
    } else if trailing == 4 {
        &text[text.len() - 4..]
    } else {
        return None;
    };
    digits.parse().ok().filter(|year| *year > 0)
}

#[cfg(test)]
pub(super) mod tests {
    use std::io::Cursor;

    use super::*;

    /// An ID3v2 tag of `version` holding `frames` (id, body), as the tests
    /// write their damaged files.
    pub(in crate::library) fn tag(version: u8, frames: &[(&[u8], Vec<u8>)]) -> Vec<u8> {
        let mut body = Vec::new();
        for (id, data) in frames {
            body.extend_from_slice(id);
            let size = u32::try_from(data.len()).unwrap();
            match version {
                2 => body.extend_from_slice(&size.to_be_bytes()[1..]),
                3 => body.extend_from_slice(&size.to_be_bytes()),
                _ => body.extend_from_slice(&syncsafe_bytes(size)),
            }
            if version != 2 {
                body.extend_from_slice(&[0, 0]);
            }
            body.extend_from_slice(data);
        }
        // Some padding, as taggers leave.
        body.extend_from_slice(&[0; 16]);
        let mut tag = b"ID3".to_vec();
        tag.extend_from_slice(&[version, 0, 0]);
        tag.extend_from_slice(&syncsafe_bytes(u32::try_from(body.len()).unwrap()));
        tag.extend_from_slice(&body);
        tag
    }

    fn syncsafe_bytes(size: u32) -> [u8; 4] {
        [
            u8::try_from((size >> 21) & 0x7f).unwrap(),
            u8::try_from((size >> 14) & 0x7f).unwrap(),
            u8::try_from((size >> 7) & 0x7f).unwrap(),
            u8::try_from(size & 0x7f).unwrap(),
        ]
    }

    /// A text frame's body in Latin-1.
    pub(in crate::library) fn latin1(text: &str) -> Vec<u8> {
        let mut data = vec![0];
        data.extend(text.chars().map(|c| u8::try_from(u32::from(c)).unwrap()));
        data
    }

    fn year_of(bytes: Vec<u8>) -> Option<u32> {
        read_year(&mut Cursor::new(bytes)).unwrap_or(None)
    }

    #[test]
    fn reads_the_year_of_a_date_written_badly() {
        for (date, year) in [
            ("12/22/2011", Some(2011)),
            ("o3/30/2012", Some(2012)),
            ("2005.12.xx", Some(2005)),
            ("2012\u{0}2012", Some(2012)),
            (" 1999 ", Some(1999)),
            ("2021-06-04T10:00", Some(2021)),
            ("12/22/11", None),
            ("20111", None),
            ("0000", None),
            ("vers 1970-75", None),
            ("", None),
        ] {
            assert_eq!(year_in(date), year, "{date:?}");
            assert_eq!(
                year_of(tag(3, &[(b"TYER", latin1(date))])),
                year,
                "{date:?}"
            );
        }
    }

    #[test]
    fn reads_every_version_and_encoding() {
        let utf16 = |big: bool, bom: bool| {
            let mut data = vec![if big && !bom { 2 } else { 1 }];
            if bom {
                data.extend_from_slice(if big { &[0xfe, 0xff] } else { &[0xff, 0xfe] });
            }
            for unit in "12/22/2011".encode_utf16() {
                data.extend_from_slice(&if big {
                    unit.to_be_bytes()
                } else {
                    unit.to_le_bytes()
                });
            }
            data
        };
        let mut utf8 = vec![3];
        utf8.extend_from_slice("2011 été".as_bytes());
        let mut odd = utf16(false, true);
        odd.push(0x32);
        for (version, id, data) in [
            (4, &b"TDRC"[..], latin1("2011/12/22")),
            (3, b"TDRC", utf16(false, true)),
            (4, b"TYER", utf16(true, true)),
            (4, b"TDRC", utf16(true, false)),
            (4, b"TDRC", utf16(false, false)),
            (3, b"TYER", utf8),
            (3, b"TYER", odd),
            (2, b"TYE", latin1("12/22/2011")),
        ] {
            assert_eq!(
                year_of(tag(version, &[(id, data.clone())])),
                Some(2011),
                "v2.{version} {data:?}"
            );
        }
    }

    #[test]
    fn skips_the_other_frames_unread() {
        let cover = vec![0; 100_000];
        let bytes = tag(
            3,
            &[
                (b"TIT2", latin1("So What")),
                (b"APIC", cover),
                (b"TYER", latin1("bientôt")),
                (b"TDRC", latin1("12/22/2011")),
            ],
        );
        assert_eq!(year_of(bytes), Some(2011));
        // A date too long to be one is not read.
        let long = latin1(&format!("{}2011", " ".repeat(300)));
        assert_eq!(year_of(tag(3, &[(b"TYER", long)])), None);
    }

    #[test]
    fn gives_no_year_when_the_tag_does_not_read_simply() {
        // No tag, no date, an unknown encoding.
        assert_eq!(year_of(b"fLaC and more bytes".to_vec()), None);
        assert_eq!(year_of(tag(3, &[(b"TIT2", latin1("2011"))])), None);
        assert_eq!(year_of(tag(3, &[(b"TYER", vec![9, b'2', b'0'])])), None);
        assert_eq!(year_of(tag(3, &[(b"TYER", Vec::new())])), None);
        // Unsynchronised, or compressed (v2.2).
        for flag in [0x80, 0x40] {
            let mut bytes = tag(
                if flag == 0x40 { 2 } else { 3 },
                &[(b"TYE", latin1("2011"))],
            );
            bytes[5] = flag;
            assert_eq!(year_of(bytes), None);
        }
        // A frame compressed or encrypted.
        let mut bytes = tag(3, &[(b"TYER", latin1("2011"))]);
        bytes[19] = 0x80;
        assert_eq!(year_of(bytes), None);
        // Cut short.
        let bytes = tag(3, &[(b"TYER", latin1("12/22/2011"))]);
        assert_eq!(year_of(bytes[..15].to_vec()), None);
        assert_eq!(year_of(b"ID3".to_vec()), None);
        // A file that does not open.
        assert_eq!(year(Path::new("C:\\nowhere\\gone.mp3")), None);
    }

    #[test]
    fn skips_an_extended_header() {
        for version in [3, 4] {
            let mut bytes = tag(version, &[(b"TYER", latin1("12/22/2011"))]);
            bytes[5] = 0x40;
            // Six bytes of extended header after its size.
            let extended: [u8; 10] = if version == 3 {
                [0, 0, 0, 6, 0, 0, 0, 0, 0, 0]
            } else {
                [0, 0, 0, 10, 1, 0, 0, 0, 0, 0]
            };
            bytes.splice(10..10, extended);
            let size = syncsafe(&bytes[6..10]) + 10;
            bytes[6..10].copy_from_slice(&syncsafe_bytes(size));
            assert_eq!(year_of(bytes), Some(2011), "v2.{version}");
        }
    }
}
