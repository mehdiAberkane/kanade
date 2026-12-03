use std::sync::{Arc, Mutex};

use super::*;
use crate::audio::engine::tests::{Fake, Shelf};

/// What the fake Windows was told, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Told {
    Show(Shown),
    Status(Status, u64),
}

#[derive(Clone, Default)]
struct Windows(Arc<Mutex<Vec<Told>>>);

impl Windows {
    /// What it was told since last asked.
    fn told(&self) -> Vec<Told> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }
}

impl System for Windows {
    fn show(&mut self, shown: &Shown) {
        self.0.lock().unwrap().push(Told::Show(shown.clone()));
    }
    fn status(&mut self, status: Status, position: Duration) {
        let ms = u64::try_from(position.as_millis()).unwrap();
        self.0.lock().unwrap().push(Told::Status(status, ms));
    }
}

/// A player playing `ids`, from the first.
fn engine(ids: &[i64]) -> Engine<Fake, Shelf> {
    let mut engine = Engine::new(Fake::default(), Shelf::default(), 1);
    engine.play(ids.iter().copied().map(TrackId).collect(), 0);
    engine
}

/// Track 1's cover; none for the others.
fn cover(id: TrackId) -> Option<PathBuf> {
    (id == TrackId(1)).then(|| PathBuf::from(r"C:\cache\covers\t1-5-small.jpg"))
}

const fn secs(s: u64) -> Duration {
    Duration::from_secs(s)
}

fn track_1() -> Shown {
    Shown {
        title: "Track 1".into(),
        artist: "Artist".into(),
        album: String::new(),
        duration: Some(secs(180)),
        cover: cover(TrackId(1)),
    }
}

#[test]
fn shows_the_track_and_tells_where_it_stands() {
    let windows = Windows::default();
    let mut bridge = Bridge::new(windows.clone());
    let mut e = engine(&[1, 2]);

    bridge.state(&e.state(), cover, secs(0));
    assert_eq!(
        windows.told(),
        [Told::Show(track_1()), Told::Status(Status::Playing, 0)]
    );
    // The same again: nothing.
    bridge.state(&e.state(), cover, secs(1));
    assert_eq!(windows.told(), []);

    // While it plays: the position every few seconds only.
    bridge.position(1_000, secs(1));
    bridge.position(4_750, secs(4) + Duration::from_millis(750));
    assert_eq!(windows.told(), []);
    bridge.position(5_000, secs(5));
    assert_eq!(windows.told(), [Told::Status(Status::Playing, 5_000)]);
    // A seek: at once.
    bridge.position(60_000, secs(6));
    assert_eq!(windows.told(), [Told::Status(Status::Playing, 60_000)]);

    // Paused: told; a seek while paused, told too.
    e.pause();
    e.seek(secs(60));
    bridge.state(&e.state(), cover, secs(8));
    assert_eq!(windows.told(), [Told::Status(Status::Paused, 60_000)]);
    bridge.state(&e.state(), cover, secs(30));
    assert_eq!(windows.told(), []);
    e.seek(secs(90));
    bridge.state(&e.state(), cover, secs(31));
    assert_eq!(windows.told(), [Told::Status(Status::Paused, 90_000)]);

    // The next track, without a cover nor an album: Kanade's icon then.
    e.next();
    bridge.state(&e.state(), cover, secs(40));
    assert_eq!(
        windows.told(),
        [
            Told::Show(Shown {
                title: "Track 2".into(),
                artist: "Artist".into(),
                album: String::new(),
                duration: Some(secs(180)),
                cover: None,
            }),
            Told::Status(Status::Playing, 0),
        ]
    );

    // The queue emptied: blanks, stopped; no position told then.
    e.clear();
    bridge.state(&e.state(), cover, secs(50));
    assert_eq!(
        windows.told(),
        [
            Told::Show(Shown::default()),
            Told::Status(Status::Stopped, 0)
        ]
    );
    bridge.position(0, secs(60));
    assert_eq!(windows.told(), []);
}

#[test]
fn nothing_is_told_before_the_first_state() {
    let windows = Windows::default();
    let mut bridge = Bridge::new(windows.clone());
    bridge.position(5_000, secs(10));
    assert_eq!(windows.told(), []);
    // An empty player: stopped, nothing shown.
    let e = Engine::new(Fake::default(), Shelf::default(), 1);
    bridge.state(&e.state(), cover, secs(10));
    assert_eq!(windows.told(), [Told::Status(Status::Stopped, 0)]);
}

