//! WMA files (KAN-100): the header of Windows Media's ASF container, which
//! lofty does not read. Read only: Kanade does not write a WMA's tags
//! (KAN-7).
//!
//! The header is a list of objects, each a GUID and its size. Kanade reads:
//!
//! - File Properties: the duration, the file's bitrate;
//! - Stream Properties: the codec, the sample rate, the channels and the
//!   bitrate of the first audio stream;
//! - Content Description: the title, the author (the artist), the
//!   description (the comment);
//! - Extended Content Description, and the Metadata and Metadata Library
//!   objects of the Header Extension: the other fields (`WM/AlbumTitle`…)
//!   and the pictures (`WM/Picture`), which Windows Media Player puts in the
//!   Metadata Library past 64 KB.
//!
//! The file comes from anywhere (`track.rs`), so:
//!
//! - every size is checked against the object holding it, and nothing is
//!   allocated before its bytes are read: a size that lies costs nothing;
//! - a value bigger than `ALLOCATION_LIMIT` is stepped over, as lofty does
//!   (a picture so left still says the file has a cover), and the header
//!   keeps `KEPT_LIMIT` bytes and `MAX_FIELDS` fields at most;
//! - an object that goes past the header is a damaged file; a field that
//!   goes past its object ends that object, what it held before is kept.

use std::borrow::Cow;
use std::fmt;
use std::io::{self, Read, Seek, SeekFrom};

use super::names::{MoreNames, NameField};
use super::rating;
use super::track::{ALLOCATION_LIMIT, MAX_NUMBER, Track, YEARS, bounded_number, clean, cover_of};

type Guid = [u8; 16];

// The objects' GUIDs as the file writes them: the first three groups
// little-endian. Checked against Windows' own WMVCORE.DLL.
/// 75B22630-668E-11CF-A6D9-00AA0062CE6C, the file's first bytes.
const HEADER: Guid = [
    0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11, 0xA6, 0xD9, 0x00, 0xAA, 0x00, 0x62, 0xCE, 0x6C,
];
/// 8CABDCA1-A947-11CF-8EE4-00C00C205365.
const FILE_PROPERTIES: Guid = [
    0xA1, 0xDC, 0xAB, 0x8C, 0x47, 0xA9, 0xCF, 0x11, 0x8E, 0xE4, 0x00, 0xC0, 0x0C, 0x20, 0x53, 0x65,
];
/// B7DC0791-A9B7-11CF-8EE6-00C00C205365.
const STREAM_PROPERTIES: Guid = [
    0x91, 0x07, 0xDC, 0xB7, 0xB7, 0xA9, 0xCF, 0x11, 0x8E, 0xE6, 0x00, 0xC0, 0x0C, 0x20, 0x53, 0x65,
];
/// F8699E40-5B4D-11CF-A8FD-00805F5C442B: a stream of sound.
const AUDIO_MEDIA: Guid = [
    0x40, 0x9E, 0x69, 0xF8, 0x4D, 0x5B, 0xCF, 0x11, 0xA8, 0xFD, 0x00, 0x80, 0x5F, 0x5C, 0x44, 0x2B,
];
/// 75B22633-668E-11CF-A6D9-00AA0062CE6C.
const CONTENT_DESCRIPTION: Guid = [
    0x33, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11, 0xA6, 0xD9, 0x00, 0xAA, 0x00, 0x62, 0xCE, 0x6C,
];
/// D2D0A440-E307-11D2-97F0-00A0C95EA850.
const EXTENDED_CONTENT_DESCRIPTION: Guid = [
    0x40, 0xA4, 0xD0, 0xD2, 0x07, 0xE3, 0xD2, 0x11, 0x97, 0xF0, 0x00, 0xA0, 0xC9, 0x5E, 0xA8, 0x50,
];
/// 5FBF03B5-A92E-11CF-8EE3-00C00C205365.
const HEADER_EXTENSION: Guid = [
    0xB5, 0x03, 0xBF, 0x5F, 0x2E, 0xA9, 0xCF, 0x11, 0x8E, 0xE3, 0x00, 0xC0, 0x0C, 0x20, 0x53, 0x65,
];
/// C5F8CBEA-5BAF-4877-8467-AA8C44FA4CCA.
const METADATA: Guid = [
    0xEA, 0xCB, 0xF8, 0xC5, 0xAF, 0x5B, 0x77, 0x48, 0x84, 0x67, 0xAA, 0x8C, 0x44, 0xFA, 0x4C, 0xCA,
];
/// 44231C94-9498-49D1-A141-1D134E457054.
const METADATA_LIBRARY: Guid = [
    0x94, 0x1C, 0x23, 0x44, 0x98, 0x94, 0xD1, 0x49, 0xA1, 0x41, 0x1D, 0x13, 0x4E, 0x45, 0x70, 0x54,
];

