use std::sync::mpsc;

use super::*;
use crate::library::index::{Changes, TrackId};
use crate::library::playlists::PlaylistEdit;
use crate::library::rules::Rule;
use crate::library::track::{FileStamp, Track};
use crate::library::whole_file;

fn file(playlist: &str, text: &str) -> ListFile {
    ListFile {
        playlist: playlist.to_owned(),
        name: format!("{}.m3u8", playlists::file_name(playlist)),
        text: text.to_owned(),
    }
}

fn read(folder: &Path, name: &str) -> String {
    fs::read_to_string(folder.join(name)).unwrap()
}

#[test]
fn writes_the_playlists_then_only_those_that_changed() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path();
    let mut written = BTreeMap::new();
    let files = [
        file("Jazz", "#EXTM3U\r\na.flac\r\n"),
        file("Rock", "#EXTM3U\r\n"),
    ];
    assert!(keep(folder, &files, &mut written).unwrap().is_empty());
    assert_eq!(read(folder, "Jazz.m3u8"), "#EXTM3U\r\na.flac\r\n");
    assert_eq!(written.len(), 2);
    assert_eq!(written["jazz.m3u8"], fnv1a(b"#EXTM3U\r\na.flac\r\n"));
    // Nothing changed: nothing written (a file the user's player locks
    // would not be touched).
    let before = fs::metadata(folder.join("Rock.m3u8"))
        .unwrap()
        .modified()
        .unwrap();
    let changed = [
        file("Jazz", "#EXTM3U\r\nb.flac\r\n"),
        file("Rock", "#EXTM3U\r\n"),
    ];
    assert!(keep(folder, &changed, &mut written).unwrap().is_empty());
    assert_eq!(read(folder, "Jazz.m3u8"), "#EXTM3U\r\nb.flac\r\n");
    let after = fs::metadata(folder.join("Rock.m3u8"))
        .unwrap()
        .modified()
        .unwrap();
    assert_eq!(before, after);
    assert!(!folder.join(".kanade-playlist.tmp").exists());
}

#[test]
fn never_writes_over_a_file_it_did_not_write() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path();
    fs::write(folder.join("Jazz.m3u8"), "the user's own").unwrap();
    fs::write(folder.join("Rock.m3u8"), "#EXTM3U\r\n").unwrap();
    let mut written = BTreeMap::new();
    let files = [file("Jazz", "#EXTM3U\r\n"), file("Rock", "#EXTM3U\r\n")];
    // Already as Kanade would write it: taken as its own.
    assert_eq!(keep(folder, &files, &mut written).unwrap(), ["Jazz"]);
    assert_eq!(read(folder, "Jazz.m3u8"), "the user's own");
    assert_eq!(written.keys().collect::<Vec<_>>(), ["rock.m3u8"]);

    // A file of Kanade's changed since: left alone, and no longer its own.
    fs::write(folder.join("Rock.m3u8"), "changed by hand").unwrap();
    let files = [file("Rock", "#EXTM3U\r\nc.flac\r\n")];
    assert_eq!(keep(folder, &files, &mut written).unwrap(), ["Rock"]);
    assert_eq!(read(folder, "Rock.m3u8"), "changed by hand");
    assert!(written.is_empty());
}

#[test]
fn the_file_of_a_playlist_gone_goes_unless_it_was_changed() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path();
    let mut written = BTreeMap::new();
    let files = [file("Jazz", "#EXTM3U\r\n"), file("Rock", "#EXTM3U\r\n")];
    keep(folder, &files, &mut written).unwrap();
    fs::write(folder.join("Rock.m3u8"), "kept by the user").unwrap();
    // Both playlists renamed (or deleted).
    let files = [file("Soir", "#EXTM3U\r\n")];
    assert!(keep(folder, &files, &mut written).unwrap().is_empty());
    assert!(!folder.join("Jazz.m3u8").exists());
    assert_eq!(read(folder, "Rock.m3u8"), "kept by the user");
    assert_eq!(written.keys().collect::<Vec<_>>(), ["soir.m3u8"]);
    // A file already gone is forgotten.
    fs::remove_file(folder.join("Soir.m3u8")).unwrap();
    assert!(keep(folder, &[], &mut written).unwrap().is_empty());
    assert!(written.is_empty());
}

#[test]
fn two_playlists_of_one_file_name_and_a_folder_gone() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path();
    let mut written = BTreeMap::new();
    let files = [file("A/B", "#EXTM3U\r\n"), file("A_B", "#EXTM3U\r\nx\r\n")];
    assert_eq!(keep(folder, &files, &mut written).unwrap(), ["A_B"]);
    assert_eq!(read(folder, "A_B.m3u8"), "#EXTM3U\r\n");
    let gone = folder.join("Débranché");
    let error = keep(&gone, &files, &mut written).unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::NotFound);
}

