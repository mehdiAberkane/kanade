//! Files sent to Windows' recycle bin, and put back: the duplicates let go
//! (KAN-9), the files that hold no music (KAN-102), and the tracks the user
//! picks in a list (KAN-94). One way for the three.
//!
//! The interface gives ids, never a path (KAN-23). A file goes only under a
//! library, and while it is still the one the index read. It goes to the
//! bin, never deleted. Its track is hidden at once, kept `KEEP_GONE_MS`
//! like any track whose file is gone, and leaves its playlists. The last
//! sending can be undone: the files come back, their tracks with them, and
//! into the playlists they left.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::file_job::Work;
use super::index::{Index, TrackId, TrackStatus};
use super::libraries::LibraryId;
use super::paths;
use super::playlists::PlaylistId;
use super::scan::LibraryError;
use super::service::LibraryService;
use super::track::FileStamp;
use crate::store;

/// The last sending to the recycle bin, in `settings`.
const JOURNAL: &str = "trash_journal";
/// How often the journal is written while files go to the bin: past a
/// crash, at most this much of the sending cannot be undone.
pub(super) const SAVE_EVERY: Duration = Duration::from_secs(2);

/// The tracks the lists show: not those their library leaves out (KAN-43),
/// nor those whose file Kanade sent to the bin (`mark_gone`).
pub(super) const SHOWN: &str = "excluded_ms IS NULL AND status_cause IS NOT 'binned'";

/// Windows' recycle bin; a folder in the tests, which never touch the
/// user's.
pub trait Bin {
    /// Sends the file at `path` to the bin.
    fn delete(&self, path: &Path) -> io::Result<()>;
    /// Puts back, at their place, the files of `paths` sent to the bin
    /// since `since_ms`; answers the ones put back.
    fn restore(&self, paths: &[PathBuf], since_ms: i64) -> io::Result<Vec<PathBuf>>;
}

/// Why a file was not sent to the bin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum TrashRefusal {
    /// The track is gone, or its file.
    Gone,
    /// The file changed since it was read: not what the user looked at.
    Changed,
    /// The file is not under a library (KAN-23): never touched.
    Outside,
    /// A folder or the name of the file ends with a dot or a space: the
    /// bin, which goes through Windows' shell, would reach another file
    /// (KAN-108).
    Trimmed,
    /// The file is on OneDrive only (KAN-94): deleted there, it would not
    /// go through this PC's bin, and the undo would not find it.
    OnlineOnly,
    /// The track kept is no longer there: nothing is let go for it.
    KeptGone,
    /// Windows refused.
    Failed { message: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Refused {
    pub id: TrackId,
    pub refusal: TrashRefusal,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct TrashReport {
    pub trashed: usize,
    /// Bytes freed on the disk.
    pub freed: u64,
    pub refused: Vec<Refused>,
}

/// The last sending to the bin, as the interface offers to undo it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashChange {
    pub done_ms: i64,
    pub files: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct RestoreReport {
    pub restored: usize,
    /// Files not found in the bin any more (emptied), or whose place is
    /// taken.
    pub missing: usize,
}

/// A place in a playlist that the track of a file sent has left.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Place {
    /// The file, by its rank in `paths`.
    file: usize,
    track: i64,
    playlist: i64,
    position: i64,
}

/// A sending to the bin, as the journal keeps it.
#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct Sending {
    done_ms: i64,
    paths: Vec<PathBuf>,
    /// The playlists left (KAN-94); none in a journal of before, nor for a
    /// duplicate, whose place goes to the track kept.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    places: Vec<Place>,
    /// The tracks whose files went since the journal was last written, by
    /// their rank in `paths`: still as they were in the index.
    #[serde(skip)]
    pending: Vec<(usize, TrackId)>,
}

impl Sending {
    pub(super) fn new(done_ms: i64) -> Self {
        Self {
            done_ms,
            ..Self::default()
        }
    }

    /// The file at `path` went; its track is another's to change.
    pub(super) fn sent(&mut self, path: PathBuf) {
        self.paths.push(path);
    }

    /// The file at `path` went; `track` leaves the lists with the journal.
    fn sent_track(&mut self, path: PathBuf, track: TrackId) {
        self.pending.push((self.paths.len(), track));
        self.paths.push(path);
    }
}

