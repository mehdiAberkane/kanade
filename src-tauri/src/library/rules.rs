//! Playlists by rule and automatic playlists (KAN-57).
//!
//! A playlist by rule keeps its rule, never its tracks: they are worked out
//! each time the playlists are read, from the tracks present in the index,
//! so the playlist follows the tracks added, tagged anew, rated, played or
//! gone. The rule speaks Ongaku's words (its `RuleList`: genre, years,
//! durations, folder), with more conditions (artist, formats, lossless,
//! library, rating, plays, added lately) and several folders (KAN-129), all
//! of them together, then an order and a limit. The automatic playlists are
//! Ongaku's (ONG-32), and « Mieux notés ». The rules shared with Ongaku are in
//! docs/listes.md.
//!
//! `select` and `automatic` are pure: the tracks in, their ids out, in the
//! playlist's order.

use std::cmp::{Ordering, Reverse};

use icu_normalizer::DecomposingNormalizerBorrowed;
use rusqlite::Connection;
use serde::{Deserialize, Deserializer, Serialize};

use super::index::TrackId;
use super::names::{self, MoreNames, NameField};
use super::paths;
use super::scan::LibraryError;

/// Characters kept of a rule's text (a genre, an artist).
pub const MAX_TEXT_CHARS: usize = 256;
/// Characters kept of a folder, its names from its library's root.
const MAX_FOLDER_CHARS: usize = 1024;
/// Folders a rule may follow.
pub const MAX_FOLDERS: usize = 100;
/// Formats a rule may name.
pub const MAX_FORMATS: usize = 16;
/// The largest limit, whatever its unit.
pub const MAX_LIMIT: u32 = 1_000_000;
/// The sizes the automatic playlists may take, as Ongaku offers them.
pub const AUTO_SIZES: [u32; 4] = [25, 50, 100, 200];
pub const DEFAULT_AUTO_SIZE: u32 = 50;

const DAY_MS: i64 = 86_400_000;
/// A favourite not played for this long is to rediscover, as in Ongaku and
/// the listening statistics (KAN-50).
const REDISCOVER_AFTER_MS: i64 = 30 * DAY_MS;
/// A « Mo » of a limit, as the Explorer counts them.
const MEGABYTE: i64 = 1024 * 1024;
/// An MP4 this rich is ALAC, as the interface guesses (`isLossless`).
const ALAC_FROM_KBPS: u32 = 500;
const LOSSLESS: [&str; 5] = ["FLAC", "WAV", "AIFF", "APE", "WavPack"];
const LOSSY: [&str; 7] = [
    "MP3",
    "AAC",
    "MP4",
    "Ogg Vorbis",
    "Opus",
    "Musepack",
    "Speex",
];

/// What the tracks of a playlist by rule are: those that meet every
/// condition, in its order, up to its limit. A condition at zero (or empty)
/// is no condition, as in Ongaku's backup.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Rule {
    /// One of the track's genres (cut at « ; »), without case.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub genre: String,
    /// The artist, the album's, or a guest after « feat. », without case nor
    /// accents.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub artist: String,
    /// Years, both included; a track of no known year meets neither.
    #[serde(skip_serializing_if = "is_zero")]
    pub year_from: u32,
    #[serde(skip_serializing_if = "is_zero")]
    pub year_to: u32,
    /// Durations, in whole seconds, both included.
    #[serde(skip_serializing_if = "is_zero")]
    pub min_seconds: u32,
    #[serde(skip_serializing_if = "is_zero")]
    pub max_seconds: u32,
    /// Its format among these (« FLAC », « MP3 »…).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub formats: Vec<String>,
    /// Kept without loss, or with: what the index read, else a guess from
    /// the format.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lossless: Option<bool>,
    /// In this library.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub library: Option<i64>,
    /// In one of these folders, or under it (KAN-129). Ongaku's backup, and
    /// the rules kept before, say a single one, by its text (`folder`).
    #[serde(
        alias = "folder",
        deserialize_with = "one_or_more",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub folders: Vec<RuleFolder>,
    /// Rated this many stars or more.
    #[serde(skip_serializing_if = "is_zero_u8")]
    pub min_rating: u8,
    /// Played this many times or more by the built-in player (KAN-48).
    #[serde(skip_serializing_if = "is_zero")]
    pub min_plays: u32,
    /// Played this many times or fewer: 0 for never.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_plays: Option<u32>,
    /// Added these last days.
    #[serde(skip_serializing_if = "is_zero")]
    pub added_days: u32,
    pub order: Order,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<Limit>,
    /// What the random order draws from: kept, the order stays the same
    /// until « Remélanger » gives another.
    #[serde(skip_serializing_if = "is_zero")]
    pub seed: u32,
}

