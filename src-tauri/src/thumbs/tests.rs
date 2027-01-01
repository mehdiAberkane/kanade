use std::sync::{Arc, Mutex};

use super::*;
use crate::audio::Engine;
use crate::audio::engine::tests::{Fake, Shelf};
use crate::library::TrackId;
use crate::media;

/// What the fake taskbar was told, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Told {
    Attach(String, [Look; 3]),
    Change(String, Look),
}

#[derive(Clone, Default)]
struct Bar(Arc<Mutex<Vec<Told>>>);

impl Bar {
    /// What it was told since last asked.
    fn told(&self) -> Vec<Told> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }
}

impl Taskbar for Bar {
    fn attach(&mut self, label: &str, looks: &[Look; 3]) {
        let told = Told::Attach(label.to_owned(), *looks);
        self.0.lock().unwrap().push(told);
    }
    fn change(&mut self, label: &str, look: &Look) {
        let told = Told::Change(label.to_owned(), *look);
        self.0.lock().unwrap().push(told);
    }
}

/// A player playing `ids`, from the first.
fn engine(ids: &[i64]) -> Engine<Fake, Shelf> {
    let mut engine = Engine::new(Fake::default(), Shelf::default(), 1);
    engine.play(ids.iter().copied().map(TrackId).collect(), 0);
    engine
}

fn change(label: &str, look: Look) -> Told {
    Told::Change(label.to_owned(), look)
}

#[test]
fn the_buttons_follow_the_player() {
    // No track: none answers, « Lecture » shown.
    let idle = looks(false, false);
    assert_eq!(
        idle.map(|look| (look.thumb, look.icon, look.tip, look.enabled)),
        [
            (Thumb::Previous, PREVIOUS, "Précédent", false),
            (Thumb::Play, PLAY, "Lecture", false),
            (Thumb::Next, NEXT, "Suivant", false),
        ]
    );
    // Playing: « Pause »; paused: « Lecture »; all answer.
    let playing = looks(true, true);
    assert_eq!((playing[1].icon, playing[1].tip), (PAUSE, "Pause"));
    assert!(playing.iter().all(|look| look.enabled));
    let paused = looks(false, true);
    assert_eq!((paused[1].icon, paused[1].tip), (PLAY, "Lecture"));
    assert!(paused.iter().all(|look| look.enabled));
}

#[test]
fn a_click_asks_what_the_media_key_asks() {
    assert_eq!(Thumb::of(1), Some(Thumb::Previous));
    assert_eq!(Thumb::of(2), Some(Thumb::Play));
    assert_eq!(Thumb::of(3), Some(Thumb::Next));
    // Another button of the window's: not one of these.
    assert_eq!(Thumb::of(0), None);
    assert_eq!(Thumb::of(4), None);

    let mut e = engine(&[1, 2, 3]);
    media::press(&mut e, &Thumb::Play.event());
    assert!(!e.state().playing);
    media::press(&mut e, &Thumb::Play.event());
    assert!(e.state().playing);
    media::press(&mut e, &Thumb::Next.event());
    assert_eq!(e.state().at, Some(1));
    media::press(&mut e, &Thumb::Previous.event());
    assert_eq!(e.state().at, Some(0));
}

#[test]
fn each_window_is_told_what_changed_and_no_more() {
    let bar = Bar::default();
    let thumbs = Thumbs::new(bar.clone());
    // What the player tells, as `start_player` hands it a clone.
    let feed = thumbs.clone();
    let mut e = engine(&[1, 2]);

    // The main window, as the player stands at launch.
    feed.state(&e.state());
    thumbs.attach("main");
    assert_eq!(bar.told(), [Told::Attach("main".into(), looks(true, true))]);
    // Once.
    thumbs.attach("main");
    assert_eq!(bar.told(), []);

    // The same state, or a position: nothing.
    feed.state(&e.state());
    feed.position(5_000);
    assert_eq!(bar.told(), []);

    // A pause: only « Lecture » changes.
    e.pause();
    feed.state(&e.state());
    assert_eq!(bar.told(), [change("main", looks(false, true)[1])]);

    // The mini player opens: it gets them as they are, then both are told.
    thumbs.attach("mini");
    assert_eq!(
        bar.told(),
        [Told::Attach("mini".into(), looks(false, true))]
    );
    e.toggle();
    feed.state(&e.state());
    let pause = looks(true, true)[1];
    assert_eq!(bar.told(), [change("main", pause), change("mini", pause)]);

    // Closed: no longer told; opened again: told anew.
    thumbs.detach("mini");
    e.clear();
    feed.state(&e.state());
    let none = looks(false, false);
    assert_eq!(
        bar.told(),
        [
            change("main", none[0]),
            change("main", none[1]),
            change("main", none[2]),
        ]
    );
    thumbs.attach("mini");
    assert_eq!(bar.told(), [Told::Attach("mini".into(), none)]);

    // Tracks wait in the queue: « Lecture » alone has something to do.
    e.enqueue(&[TrackId(1)], false);
    feed.state(&e.state());
    let waiting = looks(false, true)[1];
    assert_eq!(
        bar.told(),
        [change("main", waiting), change("mini", waiting)]
    );
}

/// The plugin as Kanade starts it: a window without the buttons Windows
/// would show (the mock runtime has no taskbar, nor the icons) changes
/// nothing, and another plugin's absence neither.
#[test]
fn the_plugin_takes_what_windows_refuses_quietly() {
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_thumbar::init())
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let mut windows = Windows(app.handle().clone());
    // No such window yet.
    windows.attach("main", &looks(false, false));
    windows.change("main", &looks(false, false)[1]);
    tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
        .build()
        .unwrap();
    windows.attach("main", &looks(true, true));
    windows.change("main", &looks(false, true)[1]);

    // Without the plugin, or without the player: nothing either.
    let bare = tauri::test::mock_app();
    tauri::WebviewWindowBuilder::new(&bare, "main", tauri::WebviewUrl::default())
        .build()
        .unwrap();
    let mut windows = Windows(bare.handle().clone());
    windows.attach("main", &looks(true, true));
    windows.change("main", &looks(true, true)[1]);
    attach(bare.handle(), "main");
    detach(bare.handle(), "main");
}

/// Each icon the buttons show is a resource of the app, drawn in
/// `icons/thumbs`: the installers carry it where the plugin reads it.
#[test]
fn the_icons_are_resources_of_the_app() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let conf: serde_json::Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let resources = &conf["bundle"]["resources"];
    assert_eq!(resources["icons/thumbs/*.ico"], "thumbs/");
    for icon in [PREVIOUS, PLAY, PAUSE, NEXT] {
        let name = icon.strip_prefix("thumbs/").unwrap();
        let file = dir.join("icons").join("thumbs").join(name);
        let bytes = std::fs::read(&file).unwrap();
        // An icon file: reserved 0, type 1, then its images.
        assert_eq!(bytes[..4], [0, 0, 1, 0], "{}", file.display());
    }
}
