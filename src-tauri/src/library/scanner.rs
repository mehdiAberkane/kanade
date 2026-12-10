//! The scans run on a thread of their own, one at a time, in the order
//! asked: the interface never waits for one. A library is scanned once at a
//! time: asking again while its scan waits or runs does nothing.
//!
//! The same thread brings up to date the folders the watcher saw change
//! (KAN-27): a quiet update, which the interface does not show as a scan,
//! told only when it changed something.

use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde::Serialize;

use super::fingerprint;
use super::index::{Index, TrackId};
use super::libraries::{LastScan, LibraryId};
use super::paths;
use super::scan::{ScanControl, ScanProgress, ScanReport, scan_folder_with};
use super::track::FileStamp;
use crate::store;

/// How often a running scan tells where it stands, at most.
pub const PROGRESS_EVERY: Duration = Duration::from_millis(250);

/// What the scans tell the interface (Tauri events in the app).
pub trait ScanEvents: Send + Sync + 'static {
    /// The libraries or their scans changed: the interface reads them again.
    fn changed(&self);
    /// Where the running scan of `library` stands.
    fn progress(&self, library: LibraryId, progress: &ScanProgress);
    /// What a watch update changed in `library`, when it changed something.
    fn updated(&self, library: LibraryId, update: &WatchUpdate);
}

/// What a watch update changed: for the line « 12 morceaux ajoutés ».
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchUpdate {
    pub added: usize,
    /// Files read again, files moved, and tracks whose `.lrc` came or went.
    pub updated: usize,
    /// Tracks whose file is gone, or which left the index.
    pub removed: usize,
}

impl WatchUpdate {
    fn add(&mut self, report: &ScanReport) {
        self.added += report.added;
        self.updated += report.updated + report.moved + report.lyrics;
        self.removed += report.missing + report.removed;
    }

    fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// Where a library's scan stands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum ScanState {
    Idle,
    Queued,
    Scanning { progress: ScanProgress },
}

/// What a job brings up to date in its library.
enum Scope {
    /// Its whole folder: a scan, which the interface shows.
    All,
    /// Some of its folders, seen changing by the watcher: quiet.
    Folders(Vec<PathBuf>),
}

struct Job {
    library: LibraryId,
    read_online_only: bool,
    scope: Scope,
}

impl Job {
    fn is_scan_of(&self, library: LibraryId) -> bool {
        self.library == library && matches!(self.scope, Scope::All)
    }
}

struct Running {
    library: LibraryId,
    cancel: Arc<AtomicBool>,
    progress: ScanProgress,
    /// A watch update, not shown as a scan.
    quiet: bool,
}

#[derive(Default)]
struct State {
    queue: VecDeque<Job>,
    running: Option<Running>,
    stopping: bool,
    /// Tracks may be without a print (KAN-41): made when no scan waits.
    prints_due: bool,
    /// Libraries whose files Kanade is moving (KAN-29): their scans wait,
    /// and no print is made meanwhile. Once per hold.
    held: Vec<LibraryId>,
    /// Hashes of whole files a search of the duplicates made (KAN-105),
    /// to keep: written here, so that the search waits for no command.
    hashes: Vec<(TrackId, u64, FileStamp)>,
    /// Those hashes being written.
    keeping: bool,
}

/// What the scan thread does next.
enum Task {
    Scan(Job, Arc<AtomicBool>),
    /// No scan waits: a few prints.
    Prints,
    /// Hashes of whole files to keep (KAN-105).
    Hashes(Vec<(TrackId, u64, FileStamp)>),
    Stop,
}

/// Tracks printed at a time, between two looks at the scans' queue.
const PRINT_BATCH: usize = 50;

/// Where the prints' round is (KAN-106), kept by the scan thread.
#[derive(Debug)]
struct Round {
    /// The tracks up to this one are looked at in this pass.
    after: TrackId,
    /// A job ran during the pass: the tracks it read again before `after`
    /// wait for one more pass from the start.
    again: bool,
    /// Tracks left because their file is online only, with the file as the
    /// index knew it: looked at again, this launch, only once it changed.
    online: HashMap<TrackId, FileStamp>,
}

impl Round {
    fn new() -> Self {
        Self {
            after: TrackId(0),
            again: false,
            online: HashMap::new(),
        }
    }

    /// A job of the scan thread ran. The round goes on where it was: the
    /// tracks it added come after; the ones it read again before `after`
    /// are left to one more pass.
    fn job_done(&mut self) {
        if self.after != TrackId(0) {
            self.again = true;
        }
    }
}

struct Shared {
    state: Mutex<State>,
    /// Signalled when a job is queued, when one ends, and to stop.
    wake: Condvar,
    events: Box<dyn ScanEvents>,
}

impl Shared {
    /// The scans' state. A panic elsewhere while holding it leaves it
    /// consistent (each change is one assignment): it is used as is.
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait<'a>(&self, guard: MutexGuard<'a, State>) -> MutexGuard<'a, State> {
        self.wake
            .wait(guard)
            .unwrap_or_else(PoisonError::into_inner)
    }
}

pub struct Scanner {
    queue: ScanQueue,
    worker: Option<JoinHandle<()>>,
}

/// The scans' queue, which the watcher holds too.
#[derive(Clone)]
pub struct ScanQueue {
    shared: Arc<Shared>,
}

impl Scanner {
    /// Starts the scan thread, which writes through `index`, a connection
    /// of its own (store::open_writer).
    pub fn start(index: Index, events: impl ScanEvents) -> Self {
        let shared = Arc::new(Shared {
            // The tracks of the last launches may be without a print.
            state: Mutex::new(State {
                prints_due: true,
                ..State::default()
            }),
            wake: Condvar::new(),
            events: Box::new(events),
        });
        let worker = {
            let shared = Arc::clone(&shared);
            thread::Builder::new()
                .name("kanade-scan".to_owned())
                .spawn(move || work(&shared, index))
                .expect("the scan thread could not start")
        };
        Self {
            queue: ScanQueue { shared },
            worker: Some(worker),
        }
    }

    /// The queue, for the watcher.
    pub fn queue(&self) -> ScanQueue {
        self.queue.clone()
    }

    /// Tells the interface that the libraries changed.
    pub fn changed(&self) {
        self.queue.changed();
    }

