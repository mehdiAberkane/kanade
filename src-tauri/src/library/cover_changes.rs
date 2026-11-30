//! The covers of an album changed in its files (KAN-33): one change of the
//! files at a time (file_job.rs), file after file, each through the safe
//! writer (cover_write.rs), with its progress and a way to stop it.
//!
//! The covers the files held are kept aside to undo the change, in a cache
//! folder outside the database (they weigh up to megabytes each): the last
//! `KEEP_CHANGES` changes, `MAX_JOURNAL_BYTES` at most. Without that folder,
//! nothing is lost but the undo.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use lofty::picture::{MimeType, Picture, PictureType};
use serde::{Deserialize, Serialize};

use super::album_covers::{self, AlbumPictures};
use super::cover_write::{self, CoverWritten};
use super::covers;
use super::file_job::Work;
use super::index::{Index, IndexedTrack, Print, TrackId, TrackStatus, update_tracks};
use super::paths;
use super::scan::LibraryError;
use super::service::LibraryService;
use super::tag_changes::{TagProgress, TagReport};
use super::tag_write::Refusal;
use super::track::{FileStamp, Track};
use crate::store;

/// Changes of covers kept to undo, at most.
pub const KEEP_CHANGES: usize = 10;
/// What the covers kept aside weigh, at most: past it, the oldest go.
pub const MAX_JOURNAL_BYTES: u64 = 500 * 1024 * 1024;
const JOURNAL_NAME: &str = "journal.json";
/// How often the progress is sent at most.
const PROGRESS_EVERY: Duration = Duration::from_millis(100);
/// The name of the image a folder gets from its tracks' cover.
const EXTRACTED: &str = "cover.jpg";

/// A cover a file held before a change, kept aside.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Stored {
    /// Its file in the journal's folder.
    file: String,
    mime: Option<String>,
    kind: u8,
    description: Option<String>,
}

/// A file a change wrote, and how it was after.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    track: i64,
    size: u64,
    modified_ms: i64,
    before: Option<Stored>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Recorded {
    done_ms: i64,
    files: Vec<Entry>,
}

/// The changes of covers kept to undo, the last one last.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Journal {
    changes: Vec<Recorded>,
}

/// The change the next undo would undo, as the interface tells it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverChange {
    pub done_ms: i64,
    pub files: usize,
}

/// What an extraction did, folder by folder (their names).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractReport {
    /// A `cover.jpg` written.
    pub written: Vec<String>,
    /// A `cover.jpg` there already: left as it was.
    pub kept: Vec<String>,
    /// No cover in their tracks, or none that decodes.
    pub without: Vec<String>,
}

