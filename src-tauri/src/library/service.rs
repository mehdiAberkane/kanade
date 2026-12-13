//! What the interface can do with the libraries, without Tauri: the
//! commands (commands.rs) open the dialogs and pass on what this returns.
//!
//! Four connections to `kanade.db` (`store::Connections`, KAN-103): the
//! commands', the scan thread's, the long reads' and the built-in player's,
//! the three of the service each behind a mutex of its own. None is taken
//! while another is held. A lock on the scans' state is never taken while
//! the commands' connection is held: `Scanner::without_scan_of` holds the
//! first while it takes the second.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicU64;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

use serde::Serialize;

use super::appearance::Appearance;
use super::covers::{self, CoverSize};
use super::exclusions::{self, Exclusions};
use super::file_job::FileJob;
use super::health::HealthDetails;
use super::index::{Index, IndexedTrack, TrackId, TrackStatus};
use super::libraries::{Library, LibraryId, Settings, TooBroad};
use super::listing::{AlbumView, RevealTarget, TrackRow, TrackView};
use super::lyrics::{self, TrackLyrics};
use super::m3u::{self, ExportOptions};
use super::marks;
use super::mix::ENDLESS_BATCH;
use super::passing::Passing;
use super::paths;
use super::playback::PlayerChoice;
use super::playlists::{EditOutcome, PlaylistEdit, PlaylistId, Playlists};
use super::rules::{Rule, RulePreview};
use super::scan::{LibraryError, ScanError};
use super::scanner::{ScanEvents, ScanState, Scanner};
use super::watcher::{Timing, WatchState, Watcher};
use super::whole_file::{self, Over};
use crate::audio::{self, Memory, Moment, Playable, Queue, Skip};
use crate::store::{self, Connections};

/// A library as the interface shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryView {
    #[serde(flatten)]
    pub library: Library,
    /// Tracks in the index under its folder that the lists show, whatever
    /// their status.
    pub tracks: usize,
    pub scan: ScanState,
    /// Whether its folder is watched (KAN-27).
    pub watcher: WatchState,
}

/// The errors of a library's last scan: the ones kept, and how many more.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ScanErrors {
    pub errors: Vec<ScanError>,
    pub omitted: usize,
}

/// Paths dropped on the window: the libraries added, and the paths refused
/// with the reason.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct DropReport {
    pub added: Vec<Library>,
    pub refused: Vec<Refused>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Refused {
    pub path: String,
    pub error: LibraryError,
}

impl DropReport {
    /// Every path refused for the same reason (no database).
    pub fn refused(paths: &[PathBuf], error: &LibraryError) -> Self {
        Self {
            added: Vec::new(),
            refused: paths
                .iter()
                .map(|path| Refused {
                    path: path.display().to_string(),
                    error: error.clone(),
                })
                .collect(),
        }
    }
}

pub struct LibraryService {
    index: Mutex<Index>,
    /// The long reads of the whole library (KAN-103).
    reads: Mutex<Index>,
    /// The tracks the built-in player asks for (KAN-103).
    player: Mutex<Index>,
    /// The change of the files running, if one does: tags (KAN-7) or
    /// tidying (KAN-29).
    files: FileJob,
    /// Before the scanner: stopped first, it asks no more scans.
    watcher: Watcher,
    scanner: Scanner,
    too_broad: TooBroad,
    /// Files played without entering the index (KAN-74).
    passing: Passing,
    /// The searches of duplicates started (KAN-105): one outrun by a
    /// newer stops.
    pub(super) duplicate_searches: AtomicU64,
}

impl LibraryService {
    /// The libraries, on the connections `store::connect` opened: the
    /// scans' goes to the scan thread.
    pub fn new(connections: Connections, events: impl ScanEvents, too_broad: TooBroad) -> Self {
        Self::with_timing(connections, events, too_broad, Timing::default())
    }

    /// `new`, with the watcher's delays: the tests shorten them.
    pub fn with_timing(
        connections: Connections,
        events: impl ScanEvents,
        too_broad: TooBroad,
        timing: Timing,
    ) -> Self {
        let Connections {
            commands,
            scans,
            reads,
            player,
        } = connections;
        let scanner = Scanner::start(scans, events);
        let service = Self {
            index: Mutex::new(commands),
            reads: Mutex::new(reads),
            player: Mutex::new(player),
            files: FileJob::default(),
            watcher: Watcher::start(scanner.queue(), timing),
            scanner,
            too_broad,
            passing: Passing::new(store::now_ms()),
            duplicate_searches: AtomicU64::new(0),
        };
        service.rewatch();
        service
    }

    /// Watches the libraries' folders as they now are.
    pub(super) fn rewatch(&self) {
        // A database that no longer reads: the watches stay as they were.
        if let Ok(libraries) = self.index().libraries() {
            self.watcher.set_libraries(&libraries);
        }
    }

    /// The commands' connection. A command that panicked while holding it
    /// left no transaction open (rusqlite rolls back on drop).
    pub(super) fn index(&self) -> MutexGuard<'_, Index> {
        self.index.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The long reads' connection (KAN-103): a read of the whole library
    /// waits for no command, and no command waits for it. Only for what
    /// reads, outside of a command's transaction: what it returns is what
    /// was committed when it started.
    pub(super) fn reads(&self) -> MutexGuard<'_, Index> {
        self.reads.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The built-in player's connection (KAN-103): the track it plays next
    /// is read while a command writes, or the Health reads.
    fn player(&self) -> MutexGuard<'_, Index> {
        self.player.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether no one holds the commands' connection: the tests check a
    /// long work lets it go (KAN-90).
    #[cfg(test)]
    pub(super) fn index_is_free(&self) -> bool {
        self.index.try_lock().is_ok()
    }

    /// Whether no one holds the long reads' connection: a tidying reads the
    /// disk with it let go too (KAN-104).
    #[cfg(test)]
    pub(super) fn reads_is_free(&self) -> bool {
        self.reads.try_lock().is_ok()
    }

    /// The commands' and the long reads' connections held, as a long write
    /// and the Health would: the tests check the player waits for neither
    /// (KAN-103).
    #[cfg(test)]
    pub(crate) fn busy(&self) -> (MutexGuard<'_, Index>, MutexGuard<'_, Index>) {
        (self.index(), self.reads())
    }

    pub(super) fn files(&self) -> &FileJob {
        &self.files
    }

    pub(super) fn scanner(&self) -> &Scanner {
        &self.scanner
    }

    pub(super) fn too_broad(&self) -> &TooBroad {
        &self.too_broad
    }

    pub(super) fn passing(&self) -> &Passing {
        &self.passing
    }

