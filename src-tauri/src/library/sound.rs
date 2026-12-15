//! Opening a file's sound (KAN-99): the one way in for the player, the
//! print (KAN-41) and the loudness (KAN-35).
//!
//! Symphonia is given the file as it is. When it cannot read it, an
//! ordinary MP3 may still be in there, behind what Symphonia stops at: an
//! ID3v2 tag with a damaged frame, or a RIFF (a WAV whose codec is 0x55,
//! where Symphonia reads only PCM, or a file of the form `RMP3`). The sound
//! is then looked for, and given alone. And it decodes no Opus, which
//! libopus does (KAN-101, `opus.rs`).

use std::fs;
use std::io::{self, BufReader, Read, Seek, SeekFrom};
use std::ops::Range;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;

use rodio::{Decoder, Source};

mod opus;

/// The sound of a file, decoded as it is asked for.
pub type Sound = Box<dyn Source + Send>;

/// Whether Symphonia may seek in the file it opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Seeking {
    /// For the player, which goes wherever it is asked to.
    Always,
    /// For the prints and the loudness, which read on from the start. Not
    /// at first: a seekable MP3 or Ogg gets a duration an unseekable one
    /// has not, which would change the prints made before (KAN-98). Then
    /// yes, for an MP4 whose index (`moov`) comes after its sound:
    /// ffmpeg's default layout, which Symphonia cannot reach otherwise.
    IfNeeded,
}

impl Seeking {
    fn tries(self) -> &'static [bool] {
        match self {
            Self::Always => &[true],
            Self::IfNeeded => &[false, true],
        }
    }
}

/// The sound of `file`, at `path` (its extension is a hint), or why there
/// is none: what Symphonia said of the file as it is.
pub fn open(path: &Path, mut file: fs::File, seeking: Seeking) -> Result<Sound, String> {
    let len = file.metadata().map_err(|e| e.to_string())?.len();
    let hint = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase());
    let refused = match decoder(&file, 0..len, hint.as_deref(), seeking) {
        Ok(sound) => return Ok(sound),
        Err(refused) => refused,
    };
    if let Some(sound) = opus_sound(&file, len) {
        return Ok(Box::new(sound));
    }
    mpeg_sound(&mut file, len)
        .and_then(|sound| decoder(&file, sound, Some("mp3"), seeking).ok())
        .ok_or(refused)
}

/// A decoder of the bytes of `file` in `part`; what the first try said when
/// none reads them.
fn decoder(
    file: &fs::File,
    part: Range<u64>,
    hint: Option<&str>,
    seeking: Seeking,
) -> Result<Sound, String> {
    let mut first = None;
    for seekable in seeking.tries() {
        // A hostile file must not take Kanade down: a panic is a file not
        // read.
        let built = catch_unwind(AssertUnwindSafe(|| {
            let data = Part::of(file, part.clone()).map_err(|e| e.to_string())?;
            let mut builder = Decoder::builder()
                .with_data(BufReader::new(data))
                .with_byte_len(part.end - part.start)
                .with_seekable(*seekable);
            if let Some(hint) = hint {
                builder = builder.with_hint(hint);
            }
            builder.build().map_err(|e| e.to_string())
        }))
        .unwrap_or_else(|_| Err("the decoder panicked".to_owned()));
        match built {
            Ok(sound) => return Ok(Box::new(sound)),
            Err(error) => first.get_or_insert(error),
        };
    }
    Err(first.unwrap_or_default())
}

/// The sound of `file`, `len` bytes long, if it is Opus.
fn opus_sound(file: &fs::File, len: u64) -> Option<opus::Opus> {
    let mut data = Part::of(file, 0..len).ok()?;
    let head: [u8; 4] = read_at(&mut data, 0)?;
    if &head != b"OggS" {
        return None;
    }
    data.rewind().ok()?;
    catch_unwind(AssertUnwindSafe(|| opus::Opus::open(data))).ok()?
}

/// Some bytes of a file, read as if they were the whole of one.
pub struct Part {
    file: fs::File,
    bytes: Range<u64>,
    /// Where the next read is, in the file.
    at: u64,
}

impl Part {
    fn of(file: &fs::File, bytes: Range<u64>) -> io::Result<Self> {
        let mut file = file.try_clone()?;
        let at = file.seek(SeekFrom::Start(bytes.start))?;
        Ok(Self { file, bytes, at })
    }
}

impl Read for Part {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let left = usize::try_from(self.bytes.end.saturating_sub(self.at)).unwrap_or(usize::MAX);
        let asked = buffer.len().min(left);
        let read = self.file.read(&mut buffer[..asked])?;
        self.at += read as u64;
        Ok(read)
    }
}