/// The names the Content Description's five texts are known by.
const CONTENT_NAMES: [&str; 5] = ["Title", "Author", "Copyright", "Description", "Rating"];
/// The field of the pictures.
const PICTURE: &str = "WM/Picture";

// The types of a field's value. A BOOL is 4 bytes in the Extended Content
// Description, 2 in the Metadata objects: read as a number of its length.
const TEXT: u16 = 0;
const BYTES: u16 = 1;
const BOOL: u16 = 2;
const DWORD: u16 = 3;
const QWORD: u16 = 4;
const WORD: u16 = 5;

/// What the values kept may take in all, in bytes: past it, they are
/// stepped over.
const KEPT_LIMIT: u64 = 64 * 1024 * 1024;
/// The fields and the pictures kept: a real file has a few dozen.
const MAX_FIELDS: usize = 4096;
/// The objects read in the header, and in its extension.
const MAX_OBJECTS: u32 = 4096;
/// A step over this many bytes or fewer reads them, the reader's buffer
/// kept; a longer one seeks.
const SHORT_STEP: u64 = 64 * 1024;

/// What a WMA's header says.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Asf {
    /// The play duration less the preroll; none for a broadcast.
    pub duration_ms: Option<u64>,
    /// The file's highest bitrate, in bits per second (File Properties).
    pub max_bitrate: u32,
    /// The first audio stream.
    pub audio: Option<Audio>,
    /// The fields of the tags, in the file's order; the Content
    /// Description's under the names of `CONTENT_NAMES`.
    pub fields: Vec<(String, Value)>,
    /// The pictures (`WM/Picture`), when asked for.
    pub pictures: Vec<Picture>,
    /// A picture was stepped over: not asked for, or too big.
    pub pictures_left: bool,
}

/// An audio stream, as its WAVEFORMATEX says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Audio {
    /// The format tag: 0x0161 for WMA, 0x0162 WMA Pro, 0x0163 WMA Lossless…
    pub codec: u16,
    pub channels: u16,
    pub sample_rate: u32,
    pub bytes_per_second: u32,
    pub bits: u16,
}

/// A field's value. Byte arrays other than pictures and GUIDs are left.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value {
    Text(String),
    /// A WORD, DWORD, QWORD or BOOL.
    Number(u64),
}

/// A picture of the tags.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Picture {
    /// ID3v2's types of picture: 3 for the front cover.
    pub kind: u8,
    pub mime: String,
    pub description: String,
    pub data: Vec<u8>,
}

/// The type of a front cover.
const FRONT_COVER: u8 = 3;

/// Why a header does not read.
#[derive(Debug)]
pub enum Error {
    /// The disk or the network failed.
    Io(io::Error),
    /// The file ends within its header.
    Truncated,
    /// The header does not hold together.
    Bad(&'static str),
}

/// A size past the object holding it.
const OVERFLOW: &str = "an object or a field goes past the one holding it";

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        if error.kind() == io::ErrorKind::UnexpectedEof {
            Self::Truncated
        } else {
            Self::Io(error)
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => write!(f, "ASF header: {error}"),
            Self::Truncated => f.write_str("ASF header: the file ends within it"),
            Self::Bad(message) => write!(f, "ASF header: {message}"),
        }
    }
}

/// Whether `head`, a file's first bytes, starts an ASF file.
pub fn is_asf(head: &[u8]) -> bool {
    head.starts_with(&HEADER)
}

/// Reads the header of the ASF file `reader` is at the start of; its
/// pictures only when `pictures`.
pub fn read<R: Read + Seek>(reader: R, pictures: bool) -> Result<Asf, Error> {
    read_keeping(reader, pictures, KEPT_LIMIT)
}