    /// At launch: every library scanned, if the settings say so.
    pub fn scan_on_startup(&self) -> Result<(), LibraryError> {
        let libraries = {
            let index = self.index();
            if !index.settings()?.scan_on_startup {
                return Ok(());
            }
            index.libraries()?
        };
        for library in libraries {
            self.scanner.enqueue(library.id, false);
        }
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<LibraryView>, LibraryError> {
        let counted = {
            let index = self.index();
            let mut counted = Vec::new();
            for library in index.libraries()? {
                let tracks = index.count_under(&library.root)?;
                counted.push((library, tracks));
            }
            counted
        };
        Ok(counted
            .into_iter()
            .map(|(library, tracks)| LibraryView {
                scan: self.scanner.state_of(library.id),
                watcher: self.watcher.state_of(library.id),
                library,
                tracks,
            })
            .collect())
    }

    /// Adds the folder `root` as a library and scans it.
    pub fn add(&self, root: &Path) -> Result<Library, LibraryError> {
        let library = self
            .index()
            .add_library(root, &self.too_broad, store::now_ms())?;
        self.rewatch();
        self.scanner.enqueue(library.id, false);
        Ok(library)
    }

    /// Adds each folder dropped on the window, as `add` does.
    pub fn add_dropped(&self, paths: &[PathBuf]) -> DropReport {
        let mut report = DropReport::default();
        for path in paths {
            match self.add(path) {
                Ok(library) => report.added.push(library),
                Err(error) => report.refused.push(Refused {
                    path: path.display().to_string(),
                    error,
                }),
            }
        }
        report
    }

    pub fn rename(&self, id: LibraryId, name: &str) -> Result<Library, LibraryError> {
        let library = self.index().rename_library(id, name)?;
        self.scanner.changed();
        Ok(library)
    }

    /// Removes the library and its tracks from the index, once its scan
    /// has stopped. No file is touched. Returns how many tracks left.
    pub fn remove(&self, id: LibraryId) -> Result<usize, LibraryError> {
        let removed = self
            .scanner
            .without_scan_of(id, || self.index().remove_library(id))?;
        self.rewatch();
        self.scanner.changed();
        Ok(removed)
    }

    /// Points the library at the folder where its files now are, then
    /// scans it.
    pub fn relocate(&self, id: LibraryId, root: &Path) -> Result<Library, LibraryError> {
        let library = self.scanner.without_scan_of(id, || {
            self.index().relocate_library(id, root, &self.too_broad)
        })?;
        self.rewatch();
        self.scanner.enqueue(id, false);
        Ok(library)
    }

    /// Watches the library's folder, or stops: it is then scanned every 30
    /// minutes. Turned back on, it is scanned once, for what changed
    /// meanwhile.
    pub fn set_watch(&self, id: LibraryId, watch: bool) -> Result<Library, LibraryError> {
        let library = self.index().set_library_watch(id, watch)?;
        self.rewatch();
        if watch {
            self.scanner.enqueue(id, false);
        }
        self.scanner.changed();
        Ok(library)
    }

    /// The files of these tracks, in this order (KAN-45); an id no longer
    /// in the index is refused. Read by batches (KAN-87).
    pub fn track_paths(&self, ids: &[TrackId]) -> Result<Vec<String>, LibraryError> {
        let found: HashMap<TrackId, String> = self
            .index()
            .tracks_by_id(ids)?
            .into_iter()
            .map(|found| (found.id, found.track.path))
            .collect();
        ids.iter()
            .map(|id| found.get(id).cloned().ok_or(LibraryError::TrackNotFound))
            .collect()
    }

    /// Track `id` as the built-in player needs it (KAN-8); none when it
    /// left the index. A file played in passing (KAN-74) comes from memory.
    pub fn playable(&self, id: TrackId) -> Result<Option<Playable>, LibraryError> {
        if Passing::is_passing(id) {
            return Ok(self.passing.playable(id));
        }
        Ok(self.player().track(id)?.map(playable_of))
    }

    /// Tracks `ids` as the built-in player needs them, in this order, none
    /// for one that left the index: the long reads' connection locked once,
    /// and read by batches, to make a queue of 50,000 (KAN-87).
    pub fn playables(&self, ids: &[TrackId]) -> Result<Vec<Option<Playable>>, LibraryError> {
        let indexed: Vec<TrackId> = ids
            .iter()
            .copied()
            .filter(|id| !Passing::is_passing(*id))
            .collect();
        let found: HashMap<TrackId, Playable> = self
            .reads()
            .tracks_by_id(&indexed)?
            .into_iter()
            .map(|found| (found.id, playable_of(found)))
            .collect();
        Ok(ids
            .iter()
            .map(|id| {
                if Passing::is_passing(*id) {
                    self.passing.playable(*id)
                } else {
                    found.get(id).cloned()
                }
            })
            .collect())
    }

    /// The tracks of the built-in player's queue, in its order; one gone
    /// from the index has no title.
    pub fn queue_entries(&self, ids: &[TrackId]) -> Result<Vec<Playable>, LibraryError> {
        Ok(self
            .playables(ids)?
            .into_iter()
            .zip(ids)
            .map(|(found, id)| {
                found.unwrap_or_else(|| Playable {
                    path: PathBuf::new(),
                    id: *id,
                    title: String::new(),
                    artist: None,
                    album: None,
                    duration_ms: None,
                    has_cover: false,
                    skip: Some(Skip::Gone),
                    unreadable: false,
                    gain: audio::gain::Tags::default(),
                    album_key: None,
                    disc: None,
                    number: None,
                })
            })
            .collect())
    }

    pub fn player_choice(&self) -> Result<PlayerChoice, LibraryError> {
        Ok(self.index().player_choice()?)
    }

    pub fn save_player_choice(&self, choice: &PlayerChoice) -> Result<(), LibraryError> {
        Ok(self.index().save_player_choice(choice)?)
    }

    /// Whether the player takes its keys anywhere in Windows (KAN-75).
    pub fn global_keys(&self) -> Result<bool, LibraryError> {
        Ok(self.index().global_keys()?)
    }

    pub fn save_global_keys(&self, on: bool) -> Result<(), LibraryError> {
        Ok(self.index().save_global_keys(on)?)
    }

    pub fn library(&self, id: LibraryId) -> Result<Library, LibraryError> {
        self.index().library(id)?.ok_or(LibraryError::NotFound)
    }

    /// Changes what the library leaves out (KAN-43), once no scan of it
    /// runs: a scan stopped for it is queued again, under the new rules.
    /// Returns what it left out before, and the library.
    fn change_exclusions(
        &self,
        id: LibraryId,
        change: impl FnOnce(&Library) -> Result<Exclusions, LibraryError>,
    ) -> Result<(Exclusions, Library), LibraryError> {
        let busy = self.scanner.state_of(id) != ScanState::Idle;
        let (before, library) = self.scanner.without_scan_of(id, || {
            let mut index = self.index();
            let library = index.library(id)?.ok_or(LibraryError::NotFound)?;
            let exclusions = change(&library)?;
            let changed = index.set_exclusions(id, exclusions, store::now_ms())?;
            Ok::<_, LibraryError>((library.exclusions, changed))
        })?;
        self.rewatch();
        if busy {
            self.scanner.enqueue(id, false);
        }
        self.scanner.changed();
        Ok((before, library))
    }

    /// Leaves `folder` out of the library: its tracks hidden at once, kept a
    /// while in case it is let back. It must be inside the library's folder.
    pub fn exclude_folder(&self, id: LibraryId, folder: &Path) -> Result<Library, LibraryError> {
        let folder = paths::normalize_root(folder).map_err(|e| LibraryError::RootUnavailable {
            root: folder.display().to_string(),
            message: e.to_string(),
        })?;
        self.exclude_sub_folder(id, &folder.to_string_lossy())
    }

    /// `exclude_folder`, for a folder already in its reference form.
    fn exclude_sub_folder(&self, id: LibraryId, folder: &str) -> Result<Library, LibraryError> {
        let (_, library) = self.change_exclusions(id, |library| {
            let sub = exclusions::sub_path(folder, &library.root).ok_or_else(|| {
                LibraryError::NotInLibrary {
                    name: library.name.clone(),
                }
            })?;
            Ok(library.exclusions.with_folder(sub))
        })?;
        Ok(library)
    }

    /// Leaves out the folder of the track `track`, in its library.
    pub fn exclude_track_folder(&self, track: TrackId) -> Result<Library, LibraryError> {
        let (library, folder) = {
            let index = self.index();
            let path = index
                .track(track)?
                .ok_or(LibraryError::TrackNotFound)?
                .track
                .path;
            let library = index
                .libraries()?
                .into_iter()
                .find(|l| paths::is_under(&path, &l.root))
                .ok_or(LibraryError::TrackNotFound)?;
            let folder = Path::new(&path)
                .parent()
                .map_or_else(String::new, |p| p.to_string_lossy().into_owned());
            (library.id, folder)
        };
        // As the index keeps it: already in its reference form.
        self.exclude_sub_folder(library, &folder)
    }

    /// Lets back `folder`, as the library lists it: its tracks shown again,
    /// and the folder read for what changed meanwhile. Nothing for a folder
    /// the library does not leave out.
    pub fn include_folder(&self, id: LibraryId, folder: &str) -> Result<Library, LibraryError> {
        let (before, library) =
            self.change_exclusions(id, |library| Ok(library.exclusions.without_folder(folder)))?;
        // Only a folder the library listed: never a path from elsewhere.
        let let_back: Vec<PathBuf> = before
            .folders
            .iter()
            .filter(|kept| !library.exclusions.folders.contains(kept))
            .map(|kept| Path::new(&library.root).join(kept))
            .collect();
        if !let_back.is_empty() {
            self.scanner.enqueue_folders(id, let_back);
        }
        Ok(library)
    }

    /// The extensions the library leaves out, among the ones Kanade reads;
    /// one let back has the whole folder read again for its files.
    pub fn set_excluded_extensions(
        &self,
        id: LibraryId,
        extensions: Vec<String>,
    ) -> Result<Library, LibraryError> {
        let (before, library) = self.change_exclusions(id, |library| {
            Ok(Exclusions {
                folders: library.exclusions.folders.clone(),
                extensions,
            })
        })?;
        if before
            .extensions
            .iter()
            .any(|e| !library.exclusions.extensions.contains(e))
        {
            self.scanner
                .enqueue_folders(id, vec![PathBuf::from(&library.root)]);
        }
        Ok(library)
    }

    /// Scans the library, reading its online-only files too when
    /// `read_online_only`. `false` when its scan already waits or runs.
    pub fn scan(&self, id: LibraryId, read_online_only: bool) -> Result<bool, LibraryError> {
        if self.index().library(id)?.is_none() {
            return Err(LibraryError::NotFound);
        }
        Ok(self.scanner.enqueue(id, read_online_only))
    }

    pub fn cancel_scan(&self, id: LibraryId) {
        self.scanner.cancel(id);
    }

    pub fn errors(&self, id: LibraryId) -> Result<ScanErrors, LibraryError> {
        let (library, errors) = self.library_and_errors(id)?;
        let total = library.last_scan.map_or(errors.len(), |last| last.errors);
        Ok(ScanErrors {
            omitted: total.saturating_sub(errors.len()),
            errors,
        })
    }

    fn library_and_errors(&self, id: LibraryId) -> Result<(Library, Vec<ScanError>), LibraryError> {
        let index = self.index();
        let library = index.library(id)?.ok_or(LibraryError::NotFound)?;
        let errors = index.scan_errors(id)?;
        Ok((library, errors))
    }

    /// The errors of the last scan as a text file, for Notepad or a message.
    pub fn errors_text(&self, id: LibraryId) -> Result<String, LibraryError> {
        let (library, _) = self.library_and_errors(id)?;
        let ScanErrors { errors, omitted } = self.errors(id)?;
        let mut text = format!(
            "Kanade : erreurs du dernier scan de « {} »\r\nDossier : {}\r\n\r\n",
            library.name, library.root
        );
        for error in &errors {
            // Writing to a String cannot fail.
            let _ = write!(text, "{}\r\n    {}\r\n", error.path, error.message);
        }
        if omitted > 0 {
            let _ = write!(text, "… et {omitted} autres erreurs, non gardées.\r\n");
        } else if errors.is_empty() {
            text.push_str("Aucune erreur.\r\n");
        }
        Ok(text)
    }

    /// A file name for the export: the library's name, without the
    /// characters Windows refuses.
    pub fn export_name(&self, id: LibraryId) -> Result<String, LibraryError> {
        let name = self
            .index()
            .library(id)?
            .ok_or(LibraryError::NotFound)?
            .name;
        let safe: String = name
            .chars()
            .map(|c| {
                if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                    '_'
                } else {
                    c
                }
            })
            .collect();
        Ok(format!("Kanade - erreurs de {safe}.txt"))
    }

