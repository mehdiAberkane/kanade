//! Files Windows hands to Kanade (KAN-74), and what becomes of them:
//!
//! - dropped on the window: kept here, named by a batch. The interface,
//!   which knows where they fell, says what to do: play them (the player's
//!   bar), add them to a playlist (the playlist open), or make their
//!   folders libraries (anywhere else, as before);
//! - opened from the Explorer (Kanade's « Ouvrir », « Ouvrir avec »): the
//!   paths of the command line, at launch or from a second launch, which
//!   the single instance hands over (lib.rs). The built-in player plays
//!   them at once, instead of its queue.
//!
//! The paths come from Windows only. The interface never sends one: a
//! batch, and what to do with it (KAN-23).

// Tauri hands a command its arguments by value, State included.
#![allow(clippy::needless_pass_by_value)]

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::audio::Skip;
use crate::commands::{self, Audio, Libraries, Playlists};
use crate::library::passing::Passing;
use crate::library::playback::PlayerChoice;
use crate::library::{DropReport, LibraryError, TrackId};
use crate::player::launch::Launcher;
use crate::player::registry::Registry;
use crate::player::{Environment, Outcome, TrackFile};
use crate::window::Attention;

/// Files dropped on the window: `Dropped`, for the interface to say what
/// becomes of them.
pub const FILES_DROPPED: &str = "files-dropped";
/// Files opened from the Explorer, played: `Opened`.
pub const FILES_OPENED: &str = "files-opened";

/// Batches kept: the interface answers a drop at once; a few more for a
/// notice still on screen, whose button opens the files elsewhere.
const KEPT: usize = 8;

/// Files that arrive less than this after the last ones join them in the
/// queue instead of replacing it: the Explorer starts one Kanade per file of
/// a selection opened at once. Measured on 15 files: 5 to 32 ms from one to
/// the next, 216 at most on a PC whose processor is full. Two files double
/// clicked one after the other are further apart: each plays at once
/// (KAN-135).
const TOGETHER: Duration = Duration::from_millis(500);

/// The files Windows handed to Kanade lately.
#[derive(Default)]
pub struct Handed {
    batches: Mutex<Batches>,
    /// Held while files opened are played: one opening at a time, so that
    /// those of a selection all reach the queue, in their order.
    turn: Mutex<()>,
}

/// Files opened from the Explorer, not played yet.
struct Arrival {
    paths: Vec<PathBuf>,
    /// Of the same selection as those before: they join them in the queue.
    together: bool,
}

#[derive(Default)]
struct Batches {
    last: u32,
    kept: VecDeque<(u32, Vec<PathBuf>)>,
    /// Whether the window asked for the files opened at launch: from then
    /// on, it hears them as events.
    asked: bool,
    /// Files opened before the window asked (at launch).
    unseen: Option<Opened>,
    /// Files that arrived, for `play_arrived`, in their order.
    waiting: VecDeque<Arrival>,
    /// Whether Kanade is starting: files wait for its player (`started`).
    starting: bool,
    /// When files last arrived.
    arrived_at: Option<Instant>,
    /// Whether one of those last played, or of their selection, plays.
    opened_plays: bool,
}

impl Handed {
    /// Of a Kanade that starts, opened with `paths` (none from the Start
    /// menu). The Explorer starts the next ones of a selection before this
    /// one is set up: they wait with it (KAN-135).
    pub fn launched(paths: Vec<PathBuf>) -> Self {
        let handed = Self::default();
        handed.lock().starting = true;
        if !paths.is_empty() {
            handed.arrive(paths, Instant::now());
        }
        handed
    }

    fn lock(&self) -> MutexGuard<'_, Batches> {
        self.batches.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The turn of an opening; the others wait for it.
    fn turn(&self) -> MutexGuard<'_, ()> {
        self.turn.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Files arrived at `at`, before any is read: a slow disk does not bring
    /// two openings closer. False while Kanade starts: `started` plays them.
    fn arrive(&self, paths: Vec<PathBuf>, at: Instant) -> bool {
        let mut batches = self.lock();
        // Windows hands them late while Kanade starts: no telling a
        // selection from a double click by the time. The same file twice is
        // an impatient one.
        let again = batches.starting && batches.waiting.iter().any(|w| w.paths == paths);
        if !again {
            let together = batches.arrived_at.is_some_and(|last| {
                batches.starting || at.saturating_duration_since(last) < TOGETHER
            });
            batches.arrived_at = Some(at);
            batches.waiting.push_back(Arrival { paths, together });
        }
        !batches.starting
    }

