//! The mini player (KAN-78): a small window of its own, without a frame,
//! that drives the built-in player while the main window steps aside.
//!
//! - It opens from the player's bar (`mini_open`) and hides the main
//!   window; whichever way it closes (its button, Alt+F4), the main window
//!   comes back: Kanade never runs with no window to show.
//! - Closing the main window closes it too, so that Kanade ends.
//! - Above the other windows unless the user unpins it; it keeps its place
//!   from one opening to the next (the window-state plugin, `window.rs`),
//!   brought back into view if its screen is gone.
//! - Its size follows the text size of Appearance (KAN-46): all in it is
//!   in `rem`, and would not fit in a window of the size of 100 %.
//! - It shows what comes next once asked (`mini_next`, KAN-219): the window
//!   grows down, or up when its screen has no room below, so that the player
//!   in it stays where it is. Kept for the next time, by the page.
//! - Its page (`mini.html`) reaches only its own commands
//!   (permissions/mini-player.toml, capabilities/mini.json).
//! - Files dropped on it play at once, as on the player's bar (KAN-74).

use std::path::PathBuf;

use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, Runtime, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window,
};

use crate::commands::{Audio, Libraries, SoundScope};
use crate::library::LibraryError;
use crate::window;

/// The label of the mini player's window.
pub const MINI: &str = "mini";

/// Its size, in logical pixels, with the text at 100 %: it is not resized.
pub const SIZE: (f64, f64) = (380.0, 176.0);

/// What the five tracks that come next add to its height (mini.css).
const NEXT: f64 = 196.0;

/// Its gap from the corner of the screen, the first time it opens.
const MARGIN: f64 = 24.0;

/// Opens the mini player, above the other windows when `on_top`, as high as
/// what comes next needs when `next`, and hides the main window. One already
/// open comes to the front.
#[tauri::command(async)]
// Tauri hands a command its arguments by value, the app included.
#[allow(clippy::needless_pass_by_value)]
pub fn mini_open<R: Runtime>(
    app: AppHandle<R>,
    on_top: bool,
    next: bool,
) -> Result<(), LibraryError> {
    open(&app, on_top, next)?;
    if let Some(main) = app.get_webview_window(window::MAIN) {
        let _ = main.hide();
    }
    Ok(())
}

/// Gives the mini player the height it takes with what comes next, or
/// without; says whether it shows over the player. `above`: where it shows
/// until now.
#[tauri::command(async)]
// Tauri hands a command its arguments by value, the app included.
#[allow(clippy::needless_pass_by_value)]
pub fn mini_next<R: Runtime>(app: AppHandle<R>, show: bool, above: bool) -> bool {
    let Some(mini) = app.get_webview_window(MINI) else {
        return false;
    };
    let (across, folded) = size(&app, false);
    let full = size(&app, true).1;
    let (x, y, screen) = place(&mini);
    let (at, above) = turned(y, folded, full - folded, screen, show, above);
    let move_it = || {
        // Its foot stays where it is: it is never seen past its screen's.
        if above {
            let _ = mini.set_position(LogicalPosition::new(x, at));
        }
    };
    if show {
        move_it();
    }
    let _ = mini.set_size(LogicalSize::new(across, if show { full } else { folded }));
    if !show {
        move_it();
    }
    above
}

/// Where the mini player is, and the top and the bottom of the work area of
/// its screen if it is known, all in logical pixels.
fn place<R: Runtime>(mini: &WebviewWindow<R>) -> (f64, f64, Option<(f64, f64)>) {
    let scale = mini.scale_factor().unwrap_or(1.0);
    let at = mini.outer_position().unwrap_or_default();
    let screen = mini.current_monitor().ok().flatten().map(|screen| {
        let area = screen.work_area();
        let top = f64::from(area.position.y);
        (top / scale, (top + f64::from(area.size.height)) / scale)
    });
    (f64::from(at.x) / scale, f64::from(at.y) / scale, screen)
}

