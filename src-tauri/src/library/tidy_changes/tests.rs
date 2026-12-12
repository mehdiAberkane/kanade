use std::fs;
use std::path::Path;

use super::*;
use crate::library::file_job::Work;
use crate::library::libraries::TooBroad;
use crate::library::naming::{DEFAULT_TEMPLATE, TemplateError};
use crate::library::scanner::Recorder;
use crate::library::tidy::tests::{SO_WHAT, Setup, Song, library, song};

const ALBUM: &str = r"Miles Davis\1959 - Kind of Blue";

/// An album ripped in a folder of its own, with its neighbours.
fn rip(root: &Path) {
    song(root, r"Rip\track01.flac", SO_WHAT);
    song(
        root,
        r"Rip\track02.flac",
        Song {
            track: Some(2),
            title: "Freddie Freeloader",
            ..SO_WHAT
        },
    );
    fs::write(root.join(r"Rip\cover.jpg"), b"jpg").unwrap();
    fs::write(root.join(r"Rip\track01.lrc"), b"[00:01]So").unwrap();
    fs::create_dir(root.join(r"Rip\Scans")).unwrap();
    fs::write(root.join(r"Rip\Scans\back.png"), b"png").unwrap();
}

const RIPPED: &[&str] = &[
    r"Rip\track01.flac",
    r"Rip\track02.flac",
    r"Rip\cover.jpg",
    r"Rip\track01.lrc",
    r"Rip\Scans\back.png",
];

const TIDIED: &[&str] = &[
    r"01 - So What.flac",
    r"02 - Freddie Freeloader.flac",
    "cover.jpg",
    "01 - So What.lrc",
    r"Scans\back.png",
];

fn path_of(s: &Setup, id: TrackId) -> String {
    s.service.index().track(id).unwrap().unwrap().track.path
}

/// KAN-31: a playlist keeps its tracks, in its order, when their files are
/// tidied, then put back; its file names them where they now are.
#[test]
fn a_playlist_follows_its_files_tidied() {
    use crate::library::m3u::ExportOptions;
    use crate::library::playlists::{PlaylistEdit, PlaylistId};

    let s = library(rip);
    let mut ids = s.all();
    ids.reverse();
    let created = s
        .service
        .edit_playlists(PlaylistEdit::Create {
            name: "Kind of Blue".into(),
            folder: None,
            tracks: ids.clone(),
        })
        .unwrap();
    let list = PlaylistId(created.created.unwrap());
    let export = |at: &str| {
        let file = s.root.join(at);
        let options = ExportOptions {
            relative: true,
            slash: false,
        };
        s.service.export_playlist(list, &file, options).unwrap();
        fs::read_to_string(file).unwrap()
    };

    s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    assert_eq!(s.service.playlists().unwrap().playlists[0].tracks, ids);
    let text = export("tidied.m3u8");
    let freddie = text.find(r"Miles Davis\1959 - Kind of Blue\02 - Freddie Freeloader.flac");
    let so_what = text.find(r"Miles Davis\1959 - Kind of Blue\01 - So What.flac");
    assert!(freddie.is_some() && freddie < so_what, "{text}");

    s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(s.service.playlists().unwrap().playlists[0].tracks, ids);
    let text = export("back.m3u8");
    assert!(text.contains("\r\nRip\\track02.flac\r\n"), "{text}");
}

#[test]
fn tidies_the_files_keeps_their_tracks_and_puts_them_back() {
    let s = library(rip);
    let ids = s.all();
    let first = s.id(r"Rip\track01.flac");
    let mut heard = Vec::new();
    let report = s
        .service
        .tidy(&ids, DEFAULT_TEMPLATE, |p| heard.push(p))
        .unwrap();
    assert_eq!(
        report,
        TidyReport {
            moved: 2,
            neighbours: 3,
            // Rip\Scans, then Rip.
            folders_removed: 2,
            ..TidyReport::default()
        }
    );
    assert_eq!(heard.first(), Some(&TidyProgress { done: 0, total: 5 }));
    assert_eq!(heard.last(), Some(&TidyProgress { done: 5, total: 5 }));
    for name in TIDIED {
        assert!(s.root.join(ALBUM).join(name).is_file(), "{name}");
    }
    assert!(!s.root.join("Rip").exists());
    // The same track, at its new path: nothing for a scan to find.
    let moved = s.root.join(ALBUM).join("01 - So What.flac");
    assert_eq!(path_of(&s, first), moved.to_string_lossy());
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    assert_eq!(s.all(), ids);
    assert_eq!(path_of(&s, first), moved.to_string_lossy());
    let state = s.service.tidy_state().unwrap();
    assert_eq!(state.template, DEFAULT_TEMPLATE);
    assert_eq!(state.last.as_ref().map(|c| c.files), Some(5));

    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(
        undone,
        TidyReport {
            moved: 2,
            neighbours: 3,
            // Kind of Blue\Scans, Kind of Blue, Miles Davis.
            folders_removed: 3,
            ..TidyReport::default()
        }
    );
    for name in RIPPED {
        assert!(s.root.join(name).is_file(), "{name}");
    }
    assert!(!s.root.join("Miles Davis").exists());
    assert_eq!(
        path_of(&s, first),
        s.root.join(r"Rip\track01.flac").to_string_lossy()
    );
    assert_eq!(s.service.tidy_state().unwrap().last, None);
    assert_eq!(
        s.service.undo_tidy(|_| {}),
        Err(LibraryError::NothingToTidyBack)
    );
}