    /// Kanade has started, at `now`; whether files wait to be played. The
    /// last ones of their selection may have waited for it: they are handed
    /// right after.
    fn start(&self, now: Instant) -> bool {
        let mut batches = self.lock();
        batches.starting = false;
        let waiting = !batches.waiting.is_empty();
        if waiting {
            batches.arrived_at = Some(now);
        }
        waiting
    }

    /// The next files to play.
    fn next(&self) -> Option<Arrival> {
        self.lock().waiting.pop_front()
    }

    /// Whether one of the files last opened plays.
    fn plays(&self) -> bool {
        self.lock().opened_plays
    }

    /// `plays`: one of the files last opened, or of their selection, plays.
    fn set_plays(&self, plays: bool) {
        self.lock().opened_plays = plays;
    }

    /// Keeps `paths`; the batch that names them.
    pub fn put(&self, paths: Vec<PathBuf>) -> u32 {
        let mut batches = self.lock();
        batches.last = batches.last.wrapping_add(1);
        let batch = batches.last;
        if batches.kept.len() == KEPT {
            batches.kept.pop_front();
        }
        batches.kept.push_back((batch, paths));
        batch
    }

    fn paths(&self, batch: u32) -> Result<Vec<PathBuf>, LibraryError> {
        self.lock()
            .kept
            .iter()
            .find(|(kept, _)| *kept == batch)
            .map(|(_, paths)| paths.clone())
            .ok_or(LibraryError::NotHanded)
    }

    /// Files opened and played: kept for the window when it has not asked
    /// yet (at launch), added to those kept when they went together; given
    /// back when the window is to be told now.
    fn opened(&self, opened: Opened) -> Option<Opened> {
        let mut batches = self.lock();
        if batches.asked {
            return Some(opened);
        }
        batches.unseen = Some(match batches.unseen.take() {
            Some(kept) if opened.played.added => kept.with(opened),
            _ => opened,
        });
        None
    }

    /// What the window has not heard of the files opened at launch.
    fn unseen(&self) -> Option<Opened> {
        let mut batches = self.lock();
        batches.asked = true;
        batches.unseen.take()
    }
}

/// Files dropped on the window, kept by `put`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Dropped {
    pub batch: u32,
}

/// What playing handed files did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Played {
    /// Tracks the built-in player plays now, instead of its queue.
    pub played: usize,
    /// Of them, files out of every library: played in passing.
    pub passing: usize,
    /// Audio files in a format the built-in player does not read (APE,
    /// WMA…), left out: Windows' own player can open them.
    pub unread: usize,
    /// The first of them, by its title, for the window to name.
    pub first_unread: Option<String>,
    /// What is neither an audio file nor a folder, or no longer there.
    pub ignored: usize,
    /// Opened with others just before (a selection the Explorer opens one
    /// file at a time): after them in the queue, not instead of it.
    pub added: bool,
    /// Whether the player plays them now, or will after those before: not
    /// when the only one is damaged. Told to the window by the player.
    #[serde(skip)]
    pub plays: bool,
}

impl Played {
    /// Whether every file plays: otherwise, the window has something to say.
    const fn whole(&self) -> bool {
        self.plays && self.unread == 0 && self.ignored == 0
    }

    fn add(&mut self, other: &Self) {
        self.played += other.played;
        self.passing += other.passing;
        self.unread += other.unread;
        if self.first_unread.is_none() {
            self.first_unread.clone_from(&other.first_unread);
        }
        self.ignored += other.ignored;
    }
}

/// Files opened from the Explorer, and what playing them did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Opened {
    pub batch: u32,
    #[serde(flatten)]
    pub played: Played,
}

impl Opened {
    /// These files and the ones opened with them: what the window had not
    /// heard yet, said once. The batch is the one whose files Windows'
    /// player can open, if any.
    fn with(mut self, more: Self) -> Self {
        if self.played.unread == 0 {
            self.batch = more.batch;
        }
        self.played.add(&more.played);
        self
    }
}

