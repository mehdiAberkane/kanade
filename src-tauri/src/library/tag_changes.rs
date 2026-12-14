//! The changes of tags the interface asks for (KAN-7): one at a time, file
//! after file, with their progress, a way to stop them, and a report of
//! what was written, left as it was, or refused and why.

use std::collections::BTreeMap;
use std::path::Path;
use std::time::{Duration, Instant};

use lofty::tag::Tag;
use serde::Serialize;

use super::file_job::Work;
use super::index::{Index, IndexedTrack, TrackId, TrackStatus};
use super::scan::LibraryError;
use super::service::LibraryService;
use super::tag_journal::{PastChange, PastFiles, TagChange};
use super::tag_write::{self, Change, Key, Refusal, TagEdit, Undo, Values, Written};
use crate::store;

/// How often the progress is sent at most: a change of 50,000 files does
/// not send 50,000 events.
const PROGRESS_EVERY: Duration = Duration::from_millis(100);

/// The files refused that a report lists; past them, only their count.
pub const MAX_REFUSED: usize = 500;

/// Where a change stands: `done` files of `total`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TagProgress {
    pub done: usize,
    pub total: usize,
}

/// A file not written, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TagRefused {
    pub id: TrackId,
    /// The file's name, without its folder.
    pub name: String,
    #[serde(flatten)]
    pub refusal: Refusal,
}

/// What a change did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagReport {
    pub written: usize,
    /// Files that already had these values: left as they were.
    pub unchanged: usize,
    /// The first `MAX_REFUSED` files refused…
    pub refused: Vec<TagRefused>,
    /// …and how many more.
    pub more_refused: usize,
    /// Stopped before the last file.
    pub cancelled: bool,
}

impl TagReport {
    pub(super) fn refuse(&mut self, track: &IndexedTrack, refusal: Refusal) {
        if self.refused.len() < MAX_REFUSED {
            let name = Path::new(&track.track.path)
                .file_name()
                .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
            self.refused.push(TagRefused {
                id: track.id,
                name,
                refusal,
            });
        } else {
            self.more_refused += 1;
        }
    }
}

impl LibraryService {
    /// Writes `edit` into the files of `ids`, in this order, and keeps what
    /// each held to undo it. `progress` hears where it stands.
    pub fn write_tags(
        &self,
        ids: &[TrackId],
        edit: &TagEdit,
        progress: impl FnMut(TagProgress),
    ) -> Result<TagReport, LibraryError> {
        let each: Vec<(TrackId, &TagEdit)> = ids.iter().map(|id| (*id, edit)).collect();
        self.write_tags_each(&each, progress)
    }

    /// Writes each file's own fields (the tools of the editor, KAN-53: a
    /// track number each, a title taken from its file's name…), in this
    /// order, as one change of tags. A file asked twice is written once,
    /// with the fields asked first.
    pub fn write_tags_each<E: Change>(
        &self,
        edits: &[(TrackId, E)],
        progress: impl FnMut(TagProgress),
    ) -> Result<TagReport, LibraryError> {
        let mut seen = std::collections::HashSet::new();
        let files: Vec<(TrackId, &E)> = edits
            .iter()
            .filter(|(id, _)| seen.insert(*id))
            .map(|(id, edit)| (*id, edit))
            .collect();
        self.write_each(&files, progress)
    }

    /// Writes each file's own change (the ratings, the tags found online),
    /// one change of tags, undone as the others.
    pub(super) fn write_each<C: Change>(
        &self,
        files: &[(TrackId, C)],
        progress: impl FnMut(TagProgress),
    ) -> Result<TagReport, LibraryError> {
        Ok(self.write_change(files, progress)?.1)
    }

    /// `write_each`, and the change it made, to undo that one.
    pub(super) fn write_change<C: Change>(
        &self,
        files: &[(TrackId, C)],
        progress: impl FnMut(TagProgress),
    ) -> Result<(i64, TagReport), LibraryError> {
        let _running = self.files().start(Work::Tags)?;
        let change = self.index().start_tag_change(store::now_ms())?;
        let report = self.each_file(files, progress, |index, id, written| {
            index.record_tag_edit(change, id, written)
        });
        self.index().end_tag_change(change)?;
        Ok((change, report?))
    }

    /// Writes the ratings Kanade holds into the files of `ids`, in this
    /// order, or of every rated track when `None` (KAN-49), each block of
    /// tags in its own scale (rating.rs). A track without a rating is left
    /// out: its file keeps what it holds. Undone as any change of tags.
    pub fn write_ratings(
        &self,
        ids: Option<&[TrackId]>,
        progress: impl FnMut(TagProgress),
    ) -> Result<TagReport, LibraryError> {
        let files: Vec<(TrackId, Stars)> = self
            .index()
            .ratings(ids)?
            .into_iter()
            .map(|(id, stars)| (id, Stars(stars)))
            .collect();
        self.write_each(&files, progress)
    }

