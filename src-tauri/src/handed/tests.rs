use std::fs;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use tauri::Listener;
use tauri::test::MockRuntime;

use super::*;
use crate::audio::Engine;
use crate::commands::tests::{Quiet, invoke, with_player};
use crate::library::TrackId;
use crate::library::asf::tests::tagged_wma;
use crate::library::track::tests::tagged_copy;

/// A library of the fixtures (« Musique ») with a built-in player whose
/// output is silent, a folder of music out of it (« Ailleurs »), and
/// Kanade's window, through Tauri.
struct Setup {
    app: tauri::App<MockRuntime>,
    webview: tauri::WebviewWindow<MockRuntime>,
    /// The tracks of the library, and their format.
    tracks: Vec<(TrackId, String)>,
    heard: mpsc::Receiver<(&'static str, String)>,
    dir: tempfile::TempDir,
}

fn setup() -> Setup {
    setup_with(|_| Handed::default())
}

/// With the files Kanade holds as it starts, from the folder of music out of
/// the library.
fn setup_with(handed: impl FnOnce(&Path) -> Handed) -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![
            handed_play,
            handed_tracks,
            handed_libraries,
            handed_unseen,
        ])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let (libraries, audio, tracks) = with_player(dir.path(), Quiet);
    app.manage(libraries);
    app.manage(audio);
    app.manage(Playlists(dir.path().join("playlists")));
    let (told, heard) = mpsc::channel();
    for name in [FILES_DROPPED, FILES_OPENED] {
        let told = told.clone();
        app.listen_any(name, move |event| {
            let _ = told.send((name, event.payload().to_owned()));
        });
    }
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let outside = dir.path().join("Ailleurs");
    fs::create_dir(&outside).unwrap();
    tagged_copy("tone.flac", &outside.join("1 - a.flac"), "A");
    tagged_wma(&outside.join("2 - b.wma"), "B en WMA");
    fs::write(outside.join("pochette.txt"), "la").unwrap();
    fs::write(dir.path().join("notes.txt"), "la").unwrap();
    app.manage(handed(&outside));
    Setup {
        app,
        webview,
        tracks,
        heard,
        dir,
    }
}

impl Setup {
    fn outside(&self) -> PathBuf {
        self.dir.path().join("Ailleurs")
    }

    /// A file of the library, by its format.
    fn library_file(&self, format: &str) -> (TrackId, PathBuf) {
        let id = self.tracks.iter().find(|(_, f)| f == format).unwrap().0;
        let libraries = self.app.state::<Libraries>();
        let path = libraries
            .get()
            .unwrap()
            .track_paths(&[id])
            .unwrap()
            .remove(0);
        (id, PathBuf::from(path))
    }

    /// The next event named `name`, as the window hears it.
    fn next(&self, name: &str) -> serde_json::Value {
        loop {
            let (heard, payload) = self.heard.recv_timeout(Duration::from_secs(10)).unwrap();
            if heard == name {
                return serde_json::from_str(&payload).unwrap();
            }
        }
    }

    fn queue(&self) -> Vec<TrackId> {
        self.app
            .state::<Audio>()
            .get()
            .unwrap()
            .read(|engine| engine.queue().to_vec())
    }

    /// The files of a drop: a folder out of every library, a file of the
    /// library, a text.
    fn drop_some(&self) -> serde_json::Value {
        let (_, mp3) = self.library_file("MP3");
        dropped(
            self.app.handle(),
            vec![self.outside(), mp3, self.dir.path().join("notes.txt")],
        );
        self.next(FILES_DROPPED)["batch"].clone()
    }
}

/// What a second launch did to Kanade's window, in order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Did {
    ToFront,
    Blink,
    /// The launch is dealt with: nothing more comes.
    Done,
}

/// Kanade's window, as a second launch sees it.
struct FakeWindow(mpsc::Sender<Did>);

impl Attention for FakeWindow {
    fn to_front(&self) {
        let _ = self.0.send(Did::ToFront);
    }

    fn blink(&self) {
        let _ = self.0.send(Did::Blink);
    }
}

impl Drop for FakeWindow {
    fn drop(&mut self) {
        let _ = self.0.send(Did::Done);
    }
}

