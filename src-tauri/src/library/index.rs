//! The tracks in the database (`kanade.db`, see store/), kept on this PC
//! only, never in a synced folder.
//!
//! Each track has an id that stays the same when its file is renamed or
//! moved: the screens and the commands name a track by its id, and the data
//! attached to it later (playlists, ratings, play counts) follows it. A track
//! whose file is gone or unreadable stays, marked, for a while (see scan.rs).

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params, params_from_iter};
use serde::{Deserialize, Serialize};

use crate::store::{self, StoreError};

use super::bin::SHOWN;
use super::paths;
use super::track::{FileStamp, READ_VERSION, ReadErrorKind, Track};
use super::unreadable::ReadCause;

/// The file's columns, in the order of `indexed_from_row` and `file_values`.
const FILE_COLUMNS: &str = "path, size, modified_ms, format, title, artist, album_artist, album, \
     track_number, disc_number, year, genre, duration_ms, bitrate_kbps, has_cover, composer, \
     sample_rate, bit_depth, codec, lossless, details, read_version";

/// How many `FILE_COLUMNS` there are.
const FILE_COLUMN_COUNT: usize = 22;

/// How many tracks `tracks_by_id` reads in one query.
const IDS_AT_ONCE: usize = 500;

/// A track's identity in the index: the same after its file is renamed or
/// moved, and never given to another track.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct TrackId(pub i64);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TrackStatus {
    Present,
    /// The file is there but could not be read: the last tags read are
    /// kept. `kind` says whether a scan tries again (locked, `Access`) or
    /// waits for the file to change (damaged, `Content` or `Panic`).
    Unreadable {
        since_ms: i64,
        /// What Windows or the reader said.
        reason: String,
        kind: ReadErrorKind,
        /// What the user is told (KAN-102). None for a track marked by an
        /// older Kanade: the next scan reads its file once more.
        cause: Option<ReadCause>,
    },
    /// The file is gone: the track is kept for a while, so a move done in
    /// two steps (cut, scan, paste) finds it again.
    Missing {
        since_ms: i64,
    },
}

/// A track as the index knows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexedTrack {
    pub id: TrackId,
    pub status: TrackStatus,
    pub track: Track,
}

/// What a scan needs to know about an indexed file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Known {
    pub id: TrackId,
    /// The path as stored, which may differ in case from the one walked.
    pub path: String,
    pub stamp: FileStamp,
    pub status: TrackStatus,
    /// Since when the track is left out by its library (KAN-43): hidden,
    /// and gone from the index after `KEEP_GONE_MS`.
    pub excluded_ms: Option<i64>,
    /// In a playlist (KAN-31): kept in the index however long its file is
    /// gone, so that the playlist shows it with its last tags, and finds it
    /// again when the file comes back.
    pub kept: bool,
    /// The `READ_VERSION` of its last reading (KAN-26): an older one is
    /// read again, its print kept.
    pub read_version: i64,
    /// A `.lrc` beside its file (KAN-37), as the last scan saw it.
    pub lrc: bool,
}

/// An indexed track with the same content as a file being scanned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub id: TrackId,
    pub path: String,
    pub status: TrackStatus,
}

/// What a scan writes, in one transaction.
#[derive(Debug, Default)]
pub struct Changes {
    /// New tracks.
    pub insert: Vec<Track>,
    /// New files that could not be read: indexed with their status, so the
    /// next scans know them.
    pub insert_unreadable: Vec<(Track, TrackStatus)>,
    /// Files read again or moved: new path and tags for an existing track,
    /// present again.
    pub update: Vec<(TrackId, Track)>,
    /// Unchanged files read again for what a newer Kanade reads (KAN-26):
    /// the same sound, so their print stays.
    pub refresh: Vec<(TrackId, Track)>,
    /// Tracks that became unreadable or missing.
    pub mark: Vec<(TrackId, TrackStatus)>,
    /// New size and date of a damaged file, so it is not read again until
    /// it changes once more.
    pub restamp: Vec<(TrackId, FileStamp)>,
    pub remove: Vec<TrackId>,
    /// Tracks left out by their library, since when (KAN-43).
    pub exclude: Vec<(TrackId, i64)>,
    /// Tracks seen again in a folder no longer left out.
    pub include: Vec<TrackId>,
    /// Tracks whose `.lrc` came or went (KAN-37).
    pub lrc: Vec<(TrackId, bool)>,
    /// New files by their path, and whether a `.lrc` is beside them:
    /// written last, once they are in. A file that may be a track moved
    /// (KAN-21, KAN-41) is there either way, since its track had one or not.
    pub lrc_new: Vec<(String, bool)>,
    /// When the new tracks were found: their date added, which a move or
    /// a new reading of the file does not change.
    pub added_ms: i64,
}

impl Changes {
    pub fn len(&self) -> usize {
        self.insert.len()
            + self.insert_unreadable.len()
            + self.update.len()
            + self.refresh.len()
            + self.mark.len()
            + self.restamp.len()
            + self.remove.len()
            + self.exclude.len()
            + self.include.len()
            + self.lrc.len()
            + self.lrc_new.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn clear(&mut self) {
        self.insert.clear();
        self.insert_unreadable.clear();
        self.update.clear();
        self.refresh.clear();
        self.mark.clear();
        self.restamp.clear();
        self.remove.clear();
        self.exclude.clear();
        self.include.clear();
        self.lrc.clear();
        self.lrc_new.clear();
    }
}

pub struct Index {
    pub(super) conn: Connection,
}

impl Index {
    /// The tracks of a database already opened and migrated (store::open).
    pub fn from_connection(conn: Connection) -> Self {
        Self { conn }
    }

