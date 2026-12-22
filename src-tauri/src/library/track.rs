//! One audio file: is it music, and what do its tags say.
//!
//! The files come from anywhere (downloads, old CD rips, truncated copies,
//! files made on purpose): reading one never takes Kanade down. A panic in
//! lofty is caught, each tag item is capped in memory, and an error says
//! whether trying again later may help (`ReadErrorKind`).

use std::cell::Cell;
use std::fmt;
use std::fs;
use std::io::{self, Read, Seek};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use lofty::config::{GlobalOptions, ParseOptions, ParsingMode, apply_global_options};
use lofty::error::{AllocationError, FileParseError};
use lofty::file::{FileType, TaggedFile};
use lofty::iff::wav::{WavFile, WavFormat};
use lofty::mp4::{Mp4Codec, Mp4File};
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use lofty::tag::{ItemKey, Tag, TagType};
use serde::{Deserialize, Serialize};

use super::names::{MoreNames, NameField};
use super::rating::Rated;
use super::unreadable::ReadCause;

/// What a reading of a file gives (KAN-26): a file indexed by a Kanade
/// that read less is read again at the next scan, its print kept (the
/// sound did not change). Reading more of the files = raising it: 2 reads
/// the ratings (KAN-49), 3 the WMA files (KAN-100), 4 the files whose tags
/// are damaged (KAN-97), 5 the codec of a WAV and the tags around it
/// (KAN-125), 6 every artist and genre of the tags that hold several
/// (KAN-59).
pub const READ_VERSION: i64 = 6;

/// Extensions of the audio files Kanade lists, in lower case.
pub const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "m4a", "m4b", "mp4", "aac", "ogg", "oga", "opus", "wav", "aif", "aiff", "wv",
    "ape", "mpc", "spx", "wma",
];

/// The most memory lofty may take for one tag item (a cover, a text): a
/// file announcing more is read without its covers.
pub const ALLOCATION_LIMIT: usize = 16 * 1024 * 1024;

/// Files bigger than this are not read: no audio file of a music library
/// comes near it, a file that does is something else.
pub const MAX_FILE_SIZE: u64 = 4 * 1024 * 1024 * 1024;

/// Characters kept per tag value: a title of 10 MB has no place in the index.
pub const MAX_TAG_CHARS: usize = 1024;

/// The highest track or disc number, or total, kept from a file, and the
/// highest the tag editor writes. Past it a tag is damaged or hostile: its
/// number is left out, as a long text is cut (KAN-84), for the interface
/// counts up to it (the tracks missing from an album).
pub const MAX_NUMBER: u32 = 9999;

/// The years kept from a file: four digits at most, as the editor writes.
pub const YEARS: std::ops::RangeInclusive<u32> = 1..=9999;

/// A track or disc number, or their total, within `MAX_NUMBER`.
pub(super) fn bounded_number(number: Option<u32>) -> Option<u32> {
    number.filter(|n| *n <= MAX_NUMBER)
}

/// A year within `YEARS`.
pub(super) fn bounded_year(year: Option<u32>) -> Option<u32> {
    year.filter(|year| YEARS.contains(year))
}

/// What the index keeps about one audio file. Missing tags are `None`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Track {
    pub path: String,
    pub stamp: FileStamp,
    pub format: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub duration_ms: Option<u64>,
    pub bitrate_kbps: Option<u32>,
    pub has_cover: bool,
    // KAN-26: the list's « Compositeur » and « Qualité » columns.
    pub composer: Option<String>,
    pub sample_rate: Option<u32>,
    pub bit_depth: Option<u8>,
    /// The codec inside an MP4 (AAC, ALAC), a WMA (WMA Pro, WMA Lossless)
    /// or a WAV that is not of plain samples (MP3), which its format alone
    /// does not tell; None for the other formats.
    pub codec: Option<String>,
    /// Whether the sound is kept without loss (FLAC, ALAC, WAV…); None
    /// when unknown (a file not read).
    pub lossless: Option<bool>,
    /// The artists, the album's artists and the genres after the first of
    /// each, when the tags hold several (KAN-59).
    pub more: MoreNames,
    /// The rest of what was read, for the screens that will need it.
    pub details: TrackDetails,
}

/// What the index keeps of a file beyond the list's columns (KAN-26), as
/// JSON: for ReplayGain (KAN-35), MusicBrainz (KAN-30) and the health
/// checks (KAN-47). A value missing is left out of the JSON, and read as
/// missing; one Kanade no longer reads (`lyrics`, KAN-130) is read past.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TrackDetails {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channels: Option<u8>,
    #[serde(skip_serializing_if = "is_false")]
    pub compilation: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub track_total: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disc_total: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_album_artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_album: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grouping: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    /// The recording date as the tag writes it (2021, 2021-06-04).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    /// The first release's date: a reissue keeps the original's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_date: Option<String>,
    /// ReplayGain as the tags write it (-6.20 dB, 0.988525).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replay_gain_track: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replay_gain_track_peak: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replay_gain_album: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replay_gain_album_peak: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub musicbrainz_recording: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub musicbrainz_release: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub musicbrainz_artist: Option<String>,
    /// The blocks of tags the file holds, in its order: ID3v2.3, ID3v1…
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tag_types: Vec<String>,
    /// Two blocks say different things (`tags_disagree`).
    #[serde(skip_serializing_if = "is_false")]
    pub tags_disagree: bool,
    /// The cover Kanade shows, as found in the tags.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cover: Option<CoverInfo>,
    /// The content is not what the extension says (an MP3 named `.flac`).
    #[serde(skip_serializing_if = "is_false")]
    pub extension_mismatch: bool,
    /// When the file was created on this disk.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_ms: Option<i64>,
    /// The rating in the file's tags, in stars (KAN-49, rating.rs): the
    /// index takes it for a track that has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rating: Option<u8>,
    /// Its tags do not read, even leniently: the sound's properties only
    /// (KAN-97). The health checks say so.
    #[serde(skip_serializing_if = "is_false")]
    pub tags_unreadable: bool,
}

