//! Scanning a folder into the index: only new or changed files are read
//! again, moved files keep their track, and files gone or unreadable stay
//! marked for a while before they leave the index.

use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Receiver;
use walkdir::WalkDir;

use super::exclusions::Excluded;
use super::fingerprint::{self, Print};
use super::index::{Candidate, Changes, Index, Known, TrackId, TrackStatus};
use super::naming::TemplateError;
use super::paths;
use super::readers::{AHEAD, Read, Readers};
use super::rules::RuleProblem;
use super::tag_write::TagField;
use super::track::{FileStamp, READ_VERSION, ReadError, ReadErrorKind, Track, is_audio_file};
use crate::online::NetError;
use crate::store::{self, StoreError};

/// Changes written to the index per transaction, so a long first scan saves
/// its progress as it goes.
const BATCH_SIZE: usize = 500;

/// How long a missing or unreadable track stays in the index, marked, before
/// a scan removes it: time to tidy folders up, plug a drive back in, or let
/// a sync finish (chosen on 24/11/2026).
pub const KEEP_GONE_MS: i64 = 30 * 24 * 60 * 60 * 1000;

/// Errors kept in a report: a folder of thousands of broken files would
/// otherwise fill the memory and the screen. The others are only counted.
pub const MAX_ERRORS_KEPT: usize = 1000;

/// What a scan did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct ScanReport {
    pub added: usize,
    /// Changed files read again, and marked tracks back to normal.
    pub updated: usize,
    /// Files found at a new path, recognised as an indexed track.
    pub moved: usize,
    /// Files not read again: unchanged, or damaged and unchanged.
    pub unchanged: usize,
    /// Files that could not be read this time. A damaged one is indexed as
    /// unreadable and not read again until it changes; a locked one is
    /// tried again at the next scan.
    pub unreadable: usize,
    /// Of them, those the index now says unreadable, or for another reason:
    /// not a new locked file, which it leaves out (KAN-102).
    pub marked: usize,
    /// Tracks whose file disappeared; kept for `KEEP_GONE_MS`.
    pub missing: usize,
    /// Tracks that left the index, missing or unreadable for too long.
    pub removed: usize,
    /// Files or folders that could not be read, the first `MAX_ERRORS_KEPT`.
    pub errors: Vec<ScanError>,
    /// Errors beyond `MAX_ERRORS_KEPT`, counted only.
    pub errors_omitted: usize,
    /// Files kept online only (OneDrive, Google Drive...): not read, since
    /// reading would download them, unless the user asked for it
    /// (`ScanControl::read_online_only`).
    pub online_only: usize,
    /// Unchanged files read again once, for what a newer Kanade reads of
    /// them (KAN-26).
    pub reread: usize,
    /// Indexed tracks whose `.lrc` came or went (KAN-37).
    pub lyrics: usize,
    /// The scan was stopped before the end: what it read is written, and no
    /// track was marked missing, since not every folder was walked.
    pub cancelled: bool,
}

impl ScanReport {
    fn error(&mut self, path: String, message: String) {
        if self.errors.len() < MAX_ERRORS_KEPT {
            self.errors.push(ScanError { path, message });
        } else {
            self.errors_omitted += 1;
        }
    }

    /// Every error, kept or only counted.
    pub fn error_count(&self) -> usize {
        self.errors.len() + self.errors_omitted
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ScanError {
    pub path: String,
    pub message: String,
}

/// Where a running scan stands, for the interface.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    /// Audio files met so far, once settled: those being read come later.
    pub seen: usize,
    pub added: usize,
    /// Files read again, and moved files.
    pub updated: usize,
    /// Tracks marked missing or gone from the index.
    pub removed: usize,
    pub errors: usize,
    /// The folder being walked.
    pub folder: String,
}

/// How a scan runs: what it reads, whom it tells, when it stops.
pub struct ScanControl<'a> {
    /// Read the files kept online only too, which downloads them.
    pub read_online_only: bool,
    /// Set from another thread to stop the scan (see `ScanReport::cancelled`).
    pub cancel: &'a AtomicBool,
    /// Called at each folder and each audio file: the caller decides how
    /// often to pass it on.
    pub progress: &'a mut dyn FnMut(&ScanProgress),
    /// What the library leaves out (KAN-43): not walked, and its tracks
    /// marked left out rather than missing.
    pub excluded: &'a Excluded,
}

/// Errors the interface shows, each with a stable code it translates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum LibraryError {
    /// The folder is missing or unreachable (unplugged drive, network share
    /// down). The index is left untouched rather than emptied.
    RootUnavailable {
        root: String,
        message: String,
    },
    /// A file was given where a folder is expected (dropped on the window).
    NotAFolder {
        path: String,
    },
    /// The root of the system drive, or a folder holding the whole user
    /// profile: far more than music.
    TooBroad {
        root: String,
    },
    /// The folder is already the library `name`.
    AlreadyAdded {
        name: String,
    },
    /// The folder is inside the library `name`: its files would count twice.
    InsideLibrary {
        name: String,
    },
    /// The folder holds the library `name`: its files would count twice.
    ContainsLibrary {
        name: String,
    },
    /// A network or device path a backup names, not a library here: never
    /// looked for (KAN-82), the user adds it by hand if it is theirs.
    NetworkRoot {
        root: String,
    },
    /// No library has this id (removed meanwhile).
    NotFound,
    EmptyName,
    /// No track has this id (left the index meanwhile).
    TrackNotFound,
    /// What came as a background image is not a JPEG Kanade can show
    /// (the interface sends one, reduced).
    NotAnImage,
    /// The file chosen to import marks from is not one Kanade or Ongaku
    /// wrote (KAN-32).
    NotMarksFile,
    /// The file of a track to play is no longer on the disk (KAN-45).
    FileGone {
        name: String,
    },
    /// A track's path is too long for most players (past `MAX_PATH`).
    PathTooLong {
        name: String,
    },
    /// The player chosen, or asked for, is not on the disk.
    PlayerNotFound,
    /// The file picked as a player is not a program (.exe).
    NotAProgram,
    /// Windows refused to start the player.
    LaunchFailed {
        message: String,
    },
    /// What came to be saved as the statistics' summary is not a text of a
    /// reasonable size, or not a PNG (KAN-36).
    NotASummary,
    /// The folder to leave out is not inside the library `name` (KAN-43):
    /// elsewhere, or its own folder.
    NotInLibrary {
        name: String,
    },
    /// A value of the tag editor is not one a tag can hold (KAN-7): a
    /// track number that is not a number, a year of three digits.
    InvalidTag {
        field: TagField,
    },
    /// Tags are already being written: one change at a time.
    TagsBusy,
    /// No change of tags is left to undo.
    NothingToUndo,
    /// Files are already being tidied (KAN-29): one change of the files at
    /// a time, tags included.
    TidyBusy,
    /// No tidying is left to undo.
    NothingToTidyBack,
    /// The template of the new names cannot be used (KAN-29).
    InvalidTemplate {
        problem: TemplateError,
    },
    /// No playlist, nor folder of playlists, has this id (KAN-31).
    PlaylistNotFound,
    /// Another playlist, or folder of playlists, has this name.
    PlaylistNameTaken {
        name: String,
    },
    /// A playlist or a folder of playlists needs a name.
    PlaylistNameEmpty,
    /// A playlist holds `max` tracks at most.
    PlaylistFull {
        max: usize,
    },
    /// The rule of a playlist cannot be kept (KAN-57).
    InvalidRule {
        problem: RuleProblem,
    },
    /// A playlist by rule takes its tracks from its rule: none is added,
    /// removed or moved by hand.
    PlaylistByRule,
    /// A playlist by hand has no rule to change or freeze.
    PlaylistByHand,
    /// The file chosen to import is neither a M3U playlist nor a backup
    /// of Ongaku's.
    NotPlaylistFile,
    /// The file chosen to import is not a backup of Kanade's data, or a
    /// damaged one (KAN-42).
    NotBackupFile,
    /// The backup was written by a newer Kanade, in a version of its
    /// format this one does not read.
    BackupTooNew {
        version: u64,
    },
    /// No backup was read to import: chosen again, it is read again.
    NoBackupRead,
    /// The image given as a cover does not decode within the limits
    /// (KAN-33): not a JPEG, PNG or WebP, damaged, or too big.
    NotACover,
    /// The album's folder holds no cover image to put into its files.
    NoFolderImage,
    /// No image was dropped or pasted to use as a cover.
    NoStagedCover,
    /// Covers are already being written: one change of the files at a time.
    CoversBusy,
    /// No change of covers is left to undo.
    NoCoverChange,
    /// Covers made lighter with a size Kanade does not offer, or nothing
    /// to do (KAN-58).
    InvalidLighten,
    /// Files are already being sent to the recycle bin (KAN-9): one change
    /// of the files at a time.
    TrashBusy,
    /// No sending to the recycle bin is left to undo.
    NoTrashChange,
    /// A newer search of the duplicates started: this one stopped
    /// (KAN-105).
    DuplicatesOutdated,
    /// Music is already being sent to a folder (KAN-34).
    SendBusy,
    /// The loudness of tracks is already being analysed (KAN-35).
    LoudnessBusy,
    /// Lyrics are already being written (KAN-64).
    LyricsBusy,
    /// No folder was chosen to send the music to.
    NoSendFolder,
    /// The folder chosen to send to is a library's, or holds one: its files
    /// would come back as duplicates.
    SendIntoLibrary {
        name: String,
    },
    /// A file could not be written (the export of the errors).
    /// The search of tags online is off (KAN-30): the user has not turned
    /// it on.
    OnlineOff,
    /// MusicBrainz did not answer, or not as it should.
    Online {
        error: NetError,
    },
    /// ListenBrainz did not answer, or not as it should (KAN-95).
    Listenbrainz {
        error: NetError,
    },
    /// What the user gave is not the token of an account of ListenBrainz.
    ListenbrainzToken,
    /// Windows' credential manager refused to keep, or to forget, a secret.
    SecretNotKept {
        message: String,
    },
    /// None of the tracks names its album: nothing to search.
    NothingToSearch,
    /// An edition the last search did not find (or no search made).
    UnknownEdition,
    /// Files dropped on the window or opened from the Explorer that Kanade
    /// no longer holds (KAN-74): dropped too long ago, others since.
    NotHanded,
    Io {
        message: String,
    },
    Database {
        message: String,
    },
}