    /// An index that lives in memory only, for tests.
    pub fn open_in_memory() -> Result<Self, StoreError> {
        let mut conn = Connection::open_in_memory()?;
        store::configure(&conn)?;
        store::migrate(&mut conn)?;
        Ok(Self::from_connection(conn))
    }

    /// Every indexed file under `root`, as Windows sees it (case ignored,
    /// `C:\Music` does not contain `C:\Music2`), keyed by
    /// `paths::compare_key`. SQL keeps the likely rows, read through the
    /// index on `lower(path)` (KAN-85); `is_under` decides.
    pub fn known_under(&self, root: &Path) -> rusqlite::Result<HashMap<String, Known>> {
        let root = root.to_string_lossy();
        let mut stmt = self.conn.prepare(&format!(
            "SELECT id, path, size, modified_ms, excluded_ms, \
             EXISTS (SELECT 1 FROM playlist_tracks p WHERE p.track_id = tracks.id), \
             read_version, lrc, {STATUS_COLUMNS} \
             FROM tracks WHERE lower(path) >= ?1 AND lower(path) < ?2"
        ))?;
        let (from, to) = paths::lower_range_under(&root);
        let rows = stmt.query_map([from, to], |r| {
            Ok(Known {
                id: TrackId(r.get(0)?),
                path: r.get(1)?,
                stamp: FileStamp {
                    size: r.get::<_, i64>(2)?.try_into().unwrap_or(0),
                    modified_ms: r.get(3)?,
                },
                excluded_ms: r.get(4)?,
                kept: r.get(5)?,
                read_version: r.get(6)?,
                lrc: r.get(7)?,
                status: status_from_row(r, 8)?,
            })
        })?;
        let mut known = HashMap::new();
        for row in rows {
            let file = row?;
            if paths::is_under(&file.path, &root) {
                known.insert(paths::compare_key(&file.path), file);
            }
        }
        Ok(known)
    }