/// `read`, keeping `kept` bytes of values at most.
fn read_keeping<R: Read + Seek>(reader: R, pictures: bool, kept: u64) -> Result<Asf, Error> {
    let mut input = Input {
        reader,
        at: 0,
        budget: kept,
    };
    let mut asf = Asf::default();
    if input.array::<16>()? != HEADER {
        return Err(Error::Bad("not an ASF file"));
    }
    let size = u64::from_le_bytes(input.array()?);
    let count = u32::from_le_bytes(input.array()?);
    input.array::<2>()?;
    if size < input.at {
        return Err(Error::Bad(OVERFLOW));
    }
    for _ in 0..count.min(MAX_OBJECTS) {
        let Some((guid, end)) = input.object(size)? else {
            break;
        };
        let read = match guid {
            FILE_PROPERTIES => asf.file_properties(&mut input, end),
            STREAM_PROPERTIES => asf.stream_properties(&mut input, end),
            CONTENT_DESCRIPTION => asf.content_description(&mut input, end),
            EXTENDED_CONTENT_DESCRIPTION => asf.extended(&mut input, end, pictures),
            HEADER_EXTENSION => asf.extension(&mut input, end, pictures),
            _ => Ok(()),
        };
        tolerated(read)?;
        input.step_to(end)?;
    }
    Ok(asf)
}

/// A field that goes wrong ends its object, not the file: what the object
/// held before it is kept. The disk failing, or the file ending, does end
/// the reading.
fn tolerated(read: Result<(), Error>) -> Result<(), Error> {
    match read {
        Err(Error::Bad(_)) => Ok(()),
        other => other,
    }
}

impl Asf {
    fn file_properties<R: Read + Seek>(
        &mut self,
        input: &mut Input<R>,
        end: u64,
    ) -> Result<(), Error> {
        // File ID, file size, creation date, data packets.
        input.step_in(16 + 8 + 8 + 8, end)?;
        let play = input.u64(end)?;
        let _send = input.u64(end)?;
        let preroll = input.u64(end)?;
        let flags = input.u32(end)?;
        // Smallest and biggest data packets.
        input.step_in(4 + 4, end)?;
        self.max_bitrate = input.u32(end)?;
        self.duration_ms = duration(play, preroll, flags);
        Ok(())
    }

    /// The first audio stream's WAVEFORMATEX.
    fn stream_properties<R: Read + Seek>(
        &mut self,
        input: &mut Input<R>,
        end: u64,
    ) -> Result<(), Error> {
        if self.audio.is_some() {
            return Ok(());
        }
        let kind = input.guid(end)?;
        // Error correction type, time offset.
        input.step_in(16 + 8, end)?;
        let specific = input.u32(end)?;
        // Error correction's length, flags, reserved.
        input.step_in(4 + 2 + 4, end)?;
        if kind != AUDIO_MEDIA || specific < 16 {
            return Ok(());
        }
        let codec = input.u16(end)?;
        let channels = input.u16(end)?;
        let sample_rate = input.u32(end)?;
        let bytes_per_second = input.u32(end)?;
        let _block_align = input.u16(end)?;
        let bits = input.u16(end)?;
        self.audio = Some(Audio {
            codec,
            channels,
            sample_rate,
            bytes_per_second,
            bits,
        });
        Ok(())
    }

    fn content_description<R: Read + Seek>(
        &mut self,
        input: &mut Input<R>,
        end: u64,
    ) -> Result<(), Error> {
        let mut lengths = [0_u16; 5];
        for length in &mut lengths {
            *length = input.u16(end)?;
        }
        for (name, length) in CONTENT_NAMES.into_iter().zip(lengths) {
            self.value(
                input,
                Some(name.to_owned()),
                TEXT,
                u64::from(length),
                end,
                false,
            )?;
        }
        Ok(())
    }

    fn extended<R: Read + Seek>(
        &mut self,
        input: &mut Input<R>,
        end: u64,
        pictures: bool,
    ) -> Result<(), Error> {
        for _ in 0..input.u16(end)? {
            let name_length = u64::from(input.u16(end)?);
            let name = input.text(name_length, end)?;
            let kind = input.u16(end)?;
            let length = u64::from(input.u16(end)?);
            self.value(input, name, kind, length, end, pictures)?;
        }
        Ok(())
    }

    /// The Header Extension: the Metadata and Metadata Library objects it
    /// holds.
    fn extension<R: Read + Seek>(
        &mut self,
        input: &mut Input<R>,
        end: u64,
        pictures: bool,
    ) -> Result<(), Error> {
        // Reserved GUID and number.
        input.step_in(16 + 2, end)?;
        let size = u64::from(input.u32(end)?);
        input.fits(size, end)?;
        let data_end = input.at + size;
        for _ in 0..MAX_OBJECTS {
            let Some((guid, end)) = input.object(data_end)? else {
                break;
            };
            if guid == METADATA || guid == METADATA_LIBRARY {
                tolerated(self.metadata(input, end, pictures))?;
            }
            input.step_to(end)?;
        }
        Ok(())
    }

