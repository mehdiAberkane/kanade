//! Sending music to a folder (KAN-34): a USB key, an SD card, a synced
//! folder. The files are copied, named by a tidying template (KAN-29),
//! never moved nor changed at their place; the playlists asked go along,
//! as M3U8 files with relative paths at the folder's root (KAN-31).
//!
//! Nothing is written over: a file already there is skipped when it is the
//! same file, reported when it is another. A copy is written under a
//! temporary name, read back and compared (FNV-1a of its bytes), then takes
//! its name, which an empty file of Kanade's own held meanwhile. Sending
//! again goes on where it stopped: what is there is skipped, and what a
//! sending cut short left (that empty file, a copy half written) is taken
//! back (KAN-88). A playlist is written the same way.
//!
//! A track's `.lrc` goes along (KAN-37), named like the track sent, by the
//! same rules: Ongaku finds it there (ONG-29).
//!
//! To a phone's folder (KAN-61, phone.rs), a file already there is told
//! apart by its name and its size only: Windows keeps most of the phone's
//! files on the phone, and reading one would download it.
//!
//! What a sending needs from the index is read at once, then the index is
//! let go before the disk is looked at (KAN-90): comparing the files of a
//! key, or copying them, takes minutes, and every other command, the
//! player's included, waits for the index.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::file_job::{Work, before_disk};
use super::fingerprint;
use super::index::{Index, IndexedTrack, TrackId, TrackStatus};
use super::m3u::{self, ExportOptions, ExportTrack};
use super::naming::{self, Template, Values};
use super::paths;
use super::playlists::{self, PlaylistId};
use super::scan::{LibraryError, lyrics_path};
use super::service::LibraryService;
use super::tidy::{self, AlbumKey};
use super::tidy_changes;
use super::track::{FileStamp, extension};

/// The template of the last sending, in `settings`.
pub(super) const TEMPLATE: &str = "send_template";

/// Two dates this close are the same: FAT32 keeps them to 2 seconds.
const SAME_DATE_MS: i64 = 2_000;

/// FAT keeps local time: once summer time starts or ends, Windows shows
/// every date of a FAT key an hour off. Two dates an hour apart (to
/// `SAME_DATE_MS`) are the same too, or the next sending would read the
/// whole key and its sources again to compare them.
const HOUR_MS: i64 = 3_600_000;

/// Where a sending goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Destination<'a> {
    pub folder: &'a Path,
    /// A phone's folder (KAN-61): a file there is never read, the same
    /// name and size is the same file; the template used is the phone's,
    /// not kept as the last one of « Envoyer vers un dossier… ».
    pub phone: bool,
}

/// What to send: tracks, and playlists with their tracks.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct SendRequest {
    #[serde(default)]
    pub ids: Vec<TrackId>,
    #[serde(default)]
    pub playlists: Vec<PlaylistId>,
    pub template: String,
}

/// What becomes of a track's file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemState {
    /// To copy.
    Copy,
    /// Already there: the same file.
    There,
    /// Another file has its name there: left.
    Taken,
    /// Another track of the sending goes to the same name: left.
    Twice,
    /// The track is gone or unreadable.
    Gone,
    /// Its file is kept online only (OneDrive): reading would download it.
    Online,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SendItem {
    pub id: TrackId,
    /// Its place in the folder, as Windows writes it.
    pub to: String,
    pub size: u64,
    pub state: ItemState,
}

/// What a sending would do, as things are now: nothing is written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendPreview {
    pub items: Vec<SendItem>,
    pub copy_files: usize,
    pub copy_bytes: u64,
    pub there: usize,
    /// Free space in the folder, when Windows tells it.
    pub free: Option<u64>,
    /// The playlist files to write.
    pub playlists: Vec<String>,
    /// The `.lrc` files going along with their track (KAN-37).
    pub lyrics: usize,
}

/// Why a sending stopped before its end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SendStop {
    /// The folder is gone: a key unplugged.
    Unplugged,
    Full,
    /// Windows refuses to write there: read only, write protected.
    Protected,
}