    /// Indexed tracks with the same size, format, duration and tags as
    /// `track`, wherever their file is: the candidates for a moved file.
    /// Whether a track has the same content as `track` (`same_content`),
    /// without reading them (KAN-85).
    pub fn has_same_content(&self, track: &Track) -> rusqlite::Result<bool> {
        self.conn
            .prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM tracks \
                 WHERE size = ?1 AND format = ?2 AND duration_ms IS ?3 AND title IS ?4 \
                 AND artist IS ?5 AND album_artist IS ?6 AND album IS ?7 \
                 AND track_number IS ?8 AND disc_number IS ?9)",
            )?
            .query_row(
                params![
                    size_column(track.stamp.size),
                    track.format,
                    track.duration_ms.map(size_column),
                    track.title,
                    track.artist,
                    track.album_artist,
                    track.album,
                    track.track_number,
                    track.disc_number,
                ],
                |r| r.get(0),
            )
    }

    pub fn same_content(&self, track: &Track) -> rusqlite::Result<Vec<Candidate>> {
        let mut stmt = self.conn.prepare_cached(&format!(
            "SELECT id, path, {STATUS_COLUMNS} FROM tracks \
             WHERE size = ?1 AND format = ?2 AND duration_ms IS ?3 AND title IS ?4 \
             AND artist IS ?5 AND album_artist IS ?6 AND album IS ?7 \
             AND track_number IS ?8 AND disc_number IS ?9"
        ))?;
        stmt.query_map(
            params![
                size_column(track.stamp.size),
                track.format,
                track.duration_ms.map(size_column),
                track.title,
                track.artist,
                track.album_artist,
                track.album,
                track.track_number,
                track.disc_number,
            ],
            |r| {
                Ok(Candidate {
                    id: TrackId(r.get(0)?),
                    path: r.get(1)?,
                    status: status_from_row(r, 2)?,
                })
            },
        )?
        .collect()
    }

    /// Writes `changes`, all or nothing.
    pub fn apply(&mut self, changes: &Changes) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        // Removals first: they free paths that the other changes may take.
        {
            let mut delete = tx.prepare("DELETE FROM tracks WHERE id = ?1")?;
            for id in &changes.remove {
                delete.execute([id.0])?;
            }
        }
        update_tracks(&tx, &changes.update, Print::Reset)?;
        update_tracks(&tx, &changes.refresh, Print::Keep)?;
        insert_tracks(&tx, &changes.insert, changes.added_ms)?;
        {
            // One missing already stays as it is: its file went to the bin
            // while this scan walked its folder (KAN-94).
            let mut mark = tx.prepare(
                "UPDATE tracks SET status = ?2, status_since_ms = ?3, status_reason = ?4, \
                 status_kind = ?5, status_cause = ?6 WHERE id = ?1 \
                 AND (status <> 'missing' OR ?2 <> 'missing')",
            )?;
            let mut mark_one = |id: i64, status: &TrackStatus| {
                let values = status_values(status);
                mark.execute(params_from_iter([id.into()].into_iter().chain(values)))
            };
            for (id, status) in &changes.mark {
                mark_one(id.0, status)?;
            }
            for (track, status) in &changes.insert_unreadable {
                insert_tracks(&tx, std::slice::from_ref(track), changes.added_ms)?;
                mark_one(tx.last_insert_rowid(), status)?;
            }
        }
        {
            let mut restamp =
                tx.prepare("UPDATE tracks SET size = ?2, modified_ms = ?3 WHERE id = ?1")?;
            for (id, stamp) in &changes.restamp {
                restamp.execute(params![id.0, size_column(stamp.size), stamp.modified_ms])?;
            }
        }
        {
            let mut excluded = tx.prepare("UPDATE tracks SET excluded_ms = ?2 WHERE id = ?1")?;
            for (id, since_ms) in &changes.exclude {
                excluded.execute(params![id.0, since_ms])?;
            }
            for id in &changes.include {
                excluded.execute(params![id.0, None::<i64>])?;
            }
        }
        {
            let mut lrc = tx.prepare("UPDATE tracks SET lrc = ?2 WHERE id = ?1")?;
            for (id, has) in &changes.lrc {
                lrc.execute(params![id.0, has])?;
            }
            // Last: a new or moved track has its path once written above.
            let mut lrc_new = tx.prepare("UPDATE tracks SET lrc = ?2 WHERE path = ?1")?;
            for (path, has) in &changes.lrc_new {
                lrc_new.execute(params![path, has])?;
            }
        }
        tx.commit()
    }

    pub fn track(&self, id: TrackId) -> rusqlite::Result<Option<IndexedTrack>> {
        self.one_track("id = ?1", id.0)
    }

    pub fn track_by_path(&self, path: &str) -> rusqlite::Result<Option<IndexedTrack>> {
        self.one_track("path = ?1", path)
    }

    fn one_track(
        &self,
        condition: &str,
        value: impl rusqlite::ToSql,
    ) -> rusqlite::Result<Option<IndexedTrack>> {
        // Prepared once per connection: the player reads a track at a time.
        self.conn
            .prepare_cached(&format!(
                "SELECT id, {STATUS_COLUMNS}, {FILE_COLUMNS} FROM tracks WHERE {condition}"
            ))?
            .query_row([value], indexed_from_row)
            .optional()
    }

    /// Every indexed track, by path.
    pub fn tracks(&self) -> rusqlite::Result<Vec<IndexedTrack>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT id, {STATUS_COLUMNS}, {FILE_COLUMNS} FROM tracks ORDER BY path"
        ))?;
        stmt.query_map([], indexed_from_row)?.collect()
    }

    /// The tracks `ids` the index has, in no given order, read
    /// `IDS_AT_ONCE` at a time: a sending reads its own, not the whole table
    /// (KAN-90).
    pub fn tracks_by_id(&self, ids: &[TrackId]) -> rusqlite::Result<Vec<IndexedTrack>> {
        let mut found = Vec::with_capacity(ids.len());
        for some in ids.chunks(IDS_AT_ONCE) {
            let mut stmt = self.conn.prepare_cached(&format!(
                "SELECT id, {STATUS_COLUMNS}, {FILE_COLUMNS} FROM tracks WHERE id IN ({})",
                vec!["?"; some.len()].join(",")
            ))?;
            let rows = stmt.query_map(
                rusqlite::params_from_iter(some.iter().map(|id| id.0)),
                indexed_from_row,
            )?;
            for row in rows {
                found.push(row?);
            }
        }
        Ok(found)
    }

    /// The tracks of a disc past the first: their albums have several
    /// discs, whose numbers say the disc (`2-03`).
    pub fn tracks_past_disc_one(&self) -> rusqlite::Result<Vec<IndexedTrack>> {
        let mut stmt = self.conn.prepare_cached(&format!(
            "SELECT id, {STATUS_COLUMNS}, {FILE_COLUMNS} FROM tracks WHERE disc_number > 1"
        ))?;
        stmt.query_map([], indexed_from_row)?.collect()
    }

    /// The tracks the index has at `at`, as Windows sees them, by their
    /// `paths::compare_key`: the names a tidying finds taken (KAN-104). Read
    /// through the index on `lower(path)` (KAN-85): a path all in ASCII as
    /// it is, `IDS_AT_ONCE` at a time; another by the range of its start
    /// (`paths::lower_start`). `compare_key` decides.
    pub fn tracks_at(&self, at: &[String]) -> rusqlite::Result<HashMap<String, TrackId>> {
        let wanted: HashSet<String> = at.iter().map(|p| paths::compare_key(p)).collect();
        let mut found = HashMap::new();
        let mut keep = |id: TrackId, path: &str| {
            let key = paths::compare_key(path);
            if wanted.contains(&key) {
                found.insert(key, id);
            }
        };
        let mut whole = Vec::new();
        let mut starts = Vec::new();
        for path in at {
            match paths::lower_start(path) {
                (lowered, true) => whole.push(lowered),
                (start, false) => starts.push(start),
            }
        }
        for some in whole.chunks(IDS_AT_ONCE) {
            let mut stmt = self.conn.prepare_cached(&format!(
                "SELECT id, path FROM tracks WHERE lower(path) IN ({})",
                vec!["?"; some.len()].join(",")
            ))?;
            let mut rows = stmt.query(params_from_iter(some))?;
            while let Some(row) = rows.next()? {
                keep(TrackId(row.get(0)?), &row.get::<_, String>(1)?);
            }
        }
        self.tracks_from(&starts, keep)?;
        Ok(found)
    }

    /// The tracks under each folder of `folders`, as Windows sees it, by
    /// the folder's `paths::compare_key`: whether all of an album's tracks
    /// move (KAN-104). Read through the index on `lower(path)`, by the
    /// range of each folder's start (`paths::lower_start`).
    pub fn tracks_under(
        &self,
        folders: &[String],
    ) -> rusqlite::Result<HashMap<String, Vec<TrackId>>> {
        let mut under: HashMap<String, Vec<TrackId>> = folders
            .iter()
            .map(|f| (paths::compare_key(f), Vec::new()))
            .collect();
        let starts: Vec<String> = folders
            .iter()
            .map(|f| match paths::lower_start(f) {
                (folder, true) => format!("{}\\", folder.trim_end_matches('\\')),
                (start, false) => start,
            })
            .collect();
        self.tracks_from(&starts, |id, path| {
            let key = paths::compare_key(path);
            for (at, _) in key.match_indices('\\') {
                // A drive's root keeps its `\`.
                let folder = if key[..at].ends_with(':') {
                    &key[..=at]
                } else {
                    &key[..at]
                };
                if let Some(ids) = under.get_mut(folder) {
                    ids.push(id);
                }
            }
        })?;
        Ok(under)
    }

    /// Each track whose `lower(path)` starts with one of `starts`, once,
    /// with its path: read through the index on `lower(path)`.
    fn tracks_from(
        &self,
        starts: &[String],
        mut each: impl FnMut(TrackId, &str),
    ) -> rusqlite::Result<()> {
        let mut starts: Vec<&str> = starts.iter().map(String::as_str).collect();
        starts.sort_unstable();
        let mut stmt = self.conn.prepare_cached(
            "SELECT id, path FROM tracks WHERE lower(path) >= ?1 AND lower(path) < ?2",
        )?;
        let mut read: Option<&str> = None;
        for start in starts {
            // In the range of a shorter one, read already: in their order,
            // the starts within a range follow it.
            if read.is_some_and(|r| start.starts_with(r)) {
                continue;
            }
            read = Some(start);
            let (from, to) = paths::lower_range_from(start);
            let mut rows = stmt.query([from, to])?;
            while let Some(row) = rows.next()? {
                each(TrackId(row.get(0)?), &row.get::<_, String>(1)?);
            }
        }
        Ok(())
    }

    /// How many tracks are under `root`, as `known_under` sees it, but
    /// the ones hidden: left out by their library (KAN-43), or in the bin.
    pub fn count_under(&self, root: &str) -> rusqlite::Result<usize> {
        let mut stmt = self.conn.prepare_cached(&format!(
            "SELECT path FROM tracks \
             WHERE lower(path) >= ?1 AND lower(path) < ?2 AND {SHOWN}"
        ))?;
        let (from, to) = paths::lower_range_under(root);
        let mut rows = stmt.query([from, to])?;
        let mut count = 0;
        while let Some(row) = rows.next()? {
            if paths::is_under(&row.get::<_, String>(0)?, root) {
                count += 1;
            }
        }
        Ok(count)
    }

    pub fn count(&self) -> rusqlite::Result<u64> {
        let n: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM tracks", [], |r| r.get(0))?;
        Ok(n.try_into().unwrap_or(0))
    }
}