    /// A Metadata or Metadata Library object: the same records, but for
    /// what the first number means (reserved, or a language).
    fn metadata<R: Read + Seek>(
        &mut self,
        input: &mut Input<R>,
        end: u64,
        pictures: bool,
    ) -> Result<(), Error> {
        for _ in 0..input.u16(end)? {
            // Language, stream.
            input.step_in(2 + 2, end)?;
            let name_length = u64::from(input.u16(end)?);
            let kind = input.u16(end)?;
            let length = u64::from(input.u32(end)?);
            let name = input.text(name_length, end)?;
            self.value(input, name, kind, length, end, pictures)?;
        }
        Ok(())
    }

    /// Reads the value of field `name` (none when its name was stepped
    /// over), of `kind` and `length`, or steps over it.
    fn value<R: Read + Seek>(
        &mut self,
        input: &mut Input<R>,
        name: Option<String>,
        kind: u16,
        length: u64,
        end: u64,
        pictures: bool,
    ) -> Result<(), Error> {
        input.fits(length, end)?;
        let Some(name) = name.filter(|name| !name.is_empty()) else {
            return input.step(length);
        };
        let room = self.fields.len() + self.pictures.len() < MAX_FIELDS;
        if name.eq_ignore_ascii_case(PICTURE) {
            if kind != BYTES {
                return input.step(length);
            }
            if pictures && room && input.keep(length) {
                if let Some(picture) = picture(input.bytes(length)?) {
                    self.pictures.push(picture);
                }
            } else {
                self.pictures_left = true;
                input.step(length)?;
            }
            return Ok(());
        }
        let value = match kind {
            TEXT if room && input.keep(length) => {
                let text = utf16(&input.bytes(length)?);
                if text.is_empty() {
                    return Ok(());
                }
                Value::Text(text)
            }
            BOOL | DWORD | QWORD | WORD if room && length <= 8 => {
                Value::Number(little_endian(&input.bytes(length)?))
            }
            _ => return input.step(length),
        };
        self.fields.push((name, value));
        Ok(())
    }

    /// The first value of field `name` (case aside) that says something, as
    /// text: a number written out.
    pub fn text(&self, name: &str) -> Option<Cow<'_, str>> {
        self.values(name).find_map(|value| match value {
            Value::Text(text) if !text.trim().is_empty() => Some(Cow::Borrowed(text.as_str())),
            Value::Text(_) => None,
            Value::Number(n) => Some(Cow::Owned(n.to_string())),
        })
    }

    /// The texts of field `name`: an artist each, for a track of several.
    pub fn texts<'a, 'n>(&'a self, name: &'n str) -> impl Iterator<Item = &'a str> + use<'a, 'n> {
        self.values(name).filter_map(|value| match value {
            Value::Text(text) => Some(text.as_str()),
            Value::Number(_) => None,
        })
    }

    /// The first value of field `name` that is a number, or a text that
    /// reads as one.
    pub fn number(&self, name: &str) -> Option<u64> {
        self.values(name).find_map(|value| match value {
            Value::Text(text) => text.trim().parse().ok(),
            Value::Number(n) => Some(*n),
        })
    }

    /// The values of field `name`, case aside.
    fn values<'a, 'n>(&'a self, name: &'n str) -> impl Iterator<Item = &'a Value> + use<'a, 'n> {
        self.fields
            .iter()
            .filter(move |(field, _)| field.eq_ignore_ascii_case(name))
            .map(|(_, value)| value)
    }

    /// The cover Kanade shows: the front cover, or else the first picture.
    pub fn cover(&self) -> Option<&Picture> {
        self.pictures
            .iter()
            .find(|p| p.kind == FRONT_COVER)
            .or_else(|| self.pictures.first())
    }

    /// The cover, as `cover` finds it, taken out.
    pub fn into_cover(mut self) -> Option<Vec<u8>> {
        let at = self
            .pictures
            .iter()
            .position(|p| p.kind == FRONT_COVER)
            .or_else(|| (!self.pictures.is_empty()).then_some(0))?;
        Some(self.pictures.swap_remove(at).data)
    }
}