impl Index {
    fn load_sending(&self) -> rusqlite::Result<Option<Sending>> {
        let json: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                [JOURNAL],
                |r| r.get(0),
            )
            .optional()?;
        Ok(json.and_then(|json| serde_json::from_str(&json).ok()))
    }

    /// The tracks whose files just went leave the lists and the playlists,
    /// and the journal says what it takes to put them back: one
    /// transaction, so a playlist never loses a track the journal forgot.
    pub(super) fn keep_sending(&mut self, sending: &mut Sending) -> rusqlite::Result<()> {
        if sending.paths.is_empty() {
            return Ok(());
        }
        let tx = self.conn.transaction()?;
        {
            let mut places = tx
                .prepare("SELECT playlist_id, position FROM playlist_tracks WHERE track_id = ?1")?;
            let mut touch = tx.prepare(
                "UPDATE playlists SET changed_ms = ?2 WHERE id IN \
                 (SELECT playlist_id FROM playlist_tracks WHERE track_id = ?1)",
            )?;
            let mut leave = tx.prepare("DELETE FROM playlist_tracks WHERE track_id = ?1")?;
            for &(file, track) in &sending.pending {
                let rows = places.query_map([track.0], |r| {
                    Ok(Place {
                        file,
                        track: track.0,
                        playlist: r.get(0)?,
                        position: r.get(1)?,
                    })
                })?;
                for place in rows {
                    sending.places.push(place?);
                }
                touch.execute(params![track.0, sending.done_ms])?;
                leave.execute([track.0])?;
                mark_gone(&tx, track, sending.done_ms)?;
            }
        }
        let json = serde_json::to_string(&*sending)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        tx.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) \
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![JOURNAL, json],
        )?;
        tx.commit()?;
        sending.pending.clear();
        Ok(())
    }

    /// The sending is undone: the tracks of the files put back return to
    /// the playlists they left, at their place, and the journal goes. A
    /// playlist deleted since, or become one by rule, stays so.
    fn end_undo(
        &mut self,
        sending: &Sending,
        restored: &[PathBuf],
        now_ms: i64,
    ) -> rusqlite::Result<()> {
        let back: HashSet<&PathBuf> = restored.iter().collect();
        let tx = self.conn.transaction()?;
        {
            let mut join = tx.prepare(
                "INSERT OR IGNORE INTO playlist_tracks (playlist_id, position, track_id) \
                 SELECT p.id, ?2, t.id FROM playlists p, tracks t \
                 WHERE p.id = ?1 AND p.rule IS NULL AND t.id = ?3",
            )?;
            let mut joined = HashSet::new();
            for place in &sending.places {
                let came_back = sending
                    .paths
                    .get(place.file)
                    .is_some_and(|p| back.contains(p));
                if came_back
                    && join.execute(params![place.playlist, place.position, place.track])? > 0
                {
                    joined.insert(PlaylistId(place.playlist));
                }
            }
            // A track added since may hold the same position: numbered anew.
            let mut number = tx.prepare(
                "UPDATE playlist_tracks SET position = r.n FROM \
                 (SELECT track_id, ROW_NUMBER() OVER (ORDER BY position, track_id) - 1 AS n \
                 FROM playlist_tracks WHERE playlist_id = ?1) AS r \
                 WHERE playlist_id = ?1 AND playlist_tracks.track_id = r.track_id",
            )?;
            let mut touch = tx.prepare("UPDATE playlists SET changed_ms = ?2 WHERE id = ?1")?;
            for playlist in joined {
                number.execute([playlist.0])?;
                touch.execute(params![playlist.0, now_ms])?;
            }
        }
        tx.execute("DELETE FROM settings WHERE key = ?1", [JOURNAL])?;
        tx.commit()
    }
}

/// Track `id` is missing since `now_ms`, its file sent to the bin: the
/// lists do not show it (`SHOWN`), unlike a file that left on its own.
/// Found again, the file makes it present, and shown.
pub(super) fn mark_gone(conn: &Connection, id: TrackId, now_ms: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE tracks SET status = 'missing', status_since_ms = ?2, \
         status_reason = NULL, status_kind = NULL, status_cause = 'binned' WHERE id = ?1",
        params![id.0, now_ms],
    )?;
    Ok(())
}

impl LibraryService {
    /// Sends to the recycle bin the files of `ids`, the tracks the user
    /// picked in a list (KAN-94), unreadable ones too.
    pub fn trash_tracks(
        &self,
        ids: &[TrackId],
        bin: &impl Bin,
    ) -> Result<TrashReport, LibraryError> {
        self.trash_all(
            ids,
            |status| !matches!(status, TrackStatus::Missing { .. }),
            bin,
        )
    }

    /// The files of the tracks of `ids` that are as `wanted` to the bin,
    /// one by one, each once; their tracks leave the lists.
    pub(super) fn trash_all(
        &self,
        ids: &[TrackId],
        wanted: impl Fn(&TrackStatus) -> bool,
        bin: &impl Bin,
    ) -> Result<TrashReport, LibraryError> {
        let _running = self.files().start(Work::Trash)?;
        let roots = self.roots()?;
        let mut sending = Sending::new(store::now_ms());
        let mut report = TrashReport::default();
        let sent = self.trash_each(ids, wanted, &roots, bin, &mut report, &mut sending);
        // However it ended, the files sent can be put back (KAN-83).
        let kept = self.index().keep_sending(&mut sending);
        self.scanner().changed();
        sent?;
        kept?;
        Ok(report)
    }