    pub fn export_errors(&self, id: LibraryId, to: &Path) -> Result<(), LibraryError> {
        let text = self.errors_text(id)?;
        whole_file::write(to, text.as_bytes(), Over::Replace).map_err(|e| LibraryError::Io {
            message: e.to_string(),
        })
    }

    /// Sets the favourite, the rating, or both, of these tracks (KAN-32).
    pub fn mark(
        &self,
        ids: &[TrackId],
        favorite: Option<bool>,
        rating: Option<u8>,
    ) -> Result<usize, LibraryError> {
        Ok(self.index().mark_tracks(ids, favorite, rating)?)
    }

    pub fn is_favorite(&self, id: TrackId) -> Result<bool, LibraryError> {
        Ok(self.index().is_favorite(id)?)
    }

    pub fn favorite_count(&self) -> Result<u64, LibraryError> {
        Ok(self.index().favorite_count()?)
    }

    /// Writes the favourites and ratings to `to`, in the exchange file.
    pub fn export_marks(&self, to: &Path) -> Result<usize, LibraryError> {
        let marked = self.index().marked_tracks()?;
        let count = marked.len();
        whole_file::write(to, marks::to_file(marked).as_bytes(), Over::Replace).map_err(|e| {
            LibraryError::Io {
                message: e.to_string(),
            }
        })?;
        Ok(count)
    }

    /// Every playlist and folder of playlists (KAN-31), those by rule with
    /// their tracks, and the automatic playlists (KAN-57).
    pub fn playlists(&self) -> Result<Playlists, LibraryError> {
        Ok(self.reads().playlists_at(store::now_ms())?)
    }

    /// What a rule would hold now, for its editor (KAN-57).
    pub fn rule_preview(&self, rule: &Rule) -> Result<RulePreview, LibraryError> {
        Ok(self.reads().rule_preview(rule, store::now_ms())?)
    }

    /// Changes the playlists, all or nothing.
    pub fn edit_playlists(&self, edit: PlaylistEdit) -> Result<EditOutcome, LibraryError> {
        self.index().edit_playlists(edit, store::now_ms())
    }

    pub fn playlist_name(&self, id: PlaylistId) -> Result<String, LibraryError> {
        self.index().playlist_name(id)
    }

    /// Writes playlist `id` to `to`, as a M3U playlist; returns how many
    /// tracks it holds.
    pub fn export_playlist(
        &self,
        id: PlaylistId,
        to: &Path,
        options: ExportOptions,
    ) -> Result<usize, LibraryError> {
        let tracks = self.index().playlist_export(id, store::now_ms())?;
        // As the index writes its paths (real case, long names): the
        // relative ones then go up no further than needed.
        let folder = to.parent().unwrap_or_else(|| Path::new(""));
        let folder = paths::normalize_root(folder).unwrap_or_else(|_| folder.to_path_buf());
        let text = m3u::write(&tracks, &folder, options);
        whole_file::write(to, text.as_bytes(), Over::Replace).map_err(|e| LibraryError::Io {
            message: e.to_string(),
        })?;
        Ok(tracks.len())
    }

    /// Every track of every library, for the list (listing.rs).
    pub fn tracks(&self) -> Result<Vec<TrackRow>, LibraryError> {
        Ok(self.reads().track_rows()?)
    }

    pub fn reveal_target(&self, id: TrackId) -> Result<RevealTarget, LibraryError> {
        self.index().reveal_target(id)
    }

