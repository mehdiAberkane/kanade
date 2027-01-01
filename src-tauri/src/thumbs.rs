//! The buttons of the window's thumbnail in the taskbar (KAN-70):
//! « Précédent », « Lecture » or « Pause », « Suivant », for the built-in
//! player, as Windows' own media player has them. Tauri has none: they come
//! from the crate tauri-plugin-thumbar, whose unsafe code stays in the crate.
//!
//! - The main window gets them at launch, the mini player (KAN-78) as it
//!   opens: each has its own button in the taskbar.
//! - The player's state reaches them through `Thumbs`, one more
//!   `PlayerEvents`, which tells only what changed (`Bridge`).
//! - A click is a command of the engine, as a media key is (`media::press`),
//!   on a thread of its own: the plugin calls it from the window's.
//! - Their icons (`icons/thumbs`, drawn by `draw.py`) are resources of the
//!   app (tauri.conf.json), where the plugin reads them.
//!
//! Windows sits behind the trait `Taskbar`: a fake in the tests.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use souvlaki::MediaControlEvent;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_thumbar::{Button, ButtonUpdate, Thumbar};

use crate::audio::{PlayerEvents, PlayerState};

/// A button, by its number for Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Thumb {
    Previous = 1,
    Play = 2,
    Next = 3,
}

impl Thumb {
    const ALL: [Self; 3] = [Self::Previous, Self::Play, Self::Next];

    const fn id(self) -> u32 {
        self as u32
    }

    /// The button Windows says was clicked; none for another number.
    fn of(id: u32) -> Option<Self> {
        Self::ALL.into_iter().find(|thumb| thumb.id() == id)
    }

    /// What a click asks of the engine: what the media key asks.
    const fn event(self) -> MediaControlEvent {
        match self {
            Self::Previous => MediaControlEvent::Previous,
            Self::Play => MediaControlEvent::Toggle,
            Self::Next => MediaControlEvent::Next,
        }
    }
}

/// The icons, where the app's resources keep them (tauri.conf.json,
/// `bundle.resources`).
const PREVIOUS: &str = "thumbs/previous.ico";
const PLAY: &str = "thumbs/play.ico";
const PAUSE: &str = "thumbs/pause.ico";
const NEXT: &str = "thumbs/next.ico";

/// How a button looks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Look {
    pub thumb: Thumb,
    /// Its icon, a resource of the app.
    pub icon: &'static str,
    pub tip: &'static str,
    pub enabled: bool,
}

/// How the buttons look: « Pause » while the player `playing`, « Lecture »
/// else; none answers while no track is `loaded`.
fn looks(playing: bool, loaded: bool) -> [Look; 3] {
    let (icon, tip) = if playing {
        (PAUSE, "Pause")
    } else {
        (PLAY, "Lecture")
    };
    let look = |thumb, icon, tip| Look {
        thumb,
        icon,
        tip,
        enabled: loaded,
    };
    [
        look(Thumb::Previous, PREVIOUS, "Précédent"),
        look(Thumb::Play, icon, tip),
        look(Thumb::Next, NEXT, "Suivant"),
    ]
}

/// Windows' taskbar, or a fake.
pub trait Taskbar: Send + 'static {
    /// Puts the buttons, as `looks` say, on window `label`'s thumbnail.
    fn attach(&mut self, label: &str, looks: &[Look; 3]);
    /// Changes how a button of window `label` looks.
    fn change(&mut self, label: &str, look: &Look);
}

/// Tells the windows' buttons what changed of the player, and no more.
pub struct Bridge<T: Taskbar> {
    taskbar: T,
    looks: [Look; 3],
    /// The windows with the buttons.
    windows: Vec<String>,
}

impl<T: Taskbar> Bridge<T> {
    fn new(taskbar: T) -> Self {
        Self {
            taskbar,
            looks: looks(false, false),
            windows: Vec::new(),
        }
    }