/// A folder a rule follows, with all those under it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RuleFolder {
    /// The library it is in; any library's without it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub library: Option<i64>,
    /// Its names from its library's root, cut at « \ » or « / », without
    /// case. A text compared with the index's paths, never opened.
    pub folder: String,
}

/// The folders of a rule: a list, or the text of a single one.
fn one_or_more<'de, D: Deserializer<'de>>(said: D) -> Result<Vec<RuleFolder>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Said {
        One(String),
        More(Vec<RuleFolder>),
    }
    Ok(match Said::deserialize(said)? {
        Said::One(folder) if folder.trim().is_empty() => Vec::new(),
        Said::One(folder) => vec![RuleFolder {
            library: None,
            folder,
        }],
        Said::More(folders) => folders,
    })
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

fn is_zero_u8(n: &u8) -> bool {
    *n == 0
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Order {
    /// Ongaku's: by artist (the album's first), album, disc, track, title.
    #[default]
    Library,
    Random,
    /// The newest added first.
    Added,
    /// The best rated first, then the most played.
    Rating,
    /// As « Lire » of the folders' view plays them (KAN-129): folder after
    /// folder, in the rule's order; in each, its own files by name, then
    /// those of its folders.
    Folder,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limit {
    pub unit: LimitUnit,
    pub value: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LimitUnit {
    Tracks,
    Minutes,
    Megabytes,
}

/// Why a rule cannot be kept, for the interface to say.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RuleProblem {
    /// No condition and no limit: it would hold every track.
    Empty,
    /// A start after its end (years, durations, plays).
    Range,
    /// A limit of 0, or beyond `MAX_LIMIT`.
    Limit,
    /// More than 5 stars.
    Rating,
    /// A library that is not there.
    Library,
    /// More than `MAX_FOLDERS` folders.
    Folders,
}

impl Rule {
    /// The rule as it is kept: texts cleaned and cut, formats once each,
    /// every bound sound. The library is checked by the caller.
    pub fn checked(mut self) -> Result<Self, LibraryError> {
        let invalid = |problem| LibraryError::InvalidRule { problem };
        self.genre = clean_text(&self.genre, MAX_TEXT_CHARS);
        self.artist = clean_text(&self.artist, MAX_TEXT_CHARS);
        if self.folders.len() > MAX_FOLDERS {
            return Err(invalid(RuleProblem::Folders));
        }
        let mut folders: Vec<RuleFolder> = Vec::new();
        for RuleFolder { library, folder } in self.folders {
            // As typed, for the interface to show it; compared without case.
            let folder = folder_names(&clean_text(&folder, MAX_FOLDER_CHARS)).join("/");
            let again = folders
                .iter()
                .any(|f| f.library == library && folder_key(&f.folder) == folder_key(&folder));
            if !folder.is_empty() && !again {
                folders.push(RuleFolder { library, folder });
            }
        }
        self.folders = folders;
        let mut formats: Vec<String> = Vec::new();
        for format in self.formats.iter().map(|f| clean_text(f, MAX_TEXT_CHARS)) {
            if !format.is_empty() && !formats.iter().any(|f| f.eq_ignore_ascii_case(&format)) {
                formats.push(format);
            }
        }
        formats.truncate(MAX_FORMATS);
        self.formats = formats;
        let reversed = |from: u32, to: u32| from > 0 && to > 0 && from > to;
        if reversed(self.year_from, self.year_to)
            || reversed(self.min_seconds, self.max_seconds)
            || self.max_plays.is_some_and(|max| self.min_plays > max)
        {
            return Err(invalid(RuleProblem::Range));
        }
        if self.min_rating > 5 {
            return Err(invalid(RuleProblem::Rating));
        }
        if self
            .limit
            .is_some_and(|l| l.value == 0 || l.value > MAX_LIMIT)
        {
            return Err(invalid(RuleProblem::Limit));
        }
        if !self.has_condition() && self.limit.is_none() {
            return Err(invalid(RuleProblem::Empty));
        }
        Ok(self)
    }

    fn has_condition(&self) -> bool {
        !self.genre.is_empty()
            || !self.artist.is_empty()
            || self.year_from > 0
            || self.year_to > 0
            || self.min_seconds > 0
            || self.max_seconds > 0
            || !self.formats.is_empty()
            || self.lossless.is_some()
            || self.library.is_some()
            || !self.folders.is_empty()
            || self.min_rating > 0
            || self.min_plays > 0
            || self.max_plays.is_some()
            || self.added_days > 0
    }
}

/// A text of a rule: without control characters, trimmed, cut at `most`
/// characters.
fn clean_text(text: &str, most: usize) -> String {
    let kept: String = text
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(most)
        .collect();
    kept.trim_end().to_owned()
}

/// A folder's names, cut at « \ » or « / », the empty ones dropped (Ongaku
/// drops them too).
fn folder_names(folder: &str) -> Vec<&str> {
    folder
        .split(['\\', '/'])
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .collect()
}

/// A folder as rules compare them: its names, without case, between « \ ».
fn folder_key(folder: &str) -> String {
    folder_names(folder).join("\\").to_lowercase()
}

/// A text without case nor accents, to compare and to sort as the
/// interface's `searchable` does: « Beyoncé » and « BEYONCE » are the same.
pub fn fold(text: &str) -> String {
    let text = text.trim();
    if text.is_ascii() {
        return text.to_ascii_lowercase();
    }
    DecomposingNormalizerBorrowed::new_nfd()
        .normalize(text)
        .chars()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .flat_map(char::to_lowercase)
        .collect()
}

/// The main artist of a tag and the guest after « feat. », cut as Ongaku
/// cuts them (ONG-21) and as the interface does (`splitFeaturing`): only
/// « feat », « ft » and « featuring », with or without a dot or a bracket
/// before; never « & » nor a comma.
pub fn split_featuring(artist: &str) -> (&str, Option<&str>) {
    let whole = artist.trim();
    let Some((at, guest_at)) = featuring_at(artist) else {
        return (whole, None);
    };
    let main = artist[..at].trim();
    if main.is_empty() {
        return (whole, None);
    }
    let guest = artist[guest_at..].trim_end();
    let guest = guest.strip_suffix([')', ']']).unwrap_or(guest).trim();
    (main, (!guest.is_empty()).then_some(guest))
}

/// Where « feat. » starts in `artist` (the spaces before it), and where
/// the guest after it does.
fn featuring_at(artist: &str) -> Option<(usize, usize)> {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let mut before: Option<char> = None;
    for (at, c) in artist.char_indices() {
        let starts_spaces = c.is_whitespace() && !before.is_some_and(char::is_whitespace);
        before = Some(c);
        if !starts_spaces {
            continue;
        }
        let mut rest = artist[at..].trim_start();
        rest = rest.strip_prefix(['(', '[']).unwrap_or(rest);
        let lower = rest.get(..9).unwrap_or(rest).to_ascii_lowercase();
        let Some(len) = ["featuring", "feat", "ft"]
            .into_iter()
            .find(|w| lower.starts_with(w) && !rest[w.len()..].starts_with(word))
            .map(str::len)
        else {
            continue;
        };
        let mut after = &rest[len..];
        after = after.strip_prefix('.').unwrap_or(after);
        if !after.starts_with(char::is_whitespace) {
            continue;
        }
        let guest_at = artist.len() - after.trim_start().len();
        return Some((at, guest_at));
    }
    None
}

/// A track present in the index, as rules see it (`rule_tracks`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuleTrack {
    pub id: TrackId,
    pub library: i64,
    /// Its folder, relative to its library's root, as `folder_key` makes
    /// them; empty at the root.
    pub folder: String,
    /// Its file's name, without case.
    pub file: String,
    /// The title shown: the tag, else the file's name.
    pub title: String,
    /// Several artists, or genres, are joined by « ; » (names.rs).
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub disc: Option<u32>,
    pub number: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub format: String,
    pub duration_ms: Option<i64>,
    pub size: i64,
    pub added_ms: Option<i64>,
    pub favorite: bool,
    pub rating: u8,
    /// What the index read, else a guess from the format.
    pub lossless: Option<bool>,
    pub plays: u32,
    pub played_ms: Option<i64>,
}

/// Without loss, from the format, for a file the index has not read so
/// (`isLossless` and `isLossy` of the interface).
fn guessed_lossless(format: &str, bitrate_kbps: Option<u32>) -> Option<bool> {
    if format == "MP4" {
        Some(bitrate_kbps.unwrap_or(0) >= ALAC_FROM_KBPS)
    } else if LOSSLESS.contains(&format) {
        Some(true)
    } else if LOSSY.contains(&format) {
        Some(false)
    } else {
        None
    }
}

/// Every track a rule may hold: present (neither missing nor unreadable),
/// not excluded, under a library.
pub fn rule_tracks(conn: &Connection) -> rusqlite::Result<Vec<RuleTrack>> {
    let roots: Vec<(i64, String)> = conn
        .prepare("SELECT id, root FROM libraries")?
        .query_map([], |r| {
            let key = paths::compare_key(&r.get::<_, String>(1)?);
            let prefix = if key.ends_with('\\') { key } else { key + "\\" };
            Ok((r.get(0)?, prefix))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut stmt = conn.prepare(
        "SELECT id, path, title, artist, album_artist, album, disc_number, track_number, year, \
         genre, format, duration_ms, size, added_ms, favorite, rating, lossless, bitrate_kbps, \
         plays, played_ms FROM tracks WHERE status = 'present' AND excluded_ms IS NULL",
    )?;
    let none = MoreNames::default();
    let names = names::of_all(conn)?;
    let mut rows = stmt.query([])?;
    let mut tracks = Vec::new();
    while let Some(r) = rows.next()? {
        let id: i64 = r.get(0)?;
        let more = names.get(&id).unwrap_or(&none);
        let path: String = r.get(1)?;
        let key = paths::compare_key(&path);
        let Some((library, prefix)) = roots.iter().find(|(_, p)| key.starts_with(p.as_str()))
        else {
            continue;
        };
        let relative = &key[prefix.len()..];
        let (folder, file) = relative.rsplit_once('\\').unwrap_or(("", relative));
        let title = r.get::<_, Option<String>>(2)?.unwrap_or_else(|| {
            std::path::Path::new(&path)
                .file_stem()
                .map_or_else(String::new, |s| s.to_string_lossy().into_owned())
        });
        let format: String = r.get(10)?;
        let bitrate: Option<u32> = r.get(17)?;
        let lossless = r
            .get::<_, Option<bool>>(16)?
            .or_else(|| guessed_lossless(&format, bitrate));
        tracks.push(RuleTrack {
            id: TrackId(id),
            library: *library,
            folder: folder_key(folder),
            file: file.to_owned(),
            title,
            artist: more.joined(NameField::Artist, r.get(3)?),
            album_artist: more.joined(NameField::AlbumArtist, r.get(4)?),
            album: r.get(5)?,
            disc: r.get(6)?,
            number: r.get(7)?,
            year: r.get(8)?,
            genre: more.joined(NameField::Genre, r.get(9)?),
            format,
            duration_ms: r.get(11)?,
            size: r.get(12)?,
            added_ms: r.get(13)?,
            favorite: r.get(14)?,
            rating: r.get(15)?,
            lossless,
            plays: r.get(18)?,
            played_ms: r.get(19)?,
        });
    }
    Ok(tracks)
}

/// A rule made ready to test many tracks: its texts folded once.
struct Test<'a> {
    rule: &'a Rule,
    genre: String,
    artist: String,
    folders: Vec<(Option<i64>, String)>,
    added_since: Option<i64>,
}

impl<'a> Test<'a> {
    fn new(rule: &'a Rule, now_ms: i64) -> Self {
        Self {
            rule,
            genre: rule.genre.to_lowercase(),
            artist: fold(&rule.artist),
            folders: rule
                .folders
                .iter()
                .map(|f| (f.library, folder_key(&f.folder)))
                .collect(),
            added_since: (rule.added_days > 0)
                .then(|| now_ms - i64::from(rule.added_days) * DAY_MS),
        }
    }

    fn passes(&self, t: &RuleTrack) -> bool {
        let rule = self.rule;
        let within = |value: Option<u32>, from: u32, to: u32| {
            (from == 0 && to == 0)
                || value.is_some_and(|v| (from == 0 || v >= from) && (to == 0 || v <= to))
        };
        let seconds = t.duration_ms.and_then(|ms| u32::try_from(ms / 1000).ok());
        within(t.year.filter(|y| *y > 0), rule.year_from, rule.year_to)
            && within(seconds, rule.min_seconds, rule.max_seconds)
            && (self.genre.is_empty() || self.has_genre(t))
            && (self.artist.is_empty() || self.has_artist(t))
            && (rule.formats.is_empty()
                || rule
                    .formats
                    .iter()
                    .any(|f| f.eq_ignore_ascii_case(&t.format)))
            && rule.lossless.is_none_or(|want| t.lossless == Some(want))
            && rule.library.is_none_or(|id| t.library == id)
            && (self.folders.is_empty() || self.followed(t).is_some())
            && t.rating >= rule.min_rating
            && t.plays >= rule.min_plays
            && rule.max_plays.is_none_or(|max| t.plays <= max)
            && self
                .added_since
                .is_none_or(|since| t.added_ms.is_some_and(|added| added >= since))
    }

    /// Which of the rule's folders holds the track: the first that does.
    fn followed(&self, t: &RuleTrack) -> Option<usize> {
        self.folders.iter().position(|(library, folder)| {
            library.is_none_or(|id| t.library == id) && in_folder(&t.folder, folder)
        })
    }

    /// Ongaku's: one of the genres, whole, without case (accents count).
    fn has_genre(&self, t: &RuleTrack) -> bool {
        t.genre
            .as_deref()
            .is_some_and(|genres| names::cut(genres).any(|g| g.to_lowercase() == self.genre))
    }

    fn has_artist(&self, t: &RuleTrack) -> bool {
        [t.artist.as_deref(), t.album_artist.as_deref()]
            .into_iter()
            .flatten()
            .any(|artists| {
                // Each of them, with or without its guest, or the whole tag.
                fold(artists) == self.artist
                    || names::cut(artists).any(|artist| {
                        let (main, guest) = split_featuring(artist);
                        [Some(artist), Some(main), guest]
                            .into_iter()
                            .flatten()
                            .any(|name| fold(name) == self.artist)
                    })
            })
    }
}

/// `folder`, or a folder under it.
fn in_folder(track: &str, folder: &str) -> bool {
    track
        .strip_prefix(folder)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))
}