/// An index of the library `D:\Musique`, two tracks, a playlist by hand
/// and one by rule.
fn index_with_playlists() -> (Index, Vec<TrackId>) {
    let mut index = Index::open_in_memory().unwrap();
    index
        .conn
        .execute(
            r"INSERT INTO libraries (name, root, root_key, added_ms)
              VALUES ('Musique', 'D:\Musique', 'd:\musique', 1)",
            [],
        )
        .unwrap();
    let tracks = ["a", "b"]
        .iter()
        .map(|name| {
            let mut track = Track::bare(
                format!(r"D:\Musique\{name}.flac"),
                FileStamp {
                    size: 1,
                    modified_ms: 1,
                },
            );
            track.title = Some(name.to_uppercase());
            track.artist = Some("Artiste".into());
            track.genre = Some(if *name == "a" { "Jazz" } else { "Rock" }.into());
            track.duration_ms = Some(61_400);
            track
        })
        .collect();
    index
        .apply(&Changes {
            insert: tracks,
            ..Changes::default()
        })
        .unwrap();
    let ids: Vec<TrackId> = index.tracks().unwrap().iter().map(|t| t.id).collect();
    index
        .edit_playlists(
            PlaylistEdit::Create {
                name: "Soir: calme".into(),
                folder: None,
                tracks: vec![ids[1], ids[0]],
            },
            1,
        )
        .unwrap();
    index
        .edit_playlists(
            PlaylistEdit::CreateRule {
                name: "Jazz".into(),
                folder: None,
                rule: Rule {
                    genre: "jazz".into(),
                    ..Rule::default()
                },
            },
            1,
        )
        .unwrap();
    (index, ids)
}

#[test]
fn each_playlist_is_a_file_of_its_name_by_hand_or_by_rule() {
    let (index, _) = index_with_playlists();
    let files = list_files(&index, Path::new(r"D:\Listes"), 7).unwrap();
    let names: Vec<(&str, &str)> = files
        .iter()
        .map(|f| (f.playlist.as_str(), f.name.as_str()))
        .collect();
    assert_eq!(
        names,
        [("Soir: calme", "Soir_ calme.m3u8"), ("Jazz", "Jazz.m3u8")]
    );
    assert!(files[0].text.starts_with("#EXTM3U\r\n"));
    let b = files[0].text.find("B").unwrap();
    let a = files[0].text.find("Artiste - A").unwrap();
    assert!(b < a, "{}", files[0].text);
    assert!(
        files[1].text.contains(r"..\Musique\a.flac"),
        "{}",
        files[1].text
    );
    assert!(!files[1].text.contains("b.flac"));
}

#[test]
fn update_says_where_the_folder_stands() {
    let (index, _) = index_with_playlists();
    let dir = tempfile::tempdir().unwrap();
    let mut kept = Kept {
        folder: Some(dir.path().to_path_buf()),
        written: BTreeMap::new(),
    };
    fs::write(dir.path().join("Jazz.m3u8"), "mine").unwrap();
    let state = update(&index, dir.path(), &mut kept, 9);
    assert_eq!(state.files, 1);
    assert_eq!(state.conflicts, ["Jazz"]);
    assert_eq!(state.updated_ms, Some(9));
    assert_eq!(state.error, None);
    let gone = dir.path().join("parti");
    let state = update(&index, &gone, &mut kept, 10);
    assert!(state.error.is_some());
    assert_eq!(state.updated_ms, None);
    // A folder gone is said without the playlists being worked out.
    index.conn.execute_batch("DROP TABLE playlists").unwrap();
    assert_eq!(
        update(&index, &gone, &mut kept, 11).error.as_deref(),
        Some("folder not found")
    );
}

/// KAN-107: while the player plays, the database changes every 10 seconds;
/// the playlists are worked out once a minute at most, an edit aside.
#[test]
fn the_folder_waits_a_minute_unless_a_playlist_was_edited() {
    let folder = Path::new(r"D:\Listes");
    let last = |failed| Last {
        version: 3,
        folder: folder.to_path_buf(),
        failed,
    };
    let soon = Duration::from_secs(9);
    let due =
        |failed, version, edited, since| last(failed).outdated(version, folder, edited, since);
    // Changed: not yet, then a minute after.
    assert!(!due(false, 4, false, soon));
    assert!(due(false, 4, false, BETWEEN));
    // Edited, or another folder: at once.
    assert!(due(false, 4, true, soon));
    assert!(last(false).outdated(3, Path::new(r"D:\Autres"), false, soon));
    // Nothing changed: only after a quarter of an hour, unless it failed.
    assert!(!due(false, 3, false, BETWEEN));
    assert!(due(false, 3, false, AT_LEAST));
    assert!(!due(true, 3, false, soon));
    assert!(due(true, 3, false, BETWEEN));
}