/// A track's cover, for the health checks (too small, too heavy, not
/// square, different within an album).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverInfo {
    /// None when the image's header does not read.
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub bytes: u64,
    /// FNV-1a of its bytes: the same image in two tracks has the same one.
    pub hash: u64,
}

/// For serde, which passes a reference.
fn is_false(value: &bool) -> bool {
    !value
}

impl Track {
    /// A track known only by its file: no tags, the format from the
    /// extension (files that could not be read).
    pub fn bare(path: String, stamp: FileStamp) -> Self {
        let format = extension(Path::new(&path))
            .unwrap_or_default()
            .to_ascii_uppercase();
        Self {
            path,
            stamp,
            format,
            title: None,
            artist: None,
            album_artist: None,
            album: None,
            track_number: None,
            disc_number: None,
            year: None,
            genre: None,
            duration_ms: None,
            bitrate_kbps: None,
            has_cover: false,
            composer: None,
            sample_rate: None,
            bit_depth: None,
            codec: None,
            lossless: None,
            more: MoreNames::default(),
            details: TrackDetails::default(),
        }
    }

    /// All its artists, as one text (names.rs).
    pub fn artist_text(&self) -> Option<String> {
        self.more.joined(NameField::Artist, self.artist.clone())
    }

    /// The title to show: the tag, or else the file name without its extension.
    pub fn display_title(&self) -> String {
        self.title.clone().unwrap_or_else(|| {
            Path::new(&self.path)
                .file_stem()
                .map_or_else(String::new, |s| s.to_string_lossy().into_owned())
        })
    }
}

/// Size and modification time of a file: a scan re-reads a file only when
/// they change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileStamp {
    pub size: u64,
    pub modified_ms: i64,
}

impl FileStamp {
    pub fn of(details: &impl super::paths::Details) -> Self {
        let modified_ms = details
            .modified_at()
            .ok()
            .and_then(ms_since_epoch)
            .unwrap_or(0);
        Self {
            size: details.size(),
            modified_ms,
        }
    }
}

/// Why a file could not be read, which decides whether a scan tries again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReadErrorKind {
    /// The file could not be opened or read (locked by another program,
    /// permission, network share): tried again at every scan.
    Access,
    /// The file was read but its content is not usable audio (damaged,
    /// truncated, too big): tried again only once the file changes.
    Content,
    /// lofty panicked on it: caught, treated as damaged content, and worth
    /// reporting to lofty.
    Panic,
}

