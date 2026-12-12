//! Duplicates (KAN-9). Found here: the same file twice (its bytes), and
//! the same sound in files tagged apart (its print, KAN-41). The same song
//! in another encoding is found by the interface from the tags
//! (src/lib/duplicates.ts, docs/sante.md).
//!
//! The hash of each whole file is kept with the size and date of the file
//! hashed (KAN-105): a search reads again only the files changed since,
//! and gives way to a newer one.
//!
//! The user picks which to keep. A file let go goes to Windows' recycle
//! bin, never deleted, once it is still the file analysed; its favourite,
//! rating and playlists go to the track kept. The last sending to the bin
//! can be undone: the files come back, and their tracks with them.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::file_job::Work;
use super::fingerprint;
use super::index::{Index, TrackId, TrackStatus};
use super::libraries::LibraryId;
use super::paths;
use super::scan::LibraryError;
use super::service::LibraryService;
use super::track::FileStamp;
use crate::store;

/// The last sending to the recycle bin, in `settings`.
const JOURNAL: &str = "trash_journal";
/// How often the journal is written while files go to the bin: past a
/// crash, at most this much of the sending cannot be undone.
pub(super) const SAVE_EVERY: Duration = Duration::from_secs(2);

/// Windows' recycle bin; a folder in the tests, which never touch the
/// user's.
pub trait Bin {
    /// Sends the file at `path` to the bin.
    fn delete(&self, path: &Path) -> io::Result<()>;
    /// Puts back, at their place, the files of `paths` sent to the bin
    /// since `since_ms`; answers the ones put back.
    fn restore(&self, paths: &[PathBuf], since_ms: i64) -> io::Result<Vec<PathBuf>>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DuplicateKind {
    /// The same bytes: one file copied.
    Identical,
    /// The same sound, tags or covers apart.
    Sound,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DuplicateGroup {
    pub kind: DuplicateKind,
    /// In the order of the index.
    pub ids: Vec<TrackId>,
}

/// What the index knows to be twice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Duplicates {
    pub groups: Vec<DuplicateGroup>,
    /// Tracks whose sound is not printed yet (the scan thread does it in
    /// the background): more groups may come.
    pub unprinted: usize,
}

/// One track to keep, and the ones to let go.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct LetGo {
    pub keep: TrackId,
    pub trash: Vec<TrackId>,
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Journal {
    done_ms: i64,
    paths: Vec<PathBuf>,
}

/// The journal as it is written: the files sent so far.
#[derive(Serialize)]
struct Sent<'a> {
    done_ms: i64,
    paths: &'a [PathBuf],
}

/// An indexed file that may have a twin.
struct Candidate {
    id: TrackId,
    path: String,
    size: u64,
    format: String,
    /// None: not printed yet; 0: no print (Opus, APE…).
    print: Option<i64>,
    /// The hash of the whole file, and the file it was made from.
    whole: Option<(u64, FileStamp)>,
}