pub(super) fn insert_tracks(
    tx: &Transaction<'_>,
    tracks: &[Track],
    added_ms: i64,
) -> rusqlite::Result<()> {
    let places: Vec<String> = (1..=FILE_COLUMN_COUNT + 2)
        .map(|n| format!("?{n}"))
        .collect();
    // A new track has the rating its file holds (KAN-49).
    let mut insert = tx.prepare(&format!(
        "INSERT INTO tracks ({FILE_COLUMNS}, added_ms, rating) VALUES ({})",
        places.join(", ")
    ))?;
    for t in tracks {
        let mut values = file_values(t);
        values.push(added_ms.into());
        values.push(file_rating(t).into());
        insert.execute(params_from_iter(values))?;
    }
    Ok(())
}

/// Whether a file read again keeps its print (KAN-41).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Print {
    /// The file changed: its sound may have.
    Reset,
    /// The same file, read again for its tags.
    Keep,
}

/// New path and tags for existing tracks, which become present again.
pub(super) fn update_tracks(
    tx: &Transaction<'_>,
    updates: &[(TrackId, Track)],
    print: Print,
) -> rusqlite::Result<()> {
    let set: Vec<String> = FILE_COLUMNS
        .split(',')
        .enumerate()
        .map(|(i, column)| format!("{} = ?{}", column.trim(), i + 1))
        .collect();
    let print = match print {
        Print::Reset => ", print = NULL",
        Print::Keep => "",
    };
    let rating = FILE_COLUMN_COUNT + 2;
    // A track without a rating takes its file's (KAN-49), unless the file
    // held that one already when last read: it was cleared in Kanade since.
    // SQLite reads `rating` and `details` as they were before this update.
    let mut update = tx.prepare(&format!(
        "UPDATE tracks SET {}, status = 'present', status_since_ms = NULL, \
         status_reason = NULL, status_kind = NULL, status_cause = NULL, \
         excluded_ms = NULL{print}, \
         rating = CASE WHEN rating = 0 AND ?{rating} > 0 \
         AND ?{rating} IS NOT json_extract(details, '$.rating') \
         THEN ?{rating} ELSE rating END WHERE id = ?{}",
        set.join(", "),
        FILE_COLUMN_COUNT + 1
    ))?;
    for (id, t) in updates {
        let mut values = file_values(t);
        values.push(id.0.into());
        values.push(file_rating(t).into());
        update.execute(params_from_iter(values))?;
    }
    Ok(())
}