impl ReadErrorKind {
    /// Whether a scan should read the file again even if it did not change.
    pub fn retry(self) -> bool {
        self == Self::Access
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadError {
    pub kind: ReadErrorKind,
    /// What the user is told (KAN-102).
    pub cause: ReadCause,
    /// What Windows or the reader said, kept for whoever looks for a bug.
    pub message: String,
}

impl ReadError {
    pub fn access(error: &io::Error) -> Self {
        Self {
            kind: ReadErrorKind::Access,
            cause: ReadCause::of_access(error),
            message: error.to_string(),
        }
    }

    pub fn content(message: impl Into<String>) -> Self {
        Self {
            kind: ReadErrorKind::Content,
            cause: ReadCause::Damaged,
            message: message.into(),
        }
    }

    /// The reason in a sentence, and what the reader said when it tells
    /// more: the errors of a scan show it.
    pub fn for_user(&self) -> String {
        let sentence = self.cause.sentence();
        match self.cause {
            ReadCause::Unreachable | ReadCause::Damaged => {
                format!("{sentence} ({})", self.message)
            }
            _ => sentence.to_owned(),
        }
    }
}

impl fmt::Display for ReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

pub(super) fn extension(path: &Path) -> Option<String> {
    path.extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
}

/// Whether Kanade lists this file, judging by its extension.
pub fn is_audio_file(path: &Path) -> bool {
    extension(path).is_some_and(|e| AUDIO_EXTENSIONS.contains(&e.as_str()))
}

/// lofty's limits, set once on each thread that reads files: lofty keeps
/// its options per thread.
pub(super) fn configure_lofty() {
    thread_local! {
        static DONE: Cell<bool> = const { Cell::new(false) };
    }
    DONE.with(|done| {
        if !done.replace(true) {
            apply_global_options(GlobalOptions::new().allocation_limit(ALLOCATION_LIMIT));
        }
    });
}

/// Reads the tags and audio properties of one file. A damaged or hostile
/// file gives an error, never a panic nor an unbounded allocation.
///
/// An error on its content says what the file looks like (KAN-102).
pub fn read_track(path: &Path, stamp: FileStamp) -> Result<Track, ReadError> {
    read_track_at(path, path, stamp).map_err(|mut error| {
        if error.kind != ReadErrorKind::Access && error.cause != ReadCause::TooLarge {
            error.cause = ReadCause::of_content(path, error.cause == ReadCause::CutShort);
        }
        error
    })
}

/// The track of the file at `path`, read from the bytes at `from`: a copy
/// written and checked, before it takes the file's place (tag_write.rs,
/// KAN-83). Its name, and so its format when the content does not say it,
/// is the one of `path`.
pub(super) fn read_track_at(
    path: &Path,
    from: &Path,
    stamp: FileStamp,
) -> Result<Track, ReadError> {
    let path_str = path
        .to_str()
        .ok_or_else(|| ReadError::content(format!("path is not valid UTF-8: {}", path.display())))?
        .to_owned();
    let mut track = Track::bare(path_str, stamp);
    if stamp.size > MAX_FILE_SIZE {
        return Err(ReadError {
            cause: ReadCause::TooLarge,
            ..ReadError::content(format!("file too large to be audio ({} bytes)", stamp.size))
        });
    }

    configure_lofty();
    let parsed = match parse_at(path, from, true) {
        Err(failure) if failure.allocation => {
            // A cover (or a tag item) bigger than ALLOCATION_LIMIT: the
            // tags without the covers, and the file does have one.
            track.has_cover = true;
            parse_at(path, from, false).map_err(|f| f.error)?
        }
        other => other.map_err(|f| f.error)?,
    };
    let parsed = match parsed {
        Opened::Lofty(parsed) => parsed,
        Opened::Wma(asf, created_ms) => {
            super::asf::fill(&mut track, &asf);
            track.details.extension_mismatch = extension(path).as_deref() != Some(WMA);
            track.details.created_ms = created_ms;
            return Ok(track);
        }
    };
    let tagged = &parsed.file;
    let file_type = parsed.format;
    track.format = format_name(file_type).to_owned();

    let properties = tagged.properties();
    let duration_ms = u64::try_from(properties.duration().as_millis()).unwrap_or(u64::MAX);
    track.duration_ms = (duration_ms > 0).then_some(duration_ms);
    track.bitrate_kbps = properties
        .audio_bitrate()
        .or_else(|| properties.overall_bitrate())
        .filter(|b| *b > 0);
    track.sample_rate = properties.sample_rate().filter(|r| *r > 0);
    track.codec = parsed.codec.and_then(|c| c.name).map(str::to_owned);
    track.lossless = parsed
        .codec
        .map_or_else(|| lossless(file_type), |c| Some(c.lossless));
    // The bits of a lossy sound mean nothing, though a WAV gives some.
    track.bit_depth = properties
        .bit_depth()
        .filter(|b| *b > 0 && track.lossless != Some(false));
    track.has_cover |= tagged.tags().iter().any(|t| t.picture_count() > 0);

    if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
        fill_from_tag(&mut track, tag);
        details_from_tag(&mut track.details, tag);
        if file_type == FileType::Opus {
            r128_gains(&mut track.details, tag);
        }
    }
    match parsed.tags {
        // lofty left out a date it could not parse: its year, when it
        // reads simply.
        TagsRead::Lenient if track.year.is_none() => {
            track.year = bounded_year(super::id3v2_year::year(from));
        }
        TagsRead::Unreadable => track.details.tags_unreadable = true,
        _ => {}
    }
    let details = &mut track.details;
    details.channels = properties.channels().filter(|c| *c > 0);
    details.tag_types = tagged
        .tags()
        .iter()
        .map(|t| tag_type_name(t.tag_type(), parsed.id3v2_version))
        .collect();
    details.tags_disagree = tags_disagree(tagged.tags());
    details.cover = cover_info(tagged);
    details.extension_mismatch = extension_mismatch(path, file_type);
    details.created_ms = parsed.created_ms;
    details.rating = parsed.stars;
    Ok(track)
}

/// The cover in a file's tags: the front cover, or else the first picture.
/// None when the file has none, cannot be read, or holds one bigger than
/// `ALLOCATION_LIMIT` (lofty refuses it).
pub fn read_cover(path: &Path) -> Option<Vec<u8>> {
    configure_lofty();
    let tagged = match parse(path, true).ok()? {
        Opened::Lofty(parsed) => parsed.file,
        Opened::Wma(asf, _) => return asf.into_cover(),
    };
    let pictures = || tagged.tags().iter().flat_map(Tag::pictures);
    pictures()
        .find(|p| p.pic_type() == PictureType::CoverFront)
        .or_else(|| pictures().next())
        .map(|p| p.data().to_vec())
}

/// Every picture in the file's tags, each with whether Kanade takes it for
/// a front cover (cover_write.rs, `front_covers`); None when the file does
/// not read (KAN-33).
pub fn read_pictures(path: &Path) -> Option<Vec<(lofty::picture::Picture, bool)>> {
    configure_lofty();
    let tagged = match parse(path, true).ok()? {
        Opened::Lofty(parsed) => parsed.file,
        Opened::Wma(asf, _) => return Some(super::asf::lofty_pictures(asf)),
    };
    let fronts = super::cover_write::front_covers(&tagged);
    Some(
        tagged
            .tags()
            .iter()
            .flat_map(Tag::pictures)
            .map(|p| (p.clone(), fronts.iter().any(|f| std::ptr::eq(*f, p))))
            .collect(),
    )
}

pub(super) struct ParseFailure {
    pub(super) error: ReadError,
    /// lofty refused an item bigger than ALLOCATION_LIMIT.
    pub(super) allocation: bool,
}

/// A file read by its content: by lofty, or as a WMA (KAN-100), which
/// lofty does not read.
enum Opened {
    Lofty(Parsed),
    /// Its header, and when the file was created.
    Wma(super::asf::Asf, Option<i64>),
}

/// The extension of a WMA file, whose content is ASF.
const WMA: &str = "wma";

/// How far a file's tags read (KAN-97).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TagsRead {
    /// As lofty reads them by default (`BestAttempt`).
    Whole,
    /// Leniently: lofty left out what it could not parse (`Relaxed`), or
    /// read the file as its extension says.
    Lenient,
    /// Not at all: the sound's properties only.
    Unreadable,
}