/// The tracks of handed files, for a playlist.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandedTracks {
    /// The tracks of the index, in order.
    pub ids: Vec<TrackId>,
    /// Audio files out of every library: a playlist cannot hold them.
    pub outside: usize,
    pub ignored: usize,
}

/// The files of a command line, as Windows gives them with « Ouvrir »: the
/// program first, then the paths; one relative to `cwd` (typed in a
/// terminal) made whole. What does not exist is left.
pub fn files_of<S: AsRef<std::ffi::OsStr>>(args: &[S], cwd: &Path) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .map(|arg| cwd.join(arg.as_ref()))
        .filter(|path| path.exists())
        .collect()
}

/// Plays `paths` instead of the player's queue, or `after` it: tracks of
/// the index, or read in passing; those of a format the player does not
/// read left out.
fn play(
    libraries: &Libraries,
    audio: &Audio,
    paths: &[PathBuf],
    after: bool,
) -> Result<Played, LibraryError> {
    let service = libraries.get()?;
    let player = audio.get()?;
    let found = service.find_handed(paths, true);
    let mut played = Played {
        ignored: found.ignored,
        ..Played::default()
    };
    let mut ids = Vec::new();
    let handed: Vec<TrackId> = found.tracks.iter().map(|(_, id)| *id).collect();
    for (id, track) in handed.iter().copied().zip(service.playables(&handed)?) {
        match track {
            Some(track) if track.skip == Some(Skip::Format) => {
                played.unread += 1;
                played.first_unread.get_or_insert(track.title);
            }
            Some(_) => {
                played.passing += usize::from(Passing::is_passing(id));
                ids.push(id);
            }
            None => played.ignored += 1,
        }
    }
    played.played = ids.len();
    if !ids.is_empty() {
        let state = player.with(|engine| {
            if after {
                engine.enqueue(&ids, false);
            } else {
                engine.play(ids, 0);
            }
        });
        played.plays = after || state.playing;
    }
    Ok(played)
}

/// Files dropped on the mini player (KAN-78): played at once, instead of
/// the queue.
pub fn play_dropped(
    libraries: &Libraries,
    audio: &Audio,
    paths: &[PathBuf],
) -> Result<Played, LibraryError> {
    play(libraries, audio, paths, false)
}

/// The tracks of the index among `paths`, for a playlist.
fn tracks(libraries: &Libraries, paths: &[PathBuf]) -> Result<HandedTracks, LibraryError> {
    let found = libraries.get()?.find_handed(paths, false);
    Ok(HandedTracks {
        ids: found.ids(),
        outside: found.outside,
        ignored: found.ignored,
    })
}

/// The files of `paths` the built-in player does not read, opened by
/// Windows' own player for their format.
fn open_unread(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
    paths: &[PathBuf],
) -> Result<Outcome, LibraryError> {
    let service = libraries.get()?;
    let mut files = Vec::new();
    let found = service.find_handed(paths, true).tracks;
    let ids: Vec<TrackId> = found.iter().map(|(_, id)| *id).collect();
    for ((path, _), track) in found.iter().zip(service.playables(&ids)?) {
        if track.is_some_and(|track| track.skip == Some(Skip::Format)) {
            files.push(TrackFile::of(path.to_string_lossy().into_owned()));
        }
    }
    // The user asked for these files: one kept online comes down.
    env.play(&PlayerChoice::Default, &files, false, true)
}

/// Files dropped on the window: kept, and the window told.
pub fn dropped<R: Runtime>(app: &AppHandle<R>, paths: Vec<PathBuf>) {
    let batch = app.state::<Handed>().put(paths);
    let _ = app.emit(FILES_DROPPED, Dropped { batch });
}

/// Files chosen in Windows' picker (KAN-75): played as those opened from
/// the Explorer. False when one of them cannot play: the window says why.
pub fn opened<R: Runtime>(app: &AppHandle<R>, paths: Vec<PathBuf>) -> bool {
    if paths.is_empty() {
        return true;
    }
    !app.state::<Handed>().arrive(paths, Instant::now()) || play_arrived(app)
}