impl Seek for Part {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let at = match to {
            SeekFrom::Start(n) => self.bytes.start.checked_add(n),
            SeekFrom::Current(n) => self.at.checked_add_signed(n),
            SeekFrom::End(n) => self.bytes.end.checked_add_signed(n),
        }
        .filter(|at| *at >= self.bytes.start)
        .ok_or(io::ErrorKind::InvalidInput)?;
        self.at = self.file.seek(SeekFrom::Start(at))?;
        Ok(self.at - self.bytes.start)
    }
}

/// The tags skipped before the sound, the chunks before its own: more are
/// no music file's, and each is a read.
const MAX_TAGS: usize = 8;
const MAX_CHUNKS: usize = 64;

/// The codec of a WAV that holds an MP3 (`WAVE_FORMAT_MPEGLAYER3`).
pub(super) const MPEG_LAYER_3: u16 = 0x55;

/// Whether the first bytes of a file are those of a WAV.
pub(super) fn is_wav(head: &[u8]) -> bool {
    head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WAVE")
}

/// Whether there is an MP3 in `file` behind something else (`mpeg_sound`).
pub(super) fn holds_mp3(file: &mut fs::File) -> bool {
    file.metadata()
        .is_ok_and(|metadata| mpeg_sound(file, metadata.len()).is_some())
}

/// Where the MP3 is in `file`, `len` bytes long, when something comes
/// before it: after its ID3v2 tags, then in the RIFF they leave, if they
/// do. None when nothing does, and for a WAV of another codec.
fn mpeg_sound(file: &mut (impl Read + Seek), len: u64) -> Option<Range<u64>> {
    let start = after_id3v2(file, len)?;
    let head: [u8; 12] = read_at(file, start)?;
    let [a, b, c, d, _, _, _, _, form @ ..] = head;
    match (&[a, b, c, d], &form) {
        (b"RIFF", b"WAVE") => mpeg_data(file, start + 12, len, false),
        // Its codec is not said: it has only one.
        (b"RIFF", b"RMP3") => mpeg_data(file, start + 12, len, true),
        _ => (start > 0).then_some(start..len),
    }
}

/// Where the ID3v2 tags at the start of `file` end: 0 when it has none.
/// What they hold is not read, only the size they say.
fn after_id3v2(file: &mut (impl Read + Seek), len: u64) -> Option<u64> {
    let mut at = 0;
    for _ in 0..MAX_TAGS {
        let head: [u8; 10] = read_at(file, at)?;
        // Seven bits in each byte of the size.
        let size = &head[6..];
        if !head.starts_with(b"ID3") || size.iter().any(|b| *b >= 0x80) {
            break;
        }
        let size = size.iter().fold(0, |n, b| (n << 7) | u64::from(*b));
        let footer = if head[5] & 0x10 == 0 { 0 } else { 10 };
        at += 10 + size + footer;
        if at >= len {
            return None;
        }
    }
    Some(at)
}

/// Where the `data` of a RIFF is in `file`, its chunks from `at`, if it is
/// an MP3: known to be (`mpeg`), or what its `fmt ` says. A length that goes
/// past the file (a file cut short), or is not written (0), is up to the end
/// of the file.
fn mpeg_data(
    file: &mut (impl Read + Seek),
    mut at: u64,
    len: u64,
    mut mpeg: bool,
) -> Option<Range<u64>> {
    for _ in 0..MAX_CHUNKS {
        let [a, b, c, d, size @ ..]: [u8; 8] = read_at(file, at)?;
        let size = u64::from(u32::from_le_bytes(size));
        let start = at + 8;
        match &[a, b, c, d] {
            b"fmt " => mpeg = u16::from_le_bytes(read_at(file, start)?) == MPEG_LAYER_3,
            b"data" => {
                let end = if size == 0 {
                    len
                } else {
                    len.min(start + size)
                };
                return (mpeg && start < end).then_some(start..end);
            }
            _ => {}
        }
        // A chunk of an odd length is followed by a byte of padding.
        at = start + size + size % 2;
    }
    None
}

/// The `N` bytes of `file` at `at`; none past its end.
fn read_at<const N: usize>(file: &mut (impl Read + Seek), at: u64) -> Option<[u8; N]> {
    let mut bytes = [0; N];
    file.seek(SeekFrom::Start(at)).ok()?;
    file.read_exact(&mut bytes).ok()?;
    Some(bytes)
}

#[cfg(test)]
pub(crate) mod tests;