/// One lofty read, and what it tells beyond lofty's generic file.
pub(super) struct Parsed {
    pub(super) file: TaggedFile,
    /// The format Kanade says it is of: the one it was read as, but for an
    /// MP3 in a WAV (`in_wav_header`).
    format: FileType,
    /// How far its tags read.
    tags: TagsRead,
    codec: Option<Codec>,
    /// The rating in the tags, in stars.
    stars: Option<u8>,
    /// The version of the ID3v2 block the file starts with (3 for v2.3).
    id3v2_version: Option<u8>,
    created_ms: Option<i64>,
}

/// The ways a file is read, each tried only when the one before failed on
/// the file's content (KAN-97): lofty's default; leniently, a date that does
/// not parse left out; as its extension says (bytes between the tag and the
/// sound make an MP3 look like AAC, a cut RIFF header like a WAV); without
/// its tags (a text frame that overflows its tag, or of an odd UTF-16
/// length, fails even leniently). The format: by its content, or else by its
/// extension.
const WAYS: [Way; 5] = [
    Way(ParsingMode::BestAttempt, ByName::Unless, TagsRead::Whole),
    Way(ParsingMode::Relaxed, ByName::Unless, TagsRead::Lenient),
    Way(ParsingMode::Relaxed, ByName::Always, TagsRead::Lenient),
    Way(ParsingMode::Relaxed, ByName::Unless, TagsRead::Unreadable),
    Way(ParsingMode::Relaxed, ByName::Always, TagsRead::Unreadable),
];

/// One way of reading a file: lofty's mode, the format, and the tags read
/// (`Unreadable`: none).
struct Way(ParsingMode, ByName, TagsRead);

/// Whether a read takes the format the file's extension says.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ByName {
    /// Only when the content says none.
    Unless,
    Always,
}

/// One read of a file, with its panics caught: by lofty, or as a WMA. The
/// content says the format, the extension only when the content does not:
/// a FLAC named `.mp3` reads, and `extension_mismatch` says it. Damaged
/// tags are read again in other ways (`WAYS`).
fn parse(path: &Path, read_covers: bool) -> Result<Opened, ParseFailure> {
    parse_at(path, path, read_covers)
}

/// `parse` of the bytes at `from`, as the file at `path`.
fn parse_at(path: &Path, from: &Path, read_covers: bool) -> Result<Opened, ParseFailure> {
    // Opening is where a locked file or a lost share fails: an access
    // problem. Past it, what goes wrong is in the file. The \\?\ form
    // reaches long paths and names such as "NUL.mp3" or "song. ".
    let access = |e: io::Error| ParseFailure {
        error: ReadError::access(&e),
        allocation: false,
    };
    let mut file = fs::File::open(super::paths::for_io(from)).map_err(access)?;
    let created_ms = file
        .metadata()
        .and_then(|m| m.created())
        .ok()
        .and_then(ms_since_epoch);
    let mut head = Vec::with_capacity(16);
    (&mut file)
        .take(16)
        .read_to_end(&mut head)
        .map_err(access)?;
    file.rewind().map_err(access)?;
    if super::asf::is_asf(&head) {
        return read_wma(file, read_covers).map(|asf| Opened::Wma(asf, created_ms));
    }
    let id3v2_version = head.get(3).copied().filter(|_| head.starts_with(b"ID3"));
    let opened = |typed: Typed, tags| {
        Opened::Lofty(Parsed {
            file: typed.file,
            format: typed.format,
            tags,
            codec: typed.codec,
            stars: typed.stars,
            id3v2_version,
            created_ms,
        })
    };
    let by_name = FileType::from_path(path);
    let mut first = None;
    for Way(mode, name, tags) in WAYS {
        let forced = match name {
            ByName::Unless => None,
            ByName::Always if by_name.is_some() => by_name,
            ByName::Always => continue,
        };
        let options = ParseOptions::new()
            .parsing_mode(mode)
            .read_cover_art(read_covers)
            .read_tags(tags != TagsRead::Unreadable);
        let mut again = file.try_clone().map_err(access)?;
        again.rewind().map_err(access)?;
        match read_lofty(again, forced, by_name, options) {
            Ok(typed) => {
                let typed = in_wav_header(&file, typed, by_name, options);
                return Ok(opened(typed, tags));
            }
            // Locked, lofty panicking, a cover too big: not the tags.
            Err(failure) if failure.error.kind != ReadErrorKind::Content || failure.allocation => {
                return Err(failure);
            }
            // What the first read said is what the file is said to have.
            Err(failure) => {
                first.get_or_insert(failure);
            }
        }
    }
    // A WAV lofty refuses, that plays: its MP3 does not say how many samples
    // it makes (no `fact`).
    if by_name == Some(FileType::Wav) {
        let options = ParseOptions::new().read_cover_art(read_covers);
        if super::sound::holds_mp3(&mut file)
            && let Ok(mp3) = read_again(&file, FileType::Mpeg, options)
        {
            return Ok(opened(mp3.in_a_wav(), TagsRead::Whole));
        }
    }
    Err(first.unwrap_or_else(|| ParseFailure {
        error: ReadError::content("not read"),
        allocation: false,
    }))
}