/// The duration: the play duration (in 100 ns) less the preroll (in ms),
/// as the format says. VLC's muxer leaves the preroll out of the play
/// duration: one no longer than the preroll is taken as it is. None for a
/// broadcast (bit 0 of the flags), whose durations mean nothing.
fn duration(play: u64, preroll: u64, flags: u32) -> Option<u64> {
    if flags & 1 != 0 {
        return None;
    }
    let play = play / 10_000;
    let ms = if play > preroll { play - preroll } else { play };
    (ms > 0).then_some(ms)
}

/// A `WM/Picture`: its type, its length, its MIME type and description
/// (each ending with a NUL), then its bytes. None when it does not hold
/// together.
fn picture(mut bytes: Vec<u8>) -> Option<Picture> {
    let (&kind, rest) = bytes.split_first()?;
    let (length, rest) = rest.split_first_chunk::<4>()?;
    let length = usize::try_from(u32::from_le_bytes(*length)).ok()?;
    let (mime, rest) = text_and_rest(rest)?;
    let (description, rest) = text_and_rest(rest)?;
    if rest.len() < length {
        return None;
    }
    let start = bytes.len() - rest.len();
    bytes.truncate(start + length);
    bytes.drain(..start);
    Some(Picture {
        kind,
        mime,
        description,
        data: bytes,
    })
}

/// A text ending with a NUL, and what follows the NUL.
fn text_and_rest(bytes: &[u8]) -> Option<(String, &[u8])> {
    let (units, _) = bytes.as_chunks::<2>();
    let units = units.iter().position(|unit| *unit == [0, 0])?;
    let (text, rest) = bytes.split_at_checked(units * 2)?;
    Some((utf16(text), rest.get(2..)?))
}

/// A text in UTF-16, little-endian, up to its first NUL; a unit that does
/// not decode becomes U+FFFD.
fn utf16(bytes: &[u8]) -> String {
    let (units, _) = bytes.as_chunks::<2>();
    let units = units
        .iter()
        .map(|unit| u16::from_le_bytes(*unit))
        .take_while(|unit| *unit != 0);
    char::decode_utf16(units)
        .map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER))
        .collect()
}

/// A number of 8 bytes or fewer, little-endian.
fn little_endian(bytes: &[u8]) -> u64 {
    bytes
        .iter()
        .rev()
        .fold(0, |n, byte| (n << 8) | u64::from(*byte))
}

fn length_of(bytes: usize) -> u64 {
    u64::try_from(bytes).unwrap_or(u64::MAX)
}

/// The file, where it is read, and what may still be kept.
struct Input<R> {
    reader: R,
    /// From the file's start.
    at: u64,
    /// Bytes of values that may still be kept.
    budget: u64,
}

impl<R: Read + Seek> Input<R> {
    fn array<const N: usize>(&mut self) -> Result<[u8; N], Error> {
        let mut bytes = [0; N];
        self.reader.read_exact(&mut bytes)?;
        self.at += length_of(N);
        Ok(bytes)
    }

    /// `length` bytes, allocated as they arrive: a size that lies costs
    /// nothing. The caller bounds `length`.
    fn bytes(&mut self, length: u64) -> Result<Vec<u8>, Error> {
        let mut bytes = Vec::new();
        (&mut self.reader).take(length).read_to_end(&mut bytes)?;
        if length_of(bytes.len()) < length {
            return Err(Error::Truncated);
        }
        self.at += length;
        Ok(bytes)
    }

    /// Steps over `length` bytes.
    fn step(&mut self, length: u64) -> Result<(), Error> {
        if length <= SHORT_STEP {
            let stepped = io::copy(&mut (&mut self.reader).take(length), &mut io::sink())?;
            if stepped < length {
                return Err(Error::Truncated);
            }
        } else {
            let forward = i64::try_from(length).map_err(|_| Error::Bad(OVERFLOW))?;
            self.reader.seek(SeekFrom::Current(forward))?;
        }
        self.at += length;
        Ok(())
    }

    /// Steps to `end`, the end of the object read.
    fn step_to(&mut self, end: u64) -> Result<(), Error> {
        let length = end.checked_sub(self.at).ok_or(Error::Bad(OVERFLOW))?;
        self.step(length)
    }

    /// Whether `length` more bytes are within `end`.
    fn fits(&self, length: u64, end: u64) -> Result<(), Error> {
        if self
            .at
            .checked_add(length)
            .is_some_and(|after| after <= end)
        {
            Ok(())
        } else {
            Err(Error::Bad(OVERFLOW))
        }
    }

