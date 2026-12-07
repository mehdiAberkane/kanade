//! The covers of an album changed in its files (KAN-33): one change of the
//! files at a time (file_job.rs), file after file, each through the safe
//! writer (cover_write.rs), with its progress and a way to stop it.
//!
//! The covers the files held are kept aside to undo the change, in a cache
//! folder outside the database (they weigh up to megabytes each): the last
//! `KEEP_CHANGES` changes, `MAX_JOURNAL_BYTES` at most. Without that folder,
//! nothing is lost but the undo.
//!
//! Covers made lighter (KAN-58, cover_lighten.rs) keep aside every picture
//! the files held, block by block, each image once however many files hold
//! it: an album's cover is kept once for its twelve tracks.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use lofty::picture::{MimeType, Picture, PictureType};
use serde::{Deserialize, Serialize};

use super::album_covers::{self, AlbumPictures};
use super::cover_lighten::{
    self, Blocks, Lighten, LightenOptions, Lightening, PicturesChange, Restore,
};
use super::cover_write::{self, CoverWritten};
use super::covers::{self, fnv1a_bytes};
use super::file_job::Work;
use super::index::{Index, IndexedTrack, Print, TrackId, TrackStatus, update_tracks};
use super::paths;
use super::scan::LibraryError;
use super::service::LibraryService;
use super::tag_changes::{TagProgress, TagReport};
use super::tag_write::{Refusal, inspect, rewrite};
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

/// A picture a file held before its covers were made lighter, and its block.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Kept {
    block: String,
    #[serde(flatten)]
    picture: Stored,
}

/// A file a change wrote, and how it was after.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    track: i64,
    size: u64,
    modified_ms: i64,
    /// The front cover it held, when a cover was written (KAN-33).
    before: Option<Stored>,
    /// Every picture it held, when its covers were made lighter (KAN-58).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pictures: Option<Vec<Kept>>,
}

impl Entry {
    /// The files of the images it keeps aside.
    fn images(&self) -> impl Iterator<Item = &str> {
        self.before
            .iter()
            .chain(self.pictures.iter().flatten().map(|kept| &kept.picture))
            .map(|stored| stored.file.as_str())
    }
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
    /// Covers made lighter (KAN-58), not a cover written.
    pub lightened: bool,
}

/// What making the covers lighter would do (KAN-58), before it is done.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LightenPreview {
    /// The tracks asked about.
    pub tracks: usize,
    /// The files whose pictures would change.
    pub files: usize,
    /// Pictures made smaller, and taken out, in all these files.
    pub shrunk: usize,
    pub removed: usize,
    /// What the pictures of these files weigh, then would weigh.
    pub bytes_before: u64,
    pub bytes_after: u64,
    /// Files with nothing to make lighter.
    pub unchanged: usize,
    /// Files that would not be written: gone, damaged, read-only, only in
    /// the cloud…
    pub left: usize,
}

impl LightenPreview {
    fn add(&mut self, change: &PicturesChange) {
        let counted = change.counted();
        self.files += 1;
        self.shrunk += counted.shrunk;
        self.removed += counted.removed;
        self.bytes_before += counted.bytes_before;
        self.bytes_after += counted.bytes_after;
    }
}

/// What making the covers lighter did, and the size of the files written,
/// before and after: the room won, measured.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LightenReport {
    #[serde(flatten)]
    pub report: TagReport,
    pub size_before: u64,
    pub size_after: u64,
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
        // Each image once: changes may share them (KAN-58).
        let weight = |changes: &[Recorded]| -> u64 {
            let images: HashSet<&str> = changes
                .iter()
                .flat_map(|c| &c.files)
                .flat_map(Entry::images)
                .collect();
            images
                .into_iter()
                .filter_map(|image| fs::metadata(dir.join(image)).ok())
                .map(|m| m.len())
                .sum()
        };
        while self.changes.len() > keep
            || (self.changes.len() > 1 && weight(&self.changes) > max_bytes)
        {
            let oldest = self.changes.remove(0);
            forget(dir, &oldest, &self.changes);
        }
    }
}