impl fmt::Display for LibraryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::RootUnavailable { root, message } => {
                write!(f, "folder unavailable: {root} ({message})")
            }
            Self::NotAFolder { path } => write!(f, "not a folder: {path}"),
            Self::TooBroad { root } => write!(f, "folder too broad to be a library: {root}"),
            Self::AlreadyAdded { name } => write!(f, "this folder is already the library {name}"),
            Self::InsideLibrary { name } => write!(f, "this folder is inside the library {name}"),
            Self::ContainsLibrary { name } => write!(f, "this folder holds the library {name}"),
            Self::NetworkRoot { root } => {
                write!(f, "a backup does not add a network folder: {root}")
            }
            Self::NotFound => f.write_str("no such library"),
            Self::EmptyName => f.write_str("a library needs a name"),
            Self::TrackNotFound => f.write_str("no such track"),
            Self::NotAnImage => f.write_str("not a JPEG image Kanade can show"),
            Self::NotMarksFile => f.write_str("not a file of favourites and ratings"),
            Self::NotASummary => f.write_str("not a summary Kanade can save"),
            Self::FileGone { name } => write!(f, "file gone: {name}"),
            Self::PathTooLong { name } => write!(f, "path too long for a player: {name}"),
            Self::PlayerNotFound => f.write_str("the player is not on the disk"),
            Self::NotAProgram => f.write_str("not a program"),
            Self::LaunchFailed { message } => write!(f, "the player did not start: {message}"),
            Self::NotInLibrary { name } => {
                write!(f, "this folder is not inside the library {name}")
            }
            Self::InvalidTag { field } => write!(f, "invalid value for the tag {field:?}"),
            Self::TagsBusy => f.write_str("tags are already being written"),
            Self::NothingToUndo => f.write_str("no change of tags to undo"),
            Self::TidyBusy => f.write_str("files are already being tidied"),
            Self::NothingToTidyBack => f.write_str("no tidying to undo"),
            Self::InvalidTemplate { problem } => write!(f, "template not usable: {problem:?}"),
            Self::PlaylistNotFound => f.write_str("no such playlist"),
            Self::PlaylistNameTaken { name } => write!(f, "a playlist is already named {name}"),
            Self::PlaylistNameEmpty => f.write_str("a playlist needs a name"),
            Self::PlaylistFull { max } => write!(f, "a playlist holds {max} tracks at most"),
            Self::InvalidRule { problem } => write!(f, "rule not usable: {problem:?}"),
            Self::PlaylistByRule => {
                f.write_str("a playlist by rule takes its tracks from its rule")
            }
            Self::PlaylistByHand => f.write_str("a playlist by hand has no rule"),
            Self::NotPlaylistFile => f.write_str("not a playlist file"),
            Self::NotBackupFile => f.write_str("not a backup of Kanade's data"),
            Self::BackupTooNew { version } => {
                write!(f, "backup written by a newer Kanade (format {version})")
            }
            Self::NoBackupRead => f.write_str("no backup read to import"),
            Self::NotACover => f.write_str("not an image Kanade can use as a cover"),
            Self::NoFolderImage => f.write_str("no cover image in the album's folder"),
            Self::NoStagedCover => f.write_str("no image dropped or pasted"),
            Self::CoversBusy => f.write_str("covers are already being written"),
            Self::TrashBusy => f.write_str("files are already being sent to the recycle bin"),
            Self::NoTrashChange => f.write_str("no sending to the recycle bin to undo"),
            Self::DuplicatesOutdated => f.write_str("a newer search of the duplicates started"),
            Self::SendBusy => f.write_str("music is already being sent to a folder"),
            Self::LoudnessBusy => f.write_str("the loudness of tracks is already being analysed"),
            Self::LyricsBusy => f.write_str("lyrics are already being written"),
            Self::NoSendFolder => f.write_str("no folder chosen to send to"),
            Self::SendIntoLibrary { name } => write!(f, "the folder is in the library {name}"),
            Self::NoCoverChange => f.write_str("no change of covers to undo"),
            Self::InvalidLighten => f.write_str("nothing to make the covers lighter with"),
            Self::OnlineOff => f.write_str("the search of tags online is off"),
            Self::Online { error } => write!(f, "MusicBrainz: {error:?}"),
            Self::Listenbrainz { error } => write!(f, "ListenBrainz: {error:?}"),
            Self::ListenbrainzToken => f.write_str("not the token of an account of ListenBrainz"),
            Self::SecretNotKept { message } => {
                write!(f, "Windows' credential manager: {message}")
            }
            Self::NothingToSearch => f.write_str("no album title to search"),
            Self::UnknownEdition => f.write_str("no such edition in the last search"),
            Self::NotHanded => f.write_str("no such files dropped or opened"),
            Self::Io { message } => write!(f, "file error: {message}"),
            Self::Database { message } => write!(f, "library database error: {message}"),
        }
    }
}

impl std::error::Error for LibraryError {}

impl From<rusqlite::Error> for LibraryError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Database {
            message: e.to_string(),
        }
    }
}

impl From<StoreError> for LibraryError {
    fn from(e: StoreError) -> Self {
        Self::Database {
            message: e.to_string(),
        }
    }
}

/// Brings the index up to date with the audio files under `root`.
pub fn scan_folder(index: &mut Index, root: &Path) -> Result<ScanReport, LibraryError> {
    scan_folder_at(index, root, store::now_ms())
}

/// `scan_folder` at a given time (milliseconds since 1970), for the tests.
pub fn scan_folder_at(
    index: &mut Index,
    root: &Path,
    now_ms: i64,
) -> Result<ScanReport, LibraryError> {
    static NEVER: AtomicBool = AtomicBool::new(false);
    let mut control = ScanControl {
        read_online_only: false,
        cancel: &NEVER,
        progress: &mut |_| {},
        excluded: &Excluded::default(),
    };
    scan_folder_with(index, root, now_ms, &mut control)
}

/// Brings the index up to date with the audio files under `root`, at
/// `now_ms`, as `control` says.
pub fn scan_folder_with(
    index: &mut Index,
    root: &Path,
    now_ms: i64,
    control: &mut ScanControl<'_>,
) -> Result<ScanReport, LibraryError> {
    // One spelling for a folder Windows sees as one (case, `/`, short
    // names, `\\?\`): the walked paths then come in the real case of the
    // disk, the same at every scan.
    let unavailable = |message: String| LibraryError::RootUnavailable {
        root: root.display().to_string(),
        message,
    };
    let root = paths::normalize_root(root).map_err(|e| unavailable(e.to_string()))?;
    if !root.is_dir() {
        return Err(unavailable("not a folder".to_owned()));
    }
    let root = root.as_path();

    let mut scan = Scan::new(index.known_under(root)?, now_ms, control.read_online_only);

    let excluded = control.excluded;
    // A folder left out is not walked at all; a file left out by its
    // extension is passed over.
    let walk = WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            !(entry.file_type().is_dir() && excluded.folder(&entry.path().to_string_lossy()))
        });
    let cancel = control.cancel;
    std::thread::scope(|scope| {
        let mut readers = Readers::new(scope, cancel);
        for entry in walk {
            if scan.stopped(cancel) {
                return Ok(());
            }
            match entry {
                Ok(entry) if entry.file_type().is_dir() => {
                    scan.progress.folder = entry.path().display().to_string();
                }
                Ok(entry)
                    if entry.file_type().is_file()
                        && is_audio_file(entry.path())
                        && !excluded.file(&entry.path().to_string_lossy()) =>
                {
                    scan.walked += 1;
                    scan.file(&entry, &mut readers);
                    if scan.reading.len() >= AHEAD {
                        scan.settle(index)?;
                    }
                }
                Ok(entry) if entry.file_type().is_file() && is_lyrics_file(entry.path()) => {
                    scan.lrc_files
                        .insert(paths::compare_key(&entry.path().to_string_lossy()));
                }
                Ok(_) => {}
                Err(e) => scan.unlisted(&e),
            }
            scan.save(index, control)?;
        }
        // The folder walked, the files still being read.
        while !scan.reading.is_empty() && !scan.stopped(cancel) {
            scan.settle(index)?;
            scan.save(index, control)?;
        }
        Ok::<(), LibraryError>(())
    })?;

    // Stopped halfway, the scan has not seen every file: none is taken for
    // gone, the possible moves wait for the next scan, and so do the `.lrc`
    // files, which may come after their track.
    if !scan.report.cancelled {
        scan.finish(index, root, excluded)?;
        scan.lyrics_files();
    }
    index.apply(&scan.changes)?;
    scan.tell(control);
    Ok(scan.report)
}

struct Scan {
    known: HashMap<String, Known>,
    now_ms: i64,
    read_online_only: bool,
    report: ScanReport,
    changes: Changes,
    seen: HashSet<String>,
    unreadable_dirs: Vec<PathBuf>,
    /// New files with the same content as an indexed track: moves, or
    /// copies. Settled once the whole folder has been walked.
    maybe_moved: Vec<Track>,
    /// New files like no indexed track by their tags, but of the format and
    /// about the duration of a printed one: moved, then retagged (KAN-41)?
    /// Settled by their sound once the folder has been walked.
    maybe_retagged: Vec<Track>,
    /// The `.lrc` files walked, by `paths::compare_key` (KAN-37).
    lrc_files: HashSet<String>,
    /// The audio files walked, to see once the folder is walked whether a
    /// `.lrc` is beside each: it may come after its track.
    beside: Vec<Beside>,
    /// The files being read (KAN-107), in the order they were walked:
    /// settled in that order.
    reading: VecDeque<Reading>,
    /// The audio files walked, those being read included.
    walked: usize,
    progress: ScanProgress,
}

/// An audio file being read, and what the scan knows of it.
struct Reading {
    path: String,
    stamp: FileStamp,
    /// `paths::compare_key` of its `.lrc`.
    lrc: String,
    known: Option<Known>,
    /// Unchanged, but read by an older Kanade, which read less of it
    /// (KAN-26): read once more, its print kept, since its sound did not
    /// change.
    again: bool,
    read: Receiver<Read>,
}

/// An audio file walked, and the `.lrc` it would have.
struct Beside {
    /// `paths::compare_key` of its `.lrc`: its name, extension `.lrc`.
    lrc: String,
    of: BesideOf,
}

enum BesideOf {
    /// An indexed track, and whether it had one.
    Known(TrackId, bool),
    /// A new file, by its path; `moved` when it may be an indexed track
    /// moved, which keeps whether it had one.
    New { path: String, moved: bool },
}

/// A lyrics file (KAN-37): `.lrc`, in any case.
pub fn is_lyrics_file(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("lrc"))
}

/// Where the `.lrc` of the audio file `path` would be: its name, extension
/// `.lrc` (`01 Aube.flac` → `01 Aube.lrc`), as Ongaku looks for it.
pub fn lyrics_path(path: &Path) -> PathBuf {
    path.with_extension("lrc")
}

