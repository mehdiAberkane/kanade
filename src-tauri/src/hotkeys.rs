//! Winamp's global hotkeys (KAN-75): the built-in player driven from any
//! program, Ctrl+Alt with Insert, Home, End, Page Up and Down, the arrows,
//! J and L. Off until the user turns them on (Réglages › Raccourcis
//! clavier): while Kanade holds them, no other program gets these keys.
//!
//! Windows is behind the `System` trait: the tests never take a key from
//! the PC. A key another program holds is left to it, and said.

use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_global_shortcut::{
    Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutEvent, ShortcutState,
};

use crate::audio::{Engine, Library, Output};
use crate::commands::Audio;

/// Ctrl+Alt+J: the window comes to the front, its search focused, as J does
/// in the window.
pub const HOTKEY_SEARCH: &str = "hotkey-search";

/// The volume's step, as ↑ and ↓ in the window.
const VOLUME_STEP: f32 = 0.05;
/// Back or forward in the track, as ← and → in the window.
const SEEK_STEP: Duration = Duration::from_secs(5);

/// What a key does, Winamp's order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Hotkey {
    Play,
    Pause,
    Stop,
    Previous,
    Next,
    Louder,
    Quieter,
    Back,
    Forward,
    /// « Aller à un morceau »: the search of the window.
    Search,
    /// « Ouvrir des fichiers », played at once.
    Open,
}

/// Every key, Winamp's order.
pub const HOTKEYS: [Hotkey; 11] = [
    Hotkey::Play,
    Hotkey::Pause,
    Hotkey::Stop,
    Hotkey::Previous,
    Hotkey::Next,
    Hotkey::Louder,
    Hotkey::Quieter,
    Hotkey::Back,
    Hotkey::Forward,
    Hotkey::Search,
    Hotkey::Open,
];

const MODIFIERS: Modifiers = Modifiers::CONTROL.union(Modifiers::ALT);

impl Hotkey {
    /// The key with Ctrl+Alt, as Winamp has it.
    const fn code(self) -> Code {
        match self {
            Self::Play => Code::Insert,
            Self::Pause => Code::Home,
            Self::Stop => Code::End,
            Self::Previous => Code::PageUp,
            Self::Next => Code::PageDown,
            Self::Louder => Code::ArrowUp,
            Self::Quieter => Code::ArrowDown,
            Self::Back => Code::ArrowLeft,
            Self::Forward => Code::ArrowRight,
            Self::Search => Code::KeyJ,
            Self::Open => Code::KeyL,
        }
    }

    fn shortcut(self) -> Shortcut {
        Shortcut::new(Some(MODIFIERS), self.code())
    }
}

/// The key Windows says was pressed; none for a shortcut of another.
fn which(shortcut: &Shortcut) -> Option<Hotkey> {
    HOTKEYS
        .into_iter()
        .find(|key| shortcut.matches(MODIFIERS, key.code()))
}

/// Windows' side.
pub trait System: Send + Sync {
    /// Takes the key from every program; false when another holds it.
    fn take(&self, key: Hotkey) -> bool;
    fn give_back(&self, key: Hotkey);
}

/// The keys Kanade holds, as the setting says.
pub struct GlobalKeys {
    system: Box<dyn System>,
    /// While on, the keys another program held at the last try.
    refused: Mutex<Option<Vec<Hotkey>>>,
}

impl GlobalKeys {
    pub fn new(system: impl System + 'static) -> Self {
        Self {
            system: Box::new(system),
            refused: Mutex::new(None),
        }
    }

    /// Takes the keys (`on`) or gives them back; returns the keys another
    /// program holds. Turned on again, only those are tried again: another
    /// program may have let them go since.
    pub fn set(&self, on: bool) -> Vec<Hotkey> {
        let mut refused = self.refused.lock().unwrap_or_else(PoisonError::into_inner);
        match (on, refused.take()) {
            (true, Some(mut held_elsewhere)) => {
                held_elsewhere.retain(|key| !self.system.take(*key));
                *refused = Some(held_elsewhere.clone());
                held_elsewhere
            }
            (true, None) => {
                let held_elsewhere: Vec<_> = HOTKEYS
                    .into_iter()
                    .filter(|key| !self.system.take(*key))
                    .collect();
                *refused = Some(held_elsewhere.clone());
                held_elsewhere
            }
            (false, Some(held_elsewhere)) => {
                for key in HOTKEYS {
                    if !held_elsewhere.contains(&key) {
                        self.system.give_back(key);
                    }
                }
                Vec::new()
            }
            (false, None) => Vec::new(),
        }
    }

    /// The keys another program held at the last try; none while off.
    pub fn refused(&self) -> Vec<Hotkey> {
        self.refused
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
            .unwrap_or_default()
    }
}

/// Windows' hotkeys, through Tauri's plugin.
pub struct Windows<R: Runtime>(pub AppHandle<R>);

impl<R: Runtime> System for Windows<R> {
    fn take(&self, key: Hotkey) -> bool {
        self.0.global_shortcut().register(key.shortcut()).is_ok()
    }

    fn give_back(&self, key: Hotkey) {
        let _ = self.0.global_shortcut().unregister(key.shortcut());
    }
}

/// Tauri's plugin, the keys taken only when the setting says.
pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| pressed(app, shortcut, &event))
        .build()
}

/// A key pressed anywhere in Windows (on the main thread).
fn pressed<R: Runtime>(app: &AppHandle<R>, shortcut: &Shortcut, event: &ShortcutEvent) {
    if event.state != ShortcutState::Pressed {
        return;
    }
    let Some(key) = which(shortcut) else {
        return;
    };
    match key {
        Hotkey::Search => {
            crate::window::to_front(app);
            let _ = app.emit(HOTKEY_SEARCH, ());
        }
        // Off the main thread: the picker waits for the user.
        Hotkey::Open => {
            let app = app.clone();
            std::thread::spawn(move || crate::commands::open_files_from_key(&app));
        }
        key => {
            if let Some(audio) = app.try_state::<Audio>()
                && let Ok(playback) = audio.get()
            {
                playback.with(|engine| drive(engine, key));
            }
        }
    }
}

/// What a key of the player does.
pub fn drive<O: Output, L: Library>(engine: &mut Engine<O, L>, key: Hotkey) {
    match key {
        Hotkey::Play => engine.play_current(),
        Hotkey::Pause => engine.toggle(),
        Hotkey::Stop => engine.stop(),
        Hotkey::Previous => engine.previous(),
        Hotkey::Next => engine.next(),
        Hotkey::Louder => engine.set_volume(engine.state().volume + VOLUME_STEP),
        Hotkey::Quieter => engine.set_volume(engine.state().volume - VOLUME_STEP),
        Hotkey::Back => engine.seek_by(false, SEEK_STEP),
        Hotkey::Forward => engine.seek_by(true, SEEK_STEP),
        Hotkey::Search | Hotkey::Open => {}
    }
}

#[cfg(test)]
pub(crate) mod tests;