#[test]
fn already_tidy_files_are_left_and_said() {
    let s = library(|root| {
        song(
            root,
            r"Miles Davis\1959 - Kind of Blue\01 - So What.flac",
            SO_WHAT,
        );
    });
    let report = s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    assert_eq!(
        report,
        TidyReport {
            unchanged: 1,
            ..TidyReport::default()
        }
    );
    // Nothing moved: nothing to undo.
    assert_eq!(s.service.tidy_state().unwrap().last, None);
}

#[test]
fn two_files_that_would_swap_names_stay_as_they_are() {
    let s = library(|root| {
        song(
            root,
            "a.flac",
            Song {
                title: "b",
                ..SO_WHAT
            },
        );
        song(
            root,
            "b.flac",
            Song {
                title: "a",
                ..SO_WHAT
            },
        );
    });
    let before = (
        fs::read(s.root.join("a.flac")).unwrap(),
        fs::read(s.root.join("b.flac")).unwrap(),
    );
    let report = s.service.tidy(&s.all(), "{titre}", |_| {}).unwrap();
    assert_eq!(report.moved, 0);
    let mut left: Vec<(&str, &Left)> = report
        .left
        .iter()
        .map(|l| (l.name.as_str(), &l.left))
        .collect();
    left.sort_by_key(|l| l.0);
    assert_eq!(left, [("a.flac", &Left::Exists), ("b.flac", &Left::Exists)]);
    let after = (
        fs::read(s.root.join("a.flac")).unwrap(),
        fs::read(s.root.join("b.flac")).unwrap(),
    );
    assert_eq!(before, after, "neither replaced");
}

/// The files the plan leaves are said; a cover waits for its track, and
/// stays with it when it cannot move.
#[test]
fn files_left_and_a_cycle_keep_their_neighbours() {
    let s = library(|root| {
        // Two tracks to one name.
        song(root, r"C\one.flac", SO_WHAT);
        song(root, r"C\two.flac", SO_WHAT);
        // A cycle: each one's new name is the other's.
        song(
            root,
            r"Rip\a.flac",
            Song {
                album: "X",
                title: "b",
                ..SO_WHAT
            },
        );
        song(
            root,
            r"X\b.flac",
            Song {
                album: "Rip",
                title: "a",
                ..SO_WHAT
            },
        );
        fs::write(root.join(r"Rip\cover.jpg"), b"jpg").unwrap();
        // A chain: Out\c.flac goes once In\c.flac has left, its cover after it.
        song(
            root,
            r"Out\c.flac",
            Song {
                album: "In",
                title: "c",
                ..SO_WHAT
            },
        );
        fs::write(root.join(r"Out\cover.png"), b"png").unwrap();
        song(
            root,
            r"In\c.flac",
            Song {
                album: "In",
                title: "d",
                ..SO_WHAT
            },
        );
    });
    let report = s
        .service
        .tidy(&s.all(), r"{album}\{titre}", |_| {})
        .unwrap();
    let mut left: Vec<(&str, &Left)> = report
        .left
        .iter()
        .map(|l| (l.name.as_str(), &l.left))
        .collect();
    left.sort_by_key(|l| l.0);
    assert_eq!(
        left,
        [
            ("a.flac", &Left::Exists),
            ("b.flac", &Left::Exists),
            ("cover.jpg", &Left::AlbumLeft),
            ("one.flac", &Left::Collision),
            ("two.flac", &Left::Collision),
        ]
    );
    assert_eq!((report.moved, report.neighbours), (2, 1));
    assert!(s.root.join(r"In\c.flac").is_file());
    assert!(s.root.join(r"In\d.flac").is_file());
    assert!(s.root.join(r"In\cover.png").is_file());
    assert!(s.root.join(r"Rip\cover.jpg").is_file());
}