/// The tracks of a playlist by rule, in its order, up to its limit.
pub fn select(rule: &Rule, tracks: &[RuleTrack], now_ms: i64) -> Vec<TrackId> {
    let test = Test::new(rule, now_ms);
    let mut chosen: Vec<&RuleTrack> = tracks.iter().filter(|t| test.passes(t)).collect();
    match rule.order {
        Order::Library => chosen.sort_by_cached_key(|t| library_key(t)),
        Order::Random => chosen.sort_by_key(|t| (shuffled(rule.seed, t.id), t.id)),
        Order::Added => sort_then_title(&mut chosen, |t| Reverse(t.added_ms)),
        Order::Rating => sort_then_title(&mut chosen, |t| (Reverse(t.rating), Reverse(t.plays))),
        Order::Folder => {
            chosen.sort_by_cached_key(|t| (test.followed(t), t.library, path_key(t), t.id));
        }
    }
    limited(&chosen, rule.limit)
}

/// What a rule holds now, as its editor says it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RulePreview {
    pub tracks: usize,
    /// Their durations, those known.
    pub duration_ms: i64,
    /// Their sizes, in bytes.
    pub size: i64,
}

/// What `rule` holds of `tracks` at `now_ms`, in all.
pub fn preview(rule: &Rule, tracks: &[RuleTrack], now_ms: i64) -> RulePreview {
    let held: std::collections::HashSet<TrackId> =
        select(rule, tracks, now_ms).into_iter().collect();
    tracks
        .iter()
        .filter(|t| held.contains(&t.id))
        .fold(RulePreview::default(), |sum, t| RulePreview {
            tracks: sum.tracks + 1,
            duration_ms: sum.duration_ms + t.duration_ms.unwrap_or(0),
            size: sum.size + t.size,
        })
}