impl Scan {
    fn new(known: HashMap<String, Known>, now_ms: i64, read_online_only: bool) -> Self {
        Self {
            known,
            now_ms,
            read_online_only,
            report: ScanReport::default(),
            changes: Changes {
                added_ms: now_ms,
                ..Changes::default()
            },
            seen: HashSet::new(),
            unreadable_dirs: Vec::new(),
            maybe_moved: Vec::new(),
            maybe_retagged: Vec::new(),
            lrc_files: HashSet::new(),
            beside: Vec::new(),
            reading: VecDeque::new(),
            walked: 0,
            progress: ScanProgress::default(),
        }
    }

    /// Passes where the scan stands to `control`.
    fn tell(&mut self, control: &mut ScanControl<'_>) {
        let report = &self.report;
        self.progress.seen = self.walked - self.reading.len();
        self.progress.added = report.added;
        self.progress.updated = report.updated + report.moved;
        self.progress.removed = report.missing + report.removed;
        self.progress.errors = report.error_count();
        (control.progress)(&self.progress);
    }

    /// Whether the scan ends here: asked to, or a file left unread.
    fn stopped(&mut self, cancel: &AtomicBool) -> bool {
        self.report.cancelled |= cancel.load(Ordering::Relaxed);
        self.report.cancelled
    }

    /// Writes the changes once there are enough of them, and tells where
    /// the scan stands.
    fn save(
        &mut self,
        index: &mut Index,
        control: &mut ScanControl<'_>,
    ) -> Result<(), LibraryError> {
        if self.changes.len() >= BATCH_SIZE {
            index.apply(&self.changes)?;
            self.changes.clear();
        }
        self.tell(control);
        Ok(())
    }

    /// A folder, or an entry of one, that could not be listed: its files
    /// are not gone.
    fn unlisted(&mut self, e: &walkdir::Error) {
        if let Some(path) = e.path() {
            self.unreadable_dirs.push(path.to_path_buf());
        }
        self.report.error(
            e.path()
                .map_or_else(String::new, |p| p.display().to_string()),
            e.io_error().map_or_else(
                || e.to_string(),
                |windows| format!("Dossier illisible ({windows})"),
            ),
        );
    }

    /// An audio file walked: left as it is when nothing changed, else asked
    /// of `readers`, and settled once it is read (`settle`).
    fn file(&mut self, entry: &walkdir::DirEntry, readers: &mut Readers<'_, '_>) {
        let Some(path) = entry.path().to_str().map(str::to_owned) else {
            // Windows allows names that are not valid Unicode (a lone
            // surrogate); the index stores text: the file is only reported.
            self.report.error(
                entry.path().display().to_string(),
                "Son nom contient des caractères invalides : renomme-le pour que Kanade le lise"
                    .to_owned(),
            );
            return;
        };
        let key = paths::compare_key(&path);
        self.seen.insert(key.clone());
        let known = self.known.get(&key).cloned();
        // Walked, so no longer left out: its folder was let back.
        if let Some(known) = &known
            && known.excluded_ms.is_some()
        {
            self.changes.include.push(known.id);
        }

        let stamp = match entry.metadata() {
            Ok(m) if paths::is_online_only(&m) && !self.read_online_only => {
                // Reading it would download it from the cloud: only when the
                // user asks.
                self.report.online_only += 1;
                return;
            }
            Ok(m) => FileStamp::of(&m),
            Err(e) => {
                let error = ReadError::access(&e.into());
                if let Some(known) = known {
                    self.unreadable(&known, &error, None);
                }
                self.report.error(path, error.for_user());
                return;
            }
        };
        let lrc = paths::compare_key(&lyrics_path(entry.path()).to_string_lossy());
        let mut again = false;
        if let Some(known) = &known {
            self.beside.push(Beside {
                lrc: lrc.clone(),
                of: BesideOf::Known(known.id, known.lrc),
            });
            if known.stamp == stamp && !retry(&known.status) {
                again = known.read_version < READ_VERSION && known.status == TrackStatus::Present;
                if !again {
                    self.report.unchanged += 1;
                    return;
                }
            }
        }
        let read = readers.read(entry.path().to_path_buf(), stamp, self.reading.len());
        self.reading.push_back(Reading {
            path,
            stamp,
            lrc,
            known,
            again,
            read,
        });
    }

    /// Takes the file asked first, once it is read, and says what becomes
    /// of it. Without an answer, the scan was stopped: the next one reads
    /// it.
    fn settle(&mut self, index: &Index) -> Result<(), LibraryError> {
        let Some(Reading {
            path,
            stamp,
            lrc,
            known,
            again,
            read,
        }) = self.reading.pop_front()
        else {
            return Ok(());
        };
        let Ok(read) = read.recv() else {
            self.report.cancelled = true;
            return Ok(());
        };
        match (read, known) {
            (Ok(track), Some(known)) if again => {
                self.changes.refresh.push((known.id, track));
                self.report.reread += 1;
            }
            (Ok(track), Some(known)) => {
                self.changes.update.push((known.id, track));
                self.report.updated += 1;
            }
            (Ok(track), None) => {
                // Whether one exists only: the candidates are read after
                // the walk (KAN-85).
                let moved = if index.has_same_content(&track)? {
                    self.maybe_moved.push(track);
                    true
                } else if index.has_sounding_like(&track)? {
                    self.maybe_retagged.push(track);
                    true
                } else {
                    self.changes.insert.push(track);
                    self.report.added += 1;
                    false
                };
                self.beside.push(Beside {
                    lrc,
                    of: BesideOf::New { path, moved },
                });
            }
            (Err(error), Some(known)) => {
                self.unreadable(&known, &error, Some(stamp));
                self.report.error(path, error.for_user());
            }
            (Err(error), None) => {
                // A new damaged file is indexed, so that the next scans do
                // not read it again; a new locked one is simply tried again.
                if !error.kind.retry() {
                    self.changes.insert_unreadable.push((
                        Track::bare(path.clone(), stamp),
                        self.unreadable_status(&error),
                    ));
                    self.beside.push(Beside {
                        lrc,
                        of: BesideOf::New {
                            path: path.clone(),
                            moved: false,
                        },
                    });
                    self.report.marked += 1;
                }
                self.report.unreadable += 1;
                self.report.error(path, error.for_user());
            }
        }
        Ok(())
    }

    /// A new file not found by its tags: the gone track with the same sound,
    /// when there is exactly one (moved, then retagged); else a new track.
    /// Its print is made only when a gone track could be it.
    fn by_sound(
        &mut self,
        index: &Index,
        track: Track,
        (root, gone): (&Path, &HashMap<String, Known>),
        claimed: &mut HashSet<TrackId>,
    ) -> Result<(), LibraryError> {
        let candidates: Vec<(Candidate, Print)> = index
            .sounding_like(&track)?
            .into_iter()
            .filter(|(c, _)| !claimed.contains(&c.id) && is_gone(c, root, gone))
            .collect();
        let print = if candidates.is_empty() {
            None
        } else {
            fingerprint::print(Path::new(&track.path))
        };
        let mut same = candidates.iter().filter(|(_, p)| Some(*p) == print);
        if let (Some((candidate, _)), None) = (same.next(), same.next()) {
            claimed.insert(candidate.id);
            self.changes.update.push((candidate.id, track));
            self.report.moved += 1;
        } else {
            self.changes.insert.push(track);
            self.report.added += 1;
        }
        Ok(())
    }

    fn unreadable_status(&self, error: &ReadError) -> TrackStatus {
        TrackStatus::Unreadable {
            since_ms: self.now_ms,
            reason: error.message.clone(),
            kind: error.kind,
            cause: Some(error.cause),
        }
    }

    /// An indexed file that could not be read: kept with its last tags. A
    /// damaged one takes its new stamp, so it is not read again until it
    /// changes; one still locked leaves after `KEEP_GONE_MS`.
    fn unreadable(&mut self, known: &Known, error: &ReadError, stamp: Option<FileStamp>) {
        if let TrackStatus::Unreadable {
            since_ms,
            kind: ReadErrorKind::Access,
            cause,
            ..
        } = known.status
            && error.kind == ReadErrorKind::Access
        {
            self.expire(known, since_ms);
            // Refused now, locked before: the index says why it is today.
            if cause != Some(error.cause) {
                let status = TrackStatus::Unreadable {
                    since_ms,
                    reason: error.message.clone(),
                    kind: error.kind,
                    cause: Some(error.cause),
                };
                self.changes.mark.push((known.id, status));
                self.report.marked += 1;
            }
            return;
        }
        self.changes
            .mark
            .push((known.id, self.unreadable_status(error)));
        self.report.marked += 1;
        if let Some(stamp) = stamp
            && !error.kind.retry()
        {
            self.changes.restamp.push((known.id, stamp));
        }
        self.report.unreadable += 1;
    }

    /// Removes a track marked since `since_ms` once that is too long ago,
    /// unless a playlist holds it (KAN-31).
    fn expire(&mut self, known: &Known, since_ms: i64) {
        if !known.kept && self.now_ms.saturating_sub(since_ms) > KEEP_GONE_MS {
            self.changes.remove.push(known.id);
            self.report.removed += 1;
        }
    }

    /// Once the folder is walked: the tracks left out by the library, new
    /// files that are moved tracks, then the tracks whose file is gone.
    fn finish(
        &mut self,
        index: &Index,
        root: &Path,
        excluded: &Excluded,
    ) -> Result<(), LibraryError> {
        // Left out, a track is hidden, not missing: it comes back with the
        // folder, unless it stays out for KEEP_GONE_MS.
        let left_out: Vec<Known> = self
            .known
            .iter()
            .filter(|(key, known)| !self.seen.contains(*key) && excluded.file(&known.path))
            .map(|(_, known)| known.clone())
            .collect();
        for known in left_out {
            match known.excluded_ms {
                Some(since_ms) => self.expire(&known, since_ms),
                None => self.changes.exclude.push((known.id, self.now_ms)),
            }
        }

        let gone: HashMap<String, Known> = self
            .known
            .iter()
            .filter(|(key, known)| {
                !self.seen.contains(*key)
                    && !excluded.file(&known.path)
                    && !self
                        .unreadable_dirs
                        .iter()
                        .any(|dir| paths::is_under(&known.path, &dir.to_string_lossy()))
            })
            .map(|(key, known)| (key.clone(), known.clone()))
            .collect();

        let mut claimed: HashSet<TrackId> = HashSet::new();
        for track in std::mem::take(&mut self.maybe_moved) {
            let candidates: Vec<Candidate> = index
                .same_content(&track)?
                .into_iter()
                .filter(|c| !claimed.contains(&c.id) && is_gone(c, root, &gone))
                .collect();
            // Two gone tracks match: the move is not certain, so it is not
            // guessed; their sound may tell, or the file becomes a new track.
            if let [candidate] = candidates.as_slice() {
                claimed.insert(candidate.id);
                self.changes.update.push((candidate.id, track));
                self.report.moved += 1;
            } else {
                self.by_sound(index, track, (root, &gone), &mut claimed)?;
            }
        }
        for track in std::mem::take(&mut self.maybe_retagged) {
            self.by_sound(index, track, (root, &gone), &mut claimed)?;
        }

        for known in gone.values().filter(|k| !claimed.contains(&k.id)) {
            match known.status {
                TrackStatus::Missing { since_ms } => self.expire(known, since_ms),
                _ => {
                    self.changes.mark.push((
                        known.id,
                        TrackStatus::Missing {
                            since_ms: self.now_ms,
                        },
                    ));
                    self.report.missing += 1;
                }
            }
        }
        Ok(())
    }