/// The images of a change deleted, but those the changes `kept` still use.
fn forget(dir: &Path, change: &Recorded, kept: &[Recorded]) {
    let used: HashSet<&str> = kept
        .iter()
        .flat_map(|c| &c.files)
        .flat_map(Entry::images)
        .collect();
    for image in change.files.iter().flat_map(Entry::images) {
        if !used.contains(image) {
            // Already gone: nothing to do.
            let _ = fs::remove_file(dir.join(image));
        }
    }
}

/// A picture of a file whose covers are made lighter, kept aside under a
/// name made of its print: the same image in several files is one file.
fn keep_picture(
    dir: &Path,
    block: lofty::tag::TagType,
    picture: &Picture,
) -> Result<Kept, LibraryError> {
    let data = picture.data();
    let name = format!("{:016x}-{}.img", fnv1a_bytes(data), data.len());
    let there = fs::metadata(dir.join(&name)).is_ok_and(|m| m.len() == data.len() as u64);
    let picture = if there {
        Stored {
            file: name,
            mime: picture.mime_type().map(|m| m.as_str().to_owned()),
            kind: picture.pic_type().as_u8(),
            description: picture.description().map(str::to_owned),
        }
    } else {
        store_picture(dir, name, picture)?
    };
    Ok(Kept {
        block: cover_lighten::block_name(block).to_owned(),
        picture,
    })
}

