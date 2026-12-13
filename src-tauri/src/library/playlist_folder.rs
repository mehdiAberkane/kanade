//! A folder of playlists kept up to date (KAN-57): each playlist of Kanade,
//! by hand or by rule, as a M3U8 file of its name, for other players.
//!
//! The folder is chosen in Windows' dialog (commands.rs) and kept in
//! `playlist-folder.json` beside `kanade.db`: a folder of this PC, neither
//! in the database nor in the backup of the data. A thread of its own
//! (`Keeper`) reads the database by a connection of its own, and writes
//! again the files of the playlists that changed: seconds after a playlist
//! was edited, within a minute of any other change (`PRAGMA data_version`),
//! and at least every 15 minutes: a rule of the tracks added these last
//! days changes with the days.
//!
//! Kanade never writes over a file it did not write: it keeps the name and
//! the hash (FNV-1a) of each file it wrote, and leaves alone, and says, a
//! file of the same name it did not write or that was changed since. The
//! file of a playlist deleted or renamed goes, unless it was changed.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::fingerprint::fnv1a;
use super::index::Index;
use super::m3u::{self, ExportOptions};
use super::paths;
use super::playlists;
use super::whole_file::{self, Over};
use crate::store;

/// Beside `kanade.db`.
pub const KEPT_FILE: &str = "playlist-folder.json";
/// How often the keeper looks whether the database changed.
const TICK: Duration = Duration::from_secs(3);
/// How long it waits at least between two updates, unless a playlist was
/// edited: the player writes its position every 10 seconds, a scan its
/// tracks, and each update works out every playlist again (KAN-107: 270 ms
/// for five rules over 50,000 tracks).
const BETWEEN: Duration = Duration::from_secs(60);
/// How long it goes at most without writing the playlists again.
const AT_LEAST: Duration = Duration::from_secs(15 * 60);
/// The paths in the files: relative to the folder, as « Exporter » writes
/// them by default (absolute on another drive).
const OPTIONS: ExportOptions = ExportOptions {
    relative: true,
    slash: false,
};

/// What the keeper keeps between launches.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Kept {
    pub folder: Option<PathBuf>,
    /// The files Kanade wrote there, by their name without case, with the
    /// hash of what it wrote.
    pub written: BTreeMap<String, u64>,
}

/// Where the folder stands, for the settings.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderState {
    /// Shown, never sent back: the folder comes from the dialog only.
    pub folder: Option<String>,
    /// Files of playlists there, up to date.
    pub files: usize,
    /// Playlists whose file is left alone: one of that name that Kanade
    /// did not write, or that was changed since.
    pub conflicts: Vec<String>,
    /// Why the last update failed (the folder gone, refused).
    pub error: Option<String>,
    /// When it was last brought up to date.
    pub updated_ms: Option<i64>,
}

/// A playlist's file: its name and its text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListFile {
    /// The playlist's name, as the conflicts say it.
    pub playlist: String,
    pub name: String,
    pub text: String,
}

/// The files of every playlist, as they would be written in `folder` at
/// `now_ms`.
pub fn list_files(index: &Index, folder: &Path, now_ms: i64) -> rusqlite::Result<Vec<ListFile>> {
    // As the index writes its paths: the relative ones go up no further
    // than needed (service.rs, `export_playlist`).
    let folder = paths::normalize_root(folder).unwrap_or_else(|_| folder.to_path_buf());
    index
        .every_playlist(now_ms)?
        .into_iter()
        .map(|list| {
            let tracks = index.export_tracks(&list.tracks)?;
            Ok(ListFile {
                name: format!("{}.m3u8", playlists::file_name(&list.name)),
                text: m3u::write(&tracks, &folder, OPTIONS),
                playlist: list.name,
            })
        })
        .collect()
}

/// Refused when `folder` is not on the disk (a key taken out).
fn here(folder: &Path) -> io::Result<()> {
    if paths::for_io(folder).is_dir() {
        Ok(())
    } else {
        Err(io::Error::new(io::ErrorKind::NotFound, "folder not found"))
    }
}