#[test]
fn a_chain_of_names_moves_in_turn() {
    let s = library(|root| {
        song(
            root,
            "a.flac",
            Song {
                title: "b",
                ..SO_WHAT
            },
        );
        song(
            root,
            "b.flac",
            Song {
                title: "c",
                ..SO_WHAT
            },
        );
    });
    let (a, b) = (s.id("a.flac"), s.id("b.flac"));
    let report = s.service.tidy(&[a, b], "{titre}", |_| {}).unwrap();
    assert_eq!((report.moved, report.left.len()), (2, 0));
    assert_eq!(path_of(&s, a), s.root.join("b.flac").to_string_lossy());
    assert_eq!(path_of(&s, b), s.root.join("c.flac").to_string_lossy());
    // Put back in the other order.
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(undone.moved, 2);
    assert_eq!(path_of(&s, a), s.root.join("a.flac").to_string_lossy());
    assert_eq!(path_of(&s, b), s.root.join("b.flac").to_string_lossy());
}

#[test]
fn a_name_changed_only_in_case_is_renamed() {
    let s = library(|root| {
        song(root, "so what.flac", SO_WHAT);
    });
    let report = s.service.tidy(&s.all(), "{titre}", |_| {}).unwrap();
    assert_eq!(report.moved, 1);
    let names: Vec<String> = fs::read_dir(&s.root)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, ["So What.flac"]);
}

#[test]
fn a_file_changed_since_it_was_read_stays() {
    let s = library(rip);
    // Not watched: no update reads the file again before the tidying.
    let library = s.service.list().unwrap()[0].library.id;
    s.service.set_watch(library, false).unwrap();
    let changed = s.root.join(r"Rip\track02.flac");
    let mut bytes = fs::read(&changed).unwrap();
    bytes.extend_from_slice(b"more");
    fs::write(&changed, bytes).unwrap();
    let report = s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    assert_eq!(report.moved, 1);
    let left: Vec<(&str, &Left)> = report
        .left
        .iter()
        .map(|l| (l.name.as_str(), &l.left))
        .collect();
    // Its album's neighbours stay with it; the lyrics follow theirs.
    assert_eq!(
        left,
        [
            ("track02.flac", &Left::Changed),
            ("cover.jpg", &Left::AlbumLeft),
            ("back.png", &Left::AlbumLeft),
        ]
    );
    assert_eq!(report.neighbours, 1);
    assert!(s.root.join(r"Rip\cover.jpg").is_file());
    assert!(s.root.join(ALBUM).join("01 - So What.lrc").is_file());
}

#[cfg(windows)]
#[test]
fn a_file_open_elsewhere_stays_and_the_rest_moves() {
    use std::os::windows::fs::OpenOptionsExt;
    let s = library(rip);
    // Opened as some players do: no one may delete or rename it meanwhile.
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(s.root.join(r"Rip\track01.flac"))
        .unwrap();
    let report = s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    drop(held);
    assert_eq!((report.moved, report.neighbours), (1, 0));
    let left: Vec<(&str, &Left)> = report
        .left
        .iter()
        .map(|l| (l.name.as_str(), &l.left))
        .collect();
    assert_eq!(
        left,
        [
            ("track01.flac", &Left::InUse),
            ("track01.lrc", &Left::AlbumLeft),
            ("cover.jpg", &Left::AlbumLeft),
            ("back.png", &Left::AlbumLeft),
        ]
    );
    // No empty file of Kanade's left where it was to go.
    assert!(!s.root.join(ALBUM).join("01 - So What.flac").exists());
}

#[test]
fn names_of_emojis_go_onto_the_disk_and_back() {
    let sax = "🎷".repeat(300);
    let s = library(|root| {
        let famille = Song {
            artist: "Måneskin 🔥",
            album: "👨‍👩‍👧 Famille 🇫🇷",
            title: "Café ☕ 東京",
            ..SO_WHAT
        };
        song(root, r"Rip\track01.flac", famille);
        let long = Song {
            track: Some(2),
            title: &sax,
            ..famille
        };
        song(root, r"Rip\track02.flac", long);
    });
    let first = s.id(r"Rip\track01.flac");
    let report = s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    assert_eq!((report.moved, report.left.len()), (2, 0));
    let album = s.root.join(r"Måneskin 🔥\1959 - 👨‍👩‍👧 Famille 🇫🇷");
    let moved = album.join("01 - Café ☕ 東京.flac");
    assert!(moved.is_file());
    assert_eq!(path_of(&s, first), moved.to_string_lossy());
    // The long one, cut where Windows wants it: whole saxophones only.
    let names: Vec<String> = fs::read_dir(&album)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.starts_with("02 - "))
        .collect();
    assert_eq!(names.len(), 1);
    assert!(names[0].ends_with("🎷.flac"), "{}", names[0]);
    assert!(names[0].encode_utf16().count() <= crate::library::naming::MAX_NAME_UNITS);

    s.service.undo_tidy(|_| {}).unwrap();
    assert!(s.root.join(r"Rip\track01.flac").is_file());
    assert!(s.root.join(r"Rip\track02.flac").is_file());
    assert!(!s.root.join("Måneskin 🔥").exists());
}