/// The top of a mini player at `y` once it shows what comes next, `added` to
/// its height, or no more; and whether that is over the player: only when
/// the screen (its top, its bottom) has no room below, and has it above.
fn turned(
    y: f64,
    folded: f64,
    added: f64,
    screen: Option<(f64, f64)>,
    show: bool,
    above: bool,
) -> (f64, bool) {
    if !show {
        return (if above { y + added } else { y }, above);
    }
    let above = screen.is_some_and(|(top, bottom)| y + folded + added > bottom && y - added >= top);
    (if above { y - added } else { y }, above)
}

fn open<R: Runtime>(app: &AppHandle<R>, on_top: bool, next: bool) -> Result<(), LibraryError> {
    if let Some(mini) = app.get_webview_window(MINI) {
        let _ = mini.unminimize();
        let _ = mini.show();
        let _ = mini.set_focus();
        return Ok(());
    }
    let size = size(app, next);
    let mut builder = WebviewWindowBuilder::new(app, MINI, WebviewUrl::App("mini.html".into()))
        .title("Kanade")
        .inner_size(size.0, size.1)
        .resizable(false)
        .maximizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(on_top)
        // Shown once in its place: the plugin puts it back as it is made.
        .visible(false);
    if let Some((x, y)) = first_place(app.get_webview_window(window::MAIN).as_ref(), size) {
        builder = builder.position(x, y);
    }
    if let Some(options) = browser_options(app) {
        builder = builder.additional_browser_args(&options);
    }
    let mini = builder.build().map_err(|error| LibraryError::Io {
        message: error.to_string(),
    })?;
    // Its size is this one's, whatever was kept with its place.
    let _ = mini.set_size(LogicalSize::new(size.0, size.1));
    window::keep_in_view(&mini, size);
    // Its button in the taskbar has the player's too (KAN-70).
    crate::thumbs::attach(app, MINI);
    let _ = mini.show();
    let _ = mini.set_focus();
    Ok(())
}

/// The main window's WebView2 options, if it has its own: WebView2 runs
/// the windows of an app with one set of options and refuses a window with
/// others. The end-to-end build gives the main window the Edge driver's
/// (`e2e.rs`); the mini player takes them too.
fn browser_options<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.config()
        .app
        .windows
        .iter()
        .find(|config| config.label == window::MAIN)
        .and_then(|config| config.additional_browser_args.clone())
}

/// Its size, in logical pixels, for the text size the user chose, with what
/// comes `next` or without; that of 100 % without a database.
fn size<R: Runtime>(app: &AppHandle<R>, next: bool) -> (f64, f64) {
    let percent = app
        .try_state::<Libraries>()
        .and_then(|libraries| libraries.get().ok()?.appearance().ok())
        .map_or(100, |appearance| appearance.text_size);
    scaled(percent, next)
}

/// Its size for a text at `percent` of its size.
fn scaled(percent: u16, next: bool) -> (f64, f64) {
    let scale = f64::from(percent) / 100.0;
    let height = if next { SIZE.1 + NEXT } else { SIZE.1 };
    (SIZE.0 * scale, height * scale)
}

/// Where it opens the first time, in logical pixels: the bottom right of
/// the screen of the main window (else the main screen), above the
/// taskbar. None without a screen known.
fn first_place<R: Runtime>(
    main: Option<&tauri::WebviewWindow<R>>,
    size: (f64, f64),
) -> Option<(f64, f64)> {
    let main = main?;
    let screen = main
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main.primary_monitor().ok().flatten())?;
    let scale = screen.scale_factor();
    let area = screen.work_area();
    let (x, y) = (f64::from(area.position.x), f64::from(area.position.y));
    let (width, height) = (f64::from(area.size.width), f64::from(area.size.height));
    Some(corner(
        (x / scale, y / scale),
        (width / scale, height / scale),
        size,
    ))
}

/// The top-left corner of a mini player of `size` at the bottom right of a
/// work area at `(x, y)`, `width` × `height`, all in logical pixels.
fn corner(
    (x, y): (f64, f64),
    (width, height): (f64, f64),
    (across, down): (f64, f64),
) -> (f64, f64) {
    (
        (x + width - across - MARGIN).max(x),
        (y + height - down - MARGIN).max(y),
    )
}