/// KAN-109: a playlist's file cut short while created leaves nothing, and
/// the next update writes it; an empty file of its name, what a write cut
/// short could leave before, holds nothing: written over, no conflict.
#[test]
fn a_file_cut_short_is_no_conflict_after() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path();
    let mut written = BTreeMap::new();
    let files = [file("Jazz", "#EXTM3U\r\na.flac\r\n")];
    assert!(whole_file::cut_short(|| keep(folder, &files, &mut written)).is_err());
    assert_eq!(fs::read_dir(folder).unwrap().count(), 0);
    assert!(keep(folder, &files, &mut written).unwrap().is_empty());
    assert_eq!(read(folder, "Jazz.m3u8"), "#EXTM3U\r\na.flac\r\n");

    // Written again, cut short: the file before stays whole.
    let changed = [file("Jazz", "#EXTM3U\r\nb.flac\r\n")];
    assert!(whole_file::cut_short(|| keep(folder, &changed, &mut written)).is_err());
    assert_eq!(read(folder, "Jazz.m3u8"), "#EXTM3U\r\na.flac\r\n");
    assert!(keep(folder, &changed, &mut written).unwrap().is_empty());
    assert_eq!(read(folder, "Jazz.m3u8"), "#EXTM3U\r\nb.flac\r\n");

    fs::write(folder.join("Rock.m3u8"), "").unwrap();
    let mut fresh = BTreeMap::new();
    let rock = [file("Rock", "#EXTM3U\r\n")];
    assert!(keep(folder, &rock, &mut fresh).unwrap().is_empty());
    assert_eq!(read(folder, "Rock.m3u8"), "#EXTM3U\r\n");
    assert_eq!(fs::read_dir(folder).unwrap().count(), 2);
}

/// KAN-109: the same folder chosen again keeps what Kanade wrote there:
/// its files are still its own to write again, or to remove. A state
/// cut short leaves the one before, folder and all.
#[test]
fn the_folder_chosen_again_keeps_what_kanade_wrote() {
    let data = tempfile::tempdir().unwrap();
    let lists = tempfile::tempdir().unwrap();
    let kept = Kept {
        folder: Some(lists.path().to_path_buf()),
        written: BTreeMap::from([("rock.m3u8".to_owned(), 7)]),
    };
    fs::write(
        data.path().join(KEPT_FILE),
        serde_json::to_vec(&kept).unwrap(),
    )
    .unwrap();
    // No database: the keeper's thread writes nothing.
    let keeper = Keeper::start(data.path(), |_: &FolderState| {});
    let saved = || -> Kept {
        serde_json::from_slice(&fs::read(data.path().join(KEPT_FILE)).unwrap()).unwrap()
    };
    // The same folder, written in capitals.
    let again = PathBuf::from(lists.path().to_string_lossy().to_uppercase());
    keeper.set_folder(Some(again)).unwrap();
    assert_eq!(saved().written, kept.written);

    assert!(whole_file::cut_short(|| keeper.set_folder(None)).is_err());
    assert_eq!(saved().written, kept.written);
    assert!(keeper.state().folder.is_some());

    let other = tempfile::tempdir().unwrap();
    keeper.set_folder(Some(other.path().to_path_buf())).unwrap();
    assert_eq!(saved().written, BTreeMap::new());
    drop(keeper);
}

#[test]
fn the_keeper_follows_the_database_and_the_folder_chosen() {
    let data = tempfile::tempdir().unwrap();
    let lists = tempfile::tempdir().unwrap();
    let mut writer = store::open(data.path(), 1).unwrap().index;
    let (told, heard) = mpsc::channel();
    let keeper = Keeper::start(data.path(), move |state: &FolderState| {
        let _ = told.send(state.clone());
    });
    assert_eq!(keeper.state(), FolderState::default());

    let chosen = keeper.set_folder(Some(lists.path().to_path_buf())).unwrap();
    assert_eq!(
        chosen.folder.as_deref(),
        Some(lists.path().display().to_string().as_str())
    );
    // The states heard until one `fits`.
    let until = |fits: &dyn Fn(&FolderState) -> bool| loop {
        let state = heard.recv_timeout(Duration::from_secs(20)).unwrap();
        if fits(&state) {
            break state;
        }
    };
    let first = until(&|s| s.updated_ms.is_some());
    assert_eq!((first.files, first.error), (0, None));

    // A playlist made: its file comes within a tick or two, although the
    // folder was just brought up to date.
    writer
        .edit_playlists(
            PlaylistEdit::Create {
                name: "Soir".into(),
                folder: None,
                tracks: Vec::new(),
            },
            2,
        )
        .unwrap();
    keeper.edited();
    until(&|s| s.files == 1);
    assert_eq!(keeper.state().files, 1);
    assert!(lists.path().join("Soir.m3u8").exists());
    // Kept for the next launch.
    let saved: Kept =
        serde_json::from_slice(&fs::read(data.path().join(KEPT_FILE)).unwrap()).unwrap();
    assert_eq!(saved.written.len(), 1);
    let again = Keeper::start(data.path(), |_: &FolderState| {});
    assert_eq!(again.state().folder, chosen.folder);
    drop(again);

    // No folder any more: the files stay.
    let none = keeper.set_folder(None).unwrap();
    assert_eq!(none, FolderState::default());
    keeper.ring();
    drop(keeper);
    assert!(lists.path().join("Soir.m3u8").exists());
}