impl Setup {
    /// Kanade started again with these files; what it did to the window.
    fn launch_again(&self, files: &[&str], cwd: &str) -> Vec<Did> {
        let (did, seen) = mpsc::channel();
        let args: Vec<String> = std::iter::once("kanade.exe")
            .chain(files.iter().copied())
            .map(str::to_owned)
            .collect();
        second_launch(self.app.handle(), FakeWindow(did), &args, cwd);
        std::iter::from_fn(|| seen.recv_timeout(Duration::from_secs(10)).ok())
            .take_while(|did| *did != Did::Done)
            .collect()
    }

    /// Files opened from now on are not of the same selection.
    fn later(&self) {
        self.app.state::<Handed>().lock().arrived_at = None;
    }

    /// The next file is of the same selection as the last one, however long
    /// that one took to play here.
    fn together(&self) {
        self.app.state::<Handed>().lock().arrived_at = Some(Instant::now());
    }

    fn playing(&self) -> bool {
        self.app.state::<Audio>().get().unwrap().state().playing
    }
}

/// KAN-121: a file opened from the Explorer plays, Kanade's window left
/// where it is. Started again without a file, Kanade comes to the front.
#[test]
fn a_file_opened_from_the_explorer_leaves_the_window_where_it_is() {
    let s = setup();
    let cwd = s.outside().to_str().unwrap().to_owned();
    tagged_copy("tone.flac", &s.outside().join("3 - c.flac"), "C");

    assert_eq!(s.launch_again(&["1 - a.flac"], &cwd), []);
    assert_eq!(s.queue().len(), 1);
    assert!(s.playing());
    // The others of a selection neither.
    s.together();
    assert_eq!(s.launch_again(&["3 - c.flac"], &cwd), []);
    assert_eq!(s.queue().len(), 2);
    // Nor one added while the player is paused since.
    s.app.state::<Audio>().get().unwrap().with(Engine::pause);
    assert_eq!(s.launch_again(&["1 - a.flac"], &cwd), []);

    // From the Start menu, or with a file gone since.
    assert_eq!(s.launch_again(&[], &cwd), [Did::ToFront]);
    assert_eq!(s.launch_again(&["parti.flac"], &cwd), [Did::ToFront]);
}

/// KAN-121: what cannot play is said in the window, left where it is:
/// Kanade's button blinks in the taskbar.
#[test]
fn a_file_that_cannot_play_blinks_the_button_of_the_taskbar() {
    let s = setup();
    let cwd = s.outside().to_str().unwrap().to_owned();
    // Its tags read, its sound cut off.
    let whole = fs::read(s.outside().join("1 - a.flac")).unwrap();
    fs::write(s.outside().join("4 - coupé.flac"), &whole[..40]).unwrap();
    for file in ["2 - b.wma", "pochette.txt", "4 - coupé.flac"] {
        s.later();
        assert_eq!(s.launch_again(&[file], &cwd), [Did::Blink], "{file}");
        assert!(!s.playing(), "{file}");
    }
    // Among others that play.
    s.later();
    assert_eq!(
        s.launch_again(&["1 - a.flac", "2 - b.wma"], &cwd),
        [Did::Blink]
    );
    assert!(s.playing());
}

/// KAN-121: a selection whose first file cannot play: the next one plays,
/// instead of the queue of before, not silently after it.
#[test]
fn the_first_file_of_a_selection_that_can_play_plays() {
    let s = setup();
    let (mp3, _) = s.library_file("MP3");
    let audio = s.app.state::<Audio>();
    audio.get().unwrap().with(|engine| {
        engine.play(vec![mp3], 0);
        engine.pause();
    });
    let cwd = s.outside().to_str().unwrap().to_owned();
    tagged_copy("tone.flac", &s.outside().join("3 - c.flac"), "C");
    assert_eq!(s.launch_again(&["2 - b.wma"], &cwd), [Did::Blink]);
    assert_eq!(s.queue(), [mp3]);

    s.together();
    assert_eq!(s.launch_again(&["1 - a.flac"], &cwd), []);
    let first = s.queue();
    assert_eq!(first.len(), 1);
    assert_ne!(first, [mp3]);
    assert!(s.playing());
    // Then the others after it; the window says them all as one.
    s.together();
    assert_eq!(s.launch_again(&["3 - c.flac"], &cwd), []);
    assert_eq!(s.queue().len(), 2);
    assert_eq!(s.queue()[0], first[0]);
    let unseen = invoke(&s.webview, "handed_unseen", serde_json::json!({})).unwrap();
    assert_eq!(unseen["played"], 2);
    assert_eq!(unseen["firstUnread"], "B en WMA");
}