/// Marks `path` read-only, as a copy from a CD often is, or not.
#[cfg(windows)]
#[allow(
    clippy::permissions_set_readonly_false,
    reason = "on Windows, it only clears the read-only attribute"
)]
fn read_only(path: &Path, on: bool) {
    let mut permissions = fs::metadata(path).unwrap().permissions();
    permissions.set_readonly(on);
    fs::set_permissions(path, permissions).unwrap();
}

/// A read-only file moves, as the Explorer would move it: only its name
/// changes, never what it holds. It stays read-only.
#[cfg(windows)]
#[test]
fn a_read_only_file_or_folder_is_tidied_and_put_back() {
    let s = library(rip);
    let file = s.root.join(r"Rip\track01.flac");
    read_only(&file, true);
    // A folder marked read-only, too, where the album goes.
    let album = s.root.join(ALBUM);
    fs::create_dir_all(&album).unwrap();
    read_only(&album, true);
    let report = s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    assert_eq!(
        (report.moved, report.neighbours, report.left.len()),
        (2, 3, 0)
    );
    let moved = album.join("01 - So What.flac");
    assert!(fs::metadata(&moved).unwrap().permissions().readonly());

    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!((undone.moved, undone.left.len()), (2, 0));
    assert!(fs::metadata(&file).unwrap().permissions().readonly());
    read_only(&file, false);
    if album.exists() {
        read_only(&album, false);
    }
}

/// Rights of Windows denied to everyone on a file or a folder, until
/// dropped (`icacls`, as an administrator would set them).
#[cfg(windows)]
struct Denied(std::path::PathBuf);

#[cfg(windows)]
impl Denied {
    fn new(path: &Path, rights: &str) -> Self {
        icacls(path, &["/deny", &format!("*S-1-1-0:{rights}")]);
        Self(path.to_owned())
    }
}

#[cfg(windows)]
impl Drop for Denied {
    fn drop(&mut self) {
        // While a failed test unwinds, a second panic would abort them all.
        if std::thread::panicking() {
            let _ = run_icacls(&self.0, &["/remove:d", "*S-1-1-0"]);
        } else {
            icacls(&self.0, &["/remove:d", "*S-1-1-0"]);
        }
    }
}

#[cfg(windows)]
fn icacls(path: &Path, args: &[&str]) {
    assert!(run_icacls(path, args), "icacls {} {args:?}", path.display());
}