/// The library's order, Ongaku's: artist (the album's first), album, disc,
/// track, title; unknown numbers last.
fn library_key(t: &RuleTrack) -> (String, String, u32, u32, String, TrackId) {
    let artist = t.album_artist.as_deref().or(t.artist.as_deref());
    (
        fold(artist.unwrap_or("")),
        fold(t.album.as_deref().unwrap_or("")),
        t.disc.unwrap_or(u32::MAX),
        t.number.unwrap_or(u32::MAX),
        fold(&t.title),
        t.id,
    )
}

/// ASCII's symbols in the order of the interface's collator, all before the
/// digits, themselves before the letters.
const SYMBOLS: &str = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";

/// A name as the folders' view sorts it (`collator` of the interface:
/// without case nor accents, « Disque 2 » before « Disque 10 »), as a text
/// whose plain order is that one.
fn natural_key(name: &str) -> String {
    /// Below every letter, above the symbols' places (from 16).
    const OTHER_SYMBOL: char = '\u{3e}';
    const NUMBER: char = '\u{3f}';
    let folded = fold(name);
    let mut key = String::with_capacity(folded.len() + 4);
    let mut rest = folded.as_str();
    while let Some(c) = rest.chars().next() {
        if c.is_ascii_digit() {
            let end = rest
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(rest.len());
            let number = rest[..end].trim_start_matches('0');
            // A longer number is larger: its length goes first.
            let length = u32::try_from(number.len())
                .ok()
                .and_then(|n| char::from_u32(0x100 + n));
            key.push(NUMBER);
            key.push(length.unwrap_or(char::MAX));
            key.push_str(number);
            rest = &rest[end..];
            continue;
        }
        match c {
            'œ' => key.push_str("oe"),
            'æ' => key.push_str("ae"),
            'ß' => key.push_str("ss"),
            _ if c.is_alphanumeric() => key.push(c),
            _ => key.push(
                SYMBOLS
                    .bytes()
                    .zip(16_u8..)
                    .find(|(symbol, _)| char::from(*symbol) == c)
                    .map_or(OTHER_SYMBOL, |(_, place)| char::from(place)),
            ),
        }
        rest = &rest[c.len_utf8()..];
    }
    key
}