/// KAN-74: files dropped on the player's bar play at once, instead of its
/// queue: those of a library as their tracks, the others in passing; a
/// format the player does not read is said, for Windows' player.
#[test]
fn files_dropped_on_the_player_play_instead_of_its_queue() {
    let s = setup();
    let (mp3, _) = s.library_file("MP3");
    let batch = s.drop_some();
    let played = invoke(
        &s.webview,
        "handed_play",
        serde_json::json!({ "batch": batch }),
    )
    .unwrap();
    assert_eq!(
        played,
        serde_json::json!({
            "played": 2,
            "passing": 1,
            "unread": 1,
            "firstUnread": "B en WMA",
            "ignored": 1,
            "added": false,
        })
    );
    let queue = s.queue();
    assert_eq!(queue.len(), 2);
    assert!(Passing::is_passing(queue[0]));
    assert_eq!(queue[1], mp3);
    let state = s.app.state::<Audio>().get().unwrap().state();
    assert!(state.playing);
    assert_eq!(state.at, Some(0));

    // The same batch again: the same tracks, the same identifiers.
    invoke(
        &s.webview,
        "handed_play",
        serde_json::json!({ "batch": batch }),
    )
    .unwrap();
    assert_eq!(s.queue(), queue);

    // Only files the player does not read: the queue stays as it was.
    dropped(s.app.handle(), vec![s.outside().join("2 - b.wma")]);
    let wma = s.next(FILES_DROPPED)["batch"].clone();
    let played = invoke(
        &s.webview,
        "handed_play",
        serde_json::json!({ "batch": wma }),
    )
    .unwrap();
    assert_eq!(played["played"], 0);
    assert_eq!(played["unread"], 1);
    assert_eq!(s.queue(), queue);
}

/// Dropped on a playlist: the tracks of the index only, the files out of
/// every library counted.
#[test]
fn files_dropped_on_a_playlist_give_their_tracks_of_the_index() {
    let s = setup();
    let (mp3, _) = s.library_file("MP3");
    let batch = s.drop_some();
    let tracks = invoke(
        &s.webview,
        "handed_tracks",
        serde_json::json!({ "batch": batch }),
    )
    .unwrap();
    assert_eq!(
        tracks,
        serde_json::json!({ "ids": [mp3.0], "outside": 2, "ignored": 1 })
    );
    // Nothing played.
    assert!(s.queue().is_empty());
}

/// Dropped anywhere else: their folders become libraries, as before.
#[test]
fn files_dropped_elsewhere_make_libraries() {
    let s = setup();
    dropped(s.app.handle(), vec![s.outside()]);
    let batch = s.next(FILES_DROPPED)["batch"].clone();
    let report = invoke(
        &s.webview,
        "handed_libraries",
        serde_json::json!({ "batch": batch }),
    )
    .unwrap();
    assert_eq!(report["added"][0]["name"], "Ailleurs", "{report}");
    s.app.state::<Libraries>().get().unwrap().wait_idle();
}

/// The interface names a batch Kanade holds, never a path: an unknown one,
/// or one too old, is refused.
#[test]
fn only_the_last_batches_are_kept() {
    let s = setup();
    let first = s.drop_some();
    for _ in 0..KEPT {
        dropped(s.app.handle(), vec![s.outside()]);
    }
    for batch in [first, serde_json::json!(9999)] {
        assert_eq!(
            invoke(
                &s.webview,
                "handed_tracks",
                serde_json::json!({ "batch": batch }),
            )
            .unwrap_err(),
            serde_json::json!({ "code": "not_handed" })
        );
    }
    let last = s.app.state::<Handed>().lock().last;
    assert!(s.app.state::<Handed>().paths(last).is_ok());
}

