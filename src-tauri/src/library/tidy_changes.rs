//! The tidyings the interface asks for (KAN-29): the plan made again here
//! (tidy.rs), then each file renamed, one after the other, with their
//! progress, a way to stop, and a report of what moved, what stayed and
//! why. The scans of their libraries wait meanwhile. « Annuler le dernier
//! rangement » puts the files back, even after Kanade was closed.
//!
//! A file is renamed, never copied: a library is on one disk. Its new name
//! is first taken by an empty file of Kanade's, which the rename replaces:
//! a file that came there meanwhile is never replaced.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;

use super::file_job::Work;
use super::index::TrackId;
use super::libraries::{Library, LibraryId};
use super::naming::{self, Template};
use super::paths;
use super::scan::LibraryError;
use super::service::LibraryService;
use super::tidy::{self, Left, Move, TidyPreview, left_empty, taken};
use super::tidy_journal::{Moved, TidyChange};
use super::track::FileStamp;
use crate::store;

/// How often the progress is sent at most.
const PROGRESS_EVERY: Duration = Duration::from_millis(100);

/// The files left that a report lists; past them, only their count.
pub const MAX_LEFT: usize = 500;

/// Where a tidying stands: `done` files of `total`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TidyProgress {
    pub done: usize,
    pub total: usize,
}

/// A file left where it was, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TidyLeft {
    pub id: Option<TrackId>,
    /// The file's name, without its folder.
    pub name: String,
    #[serde(flatten)]
    pub left: Left,
}

/// What a tidying, or its undo, did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TidyReport {
    /// Tracks moved (or put back).
    pub moved: usize,
    /// Other files that followed them: covers, booklets, lyrics.
    pub neighbours: usize,
    /// Tracks already where the template puts them.
    pub unchanged: usize,
    /// The first `MAX_LEFT` files left…
    pub left: Vec<TidyLeft>,
    /// …and how many more.
    pub more_left: usize,
    /// Folders emptied, and removed.
    pub folders_removed: usize,
    /// Stopped before the last file.
    pub cancelled: bool,
}

impl TidyReport {
    fn leave(&mut self, track: Option<TrackId>, path: &Path, left: Left) {
        if self.left.len() < MAX_LEFT {
            let name = path
                .file_name()
                .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
            self.left.push(TidyLeft {
                id: track,
                name,
                left,
            });
        } else {
            self.more_left += 1;
        }
    }
}

/// What the interface needs to open the tidying.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TidyState {
    /// The template last used, or the one proposed first.
    pub template: String,
    /// The templates offered.
    pub templates: Vec<String>,
    /// The tidying an undo would undo.
    pub last: Option<TidyChange>,
}

pub(super) fn template(text: &str) -> Result<Template, LibraryError> {
    Template::parse(text).map_err(|problem| LibraryError::InvalidTemplate { problem })
}

/// Sends the progress, a few times a second at most.
struct Progress<F: FnMut(TidyProgress)> {
    send: F,
    done: usize,
    total: usize,
    sent: Instant,
}

impl<F: FnMut(TidyProgress)> Progress<F> {
    fn new(mut send: F, total: usize) -> Self {
        send(TidyProgress { done: 0, total });
        Self {
            send,
            done: 0,
            total,
            sent: Instant::now(),
        }
    }

    fn one_more(&mut self) {
        self.done += 1;
        if self.sent.elapsed() >= PROGRESS_EVERY {
            self.end();
            self.sent = Instant::now();
        }
    }

    fn end(&mut self) {
        (self.send)(TidyProgress {
            done: self.done,
            total: self.total,
        });
    }
}

impl LibraryService {
    pub fn tidy_state(&self) -> Result<TidyState, LibraryError> {
        let index = self.index();
        Ok(TidyState {
            template: index.tidy_template()?,
            templates: naming::TEMPLATES.iter().map(|t| (*t).to_owned()).collect(),
            last: index.last_tidy_change()?,
        })
    }

    /// What tidying the tracks `ids` with `template` would do, as things
    /// are now: nothing is moved.
    pub fn tidy_preview(
        &self,
        ids: &[TrackId],
        template_text: &str,
    ) -> Result<TidyPreview, LibraryError> {
        let template = template(template_text)?;
        let plan = tidy::plan(|| self.reads(), ids, &template)?;
        Ok(plan.preview())
    }