/// An MP3 in a WAV header (KAN-125), which lofty read as a WAV (`typed`):
/// read as an MP3, for the tags an MP3 has around its sound, an ID3v1 at the
/// end of the file. Named `.mp3`, it is said an MP3, as the players take it;
/// otherwise a WAV of that codec. A WAV that names its song itself, in its
/// own tags, stays as it was read.
fn in_wav_header(
    file: &fs::File,
    typed: Typed,
    by_name: Option<FileType>,
    options: ParseOptions,
) -> Typed {
    if typed.format != FileType::Wav || typed.codec != Some(Codec::MP3) || names_a_song(&typed.file)
    {
        return typed;
    }
    match read_again(file, FileType::Mpeg, options) {
        Ok(mp3) if by_name == Some(FileType::Mpeg) => mp3,
        Ok(mp3) => mp3.in_a_wav(),
        Err(_) => typed,
    }
}

/// Whether the tags of a file tell a title, an artist or an album.
fn names_a_song(file: &TaggedFile) -> bool {
    file.tags().iter().any(|tag| {
        [tag.title(), tag.artist(), tag.album()]
            .iter()
            .any(|value| clean(value.as_deref()).is_some())
    })
}

/// The file read from its start by lofty, as `file_type`.
fn read_again(
    file: &fs::File,
    file_type: FileType,
    options: ParseOptions,
) -> Result<Typed, ParseFailure> {
    let again = file
        .try_clone()
        .and_then(|mut again| again.rewind().map(|()| again))
        .map_err(|e| ParseFailure {
            error: ReadError::access(&e),
            allocation: false,
        })?;
    read_lofty(again, Some(file_type), None, options)
}

/// The format the tags of the file at `path` are written in: the one its
/// extension says. A file named `.mp3` with the header of a WAV is written
/// as it is read (KAN-125): a WAV when its tags are those of a WAV.
pub(super) fn written_as(path: &Path) -> Option<FileType> {
    let by_name = FileType::from_path(path)?;
    let mut head = Vec::with_capacity(12);
    if by_name == FileType::Mpeg
        && let Ok(file) = fs::File::open(super::paths::for_io(path))
        && file.take(12).read_to_end(&mut head).is_ok()
        && super::sound::is_wav(&head)
        && let Ok(Opened::Lofty(parsed)) = parse(path, false)
    {
        return Some(parsed.format);
    }
    Some(by_name)
}

/// One read by lofty, its panics caught: as `forced`, or else as its
/// content says, or else as `by_name`.
fn read_lofty(
    file: fs::File,
    forced: Option<FileType>,
    by_name: Option<FileType>,
    options: ParseOptions,
) -> Result<Typed, ParseFailure> {
    let read = catch_unwind(AssertUnwindSafe(|| -> Result<_, FileParseError> {
        let probe = Probe::new(io::BufReader::new(file)).options(options);
        let mut probe = match forced {
            Some(file_type) => probe.set_file_type(file_type),
            None => probe.guess_file_type()?,
        };
        if probe.file_type().is_none()
            && let Some(by_name) = by_name
        {
            probe = probe.set_file_type(by_name);
        }
        match probe.file_type() {
            Some(file_type) => read_typed(&mut probe.into_inner(), file_type, options),
            None => probe.read().map(Typed::generic),
        }
    }));
    match read {
        Ok(Ok(typed)) => Ok(typed),
        Ok(Err(e)) => Err(classify(&e)),
        Err(payload) => Err(panicked("lofty", payload.as_ref())),
    }
}

/// A WMA's header, with its panics caught as lofty's are.
fn read_wma(file: fs::File, pictures: bool) -> Result<super::asf::Asf, ParseFailure> {
    use super::asf::Error;
    let read = catch_unwind(AssertUnwindSafe(|| {
        super::asf::read(io::BufReader::new(file), pictures)
    }));
    let error = match read {
        Ok(Ok(asf)) => return Ok(asf),
        Ok(Err(Error::Io(e))) if is_access(e.kind()) => ReadError::access(&e),
        Ok(Err(e @ Error::Truncated)) => ReadError {
            cause: ReadCause::CutShort,
            ..ReadError::content(e.to_string())
        },
        Ok(Err(e)) => ReadError::content(e.to_string()),
        Err(payload) => return Err(panicked("the ASF reader", payload.as_ref())),
    };
    Err(ParseFailure {
        error,
        allocation: false,
    })
}

/// A reader that panicked on the file: damaged content, worth reporting.
fn panicked(reader: &str, payload: &(dyn std::any::Any + Send)) -> ParseFailure {
    ParseFailure {
        error: ReadError {
            kind: ReadErrorKind::Panic,
            ..ReadError::content(format!("{reader} panicked: {}", panic_message(payload)))
        },
        allocation: false,
    }
}

/// What an MP4 or a WAV holds, which its format does not tell.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Codec {
    /// As Kanade shows it; None for plain samples, or one it does not know.
    name: Option<&'static str>,
    lossless: bool,
}

impl Codec {
    const MP3: Self = Self::of("MP3", false);

    const fn of(name: &'static str, lossless: bool) -> Self {
        Self {
            name: Some(name),
            lossless,
        }
    }

    fn of_mp4(codec: Mp4Codec) -> Self {
        Self::of(
            codec_name(codec),
            matches!(codec, Mp4Codec::ALAC | Mp4Codec::FLAC),
        )
    }

