//! The lyrics of a track (KAN-37): a `.lrc` beside its file, named like it,
//! shown first, or else the lyrics in its tags. Both are text from
//! anywhere: bounded, decoded whatever their encoding, then parsed and shown
//! as text by the interface (`src/lib/lyrics.ts`). The rules are shared
//! with Ongaku (ONG-29): `docs/paroles.md`.

use std::fs;
use std::io::{ErrorKind, Read};
use std::path::Path;

use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use encoding_rs::{Encoding, UTF_8, UTF_16BE, UTF_16LE};
use serde::Serialize;

use super::fingerprint::fnv1a;
use super::paths;
use super::scan::lyrics_path;
use super::track::{self, MAX_FILE_SIZE};

/// Beyond, a text is no lyrics: it is not read, as in Ongaku.
pub const MAX_LYRICS_BYTES: u64 = 512 * 1024;

/// What was found of a track's lyrics in one place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Found {
    /// Nothing there, or only blanks.
    None,
    /// The text, and the encoding it was read in when not UTF-8
    /// (`Shift_JIS`, `windows-1252`).
    #[serde(rename_all = "camelCase")]
    Text {
        text: String,
        encoding: Option<&'static str>,
    },
    /// Bigger than `MAX_LYRICS_BYTES`: not read.
    TooLarge { bytes: u64 },
    /// Kept online only (OneDrive…): reading it would download it.
    OnlineOnly,
    /// It could not be read: locked, damaged.
    Unreadable { message: String },
}

/// The lyrics of a track, from both places: the interface shows the `.lrc`
/// first, and says when both are there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackLyrics {
    /// The `.lrc` beside the file, named like it.
    pub lrc: Found,
    /// The lyrics in the file's tags.
    pub tags: Found,
    /// What tells this `.lrc` from another (KAN-64), sent back to replace
    /// it: none without a `.lrc`, or when it was not read.
    pub lrc_version: Option<String>,
}

/// The lyrics of the audio file `path`: its `.lrc`, and its tags'.
pub fn read(path: &Path) -> TrackLyrics {
    let (lrc, lrc_version) = match lrc_bytes(&lyrics_path(path)) {
        Ok(bytes) => (lrc_found(&bytes), Some(version_of(&bytes))),
        Err(found) => (found, None),
    };
    TrackLyrics {
        lrc,
        tags: read_tags(path),
        lrc_version,
    }
}

/// The `.lrc` at `path`.
pub(super) fn read_lrc(path: &Path) -> Found {
    lrc_bytes(path).map_or_else(|found| found, |bytes| lrc_found(&bytes))
}

/// What tells the `.lrc` at `path` from another, when it can be read.
pub(super) fn lrc_version(path: &Path) -> Option<String> {
    lrc_bytes(path).ok().map(|bytes| version_of(&bytes))
}

fn version_of(bytes: &[u8]) -> String {
    format!("{:016x}", fnv1a(bytes))
}

fn lrc_found(bytes: &[u8]) -> Found {
    let (text, encoding) = decode(bytes);
    text_found(text, encoding)
}