/// A window is gone: the mini player's brings the main window back, the
/// main window's takes the mini player with it. Neither shows the waves
/// any more.
pub fn destroyed<R: Runtime>(window: &Window<R>) {
    let app = window.app_handle();
    if let Some(scope) = app.try_state::<SoundScope>() {
        scope.show(window.label(), false);
    }
    match window.label() {
        MINI => window::to_front(app),
        window::MAIN => {
            if let Some(mini) = app.get_webview_window(MINI) {
                let _ = mini.destroy();
            }
        }
        _ => {}
    }
}

/// Files dropped on the mini player: played at once instead of the queue,
/// off the event loop (reaching the files may take a moment).
pub fn dropped<R: Runtime>(app: &AppHandle<R>, paths: Vec<PathBuf>) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _ =
            crate::handed::play_dropped(&app.state::<Libraries>(), &app.state::<Audio>(), &paths);
    });
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    use serde_json::json;
    use tauri::test::MockRuntime;
    use tauri::{DragDropEvent, Listener, PhysicalPosition, WindowEvent};

    use super::*;
    use crate::audio::Speakers;
    use crate::commands::tests::{invoke, with_player};
    use crate::commands::{self, TauriEvents, on_window_event};

    fn app() -> tauri::App<MockRuntime> {
        tauri::test::mock_builder()
            .plugin(window::place_plugin())
            .invoke_handler(tauri::generate_handler![
                mini_open,
                mini_next,
                commands::track_favorite,
                commands::tracks_mark
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap()
    }

    fn open_window(
        app: &tauri::App<MockRuntime>,
        label: &str,
    ) -> tauri::WebviewWindow<MockRuntime> {
        WebviewWindowBuilder::new(app, label, WebviewUrl::default())
            .build()
            .unwrap()
    }

    #[test]
    fn it_first_opens_at_the_bottom_right_of_the_screen() {
        // A 1920 × 1040 work area (a 40 px taskbar below).
        assert_eq!(
            corner((0.0, 0.0), (1920.0, 1040.0), SIZE),
            (1920.0 - SIZE.0 - MARGIN, 1040.0 - SIZE.1 - MARGIN)
        );
        // A screen on the left, at negative coordinates.
        assert_eq!(
            corner((-1280.0, 0.0), (1280.0, 984.0), SIZE),
            (-SIZE.0 - MARGIN, 984.0 - SIZE.1 - MARGIN)
        );
        // A screen too small: its top-left corner.
        assert_eq!(corner((10.0, 20.0), (200.0, 100.0), SIZE), (10.0, 20.0));
    }

    /// It runs with the main window's WebView2 options, if it has any.
    #[test]
    fn it_takes_the_browser_options_of_the_main_window() {
        assert_eq!(browser_options(app().handle()), None);
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context
            .config_mut()
            .app
            .windows
            .push(tauri::utils::config::WindowConfig {
                additional_browser_args: Some("--remote-debugging-port=0".to_owned()),
                ..Default::default()
            });
        let app = tauri::test::mock_builder().build(context).unwrap();
        assert_eq!(
            browser_options(app.handle()).as_deref(),
            Some("--remote-debugging-port=0")
        );
    }

    /// The text larger (Appearance), the window larger: what is in it is
    /// in `rem`. Without a database, the size of 100 %.
    #[test]
    fn it_grows_with_the_text() {
        assert_eq!(scaled(100, false), SIZE);
        assert_eq!(scaled(130, false), (494.0, 228.8));
        assert_eq!(scaled(90, false), (342.0, 158.4));
        assert_eq!(scaled(100, true), (SIZE.0, 372.0));
        assert_eq!(size(app().handle(), false), SIZE);
        assert_eq!(size(app_without_player().handle(), false), SIZE);

        let dir = tempfile::tempdir().unwrap();
        let app = app();
        let (libraries, _, _) = with_player(dir.path(), TauriEvents(app.handle().clone()));
        let service = libraries.get().unwrap();
        let mut appearance = service.appearance().unwrap();
        appearance.text_size = 130;
        service.save_appearance(appearance).unwrap();
        app.manage(libraries);
        assert_eq!(size(app.handle(), false), scaled(130, false));
        assert_eq!(size(app.handle(), true), scaled(130, true));
    }

    /// What comes next shows under the player, or over it at the foot of a
    /// screen: the player stays where it is, and comes back there.
    #[test]
    fn it_grows_where_its_screen_has_room() {
        let (folded, added) = (SIZE.1, NEXT);
        let screen = Some((0.0, 1040.0));
        let show = |y| turned(y, folded, added, screen, true, false);
        let hide = |y, above| turned(y, folded, added, screen, false, above);
        assert_eq!(show(100.0), (100.0, false));
        assert_eq!(hide(100.0, false), (100.0, false));
        // Just enough, then a pixel short of it.
        let last = 1040.0 - folded - added;
        assert_eq!(show(last), (last, false));
        assert_eq!(show(last + 1.0), (last + 1.0 - added, true));
        let corner = 1040.0 - folded - MARGIN;
        let (up, above) = show(corner);
        assert!(above);
        assert_eq!(hide(up, above).0, corner);
        // No room either way, or no screen known: below.
        assert_eq!(
            turned(50.0, folded, added, Some((0.0, 300.0)), true, false),
            (50.0, false)
        );
        assert_eq!(
            turned(900.0, folded, added, None, true, false),
            (900.0, false)
        );
    }

    /// Asked by its page, and by no window before it opens. The mock runtime
    /// has no screen: it grows down.
    #[test]
    fn it_shows_what_comes_next_when_asked() {
        let app = app();
        let main = open_window(&app, window::MAIN);
        let turn = |show: bool| {
            invoke(&main, "mini_next", json!({ "show": show, "above": false })).unwrap()
        };
        assert_eq!(turn(true), json!(false));
        invoke(&main, "mini_open", json!({ "onTop": true, "next": true })).unwrap();
        let mini = app.get_webview_window(MINI).expect("opened");
        assert_eq!(place(&mini).2, None);
        assert_eq!(turn(false), json!(false));
        assert_eq!(turn(true), json!(false));
        // Over the player until now: it goes back down as it folds.
        let folded = invoke(&mini, "mini_next", json!({ "show": false, "above": true }));
        assert_eq!(folded.unwrap(), json!(true));
    }

    /// It opens from the main window, once; gone, it stops the waves it
    /// showed (and the main window comes back); the main window gone takes
    /// it along. The mock runtime has no screen, so no first place.
    #[test]
    fn it_opens_once_and_goes_with_the_main_window() {
        let app = app();
        let speakers = Speakers::silent();
        let scope = speakers.scope();
        app.manage(SoundScope::start(app.handle(), speakers.scope()));
        let main = open_window(&app, window::MAIN);
        assert_eq!(first_place::<MockRuntime>(None, SIZE), None);
        assert_eq!(first_place(Some(&main), SIZE), None);
        invoke(&main, "mini_open", json!({ "onTop": true, "next": false })).unwrap();
        let mini = app.get_webview_window(MINI).expect("opened");
        // Again: the one open comes to the front, no other is made.
        invoke(&main, "mini_open", json!({ "onTop": false, "next": false })).unwrap();
        assert_eq!(app.webview_windows().len(), 2);

        // Both show the waves; the mini player goes, the main one still does.
        app.state::<SoundScope>().show(MINI, true);
        app.state::<SoundScope>().show(window::MAIN, true);
        on_window_event(&mini.as_ref().window(), &WindowEvent::Destroyed);
        assert!(scope.wanted());
        on_window_event(&main.as_ref().window(), &WindowEvent::Destroyed);
        assert!(!scope.wanted());
        // Another window: nothing else happens.
        destroyed(&open_window(&app, "other").as_ref().window());
    }

    /// Each window reaches only what its capabilities grant (KAN-78): the
    /// main window every command, the mini player its own, read from the
    /// app's real configuration. A command not granted is refused before it
    /// runs; one granted runs (and here finds no library).
    #[test]
    fn each_window_reaches_only_the_commands_it_is_granted() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                commands::tracks_list,
                commands::audio_state,
                mini_open
            ])
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let main = open_window(&app, window::MAIN);
        let mini = WebviewWindowBuilder::new(&app, MINI, WebviewUrl::App("mini.html".into()))
            .build()
            .unwrap();
        let refused = |window: &tauri::WebviewWindow<MockRuntime>, command: &str| {
            let error = invoke(window, command, json!({})).unwrap_err();
            error
                .as_str()
                .is_some_and(|text| text.contains("not allowed"))
        };
        assert!(!refused(&main, "tracks_list"));
        assert!(!refused(&main, "audio_state"));
        assert!(!refused(&mini, "audio_state"));
        assert!(refused(&mini, "tracks_list"));
        assert!(refused(&mini, "mini_open"));
        // Any other window: nothing at all.
        assert!(refused(&open_window(&app, "other"), "audio_state"));
    }

    /// Its heart is the track's, and a mark set by either window is told to
    /// both (`tracks-marked`).
    #[test]
    fn its_heart_follows_the_marks_of_either_window() {
        let dir = tempfile::tempdir().unwrap();
        let app = app();
        let (libraries, audio, tracks) = with_player(dir.path(), TauriEvents(app.handle().clone()));
        app.manage(libraries);
        app.manage(audio);
        let (told, heard) = mpsc::channel();
        app.listen_any("tracks-marked", move |event| {
            let _ = told.send(event.payload().to_owned());
        });
        let mini = open_window(&app, MINI);
        let id = tracks[0].0.0;
        let favorite = |window| invoke(window, "track_favorite", json!({ "id": id })).unwrap();
        assert_eq!(favorite(&mini), json!(false));
        invoke(
            &mini,
            "tracks_mark",
            json!({ "ids": [id], "favorite": true, "rating": null }),
        )
        .unwrap();
        assert_eq!(favorite(&mini), json!(true));
        let marked: serde_json::Value =
            serde_json::from_str(&heard.recv_timeout(Duration::from_secs(5)).unwrap()).unwrap();
        assert_eq!(
            marked,
            json!({ "ids": [id], "favorite": true, "rating": null })
        );
        // A track read in passing, or gone: no heart.
        assert_eq!(
            invoke(&mini, "track_favorite", json!({ "id": -1 })).unwrap(),
            json!(false)
        );
    }

    /// Files dropped on it play at once, instead of the queue; an image or
    /// a folder, nothing.
    #[test]
    fn files_dropped_on_it_play_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let app = app();
        let (libraries, audio, tracks) = with_player(dir.path(), TauriEvents(app.handle().clone()));
        app.manage(libraries);
        app.manage(audio);
        let mini = open_window(&app, MINI);
        let drop = |paths: Vec<PathBuf>| {
            on_window_event(
                &mini.as_ref().window(),
                &WindowEvent::DragDrop(DragDropEvent::Drop {
                    paths,
                    position: PhysicalPosition::new(10.0, 10.0),
                }),
            );
        };
        let id = tracks
            .iter()
            .find(|(_, format)| format == "FLAC")
            .unwrap()
            .0;
        let path = app
            .state::<Libraries>()
            .get()
            .unwrap()
            .track_paths(&[id])
            .unwrap()
            .remove(0);
        drop(vec![PathBuf::from(&path)]);
        let deadline = Instant::now() + Duration::from_secs(10);
        let queue = || {
            app.state::<Audio>()
                .get()
                .unwrap()
                .read(|engine| engine.queue().to_vec())
        };
        while queue() != [id] {
            assert!(Instant::now() < deadline, "never played");
            std::thread::sleep(Duration::from_millis(20));
        }
        // Without a player (no database): nothing, and nothing breaks.
        let without = app_without_player();
        dropped(without.handle(), vec![PathBuf::from(path)]);
    }

    fn app_without_player() -> tauri::App<MockRuntime> {
        let app = app();
        app.manage(Libraries(None));
        app.manage(Audio(None));
        app
    }
}