impl Journal {
    fn read(dir: &Path) -> Self {
        fs::read(dir.join(JOURNAL_NAME))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn write(&self, dir: &Path) -> Result<(), LibraryError> {
        let io = |e: std::io::Error| LibraryError::Io {
            message: e.to_string(),
        };
        fs::create_dir_all(dir).map_err(io)?;
        let temporary = dir.join(format!("{JOURNAL_NAME}.tmp"));
        // Plain numbers and strings: nothing that fails to serialise.
        fs::write(&temporary, serde_json::to_vec(self).unwrap_or_default()).map_err(io)?;
        fs::rename(&temporary, dir.join(JOURNAL_NAME)).map_err(io)
    }

    /// The oldest changes past `keep`, or past `max_bytes` of images (the
    /// last one always kept), forgotten with their images.
    fn trim(&mut self, dir: &Path, keep: usize, max_bytes: u64) {
        let weight = |change: &Recorded| -> u64 {
            change
                .files
                .iter()
                .filter_map(|e| e.before.as_ref())
                .filter_map(|s| fs::metadata(dir.join(&s.file)).ok())
                .map(|m| m.len())
                .sum()
        };
        let mut total: u64 = self.changes.iter().map(weight).sum();
        while self.changes.len() > keep || (total > max_bytes && self.changes.len() > 1) {
            let oldest = self.changes.remove(0);
            total -= weight(&oldest);
            forget(dir, &oldest);
        }
    }
}

/// The images of a change, deleted.
fn forget(dir: &Path, change: &Recorded) {
    for stored in change.files.iter().filter_map(|e| e.before.as_ref()) {
        // Already gone: nothing to do.
        let _ = fs::remove_file(dir.join(&stored.file));
    }
}

fn store_picture(dir: &Path, name: String, picture: &Picture) -> Result<Stored, LibraryError> {
    fs::create_dir_all(dir)
        .and_then(|()| fs::write(dir.join(&name), picture.data()))
        .map_err(|e| LibraryError::Io {
            message: e.to_string(),
        })?;
    Ok(Stored {
        file: name,
        mime: picture.mime_type().map(|m| m.as_str().to_owned()),
        kind: picture.pic_type().as_u8(),
        description: picture.description().map(str::to_owned),
    })
}

fn stored_picture(dir: &Path, stored: &Stored) -> Option<Picture> {
    let data = fs::read(dir.join(&stored.file)).ok()?;
    let mut picture = Picture::unchecked(data).pic_type(PictureType::from_u8(stored.kind));
    if let Some(mime) = &stored.mime {
        picture = picture.mime_type(MimeType::from_str(mime));
    }
    if let Some(description) = &stored.description {
        picture = picture.description(description.clone());
    }
    Some(picture.build())
}

impl Index {
    /// A file a change of covers wrote: its new stamp and tags in the index.
    fn record_file(&mut self, id: TrackId, track: &Track) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        update_tracks(&tx, &[(id, track.clone())], Print::Reset)?;
        tx.commit()
    }
}

/// The track's file, refused when the index knows it gone or damaged.
fn file_of(track: &IndexedTrack) -> Result<&Path, Refusal> {
    match track.status {
        TrackStatus::Present => Ok(Path::new(&track.track.path)),
        TrackStatus::Missing { .. } => Err(Refusal::Gone),
        TrackStatus::Unreadable { .. } => Err(Refusal::Damaged),
    }
}

impl LibraryService {
    /// The tracks of `ids` the index holds, each once, in this order.
    fn tracks_of(&self, ids: &[TrackId]) -> Result<Vec<IndexedTrack>, LibraryError> {
        let mut seen = HashSet::new();
        let mut found = Vec::new();
        for id in ids.iter().filter(|id| seen.insert(**id)) {
            if let Some(track) = self.index().track(*id)? {
                found.push(track);
            }
        }
        Ok(found)
    }

    /// The files of `ids` that are there.
    fn present_files(&self, ids: &[TrackId]) -> Result<Vec<PathBuf>, LibraryError> {
        Ok(self
            .tracks_of(ids)?
            .iter()
            .filter_map(|t| file_of(t).ok().map(Path::to_path_buf))
            .collect())
    }

    /// Every picture of the tracks of `ids`, and their folder's image.
    pub fn cover_pictures(&self, ids: &[TrackId]) -> Result<AlbumPictures, LibraryError> {
        let files = self.present_files(ids)?;
        let paths: Vec<&Path> = files.iter().map(PathBuf::as_path).collect();
        let asked = ids.iter().collect::<HashSet<_>>().len();
        Ok(album_covers::album_pictures(&paths, asked))
    }

    /// The picture `key` of the tracks of `ids` (or their folder's image),
    /// as a thumbnail; empty when there is none, or it does not decode.
    pub fn cover_picture(
        &self,
        ids: &[TrackId],
        key: &str,
        size: covers::CoverSize,
    ) -> Result<Vec<u8>, LibraryError> {
        let files = self.present_files(ids)?;
        let paths: Vec<&Path> = files.iter().map(PathBuf::as_path).collect();
        Ok(album_covers::picture_bytes(&paths, key)
            .and_then(|bytes| covers::thumbnail(&bytes, size.pixels()))
            .unwrap_or_default())
    }