    /// See `ScanQueue::enqueue`.
    pub fn enqueue(&self, library: LibraryId, read_online_only: bool) -> bool {
        self.queue.enqueue(library, read_online_only)
    }

    /// See `ScanQueue::enqueue_folders`.
    pub fn enqueue_folders(&self, library: LibraryId, folders: Vec<PathBuf>) {
        self.queue.enqueue_folders(library, folders);
    }

    /// Keeps the hashes of whole files a search of the duplicates made
    /// (KAN-105), on this thread's connection: the search waits for no
    /// command writing, and no command for it.
    pub fn keep_hashes(&self, hashes: Vec<(TrackId, u64, FileStamp)>) {
        if hashes.is_empty() {
            return;
        }
        let shared = &self.queue.shared;
        shared.lock().hashes.extend(hashes);
        shared.wake.notify_all();
    }

    /// Stops the scan of `library`: out of the queue, or told to stop (it
    /// keeps what it read, see `ScanReport::cancelled`).
    pub fn cancel(&self, library: LibraryId) {
        self.queue.cancel(library);
    }

    /// Runs `f` once no scan or watch update of `library` waits or runs,
    /// and while none can start: a library is removed or moved without a
    /// scan writing its tracks back behind it. A running one is stopped
    /// first.
    pub fn without_scan_of<T>(&self, library: LibraryId, f: impl FnOnce() -> T) -> T {
        self.queue.without_scan_of(library, f)
    }

    pub fn state_of(&self, library: LibraryId) -> ScanState {
        self.queue.state_of(library)
    }

    /// Holds the scans of `library` until the hold is dropped: a running
    /// one is stopped first, and asked again afterwards; one asked meanwhile
    /// waits. A watch update running is let finish. Kanade moves the files
    /// of the library meanwhile (KAN-29): no scan sees them half moved.
    pub fn hold(&self, library: LibraryId) -> ScanHold {
        self.queue.hold(library)
    }

    /// Waits until no scan waits or runs, and every track that can be is
    /// printed: no file of the libraries is open any more (Windows does not
    /// rename the folder of a file open).
    #[cfg(test)]
    pub(crate) fn wait_idle(&self) {
        let shared = &self.queue.shared;
        let mut state = shared.lock();
        while state.running.is_some()
            || !state.queue.is_empty()
            || state.prints_due
            || !state.hashes.is_empty()
            || state.keeping
        {
            state = shared.wait(state);
        }
    }
}

impl ScanQueue {
    /// Tells the interface that the libraries changed.
    pub fn changed(&self) {
        self.shared.events.changed();
    }

    /// Queues a scan of `library`. Nothing when one already waits or runs
    /// (`false`), but a waiting one asked again to read the online-only
    /// files will read them. A watch update waiting is left to the scan.
    pub fn enqueue(&self, library: LibraryId, read_online_only: bool) -> bool {
        let mut state = self.shared.lock();
        if state
            .running
            .as_ref()
            .is_some_and(|r| r.library == library && !r.quiet)
        {
            return false;
        }
        if let Some(job) = state.queue.iter_mut().find(|j| j.is_scan_of(library)) {
            job.read_online_only |= read_online_only;
            return false;
        }
        state.queue.retain(|j| j.library != library);
        state.queue.push_back(Job {
            library,
            read_online_only,
            scope: Scope::All,
        });
        drop(state);
        self.shared.wake.notify_all();
        self.changed();
        true
    }

    /// Queues a quiet update of `folders` in `library`, seen changing by
    /// the watcher. Joins the one already waiting; nothing when a scan of
    /// the library waits, which covers them.
    pub fn enqueue_folders(&self, library: LibraryId, folders: Vec<PathBuf>) {
        let mut state = self.shared.lock();
        if state.queue.iter().any(|j| j.is_scan_of(library)) {
            return;
        }
        if let Some(Job {
            scope: Scope::Folders(waiting),
            ..
        }) = state.queue.iter_mut().find(|j| j.library == library)
        {
            waiting.extend(folders);
            return;
        }
        state.queue.push_back(Job {
            library,
            read_online_only: false,
            scope: Scope::Folders(folders),
        });
        drop(state);
        self.shared.wake.notify_all();
    }

    fn cancel(&self, library: LibraryId) {
        let mut state = self.shared.lock();
        let queued = state.queue.len();
        state.queue.retain(|j| j.library != library);
        let dequeued = state.queue.len() != queued;
        if let Some(running) = state.running.as_ref().filter(|r| r.library == library) {
            running.cancel.store(true, Ordering::Relaxed);
        }
        drop(state);
        if dequeued {
            self.changed();
        }
    }

    fn without_scan_of<T>(&self, library: LibraryId, f: impl FnOnce() -> T) -> T {
        let mut state = self.shared.lock();
        state.queue.retain(|j| j.library != library);
        while let Some(running) = state.running.as_ref().filter(|r| r.library == library) {
            running.cancel.store(true, Ordering::Relaxed);
            state = self.shared.wait(state);
        }
        // The lock is held: the scan thread cannot take a new job meanwhile.
        f()
    }

    fn hold(&self, library: LibraryId) -> ScanHold {
        let mut state = self.shared.lock();
        state.held.push(library);
        let mut rescan = false;
        while let Some(running) = state.running.as_ref().filter(|r| r.library == library) {
            if !running.quiet {
                running.cancel.store(true, Ordering::Relaxed);
                rescan = true;
            }
            state = self.shared.wait(state);
        }
        ScanHold {
            queue: self.clone(),
            library,
            rescan,
        }
    }

    /// A watch update is not shown: the library stays idle.
    fn state_of(&self, library: LibraryId) -> ScanState {
        let state = self.shared.lock();
        if let Some(running) = state
            .running
            .as_ref()
            .filter(|r| r.library == library && !r.quiet)
        {
            ScanState::Scanning {
                progress: running.progress.clone(),
            }
        } else if state.queue.iter().any(|j| j.is_scan_of(library)) {
            ScanState::Queued
        } else {
            ScanState::Idle
        }
    }
}

/// The scans of a library held (`Scanner::hold`), until dropped.
pub struct ScanHold {
    queue: ScanQueue,
    library: LibraryId,
    /// A scan was stopped for the hold: asked again after it.
    rescan: bool,
}