/// Opened from the Explorer at launch, before the window listens: played,
/// and told once the window asks; from then on, as events.
#[test]
fn files_opened_at_launch_are_played_and_told_once_the_window_asks() {
    let s = setup();
    let handed = s.app.state::<Handed>();
    opened(s.app.handle(), vec![s.outside().join("1 - a.flac")]);
    let queue = s.queue();
    assert_eq!(queue.len(), 1);
    assert!(Passing::is_passing(queue[0]));
    // A selection the Explorer opens one Kanade per file: the next files
    // join the queue, and the window hears of them all at once.
    let first = handed.lock().last;
    s.together();
    opened(s.app.handle(), vec![s.outside().join("2 - b.wma")]);
    let (mp3, mp3_file) = s.library_file("MP3");
    s.together();
    opened(s.app.handle(), vec![mp3_file.clone()]);
    assert_eq!(s.queue(), [queue[0], mp3]);

    let unseen = invoke(&s.webview, "handed_unseen", serde_json::json!({})).unwrap();
    assert_eq!(
        unseen,
        serde_json::json!({
            // The batch Windows' player can open.
            "batch": first + 1,
            "played": 2,
            "passing": 1,
            "unread": 1,
            "firstUnread": "B en WMA",
            "ignored": 0,
            "added": false,
        })
    );
    // Told once.
    assert_eq!(
        invoke(&s.webview, "handed_unseen", serde_json::json!({})).unwrap(),
        serde_json::Value::Null
    );

    // A second launch later, from a terminal: its files go to this Kanade,
    // instead of its queue.
    s.later();
    let cwd = mp3_file.parent().unwrap().to_str().unwrap().to_owned();
    let name = mp3_file.file_name().unwrap().to_str().unwrap().to_owned();
    s.launch_again(&[&name], &cwd);
    let told = s.next(FILES_OPENED);
    assert_eq!(told["played"], 1);
    assert_eq!(told["passing"], 0);
    assert_eq!(told["added"], false);
    assert_eq!(s.queue(), [mp3]);
    // Another right after: added, and said as such.
    s.together();
    opened(s.app.handle(), vec![s.outside().join("1 - a.flac")]);
    assert_eq!(s.next(FILES_OPENED)["added"], true);
    assert_eq!(s.queue().len(), 2);

    // Nothing to open: nothing done.
    opened(s.app.handle(), Vec::new());
    assert_eq!(s.queue().len(), 2);
}

/// Opened together before the window asked: one notice for them all.
#[test]
fn files_opened_together_are_told_as_one() {
    let mut first = Opened {
        batch: 1,
        played: Played {
            played: 1,
            ..Played::default()
        },
    };
    let more = |batch, unread: usize| Opened {
        batch,
        played: Played {
            played: 1,
            unread,
            first_unread: (unread > 0).then(|| format!("B{batch}")),
            ignored: 1,
            added: true,
            ..Played::default()
        },
    };
    first = first.with(more(2, 1)).with(more(3, 1));
    assert_eq!(first.batch, 2);
    assert_eq!(first.played.first_unread.as_deref(), Some("B2"));
    assert_eq!(
        (
            first.played.played,
            first.played.unread,
            first.played.ignored
        ),
        (3, 2, 2)
    );
    assert!(!first.played.added);

    // Not together: the last one only.
    let handed = Handed::default();
    assert_eq!(handed.opened(first), None);
    assert_eq!(handed.opened(more(4, 0)), None);
    let mut alone = more(5, 0);
    alone.played.added = false;
    assert_eq!(handed.opened(alone.clone()), None);
    assert_eq!(handed.unseen(), Some(alone));
}

/// Without a database there is no player: the files opened are left, the
/// window already says why.
#[test]
fn files_opened_without_a_database_are_left() {
    let dir = tempfile::tempdir().unwrap();
    let app = tauri::test::mock_app();
    app.manage(Libraries(None));
    app.manage(Audio(None));
    app.manage(Handed::default());
    let file = dir.path().join("a.flac");
    tagged_copy("tone.flac", &file, "A");
    assert!(!opened(app.handle(), vec![file]));
    assert_eq!(app.state::<Handed>().unseen(), None);
}

/// The files the player does not read go to Windows' own player, never
/// those it reads.
#[test]
fn the_files_the_player_does_not_read_open_in_windows_player() {
    use crate::player::registry::tests::{finder, sample};
    use crate::player::tests::Recorder as Launches;

    let s = setup();
    let reg = sample();
    let launcher = Launches::default();
    let env = Environment {
        finder: finder(&reg),
        launcher: &launcher,
        playlists: s.dir.path(),
        windows: Some(r"C:\Windows".into()),
    };
    let outcome = open_unread(&s.app.state::<Libraries>(), &env, &[s.outside()]).unwrap();
    assert!(outcome.launched);
    let started = launcher.started.borrow();
    assert_eq!(started.len(), 1);
    assert!(
        started[0].1.iter().any(|arg| arg.ends_with("2 - b.wma")),
        "{started:?}"
    );
}