impl Index {
    fn duplicate_candidates(&self) -> rusqlite::Result<Vec<Candidate>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, path, size, format, print, whole_hash, whole_size, whole_ms \
             FROM tracks WHERE status = 'present' AND excluded_ms IS NULL ORDER BY id",
        )?;
        stmt.query_map([], |r| {
            let whole: (Option<i64>, Option<i64>, Option<i64>) = (r.get(5)?, r.get(6)?, r.get(7)?);
            Ok(Candidate {
                id: TrackId(r.get(0)?),
                path: r.get(1)?,
                size: r.get::<_, i64>(2)?.try_into().unwrap_or(0),
                format: r.get(3)?,
                print: r.get(4)?,
                whole: match whole {
                    (Some(hash), Some(size), Some(modified_ms)) => Some((
                        u64::from_ne_bytes(hash.to_ne_bytes()),
                        FileStamp {
                            size: size.try_into().unwrap_or(0),
                            modified_ms,
                        },
                    )),
                    _ => None,
                },
            })
        })?
        .collect()
    }

    /// Keeps the hashes of whole files a search made, with their file's
    /// size and date (KAN-105). On the scan thread's connection.
    pub(super) fn keep_hashes(
        &mut self,
        hashes: &[(TrackId, u64, FileStamp)],
    ) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        {
            let mut keep = tx.prepare(
                "UPDATE tracks SET whole_hash = ?2, whole_size = ?3, whole_ms = ?4 WHERE id = ?1",
            )?;
            for (id, hash, stamp) in hashes {
                keep.execute(params![
                    id.0,
                    i64::from_ne_bytes(hash.to_ne_bytes()),
                    i64::try_from(stamp.size).unwrap_or(i64::MAX),
                    stamp.modified_ms
                ])?;
            }
        }
        tx.commit()
    }

    fn load_journal(&self) -> rusqlite::Result<Option<Journal>> {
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

    fn clear_journal(&self) -> rusqlite::Result<()> {
        self.conn
            .execute("DELETE FROM settings WHERE key = ?1", [JOURNAL])?;
        Ok(())
    }

    /// The marks, the playlists and the listens of the tracks of `gone` go
    /// to `keep` (KAN-32, KAN-31, KAN-48), and they are marked missing:
    /// their files are in the bin. One transaction.
    fn let_go(&mut self, keep: TrackId, gone: &[TrackId], now_ms: i64) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        for id in gone {
            tx.execute(
                "UPDATE tracks SET favorite = MAX(favorite, \
                 (SELECT favorite FROM tracks WHERE id = ?2)) WHERE id = ?1",
                params![keep.0, id.0],
            )?;
            tx.execute(
                "UPDATE tracks SET rating = (SELECT rating FROM tracks WHERE id = ?2) \
                 WHERE id = ?1 AND rating = 0",
                params![keep.0, id.0],
            )?;
            // Its listens (KAN-48) are moved, not copied: an undo does not
            // count them twice.
            tx.execute(
                "UPDATE tracks SET \
                 plays = plays + (SELECT plays FROM tracks WHERE id = ?2), \
                 skips = skips + (SELECT skips FROM tracks WHERE id = ?2), \
                 played_ms = CASE WHEN (SELECT played_ms FROM tracks WHERE id = ?2) \
                 > coalesce(played_ms, 0) THEN (SELECT played_ms FROM tracks WHERE id = ?2) \
                 ELSE played_ms END WHERE id = ?1",
                params![keep.0, id.0],
            )?;
            tx.execute(
                "UPDATE tracks SET plays = 0, skips = 0, played_ms = NULL WHERE id = ?1",
                [id.0],
            )?;
            tx.execute(
                "UPDATE listens SET track_id = ?1 WHERE track_id = ?2",
                params![keep.0, id.0],
            )?;
            tx.execute(
                "UPDATE playlists SET changed_ms = ?2 WHERE id IN \
                 (SELECT playlist_id FROM playlist_tracks WHERE track_id = ?1)",
                params![id.0, now_ms],
            )?;
            // Where the track kept is already, the one let go leaves;
            // elsewhere the track kept takes its place.
            tx.execute(
                "DELETE FROM playlist_tracks WHERE track_id = ?2 AND playlist_id IN \
                 (SELECT playlist_id FROM playlist_tracks WHERE track_id = ?1)",
                params![keep.0, id.0],
            )?;
            tx.execute(
                "UPDATE playlist_tracks SET track_id = ?1 WHERE track_id = ?2",
                params![keep.0, id.0],
            )?;
            mark_gone(&tx, *id, now_ms)?;
        }
        tx.commit()
    }
}

/// Track `id` is missing since `now_ms`: its file went to the bin.
pub(super) fn mark_gone(conn: &Connection, id: TrackId, now_ms: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE tracks SET status = 'missing', status_since_ms = ?2, \
         status_reason = NULL, status_kind = NULL, status_cause = NULL WHERE id = ?1",
        params![id.0, now_ms],
    )?;
    Ok(())
}

/// The hashes of whole files a search uses (KAN-105): the one kept when
/// the file is still the one hashed, else read again. `still` says whether
/// the search is still the latest: once not, it reads nothing more.
struct Hashes<'a> {
    still: &'a dyn Fn() -> bool,
    /// The hashes made, to keep.
    made: Vec<(TrackId, u64, FileStamp)>,
    /// A newer search started: this one stopped reading.
    outdated: bool,
}

impl<'a> Hashes<'a> {
    fn new(still: &'a dyn Fn() -> bool) -> Self {
        Self {
            still,
            made: Vec::new(),
            outdated: false,
        }
    }

