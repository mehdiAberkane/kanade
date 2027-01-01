//! The main window's place from one opening to the next (KAN-67), as in
//! Todoom. Windows doesn't keep where a window was: the app does. The main
//! window comes back with its size, its place (so its screen), maximized or
//! not, through Tauri's window-state plugin.
//!
//! The mini player (KAN-78, `mini.rs`) keeps its place the same way.
//!
//! Its file, `.window-state.json`, belongs to this computer
//! (`%APPDATA%\fr.devsecopsforce.kanade`): neither in `kanade.db` nor in the
//! data backup, since another PC has other screens. Nothing is granted to the
//! page: the plugin's commands stay out of `capabilities/`, the place is read
//! and written on the Rust side only.
//!
//! Also Windows 11's Mica behind the window (KAN-46), which the Appearance
//! page turns on: the window is made transparent (tauri.conf.json), and the
//! page lets Mica through only once this side said Windows has it.
//!
//! And the full screen of the Scène (KAN-158), left before Kanade closes: the
//! place kept is the window's own, never that of the full screen.

use tauri::plugin::TauriPlugin;
use tauri::window::{Effect, EffectsBuilder};
use tauri::{
    AppHandle, LogicalSize, Manager, Monitor, PhysicalPosition, RunEvent, Runtime,
    UserAttentionType, WebviewWindow, WindowEvent,
};
use tauri_plugin_window_state::{Builder, StateFlags};

use crate::player::registry::{Registry, Root, WindowsRegistry};

/// The label of Kanade's main window (tauri.conf.json).
pub const MAIN: &str = "main";

/// The size the main window first opens at (tauri.conf.json), in logical
/// pixels: given back to a window too big for the main screen.
pub const FIRST_SIZE: (f64, f64) = (1200.0, 800.0);

/// The rows of the title bar, from the top of the window's outer frame (its
/// invisible border included), that must lie on a screen for the mouse to
/// grab it.
const TITLE_BAR: (i64, i64) = (8, 28);
/// How much of the title bar, across, must lie on that screen.
const GRAB_WIDTH: i64 = 120;

/// The plugin, for the main window and the mini player (KAN-78), each by
/// its label; no other window.
pub fn place_plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new()
        // Not VISIBLE: a window closed while hidden must not open hidden
        // (the main window is, while the mini player shows).
        // Not FULLSCREEN: Kanade never opens in the Scène (KAN-158).
        .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
        .with_filter(kept)
        .build()
}

/// The windows whose place is kept.
fn kept(label: &str) -> bool {
    label == MAIN || label == crate::mini::MINI
}

/// A screen, in physical pixels: its top-left corner, then its size.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Screen {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl Screen {
    fn of(monitor: &Monitor) -> Self {
        Self {
            x: monitor.position().x,
            y: monitor.position().y,
            width: monitor.size().width,
            height: monitor.size().height,
        }
    }
}

/// Where a window out of view goes back to: the screen it is centred on, and
/// whether it takes its first size again to fit there.
#[derive(Debug, PartialEq, Eq)]
struct Back {
    screen: Screen,
    first_size: bool,
}

/// Whether a window whose outer frame starts at (x, y), `width` wide, can
/// still be moved with the mouse: a piece of its title bar lies on a screen.
fn grabbable(x: i32, y: i32, width: u32, screens: &[Screen]) -> bool {
    let (x, y, width) = (i64::from(x), i64::from(y), i64::from(width));
    screens.iter().any(|screen| {
        let (sx, sy) = (i64::from(screen.x), i64::from(screen.y));
        let (sw, sh) = (i64::from(screen.width), i64::from(screen.height));
        let across = (x + width).min(sx + sw) - x.max(sx);
        y + TITLE_BAR.0 >= sy && y + TITLE_BAR.1 <= sy + sh && across >= GRAB_WIDTH
    })
}