    /// Window `label` gets the buttons, as the player stands; once.
    fn attach(&mut self, label: &str) {
        if self.windows.iter().any(|window| window == label) {
            return;
        }
        self.taskbar.attach(label, &self.looks);
        self.windows.push(label.to_owned());
    }

    /// Window `label` is gone, its buttons with it.
    fn detach(&mut self, label: &str) {
        self.windows.retain(|window| window != label);
    }

    /// The player's state: each button that changed is told to each window.
    fn state(&mut self, state: &PlayerState) {
        let mut looks = looks(state.playing, state.current.is_some());
        // Tracks waiting in the queue: « Lecture » starts them (KAN-183).
        looks[1].enabled |= state.queue_length > 0;
        for (before, look) in self.looks.iter().zip(&looks) {
            if before != look {
                for window in &self.windows {
                    self.taskbar.change(window, look);
                }
            }
        }
        self.looks = looks;
    }
}

/// The player's events, on their way to the buttons of the windows.
pub struct Thumbs<T: Taskbar>(Arc<Mutex<Bridge<T>>>);

impl<T: Taskbar> Clone for Thumbs<T> {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

impl<T: Taskbar> Thumbs<T> {
    pub fn new(taskbar: T) -> Self {
        Self(Arc::new(Mutex::new(Bridge::new(taskbar))))
    }

    fn bridge(&self) -> MutexGuard<'_, Bridge<T>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Window `label` gets the buttons.
    pub fn attach(&self, label: &str) {
        self.bridge().attach(label);
    }

    /// Window `label` is gone.
    pub fn detach(&self, label: &str) {
        self.bridge().detach(label);
    }
}

impl<T: Taskbar> PlayerEvents for Thumbs<T> {
    fn state(&self, state: &PlayerState) {
        self.bridge().state(state);
    }

    // The buttons do not show where the track is.
    fn position(&self, _position_ms: u64) {}
}

/// Windows' taskbar, through the plugin.
pub struct Windows<R: Runtime>(pub AppHandle<R>);

impl<R: Runtime> Taskbar for Windows<R> {
    // What Windows refuses is not shown: the player plays on without.
    fn attach(&mut self, label: &str, looks: &[Look; 3]) {
        let Some(window) = self.0.get_webview_window(label) else {
            return;
        };
        let buttons: Vec<_> = looks
            .iter()
            .map(|look| {
                Button::new(look.thumb.id(), look.icon)
                    .tooltip(look.tip)
                    .enabled(look.enabled)
            })
            .collect();
        let app = self.0.clone();
        // Called from the window's own thread: the engine waits elsewhere.
        let clicked = Box::new(move |_: &str, id: u32| {
            if let Some(thumb) = Thumb::of(id) {
                let app = app.clone();
                std::thread::spawn(move || crate::commands::pressed(&app, &thumb.event()));
            }
        });
        // Windows lets only the window's own thread listen to its clicks.
        let _ = self.0.run_on_main_thread(move || {
            if let Some(thumbar) = window.try_state::<Thumbar<R>>() {
                let _ = thumbar.initialize(&window, buttons, Some(clicked));
            }
        });
    }

    fn change(&mut self, label: &str, look: &Look) {
        let Some(window) = self.0.get_webview_window(label) else {
            return;
        };
        if let Some(thumbar) = window.try_state::<Thumbar<R>>() {
            let change = ButtonUpdate::new(look.thumb.id())
                .icon(look.icon)
                .tooltip(look.tip)
                .enabled(look.enabled);
            let _ = thumbar.update(&window, change);
        }
    }
}

/// Window `label` of `app` gets the buttons, once the player is there.
pub fn attach<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(thumbs) = app.try_state::<Thumbs<Windows<R>>>() {
        thumbs.attach(label);
    }
}

/// Window `label` of `app` is gone.
pub fn detach<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(thumbs) = app.try_state::<Thumbs<Windows<R>>>() {
        thumbs.detach(label);
    }
}

#[cfg(test)]
mod tests;