    /// The picture `key` of the tracks of `ids`, made into the cover to
    /// write: to give the whole album one of its covers, or its folder's
    /// image.
    pub fn cover_from(&self, ids: &[TrackId], key: &str) -> Result<Vec<u8>, LibraryError> {
        let files = self.present_files(ids)?;
        let paths: Vec<&Path> = files.iter().map(PathBuf::as_path).collect();
        let bytes =
            album_covers::picture_bytes(&paths, key).ok_or(if key == album_covers::FOLDER_KEY {
                LibraryError::NoFolderImage
            } else {
                LibraryError::NotACover
            })?;
        covers::prepare(&bytes)
    }

    /// Writes `jpeg` (made by `covers::prepare`) as the front cover of the
    /// files of `ids`, and keeps in `journal` the covers they held, to undo
    /// it. `progress` hears where it stands.
    pub fn write_cover(
        &self,
        ids: &[TrackId],
        jpeg: Vec<u8>,
        journal: &Path,
        mut progress: impl FnMut(TagProgress),
    ) -> Result<TagReport, LibraryError> {
        let _running = self.files().start(Work::Covers)?;
        let cover = cover_write::jpeg_cover(jpeg);
        let tracks = self.tracks_of(ids)?;
        let done_ms = store::now_ms();
        let mut recorded = Recorded {
            done_ms,
            files: Vec::new(),
        };
        let report = self.each_cover(
            &tracks,
            &mut progress,
            |track| {
                let path = file_of(track)?;
                let written = cover_write::write_cover(path, track.track.stamp, Some(&cover))?;
                Ok(written)
            },
            |index, track, written| {
                let before = written
                    .before
                    .as_ref()
                    .map(|p| store_picture(journal, format!("{done_ms}-{}.img", track.id.0), p))
                    .transpose()?;
                index.record_file(track.id, &written.track)?;
                recorded.files.push(Entry {
                    track: track.id.0,
                    size: written.track.stamp.size,
                    modified_ms: written.track.stamp.modified_ms,
                    before,
                });
                Ok(())
            },
        )?;
        if !recorded.files.is_empty() {
            let mut kept = Journal::read(journal);
            kept.changes.push(recorded);
            kept.trim(journal, KEEP_CHANGES, MAX_JOURNAL_BYTES);
            kept.write(journal)?;
        }
        Ok(report)
    }

    /// Undoes the last change of covers not undone yet: each file gets back
    /// the cover it held (or none), unless it changed since. Stopped, the
    /// rest is undone by the next undo.
    pub fn undo_cover(
        &self,
        journal: &Path,
        mut progress: impl FnMut(TagProgress),
    ) -> Result<TagReport, LibraryError> {
        let _running = self.files().start(Work::Covers)?;
        let mut kept = Journal::read(journal);
        let change = kept.changes.pop().ok_or(LibraryError::NoCoverChange)?;
        let entries: std::collections::HashMap<i64, &Entry> =
            change.files.iter().map(|e| (e.track, e)).collect();
        let ids: Vec<TrackId> = change.files.iter().map(|e| TrackId(e.track)).collect();
        let tracks = self.tracks_of(&ids)?;
        let mut undone: HashSet<i64> = HashSet::new();
        let report = self.each_cover(
            &tracks,
            &mut progress,
            |track| {
                let entry = entries[&track.id.0];
                let after = FileStamp {
                    size: entry.size,
                    modified_ms: entry.modified_ms,
                };
                // Changed since: by another program, or read again by a scan.
                if track.track.stamp != after {
                    return Err(Refusal::Changed);
                }
                let before = match &entry.before {
                    Some(stored) => {
                        Some(stored_picture(journal, stored).ok_or(Refusal::Failed {
                            message: "the cover kept aside is gone".to_owned(),
                        })?)
                    }
                    None => None,
                };
                let path = file_of(track)?;
                let written = cover_write::write_cover(path, track.track.stamp, before.as_ref())?;
                Ok(written)
            },
            |index, track, written| {
                undone.insert(track.id.0);
                Ok(index.record_file(track.id, &written.track)?)
            },
        )?;
        if report.cancelled {
            // The files not reached yet stay to undo.
            let left: Vec<Entry> = change
                .files
                .iter()
                .filter(|e| !undone.contains(&e.track))
                .cloned()
                .collect();
            kept.changes.push(Recorded {
                done_ms: change.done_ms,
                files: left,
            });
        } else {
            forget(journal, &change);
        }
        kept.write(journal)?;
        Ok(report)
    }