impl Drop for ScanHold {
    fn drop(&mut self) {
        {
            let mut state = self.queue.shared.lock();
            if let Some(at) = state.held.iter().position(|l| *l == self.library) {
                state.held.swap_remove(at);
            }
        }
        self.queue.shared.wake.notify_all();
        if self.rescan {
            self.queue.enqueue(self.library, false);
        }
    }
}

impl Drop for Scanner {
    /// Stops the running scan (what it read is kept) and the thread.
    fn drop(&mut self) {
        let shared = &self.queue.shared;
        {
            let mut state = shared.lock();
            state.stopping = true;
            state.queue.clear();
            if let Some(running) = &state.running {
                running.cancel.store(true, Ordering::Relaxed);
            }
        }
        shared.wake.notify_all();
        if let Some(worker) = self.worker.take() {
            // A panic of the thread has nothing left to tell at this point.
            let _ = worker.join();
        }
    }
}

/// The scan thread: one job after another, until the scanner stops; in
/// between, the prints of the tracks without one (KAN-41).
fn work(shared: &Shared, mut index: Index) {
    let mut round = Round::new();
    loop {
        match next_task(shared) {
            Task::Stop => return,
            Task::Hashes(hashes) => {
                // A database that no longer writes: the next search hashes
                // these files again.
                if let Err(error) = index.keep_hashes(&hashes) {
                    eprintln!("Kanade: hashes of whole files not kept: {error}");
                }
                shared.lock().keeping = false;
                shared.wake.notify_all();
            }
            Task::Prints => {
                // A scan asked meanwhile goes first: the round goes on after.
                let stop = || {
                    let state = shared.lock();
                    state.stopping
                        || !state.queue.is_empty()
                        || !state.held.is_empty()
                        || !state.hashes.is_empty()
                };
                let here = |path: &Path| {
                    fs::metadata(paths::for_io(path)).is_ok_and(|m| !paths::is_online_only(&m))
                };
                let more = print_some(&mut index, &mut round, stop, here);
                if !more {
                    shared.lock().prints_due = false;
                    shared.wake.notify_all();
                }
            }
            Task::Scan(job, cancel) => {
                let changed = match &job.scope {
                    Scope::All => {
                        shared.events.changed();
                        scan(shared, &mut index, &job, &cancel);
                        true
                    }
                    Scope::Folders(folders) => {
                        update(shared, &mut index, job.library, folders, &cancel)
                    }
                };
                {
                    let mut state = shared.lock();
                    state.running = None;
                    // New files, or files read again: a new round of prints.
                    state.prints_due = true;
                }
                round.job_done();
                shared.wake.notify_all();
                if changed {
                    shared.events.changed();
                }
            }
        }
    }
}

fn next_task(shared: &Shared) -> Task {
    let mut state = shared.lock();
    loop {
        if state.stopping {
            return Task::Stop;
        }
        if !state.hashes.is_empty() {
            state.keeping = true;
            return Task::Hashes(std::mem::take(&mut state.hashes));
        }
        let free = state
            .queue
            .iter()
            .position(|j| !state.held.contains(&j.library));
        if let Some(job) = free.and_then(|at| state.queue.remove(at)) {
            let cancel = Arc::new(AtomicBool::new(false));
            state.running = Some(Running {
                library: job.library,
                cancel: Arc::clone(&cancel),
                progress: ScanProgress::default(),
                quiet: matches!(job.scope, Scope::Folders(_)),
            });
            return Task::Scan(job, cancel);
        }
        if state.prints_due && state.held.is_empty() {
            return Task::Prints;
        }
        state = shared.wait(state);
    }
}

/// Prints a few tracks of the round; false once it is over. `stop`: a scan
/// asked meanwhile, which goes first. `here`: whether the file is on the
/// disk. A file only in the cloud is not read (that would download it): it
/// stays without a print, and is not looked at again until it changes.
fn print_some(
    index: &mut Index,
    round: &mut Round,
    stop: impl Fn() -> bool,
    here: impl Fn(&Path) -> bool,
) -> bool {
    let Ok(batch) = index.to_print(round.after, PRINT_BATCH) else {
        // A database that no longer reads: no prints, the scans go on.
        return false;
    };
    for item in &batch {
        if stop() {
            return true;
        }
        round.after = item.id;
        if round.online.get(&item.id) == Some(&item.stamp) {
            continue;
        }
        let path = Path::new(&item.path);
        if !here(path) {
            round.online.insert(item.id, item.stamp);
            continue;
        }
        round.online.remove(&item.id);
        if let Err(error) = index.set_print(item.id, item.stamp, fingerprint::print(path)) {
            // A database that no longer writes: the round ends, each print
            // would be decoded for nothing.
            eprintln!(
                "Kanade: the print of track {} was not kept: {error}",
                item.id.0
            );
            return false;
        }
    }
    if batch.len() == PRINT_BATCH {
        return true;
    }
    // The end of a pass: one more from the start if a job ran meanwhile.
    round.after = TrackId(0);
    std::mem::take(&mut round.again)
}

/// Scans one library and keeps how it ended.
fn scan(shared: &Shared, index: &mut Index, job: &Job, cancel: &AtomicBool) {
    // Removed while its scan waited, or a database that no longer reads:
    // nothing to scan, nowhere to say it.
    let Ok(Some(library)) = index.library(job.library) else {
        return;
    };
    let mut last_told: Option<Instant> = None;
    let mut progress = |progress: &ScanProgress| {
        if last_told.is_some_and(|at| at.elapsed() < PROGRESS_EVERY) {
            return;
        }
        last_told = Some(Instant::now());
        if let Some(running) = shared.lock().running.as_mut() {
            running.progress = progress.clone();
        }
        shared.events.progress(job.library, progress);
    };
    let excluded = library.exclusions.under(&library.root);
    let mut control = ScanControl {
        read_online_only: job.read_online_only,
        cancel,
        progress: &mut progress,
        excluded: &excluded,
    };
    let result = scan_folder_with(
        index,
        Path::new(&library.root),
        store::now_ms(),
        &mut control,
    );
    let ended_ms = store::now_ms();
    let recorded = match &result {
        Ok(report) => index.record_scan(
            job.library,
            &LastScan::of(report, ended_ms),
            Some(&report.errors),
        ),
        Err(error) => index.record_scan(job.library, &LastScan::failed(error, ended_ms), None),
    };
    // The database refused the summary: the interface keeps the previous
    // one, and the tracks the scan wrote are in.
    drop(recorded);
    // A database that no longer reads keeps them until the next scan.
    let _ = index.forget_strays();
}