/// The values of `FILE_COLUMNS`, in order.
fn file_values(t: &Track) -> Vec<Value> {
    vec![
        t.path.clone().into(),
        size_column(t.stamp.size).into(),
        t.stamp.modified_ms.into(),
        t.format.clone().into(),
        t.title.clone().into(),
        t.artist.clone().into(),
        t.album_artist.clone().into(),
        t.album.clone().into(),
        t.track_number.into(),
        t.disc_number.into(),
        t.year.into(),
        t.genre.clone().into(),
        t.duration_ms.map(size_column).into(),
        t.bitrate_kbps.into(),
        t.has_cover.into(),
        t.composer.clone().into(),
        t.sample_rate.into(),
        t.bit_depth.into(),
        t.codec.clone().into(),
        t.lossless.into(),
        serde_json::to_string(&t.details).unwrap_or_default().into(),
        READ_VERSION.into(),
    ]
}

/// The stars of the file's rating, 0 for none (as the `rating` column).
fn file_rating(t: &Track) -> u8 {
    t.details.rating.unwrap_or(0)
}

/// SQLite integers are signed: sizes and durations past `i64::MAX` (never
/// seen) are stored as `i64::MAX`.
fn size_column(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

/// The values of `STATUS_COLUMNS`, in order.
fn status_values(status: &TrackStatus) -> [Value; STATUS_COLUMN_COUNT] {
    let text = |text: &str| Value::from(text.to_owned());
    match status {
        TrackStatus::Present => {
            let none = || Value::Null;
            [text("present"), none(), none(), none(), none()]
        }
        TrackStatus::Unreadable {
            since_ms,
            reason,
            kind,
            cause,
        } => [
            text("unreadable"),
            (*since_ms).into(),
            text(reason),
            text(kind_name(*kind)),
            cause.map_or(Value::Null, |cause| text(cause.code())),
        ],
        TrackStatus::Missing { since_ms } => {
            let none = || Value::Null;
            [text("missing"), (*since_ms).into(), none(), none(), none()]
        }
    }
}

fn kind_name(kind: ReadErrorKind) -> &'static str {
    match kind {
        ReadErrorKind::Access => "access",
        ReadErrorKind::Content => "content",
        ReadErrorKind::Panic => "panic",
    }
}

/// The columns of a track's status, as `status_from_row` reads them.
pub(super) const STATUS_COLUMNS: &str =
    "status, status_since_ms, status_reason, status_kind, status_cause";
/// How many they are.
pub(super) const STATUS_COLUMN_COUNT: usize = 5;

/// The status stored in the `STATUS_COLUMNS`, from column `first`.
pub(super) fn status_from_row(r: &Row<'_>, first: usize) -> rusqlite::Result<TrackStatus> {
    let name: String = r.get(first)?;
    let since: Option<i64> = r.get(first + 1)?;
    Ok(match name.as_str() {
        "unreadable" => TrackStatus::Unreadable {
            since_ms: since.unwrap_or(0),
            reason: r.get::<_, Option<String>>(first + 2)?.unwrap_or_default(),
            kind: match r.get::<_, Option<String>>(first + 3)?.as_deref() {
                Some("content") => ReadErrorKind::Content,
                Some("panic") => ReadErrorKind::Panic,
                _ => ReadErrorKind::Access,
            },
            cause: r
                .get::<_, Option<String>>(first + 4)?
                .and_then(|code| ReadCause::from_code(&code)),
        },
        "missing" => TrackStatus::Missing {
            since_ms: since.unwrap_or(0),
        },
        _ => TrackStatus::Present,
    })
}

