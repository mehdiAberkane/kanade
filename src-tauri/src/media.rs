//! Windows' media controls (KAN-55): the media keys of the keyboard, and the
//! flyout Windows shows by the volume and on the lock screen (title, artist,
//! album, cover, buttons, progress), through Windows' SMTC by the crate
//! souvlaki.
//!
//! - The player's state reaches a thread of its own (`Feed`, one more
//!   `PlayerEvents`), which tells Windows only what changed (`Bridge`).
//! - A key pressed, or a button of the flyout, is a command of the engine
//!   (`press`), as the window's buttons are.
//!
//! Windows sits behind the trait `System`: a fake in the tests.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use tauri::{AppHandle, Manager, Runtime};

use crate::audio::{Engine, Library, Output, Playable, PlayerEvents, PlayerState};
use crate::library::TrackId;

/// The position is told this often while it plays, as Windows asks.
const POSITION_EVERY: Duration = Duration::from_secs(5);
/// A position this far from the one expected is a seek: told at once.
const JUMP: Duration = Duration::from_secs(2);
/// How far the flyout's « avance rapide » and « retour rapide » go.
const SKIP_BY: Duration = Duration::from_secs(10);
/// Kanade's icon, shown for a track without a cover.
const ICON: &[u8] = include_bytes!("../icons/128x128@2x.png");

/// What Windows shows of the track loaded.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Shown {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: Option<Duration>,
    /// Its cover, a JPEG in the cache; Kanade's icon without one.
    pub cover: Option<PathBuf>,
}

/// Where the player stands, for Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Playing,
    Paused,
    /// No track: the queue is empty.
    Stopped,
}

/// Windows' media controls, or a fake.
pub trait System {
    fn show(&mut self, shown: &Shown);
    fn status(&mut self, status: Status, position: Duration);
}

/// Tells Windows what changed of the player, and no more.
pub struct Bridge<S: System> {
    system: S,
    /// The track shown.
    current: Option<Playable>,
    status: Option<Status>,
    /// The position last told, and when (on the bridge's clock).
    told: (Duration, Duration),
}

impl<S: System> Bridge<S> {
    pub fn new(system: S) -> Self {
        Self {
            system,
            current: None,
            status: None,
            told: (Duration::ZERO, Duration::ZERO),
        }
    }

    /// The player's state, at `now`: a new track (or its tags changed), a
    /// pause, a seek. `cover` finds the file of a track's cover.
    pub fn state(
        &mut self,
        state: &PlayerState,
        cover: impl FnOnce(TrackId) -> Option<PathBuf>,
        now: Duration,
    ) {
        if state.current != self.current {
            self.current.clone_from(&state.current);
            self.system.show(&shown(state.current.as_ref(), cover));
        }
        let status = if state.playing {
            Status::Playing
        } else if state.current.is_some() {
            Status::Paused
        } else {
            Status::Stopped
        };
        let position = Duration::from_millis(state.position_ms);
        if Some(status) != self.status || self.jumped(position, now) {
            self.tell(status, position, now);
        }
    }

    /// Where the track playing is, a few times a second: told every few
    /// seconds, or at once after a seek.
    pub fn position(&mut self, position_ms: u64, now: Duration) {
        if self.status != Some(Status::Playing) {
            return;
        }
        let position = Duration::from_millis(position_ms);
        if now.saturating_sub(self.told.1) >= POSITION_EVERY || self.jumped(position, now) {
            self.tell(Status::Playing, position, now);
        }
    }

    /// Whether `position` is not where the track would be since last told.
    fn jumped(&self, position: Duration, now: Duration) -> bool {
        let (told, at) = self.told;
        let expected = if self.status == Some(Status::Playing) {
            told + now.saturating_sub(at)
        } else {
            told
        };
        position.abs_diff(expected) > JUMP
    }

    fn tell(&mut self, status: Status, position: Duration, now: Duration) {
        self.system.status(status, position);
        self.status = Some(status);
        self.told = (position, now);
    }
}

/// What Windows shows of `track`; blanks without one.
fn shown(track: Option<&Playable>, cover: impl FnOnce(TrackId) -> Option<PathBuf>) -> Shown {
    track.map_or_else(Shown::default, |track| Shown {
        title: track.title.clone(),
        artist: track.artist.clone().unwrap_or_default(),
        album: track.album.clone().unwrap_or_default(),
        duration: track.duration_ms.map(Duration::from_millis),
        // Its tags' cover, or its folder's.
        cover: cover(track.id),
    })
}

/// A key pressed, or a button of Windows' flyout: a command of the engine,
/// as the window's buttons are.
pub fn press<O: Output, L: Library>(engine: &mut Engine<O, L>, event: &MediaControlEvent) {
    match event {
        MediaControlEvent::Play => engine.resume(),
        MediaControlEvent::Pause => engine.pause(),
        MediaControlEvent::Toggle => engine.toggle(),
        MediaControlEvent::Next => engine.next(),
        MediaControlEvent::Previous => engine.previous(),
        // « Arrêt »: paused, back to the start of the track.
        MediaControlEvent::Stop => {
            engine.pause();
            engine.seek(Duration::ZERO);
        }
        MediaControlEvent::Seek(direction) => skip(engine, *direction, SKIP_BY),
        MediaControlEvent::SeekBy(direction, by) => skip(engine, *direction, *by),
        MediaControlEvent::SetPosition(MediaPosition(to)) => engine.seek(*to),
        // The volume, the shuffle, an address to open, the window to raise or
        // close: Windows does not send them.
        _ => {}
    }
}