    /// By the format tag of the WAV's `fmt ` chunk. One Kanade does not know
    /// is taken for lossy, as nearly all are.
    fn of_wav(format: WavFormat) -> Self {
        let unnamed = |lossless| Self {
            name: None,
            lossless,
        };
        match format {
            WavFormat::PCM | WavFormat::IEEE_FLOAT => unnamed(true),
            WavFormat::Other(0x02 | 0x11) => Self::of("ADPCM", false),
            WavFormat::Other(0x06) => Self::of("A-law", false),
            WavFormat::Other(0x07) => Self::of("µ-law", false),
            WavFormat::Other(0x50) => Self::of("MP2", false),
            WavFormat::Other(super::sound::MPEG_LAYER_3) => Self::MP3,
            WavFormat::Other(0xF1AC) => Self::of("FLAC", true),
            WavFormat::Other(_) => unnamed(false),
        }
    }
}

/// A file read as its own type, for what lofty's generic file drops: the
/// rating of its blocks of tags (KAN-49) and the codec of an MP4 or a WAV.
pub(super) struct Typed {
    pub(super) file: TaggedFile,
    /// The format it is said to be of.
    format: FileType,
    /// The rating of the first block that has one, the block the format
    /// reads first before the others.
    pub(super) stars: Option<u8>,
    codec: Option<Codec>,
}

impl Typed {
    /// An MP3 found in a WAV: said a WAV, of that codec.
    fn in_a_wav(self) -> Self {
        Self {
            format: FileType::Wav,
            codec: Some(Codec::MP3),
            ..self
        }
    }

    /// A format Kanade does not read the blocks of.
    fn generic(file: TaggedFile) -> Self {
        Self {
            format: file.file_type(),
            file,
            stars: None,
            codec: None,
        }
    }
}

/// Reads the file as its own type, as `Probe::read` does, keeping what the
/// generic file drops.
pub(super) fn read_typed<R: Read + Seek>(
    reader: &mut R,
    file_type: FileType,
    options: ParseOptions,
) -> Result<Typed, FileParseError> {
    use lofty::aac::AacFile;
    use lofty::ape::ApeFile;
    use lofty::flac::FlacFile;
    use lofty::iff::aiff::AiffFile;
    use lofty::mpeg::MpegFile;
    use lofty::musepack::MpcFile;
    use lofty::ogg::{OpusFile, SpeexFile, VorbisFile};
    use lofty::wavpack::WavPackFile;

    /// `$file` read, the stars of its blocks in the order given, and its
    /// codec when its format does not tell it.
    macro_rules! typed {
        ($file:ty, |$f:ident| $stars:expr) => {
            typed!($file, |$f| $stars, None)
        };
        ($file:ty, |$f:ident| $stars:expr, $codec:expr) => {{
            let $f = <$file>::read_from(reader, options)?;
            let (stars, codec) = ($stars, $codec);
            Typed {
                format: file_type,
                stars,
                codec,
                file: TaggedFile::from($f),
            }
        }};
    }
    fn first(blocks: impl IntoIterator<Item = Option<u8>>) -> Option<u8> {
        blocks.into_iter().flatten().next()
    }
    fn of<T: Rated>(block: Option<&T>) -> Option<u8> {
        block.and_then(Rated::stars)
    }
    let mut typed = match file_type {
        FileType::Mpeg => typed!(MpegFile, |f| first([of(f.id3v2()), of(f.ape())])),
        FileType::Aac => typed!(AacFile, |f| of(f.id3v2())),
        FileType::Flac => typed!(FlacFile, |f| first([
            of(f.vorbis_comments()),
            of(f.id3v2())
        ])),
        FileType::Wav => typed!(
            WavFile,
            |f| of(f.id3v2()),
            Some(Codec::of_wav(*f.properties().format()))
        ),
        FileType::Aiff => typed!(AiffFile, |f| of(f.id3v2())),
        FileType::WavPack => typed!(WavPackFile, |f| of(f.ape())),
        FileType::Ape => typed!(ApeFile, |f| first([of(f.ape()), of(f.id3v2())])),
        FileType::Mpc => typed!(MpcFile, |f| first([of(f.ape()), of(f.id3v2())])),
        FileType::Vorbis => typed!(VorbisFile, |f| f.vorbis_comments().stars()),
        FileType::Opus => typed!(OpusFile, |f| f.vorbis_comments().stars()),
        FileType::Speex => typed!(SpeexFile, |f| f.vorbis_comments().stars()),
        FileType::Mp4 => typed!(
            Mp4File,
            |f| of(f.ilst()),
            f.properties().codec().map(Codec::of_mp4)
        ),
        _ => Typed::generic(
            Probe::with_file_type(reader, file_type)
                .options(options)
                .read()?,
        ),
    };
    // Lyrics3 blocks, at the end of an MP3 (KAN-138): lyrics, and a longer
    // title, artist and album than its ID3v1 holds. lofty reads them since
    // 0.26; Kanade leaves them aside as before, neither shown, compared nor
    // written (tag_write keeps them byte for byte).
    for lyrics3 in [TagType::Lyrics3, TagType::Lyrics3v2] {
        typed.file.remove(lyrics3);
    }
    Ok(typed)
}

/// The message of a caught panic (`panic!("...")` or `panic!("{x}")`).
fn panic_message(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|s| (*s).to_owned())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_default()
}