/// The plugin puts a window back where it was as soon as one of its corners
/// is on a screen. One whose title bar is out of reach (above a screen, on a
/// screen unplugged since) goes to the main screen instead, at its first size
/// if it no longer fits there. Without any screen known, it is left.
fn out_of_view(
    (x, y): (i32, i32),
    (width, height): (u32, u32),
    screens: &[Screen],
    main: Option<Screen>,
) -> Option<Back> {
    if screens.is_empty() || grabbable(x, y, width, screens) {
        return None;
    }
    let screen = main.unwrap_or(screens[0]);
    Some(Back {
        screen,
        first_size: width > screen.width || height > screen.height,
    })
}

/// Once the plugin put a window back (the main one at launch, the mini
/// player as it opens): brings it into view if its title bar is out of
/// reach, at `first_size` if it no longer fits. A maximized window is left
/// alone: Windows maximizes it on a screen.
pub fn keep_in_view<R: Runtime>(window: &WebviewWindow<R>, first_size: (f64, f64)) {
    if window.is_maximized().unwrap_or(false) {
        return;
    }
    let (Ok(place), Ok(size), Ok(monitors)) = (
        window.outer_position(),
        window.outer_size(),
        window.available_monitors(),
    ) else {
        return;
    };
    let screens: Vec<Screen> = monitors.iter().map(Screen::of).collect();
    let main = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| Screen::of(&m));
    let Some(back) = out_of_view(
        (place.x, place.y),
        (size.width, size.height),
        &screens,
        main,
    ) else {
        return;
    };
    let _ = window.set_position(PhysicalPosition::new(back.screen.x, back.screen.y));
    if back.first_size {
        let _ = window.set_size(LogicalSize::new(first_size.0, first_size.1));
    }
    let _ = window.center();
}

/// How Kanade calls the user to its window from another program: a trait, as
/// Tauri's test windows tell nothing of it.
pub trait Attention: Send + 'static {
    /// Brings the main window to the front.
    fn to_front(&self);
    /// Blinks Kanade's button in the taskbar, its window left where it is.
    fn blink(&self);
}

/// The windows of Kanade, on Windows' desktop.
pub struct Desktop<R: Runtime>(pub AppHandle<R>);

impl<R: Runtime> Attention for Desktop<R> {
    fn to_front(&self) {
        to_front(&self.0);
    }

    fn blink(&self) {
        // The mini player stands for Kanade while the main window is hidden
        // (KAN-78): each has its own button. One minimized is still visible.
        let main = self
            .0
            .get_webview_window(MAIN)
            .filter(|main| main.is_visible().unwrap_or(true));
        if let Some(window) = main.or_else(|| self.0.get_webview_window(crate::mini::MINI)) {
            // A few blinks, then lit until the window is looked at; nothing
            // when it already is.
            let _ = window.request_user_attention(Some(UserAttentionType::Informational));
        }
    }
}

/// Brings the main window to the front, out of the taskbar if it was
/// minimized: Kanade started again without a file (KAN-121), Ctrl+Alt+J and
/// Ctrl+Alt+L (KAN-75), the mini player closed (KAN-78).
pub fn to_front<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The main window over the whole screen it is on, or back as it was: the
/// Scène (KAN-158). A command of Kanade rather than Tauri's own permission,
/// which would let the page do it to any window. Refused by Windows, the
/// window stays as it is, and the Scène shows in it.
#[tauri::command]
// Tauri hands a command its arguments by value, the window included.
#[allow(clippy::needless_pass_by_value)]
pub fn window_full_screen<R: Runtime>(window: WebviewWindow<R>, on: bool) {
    let _ = window.set_fullscreen(on);
}

/// A window that may cover its screen: a trait, as Tauri's test windows never
/// say they do.
trait Covering {
    fn covers(&self) -> bool;
    fn uncover(&self);
}

impl<R: Runtime> Covering for WebviewWindow<R> {
    fn covers(&self) -> bool {
        self.is_fullscreen().unwrap_or(false)
    }

    fn uncover(&self) {
        let _ = self.set_fullscreen(false);
    }
}