/// A row of `id, STATUS_COLUMNS, FILE_COLUMNS`.
fn indexed_from_row(r: &Row<'_>) -> rusqlite::Result<IndexedTrack> {
    const FILE: usize = 1 + STATUS_COLUMN_COUNT;
    Ok(IndexedTrack {
        id: TrackId(r.get(0)?),
        status: status_from_row(r, 1)?,
        track: Track {
            path: r.get(FILE)?,
            stamp: FileStamp {
                size: r.get::<_, i64>(FILE + 1)?.try_into().unwrap_or(0),
                modified_ms: r.get(FILE + 2)?,
            },
            format: r.get(FILE + 3)?,
            title: r.get(FILE + 4)?,
            artist: r.get(FILE + 5)?,
            album_artist: r.get(FILE + 6)?,
            album: r.get(FILE + 7)?,
            track_number: r.get(FILE + 8)?,
            disc_number: r.get(FILE + 9)?,
            year: r.get(FILE + 10)?,
            genre: r.get(FILE + 11)?,
            duration_ms: r
                .get::<_, Option<i64>>(FILE + 12)?
                .and_then(|d| u64::try_from(d).ok()),
            bitrate_kbps: r.get(FILE + 13)?,
            has_cover: r.get(FILE + 14)?,
            composer: r.get(FILE + 15)?,
            sample_rate: r.get(FILE + 16)?,
            bit_depth: r.get(FILE + 17)?,
            codec: r.get(FILE + 18)?,
            lossless: r.get(FILE + 19)?,
            // Not read yet (a row of an older Kanade): the details come
            // with the next reading of the file.
            details: r
                .get::<_, Option<String>>(FILE + 20)?
                .and_then(|json| serde_json::from_str(&json).ok())
                .unwrap_or_default(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(path: &str) -> Track {
        Track {
            path: path.to_owned(),
            stamp: FileStamp {
                size: 4_200_000,
                modified_ms: 1_700_000_000_000,
            },
            format: "FLAC".to_owned(),
            title: Some("Blue in Green".to_owned()),
            artist: Some("Miles Davis".to_owned()),
            album_artist: Some("Miles Davis".to_owned()),
            album: Some("Kind of Blue".to_owned()),
            track_number: Some(3),
            disc_number: Some(1),
            year: Some(1959),
            genre: Some("Jazz".to_owned()),
            duration_ms: Some(337_000),
            bitrate_kbps: Some(900),
            has_cover: true,
            composer: Some("Bill Evans".to_owned()),
            sample_rate: Some(96_000),
            bit_depth: Some(24),
            codec: None,
            lossless: Some(true),
            details: crate::library::track::TrackDetails {
                channels: Some(2),
                track_total: Some(5),
                original_date: Some("1959-08-17".to_owned()),
                tag_types: vec!["Vorbis".to_owned()],
                cover: Some(crate::library::track::CoverInfo {
                    width: Some(1200),
                    height: Some(1200),
                    bytes: 245_000,
                    hash: u64::MAX,
                }),
                ..Default::default()
            },
        }
    }

    fn insert(index: &mut Index, tracks: Vec<Track>) {
        index
            .apply(&Changes {
                insert: tracks,
                ..Changes::default()
            })
            .unwrap();
    }

    fn id_of(index: &Index, path: &str) -> TrackId {
        index.track_by_path(path).unwrap().unwrap().id
    }

    /// A tidying looks up the names it would take, and the tracks of the
    /// folders it leaves, through the index on `lower(path)`, case ignored
    /// as Windows ignores it, accents included (KAN-104).
    #[test]
    fn finds_the_tracks_at_paths_and_under_folders_whatever_their_case() {
        let mut index = Index::open_in_memory().unwrap();
        let stored = [
            r"D:\Musique\So What.flac",
            r"D:\Musique\ÉTÉ\Live.flac",
            r"D:\Musique\ÉTÉ\CD1\a.flac",
            r"D:\Musique2\b.flac",
            r"D:\c.flac",
            r"D:\Musique\Beyoncé\Halo.flac",
        ];
        insert(&mut index, stored.iter().map(|p| sample(p)).collect());
        let id = |path: &str| id_of(&index, path);
        let at: Vec<String> = [
            r"d:\musique\SO WHAT.flac",
            r"D:\Musique\été\live.flac",
            r"D:/Musique/BEYONCÉ/halo.flac",
            r"D:\Musique\none.flac",
            r"D:\Musique\Été\none.flac",
        ]
        .iter()
        .map(|p| (*p).to_owned())
        .collect();
        let found = index.tracks_at(&at).unwrap();
        assert_eq!(
            found,
            HashMap::from([
                (paths::compare_key(&at[0]), id(stored[0])),
                (paths::compare_key(&at[1]), id(stored[1])),
                (paths::compare_key(&at[2]), id(stored[5])),
            ])
        );
        assert!(index.tracks_at(&[]).unwrap().is_empty());

        let folders: Vec<String> = [r"D:\Musique\été", r"d:\musique", r"D:\", r"D:\None"]
            .iter()
            .map(|p| (*p).to_owned())
            .collect();
        let mut under = index.tracks_under(&folders).unwrap();
        for ids in under.values_mut() {
            ids.sort_unstable();
        }
        let ids = |of: &[usize]| {
            let mut ids: Vec<TrackId> = of.iter().map(|&i| id(stored[i])).collect();
            ids.sort_unstable();
            ids
        };
        assert_eq!(
            under,
            HashMap::from([
                (paths::compare_key(&folders[0]), ids(&[1, 2])),
                // Not `D:\Musique2`.
                (paths::compare_key(&folders[1]), ids(&[0, 1, 2, 5])),
                (paths::compare_key(&folders[2]), ids(&[0, 1, 2, 3, 4, 5])),
                (paths::compare_key(&folders[3]), Vec::new()),
            ])
        );
    }

    /// The lookups of a tidying read through the index on `lower(path)`,
    /// not the whole table (KAN-104).
    #[test]
    fn a_tidying_looks_paths_up_through_the_index() {
        let index = Index::open_in_memory().unwrap();
        for sql in [
            r"SELECT id, path FROM tracks WHERE lower(path) IN ('d:\a.flac', 'd:\b.flac')",
            r"SELECT id, path FROM tracks WHERE lower(path) >= 'd:\beyonc' AND lower(path) < 'd:\beyond'",
        ] {
            let plan: Vec<String> = index
                .conn
                .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
                .unwrap()
                .query_map([], |r| r.get(3))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            assert!(
                plan.join(" ; ").contains("INDEX tracks_path_lower"),
                "{plan:?}"
            );
        }
    }

    #[test]
    fn stores_and_reads_back_a_track() {
        let mut index = Index::open_in_memory().unwrap();
        let track = sample(r"C:\Music\Kind of Blue\03.flac");
        insert(&mut index, vec![track.clone()]);
        let stored = index.track_by_path(&track.path).unwrap().unwrap();
        assert_eq!(stored.track, track);
        assert_eq!(stored.status, TrackStatus::Present);
        assert_eq!(index.track(stored.id).unwrap(), Some(stored.clone()));
        assert_eq!(index.tracks().unwrap(), vec![stored]);
        assert_eq!(index.count().unwrap(), 1);
    }

    #[test]
    fn keeps_missing_tags_missing() {
        let mut index = Index::open_in_memory().unwrap();
        let mut track = sample(r"C:\Music\unknown.mp3");
        track.title = None;
        track.year = None;
        track.duration_ms = None;
        track.has_cover = false;
        insert(&mut index, vec![track.clone()]);
        assert_eq!(
            index.track_by_path(&track.path).unwrap().unwrap().track,
            track
        );
    }

    #[test]
    fn an_update_keeps_the_id_even_with_a_new_path() {
        let mut index = Index::open_in_memory().unwrap();
        insert(&mut index, vec![sample(r"C:\Music\a.flac")]);
        let id = id_of(&index, r"C:\Music\a.flac");
        let mut moved = sample(r"D:\Sorted\Miles Davis\a.flac");
        moved.title = Some("Blue in Green (take 2)".to_owned());
        index
            .apply(&Changes {
                update: vec![(id, moved.clone())],
                ..Changes::default()
            })
            .unwrap();
        assert!(index.track_by_path(r"C:\Music\a.flac").unwrap().is_none());
        assert_eq!(index.track(id).unwrap().unwrap().track, moved);
        assert_eq!(index.count().unwrap(), 1);
    }

    #[test]
    fn marks_tracks_and_brings_them_back() {
        let mut index = Index::open_in_memory().unwrap();
        insert(
            &mut index,
            vec![sample(r"C:\Music\a.flac"), sample(r"C:\Music\b.flac")],
        );
        let a = id_of(&index, r"C:\Music\a.flac");
        let b = id_of(&index, r"C:\Music\b.flac");
        let locked = TrackStatus::Unreadable {
            since_ms: 1_800_000_000_000,
            reason: "used by another process".to_owned(),
            kind: ReadErrorKind::Access,
            cause: Some(ReadCause::Locked),
        };
        let gone = TrackStatus::Missing {
            since_ms: 1_800_000_000_000,
        };
        index
            .apply(&Changes {
                mark: vec![(a, locked.clone()), (b, gone.clone())],
                ..Changes::default()
            })
            .unwrap();
        assert_eq!(index.track(a).unwrap().unwrap().status, locked);
        assert_eq!(index.track(b).unwrap().unwrap().status, gone);

        // Read again: present, with no trace of the old status.
        index
            .apply(&Changes {
                update: vec![(a, sample(r"C:\Music\a.flac"))],
                ..Changes::default()
            })
            .unwrap();
        assert_eq!(
            index.track(a).unwrap().unwrap().status,
            TrackStatus::Present
        );
    }

    #[test]
    fn a_new_damaged_file_is_indexed_with_its_status_and_restamped() {
        let mut index = Index::open_in_memory().unwrap();
        let damaged = TrackStatus::Unreadable {
            since_ms: 1_800_000_000_000,
            reason: "failed to parse Mpeg file".to_owned(),
            kind: ReadErrorKind::Content,
            cause: Some(ReadCause::WebPage),
        };
        let bare = Track::bare(r"C:\Music\broken.mp3".to_owned(), sample("x").stamp);
        index
            .apply(&Changes {
                insert_unreadable: vec![(bare.clone(), damaged.clone())],
                ..Changes::default()
            })
            .unwrap();
        let stored = index.track_by_path(&bare.path).unwrap().unwrap();
        assert_eq!(stored.status, damaged);
        assert_eq!(stored.track.format, "MP3");
        assert_eq!(stored.track.title, None);

        let changed = FileStamp {
            size: 99,
            modified_ms: 1_900_000_000_000,
        };
        index
            .apply(&Changes {
                restamp: vec![(stored.id, changed)],
                ..Changes::default()
            })
            .unwrap();
        let stored = index.track(stored.id).unwrap().unwrap();
        assert_eq!(stored.track.stamp, changed);
        assert_eq!(stored.status, damaged, "the status stays");
        assert!(Changes::default().is_empty());
    }

    #[test]
    fn an_id_is_never_given_again() {
        let mut index = Index::open_in_memory().unwrap();
        insert(
            &mut index,
            vec![sample(r"C:\Music\a.flac"), sample(r"C:\Music\b.flac")],
        );
        let b = id_of(&index, r"C:\Music\b.flac");
        index
            .apply(&Changes {
                remove: vec![b],
                ..Changes::default()
            })
            .unwrap();
        insert(&mut index, vec![sample(r"C:\Music\c.flac")]);
        assert!(id_of(&index, r"C:\Music\c.flac") > b);
    }

    #[test]
    fn finds_tracks_with_the_same_content() {
        let mut index = Index::open_in_memory().unwrap();
        let mut retagged = sample(r"C:\Music\retagged.flac");
        retagged.title = Some("Another title".to_owned());
        let mut bigger = sample(r"C:\Music\bigger.flac");
        bigger.stamp.size += 1;
        let mut untagged = sample(r"C:\Music\untagged.flac");
        untagged.title = None;
        insert(
            &mut index,
            vec![
                sample(r"C:\Music\twin.flac"),
                retagged,
                bigger,
                untagged.clone(),
            ],
        );

        let found = index.same_content(&sample(r"E:\New\twin.flac")).unwrap();
        let paths: Vec<&str> = found.iter().map(|c| c.path.as_str()).collect();
        assert_eq!(paths, [r"C:\Music\twin.flac"]);
        // A missing tag only matches a missing tag.
        let found = index.same_content(&untagged).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, r"C:\Music\untagged.flac");
    }

    #[test]
    fn known_files_under_a_root_ignore_its_neighbours() {
        let mut index = Index::open_in_memory().unwrap();
        insert(
            &mut index,
            vec![
                sample(r"C:\Music\a.flac"),
                sample(r"C:\Music\Jazz\b.flac"),
                sample(r"C:\Music2\c.flac"),
                sample(r"C:\Music_old\d.flac"),
            ],
        );
        let mut paths: Vec<String> = index
            .known_under(Path::new(r"C:\Music"))
            .unwrap()
            .into_values()
            .map(|k| k.path)
            .collect();
        paths.sort();
        assert_eq!(paths, [r"C:\Music\Jazz\b.flac", r"C:\Music\a.flac"]);
    }

    /// Windows does not tell `D:\Musique` from `d:\musique`: a root written
    /// either way finds the same rows, keyed alike.
    #[cfg(windows)]
    #[test]
    fn known_files_ignore_the_case_of_the_root() {
        let mut index = Index::open_in_memory().unwrap();
        insert(
            &mut index,
            vec![
                sample(r"D:\Musique\Été\a.flac"),
                sample(r"D:\Musique\b.flac"),
            ],
        );
        for root in [r"D:\Musique", r"d:\MUSIQUE", "D:/Musique/"] {
            let known = index.known_under(Path::new(root)).unwrap();
            assert_eq!(known.len(), 2, "{root}");
            assert!(
                known.contains_key(&paths::compare_key(r"d:\musique\ÉTÉ\A.FLAC")),
                "{root}"
            );
        }
    }

    /// The cost of what reads the tracks of a folder, on a database on
    /// disk (KAN-85): a library read whole (a scan with nothing changed),
    /// the counts of the libraries' list, one folder, a burst of 300 folders
    /// (the watcher), and a library removed after a tidying of every track.
    /// 2,000 tracks in the tests, 50,000 to measure, in release:
    /// `$env:KANADE_INDEX_ROWS=50000; cargo test --release --lib index_cost -- --nocapture`.
    #[test]
    fn index_cost() {
        use crate::library::libraries::TooBroad;
        use std::time::Instant;
        let count: usize = std::env::var("KANADE_INDEX_ROWS").map_or(2_000, |n| n.parse().unwrap());
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        let talks = dir.path().join("Podcasts");
        std::fs::create_dir(&music).unwrap();
        std::fs::create_dir(&talks).unwrap();
        let mut index = crate::store::open(&dir.path().join("data"), 1)
            .unwrap()
            .index;
        let music = index.add_library(&music, &TooBroad::default(), 1).unwrap();
        let talks = index.add_library(&talks, &TooBroad::default(), 1).unwrap();
        let in_folder = |root: &str, i: usize| {
            sample(&format!(
                r"{root}\Artiste {}\Album {}\{:02} - Titre {i}.flac",
                i / 480,
                i / 12,
                i % 12 + 1
            ))
        };
        let changes = Changes {
            insert: (0..count)
                .map(|i| in_folder(&music.root, i))
                .chain((0..count / 10).map(|i| in_folder(&talks.root, i)))
                .collect(),
            ..Changes::default()
        };
        index.apply(&changes).unwrap();
        index
            .conn
            .execute_batch(
                "INSERT INTO tidy_changes (id, done_ms) VALUES (1, 1);
                 INSERT INTO tidy_moves (change_id, seq, track_id, from_path, to_path)
                 SELECT 1, id, id, path, path FROM tracks;",
            )
            .unwrap();

        let start = Instant::now();
        let whole = index.known_under(Path::new(&music.root)).unwrap();
        let read_whole = start.elapsed();
        assert_eq!(whole.len(), count);
        let start = Instant::now();
        let counts = (
            index.count_under(&music.root).unwrap(),
            index.count_under(&talks.root).unwrap(),
        );
        let counted = start.elapsed();
        assert_eq!(counts, (count, count / 10));
        let album = |n: usize| format!(r"{}\Artiste {}\Album {n}", music.root, n / 40);
        let start = Instant::now();
        let one = index.known_under(Path::new(&album(7))).unwrap();
        let read_one = start.elapsed();
        assert_eq!(one.len(), 12);
        let start = Instant::now();
        let mut burst = 0;
        for n in 0..300.min(count / 12) {
            burst += index.known_under(Path::new(&album(n))).unwrap().len();
        }
        let read_burst = start.elapsed();
        assert_eq!(burst, 12 * 300.min(count / 12));
        let start = Instant::now();
        assert_eq!(index.remove_library(talks.id).unwrap(), count / 10);
        let removed = start.elapsed();
        eprintln!(
            "INDEX {count} tracks: library read {read_whole:?}, counts {counted:?}, a folder {read_one:?}, 300 folders {read_burst:?}, {} tracks removed {removed:?}",
            count / 10
        );
    }
}