/// The bytes of the `.lrc` at `path`, read up to the bound only, should it
/// grow meanwhile; else what keeps them from being read (`Found::None`
/// when there is no such file).
fn lrc_bytes(path: &Path) -> Result<Vec<u8>, Found> {
    let io_path = paths::for_io(path);
    let metadata = match fs::metadata(&io_path) {
        Ok(m) if m.is_file() => m,
        Ok(_) => return Err(Found::None),
        Err(e) if e.kind() == ErrorKind::NotFound => return Err(Found::None),
        Err(e) => return Err(unreadable(&e)),
    };
    if paths::is_online_only(&metadata) {
        return Err(Found::OnlineOnly);
    }
    if metadata.len() > MAX_LYRICS_BYTES {
        return Err(Found::TooLarge {
            bytes: metadata.len(),
        });
    }
    let mut bytes = Vec::new();
    fs::File::open(&io_path)
        .and_then(|file| file.take(MAX_LYRICS_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| unreadable(&e))?;
    if u64::try_from(bytes.len()).unwrap_or(u64::MAX) > MAX_LYRICS_BYTES {
        return Err(Found::TooLarge {
            bytes: fs::metadata(&io_path).map_or(MAX_LYRICS_BYTES + 1, |m| m.len()),
        });
    }
    Ok(bytes)
}

/// The lyrics in the tags of the audio file at `path`: not read from a
/// file kept online only, nor from a file gone.
pub(super) fn read_tags(path: &Path) -> Found {
    match fs::metadata(paths::for_io(path)) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Found::None,
        Err(e) => return unreadable(&e),
        Ok(m) if paths::is_online_only(&m) => return Found::OnlineOnly,
        Ok(m) if !m.is_file() || m.len() > MAX_FILE_SIZE => return Found::None,
        Ok(_) => {}
    }
    match track::read_lyrics(path) {
        Ok(None) => Found::None,
        Ok(Some(text)) => {
            let bytes = u64::try_from(text.len()).unwrap_or(u64::MAX);
            if bytes > MAX_LYRICS_BYTES {
                Found::TooLarge { bytes }
            } else {
                text_found(text, None)
            }
        }
        Err(e) => Found::Unreadable { message: e.message },
    }
}

fn unreadable(error: &std::io::Error) -> Found {
    Found::Unreadable {
        message: error.to_string(),
    }
}

/// Lyrics made only of blanks are none.
fn text_found(text: String, encoding: Option<&'static str>) -> Found {
    if text.trim().is_empty() {
        Found::None
    } else {
        Found::Text { text, encoding }
    }
}

/// The text of a `.lrc` whatever its encoding, and the encoding's name when
/// it is not UTF-8. In order: a byte order mark (UTF-8, UTF-16), then UTF-8,
/// then UTF-16 without a mark (a zero byte every other byte), else what
/// Firefox's detector guesses (Shift_JIS, windows-1252, KOI8-R…). Bytes that
/// do not decode become �, never an error.
pub fn decode(bytes: &[u8]) -> (String, Option<&'static str>) {
    let named = |encoding: &'static Encoding| (encoding != UTF_8).then(|| encoding.name());
    if let Some((encoding, mark)) = Encoding::for_bom(bytes) {
        let (text, _) = encoding.decode_without_bom_handling(&bytes[mark..]);
        return (text.into_owned(), named(encoding));
    }
    if let Some(encoding) = utf16_without_mark(bytes) {
        let (text, _) = encoding.decode_without_bom_handling(bytes);
        return (text.into_owned(), named(encoding));
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return (text.to_owned(), None);
    }
    let mut detector = EncodingDetector::new(Iso2022JpDetection::Deny);
    detector.feed(bytes, true);
    let encoding = detector.guess(None, Utf8Detection::Deny);
    let (text, _) = encoding.decode_without_bom_handling(bytes);
    (text.into_owned(), named(encoding))
}

/// UTF-16 written without its mark: text in Latin letters has a zero byte
/// every other byte, after each letter (little-endian, Windows' own) or
/// before it. Other text in UTF-8 or a legacy encoding has no zero bytes.
fn utf16_without_mark(bytes: &[u8]) -> Option<&'static Encoding> {
    let pairs = bytes.len() / 2;
    if pairs == 0 {
        return None;
    }
    let zeros = |offset: usize| {
        bytes
            .iter()
            .skip(offset)
            .step_by(2)
            .filter(|b| **b == 0)
            .count()
    };
    // A third of the pairs: lyrics are mostly letters and spaces.
    let enough = pairs.div_ceil(3);
    if zeros(1) >= enough && zeros(0) == 0 {
        Some(UTF_16LE)
    } else if zeros(0) >= enough && zeros(1) == 0 {
        Some(UTF_16BE)
    } else {
        None
    }
}

#[cfg(test)]
pub(crate) mod tests;