    /// Tidies the files of the tracks `ids` with `template`: the plan made
    /// again, each file moved and kept in the journal. `progress` hears
    /// where it stands.
    pub fn tidy(
        &self,
        ids: &[TrackId],
        template_text: &str,
        progress: impl FnMut(TidyProgress),
    ) -> Result<TidyReport, LibraryError> {
        let template = template(template_text)?;
        let _running = self.files().start(Work::Tidy)?;
        // Its own statement: the index is not held while the scans are.
        let libraries = tidy::libraries_of(&self.reads(), ids)?;
        let _holds: Vec<_> = libraries.iter().map(|l| self.scanner().hold(*l)).collect();
        let plan = tidy::plan(|| self.reads(), ids, &template)?;
        self.index().save_tidy_template(template_text)?;
        let change = self.index().start_tidy_change(store::now_ms())?;
        let mut report = TidyReport {
            unchanged: plan.unchanged,
            ..TidyReport::default()
        };
        let mut made = Vec::new();
        let moved = self.move_all(&plan, change, &mut report, &mut made, progress);
        self.index().end_tidy_change(change)?;
        let moved = moved?;
        let roots: Vec<&str> = plan.libraries.iter().map(|l| l.root.as_str()).collect();
        let emptied = moved
            .iter()
            .filter_map(|m| m.from.parent().map(Path::to_path_buf));
        report.folders_removed = remove_emptied(emptied.chain(made), &roots);
        Ok(report)
    }