/// The hash of a file there, if it is there.
fn hash_of(path: &Path) -> io::Result<Option<u64>> {
    match fs::read(paths::for_io(path)) {
        Ok(bytes) => Ok(Some(fnv1a(&bytes))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Brings `folder` up to date with `files`, `written` being what Kanade
/// wrote there before; returns the playlists whose file is left alone.
pub fn keep(
    folder: &Path,
    files: &[ListFile],
    written: &mut BTreeMap<String, u64>,
) -> io::Result<Vec<String>> {
    here(folder)?;
    let mut conflicts = Vec::new();
    let mut wanted = HashSet::new();
    for file in files {
        let key = file.name.to_lowercase();
        if !wanted.insert(key.clone()) {
            // Two playlists of one file name (« A/B », « A_B »).
            conflicts.push(file.playlist.clone());
            continue;
        }
        let path = folder.join(&file.name);
        let new = fnv1a(file.text.as_bytes());
        let mine = written.get(&key).copied();
        match hash_of(&path)? {
            Some(there) if there == new => {
                written.insert(key, new);
            }
            // Kanade's, or empty: what a write cut short leaves (KAN-109).
            Some(there) if Some(there) == mine || there == fnv1a(b"") => {
                whole_file::write(&path, file.text.as_bytes(), Over::Replace)?;
                written.insert(key, new);
            }
            Some(_) => {
                written.remove(&key);
                conflicts.push(file.playlist.clone());
            }
            // Never over a file arrived in between.
            None => match whole_file::write(&path, file.text.as_bytes(), Over::Never) {
                Ok(()) => {
                    written.insert(key, new);
                }
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                    conflicts.push(file.playlist.clone());
                }
                Err(e) => return Err(e),
            },
        }
    }
    // The files of the playlists gone, unless changed since.
    let gone: Vec<(String, u64)> = written
        .iter()
        .filter(|(name, _)| !wanted.contains(*name))
        .map(|(name, hash)| (name.clone(), *hash))
        .collect();
    for (name, hash) in gone {
        let path = folder.join(&name);
        if hash_of(&path)? == Some(hash) {
            fs::remove_file(paths::for_io(&path))?;
        }
        written.remove(&name);
    }
    Ok(conflicts)
}

/// The keeper's place: the kept folder and where it stands, and the
/// thread's bell.
struct Shared {
    data: PathBuf,
    kept: Mutex<Kept>,
    state: Mutex<FolderState>,
    /// Rung to bring the folder up to date now, or at the next tick;
    /// `stop` ends the thread.
    bell: Mutex<Bell>,
    rung: Condvar,
}

#[derive(Default)]
struct Bell {
    now: bool,
    /// A playlist was edited: at the next tick, without waiting `BETWEEN`.
    edited: bool,
    stop: bool,
}

/// The thread that keeps the folder of playlists up to date.
pub struct Keeper {
    shared: Arc<Shared>,
}

impl Keeper {
    /// Starts keeping the folder kept in `data` (none at first), reading
    /// the database there; `told` hears each new state.
    pub fn start(data: &Path, told: impl Fn(&FolderState) + Send + 'static) -> Self {
        let kept = fs::read(data.join(KEPT_FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let shared = Arc::new(Shared {
            data: data.to_path_buf(),
            state: Mutex::new(state_of(&kept)),
            kept: Mutex::new(kept),
            bell: Mutex::new(Bell {
                now: true,
                ..Bell::default()
            }),
            rung: Condvar::new(),
        });
        let thread_shared = Arc::clone(&shared);
        thread::Builder::new()
            .name("playlist-folder".into())
            .spawn(move || run(&thread_shared, &told))
            .ok();
        Self { shared }
    }

    pub fn state(&self) -> FolderState {
        lock(&self.shared.state).clone()
    }

    /// Keeps `folder` from now on, or none; the files of the folder before
    /// stay as they are. The same folder chosen again keeps what Kanade
    /// wrote there (KAN-109): its files are still its own to write again,
    /// or to remove with their playlist.
    pub fn set_folder(&self, folder: Option<PathBuf>) -> io::Result<FolderState> {
        let state = {
            let mut kept = lock(&self.shared.kept);
            let same = match (&kept.folder, &folder) {
                (Some(before), Some(now)) => {
                    paths::same_path(&before.to_string_lossy(), &now.to_string_lossy())
                }
                _ => false,
            };
            let written = if same {
                kept.written.clone()
            } else {
                BTreeMap::new()
            };
            // Kept only once saved: a save that fails changes nothing.
            let next = Kept { folder, written };
            save(&self.shared.data, &next)?;
            *kept = next;
            let state = state_of(&kept);
            *lock(&self.shared.state) = state.clone();
            state
        };
        self.ring();
        Ok(state)
    }

    /// Brings the folder up to date now, not at the next tick.
    pub fn ring(&self) {
        lock(&self.shared.bell).now = true;
        self.shared.rung.notify_one();
    }

    /// A playlist was edited: its file follows at the next tick, so that
    /// several edits in a row are written once.
    pub fn edited(&self) {
        lock(&self.shared.bell).edited = true;
    }
}

impl Drop for Keeper {
    fn drop(&mut self) {
        lock(&self.shared.bell).stop = true;
        self.shared.rung.notify_one();
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn state_of(kept: &Kept) -> FolderState {
    FolderState {
        folder: kept.folder.as_ref().map(|f| f.display().to_string()),
        ..FolderState::default()
    }
}

/// Written whole (KAN-109): a state cut short would forget the folder.
fn save(data: &Path, kept: &Kept) -> io::Result<()> {
    let json = serde_json::to_vec_pretty(kept).map_err(io::Error::other)?;
    whole_file::write(&data.join(KEPT_FILE), &json, Over::Replace)
}

/// The last update: what it saw of the database, and how it went.
struct Last {
    version: i64,
    folder: PathBuf,
    failed: bool,
}

impl Last {
    /// Whether `folder` is to be brought up to date again, `since` this
    /// update, the database being at `version`; `edited` when a playlist
    /// was. One that failed is tried again, the database changed or not.
    fn outdated(&self, version: i64, folder: &Path, edited: bool, since: Duration) -> bool {
        let changed = self.version != version || self.failed;
        edited || self.folder != folder || since >= AT_LEAST || (changed && since >= BETWEEN)
    }
}

/// The keeper's thread: wakes at each tick or when rung, and brings the
/// folder up to date when it is due (`Last::outdated`).
fn run(shared: &Shared, told: &impl Fn(&FolderState)) {
    let mut reader: Option<Index> = None;
    let mut last: Option<(Last, Instant)> = None;
    loop {
        let (rung, edited) = {
            let bell = lock(&shared.bell);
            let (mut bell, _) = shared
                .rung
                .wait_timeout_while(bell, TICK, |b| !b.now && !b.stop)
                .unwrap_or_else(PoisonError::into_inner);
            if bell.stop {
                return;
            }
            let Bell { now, edited, .. } = std::mem::take(&mut *bell);
            (now, edited)
        };
        let mut kept = lock(&shared.kept);
        let Some(folder) = kept.folder.clone() else {
            last = None;
            continue;
        };
        if reader.is_none() {
            reader = store::open_reader(&shared.data).ok();
        }
        let Some(index) = &reader else {
            continue;
        };
        let version: i64 = index
            .conn
            .query_row("PRAGMA data_version", [], |r| r.get(0))
            .unwrap_or(0);
        let due = last
            .as_ref()
            .is_none_or(|(last, at)| last.outdated(version, &folder, edited, at.elapsed()));
        if !due && !rung {
            continue;
        }
        let state = update(index, &folder, &mut kept, store::now_ms());
        let _ = save(&shared.data, &kept);
        drop(kept);
        let failed = state.error.is_some();
        last = Some((
            Last {
                version,
                folder,
                failed,
            },
            Instant::now(),
        ));
        let changed = {
            let mut shown = lock(&shared.state);
            let changed = shown.files != state.files
                || shown.conflicts != state.conflicts
                || shown.error != state.error;
            *shown = state.clone();
            changed
        };
        if changed || rung {
            told(&state);
        }
    }
}

/// Brings `folder` up to date at `now_ms`, `kept` saying what Kanade wrote
/// there.
fn update(index: &Index, folder: &Path, kept: &mut Kept, now_ms: i64) -> FolderState {
    let mut state = state_of(kept);
    // Without its folder, no playlist is worked out for nothing.
    let done = here(folder)
        .map_err(|e| e.to_string())
        .and_then(|()| list_files(index, folder, now_ms).map_err(|e| e.to_string()))
        .and_then(|files| keep(folder, &files, &mut kept.written).map_err(|e| e.to_string()));
    match done {
        Ok(conflicts) => {
            state.files = kept.written.len();
            state.conflicts = conflicts;
            state.updated_ms = Some(now_ms);
        }
        Err(error) => state.error = Some(error),
    }
    state
}

#[cfg(test)]
mod tests;
