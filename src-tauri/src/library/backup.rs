//! Everything the user made in Kanade, in one readable JSON file (KAN-42):
//! the libraries, the settings, the playlists, the favourites and ratings,
//! the listens (KAN-48), and, for the record, the history of the changes
//! made to the files.
//!
//! A track is described by its path, tags, duration, size and format, not
//! only by its id: the import finds it here by its path, else by its title,
//! artist and duration (its album first), so a backup reads back after a
//! reinstallation or on another PC. The ids of the file only tie its
//! playlists and its ignored reports to its tracks.
//!
//! The import is read and planned on the Rust side (`Plan`): the interface
//! shows what it would do (`Preview`) and says which parts to bring in; no
//! path comes from it. A track not found whose file would be in a library,
//! one already here or one the backup adds, comes in as missing, with what
//! the file says of it: the next scan of its library finds its file by its
//! path, or as a file moved (KAN-21), and keeps its id, so its favourite and
//! its playlists hold. Any other is said not found.
//!
//! The file is not trusted: its size, counts and texts are bounded, a
//! library's folder passes the checks of one added by hand, each setting its
//! own sanitising, and a program to play with must be one found on this PC.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path};

use rusqlite::{OptionalExtension, Transaction, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};

use super::appearance::{APPEARANCE, Appearance};
use super::exclusions::Exclusions;
use super::health;
use super::index::{Index, TrackId, insert_tracks};
use super::libraries::{self, LibraryId, Settings, TooBroad};
use super::listing::{ALBUM_VIEW, AlbumView, TRACK_VIEW, TrackView};
use super::naming::Template;
use super::paths;
use super::playback::{PLAYER, PlayerChoice};
use super::playlists::{self, PlaylistId};
use super::rules::Rule;
use super::scan::LibraryError;
use super::scanner::ScanHold;
use super::service::LibraryService;
use super::track::{FileStamp, Track, bounded_number, bounded_year};
use super::whole_file::{self, Over};
use super::{send, tidy_journal};
use crate::audio::crossfade::Crossfade;
use crate::audio::equalizer::Equalizer;
use crate::audio::gain::Leveling;
use crate::store;

/// The format's name, as the file says it.
pub const FORMAT: &str = "kanade-data";
/// The version of the format written; a file of a later one is refused. 2:
/// the folders of a rule (KAN-129), that an older Kanade would leave out.
pub const VERSION: u64 = 2;
/// A file to import is read only below this size.
pub const MAX_FILE_BYTES: u64 = 256 * 1024 * 1024;
/// Characters kept of a tag, a name or a template read.
const MAX_TEXT_CHARS: usize = 1024;
/// Characters kept of a path read: Windows' longest.
const MAX_PATH_CHARS: usize = 32_767;
/// Characters kept of a format's name.
const MAX_FORMAT_CHARS: usize = 16;
const MAX_LIBRARIES: usize = 1_000;
const MAX_TRACKS: usize = 1_000_000;
const MAX_PLAYLISTS: usize = 10_000;
/// Two durations this close are the same recording: a file and its copy
/// read alike, the same song encoded again differs by a few frames.
const SAME_DURATION_MS: u64 = 2_000;
/// Tracks not found that the preview names, at most.
const MISSING_NAMED: usize = 50;
/// The check of the groups of duplicates, in the keys of the ignored
/// reports (src/lib/duplicates.ts).
const DUPLICATES: &str = "doublons";

/// The file, as written and read.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Backup {
    pub format: String,
    pub version: u64,
    /// When it was written.
    pub exported_ms: i64,
    /// The version of Kanade that wrote it.
    pub app: String,
    pub libraries: Vec<LibraryEntry>,
    pub settings: SettingsEntry,
    /// The tracks the rest names, by the id they had where it was written.
    pub tracks: Vec<TrackEntry>,
    pub playlist_folders: Vec<String>,
    pub playlists: Vec<PlaylistEntry>,
    /// What the built-in player played (KAN-48).
    #[serde(deserialize_with = "lenient_or_default")]
    pub listens: Listens,
    /// For the record: never imported, « Annuler » only holds for the files
    /// of the PC as they were.
    #[serde(deserialize_with = "lenient_or_default")]
    pub history: History,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LibraryEntry {
    /// Its id on the PC that wrote the file: the folders of a rule name
    /// their library by it. 0 in a file of version 1, where none does.
    pub id: i64,
    pub name: String,
    pub root: String,
    pub watch: bool,
    pub exclusions: Exclusions,
}

impl Default for LibraryEntry {
    fn default() -> Self {
        Self {
            id: 0,
            name: String::new(),
            root: String::new(),
            watch: true,
            exclusions: Exclusions::default(),
        }
    }
}

/// The settings, each one only when the file holds it in a form this
/// Kanade reads: one it does not read is left out, not refused.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SettingsEntry {
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub general: Option<Settings>,
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub appearance: Option<Appearance>,
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub track_view: Option<TrackView>,
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub album_view: Option<AlbumView>,
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub player: Option<PlayerChoice>,
    /// The built-in player's loudness evened out (KAN-63).
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub leveling: Option<Leveling>,
    /// Its crossfade and its equalizer (KAN-92): an older Kanade passes
    /// them by.
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub crossfade: Option<Crossfade>,
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub equalizer: Option<Equalizer>,
    /// Its endless queue (KAN-95): an older Kanade passes it by.
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub endless: Option<bool>,
    /// « Précédent » always the track before (KAN-145): an older Kanade
    /// passes it by.
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub always_previous: Option<bool>,
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub tidy_template: Option<String>,
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub send_template: Option<String>,
    /// The reports of the Santé page ignored; those of tracks name them by
    /// their id in `tracks`.
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub health_ignored: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TrackEntry {
    pub id: i64,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album_artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub track: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disc: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    pub size: u64,
    pub format: String,
    #[serde(skip_serializing_if = "is_false")]
    pub favorite: bool,
    #[serde(skip_serializing_if = "is_zero")]
    pub rating: u32,
    /// Times the built-in player played it, the last one, and the times it
    /// was skipped (KAN-48).
    #[serde(skip_serializing_if = "is_zero")]
    pub plays: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub played_ms: Option<i64>,
    #[serde(skip_serializing_if = "is_zero")]
    pub skips: u32,
}

impl TrackEntry {
    fn heard(&self) -> bool {
        self.plays > 0 || self.skips > 0 || self.played_ms.is_some()
    }
}

/// The history of the playbacks and the time played (KAN-48), compact as
/// Ongaku's backup writes its own: each track played described once, each
/// playback by its time and the track's place in `tracks`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Listens {
    pub tracks: Vec<PlayedTrack>,
    /// Each playback: when, and the track in `tracks`.
    pub plays: Vec<(i64, usize)>,
    /// The time played per hour (ms since 1970 / 3,600,000), in ms.
    pub hours: Vec<(i64, i64)>,
}

/// A track played, with the tags it had then.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PlayedTrack {
    /// Its id in the backup's `tracks`, while it was in the index.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album_artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
}

/// Playbacks of the history read, at most: decades of listening.
const MAX_LISTENS: usize = 2_000_000;
/// Hours of time played read, at most.
const MAX_HOURS: usize = 1_000_000;
const HOUR_MS: i64 = 3_600_000;