    /// Moves each file of `moves`, in their order but for the ones whose
    /// new name another file of the tidying still has: they go once it
    /// left. The moves made, in the order made.
    fn move_all<'a>(
        &self,
        plan: &'a tidy::Plan,
        change: i64,
        report: &mut TidyReport,
        made: &mut Vec<PathBuf>,
        progress: impl FnMut(TidyProgress),
    ) -> Result<Vec<&'a Move>, LibraryError> {
        let moves = &plan.moves;
        let root_of = |m: &Move| {
            plan.libraries
                .iter()
                .find(|l| l.id == m.library)
                .map_or("", |l: &Library| l.root.as_str())
        };
        let mut progress = Progress::new(progress, moves.len());
        // For each move: moved (true), left (false), or still to do.
        let mut outcome: Vec<Option<bool>> = vec![None; moves.len()];
        let mut done = Vec::new();
        for (i, m) in moves.iter().enumerate() {
            if let Some(left) = &m.left {
                report.leave(m.track, &m.from, left.clone());
                outcome[i] = Some(false);
                progress.one_more();
            }
        }
        let mut pending: Vec<usize> = (0..moves.len()).filter(|&i| outcome[i].is_none()).collect();
        while !pending.is_empty() {
            let before = pending.len();
            let mut waiting = Vec::new();
            for i in pending {
                if self.files().cancelled() {
                    report.cancelled = true;
                    progress.end();
                    return Ok(done);
                }
                let m = &moves[i];
                if m.with.iter().any(|&w| outcome[w] == Some(false)) {
                    report.leave(m.track, &m.from, Left::AlbumLeft);
                    outcome[i] = Some(false);
                    progress.one_more();
                    continue;
                }
                if m.with.iter().any(|&w| outcome[w].is_none()) {
                    waiting.push(i);
                    continue;
                }
                match move_file(&m.from, &m.to, m.stamp, root_of(m), true, made) {
                    Ok(()) => {
                        let moved = Moved {
                            track: m.track,
                            from: m.from.to_string_lossy().into_owned(),
                            to: m.to.to_string_lossy().into_owned(),
                        };
                        let recorded =
                            self.index()
                                .record_tidy_move(change, done.len(), &moved, m.replaces);
                        if let Err(e) = recorded {
                            // Not in the journal: put back, so that nothing
                            // moved that an undo would not know of.
                            let _ = fs::rename(paths::for_io(&m.to), paths::for_io(&m.from));
                            return Err(e.into());
                        }
                        if m.track.is_some() {
                            report.moved += 1;
                        } else {
                            report.neighbours += 1;
                        }
                        outcome[i] = Some(true);
                        done.push(m);
                        progress.one_more();
                    }
                    // Maybe a file of the tidying not moved yet.
                    Err(Left::Exists) => waiting.push(i),
                    Err(left) => {
                        report.leave(m.track, &m.from, left);
                        outcome[i] = Some(false);
                        progress.one_more();
                    }
                }
            }
            if waiting.len() == before {
                // A round that changed nothing: the names still taken stay
                // so. In order, a neighbour after the tracks it follows.
                for i in waiting {
                    let m = &moves[i];
                    let left = if m.with.iter().any(|&w| outcome[w] == Some(false)) {
                        Left::AlbumLeft
                    } else {
                        Left::Exists
                    };
                    report.leave(m.track, &m.from, left);
                    outcome[i] = Some(false);
                    progress.one_more();
                }
                break;
            }
            pending = waiting;
        }
        progress.end();
        Ok(done)
    }

    /// Puts back the files of the last tidying not undone, the last moved
    /// first, unless one was moved since or its old name is taken. Stopped,
    /// the rest is put back by the next undo.
    ///
    /// Only within a library there now: one removed since is no longer
    /// Kanade's to change. The tidying is undone once a file came back, or
    /// when none ever can (KAN-83); a library moved away, offline or
    /// removed, and the next undo tries again.
    pub fn undo_tidy(
        &self,
        progress: impl FnMut(TidyProgress),
    ) -> Result<TidyReport, LibraryError> {
        let _running = self.files().start(Work::Tidy)?;
        let change = self
            .index()
            .last_tidy_change()?
            .ok_or(LibraryError::NothingToTidyBack)?;
        let moves = self.index().tidy_moves(change.id)?;
        let libraries = self.index().libraries()?;
        let roots: Vec<&str> = libraries
            .iter()
            .filter(|l| moves.iter().any(|m| paths::is_under(&m.to, &l.root)))
            .map(|l| l.root.as_str())
            .collect();
        let held: Vec<LibraryId> = libraries
            .iter()
            .filter(|l| roots.contains(&l.root.as_str()))
            .map(|l| l.id)
            .collect();
        let _holds: Vec<_> = held.iter().map(|l| self.scanner().hold(*l)).collect();
        let mut progress = Progress::new(progress, moves.len());
        let mut report = TidyReport::default();
        let mut made = Vec::new();
        let mut left_folders = Vec::new();
        // Files back, and files left that may come back later.
        let (mut back, mut waiting) = (0, 0);
        for m in moves.iter().rev() {
            if self.files().cancelled() {
                report.cancelled = true;
                break;
            }
            let (from, to) = (Path::new(&m.from), Path::new(&m.to));
            let Some(library) = libraries
                .iter()
                .find(|l| paths::is_under(&m.from, &l.root) && paths::is_under(&m.to, &l.root))
            else {
                report.leave(m.track, to, Left::Outside);
                waiting += 1;
                progress.one_more();
                continue;
            };
            // Put back already, by an undo stopped before.
            if !taken(to) && taken(from) {
                back += 1;
                progress.one_more();
                continue;
            }
            match move_file(to, from, None, &library.root, false, &mut made) {
                Ok(()) => {
                    self.index().record_tidy_back(m)?;
                    if m.track.is_some() {
                        report.moved += 1;
                    } else {
                        report.neighbours += 1;
                    }
                    back += 1;
                    left_folders.extend(to.parent().map(Path::to_path_buf));
                }
                Err(left) => {
                    // Gone from a library that is there: deleted, for good.
                    let lost =
                        left == Left::Gone && paths::for_io(Path::new(&library.root)).is_dir();
                    if !lost {
                        waiting += 1;
                    }
                    report.leave(m.track, to, left);
                }
            }
            progress.one_more();
        }
        progress.end();
        report.folders_removed = remove_emptied(left_folders.into_iter().chain(made), &roots);
        if !report.cancelled && (back > 0 || waiting == 0) {
            self.index()
                .mark_tidy_change_undone(change.id, store::now_ms())?;
        }
        Ok(report)
    }

    /// Asks the running tidying to stop after the file it is moving.
    pub fn cancel_tidy(&self) {
        self.files().cancel(Work::Tidy);
    }
}

fn failed(error: &io::Error) -> Left {
    Left::Failed {
        message: error.to_string(),
    }
}