/// Why a track's file was not sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum SendFailure {
    Taken,
    Twice,
    Gone,
    Online,
    /// Bigger than the disk takes (FAT32: 4 GB a file).
    TooBig,
    /// Its own file could not be read: refused, held by another program.
    /// The sending goes on (KAN-88).
    Unreadable {
        message: String,
    },
    Failed {
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Left {
    pub id: TrackId,
    pub failure: SendFailure,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendReport {
    pub copied: usize,
    pub copied_bytes: u64,
    pub there: usize,
    pub left: Vec<Left>,
    /// The `.lrc` files copied with their track (KAN-37).
    pub lyrics: usize,
    /// The `.lrc` files left: another file had their name, or the copy
    /// failed. Their track is sent.
    pub lyrics_left: usize,
    /// The playlist files written.
    pub playlists: Vec<String>,
    /// The playlist files another file of the same name kept from being
    /// written.
    pub playlists_taken: Vec<String>,
    pub stopped: Option<SendStop>,
    pub cancelled: bool,
    /// The tracks' files copied, at their place in the folder: a phone's
    /// are followed until they reach it (KAN-61). Never shown.
    #[serde(skip)]
    pub written: Vec<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct SendProgress {
    pub done: usize,
    pub total: usize,
}

struct Planned {
    item: SendItem,
    from: PathBuf,
    to: PathBuf,
    /// The `.lrc` beside `from`, to send beside `to` (KAN-37). Not one kept
    /// online only: reading it would download it.
    lyrics: Option<PathBuf>,
    /// The track as a playlist's file writes it, at its place in the
    /// folder: the playlists are written with the index let go.
    listed: ExportTrack,
}

struct Plan {
    planned: Vec<Planned>,
    /// Each playlist's file name, and its tracks in order.
    lists: Vec<(String, Vec<TrackId>)>,
}

/// What a sending needs from the index, read at once (KAN-90).
struct Wanted {
    /// The tracks asked, then those of the playlists asked, each once, in
    /// that order; an id the index does not have is left out.
    tracks: Vec<IndexedTrack>,
    /// The albums of several discs: their numbers say the disc (`2-03`).
    several_discs: HashSet<AlbumKey>,
    /// Each playlist's file name, and its tracks in order.
    lists: Vec<(String, Vec<TrackId>)>,
}

/// Reads in `index` what sending `request` needs: its tracks by id, not the
/// whole table, and the rules of its playlists only.
fn wanted(index: &Index, request: &SendRequest) -> rusqlite::Result<Wanted> {
    let lists: Vec<(String, Vec<TrackId>)> = index
        .playlists_of(&request.playlists, crate::store::now_ms())?
        .into_iter()
        .map(|p| (format!("{}.m3u8", playlists::file_name(&p.name)), p.tracks))
        .collect();
    let mut seen = HashSet::new();
    let ids: Vec<TrackId> = request
        .ids
        .iter()
        .chain(lists.iter().flat_map(|(_, ids)| ids))
        .copied()
        .filter(|id| seen.insert(*id))
        .collect();
    let mut by_id: HashMap<TrackId, IndexedTrack> = index
        .tracks_by_id(&ids)?
        .into_iter()
        .map(|t| (t.id, t))
        .collect();
    Ok(Wanted {
        tracks: ids.iter().filter_map(|id| by_id.remove(id)).collect(),
        several_discs: index
            .tracks_past_disc_one()?
            .iter()
            .map(tidy::album_key)
            .collect(),
        lists,
    })
}

/// Whether the file at `to` is the one of `from` (`from_meta`): the same
/// size and date (a copy keeps the date; a FAT key may show it an hour
/// off), else the same bytes. On a phone (KAN-61), the same size: its
/// file is never read.
fn same_file(
    from: &Path,
    from_meta: &fs::Metadata,
    to: &Path,
    to_meta: &fs::Metadata,
    phone: bool,
) -> bool {
    if from_meta.len() != to_meta.len() {
        return false;
    }
    if phone {
        return true;
    }
    let apart = (FileStamp::of(from_meta).modified_ms - FileStamp::of(to_meta).modified_ms).abs();
    let close = apart <= SAME_DATE_MS || (apart - HOUR_MS).abs() <= SAME_DATE_MS;
    close || file_hash(from) == file_hash(to)
}

fn file_hash(path: &Path) -> Option<u64> {
    fingerprint::fnv1a_of(fs::File::open(paths::for_io(path)).ok()?).ok()
}

/// The sending of `wanted` into `to` with `template`, as things are on
/// the disk. It takes no index: the disk is read with the index let go.
fn plan(wanted: Wanted, template: &Template, to: Destination<'_>) -> Plan {
    let Destination { folder, phone } = to;
    let mut planned = Vec::new();
    let mut names = HashSet::new();
    for t in wanted.tracks {
        before_disk();
        let id = t.id;
        let from = PathBuf::from(&t.track.path);
        let values = Values {
            track: &t.track,
            several_discs: wanted.several_discs.contains(&tidy::album_key(&t)),
        };
        let parts = naming::relative_path(template, &values, &extension(&from).unwrap_or_default());
        let to = folder.join(parts.join("\\"));
        let from_meta = fs::metadata(paths::for_io(&from));
        let state = match (&t.status, &from_meta) {
            (TrackStatus::Present, Ok(meta)) if paths::is_online_only(meta) => ItemState::Online,
            (TrackStatus::Present, Ok(meta)) => {
                if !names.insert(paths::compare_key(&to.to_string_lossy())) {
                    ItemState::Twice
                } else {
                    match fs::metadata(paths::for_io(&to)) {
                        Ok(there) if same_file(&from, meta, &to, &there, phone) => ItemState::There,
                        Ok(_) if left_by_kanade(&to) => ItemState::Copy,
                        Ok(_) => ItemState::Taken,
                        Err(_) => ItemState::Copy,
                    }
                }
            }
            _ => ItemState::Gone,
        };
        let lyrics = matches!(state, ItemState::Copy | ItemState::There)
            .then(|| lyrics_path(&from))
            .filter(|lrc| {
                fs::metadata(paths::for_io(lrc))
                    .is_ok_and(|m| m.is_file() && !paths::is_online_only(&m))
            });
        let listed = ExportTrack {
            path: to.to_string_lossy().into_owned(),
            title: t.track.display_title(),
            duration_ms: t.track.duration_ms.and_then(|d| i64::try_from(d).ok()),
            artist: t.track.artist,
        };
        planned.push(Planned {
            item: SendItem {
                id,
                to: parts.join("\\"),
                size: t.track.stamp.size,
                state,
            },
            from,
            to,
            lyrics,
            listed,
        });
    }
    Plan {
        planned,
        lists: wanted.lists,
    }
}

/// Where a copy failed.
#[derive(Debug)]
enum CopyError {
    /// Reading the file sent: it is left, the sending goes on (KAN-88).
    Source(io::Error),
    /// Writing into the folder sent to.
    Folder(io::Error),
}

/// The name a file is written under, beside the one it takes once read
/// back.
fn temp_of(to: &Path) -> PathBuf {
    let mut temp = to.as_os_str().to_owned();
    temp.push(".kanade-send");
    PathBuf::from(temp)
}

/// Whether the file at `to` is what a sending cut short left (KAN-88): the
/// empty file that held its name, or one beside its `.kanade-send`. The
/// next sending takes it back, where it would be « taken » for ever.
fn left_by_kanade(to: &Path) -> bool {
    fs::symlink_metadata(paths::for_io(to)).is_ok_and(|there| {
        there.is_file()
            && (there.len() == 0 || fs::symlink_metadata(paths::for_io(&temp_of(to))).is_ok())
    })
}

/// Copies `reader` into `writer`, and answers the FNV-1a of what passed.
fn copy_hashing(reader: &mut impl Read, writer: &mut impl Write) -> Result<u64, CopyError> {
    let mut fnv = fingerprint::Fnv::new();
    let mut block = vec![0_u8; 256 * 1024];
    loop {
        let n = reader.read(&mut block).map_err(CopyError::Source)?;
        if n == 0 {
            return Ok(fnv.finish());
        }
        writer.write_all(&block[..n]).map_err(CopyError::Folder)?;
        fnv.eat(&block[..n]);
    }
}

/// Puts a new file at `to`, never over another one: the name taken first
/// by an empty file (or what a sending cut short left there), the file
/// written beside it by `write`, then renamed over it. On a failure,
/// nothing of Kanade's is left there.
fn put_new(to: &Path, write: impl FnOnce(&Path) -> Result<(), CopyError>) -> Result<(), CopyError> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(paths::for_io(parent)).map_err(CopyError::Folder)?;
    }
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(paths::for_io(to))
    {
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists && left_by_kanade(to) => {}
        Err(e) => return Err(CopyError::Folder(e)),
    }
    let temp = temp_of(to);
    let put = write(&temp).and_then(|()| {
        fs::rename(paths::for_io(&temp), paths::for_io(to)).map_err(CopyError::Folder)
    });
    if put.is_err() {
        let _ = fs::remove_file(paths::for_io(&temp));
        let _ = fs::remove_file(paths::for_io(to));
    }
    put
}

/// Copies `from` to `to` by `put_new`: the copy read back and compared
/// before it takes its name.
fn copy_one(from: &Path, to: &Path) -> Result<(), CopyError> {
    put_new(to, |temp| {
        let mut source = fs::File::open(paths::for_io(from)).map_err(CopyError::Source)?;
        let modified = source
            .metadata()
            .and_then(|m| m.modified())
            .map_err(CopyError::Source)?;
        let mut out = fs::File::create(paths::for_io(temp)).map_err(CopyError::Folder)?;
        let hash = copy_hashing(&mut source, &mut out)?;
        out.set_modified(modified).map_err(CopyError::Folder)?;
        out.sync_all().map_err(CopyError::Folder)?;
        drop(out);
        let back = fs::File::open(paths::for_io(temp))
            .and_then(fingerprint::fnv1a_of)
            .map_err(CopyError::Folder)?;
        if back != hash {
            return Err(CopyError::Folder(io::Error::other(
                "the copy read back differs",
            )));
        }
        Ok(())
    })
}

/// What an error of a copy means: the whole sending stops, or this file
/// only is left.
fn classify(error: &CopyError, folder: &Path) -> Result<SendFailure, SendStop> {
    let error = match error {
        // Refused or held elsewhere: whatever it is, the folder is not
        // the matter.
        CopyError::Source(e) => {
            return Ok(SendFailure::Unreadable {
                message: e.to_string(),
            });
        }
        CopyError::Folder(e) => e,
    };
    if !folder.is_dir() {
        return Err(SendStop::Unplugged);
    }
    match (error.kind(), error.raw_os_error()) {
        (io::ErrorKind::StorageFull, _) => Err(SendStop::Full),
        // ERROR_WRITE_PROTECT, or a folder Windows will not write in.
        (_, Some(19)) | (io::ErrorKind::PermissionDenied, _) => Err(SendStop::Protected),
        // ERROR_FILE_TOO_LARGE: FAT32 takes 4 GB a file at most.
        (_, Some(223)) => Ok(SendFailure::TooBig),
        (io::ErrorKind::AlreadyExists, _) => Ok(SendFailure::Taken),
        _ => Ok(SendFailure::Failed {
            message: error.to_string(),
        }),
    }
}

/// What became of a track's `.lrc`.
#[derive(Debug, PartialEq, Eq)]
enum LyricsSent {
    Copied,
    /// Already there: the same file.
    There,
    /// Another file has its name, or the copy failed: left.
    Left,
}

/// Sends the `.lrc` `from` beside the track sent, named like it (`to`), by
/// a track's rules: never over another file. A full or protected disk, or
/// one unplugged, stops the whole sending.
fn send_lyrics(from: &Path, to: &Path, into: Destination<'_>) -> Result<LyricsSent, SendStop> {
    let folder = into.folder;
    let Ok(from_meta) = fs::metadata(paths::for_io(from)) else {
        return Ok(LyricsSent::Left);
    };
    match fs::metadata(paths::for_io(to)) {
        Ok(there) if same_file(from, &from_meta, to, &there, into.phone) => {
            return Ok(LyricsSent::There);
        }
        Ok(_) if left_by_kanade(to) => {}
        Ok(_) => return Ok(LyricsSent::Left),
        Err(_) => {}
    }
    match copy_one(from, to) {
        Ok(()) => Ok(LyricsSent::Copied),
        Err(e) => classify(&e, folder).map(|_| LyricsSent::Left),
    }
}

fn failure_of(state: ItemState) -> SendFailure {
    match state {
        ItemState::Taken => SendFailure::Taken,
        ItemState::Twice => SendFailure::Twice,
        ItemState::Online => SendFailure::Online,
        _ => SendFailure::Gone,
    }
}

/// Writes `text` as the file `to`, unless a file is there: the same text is
/// left as it is (true), another is never written over (false). Written
/// beside, then renamed, by `put_new`: a playlist cut short is taken back
/// by the next sending (KAN-88).
fn write_new(to: &Path, text: &str) -> io::Result<bool> {
    match fs::read(paths::for_io(to)) {
        Ok(there) if there == text.as_bytes() => return Ok(true),
        Ok(_) if !left_by_kanade(to) => return Ok(false),
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        Ok(_) | Err(_) => {}
    }
    let put = put_new(to, |temp| {
        fs::File::create(paths::for_io(temp))
            .and_then(|mut file| {
                file.write_all(text.as_bytes())?;
                file.sync_all()
            })
            .map_err(CopyError::Folder)
    });
    match put {
        Ok(()) => Ok(true),
        Err(CopyError::Folder(e)) if e.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        Err(CopyError::Source(e) | CopyError::Folder(e)) => Err(e),
    }
}

impl Index {
    /// The template the last sending used, else the tidying's.
    pub fn send_template(&self) -> rusqlite::Result<String> {
        match self.json::<String>(TEMPLATE)? {
            Some(template) => Ok(template),
            None => self.tidy_template(),
        }
    }
}

impl LibraryService {
    pub fn send_template(&self) -> Result<String, LibraryError> {
        Ok(self.index().send_template()?)
    }

    /// What sending `request` into `folder` would do; nothing is written.
    pub fn send_preview(
        &self,
        request: &SendRequest,
        folder: &Path,
    ) -> Result<SendPreview, LibraryError> {
        let template = tidy_changes::template(&request.template)?;
        // The index let go at the end of this line, before the disk is read.
        let wanted = wanted(&self.index(), request)?;
        let plan = plan(
            wanted,
            &template,
            Destination {
                folder,
                phone: false,
            },
        );
        let copying = plan
            .planned
            .iter()
            .filter(|p| p.item.state == ItemState::Copy);
        Ok(SendPreview {
            copy_files: copying.clone().count(),
            copy_bytes: copying.map(|p| p.item.size).sum(),
            there: plan
                .planned
                .iter()
                .filter(|p| p.item.state == ItemState::There)
                .count(),
            free: fs4::available_space(paths::for_io(folder)).ok(),
            playlists: plan.lists.iter().map(|(name, _)| name.clone()).collect(),
            lyrics: plan.planned.iter().filter(|p| p.lyrics.is_some()).count(),
            items: plan.planned.into_iter().map(|p| p.item).collect(),
        })
    }

    /// Sends `request` into `folder` (« Envoyer vers un dossier… »).
    pub fn send(
        &self,
        request: &SendRequest,
        folder: &Path,
        progress: impl FnMut(SendProgress),
    ) -> Result<SendReport, LibraryError> {
        self.send_to(
            request,
            Destination {
                folder,
                phone: false,
            },
            progress,
        )
    }

    /// Sends `request` into `into`: the plan made again, each file copied,
    /// then the playlists written. `progress` hears where it stands;
    /// `cancel_send` stops it after the file it is on.
    pub fn send_to(
        &self,
        request: &SendRequest,
        into: Destination<'_>,
        mut progress: impl FnMut(SendProgress),
    ) -> Result<SendReport, LibraryError> {
        let folder = into.folder;
        let template = tidy_changes::template(&request.template)?;
        let _running = self.files().start(Work::Send)?;
        let wanted = {
            let index = self.index();
            let wanted = wanted(&index, request)?;
            if !into.phone {
                index.save_json(TEMPLATE, &request.template)?;
            }
            wanted
        };
        let plan = plan(wanted, &template, into);
        let total = plan
            .planned
            .iter()
            .filter(|p| p.item.state == ItemState::Copy)
            .count();
        let mut report = SendReport::default();
        let mut placed: HashMap<TrackId, &Planned> = HashMap::new();
        let mut done = 0;
        progress(SendProgress { done, total });
        for p in &plan.planned {
            let sent = match p.item.state {
                ItemState::There => {
                    report.there += 1;
                    placed.insert(p.item.id, p);
                    true
                }
                ItemState::Copy => {
                    if self.files().cancelled() {
                        report.cancelled = true;
                        break;
                    }
                    before_disk();
                    let outcome = if folder.is_dir() {
                        copy_one(&p.from, &p.to).map_err(|e| classify(&e, folder))
                    } else {
                        Err(Err(SendStop::Unplugged))
                    };
                    let sent = match outcome {
                        Ok(()) => {
                            report.copied += 1;
                            report.copied_bytes += p.item.size;
                            report.written.push(p.to.clone());
                            placed.insert(p.item.id, p);
                            true
                        }
                        Err(Ok(failure)) => {
                            report.left.push(Left {
                                id: p.item.id,
                                failure,
                            });
                            false
                        }
                        Err(Err(stop)) => {
                            report.stopped = Some(stop);
                            break;
                        }
                    };
                    done += 1;
                    progress(SendProgress { done, total });
                    sent
                }
                state => {
                    report.left.push(Left {
                        id: p.item.id,
                        failure: failure_of(state),
                    });
                    false
                }
            };
            if let (true, Some(lrc)) = (sent, &p.lyrics) {
                match send_lyrics(lrc, &lyrics_path(&p.to), into) {
                    Ok(LyricsSent::Copied) => report.lyrics += 1,
                    Ok(LyricsSent::There) => {}
                    Ok(LyricsSent::Left) => report.lyrics_left += 1,
                    Err(stop) => {
                        report.stopped = Some(stop);
                        break;
                    }
                }
            }
        }
        if report.cancelled || report.stopped.is_some() {
            return Ok(report);
        }
        for (name, ids) in &plan.lists {
            let tracks: Vec<ExportTrack> = ids
                .iter()
                .filter_map(|id| placed.get(id))
                .map(|p| p.listed.clone())
                .collect();
            before_disk();
            let text = m3u::write(
                &tracks,
                folder,
                ExportOptions {
                    relative: true,
                    slash: false,
                },
            );
            match write_new(&folder.join(name), &text) {
                Ok(true) => report.playlists.push(name.clone()),
                Ok(false) => report.playlists_taken.push(name.clone()),
                Err(e) => {
                    return Err(LibraryError::Io {
                        message: e.to_string(),
                    });
                }
            }
        }
        Ok(report)
    }

    pub fn cancel_send(&self) {
        self.files().cancel(Work::Send);
    }
}

#[cfg(test)]
mod tests;