/// Kanade has its player: the files it was opened with are played, off the
/// main thread, then those that arrived while it started.
pub fn started<R: Runtime>(app: &AppHandle<R>) {
    if app.state::<Handed>().start(Instant::now()) {
        let app = app.clone();
        std::thread::spawn(move || play_arrived(&app));
    }
}

/// Plays the files that arrived, in their order. False when one of them
/// cannot play: the window says why.
fn play_arrived<R: Runtime>(app: &AppHandle<R>) -> bool {
    let handed = app.state::<Handed>();
    let _turn = handed.turn();
    let mut whole = true;
    while let Some(arrival) = handed.next() {
        whole &= play_arrival(app, &handed, &arrival);
    }
    whole
}

/// Files opened from the Explorer: played, and the window told once it
/// listens. Those of the same selection as the last ones join them in the
/// queue. False when one of them cannot play.
fn play_arrival<R: Runtime>(app: &AppHandle<R>, handed: &Handed, arrival: &Arrival) -> bool {
    let batch = handed.put(arrival.paths.clone());
    // Those before them may not play (a format not read, a damaged file):
    // the queue is still the one of before, which these replace.
    let after = arrival.together && handed.plays();
    // Without a database, there is no player: the window already says why.
    let Ok(mut played) = play(
        &app.state::<Libraries>(),
        &app.state::<Audio>(),
        &arrival.paths,
        after,
    ) else {
        handed.set_plays(after);
        return false;
    };
    played.added = arrival.together;
    handed.set_plays(after || played.plays);
    let whole = played.whole();
    if let Some(opened) = handed.opened(Opened { batch, played }) {
        let _ = app.emit(FILES_OPENED, opened);
    }
    whole
}

/// A second launch of Kanade, with its command line: its files go to this
/// one, whose window stays where it is, behind the Explorer or minimized
/// (KAN-121). Its button blinks in the taskbar when one cannot play, as only
/// the window says it. Without a file (the Start menu), the window comes to
/// the front.
pub fn second_launch<R: Runtime>(
    app: &AppHandle<R>,
    window: impl Attention,
    args: &[String],
    cwd: &str,
) {
    let at = Instant::now();
    let paths = files_of(args, Path::new(cwd));
    if paths.is_empty() {
        window.to_front();
        return;
    }
    if !app.state::<Handed>().arrive(paths, at) {
        return;
    }
    let app = app.clone();
    // Off the main thread: reading the files may take a moment.
    std::thread::spawn(move || {
        if !play_arrived(&app) {
            window.blink();
        }
    });
}

/// Plays a batch instead of the player's queue (dropped on its bar).
#[tauri::command(async)]
pub fn handed_play(
    batch: u32,
    handed: State<'_, Handed>,
    libraries: State<'_, Libraries>,
    audio: State<'_, Audio>,
) -> Result<Played, LibraryError> {
    play(&libraries, &audio, &handed.paths(batch)?, false)
}

/// The tracks of a batch, for a playlist (dropped on one open).
#[tauri::command(async)]
pub fn handed_tracks(
    batch: u32,
    handed: State<'_, Handed>,
    libraries: State<'_, Libraries>,
) -> Result<HandedTracks, LibraryError> {
    tracks(&libraries, &handed.paths(batch)?)
}

/// The folders of a batch made libraries (dropped anywhere else).
#[tauri::command(async)]
pub fn handed_libraries(
    batch: u32,
    handed: State<'_, Handed>,
    libraries: State<'_, Libraries>,
) -> Result<DropReport, LibraryError> {
    Ok(commands::dropped(&libraries, &handed.paths(batch)?))
}

/// The files of a batch the built-in player does not read, opened by
/// Windows' own player.
#[tauri::command(async)]
pub fn handed_open_windows(
    batch: u32,
    handed: State<'_, Handed>,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
) -> Result<Outcome, LibraryError> {
    open_unread(
        &libraries,
        &commands::windows_players(&playlists.0),
        &handed.paths(batch)?,
    )
}

/// The files opened at launch, before the window listened; from now on,
/// it hears them as `files-opened`.
#[tauri::command]
pub fn handed_unseen(handed: State<'_, Handed>) -> Option<Opened> {
    handed.unseen()
}

#[cfg(test)]
mod tests;