    /// The cover of track `id` as a JPEG, empty when it has none, made from
    /// its tags or its folder and kept in `cache`. The index is free again
    /// before the image is read.
    pub fn cover(
        &self,
        id: TrackId,
        size: CoverSize,
        cache: &Path,
    ) -> Result<Vec<u8>, LibraryError> {
        let source = self.cover_source(id)?;
        Ok(covers::cover(&source, size, cache))
    }

    /// What the covers need of track `id`: of the index, or played in
    /// passing (KAN-74).
    fn cover_source(&self, id: TrackId) -> Result<covers::CoverSource, LibraryError> {
        if Passing::is_passing(id) {
            return self
                .passing
                .cover_source(id)
                .ok_or(LibraryError::TrackNotFound);
        }
        self.index().cover_source(id)
    }

    /// The file of track `id`'s cover in `cache`, for Windows' media
    /// controls (KAN-55); None when it has none.
    pub fn cover_file(&self, id: TrackId, cache: &Path) -> Option<PathBuf> {
        let source = self.cover_source(id).ok()?;
        covers::cover_file(&source, CoverSize::Small, cache)
    }

    /// The lyrics of track `id` (KAN-37): its `.lrc`, and its tags'. The
    /// index is free again before the disk is read.
    pub fn lyrics(&self, id: TrackId) -> Result<TrackLyrics, LibraryError> {
        let path = if Passing::is_passing(id) {
            self.passing.path(id).ok_or(LibraryError::TrackNotFound)?
        } else {
            let indexed = self.index().track(id)?.ok_or(LibraryError::TrackNotFound)?;
            PathBuf::from(indexed.track.path)
        };
        Ok(lyrics::read(&path))
    }

    /// Removes from `cache` the covers no track uses any more; returns how many.
    pub fn purge_covers(&self, cache: &Path) -> Result<usize, LibraryError> {
        let live = self.index().track_stamps()?;
        Ok(covers::purge(cache, &live, SystemTime::now()))
    }

    pub fn track_view(&self) -> Result<Option<TrackView>, LibraryError> {
        Ok(self.index().track_view()?)
    }

    pub fn save_track_view(&self, view: TrackView) -> Result<TrackView, LibraryError> {
        Ok(self.index().save_track_view(view)?)
    }

    pub fn album_view(&self) -> Result<Option<AlbumView>, LibraryError> {
        Ok(self.index().album_view()?)
    }

    pub fn save_album_view(&self, view: AlbumView) -> Result<AlbumView, LibraryError> {
        Ok(self.index().save_album_view(view)?)
    }

    /// The health reports the user chose to ignore (KAN-28).
    pub fn health_ignored(&self) -> Result<Vec<String>, LibraryError> {
        Ok(self.index().health_ignored()?)
    }

    pub fn save_health_ignored(&self, ignored: Vec<String>) -> Result<Vec<String>, LibraryError> {
        Ok(self.index().save_health_ignored(ignored)?)
    }

    /// What the health checks of KAN-47 need beyond the list's rows.
    pub fn health_details(&self) -> Result<HealthDetails, LibraryError> {
        self.reads().health_details()
    }

    /// Of these tracks, those present whose folder holds no cover image
    /// (KAN-28): the interface asks for one track per album without a
    /// picture in its tags. The disk is read off the database's lock.
    pub fn without_folder_cover(&self, ids: &[TrackId]) -> Result<Vec<TrackId>, LibraryError> {
        let sources: Vec<_> = {
            let index = self.index();
            ids.iter()
                .filter_map(|id| index.cover_source(*id).ok())
                .filter(|source| source.present)
                .collect()
        };
        Ok(sources
            .into_iter()
            .filter(|source| !covers::has_folder_image(Path::new(&source.path)))
            .map(|source| TrackId(source.id))
            .collect())
    }

    pub fn appearance(&self) -> Result<Appearance, LibraryError> {
        Ok(self.index().appearance()?)
    }

    pub fn save_appearance(&self, appearance: Appearance) -> Result<Appearance, LibraryError> {
        Ok(self.index().save_appearance(appearance)?)
    }

    pub fn settings(&self) -> Result<Settings, LibraryError> {
        Ok(self.index().settings()?)
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<(), LibraryError> {
        Ok(self.index().save_settings(settings)?)
    }

    /// A copy of the database before an update installs
    /// (`store::backup_before_update`); it returns where.
    pub fn backup_before_update(&self) -> Result<PathBuf, LibraryError> {
        Ok(store::backup_before_update(
            &self.index().conn,
            store::now_ms(),
        )?)
    }

    /// Waits until no scan waits or runs.
    #[cfg(test)]
    pub(crate) fn wait_idle(&self) {
        self.scanner.wait_idle();
    }
}

/// An indexed track as the built-in player needs it (KAN-8).
fn playable_of(found: IndexedTrack) -> Playable {
    let track = found.track;
    let skip = if matches!(found.status, TrackStatus::Missing { .. }) {
        Some(Skip::Gone)
    } else if audio::reads(&track.format) {
        None
    } else {
        Some(Skip::Format)
    };
    let details = &track.details;
    let gain = audio::gain::Tags::read(
        details.replay_gain_track.as_deref(),
        details.replay_gain_track_peak.as_deref(),
        details.replay_gain_album.as_deref(),
        details.replay_gain_album_peak.as_deref(),
    );
    let album_key = audio::gain::album_key(
        track.album.as_deref(),
        track.album_artist.as_deref().or(track.artist.as_deref()),
    );
    Playable {
        title: track.display_title(),
        path: PathBuf::from(track.path),
        id: found.id,
        artist: track.artist,
        album: track.album,
        duration_ms: track.duration_ms,
        has_cover: track.has_cover,
        skip,
        unreadable: matches!(found.status, TrackStatus::Unreadable { .. }),
        gain,
        album_key,
        disc: track.disc_number,
        number: track.track_number,
    }
}

/// The built-in player's library (KAN-8): the tracks of the index, and what
/// it keeps between two launches in the settings. A database that no
/// longer reads costs only that.
impl audio::Library for std::sync::Arc<LibraryService> {
    fn playable(&self, id: TrackId) -> Option<Playable> {
        LibraryService::playable(self, id).ok().flatten()
    }

    fn remember(&self, moment: &Moment, queue: Option<&Queue>) {
        let _ = self.index().save_player(moment, queue);
    }

    /// The files played in passing (KAN-74) are not kept from a launch to
    /// the next: their identifiers would name nothing, or another file.
    fn recall(&self) -> Option<Memory> {
        let mut memory = self.player().player_memory().ok().flatten()?;
        if memory.queue.retain(|id| !Passing::is_passing(id)) {
            memory.moment.position_ms = 0;
        }
        Some(memory)
    }

    fn more_like(&self, last: TrackId, queued: &[TrackId]) -> Vec<TrackId> {
        LibraryService::more_like(self, last, queued, ENDLESS_BATCH, true).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::Ordering;
    use std::time::Duration;

    use std::fs;

    use super::*;
    use crate::library::libraries::ScanOutcome;
    use crate::library::scanner::Recorder;
    use crate::library::track::tests::{FIXTURES, tagged_copy};

    struct Setup {
        service: LibraryService,
        events: Recorder,
        /// Last: the fields go in their order, and Windows removes no
        /// folder whose files the service still has open.
        dir: tempfile::TempDir,
    }

    fn setup() -> Setup {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        let events = Recorder::default();
        let service = LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            events.clone(),
            TooBroad::default(),
        );
        Setup {
            dir,
            service,
            events,
        }
    }

    /// A folder of music under the test folder.
    fn music(s: &Setup, name: &str) -> PathBuf {
        let root = s.dir.path().join(name);
        fs::create_dir(&root).unwrap();
        for (file, _) in FIXTURES {
            tagged_copy(file, &root.join(file), file);
        }
        root
    }