/// Brings `folders` of `library` up to date, quietly: no progress, no
/// summary of a scan. Tells what changed, if anything; returns whether it
/// did.
fn update(
    shared: &Shared,
    index: &mut Index,
    library: LibraryId,
    folders: &[PathBuf],
    cancel: &AtomicBool,
) -> bool {
    let Ok(Some(library)) = index.library(library) else {
        return false;
    };
    let mut update = WatchUpdate::default();
    let excluded = library.exclusions.under(&library.root);
    for folder in folders_to_scan(&library.root, folders) {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        // A folder that went away meanwhile: the next update or scan of the
        // folder above it sees it.
        let Some(real) = still_under(&folder, &library.root) else {
            continue;
        };
        let mut control = ScanControl {
            read_online_only: false,
            cancel,
            progress: &mut |_| {},
            excluded: &excluded,
        };
        if let Ok(report) = scan_folder_with(index, &real, store::now_ms(), &mut control) {
            update.add(&report);
        }
    }
    if update.is_empty() {
        return false;
    }
    shared.events.updated(library.id, &update);
    true
}

/// The folders to walk for changes seen at `changed`: for each, the
/// deepest folder on the way from `root` down to it that is on the disk;
/// none outside `root`, none twice, none inside another.
fn folders_to_scan(root: &str, changed: &[PathBuf]) -> Vec<PathBuf> {
    let mut folders: Vec<PathBuf> = Vec::new();
    for path in changed {
        let Some(folder) = real_folder(root, path) else {
            continue;
        };
        let text = folder.to_string_lossy();
        if folders
            .iter()
            .any(|kept| paths::is_under(&text, &kept.to_string_lossy()))
        {
            continue;
        }
        folders.retain(|kept| !paths::is_under(&kept.to_string_lossy(), &text));
        folders.push(folder);
    }
    folders
}

/// `folder` as Windows resolves it, if it is still under `root` (KAN-82):
/// none for a folder made a link since it was chosen, or gone.
fn still_under(folder: &Path, root: &str) -> Option<PathBuf> {
    let real = paths::normalize_root(folder).ok()?;
    paths::is_under(&real.to_string_lossy(), root).then_some(real)
}

/// The deepest folder on the way from `root` down to `path` that is on the
/// disk, through real folders only (KAN-82): a link or a junction is never
/// gone through, as the scan of the whole library does not follow them,
/// and the folder it leads to (a network share) is never touched;
/// `symlink_metadata` reads a link without following it. None when `path`
/// is not under `root`.
fn real_folder(root: &str, path: &Path) -> Option<PathBuf> {
    if !paths::is_under(&path.to_string_lossy(), root) {
        return None;
    }
    let mut folder = PathBuf::from(root);
    let depth = folder.components().count();
    for part in path.components().skip(depth) {
        // `..` would climb out while the text stays under the root.
        if !matches!(part, Component::Normal(_)) {
            break;
        }
        let next = folder.join(part);
        match fs::symlink_metadata(paths::for_io(&next)) {
            // False for a link or a junction to a folder.
            Ok(metadata) if metadata.is_dir() => folder = next,
            _ => break,
        }
    }
    Some(folder)
}

/// Events kept for the tests to read.
#[cfg(test)]
#[derive(Default, Clone)]
pub(crate) struct Recorder {
    pub changes: Arc<std::sync::atomic::AtomicUsize>,
    pub progress: Arc<Mutex<Vec<(LibraryId, ScanProgress)>>>,
    pub updates: Arc<Mutex<Vec<(LibraryId, WatchUpdate)>>>,
}

#[cfg(test)]
impl ScanEvents for Recorder {
    fn changed(&self) {
        self.changes.fetch_add(1, Ordering::Relaxed);
    }

    fn progress(&self, library: LibraryId, progress: &ScanProgress) {
        self.progress
            .lock()
            .unwrap()
            .push((library, progress.clone()));
    }