#[cfg(windows)]
fn run_icacls(path: &Path, args: &[&str]) -> bool {
    std::process::Command::new("icacls")
        .arg(path)
        .args(args)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

/// Whether this process moves `file` out, or writes into `folder`, despite
/// the rights denied: an administrator whose rights to back up and restore
/// files are on passes over them, as on GitHub's runners (`fs::rename`
/// tries again with them when Windows refuses).
#[cfg(windows)]
fn passes_over(file: &Path, folder: &Path) -> bool {
    let probe = folder.join("probe");
    if fs::create_dir(&probe).is_ok() {
        fs::remove_dir(&probe).unwrap();
        return true;
    }
    let away = file.with_file_name("probe.flac");
    if fs::rename(file, &away).is_ok() {
        fs::rename(&away, file).unwrap();
        return true;
    }
    false
}

/// A folder Kanade may not write to keeps its files, said in the report,
/// and the rest is tidied: no empty file nor folder of Kanade's left.
#[cfg(windows)]
#[test]
fn a_folder_kanade_may_not_write_to_keeps_its_files() {
    let s = library(|root| {
        song(root, r"Verrou\track01.flac", SO_WHAT);
        let portrait = Song {
            artist: "Bill Evans",
            album: "Portrait in Jazz",
            title: "Blue in Green",
            ..SO_WHAT
        };
        song(root, r"Autre\track01.flac", portrait);
        let giant = Song {
            artist: "John Coltrane",
            album: "Giant Steps",
            title: "Giant Steps",
            ..SO_WHAT
        };
        song(root, r"Ailleurs\track01.flac", giant);
        fs::create_dir(root.join("Bill Evans")).unwrap();
    });
    // Nothing may leave « Verrou », nor go into « Bill Evans ».
    let locked = s.root.join("Verrou");
    let _file = Denied::new(&locked.join("track01.flac"), "(D)");
    let _folder = Denied::new(&locked, "(DC)");
    let _artist = Denied::new(&s.root.join("Bill Evans"), "(WD,AD)");
    if passes_over(&locked.join("track01.flac"), &s.root.join("Bill Evans")) {
        eprintln!("this process passes over the rights denied: nothing to test");
        return;
    }
    let report = s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    assert_eq!(report.moved, 1);
    assert!(
        s.root
            .join(r"John Coltrane\1959 - Giant Steps\01 - Giant Steps.flac")
            .is_file()
    );
    let mut left: Vec<&str> = report.left.iter().map(|l| l.name.as_str()).collect();
    left.sort_unstable();
    assert_eq!(left, ["track01.flac", "track01.flac"]);
    for l in &report.left {
        // Access denied, in the words of Windows.
        assert!(
            matches!(&l.left, Left::Failed { message } if message.contains("os error 5")),
            "{:?}",
            l.left
        );
    }
    assert!(locked.join("track01.flac").is_file());
    assert!(s.root.join(r"Autre\track01.flac").is_file());
    assert!(!s.root.join("Miles Davis").exists());
    assert_eq!(fs::read_dir(s.root.join("Bill Evans")).unwrap().count(), 0);

    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(undone.moved, 1);
    assert!(s.root.join(r"Ailleurs\track01.flac").is_file());
}

/// Five hundred files, in 25 albums with their covers: all tidied, all put
/// back, each track keeping its id.
#[test]
fn five_hundred_files_tidied_are_all_put_back() {
    const ALBUMS: u32 = 25;
    const TRACKS: u32 = 20;
    let s = library(|root| {
        for a in 0..ALBUMS {
            let (artist, album) = (format!("Artiste {a}"), format!("Album {a}"));
            for t in 1..=TRACKS {
                let title = format!("Titre {t}");
                let tagged = Song {
                    artist: &artist,
                    album: &album,
                    year: Some(2000 + a),
                    disc: None,
                    track: Some(t),
                    title: &title,
                };
                song(root, &format!(r"Rip {a}\track{t:02}.flac"), tagged);
            }
            fs::write(root.join(format!(r"Rip {a}\cover.jpg")), b"jpg").unwrap();
        }
    });
    let ids = s.all();
    assert_eq!(ids.len(), 500);
    let before: Vec<String> = ids.iter().map(|&id| path_of(&s, id)).collect();
    let mut last = None;
    let report = s
        .service
        .tidy(&ids, DEFAULT_TEMPLATE, |p| last = Some(p))
        .unwrap();
    assert_eq!(
        report,
        TidyReport {
            moved: 500,
            neighbours: 25,
            folders_removed: 25,
            ..TidyReport::default()
        }
    );
    assert_eq!(
        last,
        Some(TidyProgress {
            done: 525,
            total: 525
        })
    );
    for a in 0..ALBUMS {
        let folder = s
            .root
            .join(format!(r"Artiste {a}\{} - Album {a}", 2000 + a));
        assert!(folder.join("cover.jpg").is_file());
        for t in 1..=TRACKS {
            assert!(folder.join(format!("{t:02} - Titre {t}.flac")).is_file());
        }
        assert!(!s.root.join(format!("Rip {a}")).exists());
    }
    assert!(
        ids.iter()
            .zip(&before)
            .all(|(&id, b)| path_of(&s, id) != *b)
    );

    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(
        undone,
        TidyReport {
            moved: 500,
            neighbours: 25,
            // Each album's folder, then its artist's.
            folders_removed: 50,
            ..TidyReport::default()
        }
    );
    assert_eq!(s.all(), ids);
    for (&id, b) in ids.iter().zip(&before) {
        assert_eq!(path_of(&s, id), *b);
        assert!(Path::new(b).is_file(), "{b}");
    }
    for a in 0..ALBUMS {
        assert!(s.root.join(format!(r"Rip {a}\cover.jpg")).is_file());
        assert!(!s.root.join(format!("Artiste {a}")).exists());
    }
}

#[test]
fn the_undo_survives_a_restart() {
    let Setup {
        _dir: dir,
        root,
        service,
    } = library(rip);
    let ids: Vec<TrackId> = service
        .index()
        .tracks()
        .unwrap()
        .iter()
        .map(|t| t.id)
        .collect();
    service.tidy(&ids, DEFAULT_TEMPLATE, |_| {}).unwrap();
    service.wait_idle();
    drop(service);

    let data = dir.path().join("data");
    let opened = store::open(&data, store::now_ms()).unwrap();
    let service = LibraryService::new(
        store::connect(opened.index, &data).unwrap(),
        Recorder::default(),
        TooBroad::default(),
    );
    assert_eq!(service.tidy_state().unwrap().last.map(|c| c.files), Some(5));
    let undone = service.undo_tidy(|_| {}).unwrap();
    assert_eq!((undone.moved, undone.neighbours), (2, 3));
    for name in RIPPED {
        assert!(root.join(name).is_file(), "{name}");
    }
    service.wait_idle();
}

#[test]
fn a_tidying_asked_to_stop_stops() {
    let s = library(rip);
    let report = s
        .service
        .tidy(&s.all(), DEFAULT_TEMPLATE, |_| s.service.cancel_tidy())
        .unwrap();
    assert!(report.cancelled);
    assert_eq!(report.moved, 0);
    assert!(s.root.join(r"Rip\track01.flac").is_file());
    assert_eq!(s.service.tidy_state().unwrap().last, None);
}

#[test]
fn an_undo_stopped_is_finished_by_the_next() {
    let s = library(rip);
    s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    let stopped = s.service.undo_tidy(|_| s.service.cancel_tidy()).unwrap();
    assert!(stopped.cancelled);
    // Still the last tidying: the next undo puts back what is left.
    assert!(s.service.tidy_state().unwrap().last.is_some());
    // One file put back by hand meanwhile: already back, not a failure.
    fs::create_dir(s.root.join("Rip")).unwrap();
    fs::rename(
        s.root.join(ALBUM).join("cover.jpg"),
        s.root.join(r"Rip\cover.jpg"),
    )
    .unwrap();
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(
        (undone.moved, undone.neighbours, undone.left.len()),
        (2, 2, 0)
    );
    for name in RIPPED {
        assert!(s.root.join(name).is_file(), "{name}");
    }
}

#[test]
fn an_undo_leaves_a_file_moved_since_or_whose_name_is_taken() {
    let s = library(rip);
    s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    let album = s.root.join(ALBUM);
    fs::remove_file(album.join("cover.jpg")).unwrap();
    fs::create_dir(s.root.join("Rip")).unwrap();
    fs::write(s.root.join(r"Rip\track01.lrc"), b"new lyrics").unwrap();
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    let mut left: Vec<(&str, &Left)> = undone
        .left
        .iter()
        .map(|l| (l.name.as_str(), &l.left))
        .collect();
    left.sort_by_key(|l| l.0);
    assert_eq!(
        left,
        [
            ("01 - So What.lrc", &Left::Exists),
            ("cover.jpg", &Left::Gone)
        ]
    );
    assert_eq!(
        fs::read(s.root.join(r"Rip\track01.lrc")).unwrap(),
        b"new lyrics"
    );
    assert!(album.join("01 - So What.lrc").is_file());
}

/// KAN-83: the library removed, its files are no longer Kanade's to move;
/// the tidying waits, and is undone if the library comes back.
#[test]
fn an_undo_moves_nothing_out_of_the_libraries() {
    let s = library(rip);
    s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    let library = s.service.list().unwrap()[0].library.id;
    s.service.remove(library).unwrap();
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(undone.moved + undone.neighbours, 0);
    assert_eq!(undone.left.len(), RIPPED.len());
    assert!(undone.left.iter().all(|l| l.left == Left::Outside));
    for name in TIDIED {
        assert!(s.root.join(ALBUM).join(name).is_file(), "{name}");
    }
    assert!(s.service.index().last_tidy_change().unwrap().is_some());

    s.service.add(&s.root).unwrap();
    s.service.wait_idle();
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(undone.moved + undone.neighbours, RIPPED.len());
    for name in RIPPED {
        assert!(s.root.join(name).is_file(), "{name}");
    }
    assert_eq!(s.service.index().last_tidy_change().unwrap(), None);
}

/// Windows refuses to rename a folder while a file under it is held, if
/// only for a moment (an antivirus reading the files just moved): tried
/// again for a few seconds.
fn rename_soon(from: &Path, to: &Path) {
    for _ in 0..50 {
        if fs::rename(from, to).is_ok() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    fs::rename(from, to).unwrap();
}

/// KAN-83: the library's folder moved, and Kanade told: the tidying is
/// undone where the files now are.
#[test]
fn an_undo_follows_its_library_moved() {
    let s = library(rip);
    s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    let library = s.service.list().unwrap()[0].library.id;
    // The prints done: Windows renames no folder of a file open.
    s.service.wait_idle();
    let moved = s.root.with_file_name("Musique ailleurs");
    rename_soon(&s.root, &moved);
    s.service.relocate(library, &moved).unwrap();
    s.service.wait_idle();
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(undone.moved, 2);
    assert!(undone.left.is_empty(), "{:?}", undone.left);
    for name in RIPPED {
        assert!(moved.join(name).is_file(), "{name}");
    }
    assert_eq!(s.service.index().last_tidy_change().unwrap(), None);
}

/// KAN-83: nothing came back while the files may come back (open
/// elsewhere): the tidying waits for the next undo. Deleted from a library
/// that is there, they never will: it is done.
#[cfg(windows)]
#[test]
fn an_undo_that_brings_nothing_back_waits_unless_nothing_can_come() {
    use std::os::windows::fs::OpenOptionsExt;
    let s = library(|root| {
        song(root, "track01.flac", SO_WHAT);
    });
    s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    let tidied = s.root.join(ALBUM).join("01 - So What.flac");
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&tidied)
        .unwrap();
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(undone.left[0].left, Left::InUse);
    assert!(s.service.index().last_tidy_change().unwrap().is_some());
    drop(held);

    fs::remove_file(&tidied).unwrap();
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(undone.left[0].left, Left::Gone);
    assert_eq!(s.service.index().last_tidy_change().unwrap(), None);
}

#[test]
fn one_change_of_the_files_at_a_time_and_a_template_that_works() {
    let s = library(rip);
    {
        let _tags = s.service.files().start(Work::Tags).unwrap();
        assert_eq!(
            s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}),
            Err(LibraryError::TagsBusy)
        );
        assert_eq!(s.service.undo_tidy(|_| {}), Err(LibraryError::TagsBusy));
    }
    let wrong = LibraryError::InvalidTemplate {
        problem: TemplateError::NoTitle,
    };
    assert_eq!(
        s.service.tidy(&s.all(), r"{album}", |_| {}),
        Err(wrong.clone())
    );
    assert_eq!(s.service.tidy_preview(&s.all(), r"{album}"), Err(wrong));
    assert_eq!(
        s.service
            .tidy_preview(&s.all(), DEFAULT_TEMPLATE)
            .unwrap()
            .moves
            .len(),
        5
    );
    assert_eq!(
        serde_json::to_value(LibraryError::InvalidTemplate {
            problem: TemplateError::UnknownField { name: "x".into() }
        })
        .unwrap(),
        serde_json::json!({
            "code": "invalid_template",
            "problem": { "problem": "unknown_field", "name": "x" }
        })
    );
}