    /// FNV-1a of the whole file of `c`; None when it does not read, or
    /// lives online only (reading would download it).
    fn of(&mut self, c: &Candidate) -> Option<u64> {
        let io_path = paths::for_io(Path::new(&c.path));
        let metadata = fs::metadata(&io_path).ok()?;
        if paths::is_online_only(&metadata) {
            return None;
        }
        let stamp = FileStamp::of(&metadata);
        if let Some((hash, hashed)) = c.whole
            && hashed == stamp
        {
            return Some(hash);
        }
        if self.outdated || !(self.still)() {
            self.outdated = true;
            return None;
        }
        #[cfg(test)]
        BEFORE_READ.with_borrow(|hook| {
            if let Some(hook) = hook {
                hook();
            }
        });
        let hash = fingerprint::fnv1a_of(fs::File::open(io_path).ok()?).ok()?;
        self.made.push((c.id, hash, stamp));
        Some(hash)
    }
}

#[cfg(test)]
thread_local! {
    /// Called before each file a search reads: the tests count them.
    static BEFORE_READ: std::cell::RefCell<Option<Box<dyn Fn()>>> =
        const { std::cell::RefCell::new(None) };
}

/// The files of `group` by their hash, two or more alike.
fn identical(group: &[&Candidate], hashes: &mut Hashes<'_>) -> Vec<Vec<TrackId>> {
    let mut by_hash: HashMap<u64, Vec<TrackId>> = HashMap::new();
    for c in group {
        if let Some(hash) = hashes.of(c) {
            by_hash.entry(hash).or_default().push(c.id);
        }
    }
    let mut alike: Vec<Vec<TrackId>> = by_hash.into_values().filter(|ids| ids.len() > 1).collect();
    alike.sort();
    alike
}

/// The groups of `candidates`: the same print, or for the files without
/// one, the same size, format and bytes. A group of the same print whose
/// files are all the same bytes is said identical.
fn groups_of(candidates: &[Candidate], hashes: &mut Hashes<'_>) -> Vec<DuplicateGroup> {
    let mut by_print: HashMap<i64, Vec<&Candidate>> = HashMap::new();
    let mut by_size: HashMap<(u64, &str), Vec<&Candidate>> = HashMap::new();
    for c in candidates {
        match c.print {
            Some(print) if print != 0 => by_print.entry(print).or_default().push(c),
            _ => by_size
                .entry((c.size, c.format.as_str()))
                .or_default()
                .push(c),
        }
    }
    let mut groups = Vec::new();
    for same in by_print.into_values().filter(|g| g.len() > 1) {
        let ids: Vec<TrackId> = same.iter().map(|c| c.id).collect();
        let one_size = same.iter().all(|c| c.size == same[0].size);
        let kind = if one_size && identical(&same, hashes).first().map(Vec::len) == Some(same.len())
        {
            DuplicateKind::Identical
        } else {
            DuplicateKind::Sound
        };
        groups.push(DuplicateGroup { kind, ids });
    }
    for same in by_size.into_values().filter(|g| g.len() > 1) {
        groups.extend(
            identical(&same, hashes)
                .into_iter()
                .map(|ids| DuplicateGroup {
                    kind: DuplicateKind::Identical,
                    ids,
                }),
        );
    }
    groups.sort_by_key(|g| (g.kind == DuplicateKind::Sound, g.ids[0]));
    groups
}

impl LibraryService {
    /// The duplicates the index knows (KAN-9), read on the long reads'
    /// connection (KAN-103). The files are read off the database's lock,
    /// those changed since their hash only (KAN-105). What it hashed is
    /// kept by the scan thread, even once outrun: a newer search started
    /// meanwhile stops this one, `DuplicatesOutdated`.
    pub fn find_duplicates(&self) -> Result<Duplicates, LibraryError> {
        let turn = self.duplicate_searches.fetch_add(1, Ordering::SeqCst) + 1;
        let candidates = self.reads().duplicate_candidates()?;
        let unprinted = candidates.iter().filter(|c| c.print.is_none()).count();
        let still = || self.duplicate_searches.load(Ordering::SeqCst) == turn;
        let mut hashes = Hashes::new(&still);
        let groups = groups_of(&candidates, &mut hashes);
        let outdated = hashes.outdated;
        self.scanner().keep_hashes(hashes.made);
        if outdated {
            return Err(LibraryError::DuplicatesOutdated);
        }
        Ok(Duplicates { groups, unprinted })
    }