    /// The change of covers the next undo would undo.
    pub fn last_cover_change(&self, journal: &Path) -> Option<CoverChange> {
        Journal::read(journal).changes.last().map(|c| CoverChange {
            done_ms: c.done_ms,
            files: c.files.len(),
        })
    }

    /// Asks the running change of covers to stop after the file it is on.
    pub fn cancel_cover(&self) {
        self.files().cancel(Work::Covers);
    }

    /// Writes each file's cover as `write` says; `record` keeps a file
    /// written. The index is held only between two files.
    fn each_cover(
        &self,
        tracks: &[IndexedTrack],
        progress: &mut impl FnMut(TagProgress),
        mut write: impl FnMut(&IndexedTrack) -> Result<Option<CoverWritten>, Refusal>,
        mut record: impl FnMut(&mut Index, &IndexedTrack, &CoverWritten) -> Result<(), LibraryError>,
    ) -> Result<TagReport, LibraryError> {
        let total = tracks.len();
        let mut report = TagReport::default();
        let mut sent = Instant::now();
        let mut done = 0;
        progress(TagProgress { done, total });
        for track in tracks {
            if self.files().cancelled() {
                report.cancelled = true;
                break;
            }
            match write(track) {
                Ok(None) => report.unchanged += 1,
                Ok(Some(written)) => {
                    record(&mut self.index(), track, &written)?;
                    report.written += 1;
                }
                Err(refusal) => report.refuse(track, refusal),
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

    /// Writes the tracks' cover as `cover.jpg` into each of their folders
    /// that has none: never over a file there already.
    pub fn extract_cover(&self, ids: &[TrackId]) -> Result<ExtractReport, LibraryError> {
        let _running = self.files().start(Work::Covers)?;
        let files = self.present_files(ids)?;
        let mut folders: Vec<(PathBuf, Vec<&Path>)> = Vec::new();
        for file in &files {
            let Some(folder) = file.parent() else {
                continue;
            };
            match folders.iter_mut().find(|(f, _)| {
                paths::compare_key(&f.to_string_lossy())
                    == paths::compare_key(&folder.to_string_lossy())
            }) {
                Some((_, in_folder)) => in_folder.push(file),
                None => folders.push((folder.to_path_buf(), vec![file])),
            }
        }
        let mut report = ExtractReport::default();
        for (folder, in_folder) in folders {
            let name = folder.file_name().map_or_else(
                || folder.display().to_string(),
                |n| n.to_string_lossy().into_owned(),
            );
            let target = paths::for_io(&folder.join(EXTRACTED));
            if target.exists() {
                report.kept.push(name);
                continue;
            }
            let jpeg = in_folder
                .iter()
                .filter_map(|file| album_covers::shown_cover(file))
                .find_map(|bytes| covers::prepare(&bytes).ok());
            let Some(jpeg) = jpeg else {
                report.without.push(name);
                continue;
            };
            // Created new: a file that came meanwhile is never written over.
            let written = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
                .and_then(|mut file| std::io::Write::write_all(&mut file, &jpeg));
            match written {
                Ok(()) => report.written.push(name),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => report.kept.push(name),
                Err(e) => {
                    return Err(LibraryError::Io {
                        message: e.to_string(),
                    });
                }
            }
        }
        Ok(report)
    }
}

#[cfg(test)]
mod tests;