/// Where a track goes under its library's root: in a folder, its own files
/// by name, then its folders one after the other.
fn path_key(t: &RuleTrack) -> String {
    const FILE: char = '\u{1}';
    const FOLDER: char = '\u{2}';
    let mut key = String::new();
    let mut push = |kind: char, name: &str| {
        key.push(kind);
        key.push_str(&natural_key(name));
        key.push('\0');
        // « Été » and « Ete » sort alike: told apart, never mixed.
        key.push_str(name);
        key.push('\0');
    };
    for name in t.folder.split('\\').filter(|name| !name.is_empty()) {
        push(FOLDER, name);
    }
    push(FILE, &t.file);
    key
}

/// Sorts by `key`, then by title, without case nor accents.
fn sort_then_title<K: Ord>(tracks: &mut [&RuleTrack], key: impl Fn(&RuleTrack) -> K) {
    tracks.sort_by_cached_key(|t| (key(t), fold(&t.title), t.id));
}

/// Where a track goes in the random order drawn from `seed`: the same
/// every time, until the seed changes (SplitMix64).
fn shuffled(seed: u32, id: TrackId) -> u64 {
    #[expect(clippy::cast_sign_loss, reason = "bits mixed, not a value")]
    let mut z = ((u64::from(seed) << 32) ^ id.0 as u64).wrapping_add(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

/// The tracks, in order, up to the limit: a duration or a size stops at the
/// first track that would go beyond it.
fn limited(tracks: &[&RuleTrack], limit: Option<Limit>) -> Vec<TrackId> {
    let Some(limit) = limit else {
        return tracks.iter().map(|t| t.id).collect();
    };
    let value = i64::from(limit.value);
    let (most, weight): (i64, fn(&RuleTrack) -> i64) = match limit.unit {
        LimitUnit::Tracks => (value, |_| 1),
        LimitUnit::Minutes => (value * 60_000, |t| t.duration_ms.unwrap_or(0)),
        LimitUnit::Megabytes => (value * MEGABYTE, |t| t.size),
    };
    let mut total = 0_i64;
    tracks
        .iter()
        .take_while(|t| {
            total = total.saturating_add(weight(t));
            total <= most
        })
        .map(|t| t.id)
        .collect()
}

/// The automatic playlists, Ongaku's (ONG-32) and « Mieux notés ».
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AutoKind {
    /// « Ajouts récents »: the newest added first.
    Recent,
    /// « Top 50 »: the most played, then the last played first.
    Top,
    /// « Écoutés récemment »: the last played first.
    RecentlyPlayed,
    /// « Jamais écoutés »: the newest added first.
    NeverPlayed,
    /// « Les moins écoutés »: played, the least first, then the longest
    /// since.
    LeastPlayed,
    /// « Redécouvertes »: the favourites not played for 30 days, the most
    /// forgotten first (never played before them).
    Rediscover,
    /// « Mieux notés »: the best rated, then the most played.
    BestRated,
}

/// In the order the interface shows them, Ongaku's.
pub const AUTO_KINDS: [AutoKind; 7] = [
    AutoKind::Recent,
    AutoKind::Top,
    AutoKind::RecentlyPlayed,
    AutoKind::NeverPlayed,
    AutoKind::LeastPlayed,
    AutoKind::Rediscover,
    AutoKind::BestRated,
];

impl AutoKind {
    /// Its name, as Ongaku gives it; `size` names the top.
    pub fn name(self, size: u32) -> String {
        match self {
            Self::Recent => "Ajouts récents".to_owned(),
            Self::Top => format!("Top {size}"),
            Self::RecentlyPlayed => "Écoutés récemment".to_owned(),
            Self::NeverPlayed => "Jamais écoutés".to_owned(),
            Self::LeastPlayed => "Les moins écoutés".to_owned(),
            Self::Rediscover => "Redécouvertes".to_owned(),
            Self::BestRated => "Mieux notés".to_owned(),
        }
    }
}

/// An automatic playlist, worked out when read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AutoList {
    pub kind: AutoKind,
    pub name: String,
    pub tracks: Vec<TrackId>,
}

/// The `size` first tracks of the automatic playlist `kind`. Ties go by
/// title, without case nor accents, as in Ongaku.
pub fn automatic(kind: AutoKind, tracks: &[RuleTrack], size: usize, now_ms: i64) -> Vec<TrackId> {
    let all = tracks.iter();
    match kind {
        AutoKind::Recent => first(all.filter(|t| t.added_ms.is_some()), size, |t| {
            Reverse(t.added_ms)
        }),
        AutoKind::Top => first(all.filter(|t| t.plays > 0), size, |t| {
            (Reverse(t.plays), Reverse(t.played_ms))
        }),
        AutoKind::RecentlyPlayed => first(all.filter(|t| t.played_ms.is_some()), size, |t| {
            Reverse(t.played_ms)
        }),
        AutoKind::NeverPlayed => first(all.filter(|t| t.plays == 0), size, |t| Reverse(t.added_ms)),
        AutoKind::LeastPlayed => first(all.filter(|t| t.plays > 0), size, |t| {
            (t.plays, t.played_ms)
        }),
        AutoKind::Rediscover => first(
            all.filter(|t| {
                t.favorite
                    && t.played_ms
                        .is_none_or(|last| now_ms - last >= REDISCOVER_AFTER_MS)
            }),
            size,
            |t| t.played_ms.unwrap_or(0),
        ),
        AutoKind::BestRated => first(all.filter(|t| t.rating > 0), size, |t| {
            (Reverse(t.rating), Reverse(t.plays))
        }),
    }
}

/// The `size` first of `tracks` by `key`, then title: sorted by the key
/// alone first, the titles folded only for those that may be kept.
fn first<'a, K: Ord>(
    tracks: impl Iterator<Item = &'a RuleTrack>,
    size: usize,
    key: impl Fn(&RuleTrack) -> K,
) -> Vec<TrackId> {
    let mut tracks: Vec<&RuleTrack> = tracks.collect();
    tracks.sort_by_key(|t| key(t));
    if tracks.len() > size {
        // Those tied with the last one kept may still come before it.
        let end = size.checked_sub(1).map_or(0, |last| {
            let edge = key(tracks[last]);
            last + tracks[last..]
                .iter()
                .take_while(|t| key(t).cmp(&edge) == Ordering::Equal)
                .count()
        });
        tracks.truncate(end);
    }
    sort_then_title(&mut tracks, &key);
    tracks.truncate(size);
    tracks.into_iter().map(|t| t.id).collect()
}

#[cfg(test)]
mod tests;