    fn step_in(&mut self, length: u64, end: u64) -> Result<(), Error> {
        self.fits(length, end)?;
        self.step(length)
    }

    fn guid(&mut self, end: u64) -> Result<Guid, Error> {
        self.fits(16, end)?;
        self.array()
    }

    fn u16(&mut self, end: u64) -> Result<u16, Error> {
        self.fits(2, end)?;
        Ok(u16::from_le_bytes(self.array()?))
    }

    fn u32(&mut self, end: u64) -> Result<u32, Error> {
        self.fits(4, end)?;
        Ok(u32::from_le_bytes(self.array()?))
    }

    fn u64(&mut self, end: u64) -> Result<u64, Error> {
        self.fits(8, end)?;
        Ok(u64::from_le_bytes(self.array()?))
    }

    /// The next object within `end`: its GUID and where it ends. None when
    /// `end` has no room left for one.
    fn object(&mut self, end: u64) -> Result<Option<(Guid, u64)>, Error> {
        if self.fits(24, end).is_err() {
            return Ok(None);
        }
        let start = self.at;
        let guid = self.guid(end)?;
        let size = self.u64(end)?;
        let object_end = start
            .checked_add(size)
            .filter(|object_end| size >= 24 && *object_end <= end)
            .ok_or(Error::Bad(OVERFLOW))?;
        Ok(Some((guid, object_end)))
    }

    /// Whether a value of `length` bytes may be kept: within
    /// `ALLOCATION_LIMIT`, and the budget, which it then takes from.
    fn keep(&mut self, length: u64) -> bool {
        if length > length_of(ALLOCATION_LIMIT) || length > self.budget {
            return false;
        }
        self.budget -= length;
        true
    }

    /// A field's name of `length` bytes, or none, stepped over, when it may
    /// not be kept.
    fn text(&mut self, length: u64, end: u64) -> Result<Option<String>, Error> {
        self.fits(length, end)?;
        if self.keep(length) {
            Ok(Some(utf16(&self.bytes(length)?)))
        } else {
            self.step(length)?;
            Ok(None)
        }
    }
}

// --- What Kanade keeps of it -------------------------------------------------

/// The format tags of the codecs Windows Media writes: what they tell of
/// the sound beyond « WMA », and whether it is kept without loss.
fn codec(tag: u16) -> (Option<&'static str>, Option<bool>) {
    match tag {
        // WMA 1 and 2 (« Windows Media Audio 9 »): the format says it.
        0x0160 | 0x0161 => (None, Some(false)),
        0x0162 => (Some("WMA Pro"), Some(false)),
        0x0163 => (Some("WMA Lossless"), Some(true)),
        0x000A => (Some("WMA Voice"), Some(false)),
        _ => (None, None),
    }
}

/// A number and its total, as « 3/12 » or « 3 » writes them; a number
/// field has no total. Zero is none.
fn with_total(asf: &Asf, name: &str) -> (Option<u32>, Option<u32>) {
    let Some(text) = asf.text(name) else {
        return (None, None);
    };
    let count = |part: Option<&str>| {
        part.and_then(|p| p.trim().parse::<u32>().ok())
            .filter(|n| (1..=MAX_NUMBER).contains(n))
    };
    let mut parts = text.splitn(2, '/');
    (count(parts.next()), count(parts.next()))
}

/// The year a date starts with: « 2021 », « 2021-06-04 ».
fn year(date: &str) -> Option<u32> {
    date.trim()
        .split(|c: char| !c.is_ascii_digit())
        .next()?
        .parse()
        .ok()
        .filter(|year| YEARS.contains(year))
}

/// Kilobits per second, rounded, from bits per second; none for zero.
fn kbps(bits: u64) -> Option<u32> {
    u32::try_from(bits.saturating_add(500) / 1000)
        .ok()
        .filter(|kbps| *kbps > 0)
}