impl Listens {
    /// What a file says, made safe: counts and texts bounded, a playback
    /// that names no track of `tracks` and an hour out of range left out.
    fn sanitized(mut self) -> Self {
        self.tracks.truncate(MAX_TRACKS);
        for track in &mut self.tracks {
            track.title = bounded(std::mem::take(&mut track.title), MAX_TEXT_CHARS);
            for text in [&mut track.artist, &mut track.album_artist, &mut track.album] {
                *text = text.take().map(|t| bounded(t, MAX_TEXT_CHARS));
            }
        }
        let described = self.tracks.len();
        self.plays.truncate(MAX_LISTENS);
        self.plays.retain(|&(at, n)| at > 0 && n < described);
        self.hours.truncate(MAX_HOURS);
        self.hours
            .retain(|&(hour, ms)| hour > 0 && (1..=HOUR_MS).contains(&ms));
        self
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PlaylistEntry {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    pub changed_ms: i64,
    /// Its tracks in order, by their id in `tracks`; none for a playlist by
    /// rule.
    pub tracks: Vec<i64>,
    /// Its rule, for a playlist by rule (KAN-57). An older Kanade reads it
    /// as an empty playlist.
    #[serde(deserialize_with = "lenient", skip_serializing_if = "Option::is_none")]
    pub rule: Option<Rule>,
    /// The root of the library its rule names, as `libraries` writes it:
    /// the library's id is this PC's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rule_library: Option<String>,
}

/// The changes made to the files, as their journals keep them.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct History {
    /// The changes of tags (KAN-7), the values before and after.
    pub tags: Vec<TagChangeEntry>,
    /// The tidyings of the files (KAN-29), each file moved.
    pub tidyings: Vec<TidyingEntry>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TagChangeEntry {
    pub done_ms: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undone_ms: Option<i64>,
    pub files: Vec<TagEditEntry>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TagEditEntry {
    pub path: String,
    pub before: serde_json::Value,
    pub after: serde_json::Value,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TidyingEntry {
    pub done_ms: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undone_ms: Option<i64>,
    pub moves: Vec<MoveEntry>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct MoveEntry {
    pub from: String,
    pub to: String,
}

#[expect(clippy::trivially_copy_pass_by_ref, reason = "serde gives a reference")]
fn is_false(value: &bool) -> bool {
    !value
}

#[expect(clippy::trivially_copy_pass_by_ref, reason = "serde gives a reference")]
fn is_zero(value: &u32) -> bool {
    *value == 0
}

/// A part of the file this Kanade does not read is left out.
fn lenient<'de, D: Deserializer<'de>, T: DeserializeOwned>(d: D) -> Result<Option<T>, D::Error> {
    let value = serde_json::Value::deserialize(d)?;
    Ok(serde_json::from_value(value).ok())
}

fn lenient_or_default<'de, D: Deserializer<'de>, T: DeserializeOwned + Default>(
    d: D,
) -> Result<T, D::Error> {
    Ok(lenient(d)?.unwrap_or_default())
}

/// What a backup holds, counted for the message after the export.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub libraries: usize,
    pub playlists: usize,
    pub favorites: usize,
    pub ratings: usize,
    /// Playbacks of the history (KAN-48).
    pub listens: usize,
}

impl Backup {
    pub fn saved(&self) -> Saved {
        Saved {
            libraries: self.libraries.len(),
            playlists: self.playlists.len(),
            favorites: self.tracks.iter().filter(|t| t.favorite).count(),
            ratings: self.tracks.iter().filter(|t| t.rating > 0).count(),
            listens: self.listens.plays.len(),
        }
    }

    /// The parts the file has something for.
    fn holds(&self) -> Sections {
        let s = &self.settings;
        Sections {
            libraries: !self.libraries.is_empty(),
            settings: s.general.is_some()
                || s.appearance.is_some()
                || s.track_view.is_some()
                || s.album_view.is_some()
                || s.player.is_some()
                || s.leveling.is_some()
                || s.crossfade.is_some()
                || s.equalizer.is_some()
                || s.endless.is_some()
                || s.always_previous.is_some()
                || s.tidy_template.is_some()
                || s.send_template.is_some()
                || s.health_ignored.as_ref().is_some_and(|i| !i.is_empty()),
            playlists: !self.playlists.is_empty(),
            marks: self.tracks.iter().any(|t| t.favorite || t.rating > 0),
            listens: self.tracks.iter().any(TrackEntry::heard)
                || !self.listens.plays.is_empty()
                || !self.listens.hours.is_empty(),
        }
    }

    /// What a file says, made safe: counts and texts bounded, each setting
    /// through its own checks, a template that does not read left out.
    fn sanitized(mut self) -> Self {
        self.app = bounded(self.app, MAX_FORMAT_CHARS);
        self.libraries.truncate(MAX_LIBRARIES);
        for library in &mut self.libraries {
            library.name = bounded(std::mem::take(&mut library.name), libraries::MAX_NAME_CHARS);
            library.root = bounded(std::mem::take(&mut library.root), MAX_PATH_CHARS);
            library.exclusions = std::mem::take(&mut library.exclusions).sanitized();
        }
        self.tracks.truncate(MAX_TRACKS);
        for track in &mut self.tracks {
            track.path = bounded(std::mem::take(&mut track.path), MAX_PATH_CHARS);
            for text in [
                &mut track.title,
                &mut track.artist,
                &mut track.album_artist,
                &mut track.album,
                &mut track.genre,
            ] {
                *text = text.take().map(|t| bounded(t, MAX_TEXT_CHARS));
            }
            track.format = bounded(std::mem::take(&mut track.format), MAX_FORMAT_CHARS);
            track.rating = track.rating.min(u32::from(super::marks::MAX_RATING));
            track.played_ms = track.played_ms.filter(|ms| *ms > 0);
        }
        self.listens = std::mem::take(&mut self.listens).sanitized();
        self.playlist_folders.truncate(MAX_PLAYLISTS);
        for name in &mut self.playlist_folders {
            *name = bounded(std::mem::take(name), MAX_TEXT_CHARS);
        }
        self.playlists.truncate(MAX_PLAYLISTS);
        for list in &mut self.playlists {
            list.name = bounded(std::mem::take(&mut list.name), MAX_TEXT_CHARS);
            list.folder = list.folder.take().map(|f| bounded(f, MAX_TEXT_CHARS));
            list.tracks.truncate(playlists::MAX_TRACKS);
        }
        self.settings = self.settings.sanitized();
        self
    }
}

impl SettingsEntry {
    fn sanitized(self) -> Self {
        let template = |text: Option<String>| {
            text.map(|t| bounded(t, MAX_TEXT_CHARS))
                .filter(|t| Template::parse(t).is_ok())
        };
        Self {
            general: self.general,
            appearance: self.appearance.map(Appearance::sanitized),
            track_view: self.track_view.map(TrackView::sanitized),
            album_view: self.album_view.map(AlbumView::sanitized),
            player: self.player.map(|player| match player {
                PlayerChoice::Program { path } => PlayerChoice::Program {
                    path: bounded(path, MAX_PATH_CHARS),
                },
                other => other,
            }),
            leveling: self.leveling.map(Leveling::checked),
            crossfade: self.crossfade.map(Crossfade::checked),
            equalizer: self.equalizer.map(Equalizer::checked),
            endless: self.endless,
            always_previous: self.always_previous,
            tidy_template: template(self.tidy_template),
            send_template: template(self.send_template),
            health_ignored: self.health_ignored.map(health::sanitized),
        }
    }
}

fn bounded(text: String, max: usize) -> String {
    if text.chars().count() <= max {
        text
    } else {
        text.chars().take(max).collect()
    }
}

/// The backup as JSON, indented to be read.
pub fn to_json(backup: &Backup) -> String {
    // Strings, numbers, booleans and JSON read back from the database:
    // nothing that fails to serialise.
    serde_json::to_string_pretty(backup).unwrap_or_default()
}

/// What tells a backup of Kanade, and which version of the format it is.
#[derive(Deserialize)]
struct Header {
    #[serde(default)]
    format: String,
    #[serde(default)]
    version: u64,
}

/// The backup a file holds, made safe; refused when it is no backup of
/// Kanade's, or one of a newer Kanade.
pub fn from_bytes(bytes: &[u8]) -> Result<Backup, LibraryError> {
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(LibraryError::NotBackupFile);
    }
    let header: Header = serde_json::from_slice(bytes).map_err(|_| LibraryError::NotBackupFile)?;
    if header.format != FORMAT {
        return Err(LibraryError::NotBackupFile);
    }
    if header.version > VERSION {
        return Err(LibraryError::BackupTooNew {
            version: header.version,
        });
    }
    let backup: Backup = serde_json::from_slice(bytes).map_err(|_| LibraryError::NotBackupFile)?;
    Ok(backup.sanitized())
}

/// Reads a backup the user chose.
pub fn read_file(path: &Path) -> Result<Backup, LibraryError> {
    let io = |e: std::io::Error| LibraryError::Io {
        message: e.to_string(),
    };
    let file = File::open(path).map_err(io)?;
    if file.metadata().map_err(io)?.len() > MAX_FILE_BYTES {
        return Err(LibraryError::NotBackupFile);
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(io)?;
    from_bytes(&bytes)
}

/// The parts of a backup to bring in, as the user ticks them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Sections {
    pub libraries: bool,
    pub settings: bool,
    pub playlists: bool,
    /// The favourites and ratings.
    pub marks: bool,
    /// The plays and skips, the history and the time played (KAN-48).
    pub listens: bool,
}

impl Sections {
    pub const ALL: Self = Self {
        libraries: true,
        settings: true,
        playlists: true,
        marks: true,
        listens: true,
    };
}

/// What an import does, before anything is written.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub exported_ms: i64,
    pub app: String,
    /// The parts the file has something for.
    pub holds: Sections,
    pub libraries: LibrariesPreview,
    pub settings: SettingsPreview,
    pub playlists: PlaylistsPreview,
    pub marks: MarksPreview,
    pub listens: ListensPreview,
    pub tracks: TracksPreview,
    pub history: HistoryPreview,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct LibrariesPreview {
    pub added: Vec<NamedRoot>,
    /// Folders that are already a library here, by its name.
    pub already: Vec<String>,
    pub refused: Vec<RefusedRoot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NamedRoot {
    pub name: String,
    pub root: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RefusedRoot {
    pub root: String,
    pub error: LibraryError,
}

/// A setting a backup may hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SettingId {
    General,
    Appearance,
    TrackView,
    AlbumView,
    Player,
    Leveling,
    Crossfade,
    Equalizer,
    Endless,
    AlwaysPrevious,
    TidyTemplate,
    SendTemplate,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct SettingsPreview {
    pub replaced: Vec<SettingId>,
    pub same: Vec<SettingId>,
    /// A program to play with that is not on this PC: left as it is.
    pub refused: Vec<SettingId>,
    /// Reports of the Santé page ignored, added to the ones here.
    pub ignored: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct PlaylistsPreview {
    pub added: Vec<String>,
    /// Playlists of the same name here, whose tracks the file's replace.
    pub replaced: Vec<String>,
    pub folders: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarksPreview {
    pub favorites: usize,
    pub favorites_already: usize,
    pub ratings_added: usize,
    pub ratings_replaced: usize,
    pub ratings_same: usize,
}

/// The listens of the file (KAN-48): the larger count wins, as in Ongaku;
/// a playback already in the history (same time, same title) is not added
/// again.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListensPreview {
    /// Tracks whose plays, last play or skips the file's raise.
    pub counts: usize,
    /// Playbacks added to the history, and those already in it.
    pub plays: usize,
    pub plays_already: usize,
    /// Hours whose time played the file's raise.
    pub hours: usize,
}

/// The tracks the parts brought in name, and where they land here.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TracksPreview {
    pub by_path: usize,
    pub by_tags: usize,
    /// Not in the index yet, in a library: found by its next scan.
    pub at_scan: usize,
    pub missing: usize,
    /// The first ones not found.
    pub missing_named: Vec<NamedTrack>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NamedTrack {
    pub title: String,
    pub artist: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct HistoryPreview {
    pub tags: usize,
    pub tidyings: usize,
}

/// What the plan needs to know beyond the database.
pub struct Context<'a> {
    pub too_broad: &'a TooBroad,
    /// Whether a program (its .exe) is a player found on this PC.
    pub player_found: &'a dyn Fn(&str) -> bool,
    /// Where the libraries of the file lead on this PC.
    pub roots: Roots<'a>,
}

/// Where the libraries of the file are looked for (KAN-82).
#[derive(Clone, Copy)]
pub enum Roots<'a> {
    /// Nowhere: the preview reads the file and the index only, and takes
    /// each folder as the file writes it.
    Written,
    /// On the disk, at the import, before the index is locked
    /// (`find_roots`): one per library of the file, in its order.
    Found(&'a [Result<String, LibraryError>]),
}

/// A library's folder as the file writes it, in the form roots are kept
/// in: a drive's folder, or a network (or device) path.
enum Written {
    Drive(String),
    Network(String),
}

/// The folder of a library of the file, from its text alone. A relative
/// folder would be taken from where Kanade runs: refused.
fn written_root(text: &str) -> Result<Written, LibraryError> {
    let mut plain = paths::strip_verbatim(&text.replace('/', "\\"));
    while plain.ends_with('\\') && !plain.ends_with(":\\") && plain.len() > 2 {
        plain.pop();
    }
    if plain.starts_with(r"\\") {
        // `\\server\share`, `\\?\UNC\…`, a device (`\\.\…`).
        return Ok(Written::Network(plain));
    }
    match plain.as_bytes() {
        [letter, b':', b'\\', ..] if letter.is_ascii_alphabetic() => {
            plain[..1].make_ascii_uppercase();
            Ok(Written::Drive(plain))
        }
        _ => Err(LibraryError::NotAFolder {
            path: text.to_owned(),
        }),
    }
}

/// Where the libraries of `backup` are on this PC, looked for on the disk
/// (KAN-82): at the import only, before the index is locked. A network
/// path is never looked for: the plan decides from its text.
pub fn find_roots(backup: &Backup) -> Vec<Result<String, LibraryError>> {
    backup
        .libraries
        .iter()
        .map(|entry| match written_root(&entry.root)? {
            Written::Drive(root) => libraries::found_root(Path::new(&root)),
            Written::Network(root) => Ok(root),
        })
        .collect()
}

/// Where a track of the file lands here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Target {
    /// A track of the index.
    Local(TrackId),
    /// The track the import adds, missing, for the file's track of this id.
    Ghost(i64),
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct NewLibrary {
    name: String,
    root: String,
    watch: bool,
    exclusions: Exclusions,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct NewPlaylist {
    name: String,
    folder: Option<String>,
    replaces: Option<PlaylistId>,
    changed_ms: i64,
    tracks: Vec<Target>,
    /// For a playlist by rule: its rule, checked, and the root of the
    /// library it names.
    rule: Option<(Rule, Option<String>)>,
}

/// An ignored report of the file, its tracks found here.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Ignored {
    Text(String),
    Track { check: String, target: Target },
    Duplicates(Vec<Target>),
}

/// What an import does, worked out before anything is written.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Plan {
    pub preview: Preview,
    /// The built-in player's own settings: the player keeps them itself.
    pub leveling: Option<Leveling>,
    pub crossfade: Option<Crossfade>,
    pub equalizer: Option<Equalizer>,
    pub endless: Option<bool>,
    pub always_previous: Option<bool>,
    libraries: Vec<NewLibrary>,
    /// Rows of `settings` to write.
    settings: Vec<(&'static str, String)>,
    /// The tracks to add as missing, by the file's id.
    ghosts: Vec<(i64, Track)>,
    favorites: Vec<Target>,
    ratings: Vec<(Target, u8)>,
    /// Plays, last play and skips to raise to.
    counts: Vec<(Target, u32, Option<i64>, u32)>,
    /// Playbacks to add to the history, with their track here if found.
    listens: Vec<(i64, Option<Target>, PlayedTrack)>,
    /// Hours of time played to raise to.
    hours: Vec<(i64, i64)>,
    folders: Vec<String>,
    playlists: Vec<NewPlaylist>,
    /// The root of each library of the file, by its id there.
    roots: HashMap<i64, String>,
    /// The ignored reports here, and the file's to add to them.
    ignored: Option<(Vec<String>, Vec<Ignored>)>,
}

impl Plan {
    /// The paths of the tracks the import adds as missing.
    pub fn ghost_paths(&self) -> impl Iterator<Item = &str> {
        self.ghosts.iter().map(|(_, track)| track.path.as_str())
    }
}

/// How a track's names are compared: trimmed, without case.
fn key(text: Option<&str>) -> String {
    text.unwrap_or("").trim().to_lowercase()
}

/// The title the list shows, as compared: the file's name without a tag.
fn shown_title(title: Option<&str>, path: &str) -> String {
    match title {
        Some(title) => key(Some(title)),
        None => key(file_stem(path).as_deref()),
    }
}

fn file_stem(path: &str) -> Option<String> {
    Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
}

fn same_length(a: Option<u64>, b: Option<u64>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => a.abs_diff(b) <= SAME_DURATION_MS,
        (None, None) => true,
        _ => false,
    }
}

/// A full path without `.` nor `..`: the only kind a missing track gets.
fn plain_path(path: &str) -> bool {
    let path = Path::new(path);
    path.is_absolute()
        && !path
            .components()
            .any(|c| matches!(c, Component::CurDir | Component::ParentDir))
}

/// The ids an ignored report's key names: one track (`check|track:12`), or
/// a group of duplicates (`doublons|12,40`); none for the others.
fn key_ids(key: &str) -> Vec<i64> {
    match id_key(key) {
        Some(IdKey::Track { id, .. }) => vec![id],
        Some(IdKey::Duplicates(ids)) => ids,
        None => Vec::new(),
    }
}

enum IdKey<'a> {
    Track { check: &'a str, id: i64 },
    Duplicates(Vec<i64>),
}

fn id_key(key: &str) -> Option<IdKey<'_>> {
    let (check, rest) = key.split_once('|')?;
    if let Some(id) = rest.strip_prefix("track:") {
        return Some(IdKey::Track {
            check,
            id: id.parse().ok()?,
        });
    }
    if check == DUPLICATES {
        let ids = rest
            .split(',')
            .map(str::parse)
            .collect::<Result<Vec<i64>, _>>()
            .ok()?;
        return Some(IdKey::Duplicates(ids));
    }
    None
}

fn json(value: &impl Serialize) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

/// A track of the index, as the import compares it.
struct Local {
    id: TrackId,
    duration_ms: Option<u64>,
    present: bool,
    favorite: bool,
    rating: u8,
    /// Plays, last play and skips (KAN-48).
    counts: (u32, Option<i64>, u32),
}

/// The index's tracks, keyed the ways the file's are looked up.
#[derive(Default)]
struct Here {
    tracks: Vec<Local>,
    by_id: HashMap<TrackId, usize>,
    by_path: HashMap<String, usize>,
    by_album: HashMap<(String, String, String), Vec<usize>>,
    by_name: HashMap<(String, String), Vec<usize>>,
}

enum Found {
    Path,
    Tags,
}

impl Here {
    /// The track here a track of the file is: the same path, else the same
    /// title, artist and album, else title and artist, of the same length.
    /// Among several, a present one, then the oldest.
    fn find(&self, track: &TrackEntry) -> Option<(TrackId, Found)> {
        if let Some(&at) = self.by_path.get(&paths::compare_key(&track.path)) {
            return Some((self.tracks[at].id, Found::Path));
        }
        let title = shown_title(track.title.as_deref(), &track.path);
        let artist = key(track.artist.as_deref());
        let best = |list: Option<&Vec<usize>>| {
            list?
                .iter()
                .map(|&at| &self.tracks[at])
                .filter(|local| same_length(local.duration_ms, track.duration_ms))
                .min_by_key(|local| (!local.present, local.id))
                .map(|local| local.id)
        };
        best(
            self.by_album
                .get(&(title.clone(), artist.clone(), key(track.album.as_deref()))),
        )
        .or_else(|| best(self.by_name.get(&(title, artist))))
        .map(|id| (id, Found::Tags))
    }

    /// The favourite and rating of a track here; none for a track added.
    fn marks(&self, target: Target) -> (bool, u8) {
        match target {
            Target::Local(id) => self.by_id.get(&id).map_or((false, 0), |&at| {
                (self.tracks[at].favorite, self.tracks[at].rating)
            }),
            Target::Ghost(_) => (false, 0),
        }
    }

    /// The plays, last play and skips of a track here; none for one added.
    fn counts(&self, target: Target) -> (u32, Option<i64>, u32) {
        match target {
            Target::Local(id) => self
                .by_id
                .get(&id)
                .map_or((0, None, 0), |&at| self.tracks[at].counts),
            Target::Ghost(_) => (0, None, 0),
        }
    }
}

/// A track to add as missing, as the file describes it.
fn ghost(entry: &TrackEntry) -> Track {
    let mut track = Track::bare(
        entry.path.clone(),
        FileStamp {
            size: entry.size,
            modified_ms: 0,
        },
    );
    if !entry.format.is_empty() {
        track.format.clone_from(&entry.format);
    }
    track.title.clone_from(&entry.title);
    track.artist.clone_from(&entry.artist);
    track.album_artist.clone_from(&entry.album_artist);
    track.album.clone_from(&entry.album);
    // Numbers bounded as a file's are (KAN-84).
    track.track_number = bounded_number(entry.track);
    track.disc_number = bounded_number(entry.disc);
    track.year = bounded_year(entry.year);
    track.genre.clone_from(&entry.genre);
    track.duration_ms = entry.duration_ms;
    track
}

fn put(tx: &Transaction<'_>, key: &str, value: &str) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) \
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

/// A setting of the file: the same as here, or written in its place.
fn setting(plan: &mut Plan, id: SettingId, same: bool, rows: &[(&'static str, String)]) {
    if same {
        plan.preview.settings.same.push(id);
    } else {
        plan.preview.settings.replaced.push(id);
        plan.settings.extend_from_slice(rows);
    }
}

impl Index {
    /// Everything the user made, as the backup writes it.
    pub fn backup(&self, app: &str, now_ms: i64) -> rusqlite::Result<Backup> {
        let lists = self.playlists()?;
        let health_ignored = self.health_ignored()?;
        let mut named: HashSet<i64> = lists
            .playlists
            .iter()
            .flat_map(|p| p.tracks.iter().map(|t| t.0))
            .collect();
        named.extend(health_ignored.iter().flat_map(|k| key_ids(k)));
        let listens = self.backup_listens()?;
        // The player's settings, without its queue (KAN-87).
        let memory = self.player_moment()?;
        named.extend(listens.tracks.iter().filter_map(|t| t.id));
        let folders: HashMap<i64, String> = lists
            .folders
            .iter()
            .map(|f| (f.id.0, f.name.clone()))
            .collect();
        let libraries = self.libraries()?;
        let root_of = |id: i64| {
            libraries
                .iter()
                .find(|l| l.id.0 == id)
                .map(|l| l.root.clone())
        };
        Ok(Backup {
            format: FORMAT.to_owned(),
            version: VERSION,
            exported_ms: now_ms,
            app: app.to_owned(),
            libraries: libraries
                .iter()
                .map(|l| LibraryEntry {
                    id: l.id.0,
                    name: l.name.clone(),
                    root: l.root.clone(),
                    watch: l.watch,
                    exclusions: l.exclusions.clone(),
                })
                .collect(),
            settings: SettingsEntry {
                general: Some(self.settings()?),
                appearance: Some(self.appearance()?),
                track_view: self.track_view()?,
                album_view: self.album_view()?,
                player: Some(self.player_choice()?),
                leveling: memory.as_ref().map(|m| m.leveling),
                crossfade: memory.as_ref().map(|m| m.crossfade),
                equalizer: memory.as_ref().map(|m| m.equalizer),
                endless: memory.as_ref().map(|m| m.endless),
                always_previous: memory.as_ref().map(|m| m.always_previous),
                tidy_template: self.json(tidy_journal::TEMPLATE)?,
                send_template: self.json(send::TEMPLATE)?,
                health_ignored: Some(health_ignored),
            },
            tracks: self.backup_tracks(&named)?,
            playlist_folders: lists.folders.iter().map(|f| f.name.clone()).collect(),
            playlists: lists
                .playlists
                .into_iter()
                .map(|p| PlaylistEntry {
                    name: p.name,
                    folder: p.folder.and_then(|f| folders.get(&f.0).cloned()),
                    changed_ms: p.changed_ms,
                    tracks: p.tracks.iter().map(|t| t.0).collect(),
                    rule_library: p.rule.as_ref().and_then(|r| r.library).and_then(root_of),
                    rule: p.rule,
                })
                .collect(),
            listens,
            history: self.history()?,
        })
    }

    /// The history of the playbacks, each track described once, and the
    /// time played (KAN-48).
    fn backup_listens(&self) -> rusqlite::Result<Listens> {
        let mut listens = Listens::default();
        let mut described: HashMap<PlayedTrack, usize> = HashMap::new();
        let mut stmt = self.conn.prepare(
            "SELECT at_ms, track_id, title, artist, album_artist, album FROM listens \
             ORDER BY at_ms, rowid",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let track = PlayedTrack {
                id: r.get(1)?,
                title: r.get(2)?,
                artist: r.get(3)?,
                album_artist: r.get(4)?,
                album: r.get(5)?,
            };
            let next = described.len();
            let n = *described.entry(track.clone()).or_insert_with(|| {
                listens.tracks.push(track);
                next
            });
            listens.plays.push((r.get(0)?, n));
        }
        listens.hours = self
            .conn
            .prepare("SELECT hour, ms FROM listening_hours ORDER BY hour")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(listens)
    }

    /// The tracks with a favourite, a rating or listens, and those of
    /// `named`.
    fn backup_tracks(&self, named: &HashSet<i64>) -> rusqlite::Result<Vec<TrackEntry>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, path, title, artist, album_artist, album, track_number, disc_number, \
             year, genre, duration_ms, size, format, favorite, rating, plays, played_ms, skips \
             FROM tracks ORDER BY id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(TrackEntry {
                id: r.get(0)?,
                path: r.get(1)?,
                title: r.get(2)?,
                artist: r.get(3)?,
                album_artist: r.get(4)?,
                album: r.get(5)?,
                track: r.get(6)?,
                disc: r.get(7)?,
                year: r.get(8)?,
                genre: r.get(9)?,
                duration_ms: r
                    .get::<_, Option<i64>>(10)?
                    .and_then(|d| u64::try_from(d).ok()),
                size: r.get::<_, i64>(11)?.try_into().unwrap_or(0),
                format: r.get(12)?,
                favorite: r.get(13)?,
                rating: r.get(14)?,
                plays: r.get(15)?,
                played_ms: r.get(16)?,
                skips: r.get(17)?,
            })
        })?;
        let mut tracks = Vec::new();
        for row in rows {
            let track = row?;
            if track.favorite || track.rating > 0 || track.heard() || named.contains(&track.id) {
                tracks.push(track);
            }
        }
        Ok(tracks)
    }

    /// The journals of the tags and of the tidyings, each change in order.
    fn history(&self) -> rusqlite::Result<History> {
        let value =
            |text: String| serde_json::from_str(&text).unwrap_or(serde_json::Value::String(text));
        let mut history = History::default();
        let mut at = HashMap::new();
        let mut stmt = self
            .conn
            .prepare("SELECT id, done_ms, undone_ms FROM tag_changes ORDER BY id")?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            at.insert(r.get::<_, i64>(0)?, history.tags.len());
            history.tags.push(TagChangeEntry {
                done_ms: r.get(1)?,
                undone_ms: r.get(2)?,
                files: Vec::new(),
            });
        }
        let mut stmt = self.conn.prepare(
            "SELECT e.change_id, t.path, e.before, e.after FROM tag_edits e \
             JOIN tracks t ON t.id = e.track_id ORDER BY e.change_id, t.path",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            if let Some(&i) = at.get(&r.get::<_, i64>(0)?) {
                history.tags[i].files.push(TagEditEntry {
                    path: r.get(1)?,
                    before: value(r.get(2)?),
                    after: value(r.get(3)?),
                });
            }
        }
        at.clear();
        let mut stmt = self
            .conn
            .prepare("SELECT id, done_ms, undone_ms FROM tidy_changes ORDER BY id")?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            at.insert(r.get::<_, i64>(0)?, history.tidyings.len());
            history.tidyings.push(TidyingEntry {
                done_ms: r.get(1)?,
                undone_ms: r.get(2)?,
                moves: Vec::new(),
            });
        }
        let mut stmt = self.conn.prepare(
            "SELECT change_id, from_path, to_path FROM tidy_moves ORDER BY change_id, seq",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            if let Some(&i) = at.get(&r.get::<_, i64>(0)?) {
                history.tidyings[i].moves.push(MoveEntry {
                    from: r.get(1)?,
                    to: r.get(2)?,
                });
            }
        }
        Ok(history)
    }

    /// The index's tracks, to find the file's in.
    fn here(&self) -> rusqlite::Result<Here> {
        let mut here = Here::default();
        let mut stmt = self.conn.prepare(
            "SELECT id, path, title, artist, album, duration_ms, status, favorite, rating, \
             plays, played_ms, skips FROM tracks ORDER BY id",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let path: String = r.get(1)?;
            let title = shown_title(r.get::<_, Option<String>>(2)?.as_deref(), &path);
            let artist = key(r.get::<_, Option<String>>(3)?.as_deref());
            let album = key(r.get::<_, Option<String>>(4)?.as_deref());
            let at = here.tracks.len();
            let id = TrackId(r.get(0)?);
            here.tracks.push(Local {
                id,
                duration_ms: r
                    .get::<_, Option<i64>>(5)?
                    .and_then(|d| u64::try_from(d).ok()),
                present: r.get::<_, String>(6)? != "missing",
                favorite: r.get(7)?,
                rating: r.get(8)?,
                counts: (r.get(9)?, r.get(10)?, r.get(11)?),
            });
            here.by_id.insert(id, at);
            here.by_path.insert(paths::compare_key(&path), at);
            here.by_album
                .entry((title.clone(), artist.clone(), album))
                .or_default()
                .push(at);
            here.by_name.entry((title, artist)).or_default().push(at);
        }
        Ok(here)
    }

    /// What importing the `sections` of `backup` would do, as the index
    /// now is.
    pub fn import_plan(
        &self,
        backup: &Backup,
        sections: Sections,
        cx: &Context<'_>,
    ) -> Result<Plan, LibraryError> {
        let mut plan = Plan::default();
        plan.preview.exported_ms = backup.exported_ms;
        plan.preview.app.clone_from(&backup.app);
        plan.preview.holds = backup.holds();
        plan.preview.history = HistoryPreview {
            tags: backup.history.tags.len(),
            tidyings: backup.history.tidyings.len(),
        };
        let mut roots: Vec<(String, String)> = self
            .libraries()?
            .into_iter()
            .map(|l| (l.name, l.root))
            .collect();
        if sections.libraries {
            plan_libraries(&mut plan, backup, cx, &mut roots);
        }

        let mut needed = Vec::new();
        let mut seen = HashSet::new();
        let mut need = |id: i64| {
            if seen.insert(id) {
                needed.push(id);
            }
        };
        if sections.marks {
            for track in backup.tracks.iter().filter(|t| t.favorite || t.rating > 0) {
                need(track.id);
            }
        }
        if sections.listens {
            for track in backup.tracks.iter().filter(|t| t.heard()) {
                need(track.id);
            }
        }
        if sections.playlists {
            for &id in backup.playlists.iter().flat_map(|p| &p.tracks) {
                need(id);
            }
        }
        if sections.settings {
            for keyed in backup.settings.health_ignored.iter().flatten() {
                key_ids(keyed).into_iter().for_each(&mut need);
            }
        }
        let here = self.here()?;
        let targets = resolve(&mut plan, backup, &here, &needed, &roots);

        if sections.marks {
            plan_marks(&mut plan, backup, &here, &targets);
        }
        if sections.listens {
            self.plan_listens(&mut plan, backup, &here, &targets)?;
        }
        if sections.playlists {
            self.plan_playlists(&mut plan, backup, &targets)?;
        }
        if sections.settings {
            self.plan_settings(&mut plan, backup, &targets, cx)?;
        }
        Ok(plan)
    }

    /// The listens of the file (KAN-48): each track's counts raised to the
    /// file's, the playbacks the history lacks, the hours' time played
    /// raised.
    fn plan_listens(
        &self,
        plan: &mut Plan,
        backup: &Backup,
        here: &Here,
        targets: &HashMap<i64, Target>,
    ) -> rusqlite::Result<()> {
        let mut counts: HashMap<Target, (u32, Option<i64>, u32)> = HashMap::new();
        let mut order = Vec::new();
        for entry in backup.tracks.iter().filter(|t| t.heard()) {
            let Some(&target) = targets.get(&entry.id) else {
                continue;
            };
            let merged = counts.entry(target).or_insert_with(|| {
                order.push(target);
                here.counts(target)
            });
            merged.0 = merged.0.max(entry.plays);
            merged.1 = merged.1.max(entry.played_ms);
            merged.2 = merged.2.max(entry.skips);
        }
        for target in order {
            let merged = counts[&target];
            if merged != here.counts(target) {
                plan.preview.listens.counts += 1;
                plan.counts.push((target, merged.0, merged.1, merged.2));
            }
        }

        let mut known: HashSet<(i64, String)> = self
            .conn
            .prepare("SELECT at_ms, title FROM listens")?
            .query_map([], |r| {
                Ok((r.get(0)?, key(Some(r.get::<_, String>(1)?.as_str()))))
            })?
            .collect::<rusqlite::Result<_>>()?;
        for &(at, n) in &backup.listens.plays {
            let track = &backup.listens.tracks[n];
            if known.insert((at, key(Some(&track.title)))) {
                plan.preview.listens.plays += 1;
                let target = track.id.and_then(|id| targets.get(&id).copied());
                plan.listens.push((at, target, track.clone()));
            } else {
                plan.preview.listens.plays_already += 1;
            }
        }

        let mut hours: HashMap<i64, i64> = self
            .conn
            .prepare("SELECT hour, ms FROM listening_hours")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for &(hour, ms) in &backup.listens.hours {
            let here = hours.entry(hour).or_default();
            if ms > *here {
                *here = ms;
                plan.hours.push((hour, ms));
            }
        }
        let raised: HashSet<i64> = plan.hours.iter().map(|(hour, _)| *hour).collect();
        plan.preview.listens.hours = raised.len();
        Ok(())
    }

    fn plan_playlists(
        &self,
        plan: &mut Plan,
        backup: &Backup,
        targets: &HashMap<i64, Target>,
    ) -> rusqlite::Result<()> {
        let current = self.playlists()?;
        let lists: HashMap<String, PlaylistId> = current
            .playlists
            .iter()
            .map(|p| (playlists::name_key(&p.name), p.id))
            .collect();
        let mut folders: HashSet<String> = current
            .folders
            .iter()
            .map(|f| playlists::name_key(&f.name))
            .collect();
        let mut folder = |plan: &mut Plan, name: &str| {
            let name = playlists::clean_name(name).ok()?;
            if folders.insert(playlists::name_key(&name)) {
                plan.folders.push(name.clone());
                plan.preview.playlists.folders += 1;
            }
            Some(name)
        };
        for name in &backup.playlist_folders {
            folder(plan, name);
        }
        plan.roots = backup
            .libraries
            .iter()
            .map(|l| (l.id, l.root.clone()))
            .collect();
        let mut seen = HashSet::new();
        for entry in &backup.playlists {
            let Ok(name) = playlists::clean_name(&entry.name) else {
                continue;
            };
            // A rule this Kanade would refuse is left out with its playlist.
            // Its folders keep the file's libraries until they are written.
            let rule = match entry.rule.clone().map(|mut rule| {
                rule.library = None;
                rule.checked()
            }) {
                Some(Ok(rule)) => Some((rule, entry.rule_library.clone())),
                Some(Err(_)) => continue,
                None => None,
            };
            let named = playlists::name_key(&name);
            if !seen.insert(named.clone()) {
                continue;
            }
            let in_folder = entry.folder.as_deref().and_then(|f| folder(plan, f));
            let mut held = HashSet::new();
            let tracks = entry
                .tracks
                .iter()
                .filter_map(|id| targets.get(id).copied())
                .filter(|t| held.insert(*t))
                .collect();
            let replaces = lists.get(&named).copied();
            if replaces.is_some() {
                plan.preview.playlists.replaced.push(name.clone());
            } else {
                plan.preview.playlists.added.push(name.clone());
            }
            plan.playlists.push(NewPlaylist {
                name,
                folder: in_folder,
                replaces,
                changed_ms: entry.changed_ms,
                tracks: if rule.is_some() { Vec::new() } else { tracks },
                rule,
            });
        }
        Ok(())
    }

    fn plan_settings(
        &self,
        plan: &mut Plan,
        backup: &Backup,
        targets: &HashMap<i64, Target>,
        cx: &Context<'_>,
    ) -> rusqlite::Result<()> {
        let s = &backup.settings;
        if let Some(general) = &s.general {
            let same = *general == self.settings()?;
            setting(plan, SettingId::General, same, &general.rows());
        }
        if let Some(appearance) = &s.appearance {
            let same = *appearance == self.appearance()?;
            setting(
                plan,
                SettingId::Appearance,
                same,
                &[(APPEARANCE, json(appearance))],
            );
        }
        if let Some(view) = &s.track_view {
            let same = Some(view) == self.track_view()?.as_ref();
            setting(
                plan,
                SettingId::TrackView,
                same,
                &[(TRACK_VIEW, json(view))],
            );
        }
        if let Some(view) = &s.album_view {
            let same = Some(view) == self.album_view()?.as_ref();
            setting(
                plan,
                SettingId::AlbumView,
                same,
                &[(ALBUM_VIEW, json(view))],
            );
        }
        if let Some(player) = &s.player {
            let found = match player {
                PlayerChoice::Program { path } => (cx.player_found)(path),
                PlayerChoice::Builtin | PlayerChoice::Default => true,
            };
            if found {
                let same = *player == self.player_choice()?;
                setting(plan, SettingId::Player, same, &[(PLAYER, json(player))]);
            } else {
                plan.preview.settings.refused.push(SettingId::Player);
            }
        }
        let memory = self.player_moment()?.unwrap_or_default();
        if let Some(leveling) = s.leveling {
            if leveling == memory.leveling {
                plan.preview.settings.same.push(SettingId::Leveling);
            } else {
                plan.preview.settings.replaced.push(SettingId::Leveling);
                plan.leveling = Some(leveling);
            }
        }
        if let Some(crossfade) = s.crossfade {
            if crossfade == memory.crossfade {
                plan.preview.settings.same.push(SettingId::Crossfade);
            } else {
                plan.preview.settings.replaced.push(SettingId::Crossfade);
                plan.crossfade = Some(crossfade);
            }
        }
        if let Some(equalizer) = s.equalizer {
            if equalizer == memory.equalizer {
                plan.preview.settings.same.push(SettingId::Equalizer);
            } else {
                plan.preview.settings.replaced.push(SettingId::Equalizer);
                plan.equalizer = Some(equalizer);
            }
        }
        if let Some(endless) = s.endless {
            if endless == memory.endless {
                plan.preview.settings.same.push(SettingId::Endless);
            } else {
                plan.preview.settings.replaced.push(SettingId::Endless);
                plan.endless = Some(endless);
            }
        }
        if let Some(on) = s.always_previous {
            if on == memory.always_previous {
                plan.preview.settings.same.push(SettingId::AlwaysPrevious);
            } else {
                plan.preview
                    .settings
                    .replaced
                    .push(SettingId::AlwaysPrevious);
                plan.always_previous = Some(on);
            }
        }
        for (id, key, template) in [
            (
                SettingId::TidyTemplate,
                tidy_journal::TEMPLATE,
                &s.tidy_template,
            ),
            (SettingId::SendTemplate, send::TEMPLATE, &s.send_template),
        ] {
            if let Some(template) = template {
                let same = Some(template) == self.json::<String>(key)?.as_ref();
                setting(plan, id, same, &[(key, json(template))]);
            }
        }
        if let Some(keys) = &s.health_ignored {
            let here = self.health_ignored()?;
            let known: HashSet<&str> = here.iter().map(String::as_str).collect();
            let mut added = Vec::new();
            for keyed in keys {
                let ignored = match id_key(keyed) {
                    None => Ignored::Text(keyed.clone()),
                    Some(IdKey::Track { check, id }) => {
                        let Some(&target) = targets.get(&id) else {
                            continue;
                        };
                        Ignored::Track {
                            check: check.to_owned(),
                            target,
                        }
                    }
                    Some(IdKey::Duplicates(ids)) => {
                        let Some(group) = ids
                            .iter()
                            .map(|id| targets.get(id).copied())
                            .collect::<Option<Vec<Target>>>()
                        else {
                            continue;
                        };
                        Ignored::Duplicates(group)
                    }
                };
                // Said again only when it would read the same here.
                let again = match &ignored {
                    Ignored::Text(text) => known.contains(text.as_str()),
                    Ignored::Track {
                        check,
                        target: Target::Local(id),
                    } => known.contains(format!("{check}|track:{}", id.0).as_str()),
                    Ignored::Duplicates(group) => local_group(group, |_| None)
                        .is_some_and(|text| known.contains(text.as_str())),
                    Ignored::Track { .. } => false,
                };
                if !again {
                    added.push(ignored);
                }
            }
            if !added.is_empty() {
                plan.preview.settings.ignored = added.len();
                plan.ignored = Some((here, added));
            }
        }
        Ok(())
    }
}

/// A rule of the file as this PC keeps it (JSON): its library, and those of
/// its folders (`roots`, by the file's ids), found by their root, among
/// those here and those the import adds; none when it is not there.
fn rule_here(
    tx: &Transaction<'_>,
    rule: &Rule,
    root: Option<&str>,
    roots: &HashMap<i64, String>,
) -> rusqlite::Result<String> {
    let here = |root: Option<&str>| match root {
        Some(root) => tx
            .query_row(
                "SELECT id FROM libraries WHERE root_key = ?1",
                [paths::compare_key(root)],
                |r| r.get(0),
            )
            .optional(),
        None => Ok(None),
    };
    let mut rule = rule.clone();
    rule.library = here(root)?;
    for followed in &mut rule.folders {
        let root = followed.library.and_then(|id| roots.get(&id));
        followed.library = here(root.map(String::as_str))?;
    }
    Ok(serde_json::to_string(&rule).unwrap_or_default())
}

impl Index {
    /// Writes `plan`, all or nothing; the libraries it added.
    pub fn apply_import(&mut self, plan: &Plan, now_ms: i64) -> rusqlite::Result<Vec<LibraryId>> {
        let tx = self.conn.transaction()?;
        let mut added = Vec::new();
        for library in &plan.libraries {
            tx.execute(
                "INSERT INTO libraries (name, root, root_key, added_ms, watch, exclusions) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    library.name,
                    library.root,
                    paths::compare_key(&library.root),
                    now_ms,
                    library.watch,
                    json(&library.exclusions)
                ],
            )?;
            added.push(LibraryId(tx.last_insert_rowid()));
        }
        for (key, value) in &plan.settings {
            put(&tx, key, value)?;
        }

        let mut ghosts = HashMap::new();
        for (file_id, track) in &plan.ghosts {
            insert_tracks(&tx, std::slice::from_ref(track), now_ms)?;
            let id = tx.last_insert_rowid();
            tx.execute(
                "UPDATE tracks SET status = 'missing', status_since_ms = ?2 WHERE id = ?1",
                params![id, now_ms],
            )?;
            ghosts.insert(*file_id, TrackId(id));
        }
        let local = |target: &Target| match target {
            Target::Local(id) => Some(*id),
            Target::Ghost(file_id) => ghosts.get(file_id).copied(),
        };

        {
            let mut favorite = tx.prepare("UPDATE tracks SET favorite = 1 WHERE id = ?1")?;
            for id in plan.favorites.iter().filter_map(local) {
                favorite.execute([id.0])?;
            }
            let mut rating = tx.prepare("UPDATE tracks SET rating = ?2 WHERE id = ?1")?;
            for (target, stars) in &plan.ratings {
                if let Some(id) = local(target) {
                    rating.execute(params![id.0, stars])?;
                }
            }
            let mut counts = tx.prepare(
                "UPDATE tracks SET plays = max(plays, ?2), skips = max(skips, ?4), \
                 played_ms = CASE WHEN ?3 > coalesce(played_ms, 0) THEN ?3 ELSE played_ms END \
                 WHERE id = ?1",
            )?;
            for (target, plays, played_ms, skips) in &plan.counts {
                if let Some(id) = local(target) {
                    counts.execute(params![id.0, plays, played_ms, skips])?;
                }
            }
            let mut listen = tx.prepare(
                "INSERT INTO listens (at_ms, track_id, title, artist, album_artist, album) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?;
            for (at, target, track) in &plan.listens {
                listen.execute(params![
                    at,
                    target.as_ref().and_then(local).map(|id| id.0),
                    track.title,
                    track.artist,
                    track.album_artist,
                    track.album
                ])?;
            }
            let mut hour = tx.prepare(
                "INSERT INTO listening_hours (hour, ms) VALUES (?1, ?2) \
                 ON CONFLICT (hour) DO UPDATE SET ms = max(ms, excluded.ms)",
            )?;
            for (at, ms) in &plan.hours {
                hour.execute(params![at, ms])?;
            }
        }

        for name in &plan.folders {
            tx.execute(
                "INSERT INTO playlist_folders (name, name_key) VALUES (?1, ?2)",
                params![name, playlists::name_key(name)],
            )?;
        }
        let folders: HashMap<String, i64> = tx
            .prepare("SELECT name_key, id FROM playlist_folders")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for list in &plan.playlists {
            let folder = list
                .folder
                .as_deref()
                .and_then(|f| folders.get(&playlists::name_key(f)).copied());
            let changed_ms = if list.changed_ms > 0 {
                list.changed_ms
            } else {
                now_ms
            };
            let rule = list
                .rule
                .as_ref()
                .map(|(rule, root)| rule_here(&tx, rule, root.as_deref(), &plan.roots))
                .transpose()?;
            let id = if let Some(id) = list.replaces {
                tx.execute(
                    "UPDATE playlists SET folder_id = ?2, changed_ms = ?3, rule = ?4 WHERE id = ?1",
                    params![id.0, folder, changed_ms, rule],
                )?;
                tx.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?1", [id.0])?;
                id.0
            } else {
                tx.execute(
                    "INSERT INTO playlists (name, name_key, folder_id, changed_ms, rule) \
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        list.name,
                        playlists::name_key(&list.name),
                        folder,
                        changed_ms,
                        rule
                    ],
                )?;
                tx.last_insert_rowid()
            };
            let mut insert = tx.prepare(
                "INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (?1, ?2, ?3)",
            )?;
            let mut held = HashSet::new();
            let mut position = 0_i64;
            for track in list.tracks.iter().filter_map(local) {
                if held.insert(track) {
                    insert.execute(params![id, position, track.0])?;
                    position += 1;
                }
            }
        }

        if let Some((here, added_keys)) = &plan.ignored {
            let mut list = here.clone();
            let mut known: HashSet<String> = list.iter().cloned().collect();
            for ignored in added_keys {
                let text = match ignored {
                    Ignored::Text(text) => Some(text.clone()),
                    Ignored::Track { check, target } => {
                        local(target).map(|id| format!("{check}|track:{}", id.0))
                    }
                    Ignored::Duplicates(group) => local_group(group, |f| ghosts.get(&f).copied()),
                };
                if let Some(text) = text
                    && known.insert(text.clone())
                {
                    list.push(text);
                }
            }
            put(&tx, health::IGNORED, &json(&health::sanitized(list)))?;
        }
        tx.commit()?;
        Ok(added)
    }
}

/// The key of a group of duplicates here, as src/lib/duplicates.ts writes
/// it; none when its tracks are not all here, or no longer two.
fn local_group(group: &[Target], ghost: impl Fn(i64) -> Option<TrackId>) -> Option<String> {
    let mut ids = group
        .iter()
        .map(|target| match target {
            Target::Local(id) => Some(id.0),
            Target::Ghost(file_id) => ghost(*file_id).map(|id| id.0),
        })
        .collect::<Option<Vec<i64>>>()?;
    ids.sort_unstable();
    ids.dedup();
    let ids: Vec<String> = ids.iter().map(i64::to_string).collect();
    (ids.len() > 1).then(|| format!("{DUPLICATES}|{}", ids.join(",")))
}

/// The libraries of the file: added when their folder makes a library here
/// beside the others (and the ones added before them), else said.
fn plan_libraries(
    plan: &mut Plan,
    backup: &Backup,
    cx: &Context<'_>,
    roots: &mut Vec<(String, String)>,
) {
    for (at, entry) in backup.libraries.iter().enumerate() {
        let checked = match written_root(&entry.root) {
            Err(error) => Err(error),
            // Looking for a network folder would reach its host, whoever
            // wrote the file (KAN-82): only one that is a library here
            // already is said as such, from its text.
            Ok(Written::Network(root)) => libraries::placed_root(root.clone(), cx.too_broad, roots)
                .and(Err(LibraryError::NetworkRoot { root })),
            Ok(Written::Drive(root)) => match cx.roots {
                Roots::Written => Ok(root),
                Roots::Found(found) => found.get(at).cloned().unwrap_or(Ok(root)),
            }
            .and_then(|root| libraries::placed_root(root, cx.too_broad, roots)),
        };
        match checked {
            Ok(root) => {
                let name = match entry.name.trim() {
                    "" => libraries::default_name(&root),
                    name => name.to_owned(),
                };
                roots.push((name.clone(), root.clone()));
                plan.preview.libraries.added.push(NamedRoot {
                    name: name.clone(),
                    root: root.clone(),
                });
                plan.libraries.push(NewLibrary {
                    name,
                    root,
                    watch: entry.watch,
                    exclusions: entry.exclusions.clone(),
                });
            }
            Err(LibraryError::AlreadyAdded { name }) => {
                plan.preview.libraries.already.push(name);
            }
            Err(error) => plan.preview.libraries.refused.push(RefusedRoot {
                root: entry.root.clone(),
                error,
            }),
        }
    }
}

/// Where each track of the file `needed` lands here: a track of the index,
/// one to add as missing in a library, or none.
fn resolve(
    plan: &mut Plan,
    backup: &Backup,
    here: &Here,
    needed: &[i64],
    roots: &[(String, String)],
) -> HashMap<i64, Target> {
    let mut entries: HashMap<i64, &TrackEntry> = HashMap::new();
    for track in &backup.tracks {
        entries.entry(track.id).or_insert(track);
    }
    let mut targets = HashMap::new();
    let mut ghost_at: HashMap<String, i64> = HashMap::new();
    for &id in needed {
        // An id the file names but does not describe: nothing to find.
        let Some(entry) = entries.get(&id) else {
            continue;
        };
        let tracks = &mut plan.preview.tracks;
        let target = if let Some((local, found)) = here.find(entry) {
            match found {
                Found::Path => tracks.by_path += 1,
                Found::Tags => tracks.by_tags += 1,
            }
            Target::Local(local)
        } else if plain_path(&entry.path)
            && roots
                .iter()
                .any(|(_, root)| paths::is_under(&entry.path, root))
        {
            let path = paths::compare_key(&entry.path);
            if let Some(&first) = ghost_at.get(&path) {
                Target::Ghost(first)
            } else {
                ghost_at.insert(path, id);
                tracks.at_scan += 1;
                plan.ghosts.push((id, ghost(entry)));
                Target::Ghost(id)
            }
        } else {
            tracks.missing += 1;
            if tracks.missing_named.len() < MISSING_NAMED {
                tracks.missing_named.push(NamedTrack {
                    title: entry
                        .title
                        .clone()
                        .or_else(|| file_stem(&entry.path))
                        .unwrap_or_default(),
                    artist: entry.artist.clone(),
                });
            }
            continue;
        };
        targets.insert(id, target);
    }
    targets
}

/// The favourites and ratings of the file, on the tracks found: a
/// favourite is added, a rating replaces the one here.
fn plan_marks(plan: &mut Plan, backup: &Backup, here: &Here, targets: &HashMap<i64, Target>) {
    let mut favorites = HashSet::new();
    let mut rated = HashSet::new();
    for entry in &backup.tracks {
        let Some(&target) = targets.get(&entry.id) else {
            continue;
        };
        let (favorite, rating) = here.marks(target);
        let marks = &mut plan.preview.marks;
        if entry.favorite && favorites.insert(target) {
            if favorite {
                marks.favorites_already += 1;
            } else {
                marks.favorites += 1;
                plan.favorites.push(target);
            }
        }
        let stars = u8::try_from(entry.rating).unwrap_or(super::marks::MAX_RATING);
        if stars > 0 && rated.insert(target) {
            if stars == rating {
                marks.ratings_same += 1;
            } else {
                if rating == 0 {
                    marks.ratings_added += 1;
                } else {
                    marks.ratings_replaced += 1;
                }
                plan.ratings.push((target, stars));
            }
        }
    }
}

impl LibraryService {
    /// Writes everything the user made to the file `to`; what went in.
    pub fn export_backup(&self, to: &Path, app: &str) -> Result<Saved, LibraryError> {
        let backup = self.index().backup(app, store::now_ms())?;
        // Written whole (KAN-109): the backup chosen over stays as it was
        // if the write is cut short.
        whole_file::write(to, to_json(&backup).as_bytes(), Over::Replace).map_err(|e| {
            LibraryError::Io {
                message: e.to_string(),
            }
        })?;
        Ok(backup.saved())
    }