/// Windows' sharing and lock violations: another program has the file.
const SHARING_VIOLATION: i32 = 32;
const LOCK_VIOLATION: i32 = 33;

fn in_use_or_failed(error: &io::Error) -> Left {
    match error.raw_os_error() {
        Some(SHARING_VIOLATION | LOCK_VIOLATION) => Left::InUse,
        _ if error.kind() == io::ErrorKind::NotFound => Left::Gone,
        _ => failed(error),
    }
}

/// Moves the file `from` to `to`, never onto another file: `Exists` when
/// that name is taken, unless by an empty file and `replace_empty` (the
/// name a tidying cut short kept, KAN-108). A track's file is checked
/// against its `stamp` first; the way to `to` from its library's `root`
/// goes through no link or junction. The folders made for it go into
/// `made`.
fn move_file(
    from: &Path,
    to: &Path,
    stamp: Option<FileStamp>,
    root: &str,
    replace_empty: bool,
    made: &mut Vec<PathBuf>,
) -> Result<(), Left> {
    let (from_io, to_io) = (paths::for_io(from), paths::for_io(to));
    let metadata = fs::symlink_metadata(&from_io).map_err(|e| in_use_or_failed(&e))?;
    if !metadata.is_file() {
        return Err(Left::Gone);
    }
    if stamp.is_some_and(|s| FileStamp::of(&metadata) != s) {
        return Err(Left::Changed);
    }
    let folder = to.parent().ok_or(Left::Link)?;
    if paths::through_link(root, folder) {
        return Err(Left::Link);
    }
    if paths::same_name(&from.to_string_lossy(), &to.to_string_lossy()) {
        // The same name under another case: Windows renames it in place.
        return fs::rename(&from_io, &to_io).map_err(|e| in_use_or_failed(&e));
    }
    make_folders(folder, made).map_err(|e| failed(&e))?;
    // The name taken first: no file that came meanwhile is replaced.
    match File::create_new(&to_io) {
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            if !(replace_empty && left_empty(to)) {
                return Err(Left::Exists);
            }
        }
        Err(e) => return Err(failed(&e)),
    }
    fs::rename(&from_io, &to_io).map_err(|e| {
        // Kanade's empty file goes; nothing else is touched.
        if fs::metadata(&to_io).is_ok_and(|m| m.len() == 0) {
            let _ = fs::remove_file(&to_io);
        }
        in_use_or_failed(&e)
    })
}

/// Makes `folder` and the ones above it that are missing; those made go
/// into `made`, to be removed if they stay empty.
fn make_folders(folder: &Path, made: &mut Vec<PathBuf>) -> io::Result<()> {
    let mut missing = Vec::new();
    let mut at = Some(folder);
    while let Some(f) = at.filter(|f| !taken(f)) {
        missing.push(f.to_path_buf());
        at = f.parent();
    }
    if missing.is_empty() {
        return Ok(());
    }
    fs::create_dir_all(paths::for_io(folder))?;
    made.extend(missing);
    Ok(())
}

/// Removes the folders of `folders` left empty, and the ones above them
/// emptied in turn, never a library's own folder: how many went. A folder
/// holding anything, hidden files included, stays; so does a link or a
/// junction, which Windows would remove whatever it leads to (KAN-108).
fn remove_emptied(folders: impl Iterator<Item = PathBuf>, roots: &[&str]) -> usize {
    let mut seen = HashSet::new();
    let mut folders: Vec<PathBuf> = folders
        .filter(|f| seen.insert(paths::compare_key(&f.to_string_lossy())))
        .collect();
    // The deepest first: their parents may be emptied by them.
    folders.sort_by_key(|f| std::cmp::Reverse(f.components().count()));
    let mut removed = 0;
    for folder in folders {
        let mut at = Some(folder.as_path());
        while let Some(f) = at {
            let text = f.to_string_lossy();
            let inside = roots
                .iter()
                .any(|r| paths::is_under(&text, r) && !paths::same_path(&text, r));
            let folder = fs::symlink_metadata(paths::for_io(f)).is_ok_and(|m| m.is_dir());
            if !inside || !folder || fs::remove_dir(paths::for_io(f)).is_err() {
                break;
            }
            removed += 1;
            at = f.parent();
        }
    }
    removed
}

#[cfg(test)]
mod tests;