#[test]
fn the_files_of_a_command_line_are_those_that_exist() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a b.flac");
    fs::write(&file, b"").unwrap();
    let absolute = file.to_str().unwrap().to_owned();
    let args = [
        "C:\\Program Files\\Kanade\\kanade.exe".to_owned(),
        "a b.flac".to_owned(),
        absolute,
        "absent.mp3".to_owned(),
        "--autostart".to_owned(),
    ];
    assert_eq!(files_of(&args, dir.path()), [file.clone(), file]);
    assert!(files_of(&args[..1], dir.path()).is_empty());
}

#[test]
fn the_window_reads_what_was_handed_in_its_own_words() {
    assert_eq!(
        serde_json::to_value(Opened {
            batch: 3,
            played: Played {
                played: 2,
                passing: 1,
                unread: 1,
                first_unread: Some("B".to_owned()),
                ignored: 0,
                added: true,
                plays: true,
            },
        })
        .unwrap(),
        serde_json::json!({
            "batch": 3,
            "played": 2,
            "passing": 1,
            "unread": 1,
            "firstUnread": "B",
            "ignored": 0,
            "added": true,
        })
    );
    assert_eq!(
        serde_json::to_value(Dropped { batch: 4 }).unwrap(),
        serde_json::json!({ "batch": 4 })
    );
}