/// Takes a window out of the full screen; says whether it was in it.
fn uncovered(window: &impl Covering) -> bool {
    let covering = window.covers();
    if covering {
        window.uncover();
    }
    covering
}

/// Kanade closed from the Scène (KAN-158). The places' plugin keeps the size
/// the main window has as it closes, or as Windows ends its session: the
/// window leaves the full screen first. To be registered before that plugin,
/// which hears the end after this one.
pub fn scene_plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("scene")
        .on_event(|app, event| match event {
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::CloseRequested { api, .. },
                ..
            } if label == MAIN => {
                // The plugin has heard this close already, with the size of
                // the full screen: the window closes again, at its own.
                if let Some(window) = app.get_webview_window(MAIN)
                    && uncovered(&window)
                    && window.close().is_ok()
                {
                    api.prevent_close();
                }
            }
            RunEvent::Exit => {
                if let Some(window) = app.get_webview_window(MAIN) {
                    uncovered(&window);
                }
            }
            _ => {}
        })
        .build()
}

/// Where Windows keeps its build number.
const CURRENT_VERSION: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion";
/// The first build of Windows 11, the first with Mica.
const WINDOWS_11: u32 = 22_000;

/// Whether this Windows has Mica: Windows 11. Tauri says nothing when it
/// cannot apply it, and the page would then let the desktop show through.
fn has_mica(registry: &impl Registry) -> bool {
    registry
        .string(Root::Machine, CURRENT_VERSION, "CurrentBuildNumber")
        .and_then(|build| build.trim().parse::<u32>().ok())
        .is_some_and(|build| build >= WINDOWS_11)
}

/// Mica behind the window (KAN-46): on with `on`, in the theme the page
/// shows (`dark`), else taken off. Says whether this Windows has Mica:
/// without it nothing is put, and the page keeps its own background.
#[tauri::command]
// Tauri hands a command its arguments by value, the window included.
#[allow(clippy::needless_pass_by_value)]
pub fn window_mica<R: Runtime>(window: WebviewWindow<R>, on: bool, dark: bool) -> bool {
    set_mica(&window, &WindowsRegistry, on, dark)
}