#[test]
fn moves_a_file_only_where_nothing_is() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_string_lossy().into_owned();
    let (a, b) = (dir.path().join("a"), dir.path().join("b"));
    fs::write(&a, b"a").unwrap();
    fs::write(&b, b"b").unwrap();
    let mut made = Vec::new();
    assert_eq!(
        move_file(&a, &b, None, &root, false, &mut made),
        Err(Left::Exists)
    );
    assert_eq!(fs::read(&b).unwrap(), b"b");
    // Changed since it was read.
    let stamp = FileStamp::of(&fs::metadata(&a).unwrap());
    let other = FileStamp {
        size: stamp.size + 1,
        ..stamp
    };
    let c = dir.path().join(r"x\y\c");
    assert_eq!(
        move_file(&a, &c, Some(other), &root, false, &mut made),
        Err(Left::Changed)
    );
    assert_eq!(
        move_file(&dir.path().join("none"), &c, None, &root, false, &mut made),
        Err(Left::Gone)
    );
    // A folder is not moved as a file.
    assert_eq!(
        move_file(dir.path(), &c, None, &root, false, &mut made),
        Err(Left::Gone)
    );
    // Where a file stands in the way of a folder: refused, nothing made.
    let under_a_file = b.join("c");
    assert!(matches!(
        move_file(&a, &under_a_file, None, &root, false, &mut made),
        Err(Left::Failed { .. })
    ));
    assert!(made.is_empty());
    move_file(&a, &c, Some(stamp), &root, false, &mut made).unwrap();
    assert_eq!(fs::read(&c).unwrap(), b"a");
    assert_eq!(made, [dir.path().join(r"x\y"), dir.path().join("x")]);
    assert_eq!(
        remove_emptied(made.into_iter(), &[&dir.path().to_string_lossy()]),
        0
    );
}