/// The installers' file associations (windows/associations.wxs for the
/// MSI, windows/hooks.nsh for the setup .exe): the same extensions, each one
/// the built-in player reads, every format it reads; the icon and the
/// command on kanade.exe itself, never the installer's icon (KAN-68); the
/// default left to the user.
#[test]
fn the_installers_associate_the_formats_the_player_reads() {
    use std::collections::BTreeSet;

    use crate::library::passing::bare;
    use crate::library::track::tests::{fixture, stamp_of};

    let dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let read = |name: &str| fs::read_to_string(dir.join(name)).unwrap();
    let wxs = read("windows/associations.wxs");
    let nsh = read("windows/hooks.nsh");
    let between = |text: &str, before: &str, after: &str| -> BTreeSet<String> {
        text.split(before)
            .skip(1)
            .map(|rest| rest.split(after).next().unwrap().to_owned())
            .collect()
    };
    let opened = between(&wxs, r"Software\Classes\.", r"\OpenWithProgids");
    let capable = between(&wxs, r#"RegistryValue Name="."#, "\"");
    let hooked = between(&nsh, r#"!insertmacro ${DO} ""#, "\"");
    assert!(opened.len() >= 6, "{opened:?}");
    assert_eq!(capable, opened);
    assert_eq!(hooked, opened);

    let stamp = stamp_of(&fixture("tone.mp3"));
    let formats: BTreeSet<String> = opened
        .iter()
        .map(|ext| bare(format!("a.{ext}"), stamp).format)
        .collect();
    assert!(
        formats.iter().all(|f| crate::audio::reads(f)),
        "{formats:?}"
    );
    assert_eq!(formats.len(), crate::audio::READ.len());

    // Kanade's own exe, never the installer's icon. The MSI names it by its
    // folder: the exe is named after the package (no `mainBinaryName`).
    let conf: serde_json::Value = serde_json::from_str(&read("tauri.conf.json")).unwrap();
    assert!(conf["mainBinaryName"].is_null());
    let exe = format!("&quot;[INSTALLDIR]{}.exe&quot;", env!("CARGO_PKG_NAME"));
    assert!(wxs.contains(&format!(r#"Value="{exe},0""#)));
    assert!(wxs.contains(&format!(r#"Value="{exe} &quot;%1&quot;""#)));
    let values = between(&wxs, r#"Value=""#, "\"");
    assert!(
        values.iter().all(|value| !value.contains("[#")),
        "ICE69, the exe is in another feature: {values:?}"
    );
    let exe = r#"$\"$INSTDIR\${MAINBINARYNAME}.exe$\""#;
    assert!(nsh.contains(&format!(r#"DefaultIcon" "" "{exe},0""#)));
    assert!(nsh.contains(&format!(r#"command" "" "{exe} $\"%1$\"""#)));
    for text in [&wxs, &nsh] {
        assert!(!text.contains("ProductIcon"));
        // An extension's own key (its default) is the user's choice.
        for (at, _) in text.match_indices(r"Software\Classes\.") {
            let rest = &text[at..];
            let key = rest.split(['"', '\n']).next().unwrap();
            assert!(key.ends_with(r"\OpenWithProgids"), "{key}");
        }
    }

    // Both given to Tauri's bundler.
    let windows = &conf["bundle"]["windows"];
    assert_eq!(
        windows["wix"]["fragmentPaths"],
        serde_json::json!(["windows/associations.wxs"])
    );
    assert_eq!(
        windows["wix"]["componentRefs"],
        serde_json::json!(["FileAssociations"])
    );
    assert!(wxs.contains(r#"Component Id="FileAssociations""#));
    assert_eq!(windows["nsis"]["installerHooks"], "windows/hooks.nsh");
}

/// KAN-135: double clicks one after the other, as fast as a hand goes: each
/// file plays at once, instead of the one before.
#[test]
fn a_second_double_click_plays_its_file_at_once() {
    let s = setup();
    let cwd = s.outside().to_str().unwrap().to_owned();
    tagged_copy("tone.flac", &s.outside().join("3 - c.flac"), "C");
    s.launch_again(&["1 - a.flac"], &cwd);
    let first = s.queue();
    std::thread::sleep(Duration::from_millis(600));
    s.launch_again(&["3 - c.flac"], &cwd);
    let second = s.queue();
    assert_eq!(second.len(), 1, "played, not queued after the first");
    assert_ne!(second, first);
    assert!(s.playing());
}

/// KAN-135: from one arrival to the next, however long the files take to be
/// read; those of a selection follow one another.
#[test]
fn only_the_files_of_a_selection_go_together() {
    let handed = Handed::default();
    let start = Instant::now();
    let after = |ms| start + Duration::from_millis(ms);
    for (name, ms, together) in [
        ("a", 0, false),
        ("b", 30, true),
        // A processor that is full.
        ("c", 250, true),
        ("d", 740, true),
        // Another double click.
        ("e", 1240, false),
        ("f", 1250, true),
    ] {
        assert!(handed.arrive(vec![PathBuf::from(name)], after(ms)));
        assert_eq!(
            handed.lock().waiting.back().unwrap().together,
            together,
            "{name}"
        );
    }
    let order: Vec<_> = std::iter::from_fn(|| handed.next())
        .map(|arrival| arrival.paths[0].to_str().unwrap().to_owned())
        .collect();
    assert_eq!(order, ["a", "b", "c", "d", "e", "f"]);
}

/// KAN-135: a selection that starts Kanade: the Explorer hands its other
/// files before the player is there. They wait, then play after the first.
#[test]
fn a_selection_that_starts_kanade_is_played_whole() {
    let s = setup_with(|outside| Handed::launched(vec![outside.join("1 - a.flac")]));
    let cwd = s.outside().to_str().unwrap().to_owned();
    tagged_copy("tone.flac", &s.outside().join("3 - c.flac"), "C");
    // However long Windows keeps it while Kanade starts.
    s.app.state::<Handed>().lock().arrived_at = Some(Instant::now() - 4 * TOGETHER);
    assert_eq!(s.launch_again(&["2 - b.wma"], &cwd), []);
    // Opened twice, as nothing showed yet: once.
    let (mp3, mp3_file) = s.library_file("MP3");
    for _ in 0..2 {
        s.launch_again(&[mp3_file.to_str().unwrap()], &cwd);
    }
    assert!(s.queue().is_empty(), "no player yet");

    started(s.app.handle());
    // The one Windows kept until Kanade had started.
    s.launch_again(&["3 - c.flac"], &cwd);
    let queue = s.queue();
    assert_eq!(queue.len(), 3);
    assert!(Passing::is_passing(queue[0]));
    assert_eq!(queue[1], mp3);
    assert!(s.playing());
    let unseen = invoke(&s.webview, "handed_unseen", serde_json::json!({})).unwrap();
    assert_eq!(unseen["played"], 3);
    assert_eq!(unseen["added"], false);
    assert_eq!(unseen["firstUnread"], "B en WMA");
}

/// KAN-135: started from the Start menu, Kanade has nothing to play; a file
/// opened meanwhile plays once it has started.
#[test]
fn a_file_opened_while_kanade_starts_plays() {
    let s = setup_with(|_| Handed::launched(Vec::new()));
    let cwd = s.outside().to_str().unwrap().to_owned();
    assert_eq!(s.launch_again(&["1 - a.flac"], &cwd), []);
    assert!(s.queue().is_empty());
    started(s.app.handle());
    assert!(play_arrived(s.app.handle()));
    assert_eq!(s.queue().len(), 1);
    assert!(s.playing());

    let idle = setup_with(|_| Handed::launched(Vec::new()));
    started(idle.app.handle());
    assert!(play_arrived(idle.app.handle()));
    assert!(idle.queue().is_empty());
}