/// Reads lofty's error chain: damaged content, unless the disk or the
/// network failed while reading (a share that dropped, a drive unplugged).
pub(super) fn classify(error: &dyn std::error::Error) -> ParseFailure {
    let mut kind = ReadErrorKind::Content;
    let mut cause = ReadCause::Damaged;
    let mut allocation = false;
    let mut message = error.to_string();
    let mut source = error.source();
    while let Some(under) = source {
        if let Some(io_error) = under.downcast_ref::<io::Error>() {
            if is_access(io_error.kind()) {
                kind = ReadErrorKind::Access;
                cause = ReadCause::of_access(io_error);
            } else if io_error.kind() == io::ErrorKind::UnexpectedEof {
                // The file ended too soon: `ReadCause::of_content` says
                // whether it is music cut short.
                cause = ReadCause::CutShort;
            }
        }
        allocation |= under.is::<AllocationError>();
        message.push_str(": ");
        message.push_str(&under.to_string());
        source = under.source();
    }
    ParseFailure {
        error: ReadError {
            kind,
            cause,
            message,
        },
        allocation,
    }
}

/// An error of the disk or the network while reading, not of the file.
fn is_access(kind: io::ErrorKind) -> bool {
    use io::ErrorKind as Io;
    matches!(
        kind,
        Io::PermissionDenied
            | Io::TimedOut
            | Io::ConnectionReset
            | Io::ConnectionAborted
            | Io::NotConnected
            | Io::BrokenPipe
            | Io::Interrupted
    )
}

pub(super) fn fill_from_tag(track: &mut Track, tag: &Tag) {
    track.title = clean(tag.title().as_deref());
    track.album = clean(tag.album().as_deref());
    let mut more = MoreNames::default();
    let mut names = |field, key| more.read(field, tag.get_strings(key));
    track.artist = names(NameField::Artist, ItemKey::TrackArtist);
    track.album_artist = names(NameField::AlbumArtist, ItemKey::AlbumArtist);
    track.genre = names(NameField::Genre, ItemKey::Genre);
    track.more = more;
    track.track_number = bounded_number(tag.track());
    track.disc_number = bounded_number(tag.disk());
    track.year = bounded_year(tag.date().map(|d| u32::from(d.year)));
    track.composer = clean(tag.get_string(ItemKey::Composer));
}

/// An Opus file's own gains (RFC 7845, 5.2.1): 1/256 dB, to -23 LUFS, when
/// it has no ReplayGain one, as docs/volume.md says. Kept as ReplayGain
/// writes them: 5 dB louder, to -18 LUFS (KAN-101).
fn r128_gains(details: &mut TrackDetails, tag: &Tag) {
    let gain = |key: ItemKey| {
        let steps: i16 = tag.get_string(key)?.trim().parse().ok()?;
        Some(super::loudness::gain_db_text(
            f64::from(steps) / 256.0 + 5.0,
        ))
    };
    if details.replay_gain_track.is_none() {
        details.replay_gain_track = gain(ItemKey::R128TrackGain);
    }
    if details.replay_gain_album.is_none() {
        details.replay_gain_album = gain(ItemKey::R128AlbumGain);
    }
}

/// What the main block of tags says beyond the list's fields (KAN-26).
fn details_from_tag(details: &mut TrackDetails, tag: &Tag) {
    let text = |key: ItemKey| clean(tag.get_string(key));
    details.compilation = tag
        .get_string(ItemKey::FlagCompilation)
        .map(str::trim)
        .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"));
    details.track_total = bounded_number(tag.track_total());
    details.disc_total = bounded_number(tag.disk_total());
    details.sort_title = text(ItemKey::TrackTitleSortOrder);
    details.sort_artist = text(ItemKey::TrackArtistSortOrder);
    details.sort_album_artist = text(ItemKey::AlbumArtistSortOrder);
    details.sort_album = text(ItemKey::AlbumTitleSortOrder);
    details.grouping = text(ItemKey::ContentGroup);
    details.comment = text(ItemKey::Comment);
    details.date = text(ItemKey::RecordingDate);
    details.original_date = text(ItemKey::OriginalReleaseDate);
    details.replay_gain_track = text(ItemKey::ReplayGainTrackGain);
    details.replay_gain_track_peak = text(ItemKey::ReplayGainTrackPeak);
    details.replay_gain_album = text(ItemKey::ReplayGainAlbumGain);
    details.replay_gain_album_peak = text(ItemKey::ReplayGainAlbumPeak);
    details.musicbrainz_recording = text(ItemKey::MusicBrainzRecordingId);
    details.musicbrainz_release = text(ItemKey::MusicBrainzReleaseId);
    details.musicbrainz_artist = text(ItemKey::MusicBrainzArtistId);
}

/// A block of tags as the health checks name it; an ID3v2 one with its
/// version when the file starts with it.
fn tag_type_name(tag_type: TagType, id3v2_version: Option<u8>) -> String {
    match tag_type {
        TagType::Id3v2 => match id3v2_version {
            Some(v @ 2..=4) => format!("ID3v2.{v}"),
            _ => "ID3v2".to_owned(),
        },
        TagType::Id3v1 => "ID3v1".to_owned(),
        TagType::Ape => "APE".to_owned(),
        TagType::VorbisComments => "Vorbis".to_owned(),
        TagType::Mp4Ilst => "MP4".to_owned(),
        TagType::RiffInfo => "RIFF INFO".to_owned(),
        TagType::AiffText => "AIFF".to_owned(),
        _ => "Other".to_owned(),
    }
}