/// Moves `by` in the track, never past its last second: « Suivant » goes to
/// the next one.
fn skip<O: Output, L: Library>(engine: &mut Engine<O, L>, direction: SeekDirection, by: Duration) {
    let at = engine.position();
    let to = match direction {
        SeekDirection::Forward => at + by,
        SeekDirection::Backward => at.saturating_sub(by),
    };
    let end = engine
        .state()
        .current
        .and_then(|track| track.duration_ms)
        .map(|ms| Duration::from_millis(ms).saturating_sub(Duration::from_secs(1)));
    engine.seek(end.map_or(to, |end| to.min(end)));
}

/// What the bridge's thread hears.
enum Update {
    State(Box<PlayerState>),
    Position(u64),
}

/// The player's events, on their way to Windows' controls; they go nowhere
/// when Windows refused them.
#[derive(Clone)]
pub struct Feed(mpsc::Sender<Update>);

impl PlayerEvents for Feed {
    // A bridge gone (Windows refused its controls) has no one left to tell.
    fn state(&self, state: &PlayerState) {
        let _ = self.0.send(Update::State(Box::new(state.clone())));
    }

    fn position(&self, position_ms: u64) {
        let _ = self.0.send(Update::Position(position_ms));
    }
}

/// Tells `bridge` what `updates` bring, until no feed is left.
fn run<S: System>(
    mut bridge: Bridge<S>,
    updates: &mpsc::Receiver<Update>,
    cover: impl Fn(TrackId) -> Option<PathBuf>,
) {
    let start = Instant::now();
    for update in updates {
        match update {
            Update::State(state) => bridge.state(&state, &cover, start.elapsed()),
            Update::Position(ms) => bridge.position(ms, start.elapsed()),
        }
    }
}

/// Windows' own controls, through souvlaki.
struct Smtc {
    controls: MediaControls,
    /// Kanade's icon, for a track without a cover: else the last one stays.
    icon: Option<PathBuf>,
}

impl System for Smtc {
    // What Windows refuses is not shown; the player plays on.
    fn show(&mut self, shown: &Shown) {
        let cover = cover_url(shown.cover.as_deref(), self.icon.as_deref());
        let _ = self
            .controls
            .set_metadata(metadata(shown, cover.as_deref()));
    }

    fn status(&mut self, status: Status, position: Duration) {
        let _ = self.controls.set_playback(playback(status, position));
    }
}

/// Where Windows finds the image to show: the cover, else Kanade's icon.
fn cover_url(cover: Option<&Path>, icon: Option<&Path>) -> Option<String> {
    cover
        .or(icon)
        .map(|file| format!("file://{}", file.display()))
}

/// What Windows is given of `shown`: every field, blank or not, so that
/// none of the track before stays.
fn metadata<'a>(shown: &'a Shown, cover_url: Option<&'a str>) -> MediaMetadata<'a> {
    MediaMetadata {
        title: Some(&shown.title),
        artist: Some(&shown.artist),
        album: Some(&shown.album),
        cover_url,
        duration: shown.duration,
    }
}

fn playback(status: Status, position: Duration) -> MediaPlayback {
    let progress = Some(MediaPosition(position));
    match status {
        Status::Playing => MediaPlayback::Playing { progress },
        Status::Paused => MediaPlayback::Paused { progress },
        Status::Stopped => MediaPlayback::Stopped,
    }
}

/// Kanade's icon, written once in `folder`.
fn icon(folder: &Path) -> Option<PathBuf> {
    let file = folder.join("kanade.png");
    if fs::read(&file).ok().as_deref() != Some(ICON) {
        fs::create_dir_all(folder).ok()?;
        fs::write(&file, ICON).ok()?;
    }
    Some(file)
}

/// Starts Windows' controls for the main window, on a thread of their own:
/// `pressed` runs what a key or a button asks, `cover` finds the file of a
/// track's cover, Kanade's icon is kept in `folder`. The feed goes nowhere
/// when Windows refuses them: the player plays on without.
pub fn start<R: Runtime>(
    app: &AppHandle<R>,
    folder: PathBuf,
    pressed: impl Fn(MediaControlEvent) + Send + 'static,
    cover: impl Fn(TrackId) -> Option<PathBuf> + Send + 'static,
) -> Feed {
    let (feed, updates) = mpsc::channel();
    // The window's handle, as a number: a pointer does not cross threads.
    let window = app
        .get_webview_window("main")
        .and_then(|window| window.hwnd().ok())
        .map(|hwnd| hwnd.0.expose_provenance());
    std::thread::spawn(move || {
        let Some(window) = window else {
            return;
        };
        let config = PlatformConfig {
            display_name: "Kanade",
            dbus_name: "kanade",
            hwnd: Some(std::ptr::with_exposed_provenance_mut(window)),
        };
        let Ok(mut controls) = MediaControls::new(config) else {
            return;
        };
        if controls.attach(pressed).is_err() {
            return;
        }
        let smtc = Smtc {
            controls,
            icon: icon(&folder),
        };
        run(Bridge::new(smtc), &updates, cover);
    });
    Feed(feed)
}

#[cfg(test)]
mod tests;