#[test]
fn keys_and_buttons_drive_the_player() {
    let mut e = engine(&[1, 2, 3]);
    let at = |e: &Engine<Fake, Shelf>| e.position().as_secs();
    let current = |e: &Engine<Fake, Shelf>| e.state().current.map(|track| track.id.0);

    press(&mut e, &MediaControlEvent::Pause);
    assert!(!e.playing());
    press(&mut e, &MediaControlEvent::Play);
    assert!(e.playing());
    press(&mut e, &MediaControlEvent::Toggle);
    assert!(!e.playing());
    press(&mut e, &MediaControlEvent::Toggle);
    assert!(e.playing());

    press(&mut e, &MediaControlEvent::Next);
    assert_eq!(current(&e), Some(2));
    press(&mut e, &MediaControlEvent::Previous);
    assert_eq!(current(&e), Some(1));

    // The flyout's progress bar, then « avance rapide » and « retour rapide ».
    press(
        &mut e,
        &MediaControlEvent::SetPosition(MediaPosition(secs(100))),
    );
    assert_eq!(at(&e), 100);
    press(&mut e, &MediaControlEvent::Seek(SeekDirection::Forward));
    assert_eq!(at(&e), 110);
    press(
        &mut e,
        &MediaControlEvent::SeekBy(SeekDirection::Backward, secs(30)),
    );
    assert_eq!(at(&e), 80);
    press(
        &mut e,
        &MediaControlEvent::SeekBy(SeekDirection::Backward, secs(300)),
    );
    assert_eq!(at(&e), 0);
    // Never past the track's last second.
    press(
        &mut e,
        &MediaControlEvent::SeekBy(SeekDirection::Forward, secs(600)),
    );
    assert_eq!(at(&e), 179);

    // « Arrêt »: faded out, then at the start.
    press(&mut e, &MediaControlEvent::Stop);
    assert!(!e.playing());
    for _ in 0..crate::audio::engine::FADE_TICKS {
        e.tick();
    }
    assert_eq!(at(&e), 0);

    // What Windows does not send changes nothing.
    press(&mut e, &MediaControlEvent::SetVolume(0.1));
    press(&mut e, &MediaControlEvent::Raise);
    let state = e.state();
    assert_eq!(
        (state.volume, state.playing, current(&e)),
        (1.0, false, Some(1))
    );
}

#[test]
fn a_track_of_unknown_length_is_skipped_through_freely() {
    let shelf = Shelf::default();
    let mut e = Engine::new(Fake::default(), shelf, 1);
    // No track: the position alone moves.
    press(&mut e, &MediaControlEvent::Seek(SeekDirection::Forward));
    assert_eq!(e.position(), SKIP_BY);
}

#[test]
fn the_feed_brings_the_player_to_the_bridge_on_its_thread() {
    let windows = Windows::default();
    let (sender, updates) = mpsc::channel();
    let feed = Feed(sender);
    let e = engine(&[1]);
    feed.state(&e.state());
    feed.position(0);
    drop(feed);
    // Every feed gone: the bridge's thread ends.
    run(Bridge::new(windows.clone()), &updates, cover);
    assert_eq!(
        windows.told(),
        [Told::Show(track_1()), Told::Status(Status::Playing, 0)]
    );

    // A bridge gone: the player is not held up.
    let (sender, updates) = mpsc::channel();
    drop(updates);
    Feed(sender).state(&e.state());
    Feed(mpsc::channel().0).position(5);
}

#[test]
fn kanade_s_icon_is_written_once_for_tracks_without_a_cover() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("media");
    let file = icon(&folder).unwrap();
    assert_eq!(fs::read(&file).unwrap(), ICON);
    // Changed by someone: written again.
    fs::write(&file, b"other").unwrap();
    assert_eq!(icon(&folder), Some(file.clone()));
    assert_eq!(fs::read(&file).unwrap(), ICON);
    // A folder that cannot be made: none.
    assert_eq!(icon(&file.join("below")), None);
}

#[test]
fn windows_refusing_its_controls_leaves_a_feed_that_goes_nowhere() {
    let dir = tempfile::tempdir().unwrap();
    let app = tauri::test::mock_app();
    // No main window: no controls.
    let feed = start(app.handle(), dir.path().to_path_buf(), |_| {}, |_| None);
    let gone = |feed: &Feed| {
        for _ in 0..500 {
            if feed.0.send(Update::Position(0)).is_err() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        false
    };
    assert!(gone(&feed));
    // A window Windows does not know (the mock's): refused too.
    tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
        .build()
        .unwrap();
    let feed = start(app.handle(), dir.path().to_path_buf(), |_| {}, |_| None);
    assert!(gone(&feed));
    feed.state(&engine(&[1]).state());
}

#[test]
fn windows_is_given_every_field_and_an_image() {
    let icon = PathBuf::from(r"C:\cache\media\kanade.png");
    let track = track_1();
    assert_eq!(
        cover_url(track.cover.as_deref(), Some(&icon)).as_deref(),
        Some(r"file://C:\cache\covers\t1-5-small.jpg")
    );
    assert_eq!(
        cover_url(None, Some(&icon)).as_deref(),
        Some(r"file://C:\cache\media\kanade.png")
    );
    assert_eq!(cover_url(None, None), None);
    // Blanks too: nothing of the track before stays.
    let blank = Shown::default();
    assert_eq!(
        metadata(&blank, None),
        MediaMetadata {
            title: Some(""),
            artist: Some(""),
            album: Some(""),
            cover_url: None,
            duration: None,
        }
    );
    assert_eq!(metadata(&track, Some("x")).duration, Some(secs(180)));
    let at = Some(MediaPosition(secs(5)));
    assert_eq!(
        playback(Status::Playing, secs(5)),
        MediaPlayback::Playing { progress: at }
    );
    assert_eq!(
        playback(Status::Paused, secs(5)),
        MediaPlayback::Paused { progress: at }
    );
    assert_eq!(playback(Status::Stopped, secs(5)), MediaPlayback::Stopped);
}
