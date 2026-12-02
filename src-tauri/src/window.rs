//! The main window's place from one opening to the next (KAN-67), as in
//! Todoom. Windows doesn't keep where a window was: the app does. The main
//! window comes back with its size, its place (so its screen), maximized or
//! not, through Tauri's window-state plugin.
//!
//! Its file, `.window-state.json`, belongs to this computer
//! (`%APPDATA%\fr.devsecopsforce.kanade`): neither in `kanade.db` nor in the
//! data backup, since another PC has other screens. Nothing is granted to the
//! page: the plugin's commands stay out of `capabilities/`, the place is read
//! and written on the Rust side only.

use tauri::plugin::TauriPlugin;
use tauri::{LogicalSize, Monitor, PhysicalPosition, Runtime, WebviewWindow};
use tauri_plugin_window_state::{Builder, StateFlags};

/// The label of Kanade's one window (tauri.conf.json).
const MAIN: &str = "main";

/// The size the main window first opens at (tauri.conf.json), in logical
/// pixels: given back to a window too big for the main screen.
const FIRST_SIZE: (f64, f64) = (1200.0, 800.0);

/// The rows of the title bar, from the top of the window's outer frame (its
/// invisible border included), that must lie on a screen for the mouse to
/// grab it.
const TITLE_BAR: (i64, i64) = (8, 28);
/// How much of the title bar, across, must lie on that screen.
const GRAB_WIDTH: i64 = 120;

/// The plugin, for the main window only: a second window to come (a mini
/// player) would keep its own place, or none.
pub fn place_plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new()
        // Not VISIBLE: a window closed while hidden must not open hidden.
        // Not FULLSCREEN: Kanade has no full screen.
        .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
        .with_filter(|label| label == MAIN)
        .build()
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

/// At launch, once the plugin put the main window back: brings it into view
/// if its title bar is out of reach. A maximized window is left alone:
/// Windows maximizes it on a screen.
pub fn keep_in_view<R: Runtime>(window: &WebviewWindow<R>) {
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
        let _ = window.set_size(LogicalSize::new(FIRST_SIZE.0, FIRST_SIZE.1));
    }
    let _ = window.center();
}

#[cfg(test)]
mod tests {
    use super::*;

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

    /// The size given back is the one Kanade first opens at.
    #[test]
    fn the_first_size_is_the_configured_one() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = &conf["app"]["windows"][0];
        assert_eq!(window["label"].as_str().unwrap_or(MAIN), MAIN);
        assert_eq!(window["width"].as_f64(), Some(FIRST_SIZE.0));
        assert_eq!(window["height"].as_f64(), Some(FIRST_SIZE.1));
    }

    /// The window's place is read and written by the Rust side alone: no
    /// page may move the window through the plugin's commands.
    #[test]
    fn no_page_is_granted_the_window_state_commands() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut read = 0;
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let text = std::fs::read_to_string(&path).unwrap();
            assert!(!text.contains("window-state"), "{}", path.display());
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
        keep_in_view(&window);
        assert_eq!(
            window.outer_position().unwrap(),
            PhysicalPosition::new(0, 0)
        );
    }
}