fn set_mica<R: Runtime>(
    window: &WebviewWindow<R>,
    registry: &impl Registry,
    on: bool,
    dark: bool,
) -> bool {
    let supported = has_mica(registry);
    let effect = if dark {
        Effect::MicaDark
    } else {
        Effect::MicaLight
    };
    let effects = (on && supported).then(|| EffectsBuilder::new().effect(effect).build());
    let _ = window.set_effects(effects);
    supported
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::rc::Rc;

    use super::*;
    use crate::player::registry::tests::FakeRegistry;

    const fn screen(x: i32, y: i32, width: u32, height: u32) -> Screen {
        Screen {
            x,
            y,
            width,
            height,
        }
    }

    /// A 1920 × 1080 main screen, and a 2560 × 1440 one on its right.
    const TWO: [Screen; 2] = [screen(0, 0, 1920, 1080), screen(1920, 0, 2560, 1440)];

    #[test]
    fn the_place_of_the_main_window_and_the_mini_player_is_kept() {
        assert!(kept(MAIN));
        assert!(kept(crate::mini::MINI));
        assert!(!kept("other"));
    }

    #[test]
    fn a_window_whose_title_bar_can_be_grabbed_stays_where_it_was() {
        // On the main screen, on the right-hand one, snapped to its right half.
        assert!(grabbable(100, 100, 1200, &TWO));
        assert!(grabbable(3200 - 7, 0, 1280 + 14, &TWO));
        // Across both screens: its title bar is on each.
        assert!(grabbable(1500, 50, 1000, &TWO));
        // Maximized, a window sits 8 px out of its screen on Windows.
        assert!(grabbable(-8, -8, 1936, &TWO[..1]));
        // A screen on the left, at negative coordinates.
        assert!(grabbable(-1500, 200, 1200, &[screen(-1920, 0, 1920, 1080)]));
        for (x, y) in [(100, 100), (2000, 300)] {
            assert_eq!(out_of_view((x, y), (1200, 800), &TWO, Some(TWO[0])), None);
        }
    }

    #[test]
    fn a_window_out_of_reach_is_said_out_of_view() {
        let main = [TWO[0]];
        // It was on the right-hand screen, unplugged since.
        assert!(!grabbable(2000, 100, 1200, &main));
        // Only a corner, or less than a grip of title bar, left on the screen.
        assert!(!grabbable(1900, 100, 1200, &main));
        assert!(!grabbable(-1100, 100, 1200, &main));
        // Exactly a grip of it left on the screen (1920 − 120).
        assert!(grabbable(1800, 100, 1200, &main));
        // Its title bar above the screen, or below it.
        assert!(!grabbable(100, -200, 1200, &main));
        assert!(!grabbable(100, 1070, 1200, &main));
        // No screen at all.
        assert!(!grabbable(100, 100, 1200, &[]));
    }

    #[test]
    fn a_window_out_of_view_goes_back_to_the_main_screen() {
        let main = [TWO[0]];
        // At its size when it fits there.
        assert_eq!(
            out_of_view((2000, 100), (1200, 800), &main, Some(TWO[0])),
            Some(Back {
                screen: TWO[0],
                first_size: false,
            })
        );
        // At its first size when it came from a bigger screen.
        for size in [(2400, 800), (1200, 1300)] {
            assert_eq!(
                out_of_view((2000, 100), size, &main, Some(TWO[0])),
                Some(Back {
                    screen: TWO[0],
                    first_size: true,
                })
            );
        }
        // Windows did not say which screen is the main one: the first.
        assert_eq!(
            out_of_view((100, -500), (1200, 800), &TWO, None),
            Some(Back {
                screen: TWO[0],
                first_size: false,
            })
        );
        // No screen known: left as it is.
        assert_eq!(out_of_view((-5000, -5000), (1200, 800), &[], None), None);
    }

    /// The size given back is the one Kanade first opens at, and the window
    /// is made so that Mica can show.
    #[test]
    fn the_window_is_configured_as_this_side_expects() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = &conf["app"]["windows"][0];
        assert_eq!(window["label"].as_str().unwrap_or(MAIN), MAIN);
        assert_eq!(window["width"].as_f64(), Some(FIRST_SIZE.0));
        assert_eq!(window["height"].as_f64(), Some(FIRST_SIZE.1));
        // Never smaller than what every layout was seen to hold in (KAN-192),
        // which half a screen of 1,920 pixels at 125 % is wider than.
        assert_eq!(window["minWidth"], 720);
        assert_eq!(window["minHeight"], 480);
        // Mica shows only through a transparent window (KAN-46).
        assert_eq!(window["transparent"], true);
    }

    /// The window's place is read and written by the Rust side alone: no
    /// page may move the window through the plugin's commands. Nor take
    /// keys from every program (KAN-75, hotkeys.rs), nor set the buttons of
    /// a window's thumbnail, or the image of a file it names (KAN-70,
    /// thumbs.rs).
    #[test]
    fn no_page_is_granted_the_window_state_commands() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut read = 0;
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let text = std::fs::read_to_string(&path).unwrap();
            assert!(!text.contains("window-state"), "{}", path.display());
            assert!(!text.contains("global-shortcut"), "{}", path.display());
            assert!(!text.contains("thumbar"), "{}", path.display());
            read += 1;
        }
        assert!(read > 0);
    }

    /// The plugin puts the main window back, then nothing moves it while no
    /// screen is known (Tauri's mock runtime has none).
    #[test]
    fn the_main_window_opens_with_the_plugin() {
        let app = tauri::test::mock_builder()
            .plugin(place_plugin())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, MAIN, tauri::WebviewUrl::default())
            .build()
            .unwrap();
        keep_in_view(&window, FIRST_SIZE);
        assert_eq!(
            window.outer_position().unwrap(),
            PhysicalPosition::new(0, 0)
        );
    }

    /// A window over its screen, or not, and how often it was taken out.
    struct Shown {
        covering: Cell<bool>,
        taken_out: Cell<u32>,
    }

    impl Covering for Shown {
        fn covers(&self) -> bool {
            self.covering.get()
        }

        fn uncover(&self) {
            self.covering.set(false);
            self.taken_out.set(self.taken_out.get() + 1);
        }
    }

    /// Closed from the Scène, the window closes a second time, once out of
    /// the full screen: never a third.
    #[test]
    fn a_window_leaves_the_full_screen_once_before_it_closes() {
        let window = Shown {
            covering: Cell::new(true),
            taken_out: Cell::new(0),
        };
        assert!(uncovered(&window));
        assert!(!uncovered(&window));
        assert_eq!(window.taken_out.get(), 1);
    }

    /// Outside the Scène, a close is left as it is, and so is the end.
    #[test]
    fn a_window_in_its_place_closes_at_once() {
        let app = tauri::test::mock_builder()
            .plugin(scene_plugin())
            .invoke_handler(tauri::generate_handler![window_full_screen])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, MAIN, tauri::WebviewUrl::default())
            .build()
            .unwrap();
        for on in [true, false] {
            assert!(
                tauri::test::get_ipc_response(
                    &window,
                    request("window_full_screen", serde_json::json!({ "on": on })),
                )
                .is_ok()
            );
        }
        let closes = Rc::new(Cell::new(0));
        let heard = Rc::clone(&closes);
        // Until its only window is closed.
        app.run_return(move |_, event| match event {
            RunEvent::Ready => window.close().unwrap(),
            RunEvent::WindowEvent {
                event: WindowEvent::CloseRequested { .. },
                ..
            } => heard.set(heard.get() + 1),
            _ => {}
        });
        assert_eq!(closes.get(), 1);
    }

    fn windows(build: &str) -> FakeRegistry {
        let mut registry = FakeRegistry::default();
        registry.set(Root::Machine, CURRENT_VERSION, "CurrentBuildNumber", build);
        registry
    }

    #[test]
    fn mica_is_windows_11s() {
        // Windows 11: its first build, 24H2, 25H2.
        for build in ["22000", "26100", "26200"] {
            assert!(has_mica(&windows(build)), "{build}");
        }
        // Windows 10, its server, a build that does not read, none said.
        for build in ["19045", "20348", "", "26100.1"] {
            assert!(!has_mica(&windows(build)), "{build}");
        }
        assert!(!has_mica(&FakeRegistry::default()));
    }

    /// The window is asked for Mica, or for none, and the page told whether
    /// this Windows has it; the mock runtime only takes the request.
    #[test]
    fn mica_is_put_only_where_windows_has_it() {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, MAIN, tauri::WebviewUrl::default())
            .build()
            .unwrap();
        for (on, dark) in [(true, true), (true, false), (false, true)] {
            assert!(set_mica(&window, &windows("26200"), on, dark));
            assert!(!set_mica(&window, &windows("19045"), on, dark));
        }
    }

    /// What the page sends for a command.
    fn request(command: &str, body: serde_json::Value) -> tauri::webview::InvokeRequest {
        tauri::webview::InvokeRequest {
            cmd: command.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(body),
            headers: tauri::http::HeaderMap::default(),
            invoke_key: tauri::test::INVOKE_KEY.to_owned(),
        }
    }

    /// The command itself, on this PC's Windows, whatever it is.
    #[test]
    fn the_command_says_what_this_windows_has() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![window_mica])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, MAIN, tauri::WebviewUrl::default())
            .build()
            .unwrap();
        let answer = tauri::test::get_ipc_response(
            &window,
            request(
                "window_mica",
                serde_json::json!({ "on": false, "dark": true }),
            ),
        )
        .unwrap();
        assert_eq!(
            answer.deserialize::<bool>().unwrap(),
            has_mica(&WindowsRegistry)
        );
    }
}