    /// Once the folder is walked: the tracks whose `.lrc` came or went, and
    /// the new ones with one (KAN-37). A `.lrc` changes without its track
    /// changing, so even an unchanged track is seen to.
    fn lyrics_files(&mut self) {
        for beside in std::mem::take(&mut self.beside) {
            let has = self.lrc_files.contains(&beside.lrc);
            match beside.of {
                BesideOf::Known(id, had) if had != has => {
                    self.changes.lrc.push((id, has));
                    self.report.lyrics += 1;
                }
                BesideOf::New { path, moved } if has || moved => {
                    self.changes.lrc_new.push((path, has));
                }
                BesideOf::Known(..) | BesideOf::New { .. } => {}
            }
        }
    }
}

/// Whether an unchanged file is read again: a track gone and back (missing),
/// or one that was locked. A present one, or a damaged one, is not.
fn retry(status: &TrackStatus) -> bool {
    match status {
        TrackStatus::Present => false,
        // Without a cause: marked by an older Kanade, read once more for it
        // (KAN-102).
        TrackStatus::Unreadable { kind, cause, .. } => kind.retry() || cause.is_none(),
        TrackStatus::Missing { .. } => true,
    }
}

/// Whether a track's file is gone: not found by this scan under `root`, or,
/// elsewhere (another library, the old letter of a drive), already marked
/// missing or no longer on the disk.
fn is_gone(candidate: &Candidate, root: &Path, gone_under_root: &HashMap<String, Known>) -> bool {
    if gone_under_root.contains_key(&paths::compare_key(&candidate.path)) {
        return true;
    }
    if paths::is_under(&candidate.path, &root.to_string_lossy()) {
        // Seen by this scan, or in a folder that could not be listed.
        return false;
    }
    matches!(candidate.status, TrackStatus::Missing { .. })
        || fs::symlink_metadata(paths::for_io(Path::new(&candidate.path)))
            .is_err_and(|e| e.kind() == ErrorKind::NotFound)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::asf::tests::tagged_wma;
    use crate::library::track::tests::{FIXTURES, fixture, tagged_copy};
    use crate::library::unreadable::ReadCause;
    use lofty::prelude::*;

    /// Some time in 2027, as "now" for the scans.
    const NOW: i64 = 1_800_000_000_000;
    const DAY: i64 = 24 * 60 * 60 * 1000;

    /// A library folder: every fixture tagged, one untagged copy in a
    /// sub-folder, a corrupted file, a WMA file and a file that is not audio.
    fn library() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, _) in FIXTURES {
            tagged_copy(name, &dir.path().join(name), &format!("Title of {name}"));
        }
        let sub = dir.path().join("Untagged");
        fs::create_dir(&sub).unwrap();
        fs::copy(fixture("tone.flac"), sub.join("raw.flac")).unwrap();
        fs::write(dir.path().join("broken.mp3"), b"not audio").unwrap();
        fs::copy(fixture("tone.wma"), dir.path().join("old.wma")).unwrap();
        fs::write(dir.path().join("cover.jpg"), b"jpeg").unwrap();
        dir
    }

    /// Tracks in the index after a scan of `library()`: the listed files,
    /// and broken.mp3 as unreadable.
    fn indexed() -> u64 {
        listed() as u64 + 1
    }

    /// Tagged fixtures, the untagged FLAC and the WMA file.
    fn listed() -> usize {
        FIXTURES.len() + 2
    }

    fn scan(index: &mut Index, root: &Path) -> ScanReport {
        scan_folder_at(index, root, NOW).unwrap()
    }

    /// A file's path as the index stores it: under its folder's reference
    /// form (on GitHub's runners, the temp folder has a short 8.3 name).
    fn stored(path: &Path) -> String {
        let folder = paths::normalize_root(path.parent().unwrap()).unwrap();
        folder
            .join(path.file_name().unwrap())
            .to_str()
            .unwrap()
            .to_owned()
    }

    fn id_of(index: &Index, path: &Path) -> TrackId {
        index
            .track_by_path(&stored(path))
            .unwrap()
            .unwrap_or_else(|| panic!("{} not indexed", path.display()))
            .id
    }

    fn status_of(index: &Index, id: TrackId) -> TrackStatus {
        index.track(id).unwrap().unwrap().status
    }

    #[test]
    fn a_first_scan_indexes_every_readable_audio_file() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!(report.added, listed());
        assert_eq!(
            (
                report.updated,
                report.moved,
                report.missing,
                report.unchanged
            ),
            (0, 0, 0, 0)
        );
        assert_eq!(report.errors.len(), 1, "{:?}", report.errors);
        assert!(report.errors[0].path.ends_with("broken.mp3"));
        // The damaged file is indexed too, as unreadable.
        assert_eq!(report.unreadable, 1);
        assert_eq!(index.count().unwrap(), indexed());
        let broken = id_of(&index, &dir.path().join("broken.mp3"));
        assert!(matches!(
            status_of(&index, broken),
            TrackStatus::Unreadable {
                kind: ReadErrorKind::Content,
                ..
            }
        ));

        let mp3 = index
            .track_by_path(&stored(&dir.path().join("tone.mp3")))
            .unwrap()
            .unwrap();
        assert_eq!(mp3.track.title.as_deref(), Some("Title of tone.mp3"));
        assert_eq!(mp3.status, TrackStatus::Present);
    }

    /// A scan of `root` leaving out what `exclusions` say (KAN-43).
    fn scan_leaving_out(
        index: &mut Index,
        root: &Path,
        exclusions: &crate::library::Exclusions,
        now_ms: i64,
    ) -> ScanReport {
        let normalized = paths::normalize_root(root).unwrap();
        let excluded = exclusions.under(&normalized.to_string_lossy());
        let never = AtomicBool::new(false);
        let mut control = ScanControl {
            read_online_only: false,
            cancel: &never,
            progress: &mut |_| {},
            excluded: &excluded,
        };
        scan_folder_with(index, root, now_ms, &mut control).unwrap()
    }

    fn excluded_since(index: &Index, root: &Path, id: TrackId) -> Option<i64> {
        index
            .known_under(&paths::normalize_root(root).unwrap())
            .unwrap()
            .into_values()
            .find(|k| k.id == id)
            .unwrap()
            .excluded_ms
    }

    #[test]
    fn a_folder_left_out_is_not_walked_its_tracks_hidden_then_gone() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let raw = id_of(&index, &dir.path().join("Untagged").join("raw.flac"));
        let untagged = crate::library::Exclusions {
            folders: vec!["Untagged".into()],
            extensions: Vec::new(),
        };

        let report = scan_leaving_out(&mut index, dir.path(), &untagged, NOW);
        assert_eq!((report.missing, report.removed), (0, 0));
        assert_eq!(report.unchanged, listed());
        assert_eq!(excluded_since(&index, dir.path(), raw), Some(NOW));
        // Still left out a day later: kept as it was.
        scan_leaving_out(&mut index, dir.path(), &untagged, NOW + DAY);
        assert_eq!(excluded_since(&index, dir.path(), raw), Some(NOW));

        // Let back before KEEP_GONE_MS: walked, shown again, same id.
        let report = scan(&mut index, dir.path());
        assert_eq!((report.added, report.moved), (0, 0));
        assert_eq!(excluded_since(&index, dir.path(), raw), None);
        assert_eq!(status_of(&index, raw), TrackStatus::Present);

        // Left out for longer: it leaves the index; the file stays.
        scan_leaving_out(&mut index, dir.path(), &untagged, NOW);
        let later = NOW + KEEP_GONE_MS + 1;
        let report = scan_leaving_out(&mut index, dir.path(), &untagged, later);
        assert_eq!(report.removed, 1);
        assert!(index.track(raw).unwrap().is_none());
        assert!(dir.path().join("Untagged").join("raw.flac").exists());
    }

    #[test]
    fn a_file_left_out_by_its_extension_is_hidden_and_not_moved() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let wav = id_of(&index, &dir.path().join("tone.wav"));
        let no_wav = crate::library::Exclusions {
            folders: Vec::new(),
            extensions: vec!["wav".into()],
        };
        let report = scan_leaving_out(&mut index, dir.path(), &no_wav, NOW);
        assert_eq!((report.missing, report.unchanged), (0, listed()));
        assert_eq!(excluded_since(&index, dir.path(), wav), Some(NOW));
        // A copy under another name, still a WAV, is left out too: the
        // track is not taken for moved.
        let copy = dir.path().join("Untagged").join("copie.wav");
        fs::copy(dir.path().join("tone.wav"), copy).unwrap();
        let report = scan_leaving_out(&mut index, dir.path(), &no_wav, NOW);
        assert_eq!((report.added, report.moved), (0, 0));
    }

    #[test]
    fn a_second_scan_reads_nothing_again() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let report = scan(&mut index, dir.path());
        // broken.mp3 included: a damaged file is not read again either.
        assert_eq!(report.unchanged, listed() + 1);
        assert_eq!((report.added, report.updated, report.missing), (0, 0, 0));
        assert!(report.errors.is_empty(), "{:?}", report.errors);
    }

    /// KAN-26: the rows of an older Kanade (no quality, no details) are
    /// read again once, same ids, prints and marks kept; a damaged file
    /// waits for its change, as before.
    #[test]
    fn a_file_read_by_an_older_kanade_is_read_again_once_keeping_its_print() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        print_all(&mut index);
        let flac = id_of(&index, &dir.path().join("tone.flac"));
        index.mark_tracks(&[flac], Some(true), Some(4)).unwrap();
        let prints_before = prints(&index);
        index
            .conn
            .execute_batch(
                "UPDATE tracks SET read_version = 0, details = NULL, sample_rate = NULL, \
                 lossless = NULL, composer = NULL",
            )
            .unwrap();
        assert_eq!(index.track(flac).unwrap().unwrap().track.lossless, None);

        let report = scan(&mut index, dir.path());
        assert_eq!(report.reread, listed());
        // broken.mp3: damaged, not read again until it changes.
        assert_eq!((report.unchanged, report.updated), (1, 0));
        assert_eq!(
            crate::library::libraries::LastScan::of(&report, NOW).reread,
            listed()
        );
        let track = index.track(flac).unwrap().unwrap().track;
        assert_eq!(
            (track.sample_rate, track.lossless),
            (Some(44_100), Some(true))
        );
        assert_eq!(track.details.tag_types, ["Vorbis"]);
        assert_eq!(prints(&index), prints_before);
        let marks: (bool, i64) = index
            .conn
            .query_row(
                "SELECT favorite, rating FROM tracks WHERE id = ?1",
                [flac.0],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(marks, (true, 4));

        let again = scan(&mut index, dir.path());
        assert_eq!((again.reread, again.unchanged), (0, listed() + 1));
    }

    /// A file of an older Kanade that no longer reads, though its size and
    /// date did not change: marked damaged, as at any reading.
    #[test]
    fn a_file_of_an_older_kanade_that_no_longer_reads_is_marked() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let path = dir.path().join("tone.ogg");
        let id = id_of(&index, &path);
        index
            .conn
            .execute("UPDATE tracks SET read_version = 0 WHERE id = ?1", [id.0])
            .unwrap();
        // The same size and date, a damaged content.
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        let size = fs::metadata(&path).unwrap().len();
        fs::write(&path, vec![0_u8; usize::try_from(size).unwrap()]).unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(modified)
            .unwrap();

        let report = scan(&mut index, dir.path());
        assert_eq!((report.reread, report.errors.len()), (0, 1));
        assert!(matches!(
            status_of(&index, id),
            TrackStatus::Unreadable { .. }
        ));
    }

    /// Every track's print, by id.
    fn prints(index: &Index) -> Vec<(i64, Option<i64>)> {
        let mut stmt = index
            .conn
            .prepare("SELECT id, print FROM tracks ORDER BY id")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn a_changed_file_is_read_again_and_keeps_its_id() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let path = dir.path().join("tone.ogg");
        let id = id_of(&index, &path);
        tagged_copy("tone.ogg", &path, "A much longer title than the first one");
        let report = scan(&mut index, dir.path());
        assert_eq!(report.updated, 1);
        // The others, broken.mp3 included, are not read again.
        assert_eq!(report.unchanged, listed());
        let track = index.track(id).unwrap().unwrap();
        assert_eq!(
            track.track.title.as_deref(),
            Some("A much longer title than the first one")
        );
    }

    /// Every track of the index printed, as the scan thread does it in the
    /// background (scanner.rs).
    fn print_all(index: &mut Index) {
        for item in index.to_print(TrackId(0), usize::MAX).unwrap() {
            let print = fingerprint::print(Path::new(&item.path));
            index.set_print(item.id, item.stamp, print).unwrap();
        }
    }

    /// Another program's new tags, longer: the size and the tags change.
    fn retag(path: &Path, title: &str) {
        use lofty::config::WriteOptions;
        let mut file = lofty::read_from_path(path).unwrap();
        let tag = file.primary_tag_mut().unwrap();
        tag.set_title(title.to_owned());
        tag.insert_text(ItemKey::Comment, "Retagged by another program".to_owned());
        file.save_to_path(path, WriteOptions::default()).unwrap();
    }

    /// KAN-41: a file moved, then retagged elsewhere, is found again by its
    /// sound: the same track, its id kept.
    #[test]
    fn a_file_moved_and_retagged_keeps_its_id() {
        let dir = library();
        let wma = dir.path().join("tone.wma");
        tagged_wma(&wma, "tone.wma");
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        print_all(&mut index);
        let elsewhere = tempfile::tempdir().unwrap();
        let mut ids = Vec::new();
        for (name, _) in FIXTURES {
            let id = id_of(&index, &dir.path().join(name));
            let out = elsewhere.path().join(name);
            fs::rename(dir.path().join(name), &out).unwrap();
            retag(&out, &format!("Retagged {name}"));
            ids.push((id, name));
        }
        let wma_id = id_of(&index, &wma);
        fs::remove_file(&wma).unwrap();
        let sub = dir.path().join("Rangé");
        fs::create_dir(&sub).unwrap();
        for (name, _) in FIXTURES {
            fs::rename(elsewhere.path().join(name), sub.join(name)).unwrap();
        }
        tagged_wma(&sub.join("tone.wma"), "Retagged, and a longer title");

        let report = scan(&mut index, dir.path());
        // The WMA has no print: a new track, the old one missing.
        assert_eq!((report.moved, report.added, report.missing), (6, 1, 1));
        assert_ne!(id_of(&index, &sub.join("tone.wma")), wma_id);
        for (id, name) in ids {
            assert_eq!(id_of(&index, &sub.join(name)), id, "{name}");
            let track = index.track(id).unwrap().unwrap();
            assert_eq!(
                track.track.title.as_deref(),
                Some(format!("Retagged {name}").as_str())
            );
            assert_eq!(track.status, TrackStatus::Present);
        }
    }

    /// A retagged copy of a track still there is a new track; two gone tracks
    /// with the same sound are not guessed between.
    #[test]
    fn a_sound_is_followed_only_when_it_is_certain() {
        let dir = tempfile::tempdir().unwrap();
        tagged_copy("tone.flac", &dir.path().join("a.flac"), "A");
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        print_all(&mut index);
        let a = id_of(&index, &dir.path().join("a.flac"));

        // A copy, retagged: the original is there, the copy is new.
        let copy = dir.path().join("copy.flac");
        fs::copy(dir.path().join("a.flac"), &copy).unwrap();
        retag(&copy, "Copy");
        let report = scan(&mut index, dir.path());
        assert_eq!((report.moved, report.added), (0, 1));
        assert_eq!(id_of(&index, &dir.path().join("a.flac")), a);

        // Both gone, then one file with their sound: which one is not known.
        print_all(&mut index);
        let out = tempfile::tempdir().unwrap();
        fs::rename(dir.path().join("a.flac"), out.path().join("a.flac")).unwrap();
        fs::rename(&copy, out.path().join("copy.flac")).unwrap();
        let back = dir.path().join("back.flac");
        fs::copy(out.path().join("a.flac"), &back).unwrap();
        retag(&back, "Back");
        let report = scan(&mut index, dir.path());
        assert_eq!((report.moved, report.added, report.missing), (0, 1, 2));
        assert_ne!(id_of(&index, &back), a);
    }

    /// The cost of a first scan, then of the prints after it, on
    /// `KANADE_SCAN_FILES` copies of the fixtures, in release:
    /// `cargo test --release --lib scan_cost -- --ignored --nocapture`.
    /// With `KANADE_SCAN_DIR`, the first scan of that folder instead, which
    /// is only read: thousands of copies are of a few sizes, so each is
    /// compared with many (`has_same_content`), unlike real files.
    #[test]
    #[ignore = "a measure, a few minutes"]
    fn scan_cost() {
        if let Ok(folder) = std::env::var("KANADE_SCAN_DIR") {
            let data = tempfile::tempdir().unwrap();
            let mut index = store::open(data.path(), NOW).unwrap().index;
            let start = std::time::Instant::now();
            let report = scan(&mut index, Path::new(&folder));
            eprintln!("SCAN {} files: scan {:?}", report.added, start.elapsed());
            return;
        }
        let count: usize = std::env::var("KANADE_SCAN_FILES").map_or(2000, |n| n.parse().unwrap());
        let dir = tempfile::tempdir().unwrap();
        for i in 0..count {
            let (name, _) = FIXTURES[i % FIXTURES.len()];
            let folder = dir.path().join(format!("{:03}", i / 100));
            fs::create_dir_all(&folder).unwrap();
            tagged_copy(
                name,
                &folder.join(format!("{i:05}-{name}")),
                &format!("Track {i}"),
            );
        }
        let mut index = Index::open_in_memory().unwrap();
        let start = std::time::Instant::now();
        let report = scan(&mut index, dir.path());
        let scanned = start.elapsed();
        let start = std::time::Instant::now();
        print_all(&mut index);
        let printed = start.elapsed();
        eprintln!(
            "SCAN {} files: scan {scanned:?}, prints {printed:?} ({:?} a file)",
            report.added,
            printed / u32::try_from(report.added.max(1)).unwrap()
        );
    }

    #[test]
    fn a_renamed_file_keeps_its_id() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let id = id_of(&index, &dir.path().join("tone.mp3"));
        let renamed = dir.path().join("01 - So What.mp3");
        fs::rename(dir.path().join("tone.mp3"), &renamed).unwrap();

        let report = scan(&mut index, dir.path());
        assert_eq!((report.moved, report.added, report.missing), (1, 0, 0));
        assert_eq!(id_of(&index, &renamed), id);
        assert_eq!(status_of(&index, id), TrackStatus::Present);
        assert_eq!(index.count().unwrap(), indexed());
    }

    fn has_lrc(index: &Index, id: TrackId) -> bool {
        index
            .conn
            .query_row("SELECT lrc FROM tracks WHERE id = ?1", [id.0], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn a_lyrics_file_named_like_a_track_is_seen_as_it_comes_and_goes() {
        let dir = library();
        let root = dir.path();
        // Any case; it comes before most `tone.*` in the folder, after
        // `tone.flac`. A damaged file has its own too.
        fs::write(root.join("TONE.LRC"), "[00:01.00]So what").unwrap();
        fs::write(root.join(r"Untagged\raw.lrc"), "So what").unwrap();
        fs::write(root.join("broken.lrc"), "So what").unwrap();
        let mut index = Index::open_in_memory().unwrap();
        let first = scan(&mut index, root);
        assert_eq!(first.lyrics, 0, "new tracks are added, not counted again");
        let id = |index: &Index, name: &str| id_of(index, &root.join(name));
        for (name, _) in FIXTURES {
            assert!(has_lrc(&index, id(&index, name)), "{name}");
        }
        assert!(has_lrc(&index, id(&index, r"Untagged\raw.flac")));
        assert!(has_lrc(&index, id(&index, "broken.mp3")));
        assert!(!has_lrc(&index, id(&index, "old.wma")));

        // Gone beside six tracks, come beside an unchanged one.
        fs::remove_file(root.join("TONE.LRC")).unwrap();
        fs::write(root.join("old.lrc"), "So what").unwrap();
        let second = scan(&mut index, root);
        assert_eq!((second.lyrics, second.updated), (FIXTURES.len() + 1, 0));
        assert!(!has_lrc(&index, id(&index, "tone.mp3")));
        assert!(has_lrc(&index, id(&index, "old.wma")));
        assert_eq!(scan(&mut index, root).lyrics, 0);

        // Moved without its `.lrc`: the track no longer has one.
        let raw = id(&index, r"Untagged\raw.flac");
        fs::rename(root.join(r"Untagged\raw.flac"), root.join("raw.flac")).unwrap();
        let moved = scan(&mut index, root);
        assert_eq!(moved.moved, 1);
        assert_eq!(id(&index, "raw.flac"), raw);
        assert!(!has_lrc(&index, raw));
        // And back beside it.
        fs::rename(root.join("raw.flac"), root.join(r"Untagged\raw.flac")).unwrap();
        scan(&mut index, root);
        assert!(has_lrc(&index, raw));
    }

    #[test]
    fn a_stopped_scan_leaves_the_lyrics_files_as_they_were() {
        let dir = library();
        let root = dir.path();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, root);
        fs::write(root.join("tone.lrc"), "So what").unwrap();
        let cancel = AtomicBool::new(true);
        let excluded = Excluded::default();
        let mut control = ScanControl {
            read_online_only: false,
            cancel: &cancel,
            progress: &mut |_| {},
            excluded: &excluded,
        };
        let report = scan_folder_with(&mut index, root, NOW, &mut control).unwrap();
        assert!(report.cancelled);
        assert!(!has_lrc(&index, id_of(&index, &root.join("tone.mp3"))));
    }

    #[test]
    fn a_moved_album_folder_keeps_its_ids() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let id = id_of(&index, &dir.path().join("Untagged").join("raw.flac"));
        let album = dir.path().join("Artist").join("Album");
        fs::create_dir(dir.path().join("Artist")).unwrap();
        fs::rename(dir.path().join("Untagged"), &album).unwrap();

        let report = scan(&mut index, dir.path());
        assert_eq!((report.moved, report.added, report.missing), (1, 0, 0));
        assert_eq!(id_of(&index, &album.join("raw.flac")), id);
    }

    #[test]
    fn a_library_on_another_drive_letter_keeps_its_ids() {
        let old_root = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, old_root.path());
        // The readable tracks: a damaged file is not followed (KAN-41).
        let before: Vec<(String, TrackId)> = index
            .tracks()
            .unwrap()
            .into_iter()
            .filter(|t| t.status == TrackStatus::Present)
            .map(|t| (t.track.path, t.id))
            .collect();

        // The same files under a new root, the old one gone: what a drive
        // that came back with another letter looks like.
        let new_root = tempfile::tempdir().unwrap();
        for entry in WalkDir::new(old_root.path()) {
            let entry = entry.unwrap();
            let target = new_root
                .path()
                .join(entry.path().strip_prefix(old_root.path()).unwrap());
            if entry.file_type().is_dir() {
                fs::create_dir_all(&target).unwrap();
            } else {
                fs::copy(entry.path(), &target).unwrap();
            }
        }
        let old_path = paths::normalize_root(old_root.path()).unwrap();
        drop(old_root);

        let report = scan(&mut index, new_root.path());
        assert_eq!((report.moved, report.added), (listed(), 0));
        // Plus the old broken.mp3, missing, and the new one, unreadable.
        assert_eq!(index.count().unwrap(), indexed() + 1);
        for (path, id) in before {
            let relative = Path::new(&path).strip_prefix(&old_path).unwrap();
            assert_eq!(id_of(&index, &new_root.path().join(relative)), id, "{path}");
        }
    }

    #[test]
    fn of_two_identical_files_only_the_moved_one_moves() {
        let dir = tempfile::tempdir().unwrap();
        tagged_copy("tone.flac", &dir.path().join("a.flac"), "Twin");
        tagged_copy("tone.flac", &dir.path().join("b.flac"), "Twin");
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let a = id_of(&index, &dir.path().join("a.flac"));
        let b = id_of(&index, &dir.path().join("b.flac"));

        fs::rename(dir.path().join("a.flac"), dir.path().join("c.flac")).unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!((report.moved, report.added, report.missing), (1, 0, 0));
        assert_eq!(id_of(&index, &dir.path().join("c.flac")), a);
        assert_eq!(id_of(&index, &dir.path().join("b.flac")), b);
    }

    #[test]
    fn two_identical_files_both_moved_are_not_guessed() {
        let dir = tempfile::tempdir().unwrap();
        tagged_copy("tone.flac", &dir.path().join("a.flac"), "Twin");
        tagged_copy("tone.flac", &dir.path().join("b.flac"), "Twin");
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let a = id_of(&index, &dir.path().join("a.flac"));
        let b = id_of(&index, &dir.path().join("b.flac"));

        fs::rename(dir.path().join("a.flac"), dir.path().join("x.flac")).unwrap();
        fs::rename(dir.path().join("b.flac"), dir.path().join("y.flac")).unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!((report.moved, report.added, report.missing), (0, 2, 2));
        let x = id_of(&index, &dir.path().join("x.flac"));
        let y = id_of(&index, &dir.path().join("y.flac"));
        assert!(![a, b].contains(&x) && ![a, b].contains(&y));
        assert!(matches!(status_of(&index, a), TrackStatus::Missing { .. }));
        assert!(matches!(status_of(&index, b), TrackStatus::Missing { .. }));
    }

    #[test]
    fn a_deleted_file_stays_missing_then_leaves_after_30_days() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let id = id_of(&index, &dir.path().join("tone.wav"));
        fs::remove_file(dir.path().join("tone.wav")).unwrap();

        let report = scan(&mut index, dir.path());
        assert_eq!((report.missing, report.removed), (1, 0));
        assert_eq!(
            status_of(&index, id),
            TrackStatus::Missing { since_ms: NOW }
        );
        assert_eq!(index.count().unwrap(), indexed());

        let report = scan_folder_at(&mut index, dir.path(), NOW + 30 * DAY).unwrap();
        assert_eq!((report.missing, report.removed), (0, 0), "30 days: kept");
        let report = scan_folder_at(&mut index, dir.path(), NOW + 31 * DAY).unwrap();
        assert_eq!(report.removed, 1);
        assert!(index.track(id).unwrap().is_none());
        assert_eq!(index.count().unwrap(), indexed() - 1);
    }

    #[test]
    fn a_file_moved_in_two_steps_keeps_its_id() {
        let dir = library();
        let outside = tempfile::tempdir().unwrap();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let id = id_of(&index, &dir.path().join("tone.opus"));

        // Cut, and a scan in between…
        let parked = outside.path().join("tone.opus");
        fs::copy(dir.path().join("tone.opus"), &parked).unwrap();
        fs::remove_file(dir.path().join("tone.opus")).unwrap();
        assert_eq!(scan(&mut index, dir.path()).missing, 1);

        // …then paste somewhere else, days later.
        fs::create_dir(dir.path().join("Later")).unwrap();
        let pasted = dir.path().join("Later").join("tone.opus");
        fs::copy(&parked, &pasted).unwrap();
        let report = scan_folder_at(&mut index, dir.path(), NOW + 5 * DAY).unwrap();
        assert_eq!((report.moved, report.added), (1, 0));
        assert_eq!(id_of(&index, &pasted), id);
        assert_eq!(status_of(&index, id), TrackStatus::Present);
    }

    #[test]
    fn an_unreadable_file_stays_with_its_tags_then_comes_back() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let path = dir.path().join("tone.m4a");
        let id = id_of(&index, &path);
        let good = fs::read(&path).unwrap();

        // Half-written by another program: the scan cannot read it.
        fs::write(&path, b"being rewritten").unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!((report.unreadable, report.missing), (1, 0));
        let track = index.track(id).unwrap().unwrap();
        assert!(matches!(
            track.status,
            TrackStatus::Unreadable { since_ms: NOW, .. }
        ));
        assert_eq!(track.track.title.as_deref(), Some("Title of tone.m4a"));

        // A second scan with the file still unreadable changes nothing.
        let report = scan(&mut index, dir.path());
        assert_eq!((report.unreadable, report.removed), (0, 0));

        fs::write(&path, good).unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!(report.updated, 1);
        assert_eq!(status_of(&index, id), TrackStatus::Present);
    }

    #[test]
    fn a_damaged_file_stays_marked_and_is_not_read_again_until_it_changes() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let path = dir.path().join("tone.m4a");
        let id = id_of(&index, &path);
        fs::write(&path, b"damaged for good").unwrap();
        assert_eq!(scan(&mut index, dir.path()).unreadable, 1);

        // Months later, unchanged: not read, not removed, no new error.
        let report = scan_folder_at(&mut index, dir.path(), NOW + 90 * DAY).unwrap();
        assert_eq!((report.unreadable, report.removed), (0, 0));
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        let track = index.track(id).unwrap().unwrap();
        assert_eq!(track.track.title.as_deref(), Some("Title of tone.m4a"));
        assert!(matches!(
            track.status,
            TrackStatus::Unreadable {
                kind: ReadErrorKind::Content,
                ..
            }
        ));

        // Changed again (still damaged): read once more.
        fs::write(&path, b"damaged differently, and longer").unwrap();
        assert_eq!(scan(&mut index, dir.path()).unreadable, 1);
    }

    /// KAN-102: a track an older Kanade marked unreadable has no cause. The
    /// next scan reads its file once more, unchanged, to say it.
    #[test]
    fn a_file_marked_by_an_older_kanade_is_read_once_more_for_its_cause() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let id = id_of(&index, &dir.path().join("broken.mp3"));
        let cause = |index: &Index| match status_of(index, id) {
            TrackStatus::Unreadable { cause, .. } => cause,
            status => panic!("{status:?}"),
        };
        assert_eq!(cause(&index), Some(ReadCause::Text));
        index
            .conn
            .execute("UPDATE tracks SET status_cause = NULL", [])
            .unwrap();

        let report = scan(&mut index, dir.path());
        assert_eq!((report.unreadable, report.marked), (1, 1));
        assert_eq!(report.errors[0].message, "Pas du son : du texte");
        assert_eq!(cause(&index), Some(ReadCause::Text));
        let report = scan(&mut index, dir.path());
        assert_eq!((report.unreadable, report.marked), (0, 0));
    }

    /// KAN-102: refused by Windows, then held by a program: the cause
    /// follows, not the date it stopped reading.
    #[cfg(windows)]
    #[test]
    fn the_cause_of_a_file_out_of_reach_follows_what_windows_says() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let path = dir.path().join("tone.ogg");
        let id = id_of(&index, &path);
        tagged_copy("tone.ogg", &path, "Retagged");
        let hold = |path: &Path| {
            let mut options = fs::OpenOptions::new();
            options.read(true).share_mode(0).open(path).unwrap()
        };
        let _lock = hold(&path);
        // A new file being written is in no index yet: nothing marked for it.
        let copied = dir.path().join("en cours.ogg");
        tagged_copy("tone.ogg", &copied, "En cours");
        let _copy = hold(&copied);
        let report = scan(&mut index, dir.path());
        assert_eq!((report.unreadable, report.marked), (2, 1));
        index
            .conn
            .execute(
                "UPDATE tracks SET status_cause = 'refused' WHERE id = ?1",
                [id.0],
            )
            .unwrap();

        let report = scan_folder_at(&mut index, dir.path(), NOW + DAY).unwrap();
        assert_eq!(report.marked, 1);
        let TrackStatus::Unreadable {
            since_ms, cause, ..
        } = status_of(&index, id)
        else {
            panic!("{:?}", status_of(&index, id));
        };
        assert_eq!((since_ms, cause), (NOW, Some(ReadCause::Locked)));
        let report = scan_folder_at(&mut index, dir.path(), NOW + DAY).unwrap();
        assert_eq!(report.marked, 0);
    }

    #[test]
    fn damaged_and_hostile_files_never_stop_a_scan_and_are_read_once() {
        let dir = tempfile::tempdir().unwrap();
        for (name, _) in FIXTURES {
            let bytes = fs::read(fixture(name)).unwrap();
            let (stem, ext) = name.split_once('.').unwrap();
            for cut in [0, 7, bytes.len() / 3, bytes.len() - 5] {
                fs::write(
                    dir.path().join(format!("{stem}-{cut}.{ext}")),
                    &bytes[..cut],
                )
                .unwrap();
            }
            let mut flipped = bytes;
            for at in (0..flipped.len()).step_by(97) {
                flipped[at] ^= 0xA5;
            }
            fs::write(dir.path().join(format!("{stem}-flipped.{ext}")), flipped).unwrap();
        }
        let files = FIXTURES.len() * 5;

        let mut index = Index::open_in_memory().unwrap();
        let report = scan(&mut index, dir.path());
        // Each file is either read (lofty makes the best of it) or indexed
        // as unreadable, with its error.
        assert_eq!(report.added + report.unreadable, files, "{report:?}");
        assert_eq!(report.errors.len(), report.unreadable);
        assert_eq!(index.count().unwrap(), files as u64);
        let panics: Vec<_> = index
            .tracks()
            .unwrap()
            .into_iter()
            .filter(|t| {
                matches!(
                    t.status,
                    TrackStatus::Unreadable {
                        kind: ReadErrorKind::Panic,
                        ..
                    }
                )
            })
            .collect();
        assert!(panics.is_empty(), "lofty panicked (report it): {panics:#?}");

        let report = scan(&mut index, dir.path());
        assert_eq!(report.unchanged, files);
        assert!(report.errors.is_empty(), "{:?}", report.errors);
    }

    #[test]
    fn a_report_keeps_the_first_1000_errors_and_counts_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..MAX_ERRORS_KEPT + 5 {
            fs::write(dir.path().join(format!("broken-{i}.mp3")), b"not audio").unwrap();
        }
        let mut index = Index::open_in_memory().unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!(report.errors.len(), MAX_ERRORS_KEPT);
        assert_eq!(report.errors_omitted, 5);
        assert_eq!(report.unreadable, MAX_ERRORS_KEPT + 5);
    }

    /// A file another program holds open without sharing it, as a tag editor
    /// A file locked for more than 30 days leaves, like a missing one.
    #[cfg(windows)]
    #[test]
    fn a_file_locked_for_more_than_30_days_leaves() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let path = dir.path().join("tone.ogg");
        let id = id_of(&index, &path);
        tagged_copy("tone.ogg", &path, "Retagged");
        let _lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();

        scan(&mut index, dir.path());
        assert!(matches!(
            status_of(&index, id),
            TrackStatus::Unreadable {
                kind: ReadErrorKind::Access,
                ..
            }
        ));
        let report = scan_folder_at(&mut index, dir.path(), NOW + 30 * DAY).unwrap();
        assert_eq!(report.removed, 0, "30 days: kept");
        let report = scan_folder_at(&mut index, dir.path(), NOW + 31 * DAY).unwrap();
        assert_eq!(report.removed, 1);
        assert!(index.track(id).unwrap().is_none());
    }

    /// A file another program holds open without sharing it, as a tag editor
    /// or an antivirus may: the track stays, unreadable, then comes back.
    #[cfg(windows)]
    #[test]
    fn a_locked_file_stays_in_the_index_then_comes_back() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let path = dir.path().join("tone.ogg");
        let id = id_of(&index, &path);
        // Retagged, so the scan has to read it again.
        tagged_copy("tone.ogg", &path, "Retagged while locked");
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();

        let report = scan(&mut index, dir.path());
        assert_eq!((report.unreadable, report.missing), (1, 0), "{report:?}");
        assert!(matches!(
            status_of(&index, id),
            TrackStatus::Unreadable { .. }
        ));

        drop(lock);
        let report = scan(&mut index, dir.path());
        assert_eq!(report.updated, 1);
        let track = index.track(id).unwrap().unwrap();
        assert_eq!(track.status, TrackStatus::Present);
        assert_eq!(track.track.title.as_deref(), Some("Retagged while locked"));
    }

    #[test]
    fn a_missing_folder_leaves_the_index_untouched() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let gone = dir.path().join("Unplugged drive");
        let err = scan_folder_at(&mut index, &gone, NOW).unwrap_err();
        assert!(matches!(err, LibraryError::RootUnavailable { .. }));
        assert_eq!(index.count().unwrap(), indexed());
        assert!(
            index
                .tracks()
                .unwrap()
                .iter()
                .all(|t| !matches!(t.status, TrackStatus::Missing { .. }))
        );
    }

    #[test]
    fn scanning_one_folder_leaves_the_others_alone() {
        let first = library();
        let second = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, first.path());
        let report = scan(&mut index, second.path());
        // The same files: copies, not moves, since the first ones are there.
        assert_eq!((report.added, report.moved), (listed(), 0));

        fs::remove_file(second.path().join("tone.mp3")).unwrap();
        let report = scan(&mut index, second.path());
        assert_eq!(report.missing, 1);
        let first_mp3 = id_of(&index, &first.path().join("tone.mp3"));
        assert_eq!(status_of(&index, first_mp3), TrackStatus::Present);
    }

    // --- Windows paths (KAN-25) ---------------------------------------------

    /// The same folder written three ways: one set of rows, nothing read
    /// again, and a deleted file still noticed.
    #[cfg(windows)]
    #[test]
    fn a_root_written_three_ways_is_one_library() {
        let dir = library();
        let plain = dir.path().to_str().unwrap().to_owned();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        for spelling in [
            plain.to_uppercase(),
            format!("{}/", plain.replace('\\', "/").to_lowercase()),
            format!(r"\\?\{plain}\"),
        ] {
            let report = scan(&mut index, Path::new(&spelling));
            assert_eq!(report.unchanged, listed() + 1, "{spelling}");
            assert_eq!(
                (report.added, report.updated, report.missing),
                (0, 0, 0),
                "{spelling}"
            );
        }
        assert_eq!(index.count().unwrap(), indexed());

        let id = id_of(&index, &dir.path().join("tone.flac"));
        fs::remove_file(dir.path().join("tone.flac")).unwrap();
        let report = scan(&mut index, Path::new(&plain.to_lowercase()));
        assert_eq!(report.missing, 1);
        assert!(matches!(status_of(&index, id), TrackStatus::Missing { .. }));
    }

    /// Folders nested past the old 260-character limit of Windows paths.
    #[test]
    fn a_tree_deeper_than_260_characters_is_scanned() {
        let dir = tempfile::tempdir().unwrap();
        let mut deep = dir.path().to_path_buf();
        for level in 0..6 {
            deep.push(format!(
                "{level} - a folder name long enough to go past the limit"
            ));
        }
        fs::create_dir_all(&deep).unwrap();
        let file = deep.join("tone.flac");
        assert!(file.to_str().unwrap().len() > 300);
        tagged_copy("tone.flac", &file, "Deep down");

        let mut index = Index::open_in_memory().unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!(report.added, 1, "{report:?}");
        let track = index.track(id_of(&index, &file)).unwrap().unwrap();
        assert_eq!(track.track.title.as_deref(), Some("Deep down"));
    }

    /// Names other tools make and Windows handles badly: outside the basic
    /// plane, a reserved name, a space before the extension. Opened through
    /// the \\?\ form, they are read like the others.
    #[cfg(windows)]
    #[test]
    fn unusual_names_are_read_too() {
        let dir = tempfile::tempdir().unwrap();
        let verbatim = |name: &str| {
            PathBuf::from(format!(
                r"\\?\{}\{name}",
                paths::normalize_root(dir.path()).unwrap().display()
            ))
        };
        let names = ["🎵 Ünïcödé.flac", "NUL.mp3", "trailing .ogg"];
        for name in names {
            let ext = name.rsplit('.').next().unwrap();
            let source = dir.path().join(format!("source.{ext}"));
            tagged_copy(&format!("tone.{ext}"), &source, name);
            fs::rename(&source, verbatim(name)).unwrap();
        }

        let mut index = Index::open_in_memory().unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!(report.added, names.len(), "{report:?}");
        let mut titles: Vec<String> = index
            .tracks()
            .unwrap()
            .into_iter()
            .filter_map(|t| t.track.title)
            .collect();
        titles.sort();
        let mut expected = names.map(str::to_owned).to_vec();
        expected.sort();
        assert_eq!(titles, expected);
    }

    /// A name that is not valid Unicode (a lone surrogate, which NTFS
    /// accepts): reported, the rest of the folder scanned.
    #[cfg(windows)]
    #[test]
    fn a_name_that_is_not_unicode_is_reported() {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;

        let dir = tempfile::tempdir().unwrap();
        let mut name: Vec<u16> = "bad ".encode_utf16().collect();
        name.push(0xD800);
        name.extend(".mp3".encode_utf16());
        fs::copy(
            fixture("tone.mp3"),
            dir.path().join(OsString::from_wide(&name)),
        )
        .unwrap();
        fs::copy(fixture("tone.wav"), dir.path().join("fine.wav")).unwrap();

        let mut index = Index::open_in_memory().unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!(report.added, 1);
        assert_eq!(report.errors.len(), 1, "{:?}", report.errors);
        assert!(report.errors[0].message.contains("caractères invalides"));
    }

    /// A file kept online only (OneDrive...): not read, so not downloaded,
    /// and an indexed one that goes online only is not taken for gone.
    #[cfg(windows)]
    #[test]
    fn online_only_files_are_not_read() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let id = id_of(&index, &dir.path().join("tone.opus"));

        let cloud = dir.path().join("cloud.mp3");
        fs::copy(fixture("tone.mp3"), &cloud).unwrap();
        set_offline(&cloud);
        set_offline(&dir.path().join("tone.opus"));

        let report = scan(&mut index, dir.path());
        assert_eq!(report.online_only, 2, "{report:?}");
        assert_eq!((report.added, report.missing), (0, 0));
        assert_eq!(status_of(&index, id), TrackStatus::Present);
        assert!(index.track_by_path(&stored(&cloud)).unwrap().is_none());
    }

    /// The attribute OneDrive puts on a file kept online only
    /// (FILE_ATTRIBUTE_OFFLINE), set with attrib.
    #[cfg(windows)]
    fn set_offline(path: &Path) {
        let status = std::process::Command::new("attrib")
            .arg("+O")
            .arg(path)
            .status()
            .unwrap();
        assert!(status.success());
    }

    /// « Les télécharger et les lire »: the user asked, the files are read.
    #[cfg(windows)]
    #[test]
    fn online_only_files_are_read_when_the_user_asks() {
        let dir = tempfile::tempdir().unwrap();
        let cloud = dir.path().join("cloud.mp3");
        fs::copy(fixture("tone.mp3"), &cloud).unwrap();
        set_offline(&cloud);
        let mut index = Index::open_in_memory().unwrap();
        let never = AtomicBool::new(false);
        let mut control = ScanControl {
            read_online_only: true,
            cancel: &never,
            progress: &mut |_| {},
            excluded: &Excluded::default(),
        };
        let report = scan_folder_with(&mut index, dir.path(), NOW, &mut control).unwrap();
        assert_eq!((report.added, report.online_only), (1, 0), "{report:?}");
    }

    // --- Progress and cancel (KAN-2) ----------------------------------------

    #[test]
    fn a_scan_tells_where_it_stands() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        let never = AtomicBool::new(false);
        let mut told: Vec<ScanProgress> = Vec::new();
        let report = {
            let mut control = ScanControl {
                read_online_only: false,
                cancel: &never,
                progress: &mut |p| told.push(p.clone()),
                excluded: &Excluded::default(),
            };
            scan_folder_with(&mut index, dir.path(), NOW, &mut control).unwrap()
        };
        let last = told.last().unwrap();
        // Every audio file, broken.mp3 included.
        assert_eq!(last.seen, listed() + 1);
        assert_eq!((last.added, last.errors), (report.added, 1));
        assert!(told.iter().any(|p| p.folder.ends_with("Untagged")));
        assert!(told.windows(2).all(|w| w[0].seen <= w[1].seen));

        // A deleted file shows as removed.
        fs::remove_file(dir.path().join("tone.mp3")).unwrap();
        told.clear();
        let mut control = ScanControl {
            read_online_only: false,
            cancel: &never,
            progress: &mut |p| told.push(p.clone()),
            excluded: &Excluded::default(),
        };
        scan_folder_with(&mut index, dir.path(), NOW, &mut control).unwrap();
        assert_eq!(told.last().unwrap().removed, 1);
    }

    /// The index as a list: path, title and status of each track.
    fn snapshot(index: &Index) -> Vec<(String, Option<String>, &'static str)> {
        index
            .tracks()
            .unwrap()
            .into_iter()
            .map(|t| {
                let status = match t.status {
                    TrackStatus::Present => "present",
                    TrackStatus::Unreadable { .. } => "unreadable",
                    TrackStatus::Missing { .. } => "missing",
                };
                (t.track.path, t.track.title, status)
            })
            .collect()
    }

    /// Stopped after three files, then scanned again: the same index as one
    /// full scan.
    #[test]
    fn a_cancelled_scan_keeps_what_it_read_and_the_next_one_finishes() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        let mut stop_after_three = |p: &ScanProgress| {
            if p.seen >= 3 {
                cancel.store(true, Ordering::Relaxed);
            }
        };
        let mut control = ScanControl {
            read_online_only: false,
            cancel: &cancel,
            progress: &mut stop_after_three,
            excluded: &Excluded::default(),
        };
        let report = scan_folder_with(&mut index, dir.path(), NOW, &mut control).unwrap();
        assert!(report.cancelled);
        let written = index.count().unwrap();
        assert!((1..indexed()).contains(&written), "{written}");

        let report = scan(&mut index, dir.path());
        assert!(!report.cancelled);
        let mut full = Index::open_in_memory().unwrap();
        scan(&mut full, dir.path());
        assert_eq!(snapshot(&index), snapshot(&full));
    }

    /// Files read again for a newer Kanade (KAN-26) go in the batches as
    /// the others do (KAN-85): a scan that stops dead halfway has saved
    /// those it read, and the next batch does not write them again.
    #[test]
    fn the_files_read_again_are_saved_batch_by_batch() {
        let dir = tempfile::tempdir().unwrap();
        let count = BATCH_SIZE * 2 + 3;
        for i in 0..count {
            fs::copy(
                fixture("tone.flac"),
                dir.path().join(format!("{i:04}.flac")),
            )
            .unwrap();
        }
        let mut index = Index::open_in_memory().unwrap();
        assert_eq!(scan(&mut index, dir.path()).added, count);
        index
            .conn
            .execute("UPDATE tracks SET read_version = 0", [])
            .unwrap();
        let never = AtomicBool::new(false);
        let mut stop_dead = |p: &ScanProgress| {
            assert!(p.seen <= BATCH_SIZE + 1, "Kanade stopped dead");
        };
        let mut control = ScanControl {
            read_online_only: false,
            cancel: &never,
            progress: &mut stop_dead,
            excluded: &Excluded::default(),
        };
        let crashed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            scan_folder_with(&mut index, dir.path(), NOW, &mut control)
        }));
        assert!(crashed.is_err());
        let read_again = |index: &Index| -> usize {
            index
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM tracks WHERE read_version = ?1",
                    [READ_VERSION],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap()
                .try_into()
                .unwrap()
        };
        assert_eq!(read_again(&index), BATCH_SIZE);

        let report = scan(&mut index, dir.path());
        assert_eq!(report.reread, count - BATCH_SIZE);
        assert_eq!(read_again(&index), count);
    }

    /// Several threads read (KAN-107), each file as long as it takes: the
    /// tracks still come into the index in the order of the folder.
    #[test]
    fn the_tracks_take_their_ids_in_the_order_of_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..AHEAD * 2 {
            let (name, _) = FIXTURES[i % FIXTURES.len()];
            fs::copy(fixture(name), dir.path().join(format!("{i:04}-{name}"))).unwrap();
        }
        let mut index = Index::open_in_memory().unwrap();
        assert_eq!(scan(&mut index, dir.path()).added, AHEAD * 2);
        let mut tracks = index.tracks().unwrap();
        tracks.sort_by_key(|t| t.id.0);
        let paths: Vec<&str> = tracks.iter().map(|t| t.track.path.as_str()).collect();
        assert!(paths.is_sorted(), "{paths:?}");
    }

    /// Stopped while the last file was being read: nothing is said of it,
    /// nor of the files not walked.
    #[test]
    fn a_file_left_by_the_stop_cancels_the_scan() {
        let index = Index::open_in_memory().unwrap();
        let mut scan = Scan::new(HashMap::new(), NOW, false);
        let (answer, read) = std::sync::mpsc::sync_channel::<Read>(1);
        drop(answer);
        scan.walked = 1;
        scan.reading.push_back(Reading {
            path: r"D:\Musique\a.mp3".to_owned(),
            stamp: FileStamp {
                size: 1,
                modified_ms: 1,
            },
            lrc: r"d:\musique\a.lrc".to_owned(),
            known: None,
            again: false,
            read,
        });
        scan.settle(&index).unwrap();
        assert_eq!(
            scan.report,
            ScanReport {
                cancelled: true,
                ..ScanReport::default()
            }
        );
        // Nothing left to take, and nothing more is asked.
        scan.settle(&index).unwrap();
        assert!(scan.changes.is_empty());
        assert!(scan.stopped(&AtomicBool::new(false)));
    }

    /// A scan stopped before it walked every folder takes no file for gone.
    #[test]
    fn a_cancelled_scan_marks_nothing_missing() {
        let dir = library();
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let id = id_of(&index, &dir.path().join("tone.mp3"));
        fs::remove_file(dir.path().join("tone.mp3")).unwrap();

        let cancelled = AtomicBool::new(true);
        let mut control = ScanControl {
            read_online_only: false,
            cancel: &cancelled,
            progress: &mut |_| {},
            excluded: &Excluded::default(),
        };
        let report = scan_folder_with(&mut index, dir.path(), NOW, &mut control).unwrap();
        assert!(report.cancelled);
        assert_eq!(report.missing, 0);
        assert_eq!(status_of(&index, id), TrackStatus::Present);
    }

    /// KAN-49: a new track takes the rating of its file; a track rated in
    /// Kanade keeps its rating; one cleared in Kanade is not taken again
    /// until its file's rating changes; a track of an older Kanade, read
    /// again, takes its file's.
    #[test]
    fn a_track_takes_the_rating_of_its_file_when_it_has_none() {
        use crate::library::rating::WMP_EMAIL;
        use crate::library::rating::tests::{Ratings, add_ratings, popm, txxx};

        let dir = tempfile::tempdir().unwrap();
        let mp3 = dir.path().join("a.mp3");
        let flac = dir.path().join("b.flac");
        let ogg = dir.path().join("c.ogg");
        tagged_copy("tone.mp3", &mp3, "A");
        tagged_copy("tone.flac", &flac, "B");
        tagged_copy("tone.ogg", &ogg, "C");
        add_ratings(&mp3, Ratings::Id3v2(vec![popm(WMP_EMAIL, 196, 0)]));
        add_ratings(&flac, Ratings::Vorbis(vec![("RATING", "5")]));
        let mut index = Index::open_in_memory().unwrap();
        scan(&mut index, dir.path());
        let ratings = |index: &Index| -> Vec<i64> {
            [&mp3, &flac, &ogg]
                .iter()
                .map(|path| {
                    index
                        .conn
                        .query_row(
                            "SELECT rating FROM tracks WHERE id = ?1",
                            [id_of(index, path).0],
                            |r| r.get(0),
                        )
                        .unwrap()
                })
                .collect()
        };
        assert_eq!(ratings(&index), [4, 5, 0]);

        index
            .mark_tracks(&[id_of(&index, &flac)], None, Some(2))
            .unwrap();
        index
            .mark_tracks(&[id_of(&index, &mp3)], None, Some(0))
            .unwrap();
        add_ratings(&mp3, Ratings::Id3v2(vec![txxx("Other", "read again")]));
        add_ratings(&flac, Ratings::Vorbis(vec![("FMPS_RATING", "0.2")]));
        add_ratings(&ogg, Ratings::Vorbis(vec![("FMPS_RATING", "0.6")]));
        let report = scan(&mut index, dir.path());
        assert_eq!(report.updated, 3);
        assert_eq!(ratings(&index), [0, 2, 3]);

        add_ratings(
            &mp3,
            Ratings::Id3v2(vec![popm(WMP_EMAIL, 64, 0), txxx("Other", "again")]),
        );
        scan(&mut index, dir.path());
        assert_eq!(ratings(&index), [2, 2, 3]);

        index
            .conn
            .execute_batch("UPDATE tracks SET read_version = 1, details = '{}', rating = 0")
            .unwrap();
        let report = scan(&mut index, dir.path());
        assert_eq!(report.reread, 3);
        assert_eq!(ratings(&index), [2, 5, 3]);
    }
}