    /// The journal written every `SAVE_EVERY` at most.
    fn trash_each(
        &self,
        ids: &[TrackId],
        wanted: impl Fn(&TrackStatus) -> bool,
        roots: &[String],
        bin: &impl Bin,
        report: &mut TrashReport,
        sending: &mut Sending,
    ) -> Result<(), LibraryError> {
        let mut saved = Instant::now();
        let mut seen = HashSet::new();
        for id in ids.iter().copied().filter(|id| seen.insert(*id)) {
            match self.send_to_bin(id, &wanted, roots, bin) {
                Ok((path, size)) => {
                    sending.sent_track(path, id);
                    report.trashed += 1;
                    report.freed += size;
                    if saved.elapsed() >= SAVE_EVERY {
                        self.index().keep_sending(sending)?;
                        saved = Instant::now();
                    }
                }
                Err(refusal) => report.refused.push(Refused { id, refusal }),
            }
        }
        Ok(())
    }

    /// The roots of the libraries: no file outside them goes to the bin.
    pub(super) fn roots(&self) -> Result<Vec<String>, LibraryError> {
        let libraries = self.index().libraries()?;
        Ok(libraries.into_iter().map(|l| l.root).collect())
    }

    /// The file of track `id` to the bin, when it is still the one read and
    /// its track is as `wanted`.
    pub(super) fn send_to_bin(
        &self,
        id: TrackId,
        wanted: impl Fn(&TrackStatus) -> bool,
        roots: &[String],
        bin: &impl Bin,
    ) -> Result<(PathBuf, u64), TrashRefusal> {
        let indexed = self
            .index()
            .track(id)
            .ok()
            .flatten()
            .filter(|t| wanted(&t.status))
            .ok_or(TrashRefusal::Gone)?;
        let path = PathBuf::from(&indexed.track.path);
        if !roots
            .iter()
            .any(|root| paths::is_under(&indexed.track.path, root))
        {
            return Err(TrashRefusal::Outside);
        }
        if paths::trimmed_by_windows(&path) {
            return Err(TrashRefusal::Trimmed);
        }
        let metadata =
            fs::symlink_metadata(paths::for_io(&path)).map_err(|_| TrashRefusal::Gone)?;
        if !metadata.is_file() || FileStamp::of(&metadata) != indexed.track.stamp {
            return Err(TrashRefusal::Changed);
        }
        if paths::is_online_only(&metadata) {
            return Err(TrashRefusal::OnlineOnly);
        }
        bin.delete(&path).map_err(|e| TrashRefusal::Failed {
            message: e.to_string(),
        })?;
        Ok((path, indexed.track.stamp.size))
    }

    /// The last sending to the bin, if it is not undone yet.
    pub fn last_trash(&self) -> Result<Option<TrashChange>, LibraryError> {
        Ok(self.index().load_sending()?.map(|s| TrashChange {
            done_ms: s.done_ms,
            files: s.paths.len(),
        }))
    }

    /// Puts back the files of the last sending to the bin; their folders
    /// are read again, and their tracks are present again, same ids, in
    /// the playlists they left.
    pub fn undo_trash(&self, bin: &impl Bin) -> Result<RestoreReport, LibraryError> {
        let _running = self.files().start(Work::Trash)?;
        let sending = self
            .index()
            .load_sending()?
            .ok_or(LibraryError::NoTrashChange)?;
        // The bin keeps the date to the second.
        let restored = bin
            .restore(&sending.paths, sending.done_ms - 1000)
            .map_err(|e| LibraryError::Io {
                message: e.to_string(),
            })?;
        let libraries = self.index().libraries()?;
        let mut folders: HashMap<LibraryId, Vec<PathBuf>> = HashMap::new();
        for path in &restored {
            let library = libraries
                .iter()
                .find(|l| paths::is_under(&path.to_string_lossy(), &l.root));
            if let (Some(library), Some(folder)) = (library, path.parent()) {
                folders
                    .entry(library.id)
                    .or_default()
                    .push(folder.to_path_buf());
            }
        }
        for (library, folders) in folders {
            self.scanner().enqueue_folders(library, folders);
        }
        self.index()
            .end_undo(&sending, &restored, store::now_ms())?;
        self.scanner().changed();
        Ok(RestoreReport {
            restored: restored.len(),
            missing: sending.paths.len() - restored.len(),
        })
    }
}

#[cfg(test)]
pub(crate) mod tests;