    /// Undoes the last change not undone yet: each file gets back the values
    /// it held, unless one was changed since. Stopped, the rest is undone by
    /// the next undo.
    pub fn undo_tags(&self, progress: impl FnMut(TagProgress)) -> Result<TagReport, LibraryError> {
        self.undo_tag_change(None, progress)
    }

    /// Undoes `change`, or the last one (`None`), not undone yet (KAN-54:
    /// from the history, an older one than the last). A file whose items
    /// were written again since, by a later change or elsewhere, is left
    /// as it is.
    pub fn undo_tag_change(
        &self,
        change: Option<i64>,
        progress: impl FnMut(TagProgress),
    ) -> Result<TagReport, LibraryError> {
        let _running = self.files().start(Work::Tags)?;
        let change = match change {
            None => self.index().last_tag_change()?.map(|c| c.id),
            Some(id) => self.index().undoable_tag_change(id)?,
        }
        .ok_or(LibraryError::NothingToUndo)?;
        let edits = self.index().tag_edits(change)?;
        let files: Vec<(TrackId, Undo<'_>)> = edits
            .iter()
            .map(|e| {
                let undo = Undo {
                    before: &e.before,
                    after: &e.after,
                };
                (e.track, undo)
            })
            .collect();
        let report = self.each_file(&files, progress, Index::record_tag_undo)?;
        if !report.cancelled {
            self.index()
                .mark_tag_change_undone(change, store::now_ms())?;
        }
        Ok(report)
    }

    /// The changes of tags kept, the last one first (KAN-54).
    pub fn tag_history(&self) -> Result<Vec<PastChange>, LibraryError> {
        Ok(self.index().tag_history()?)
    }

    /// A page of the files `change` wrote, from the `from`th.
    pub fn tag_change_files(&self, change: i64, from: usize) -> Result<PastFiles, LibraryError> {
        Ok(self.index().tag_change_files(change, from)?)
    }

    /// Asks the running change to stop after the file it is writing.
    pub fn cancel_tags(&self) {
        self.files().cancel(Work::Tags);
    }

    /// The change the next undo would undo.
    pub fn last_tag_change(&self) -> Result<Option<TagChange>, LibraryError> {
        Ok(self.index().last_tag_change()?)
    }

    /// Writes each change into its file. The index is held only between two
    /// files, never while one is written.
    fn each_file<C: Change>(
        &self,
        files: &[(TrackId, C)],
        mut progress: impl FnMut(TagProgress),
        mut record: impl FnMut(&mut Index, TrackId, &Written) -> rusqlite::Result<()>,
    ) -> Result<TagReport, LibraryError> {
        let total = files.len();
        let mut report = TagReport::default();
        let mut done = 0;
        let mut sent = Instant::now();
        progress(TagProgress { done, total });
        for (id, change) in files {
            if self.files().cancelled() {
                report.cancelled = true;
                break;
            }
            // Its own statement: the index is free again while the file is
            // written. Gone from the index meanwhile: nothing left to write.
            let found = self.index().track(*id)?;
            if let Some(track) = found {
                match write_one(&track, change) {
                    Ok(None) => report.unchanged += 1,
                    Ok(Some(written)) => {
                        record(&mut self.index(), *id, &written)?;
                        report.written += 1;
                    }
                    Err(refusal) => report.refuse(&track, refusal),
                }
            }
            done += 1;
            if sent.elapsed() >= PROGRESS_EVERY {
                progress(TagProgress { done, total });
                sent = Instant::now();
            }
        }
        progress(TagProgress { done, total });
        Ok(report)
    }
}

/// The stars Kanade holds for a track, to write into its file.
struct Stars(u8);

impl Change for Stars {
    fn values(&self, current: &Tag) -> Result<Values, Refusal> {
        let rating = Values(BTreeMap::from([(Key::Rating, vec![self.0.to_string()])]));
        Ok(rating.differing(current))
    }
}

fn write_one(track: &IndexedTrack, change: &impl Change) -> Result<Option<Written>, Refusal> {
    match track.status {
        TrackStatus::Present => {
            tag_write::write(Path::new(&track.track.path), track.track.stamp, change)
        }
        TrackStatus::Missing { .. } => Err(Refusal::Gone),
        TrackStatus::Unreadable { .. } => Err(Refusal::Damaged),
    }
}

#[cfg(test)]
mod tests;