/// KAN-108: nothing goes through a junction, the plan made before it or
/// not, and no junction is ever removed as a folder left empty.
#[test]
fn a_tidying_goes_through_no_junction_and_removes_none() {
    let s = library(rip);
    let outside = s.root.parent().unwrap().join("Ailleurs");
    fs::create_dir(&outside).unwrap();
    let link = s.root.join("Miles Davis");
    paths::junction(&link, &outside);
    let report = s.service.tidy(&s.all(), DEFAULT_TEMPLATE, |_| {}).unwrap();
    assert_eq!(report.moved, 0);
    assert!(report.left.iter().all(|l| l.left == Left::Link));
    assert_eq!(report.left.len(), 2);
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    for name in RIPPED {
        assert!(s.root.join(name).is_file(), "{name}");
    }
    assert!(link.is_dir());

    // A junction made after the plan: the move itself refuses it.
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Musique");
    fs::create_dir(&root).unwrap();
    let file = root.join("a.flac");
    fs::write(&file, b"a").unwrap();
    paths::junction(&root.join("Lien"), &outside);
    let root_text = root.to_string_lossy();
    let mut made = Vec::new();
    assert_eq!(
        move_file(
            &file,
            &root.join(r"Lien\New\a.flac"),
            None,
            &root_text,
            true,
            &mut made
        ),
        Err(Left::Link)
    );
    assert!(made.is_empty() && file.is_file());
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    // An empty folder behind a junction, a junction to an empty folder.
    paths::junction(&root.join("Vide"), &outside);
    let folders = [root.join("Vide"), root.join("Lien")];
    assert_eq!(remove_emptied(folders.into_iter(), &[&root_text]), 0);
    assert!(root.join("Vide").is_dir() && root.join("Lien").is_dir());
    assert!(outside.is_dir());
}