/// The pictures kept aside, block by block, in their order; `None` when
/// one is gone from the journal's folder.
fn restored(dir: &Path, kept: &[Kept]) -> Option<Blocks> {
    let mut blocks: Blocks = Vec::new();
    for one in kept {
        let block = cover_lighten::block_of(&one.block)?;
        let picture = stored_picture(dir, &one.picture)?;
        match blocks.iter_mut().find(|(t, _)| *t == block) {
            Some((_, pictures)) => pictures.push(picture),
            None => blocks.push((block, vec![picture])),
        }
    }
    Some(blocks)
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
            |index, track, written: CoverWritten| {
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
                    pictures: None,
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
        let entries: HashMap<i64, &Entry> = change.files.iter().map(|e| (e.track, e)).collect();
        let ids: Vec<TrackId> = change.files.iter().map(|e| TrackId(e.track)).collect();
        let tracks = self.tracks_of(&ids)?;
        let mut undone: HashMap<i64, FileStamp> = HashMap::new();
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
                let gone = || Refusal::Failed {
                    message: "the cover kept aside is gone".to_owned(),
                };
                let path = file_of(track)?;
                if let Some(kept) = &entry.pictures {
                    let blocks = restored(journal, kept).ok_or_else(gone)?;
                    let written = rewrite(path, track.track.stamp, &Restore(blocks))?;
                    return Ok(written.map(|((), track)| track));
                }
                let before = match &entry.before {
                    Some(stored) => Some(stored_picture(journal, stored).ok_or_else(gone)?),
                    None => None,
                };
                let written = cover_write::write_cover(path, track.track.stamp, before.as_ref())?;
                Ok(written.map(|w| w.track))
            },
            |index, track, written: Track| {
                undone.insert(track.id.0, written.stamp);
                Ok(index.record_file(track.id, &written)?)
            },
        )?;
        // A file undone is as the change before left it: that change finds
        // it as it wrote it, to be undone in turn.
        for (track, stamp) in &undone {
            let before = kept
                .changes
                .iter_mut()
                .rev()
                .find_map(|c| c.files.iter_mut().find(|e| e.track == *track));
            if let Some(entry) = before {
                entry.size = stamp.size;
                entry.modified_ms = stamp.modified_ms;
            }
        }
        if report.cancelled {
            // The files not reached yet stay to undo.
            let left: Vec<Entry> = change
                .files
                .iter()
                .filter(|e| !undone.contains_key(&e.track))
                .cloned()
                .collect();
            kept.changes.push(Recorded {
                done_ms: change.done_ms,
                files: left,
            });
        } else {
            forget(journal, &change, &kept.changes);
        }
        kept.write(journal)?;
        Ok(report)
    }

    /// The change of covers the next undo would undo.
    pub fn last_cover_change(&self, journal: &Path) -> Option<CoverChange> {
        Journal::read(journal).changes.last().map(|c| CoverChange {
            done_ms: c.done_ms,
            files: c.files.len(),
            lightened: c.files.iter().any(|f| f.pictures.is_some()),
        })
    }

    /// Asks the running change of covers to stop after the file it is on.
    pub fn cancel_cover(&self) {
        self.files().cancel(Work::Covers);
    }

    /// Writes each file's covers as `write` says; `record` keeps a file
    /// written. The index is held only between two files.
    fn each_cover<W>(
        &self,
        tracks: &[IndexedTrack],
        progress: &mut impl FnMut(TagProgress),
        mut write: impl FnMut(&IndexedTrack) -> Result<Option<W>, Refusal>,
        mut record: impl FnMut(&mut Index, &IndexedTrack, W) -> Result<(), LibraryError>,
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
                    record(&mut self.index(), track, written)?;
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

    /// What making the covers of the tracks of `ids` lighter would do
    /// (KAN-58), file after file as the writing would read them; `None`
    /// once `stopped` (a newer estimate, the window closed).
    pub fn lighten_preview(
        &self,
        ids: &[TrackId],
        options: LightenOptions,
        lightening: &Lightening,
        mut stopped: impl FnMut() -> bool,
        mut progress: impl FnMut(TagProgress),
    ) -> Result<Option<LightenPreview>, LibraryError> {
        let options = options.checked()?;
        let lighten = Lighten {
            options,
            lightening,
        };
        let tracks = self.tracks_of(ids)?;
        let total = tracks.len();
        let mut preview = LightenPreview {
            tracks: total,
            ..LightenPreview::default()
        };
        let mut sent = Instant::now();
        progress(TagProgress { done: 0, total });
        for (done, track) in tracks.iter().enumerate() {
            if stopped() {
                return Ok(None);
            }
            match file_of(track).and_then(|path| inspect(path, track.track.stamp, &lighten)) {
                Ok(Some(change)) => preview.add(&change),
                Ok(None) => preview.unchanged += 1,
                Err(_) => preview.left += 1,
            }
            if sent.elapsed() >= PROGRESS_EVERY {
                progress(TagProgress {
                    done: done + 1,
                    total,
                });
                sent = Instant::now();
            }
        }
        progress(TagProgress { done: total, total });
        Ok(Some(preview))
    }

    /// Makes the covers of the files of `ids` lighter as `options` say, and
    /// keeps in `journal` every picture they held, to undo it. `progress`
    /// hears where it stands.
    pub fn lighten_covers(
        &self,
        ids: &[TrackId],
        options: LightenOptions,
        lightening: &Lightening,
        journal: &Path,
        mut progress: impl FnMut(TagProgress),
    ) -> Result<LightenReport, LibraryError> {
        let options = options.checked()?;
        let _running = self.files().start(Work::Covers)?;
        let lighten = Lighten {
            options,
            lightening,
        };
        let tracks = self.tracks_of(ids)?;
        let mut recorded = Recorded {
            done_ms: store::now_ms(),
            files: Vec::new(),
        };
        let (mut size_before, mut size_after) = (0, 0);
        // Kept in the journal even when a file stops the batch: those
        // written before it are undone.
        let report = self.each_cover(
            &tracks,
            &mut progress,
            |track| rewrite(file_of(track)?, track.track.stamp, &lighten),
            |index, track, (change, written): (PicturesChange, Track)| {
                let pictures = change
                    .before
                    .iter()
                    .flat_map(|(block, list)| list.iter().map(move |p| (*block, p)))
                    .map(|(block, picture)| keep_picture(journal, block, picture))
                    .collect::<Result<Vec<_>, _>>()?;
                index.record_file(track.id, &written)?;
                size_before += track.track.stamp.size;
                size_after += written.stamp.size;
                recorded.files.push(Entry {
                    track: track.id.0,
                    size: written.stamp.size,
                    modified_ms: written.stamp.modified_ms,
                    before: None,
                    pictures: Some(pictures),
                });
                Ok(())
            },
        );
        if !recorded.files.is_empty() {
            let mut kept = Journal::read(journal);
            kept.changes.push(recorded);
            kept.trim(journal, KEEP_CHANGES, MAX_JOURNAL_BYTES);
            kept.write(journal)?;
        }
        Ok(LightenReport {
            report: report?,
            size_before,
            size_after,
        })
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