/// Whether two blocks of tags of the file say different things about the
/// title, the artist, the album, the year or the track number (for
/// KAN-47). Case and spaces aside. An ID3v1 block keeps 30 Latin-1
/// characters of a text: it agrees with a longer value it starts, and is
/// not compared with one it cannot hold.
pub(super) fn tags_disagree(tags: &[Tag]) -> bool {
    tags.iter()
        .enumerate()
        .any(|(i, a)| tags[i + 1..].iter().any(|b| blocks_disagree(a, b)))
}

/// One of a block's texts (its title, its artist…).
type TextOf = fn(&Tag) -> Option<std::borrow::Cow<'_, str>>;

fn blocks_disagree(a: &Tag, b: &Tag) -> bool {
    let id3v1 = a.tag_type() == TagType::Id3v1 || b.tag_type() == TagType::Id3v1;
    let texts: [TextOf; 3] = [Tag::title, Tag::artist, Tag::album];
    let text_differs =
        texts.iter().any(
            |get| match (clean(get(a).as_deref()), clean(get(b).as_deref())) {
                (Some(x), Some(y)) => !same_text(&x, &y, id3v1),
                _ => false,
            },
        );
    text_differs
        || differ(a.date().map(|d| d.year), b.date().map(|d| d.year))
        || differ(a.track(), b.track())
}

fn differ<T: PartialEq>(a: Option<T>, b: Option<T>) -> bool {
    matches!((a, b), (Some(x), Some(y)) if x != y)
}

/// Two values of a text from two blocks, case aside; through ID3v1, both
/// cut to 30 characters, unless one holds a character ID3v1 cannot.
fn same_text(a: &str, b: &str, id3v1: bool) -> bool {
    let fold = |s: &str| s.trim().to_lowercase();
    if !id3v1 {
        return fold(a) == fold(b);
    }
    if a.chars().chain(b.chars()).any(|c| u32::from(c) > 0xFF) {
        return true;
    }
    let cut = |s: &str| fold(&s.chars().take(30).collect::<String>());
    cut(a) == cut(b)
}

/// The cover Kanade shows (`read_cover`): its size, weight and hash.
fn cover_info(file: &TaggedFile) -> Option<CoverInfo> {
    let picture = super::cover_write::front_covers(file)
        .first()
        .copied()
        .or_else(|| file.tags().iter().flat_map(Tag::pictures).next())?;
    Some(cover_of(picture.data()))
}

/// A cover's size, weight and hash. The image crate reads its header: a
/// panic there is a cover without its size, not a file that does not read.
pub(super) fn cover_of(data: &[u8]) -> CoverInfo {
    let size = catch_unwind(AssertUnwindSafe(|| {
        super::covers::reader(data).and_then(|reader| reader.into_dimensions().ok())
    }))
    .ok()
    .flatten();
    CoverInfo {
        width: size.map(|s| s.0),
        height: size.map(|s| s.1),
        bytes: u64::try_from(data.len()).unwrap_or(u64::MAX),
        hash: super::fingerprint::fnv1a(data),
    }
}

/// Whether the file's content is not what its extension says. The Ogg
/// formats share their extensions: an Opus file named `.ogg` is no
/// surprise. A file named `.wma` that lofty reads is not a WMA.
fn extension_mismatch(path: &Path, read_as: FileType) -> bool {
    if extension(path).as_deref() == Some(WMA) {
        return true;
    }
    let family = |t: FileType| match t {
        FileType::Opus | FileType::Speex => FileType::Vorbis,
        other => other,
    };
    FileType::from_path(path).is_some_and(|by_name| family(by_name) != family(read_as))
}

/// Whether the format keeps the sound without loss, when its codec does not
/// say it (`Codec`). A WavPack file can hold a lossy sound: rare, and taken
/// for lossless.
fn lossless(file_type: FileType) -> Option<bool> {
    match file_type {
        FileType::Flac | FileType::Wav | FileType::Aiff | FileType::Ape | FileType::WavPack => {
            Some(true)
        }
        FileType::Mpeg
        | FileType::Aac
        | FileType::Vorbis
        | FileType::Opus
        | FileType::Speex
        | FileType::Mpc => Some(false),
        _ => None,
    }
}

fn codec_name(codec: Mp4Codec) -> &'static str {
    match codec {
        Mp4Codec::AAC => "AAC",
        Mp4Codec::ALAC => "ALAC",
        Mp4Codec::MP3 => "MP3",
        Mp4Codec::FLAC => "FLAC",
        _ => "Other",
    }
}

/// A time as milliseconds since 1970; None before it.
fn ms_since_epoch(time: SystemTime) -> Option<i64> {
    time.duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// Trims a tag value and keeps its first `MAX_TAG_CHARS` characters; an
/// empty one counts as missing.
pub(super) fn clean(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(|v| v.chars().take(MAX_TAG_CHARS).collect())
}

fn format_name(file_type: FileType) -> &'static str {
    match file_type {
        FileType::Aac => "AAC",
        FileType::Aiff => "AIFF",
        FileType::Ape => "APE",
        FileType::Flac => "FLAC",
        FileType::Mpeg => "MP3",
        FileType::Mp4 => "MP4",
        FileType::Mpc => "Musepack",
        FileType::Opus => "Opus",
        FileType::Vorbis => "Ogg Vorbis",
        FileType::Speex => "Speex",
        FileType::Wav => "WAV",
        FileType::WavPack => "WavPack",
        _ => "Other",
    }
}

#[cfg(test)]
pub(crate) mod tests;