/// KAN-108: a rename only lowering takes for a change of case (the Kelvin
/// sign for « k ») never replaces the other file of that name.
#[test]
fn a_name_lowering_alone_takes_for_its_own_replaces_nothing() {
    let s = library(|root| {
        song(
            root,
            "kelvin.flac",
            Song {
                title: "\u{212a}elvin",
                ..SO_WHAT
            },
        );
    });
    let library = s.service.list().unwrap()[0].library.id;
    s.service.set_watch(library, false).unwrap();
    let other = s.root.join("\u{212a}elvin.flac");
    fs::write(&other, b"another file").unwrap();
    let report = s.service.tidy(&s.all(), "{titre}", |_| {}).unwrap();
    assert_eq!(report.moved, 0);
    assert_eq!(fs::read(&other).unwrap(), b"another file");
    assert!(s.root.join("kelvin.flac").is_file());
    // The move itself, asked anyway: the name is taken.
    let root = s.root.to_string_lossy();
    assert_eq!(
        move_file(
            &s.root.join("kelvin.flac"),
            &other,
            None,
            &root,
            true,
            &mut Vec::new()
        ),
        Err(Left::Exists)
    );
    assert_eq!(fs::read(&other).unwrap(), b"another file");
}

/// KAN-108: the empty file a tidying cut short left is replaced by the
/// next, and its track, read unreadable since, leaves the index; an undo
/// puts nothing onto an empty file it did not leave.
#[test]
fn a_tidying_cut_short_is_finished_by_the_next() {
    let s = library(|root| {
        song(root, "a.flac", SO_WHAT);
        fs::write(root.join("So What.flac"), b"").unwrap();
    });
    let library = s.service.list().unwrap()[0].library.id;
    s.service.set_watch(library, false).unwrap();
    let (a, empty) = (s.id("a.flac"), s.id("So What.flac"));
    let report = s.service.tidy(&[a], "{titre}", |_| {}).unwrap();
    assert_eq!(report.moved, 1, "{report:?}");
    let target = s.root.join("So What.flac");
    assert!(fs::metadata(&target).unwrap().len() > 0);
    assert_eq!(path_of(&s, a), target.to_string_lossy());
    assert_eq!(s.service.index().track(empty).unwrap(), None);
    assert_eq!(s.all(), [a]);
    // An empty file at the old name: the undo leaves it, and the track.
    fs::write(s.root.join("a.flac"), b"").unwrap();
    let undone = s.service.undo_tidy(|_| {}).unwrap();
    assert_eq!(undone.moved, 0);
    assert_eq!(undone.left[0].left, Left::Exists);
    assert_eq!(path_of(&s, a), target.to_string_lossy());
}

#[test]
fn removes_only_folders_left_empty_under_a_library() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Musique");
    for folder in [r"a\b", r"c", r"d"] {
        fs::create_dir_all(root.join(folder)).unwrap();
    }
    fs::write(root.join(r"c\desktop.ini"), b"").unwrap();
    let root_text = root.to_string_lossy().into_owned();
    let folders = [
        root.join(r"a\b"),
        root.join("c"),
        root.clone(),
        dir.path().to_path_buf(),
    ];
    assert_eq!(remove_emptied(folders.into_iter(), &[&root_text]), 2);
    assert!(!root.join("a").exists());
    assert!(root.join("c").is_dir(), "a hidden file is something");
    assert!(root.join("d").is_dir(), "not one of the tidying's");
    assert!(root.is_dir());
}