/// What a WMA's header gives its track, as `read_track` gives a file lofty
/// reads.
pub(super) fn fill(track: &mut Track, asf: &Asf) {
    let text = |name: &str| clean(asf.text(name).as_deref());
    let count = |name: &str| {
        asf.number(name)
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| (1..=MAX_NUMBER).contains(n))
    };
    "WMA".clone_into(&mut track.format);
    track.title = text("Title");
    track.album = text("WM/AlbumTitle");
    let mut more = MoreNames::default();
    let mut names = |field, name| more.read(field, asf.texts(name));
    track.artist = names(NameField::Artist, "Author");
    track.album_artist = names(NameField::AlbumArtist, "WM/AlbumArtist");
    track.genre = names(NameField::Genre, "WM/Genre");
    track.more = more;
    track.composer = text("WM/Composer");
    let (number, tracks) = with_total(asf, "WM/TrackNumber");
    // WM/Track, the older field, counts from 0.
    track.track_number = number.or_else(|| {
        bounded_number(
            asf.number("WM/Track")
                .and_then(|n| u32::try_from(n).ok()?.checked_add(1)),
        )
    });
    let (disc, discs) = with_total(asf, "WM/PartOfSet");
    track.disc_number = disc;
    track.year = asf.text("WM/Year").as_deref().and_then(year);
    track.duration_ms = asf.duration_ms;

    let audio = asf.audio;
    track.bitrate_kbps = audio
        .and_then(|a| kbps(u64::from(a.bytes_per_second) * 8))
        .or_else(|| kbps(u64::from(asf.max_bitrate)));
    track.sample_rate = audio.map(|a| a.sample_rate).filter(|rate| *rate > 0);
    let (codec, lossless) = audio.map_or((None, None), |a| codec(a.codec));
    track.codec = codec.map(str::to_owned);
    track.lossless = lossless;
    // The bits of a lossy sound mean nothing, as lofty has none for an MP3.
    track.bit_depth = audio
        .filter(|_| lossless == Some(true))
        .and_then(|a| u8::try_from(a.bits).ok())
        .filter(|bits| *bits > 0);
    track.has_cover |= !asf.pictures.is_empty() || asf.pictures_left;

    let details = &mut track.details;
    details.channels = audio
        .and_then(|a| u8::try_from(a.channels).ok())
        .filter(|channels| *channels > 0);
    details.compilation = asf
        .text("WM/IsCompilation")
        .is_some_and(|v| v.trim() == "1" || v.trim().eq_ignore_ascii_case("true"));
    details.track_total = tracks.or_else(|| count("TotalTracks"));
    details.disc_total = discs.or_else(|| count("TotalDiscs"));
    details.sort_title = text("WM/TitleSortOrder");
    details.sort_artist = text("WM/ArtistSortOrder");
    details.sort_album_artist = text("WM/AlbumArtistSortOrder");
    details.sort_album = text("WM/AlbumSortOrder");
    details.grouping = text("WM/ContentGroupDescription");
    details.comment = text("Description");
    details.date = text("WM/Year");
    details.original_date =
        text("WM/OriginalReleaseTime").or_else(|| text("WM/OriginalReleaseYear"));
    details.replay_gain_track = text("REPLAYGAIN_TRACK_GAIN");
    details.replay_gain_track_peak = text("REPLAYGAIN_TRACK_PEAK");
    details.replay_gain_album = text("REPLAYGAIN_ALBUM_GAIN");
    details.replay_gain_album_peak = text("REPLAYGAIN_ALBUM_PEAK");
    details.musicbrainz_recording = text("MusicBrainz/Track Id");
    details.musicbrainz_release = text("MusicBrainz/Album Id");
    details.musicbrainz_artist = text("MusicBrainz/Artist Id");
    details.tag_types = if asf.fields.is_empty() && !track.has_cover {
        Vec::new()
    } else {
        vec!["ASF".to_owned()]
    };
    details.cover = asf.cover().map(|cover| cover_of(&cover.data));
    details.rating = asf
        .number("WM/SharedUserRating")
        .and_then(rating::from_shared_user_rating);
}

/// The pictures, as `track::read_pictures` gives them: each with whether it
/// is a front cover.
pub(super) fn lofty_pictures(asf: Asf) -> Vec<(lofty::picture::Picture, bool)> {
    use lofty::picture::{MimeType, Picture as Lofty, PictureType};
    asf.pictures
        .into_iter()
        .map(|p| {
            let mut built = Lofty::unchecked(p.data)
                .pic_type(PictureType::from_u8(p.kind))
                .mime_type(MimeType::from_str(&p.mime));
            if !p.description.is_empty() {
                built = built.description(p.description);
            }
            (built.build(), p.kind == FRONT_COVER)
        })
        .collect()
}

#[cfg(test)]
pub(crate) mod tests;