    /// Sends the files of each `trash` to the recycle bin, once each is
    /// the file the index read, under a library; then their marks and
    /// playlists go to its `keep`. Never deletes a file.
    pub fn trash_duplicates(
        &self,
        groups: &[LetGo],
        bin: &impl Bin,
    ) -> Result<TrashReport, LibraryError> {
        let _running = self.files().start(Work::Trash)?;
        let now_ms = store::now_ms();
        let roots = self.roots()?;
        let mut report = TrashReport::default();
        let mut sent = Vec::new();
        let trashed = self.trash_groups(groups, &roots, bin, now_ms, &mut report, &mut sent);
        // However it ended, the files sent to the bin can be put back
        // (KAN-83).
        let kept = self.keep_trash(now_ms, &sent);
        trashed?;
        kept?;
        Ok(report)
    }

    /// The roots of the libraries: no file outside them goes to the bin.
    pub(super) fn roots(&self) -> Result<Vec<String>, LibraryError> {
        let libraries = self.index().libraries()?;
        Ok(libraries.into_iter().map(|l| l.root).collect())
    }

    /// The groups' files to the bin, the journal written after each group
    /// that sent some, every `SAVE_EVERY` at most.
    fn trash_groups(
        &self,
        groups: &[LetGo],
        roots: &[String],
        bin: &impl Bin,
        now_ms: i64,
        report: &mut TrashReport,
        sent: &mut Vec<PathBuf>,
    ) -> Result<(), LibraryError> {
        let mut saved = Instant::now();
        for group in groups {
            let mut seen = HashSet::from([group.keep]);
            let trash: Vec<TrackId> = group
                .trash
                .iter()
                .copied()
                .filter(|id| seen.insert(*id))
                .collect();
            // The one kept is there, on the disk too: a file deleted since
            // the last scan keeps its twins.
            let kept = self.index().track(group.keep)?.is_some_and(|k| {
                k.status == TrackStatus::Present
                    && fs::symlink_metadata(paths::for_io(Path::new(&k.track.path)))
                        .is_ok_and(|m| m.is_file())
            });
            if !kept {
                report.refused.extend(trash.iter().map(|id| Refused {
                    id: *id,
                    refusal: TrashRefusal::KeptGone,
                }));
                continue;
            }
            let mut gone = Vec::new();
            for id in trash {
                match self.send_to_bin(id, |s| *s == TrackStatus::Present, roots, bin) {
                    Ok((path, size)) => {
                        gone.push(id);
                        sent.push(path);
                        report.trashed += 1;
                        report.freed += size;
                    }
                    Err(refusal) => report.refused.push(Refused { id, refusal }),
                }
            }
            if !gone.is_empty() && saved.elapsed() >= SAVE_EVERY {
                self.keep_trash(now_ms, sent)?;
                saved = Instant::now();
            }
            self.index().let_go(group.keep, &gone, now_ms)?;
        }
        Ok(())
    }

    /// The files sent to the bin, as the last sending to undo.
    pub(super) fn keep_trash(&self, now_ms: i64, sent: &[PathBuf]) -> Result<(), LibraryError> {
        if !sent.is_empty() {
            self.index().save_json(
                JOURNAL,
                &Sent {
                    done_ms: now_ms,
                    paths: sent,
                },
            )?;
        }
        Ok(())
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
        bin.delete(&path).map_err(|e| TrashRefusal::Failed {
            message: e.to_string(),
        })?;
        Ok((path, indexed.track.stamp.size))
    }

    /// The last sending to the bin, if it is not undone yet.
    pub fn last_trash(&self) -> Result<Option<TrashChange>, LibraryError> {
        Ok(self.index().load_journal()?.map(|j| TrashChange {
            done_ms: j.done_ms,
            files: j.paths.len(),
        }))
    }

    /// Puts back the files of the last sending to the bin; their folders
    /// are read again, and their tracks are present again, same ids.
    pub fn undo_trash(&self, bin: &impl Bin) -> Result<RestoreReport, LibraryError> {
        let _running = self.files().start(Work::Trash)?;
        let journal = self
            .index()
            .load_journal()?
            .ok_or(LibraryError::NoTrashChange)?;
        // The bin keeps the date to the second.
        let restored = bin
            .restore(&journal.paths, journal.done_ms - 1000)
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
        self.index().clear_journal()?;
        Ok(RestoreReport {
            restored: restored.len(),
            missing: journal.paths.len() - restored.len(),
        })
    }
}

#[cfg(test)]
pub(crate) mod tests;