    #[test]
    fn an_added_library_is_scanned_and_listed() {
        let s = setup();
        let library = s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        let list = s.service.list().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].library.id, library.id);
        assert_eq!(list[0].tracks, FIXTURES.len());
        assert_eq!(list[0].scan, ScanState::Idle);
        assert_eq!(
            list[0].library.last_scan.as_ref().unwrap().outcome,
            ScanOutcome::Done
        );
        // The interface reads one object per library.
        let json = serde_json::to_value(&list[0]).unwrap();
        assert_eq!(json["name"], "Musique");
        assert_eq!(json["tracks"], FIXTURES.len());
        assert_eq!(json["scan"]["state"], "idle");
    }

    #[test]
    fn a_cover_is_made_once_and_purged_when_its_track_changes() {
        let s = setup();
        s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        let cache = s.dir.path().join("covers");
        let id = TrackId(s.service.tracks().unwrap()[0].0);

        let jpeg = s.service.cover(id, CoverSize::Small, &cache).unwrap();
        assert_eq!(&jpeg[..2], [0xFF, 0xD8]);
        assert_eq!(fs::read_dir(&cache).unwrap().count(), 1);
        assert_eq!(
            s.service.cover(TrackId(9999), CoverSize::Small, &cache),
            Err(LibraryError::TrackNotFound)
        );
        // The same file, for Windows' media controls (KAN-55).
        let file = s.service.cover_file(id, &cache).unwrap();
        assert_eq!(fs::read(&file).unwrap(), jpeg);
        assert_eq!(s.service.cover_file(TrackId(9999), &cache), None);

        // In use: kept. A cover of a track version no longer indexed: removed.
        assert_eq!(s.service.purge_covers(&cache).unwrap(), 0);
        fs::write(cache.join(format!("t{}-1-small.jpg", id.0)), b"old").unwrap();
        assert_eq!(s.service.purge_covers(&cache).unwrap(), 1);
        assert_eq!(fs::read_dir(&cache).unwrap().count(), 1);
    }

    #[test]
    fn the_state_survives_a_restart() {
        let s = setup();
        let library = s.service.add(&music(&s, "Musique")).unwrap();
        s.service.rename(library.id, "Ma musique").unwrap();
        s.service
            .save_settings(&Settings {
                scan_on_startup: false,
                ..Settings::default()
            })
            .unwrap();
        s.service.wait_idle();
        let before = s.service.list().unwrap();
        drop(s.service);

        let data = s.dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        let service = LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            Recorder::default(),
            TooBroad::default(),
        );
        service.scan_on_startup().unwrap();
        // Scanning at launch is off: the library is listed as it was.
        assert_eq!(service.list().unwrap(), before);
        assert!(!service.settings().unwrap().scan_on_startup);
    }

    #[test]
    fn every_library_is_scanned_at_launch_by_default() {
        let s = setup();
        let first = s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        tagged_copy(
            "tone.mp3",
            &s.dir.path().join("Musique").join("new.mp3"),
            "New",
        );
        let changes = s.events.changes.load(Ordering::Relaxed);
        s.service.scan_on_startup().unwrap();
        s.service.wait_idle();
        assert!(s.events.changes.load(Ordering::Relaxed) > changes);
        let list = s.service.list().unwrap();
        assert_eq!(list[0].library.id, first.id);
        assert_eq!(list[0].tracks, FIXTURES.len() + 1);
    }

    #[test]
    fn a_removed_library_takes_its_tracks_and_leaves_the_files() {
        let s = setup();
        let root = music(&s, "Musique");
        let library = s.service.add(&root).unwrap();
        s.service.wait_idle();
        assert_eq!(s.service.remove(library.id).unwrap(), FIXTURES.len());
        assert!(s.service.list().unwrap().is_empty());
        assert_eq!(fs::read_dir(&root).unwrap().count(), FIXTURES.len());
        assert_eq!(
            s.service.remove(library.id).unwrap_err(),
            LibraryError::NotFound
        );
        // Added again: one library, scanned again.
        s.service.add(&root).unwrap();
        s.service.wait_idle();
        assert_eq!(s.service.list().unwrap()[0].tracks, FIXTURES.len());
    }

    #[test]
    fn a_rescan_and_a_cancel_go_through_the_scanner() {
        let s = setup();
        let library = s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        assert!(s.service.scan(library.id, true).unwrap());
        s.service.cancel_scan(library.id);
        s.service.wait_idle();
        assert_eq!(
            s.service.scan(LibraryId(99), false).unwrap_err(),
            LibraryError::NotFound
        );
    }

    #[test]
    fn a_relocated_library_is_scanned_where_it_now_is() {
        let s = setup();
        let old = music(&s, "E");
        let library = s.service.add(&old).unwrap();
        s.service.wait_idle();
        let new = s.dir.path().join("F");
        fs::rename(&old, &new).unwrap();
        let moved = s.service.relocate(library.id, &new).unwrap();
        s.service.wait_idle();
        let list = s.service.list().unwrap();
        assert_eq!(list[0].library.root, moved.root);
        let last = list[0].library.last_scan.clone().unwrap();
        assert_eq!((last.unchanged, last.added), (FIXTURES.len(), 0));
    }

    #[test]
    fn dropped_folders_are_added_and_the_rest_refused_with_a_reason() {
        let s = setup();
        let root = music(&s, "Musique");
        let file = root.join("tone.mp3");
        let report = s.service.add_dropped(&[root.clone(), file.clone(), root]);
        assert_eq!(report.added.len(), 1);
        assert_eq!(report.refused.len(), 2);
        assert!(matches!(
            report.refused[0].error,
            LibraryError::NotAFolder { .. }
        ));
        assert!(matches!(
            report.refused[1].error,
            LibraryError::AlreadyAdded { .. }
        ));
        s.service.wait_idle();

        let none = DropReport::refused(&[file], &LibraryError::NotFound);
        assert_eq!(none.refused.len(), 1);
        assert!(none.added.is_empty());
    }

    /// KAN-109: an export cut short (a full disk, a key pulled out) leaves
    /// the file chosen over as it was, and nothing beside it.
    #[test]
    fn an_export_cut_short_leaves_the_file_before() {
        use crate::library::m3u::ExportOptions;
        use crate::library::playlists::PlaylistEdit;
        use crate::library::whole_file;

        let s = setup();
        let library = s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        let tracks: Vec<TrackId> = s
            .service
            .tracks()
            .unwrap()
            .iter()
            .map(|t| TrackId(t.0))
            .collect();
        let count = tracks.len();
        s.service
            .edit_playlists(PlaylistEdit::Create {
                name: "Matin".to_owned(),
                folder: None,
                tracks,
            })
            .unwrap();
        let list = s.service.playlists().unwrap().playlists[0].id;
        let out = s.dir.path().join("exports");
        fs::create_dir(&out).unwrap();
        let before = |name: &str| {
            let path = out.join(name);
            fs::write(&path, "before").unwrap();
            path
        };
        let files = [
            before("Kanade.json"),
            before("notes.json"),
            before("erreurs.txt"),
            before("Matin.m3u8"),
            before("résumé.txt"),
        ];
        let options = ExportOptions {
            relative: true,
            slash: false,
        };
        let refused = |done: Result<(), LibraryError>| {
            assert!(matches!(done, Err(LibraryError::Io { .. })), "{done:?}");
        };
        whole_file::cut_short(|| {
            refused(s.service.export_backup(&files[0], "test").map(|_| ()));
            refused(s.service.export_marks(&files[1]).map(|_| ()));
            refused(s.service.export_errors(library.id, &files[2]));
            refused(
                s.service
                    .export_playlist(list, &files[3], options)
                    .map(|_| ()),
            );
            refused(crate::summary::write(&files[4], b"stats"));
        });
        for file in &files {
            assert_eq!(fs::read_to_string(file).unwrap(), "before", "{file:?}");
        }
        assert_eq!(fs::read_dir(&out).unwrap().count(), files.len());
        // Whole once the disk takes it.
        assert_eq!(
            s.service.export_playlist(list, &files[3], options),
            Ok(count)
        );
        assert!(
            fs::read_to_string(&files[3])
                .unwrap()
                .starts_with("#EXTM3U")
        );
    }

    #[test]
    fn the_errors_of_the_last_scan_are_listed_and_exported() {
        let s = setup();
        let root = music(&s, "Musique");
        fs::write(root.join("broken.flac"), b"not audio").unwrap();
        let library = s.service.add(&root).unwrap();
        s.service.wait_idle();

        let errors = s.service.errors(library.id).unwrap();
        assert_eq!(errors.errors.len(), 1);
        assert_eq!(errors.omitted, 0);
        assert!(errors.errors[0].path.ends_with("broken.flac"));

        s.service.rename(library.id, "Rock / Pop: 80's?").unwrap();
        let name = s.service.export_name(library.id).unwrap();
        assert_eq!(name, "Kanade - erreurs de Rock _ Pop_ 80's_.txt");
        let to = s.dir.path().join(&name);
        s.service.export_errors(library.id, &to).unwrap();
        let text = fs::read_to_string(&to).unwrap();
        assert!(text.starts_with("Kanade : erreurs du dernier scan de « Rock / Pop: 80's? »"));
        assert!(text.contains("broken.flac\r\n    "), "{text}");

        // A folder that cannot be written to: the error says why.
        assert!(matches!(
            s.service
                .export_errors(library.id, &s.dir.path().join("missing").join("x.txt")),
            Err(LibraryError::Io { .. })
        ));
        assert_eq!(
            s.service.errors(LibraryId(99)).unwrap_err(),
            LibraryError::NotFound
        );
        assert_eq!(
            s.service.export_name(LibraryId(99)).unwrap_err(),
            LibraryError::NotFound
        );
    }

    #[test]
    fn the_export_says_when_errors_were_only_counted_or_none() {
        let s = setup();
        let library = s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        assert!(
            s.service
                .errors_text(library.id)
                .unwrap()
                .ends_with("Aucune erreur.\r\n")
        );

        let mut last = s.service.list().unwrap()[0]
            .library
            .last_scan
            .clone()
            .unwrap();
        last.errors = 1500;
        let kept: Vec<ScanError> = (0..1000)
            .map(|i| ScanError {
                path: format!("{i}.mp3"),
                message: "damaged".into(),
            })
            .collect();
        s.service
            .index()
            .record_scan(library.id, &last, Some(&kept))
            .unwrap();
        assert_eq!(s.service.errors(library.id).unwrap().omitted, 500);
        assert!(
            s.service
                .errors_text(library.id)
                .unwrap()
                .ends_with("… et 500 autres erreurs, non gardées.\r\n")
        );
    }

    /// KAN-27, as the ticket checks it: an album of 200 files copied into a
    /// watched library comes as one update; its folder renamed, its tracks
    /// keep their ids. With Kanade's own calm (2 s): a copy on a busy runner,
    /// other tests writing beside it, can pause longer than a shorter one.
    #[test]
    fn a_watched_library_follows_a_copied_album_then_its_renamed_folder() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        let events = Recorder::default();
        let service = LibraryService::with_timing(
            store::connect(opened.index, &data).unwrap(),
            events.clone(),
            TooBroad::default(),
            Timing {
                fallback: Duration::from_secs(3600),
                ..Timing::default()
            },
        );
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        let library = service.add(&music).unwrap();
        service.wait_idle();
        assert_eq!(service.list().unwrap()[0].watcher, WatchState::Watching);

        // Prepared aside, each with a title of its own, then copied in.
        let staging = dir.path().join("Copie");
        fs::create_dir(&staging).unwrap();
        for i in 0..200 {
            tagged_copy(
                "tone.mp3",
                &staging.join(format!("{i:03}.mp3")),
                &format!("Piste {i}"),
            );
        }
        let album = Path::new(&library.root).join("Album");
        fs::create_dir(&album).unwrap();
        for i in 0..200 {
            let name = format!("{i:03}.mp3");
            fs::copy(staging.join(&name), album.join(&name)).unwrap();
        }
        let wait = |count: usize| {
            let end = std::time::Instant::now() + Duration::from_secs(20);
            while events.updates.lock().unwrap().len() < count && std::time::Instant::now() < end {
                std::thread::sleep(Duration::from_millis(50));
            }
            service.wait_idle();
        };
        wait(1);
        std::thread::sleep(Duration::from_secs(1));
        let updates = events.updates.lock().unwrap().clone();
        assert_eq!(updates.len(), 1, "{updates:?}");
        assert_eq!(updates[0].1.added, 200);
        let ids = |folder: &Path| -> Vec<(String, TrackId)> {
            let mut ids: Vec<_> = service
                .index()
                .known_under(folder)
                .unwrap()
                .into_values()
                .map(|k| {
                    (
                        Path::new(&k.path)
                            .file_name()
                            .unwrap()
                            .to_string_lossy()
                            .into_owned(),
                        k.id,
                    )
                })
                .collect();
            ids.sort();
            ids
        };
        let before = ids(&album);
        assert_eq!(before.len(), 200);

        let renamed = Path::new(&library.root).join("Album (2020)");
        fs::rename(&album, &renamed).unwrap();
        wait(2);
        assert_eq!(ids(&renamed), before);
        assert!(ids(&album).is_empty());
        let moved = &events.updates.lock().unwrap()[1].1;
        assert_eq!((moved.added, moved.updated), (0, 200));
    }

    /// KAN-32: a favourite and a rating stay with the track when its file
    /// is renamed and moved to another folder.
    #[test]
    fn marks_follow_a_file_renamed_and_moved() {
        let s = setup();
        let root = music(&s, "Musique");
        let library = s.service.add(&root).unwrap();
        s.service.wait_idle();
        let row = s.service.tracks().unwrap()[0].clone();
        s.service
            .mark(&[TrackId(row.0)], Some(true), Some(5))
            .unwrap();
        let elsewhere = Path::new(&library.root).join("Rangé");
        fs::create_dir(&elsewhere).unwrap();
        let extension = Path::new(&row.4).extension().unwrap().to_string_lossy();
        fs::rename(&row.4, elsewhere.join(format!("renommé.{extension}"))).unwrap();
        s.service.scan(library.id, false).unwrap();
        s.service.wait_idle();
        let moved = s
            .service
            .tracks()
            .unwrap()
            .into_iter()
            .find(|r| r.0 == row.0)
            .unwrap();
        assert!(moved.4.contains("Rangé"), "{}", moved.4);
        assert_eq!((moved.21, moved.22), (true, 5));
    }

    /// KAN-43: a folder left out hides its tracks at once; let back, they
    /// return with their ids and marks. An extension works the same way.
    #[test]
    fn a_folder_left_out_hides_its_tracks_until_it_is_let_back() {
        let s = setup();
        let root = music(&s, "Musique");
        let podcasts = root.join("Podcasts");
        fs::create_dir(&podcasts).unwrap();
        tagged_copy("tone.mp3", &podcasts.join("épisode.mp3"), "Épisode");
        let library = s.service.add(&root).unwrap();
        s.service.wait_idle();
        let episode = s
            .service
            .tracks()
            .unwrap()
            .into_iter()
            .find(|r| r.4.contains("Podcasts"))
            .unwrap();
        s.service
            .mark(&[TrackId(episode.0)], Some(true), None)
            .unwrap();

        let left = s.service.exclude_folder(library.id, &podcasts).unwrap();
        assert_eq!(left.exclusions.folders, vec!["Podcasts"]);
        let shown = |s: &Setup| s.service.tracks().unwrap();
        assert_eq!(shown(&s).len(), FIXTURES.len());
        assert_eq!(s.service.list().unwrap()[0].tracks, FIXTURES.len());
        // A scan neither walks it nor takes its track for missing.
        s.service.scan(library.id, false).unwrap();
        s.service.wait_idle();
        assert_eq!(shown(&s).len(), FIXTURES.len());
        let last = s.service.list().unwrap()[0].library.last_scan.clone();
        assert_eq!(last.unwrap().missing, 0);

        // Not a folder of the library, or one gone: refused, as an unknown
        // library is.
        assert_eq!(
            s.service.exclude_folder(library.id, &root).unwrap_err(),
            LibraryError::NotInLibrary {
                name: "Musique".into()
            }
        );
        assert!(matches!(
            s.service
                .exclude_folder(library.id, &root.join("Absent"))
                .unwrap_err(),
            LibraryError::RootUnavailable { .. }
        ));
        assert_eq!(
            s.service
                .exclude_folder(LibraryId(99), &podcasts)
                .unwrap_err(),
            LibraryError::NotFound
        );

        let back = s.service.include_folder(library.id, "podcasts").unwrap();
        assert!(back.exclusions.folders.is_empty());
        s.service.wait_idle();
        let again = shown(&s);
        let found = again.iter().find(|r| r.0 == episode.0).unwrap();
        assert_eq!((found.21, again.len()), (true, FIXTURES.len() + 1));
        // A folder it does not leave out: nothing to do.
        assert_eq!(s.service.include_folder(library.id, "Autre").unwrap(), back);

        // By extension, then back.
        let wav = s
            .service
            .set_excluded_extensions(library.id, vec!["WAV".into()])
            .unwrap();
        assert_eq!(wav.exclusions.extensions, vec!["wav"]);
        assert!(shown(&s).iter().all(|r| !r.4.ends_with(".wav")));
        s.service
            .set_excluded_extensions(library.id, Vec::new())
            .unwrap();
        s.service.wait_idle();
        assert_eq!(shown(&s).len(), FIXTURES.len() + 1);
    }

    /// From the list's menu: the folder of a track; one at the root of its
    /// library cannot be, and a track unknown is refused.
    #[test]
    fn the_folder_of_a_track_is_left_out_from_the_list() {
        let s = setup();
        let root = music(&s, "Musique");
        let album = root.join("Album");
        fs::create_dir(&album).unwrap();
        tagged_copy("tone.flac", &album.join("01.flac"), "Un");
        s.service.add(&root).unwrap();
        s.service.wait_idle();
        let rows = s.service.tracks().unwrap();
        let in_album = rows.iter().find(|r| r.4.contains("Album")).unwrap();
        let at_root = rows.iter().find(|r| !r.4.contains("Album")).unwrap();

        assert!(matches!(
            s.service.exclude_track_folder(TrackId(at_root.0)),
            Err(LibraryError::NotInLibrary { .. })
        ));
        let left = s.service.exclude_track_folder(TrackId(in_album.0)).unwrap();
        assert_eq!(left.exclusions.folders, vec!["Album"]);
        assert_eq!(s.service.tracks().unwrap().len(), FIXTURES.len());
        assert_eq!(
            s.service.exclude_track_folder(TrackId(9999)).unwrap_err(),
            LibraryError::TrackNotFound
        );
    }

    /// A scan running while a folder is left out is stopped, then queued
    /// again under the new rules.
    #[test]
    fn a_scan_stopped_by_an_exclusion_is_queued_again() {
        let s = setup();
        let root = music(&s, "Musique");
        let podcasts = root.join("Podcasts");
        fs::create_dir(&podcasts).unwrap();
        let library = s.service.add(&root).unwrap();
        s.service.wait_idle();
        s.service.scan(library.id, false).unwrap();
        s.service.exclude_folder(library.id, &podcasts).unwrap();
        s.service.wait_idle();
        let last = s.service.list().unwrap()[0].library.last_scan.clone();
        assert_eq!(last.unwrap().outcome, crate::library::ScanOutcome::Done);
    }

    #[test]
    fn tells_the_tracks_whose_folder_holds_no_cover_image() {
        let s = setup();
        let root = music(&s, "Musique");
        let library = s.service.add(&root).unwrap();
        s.service.wait_idle();
        let ids: Vec<TrackId> = s
            .service
            .tracks()
            .unwrap()
            .iter()
            .map(|r| TrackId(r.0))
            .collect();
        let first = ids[0];
        assert_eq!(
            s.service
                .without_folder_cover(&[first, TrackId(9999)])
                .unwrap(),
            vec![first],
            "an unknown id is left out"
        );
        fs::write(Path::new(&library.root).join("Folder.JPG"), b"jpeg").unwrap();
        assert!(s.service.without_folder_cover(&[first]).unwrap().is_empty());

        // A track gone from the disk: nothing to say about its folder.
        let gone = s.service.index().cover_source(first).unwrap().path;
        fs::remove_file(&gone).unwrap();
        fs::remove_file(Path::new(&library.root).join("Folder.JPG")).unwrap();
        s.service.scan(library.id, false).unwrap();
        s.service.wait_idle();
        assert!(s.service.without_folder_cover(&[first]).unwrap().is_empty());
    }

    #[test]
    fn a_library_turned_off_is_no_longer_watched_and_back_on_is_scanned() {
        let s = setup();
        let library = s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        let off = s.service.set_watch(library.id, false).unwrap();
        assert!(!off.watch);
        assert_eq!(s.service.list().unwrap()[0].watcher, WatchState::Off);
        s.service.set_watch(library.id, true).unwrap();
        s.service.wait_idle();
        let view = &s.service.list().unwrap()[0];
        assert_eq!(view.watcher, WatchState::Watching);
        assert_eq!(
            view.library.last_scan.as_ref().unwrap().unchanged,
            FIXTURES.len()
        );
        assert_eq!(
            s.service.set_watch(LibraryId(99), true).unwrap_err(),
            LibraryError::NotFound
        );
    }

    /// KAN-74: a file played in passing has its cover, its lyrics and its
    /// line in the queue as a track of the index; neither listens nor a
    /// place in the queue at the next launch.
    #[test]
    fn a_file_played_in_passing_is_heard_but_not_kept() {
        use crate::audio::Heard;
        use crate::audio::Library as _;
        use crate::audio::queue::{Queue, Shuffler};
        use crate::library::lyrics::Found;

        let s = setup();
        s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        let indexed = TrackId(s.service.tracks().unwrap()[0].0);
        let outside = s.dir.path().join("Ailleurs");
        fs::create_dir(&outside).unwrap();
        let file = outside.join("tone.mp3");
        tagged_copy("tone.mp3", &file, "De passage");
        fs::write(outside.join("tone.lrc"), "[00:00.00]La").unwrap();
        let passing = s.service.find_handed(&[file], true).ids()[0];
        assert!(Passing::is_passing(passing));

        let entries = s.service.queue_entries(&[passing, TrackId(-1)]).unwrap();
        assert_eq!(entries[0].title, "De passage");
        assert_eq!(entries[1].skip, Some(Skip::Gone));
        // KAN-87: read by batches, in the order asked, a track as often as
        // it is asked, as each one alone.
        let all: Vec<TrackId> = s
            .service
            .tracks()
            .unwrap()
            .iter()
            .rev()
            .map(|row| TrackId(row.0))
            .collect();
        let asked = [&all[..], &[passing, TrackId(999_999), all[0]]].concat();
        let read = s.service.playables(&asked).unwrap();
        for (id, found) in asked.iter().zip(&read) {
            assert_eq!(*found, s.service.playable(*id).unwrap(), "{id:?}");
        }
        assert_eq!(read[all.len() + 1], None);
        assert_eq!(read.last().unwrap().as_ref().unwrap().id, all[0]);
        assert_eq!(
            s.service.track_paths(&[all[1], all[0]]).unwrap(),
            [&all[1], &all[0]].map(|id| s.service.index().track(*id).unwrap().unwrap().track.path)
        );
        assert_eq!(
            s.service.track_paths(&[all[0], TrackId(999_999)]),
            Err(LibraryError::TrackNotFound)
        );
        let cache = s.dir.path().join("covers");
        let jpeg = s.service.cover(passing, CoverSize::Small, &cache).unwrap();
        assert_eq!(&jpeg[..2], [0xFF, 0xD8]);
        assert!(s.service.cover_file(passing, &cache).is_some());
        assert!(matches!(
            s.service.lyrics(passing).unwrap().lrc,
            Found::Text { .. }
        ));
        for unknown in [
            s.service.lyrics(TrackId(-1)).map(|_| ()),
            s.service
                .cover(TrackId(-1), CoverSize::Small, &cache)
                .map(|_| ()),
        ] {
            assert_eq!(unknown, Err(LibraryError::TrackNotFound));
        }
        // Heard: neither a play nor a pass counted.
        for heard in [
            Heard::Played(passing),
            Heard::Skipped(passing),
            Heard::Half(passing),
        ] {
            assert_eq!(s.service.hear(heard, store::now_ms()).unwrap(), None);
        }

        // The next launch: gone from the queue. Playing, it leaves its place
        // to the track after it, from its start.
        let service = std::sync::Arc::new(s.service);
        for (start, position_ms) in [(1, 0), (0, 4_000)] {
            let mut queue = Queue::default();
            queue.replace(vec![indexed, passing], start, &mut Shuffler::new(1));
            service.remember(
                &Moment {
                    position_ms: 4_000,
                    ..Moment::default()
                },
                Some(&queue),
            );
            let recalled = service.recall().unwrap();
            assert_eq!(recalled.queue.tracks(), [indexed]);
            assert_eq!(recalled.moment.position_ms, position_ms);
        }
    }

    /// Answered within 5 s on a thread of its own, or the test fails: a
    /// work that waits for a connection held never answers.
    fn answers(what: &str, work: impl FnOnce() + Send + 'static) {
        let (done, heard) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            work();
            let _ = done.send(());
        });
        assert!(
            heard.recv_timeout(Duration::from_secs(5)).is_ok(),
            "{what} waited"
        );
    }

    /// KAN-103: the built-in player reads its tracks while a command writes
    /// and a long read reads; the long reads wait for no command, nor a
    /// command for them; and what a command wrote, a long read sees.
    #[test]
    fn the_player_and_the_long_reads_wait_for_no_command() {
        use std::sync::Arc;

        use crate::library::playlists::PlaylistEdit;

        let s = setup();
        s.service.add(&music(&s, "Musique")).unwrap();
        s.service.wait_idle();
        let service = Arc::new(s.service);
        let id = TrackId(service.tracks().unwrap()[0].0);
        let player = |service: &Arc<LibraryService>| {
            let service = Arc::clone(service);
            move || assert!(audio::Library::playable(&service, id).is_some())
        };

        // A command writing, as a backup imported would.
        let writing = service.index();
        answers("the player", player(&service));
        let reads = Arc::clone(&service);
        answers("the long reads", move || {
            assert!(!reads.tracks().unwrap().is_empty());
            reads.health_details().unwrap();
            reads.playlists().unwrap();
            reads.listening_history().unwrap();
            reads.find_duplicates().unwrap();
            assert!(reads.playables(&[id]).unwrap()[0].is_some());
        });
        drop(writing);

        // The Health reading.
        let reading = service.reads();
        answers("the player", player(&service));
        let commands = Arc::clone(&service);
        answers("a command", move || {
            commands.settings().unwrap();
        });
        drop(reading);

        // Written by a command, read at once by a long read.
        service
            .edit_playlists(PlaylistEdit::Create {
                name: "Matin".to_owned(),
                folder: None,
                tracks: vec![id],
            })
            .unwrap();
        let lists = service.playlists().unwrap().playlists;
        assert_eq!(lists.len(), 1);
        assert_eq!(
            (lists[0].name.as_str(), &lists[0].tracks[..]),
            ("Matin", &[id][..])
        );
    }

    /// How long the built-in player waits for a track while the Health
    /// reads the whole library (KAN-103), every track with a cover and a
    /// template that moves them all: 1,000 tracks in the tests, 50,000 to
    /// measure, in release:
    /// `$env:KANADE_WAIT_ROWS=50000; cargo test --release --lib player_wait_cost -- --nocapture`.
    #[test]
    fn player_wait_cost() {
        use std::sync::Arc;
        use std::sync::atomic::AtomicBool;
        use std::time::Instant;

        use crate::library::index::Changes;

        let count: usize = std::env::var("KANADE_WAIT_ROWS").map_or(1_000, |n| n.parse().unwrap());
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let root = dir.path().join("Musique");
        fs::create_dir(&root).unwrap();
        let opened = store::open(&data, store::now_ms()).unwrap();
        let service = Arc::new(LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            Recorder::default(),
            TooBroad::default(),
        ));
        {
            let mut index = service.index();
            index.add_library(&root, &TooBroad::default(), 1).unwrap();
            let root = paths::normalize_root(&root).unwrap();
            let tracks = (0..count)
                .map(|i| {
                    let path =
                        root.join(format!("Artiste {}\\Album {}\\{i}.flac", i / 500, i / 12));
                    let mut t = crate::library::Track::bare(
                        path.to_string_lossy().into_owned(),
                        crate::library::FileStamp {
                            size: 30_000_000,
                            modified_ms: 1,
                        },
                    );
                    t.title = Some(format!("Titre {i}"));
                    t.artist = Some(format!("Artiste {}", i / 500));
                    t.album = Some(format!("Album {}", i / 12));
                    t.details.cover = Some(crate::library::track::CoverInfo {
                        width: Some(600),
                        height: Some(600),
                        bytes: 80_000,
                        hash: u64::try_from(i / 12).unwrap(),
                    });
                    t
                })
                .collect();
            index
                .apply(&Changes {
                    insert: tracks,
                    added_ms: 1,
                    ..Changes::default()
                })
                .unwrap();
            index.save_tidy_template("{artiste}\\{titre}").unwrap();
        }
        let id = TrackId(service.tracks().unwrap()[0].0);

        // The Health three times on a thread, the player asking a track
        // every 5 ms meanwhile.
        let done = Arc::new(AtomicBool::new(false));
        let health = std::thread::spawn({
            let service = Arc::clone(&service);
            let done = Arc::clone(&done);
            move || {
                let start = Instant::now();
                for _ in 0..3 {
                    service.health_details().unwrap();
                }
                done.store(true, Ordering::SeqCst);
                start.elapsed() / 3
            }
        });
        let mut waits = Vec::new();
        while !done.load(Ordering::SeqCst) {
            let start = Instant::now();
            assert!(audio::Library::playable(&service, id).is_some());
            waits.push(start.elapsed());
            std::thread::sleep(Duration::from_millis(5));
        }
        let health = health.join().unwrap();
        let longest = waits.iter().max().copied().unwrap_or_default();
        eprintln!(
            "WAIT {count} tracks: the Health in {health:?}, a track for the player in {longest:?} at most ({} asked)",
            waits.len()
        );
    }
}
