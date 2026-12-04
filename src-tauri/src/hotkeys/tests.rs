use std::sync::{Arc, Mutex};

use super::*;
use crate::audio::engine::tests::{Fake, Shelf};
use crate::library::TrackId;

/// A fake Windows: the keys other programs hold, and what Kanade took.
#[derive(Clone, Default)]
pub(crate) struct Taken {
    elsewhere: Arc<Mutex<Vec<Hotkey>>>,
    held: Arc<Mutex<Vec<Hotkey>>>,
}

impl Taken {
    /// Windows where another program holds `keys`.
    pub(crate) fn elsewhere(keys: &[Hotkey]) -> Self {
        let taken = Self::default();
        taken.elsewhere.lock().unwrap().extend_from_slice(keys);
        taken
    }

    fn held(&self) -> Vec<Hotkey> {
        self.held.lock().unwrap().clone()
    }

    fn let_go_elsewhere(&self, key: Hotkey) {
        self.elsewhere.lock().unwrap().retain(|k| *k != key);
    }
}

impl System for Taken {
    fn take(&self, key: Hotkey) -> bool {
        let mut held = self.held.lock().unwrap();
        assert!(!held.contains(&key), "{key:?} taken twice");
        if self.elsewhere.lock().unwrap().contains(&key) {
            return false;
        }
        held.push(key);
        true
    }

    fn give_back(&self, key: Hotkey) {
        let mut held = self.held.lock().unwrap();
        assert!(held.contains(&key), "{key:?} given back, not held");
        held.retain(|k| *k != key);
    }
}

#[test]
fn takes_the_keys_once_asked_and_leaves_those_another_program_holds() {
    let windows = Taken::elsewhere(&[Hotkey::Pause, Hotkey::Search]);
    let keys = GlobalKeys::new(windows.clone());
    // Off: nothing asked of Windows.
    assert_eq!(keys.set(false), []);
    assert_eq!(keys.refused(), []);
    assert_eq!(windows.held(), []);

    assert_eq!(keys.set(true), [Hotkey::Pause, Hotkey::Search]);
    assert_eq!(keys.refused(), [Hotkey::Pause, Hotkey::Search]);
    assert_eq!(windows.held().len(), HOTKEYS.len() - 2);
    // On again (another setting saved): only those held elsewhere are
    // tried again, and one let go since is taken.
    windows.let_go_elsewhere(Hotkey::Pause);
    assert_eq!(keys.set(true), [Hotkey::Search]);
    assert_eq!(windows.held().len(), HOTKEYS.len() - 1);
    assert!(windows.held().contains(&Hotkey::Pause));

    // Off: every key Kanade held given back, the others never touched.
    assert_eq!(keys.set(false), []);
    assert_eq!(keys.refused(), []);
    assert_eq!(windows.held(), []);
    assert_eq!(keys.set(false), []);
    // On again: every key tried.
    windows.let_go_elsewhere(Hotkey::Search);
    assert_eq!(keys.set(true), []);
    assert_eq!(windows.held(), HOTKEYS);
}

#[test]
fn each_key_is_ctrl_alt_and_one_of_its_own() {
    for key in HOTKEYS {
        assert_eq!(which(&key.shortcut()), Some(key), "{key:?}");
    }
    let codes: std::collections::HashSet<_> = HOTKEYS.iter().map(|key| key.code()).collect();
    assert_eq!(codes.len(), HOTKEYS.len());
    // Winamp's: Ctrl+Alt+Insert plays, Ctrl+Alt+L opens files.
    assert_eq!(Hotkey::Play.code(), Code::Insert);
    assert_eq!(Hotkey::Open.code(), Code::KeyL);
    // Another program's shortcut, or one key without both modifiers: none.
    assert_eq!(which(&Shortcut::new(Some(MODIFIERS), Code::KeyQ)), None);
    assert_eq!(
        which(&Shortcut::new(Some(Modifiers::CONTROL), Code::Insert)),
        None
    );
    // Said to the window by name.
    assert_eq!(
        serde_json::to_value(HOTKEYS).unwrap(),
        serde_json::json!([
            "play", "pause", "stop", "previous", "next", "louder", "quieter", "back", "forward",
            "search", "open"
        ])
    );
}

#[test]
fn the_keys_drive_the_player() {
    let mut e = Engine::new(Fake::default(), Shelf::default(), 1);
    e.play(vec![TrackId(1), TrackId(2), TrackId(3)], 0);
    let current = |e: &Engine<Fake, Shelf>| e.state().current.map(|track| track.id.0);

    drive(&mut e, Hotkey::Pause);
    assert!(!e.playing());
    drive(&mut e, Hotkey::Pause);
    assert!(e.playing());
    drive(&mut e, Hotkey::Next);
    assert_eq!(current(&e), Some(2));
    drive(&mut e, Hotkey::Previous);
    assert_eq!(current(&e), Some(1));

    e.seek(Duration::from_secs(60));
    drive(&mut e, Hotkey::Forward);
    assert_eq!(e.position(), Duration::from_secs(65));
    drive(&mut e, Hotkey::Back);
    drive(&mut e, Hotkey::Back);
    assert_eq!(e.position(), Duration::from_secs(55));
    // « Lecture » while it plays: from the start.
    drive(&mut e, Hotkey::Play);
    assert_eq!(e.position(), Duration::ZERO);
    assert!(e.playing());

    drive(&mut e, Hotkey::Quieter);
    drive(&mut e, Hotkey::Quieter);
    assert!((e.state().volume - 0.9).abs() < 1e-6);
    drive(&mut e, Hotkey::Louder);
    assert!((e.state().volume - 0.95).abs() < 1e-6);
    drive(&mut e, Hotkey::Louder);
    drive(&mut e, Hotkey::Louder);
    assert!(
        (e.state().volume - 1.0).abs() < f32::EPSILON,
        "never past 100 %"
    );

    // The window's keys leave the player alone.
    drive(&mut e, Hotkey::Search);
    drive(&mut e, Hotkey::Open);
    assert!(e.playing());

    drive(&mut e, Hotkey::Stop);
    assert!(!e.playing());
    assert_eq!((current(&e), e.position()), (Some(1), Duration::ZERO));
}