    /// What importing the `sections` of `backup` would do.
    pub fn backup_preview(
        &self,
        backup: &Backup,
        sections: Sections,
        player_found: &dyn Fn(&str) -> bool,
    ) -> Result<Preview, LibraryError> {
        let cx = Context {
            too_broad: self.too_broad(),
            player_found,
            roots: Roots::Written,
        };
        Ok(self.index().import_plan(backup, sections, &cx)?.preview)
    }

    /// Brings in the `sections` of `backup`, all or nothing, then scans the
    /// libraries it added. The plan done: what the interface says, and the
    /// settings of the built-in player for it to take.
    pub fn import_backup(
        &self,
        backup: &Backup,
        sections: Sections,
        player_found: &dyn Fn(&str) -> bool,
    ) -> Result<Plan, LibraryError> {
        // Their folders looked for now, the index not locked: a folder that
        // does not answer (a drive asleep) holds no one up.
        let found = if sections.libraries {
            find_roots(backup)
        } else {
            Vec::new()
        };
        let cx = Context {
            too_broad: self.too_broad(),
            player_found,
            roots: Roots::Found(&found),
        };
        // The libraries where tracks come in as missing: none of their
        // scans writes meanwhile, so none adds the same path behind them.
        let held: Vec<LibraryId> = {
            let index = self.index();
            let plan = index.import_plan(backup, sections, &cx)?;
            index
                .libraries()?
                .into_iter()
                .filter(|l| plan.ghost_paths().any(|p| paths::is_under(p, &l.root)))
                .map(|l| l.id)
                .collect()
        };
        let holds: Vec<ScanHold> = held.iter().map(|id| self.scanner().hold(*id)).collect();
        let (plan, added) = {
            let mut index = self.index();
            let plan = index.import_plan(backup, sections, &cx)?;
            let added = index.apply_import(&plan, store::now_ms())?;
            (plan, added)
        };
        drop(holds);
        if !added.is_empty() {
            self.rewatch();
            for id in added {
                self.scanner().enqueue(id, false);
            }
        }
        self.scanner().changed();
        Ok(plan)
    }
}

#[cfg(test)]
mod tests;