    fn updated(&self, library: LibraryId, update: &WatchUpdate) {
        self.updates.lock().unwrap().push((library, update.clone()));
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::mpsc;

    use super::*;
    use crate::library::libraries::{ScanOutcome, TooBroad};
    use crate::library::scan::scan_folder_at;
    use crate::library::track::tests::{FIXTURES, tagged_copy};

    struct Setup {
        root: std::path::PathBuf,
        index: Index,
        scanner: Scanner,
        events: Recorder,
        /// Last: the fields go in their order, and Windows removes no
        /// folder whose files the scanner still has open.
        _dir: tempfile::TempDir,
    }

    /// A database with one library of every fixture, and a scanner on it.
    fn setup() -> Setup {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Musique");
        fs::create_dir(&root).unwrap();
        for (name, _) in FIXTURES {
            tagged_copy(name, &root.join(name), name);
        }
        let opened = store::open(&dir.path().join("data"), store::now_ms()).unwrap();
        let writer = store::open_writer(&dir.path().join("data")).unwrap();
        let events = Recorder::default();
        Setup {
            root,
            index: opened.index,
            scanner: Scanner::start(writer, events.clone()),
            events,
            _dir: dir,
        }
    }

    #[test]
    fn a_queued_scan_runs_on_its_thread_and_is_kept() {
        let mut s = setup();
        let library = s
            .index
            .add_library(&s.root, &TooBroad::default(), 1)
            .unwrap();
        assert_eq!(s.scanner.state_of(library.id), ScanState::Idle);
        assert!(s.scanner.enqueue(library.id, false));
        s.scanner.wait_idle();

        let last = s.index.library(library.id).unwrap().unwrap().last_scan;
        let last = last.unwrap();
        assert_eq!(last.outcome, ScanOutcome::Done);
        assert_eq!(last.added, FIXTURES.len());
        assert_eq!(s.index.count_under(&library.root).unwrap(), FIXTURES.len());
        assert_eq!(s.scanner.state_of(library.id), ScanState::Idle);
        // Queued, started, ended.
        assert!(told(&s.events, 3) >= 3);
        // The first step at least was told.
        let progress = s.events.progress.lock().unwrap();
        assert!(progress.iter().all(|(id, _)| *id == library.id));
        assert!(!progress.is_empty());
    }

    #[test]
    fn an_offline_folder_is_kept_as_such() {
        let mut s = setup();
        let library = s
            .index
            .add_library(&s.root, &TooBroad::default(), 1)
            .unwrap();
        s.scanner.enqueue(library.id, false);
        s.scanner.wait_idle();
        let unplugged = s.root.with_file_name("Unplugged");
        fs::rename(&s.root, &unplugged).unwrap();

        s.scanner.enqueue(library.id, false);
        s.scanner.wait_idle();
        let last = s
            .index
            .library(library.id)
            .unwrap()
            .unwrap()
            .last_scan
            .unwrap();
        assert!(matches!(last.outcome, ScanOutcome::Unavailable { .. }));
        // Its tracks stay.
        assert_eq!(s.index.count_under(&library.root).unwrap(), FIXTURES.len());

        // Plugged back: nothing read again.
        fs::rename(&unplugged, &s.root).unwrap();
        s.scanner.enqueue(library.id, false);
        s.scanner.wait_idle();
        let last = s
            .index
            .library(library.id)
            .unwrap()
            .unwrap()
            .last_scan
            .unwrap();
        assert_eq!(last.outcome, ScanOutcome::Done);
        assert_eq!((last.unchanged, last.added), (FIXTURES.len(), 0));
    }

    /// Events that block the scan thread at its first progress until the
    /// test lets it go: what waits or runs can then be looked at.
    struct Gate {
        reached: Mutex<Option<mpsc::Sender<()>>>,
        open: Mutex<mpsc::Receiver<()>>,
    }

    impl ScanEvents for Gate {
        fn changed(&self) {}
        fn progress(&self, _: LibraryId, _: &ScanProgress) {
            if let Some(reached) = self.reached.lock().unwrap().take() {
                reached.send(()).unwrap();
                self.open.lock().unwrap().recv().unwrap();
            }
        }
        fn updated(&self, _: LibraryId, _: &WatchUpdate) {}
    }

    #[test]
    fn one_scan_per_library_and_a_waiting_one_can_be_dropped() {
        let s = setup();
        let mut index = s.index;
        let first = index.add_library(&s.root, &TooBroad::default(), 1).unwrap();
        let other = s.root.with_file_name("Autre");
        fs::create_dir(&other).unwrap();
        let second = index.add_library(&other, &TooBroad::default(), 1).unwrap();
        drop(s.scanner);

        let (reached_tx, reached) = mpsc::channel();
        let (open, open_rx) = mpsc::channel();
        let writer = store::open_writer(&s.root.with_file_name("data")).unwrap();
        let scanner = Scanner::start(
            writer,
            Gate {
                reached: Mutex::new(Some(reached_tx)),
                open: Mutex::new(open_rx),
            },
        );
        assert!(scanner.enqueue(first.id, false));
        reached.recv().unwrap();
        // The first one runs, held at its first step.
        assert!(matches!(
            scanner.state_of(first.id),
            ScanState::Scanning { .. }
        ));
        assert!(!scanner.enqueue(first.id, false), "a second click");
        assert!(scanner.enqueue(second.id, false));
        assert!(!scanner.enqueue(second.id, true));
        assert_eq!(scanner.state_of(second.id), ScanState::Queued);
        scanner.cancel(second.id);
        assert_eq!(scanner.state_of(second.id), ScanState::Idle);

        open.send(()).unwrap();
        scanner.wait_idle();
        assert!(
            index
                .library(second.id)
                .unwrap()
                .unwrap()
                .last_scan
                .is_none()
        );
        assert_eq!(
            index
                .library(first.id)
                .unwrap()
                .unwrap()
                .last_scan
                .unwrap()
                .outcome,
            ScanOutcome::Done
        );
    }

    #[test]
    fn a_running_scan_stops_when_asked_and_keeps_what_it_read() {
        let s = setup();
        let mut index = s.index;
        let library = index.add_library(&s.root, &TooBroad::default(), 1).unwrap();
        drop(s.scanner);
        let (reached_tx, reached) = mpsc::channel();
        let (open, open_rx) = mpsc::channel();
        let writer = store::open_writer(&s.root.with_file_name("data")).unwrap();
        let scanner = Scanner::start(
            writer,
            Gate {
                reached: Mutex::new(Some(reached_tx)),
                open: Mutex::new(open_rx),
            },
        );
        scanner.enqueue(library.id, false);
        reached.recv().unwrap();
        scanner.cancel(library.id);
        open.send(()).unwrap();
        scanner.wait_idle();
        let last = index
            .library(library.id)
            .unwrap()
            .unwrap()
            .last_scan
            .unwrap();
        assert_eq!(last.outcome, ScanOutcome::Cancelled);
        assert!(last.added < FIXTURES.len(), "{last:?}");
    }

    /// KAN-29: while Kanade moves a library's files, its scans wait; one
    /// stopped for it is asked again afterwards. The other libraries go on.
    #[test]
    fn the_scans_of_a_library_held_wait_for_it() {
        let s = setup();
        let mut index = s.index;
        let library = index.add_library(&s.root, &TooBroad::default(), 1).unwrap();
        let other = s.root.with_file_name("Autre");
        fs::create_dir(&other).unwrap();
        let second = index.add_library(&other, &TooBroad::default(), 1).unwrap();
        drop(s.scanner);
        let (reached_tx, reached) = mpsc::channel();
        let (open, open_rx) = mpsc::channel();
        let writer = store::open_writer(&s.root.with_file_name("data")).unwrap();
        let scanner = Scanner::start(
            writer,
            Gate {
                reached: Mutex::new(Some(reached_tx)),
                open: Mutex::new(open_rx),
            },
        );
        scanner.enqueue(library.id, false);
        reached.recv().unwrap();

        // Held while it scans: stopped, then the hold is there.
        let releaser = thread::spawn(move || {
            thread::sleep(Duration::from_millis(50));
            open.send(()).unwrap();
        });
        let hold = scanner.hold(library.id);
        releaser.join().unwrap();
        assert_eq!(scanner.state_of(library.id), ScanState::Idle);
        let stopped = index.library(library.id).unwrap().unwrap().last_scan;
        assert_eq!(stopped.map(|l| l.outcome), Some(ScanOutcome::Cancelled));
        // A scan asked meanwhile waits; another library's goes.
        scanner.enqueue(library.id, false);
        scanner.enqueue(second.id, false);
        let other_done = || {
            index
                .library(second.id)
                .unwrap()
                .unwrap()
                .last_scan
                .is_some()
        };
        let start = Instant::now();
        while !other_done() && start.elapsed() < Duration::from_secs(10) {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(other_done());
        assert_eq!(scanner.state_of(library.id), ScanState::Queued);

        drop(hold);
        scanner.wait_idle();
        let last = index
            .library(library.id)
            .unwrap()
            .unwrap()
            .last_scan
            .unwrap();
        assert_eq!(last.outcome, ScanOutcome::Done);
        assert_eq!(last.added, FIXTURES.len());
    }

    #[test]
    fn a_library_is_removed_only_once_its_scan_has_stopped() {
        let s = setup();
        let mut index = s.index;
        let library = index.add_library(&s.root, &TooBroad::default(), 1).unwrap();
        drop(s.scanner);
        let (reached_tx, reached) = mpsc::channel();
        let (open, open_rx) = mpsc::channel();
        let writer = store::open_writer(&s.root.with_file_name("data")).unwrap();
        let scanner = Arc::new(Scanner::start(
            writer,
            Gate {
                reached: Mutex::new(Some(reached_tx)),
                open: Mutex::new(open_rx),
            },
        ));
        scanner.enqueue(library.id, false);
        reached.recv().unwrap();

        // The removal waits for the scan, which is let go a moment later.
        let releaser = thread::spawn(move || {
            thread::sleep(Duration::from_millis(50));
            open.send(()).unwrap();
        });
        let removed =
            scanner.without_scan_of(library.id, || index.remove_library(library.id).unwrap());
        releaser.join().unwrap();
        // What the stopped scan wrote left with the library.
        assert_eq!(index.count().unwrap(), 0, "{removed} removed");
        assert!(index.libraries().unwrap().is_empty());

        // A scan asked for a library that is gone does nothing.
        scanner.enqueue(library.id, false);
        scanner.wait_idle();
        assert_eq!(index.count().unwrap(), 0);
    }

    /// An index of `count` tracks, none printed, their files nowhere: a
    /// print looked for is 0.
    fn unprinted(count: i64) -> Index {
        let mut index = Index::open_in_memory().unwrap();
        add_unprinted(&mut index, 1..=count);
        index
    }

    fn add_unprinted(index: &mut Index, numbers: std::ops::RangeInclusive<i64>) {
        let tracks = numbers
            .map(|i| {
                crate::library::Track::bare(
                    format!(r"D:\Musique\{i:04}.flac"),
                    FileStamp {
                        size: 1,
                        modified_ms: 1,
                    },
                )
            })
            .collect();
        index
            .apply(&crate::library::index::Changes {
                insert: tracks,
                ..Default::default()
            })
            .unwrap();
    }

    /// The tracks a round looks at, by number, until it pauses (`pause`
    /// says so before each) or ends; `online` are online only.
    fn look(
        index: &mut Index,
        round: &mut Round,
        online: &[i64],
        pause: impl Fn(usize) -> bool,
    ) -> (Vec<i64>, bool) {
        let looked = std::cell::RefCell::new(Vec::new());
        let more = print_some(
            index,
            round,
            || pause(looked.borrow().len()),
            |path| {
                let number: i64 = path.file_stem().unwrap().to_str().unwrap().parse().unwrap();
                looked.borrow_mut().push(number);
                !online.contains(&number)
            },
        );
        (looked.into_inner(), more)
    }

    /// Every track the round looks at until it ends.
    fn look_all(index: &mut Index, round: &mut Round, online: &[i64]) -> Vec<i64> {
        let mut all = Vec::new();
        loop {
            let (looked, more) = look(index, round, online, |_| false);
            all.extend(looked);
            if !more {
                return all;
            }
        }
    }

    /// KAN-106: after a job, the round goes on where it was, the tracks the
    /// job added first; then once more from the start for the ones it read
    /// again before; then it ends.
    #[test]
    fn the_round_of_prints_goes_on_after_a_job() {
        let mut index = unprinted(120);
        let mut round = Round::new();
        let (looked, more) = look(&mut index, &mut round, &[], |_| false);
        assert!(more);
        assert_eq!(looked, (1..=50).collect::<Vec<_>>());
        // A scan asked: the round pauses before its next track.
        let (looked, more) = look(&mut index, &mut round, &[], |n| n == 10);
        assert!(more);
        assert_eq!(looked, (51..=60).collect::<Vec<_>>());

        // The job reads track 7 again, and adds track 121.
        index
            .conn
            .execute("UPDATE tracks SET print = NULL WHERE id = 7", [])
            .unwrap();
        add_unprinted(&mut index, 121..=121);
        round.job_done();
        let mut expected: Vec<i64> = (61..=121).collect();
        expected.push(7);
        assert_eq!(look_all(&mut index, &mut round, &[]), expected);

        // A new round, no job meanwhile: nothing left, looked at once.
        assert_eq!(look_all(&mut index, &mut round, &[]), Vec::<i64>::new());
        round.job_done();
        assert_eq!(look_all(&mut index, &mut round, &[]), Vec::<i64>::new());
    }

    /// KAN-106: a file online only is looked at once, then left until it
    /// changes; it stays without a print.
    #[test]
    fn a_file_online_only_is_looked_at_again_once_it_changed() {
        let mut index = unprinted(3);
        let mut round = Round::new();
        assert_eq!(look_all(&mut index, &mut round, &[2]), [1, 2, 3]);
        for _ in 0..2 {
            round.job_done();
            assert_eq!(look_all(&mut index, &mut round, &[2]), Vec::<i64>::new());
        }
        index
            .conn
            .execute("UPDATE tracks SET modified_ms = 2 WHERE id = 2", [])
            .unwrap();
        assert_eq!(look_all(&mut index, &mut round, &[2]), [2]);
        // Downloaded since: printed.
        index
            .conn
            .execute("UPDATE tracks SET modified_ms = 3 WHERE id = 2", [])
            .unwrap();
        assert_eq!(look_all(&mut index, &mut round, &[]), [2]);
        let print: Option<i64> = index
            .conn
            .query_row("SELECT print FROM tracks WHERE id = 2", [], |r| r.get(0))
            .unwrap();
        assert_eq!(print, Some(0));
    }

    /// KAN-106: a print the database refuses ends the round: no more
    /// sound decoded for nothing.
    #[test]
    fn a_print_not_kept_ends_the_round() {
        let mut index = unprinted(3);
        index
            .conn
            .execute_batch(
                "CREATE TRIGGER refused BEFORE UPDATE OF print ON tracks \
                 BEGIN SELECT RAISE(ABORT, 'refused'); END;",
            )
            .unwrap();
        let mut round = Round::new();
        let (looked, more) = look(&mut index, &mut round, &[], |_| false);
        assert_eq!((looked, more), (vec![1], false));
    }

    /// KAN-41: once the scans are done, the tracks are printed; a file
    /// only in the cloud is not read for it.
    #[test]
    fn the_tracks_are_printed_once_the_scans_are_done() {
        let mut s = setup();
        let library = s
            .index
            .add_library(&s.root, &TooBroad::default(), 0)
            .unwrap();
        #[cfg(windows)]
        {
            let cloud = s.root.join("tone.wav");
            let status = std::process::Command::new("attrib")
                .arg("+O")
                .arg(&cloud)
                .status()
                .unwrap();
            assert!(status.success());
        }
        s.scanner.enqueue(library.id, true);
        s.scanner.wait_idle();
        let printed: Vec<(String, Option<i64>)> = s
            .index
            .tracks()
            .unwrap()
            .into_iter()
            .map(|t| {
                let print: Option<i64> = s
                    .index
                    .conn
                    .query_row("SELECT print FROM tracks WHERE id = ?1", [t.id.0], |r| {
                        r.get(0)
                    })
                    .unwrap();
                (t.track.format, print)
            })
            .collect();
        assert_eq!(printed.len(), FIXTURES.len());
        for (format, print) in printed {
            match format.as_str() {
                "Opus" => assert_eq!(print, Some(0), "{format}"),
                "WAV" if cfg!(windows) => assert_eq!(print, None, "{format}"),
                _ => assert!(print.is_some_and(|p| p != 0), "{format}: {print:?}"),
            }
        }
    }

    #[test]
    fn dropping_the_scanner_stops_its_thread() {
        let mut s = setup();
        let library = s
            .index
            .add_library(&s.root, &TooBroad::default(), 1)
            .unwrap();
        s.scanner.enqueue(library.id, false);
        drop(s.scanner);
        // The thread is joined: the database is free.
        assert!(s.index.library(library.id).unwrap().is_some());
    }

    /// How many times the interface was told the libraries changed, once it
    /// is `at_least` or after 5 s. The last one comes just after the scan
    /// thread is idle, so that the interface reads it idle.
    fn told(events: &Recorder, at_least: usize) -> usize {
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            let told = events.changes.load(Ordering::Relaxed);
            if told >= at_least || Instant::now() > end {
                return told;
            }
            thread::sleep(Duration::from_millis(10));
        }
    }

    /// A library of every fixture, scanned, and an album folder in it.
    fn scanned() -> (Setup, crate::library::Library, PathBuf) {
        let mut s = setup();
        let library = s
            .index
            .add_library(&s.root, &TooBroad::default(), 1)
            .unwrap();
        s.scanner.enqueue(library.id, false);
        s.scanner.wait_idle();
        // Queued, started, ended: all told before the test counts.
        told(&s.events, 3);
        let album = Path::new(&library.root).join("Album");
        fs::create_dir(&album).unwrap();
        (s, library, album)
    }

    /// The id of the track whose file is named `name`, anywhere.
    fn id_of(index: &Index, root: &str, name: &str) -> Option<crate::library::TrackId> {
        index
            .known_under(Path::new(root))
            .unwrap()
            .into_values()
            .find(|k| k.path.ends_with(name))
            .map(|k| k.id)
    }

    /// A junction at `link` to `target`, as `mklink /J` makes it: no right
    /// is needed, unlike a symbolic link.
    fn junction(link: &Path, target: &Path) {
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    fn an_update_goes_through_no_junction_and_a_scan_forgets_the_tracks_of_no_library() {
        let (mut s, library, album) = scanned();
        let outside = s._dir.path().join("Ailleurs");
        fs::create_dir(&outside).unwrap();
        tagged_copy(FIXTURES[0].0, &outside.join("dehors.mp3"), "Dehors");
        let link = album.join("Lien");
        junction(&link, &outside);
        let root = library.root.clone();
        assert_eq!(
            folders_to_scan(&root, &[link.clone(), link.join("dehors.mp3")]),
            vec![album]
        );
        let outside_root = paths::normalize_root(&outside).unwrap();
        let outside_tracks = |index: &Index| index.count_under(&outside_root.to_string_lossy());

        // The watcher sees the junction made, or a file behind it.
        s.scanner
            .queue()
            .enqueue_folders(library.id, vec![link.clone(), link.join("dehors.mp3")]);
        s.scanner.wait_idle();
        assert_eq!(outside_tracks(&s.index).unwrap(), 0);
        // The album walked has nothing new: nothing told.
        assert!(s.events.updates.lock().unwrap().is_empty());

        // A track an update put there before KAN-82: gone at the next scan.
        scan_folder_at(&mut s.index, &outside, store::now_ms()).unwrap();
        assert_eq!(outside_tracks(&s.index).unwrap(), 1);
        assert!(s.scanner.enqueue(library.id, false));
        s.scanner.wait_idle();
        assert_eq!(outside_tracks(&s.index).unwrap(), 0);
        assert_eq!(s.index.count_under(&root).unwrap(), FIXTURES.len());
    }

    #[test]
    fn a_folder_that_climbs_out_or_turned_into_a_link_is_not_walked() {
        let (s, library, album) = scanned();
        // `..` keeps the text under the root, not the folder: the walk
        // stops before it.
        assert_eq!(
            folders_to_scan(&library.root, &[album.join("..").join("..").join("data")]),
            vec![album.clone()]
        );
        // Resolved by Windows, just before the walk: a folder made a link
        // after it was chosen is left, as one gone.
        let outside = s._dir.path().join("Ailleurs");
        fs::create_dir(&outside).unwrap();
        assert_eq!(still_under(&album, &library.root), Some(album.clone()));
        fs::remove_dir(&album).unwrap();
        assert_eq!(still_under(&album, &library.root), None);
        junction(&album, &outside);
        assert_eq!(still_under(&album, &library.root), None);
    }

    #[test]
    fn a_watch_update_reads_its_folders_quietly_and_says_what_changed() {
        let (s, library, album) = scanned();
        let changes = s.events.changes.load(Ordering::Relaxed);
        let progress = s.events.progress.lock().unwrap().len();
        tagged_copy(FIXTURES[0].0, &album.join("new.mp3"), "Nouveau");

        s.scanner
            .queue()
            .enqueue_folders(library.id, vec![album.join("new.mp3")]);
        s.scanner.wait_idle();
        assert!(id_of(&s.index, &library.root, "new.mp3").is_some());
        assert_eq!(
            *s.events.updates.lock().unwrap(),
            vec![(
                library.id,
                WatchUpdate {
                    added: 1,
                    ..WatchUpdate::default()
                }
            )]
        );
        // Not a scan: no progress, the summary of the last scan untouched.
        assert_eq!(s.events.progress.lock().unwrap().len(), progress);
        assert_eq!(told(&s.events, changes + 1), changes + 1);
        let last = s.index.library(library.id).unwrap().unwrap().last_scan;
        assert_eq!(last.unwrap().added, FIXTURES.len());

        // Nothing changed: nothing told, even given the time.
        s.scanner.queue().enqueue_folders(library.id, vec![album]);
        s.scanner.wait_idle();
        thread::sleep(Duration::from_millis(100));
        assert_eq!(s.events.updates.lock().unwrap().len(), 1);
        assert_eq!(s.events.changes.load(Ordering::Relaxed), changes + 1);
    }

    #[test]
    fn a_moved_file_keeps_its_track_and_a_removed_folder_its_tracks_marked() {
        let (s, library, album) = scanned();
        let name = FIXTURES[1].0;
        let before = id_of(&s.index, &library.root, name).unwrap();
        let from = Path::new(&library.root).join(name);
        fs::rename(&from, album.join(name)).unwrap();
        s.scanner
            .queue()
            .enqueue_folders(library.id, vec![from, album.join(name)]);
        s.scanner.wait_idle();
        let known = s.index.known_under(&album).unwrap();
        assert_eq!(known.into_values().next().unwrap().id, before);
        assert_eq!(s.events.updates.lock().unwrap()[0].1.updated, 1);

        // The album folder deleted: the closest folder still there is read.
        fs::remove_dir_all(&album).unwrap();
        s.scanner
            .queue()
            .enqueue_folders(library.id, vec![album.join(name)]);
        s.scanner.wait_idle();
        assert_eq!(s.events.updates.lock().unwrap()[1].1.removed, 1);
        let gone = s.index.known_under(&album).unwrap();
        assert!(matches!(
            gone.into_values().next().unwrap().status,
            crate::library::TrackStatus::Missing { .. }
        ));
    }

    #[test]
    fn a_scan_covers_the_watch_updates_waiting_and_an_update_never_shows() {
        let s = setup();
        let mut index = s.index;
        let first = index.add_library(&s.root, &TooBroad::default(), 1).unwrap();
        let other = s.root.with_file_name("Autre");
        fs::create_dir(&other).unwrap();
        let second = index.add_library(&other, &TooBroad::default(), 1).unwrap();
        drop(s.scanner);

        let (reached_tx, reached) = mpsc::channel();
        let (open, open_rx) = mpsc::channel();
        let writer = store::open_writer(&s.root.with_file_name("data")).unwrap();
        let scanner = Scanner::start(
            writer,
            Gate {
                reached: Mutex::new(Some(reached_tx)),
                open: Mutex::new(open_rx),
            },
        );
        // The first library's scan runs, held at its first step: what
        // waits behind it can be looked at.
        assert!(scanner.enqueue(first.id, false));
        reached.recv().unwrap();
        let queue = scanner.queue();
        let waiting = || {
            queue
                .shared
                .lock()
                .queue
                .iter()
                .map(|j| match &j.scope {
                    Scope::All => (j.library, None),
                    Scope::Folders(f) => (j.library, Some(f.len())),
                })
                .collect::<Vec<_>>()
        };

        // Updates of a library join; one never shows as a scan.
        queue.enqueue_folders(second.id, vec![other.join("A")]);
        queue.enqueue_folders(second.id, vec![other.join("B")]);
        assert_eq!(waiting(), vec![(second.id, Some(2))]);
        assert_eq!(scanner.state_of(second.id), ScanState::Idle);
        // A scan replaces them, and covers those asked after it.
        assert!(scanner.enqueue(second.id, false));
        queue.enqueue_folders(second.id, vec![other.join("C")]);
        assert_eq!(waiting(), vec![(second.id, None)]);
        // An update of the library being scanned waits for the scan's end.
        queue.enqueue_folders(first.id, vec![s.root.join("A")]);
        assert_eq!(waiting(), vec![(second.id, None), (first.id, Some(1))]);
        assert!(matches!(
            scanner.state_of(first.id),
            ScanState::Scanning { .. }
        ));

        open.send(()).unwrap();
        scanner.wait_idle();
        assert!(
            index
                .library(second.id)
                .unwrap()
                .unwrap()
                .last_scan
                .is_some()
        );
    }

    #[test]
    fn the_folders_to_walk_are_the_closest_on_the_disk_inside_the_library() {
        let dir = tempfile::tempdir().unwrap();
        let root = paths::normalize_root(dir.path()).unwrap();
        let a = root.join("A");
        let b = root.join("A").join("B");
        let c = root.join("C");
        fs::create_dir_all(&b).unwrap();
        fs::create_dir(&c).unwrap();
        let root_text = root.to_string_lossy().into_owned();
        let elsewhere = tempfile::tempdir().unwrap();
        assert_eq!(
            folders_to_scan(
                &root_text,
                &[
                    b.join("song.mp3"),
                    a.join("gone").join("deeper"),
                    c.clone(),
                    elsewhere.path().to_path_buf(),
                    b.clone(),
                ],
            ),
            vec![a.clone(), c]
        );
        // A folder inside one already kept is not walked twice; the other
        // way round, the folder above replaces it.
        assert_eq!(folders_to_scan(&root_text, &[b, a.clone()]), vec![a]);
        assert_eq!(
            folders_to_scan(&root_text, &[root.join("nothing.mp3")]),
            vec![root.clone()]
        );
        assert!(folders_to_scan(&root_text, &[]).is_empty());
    }
}
