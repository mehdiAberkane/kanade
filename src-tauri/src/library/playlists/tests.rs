use std::fs;
use std::path::Path;

use super::*;
use crate::library::index::{Changes, TrackStatus};
use crate::library::scan::{KEEP_GONE_MS, scan_folder_at};
use crate::library::track::tests::tagged_copy;
use crate::library::track::{FileStamp, Track};

/// An index of `n` tracks, `D:\Musique\0.flac`…, and their ids in order.
fn index_of(n: usize) -> (Index, Vec<TrackId>) {
    let mut index = Index::open_in_memory().unwrap();
    let tracks = (0..n)
        .map(|i| {
            let mut track = Track::bare(
                format!(r"D:\Musique\{i:03}.flac"),
                FileStamp {
                    size: 1,
                    modified_ms: 1,
                },
            );
            track.title = Some(format!("Titre {i}"));
            track.artist = Some("Artiste".to_owned());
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
    let mut known: Vec<(String, TrackId)> = index
        .known_under(Path::new(r"D:\Musique"))
        .unwrap()
        .into_values()
        .map(|k| (k.path, k.id))
        .collect();
    known.sort();
    (index, known.into_iter().map(|(_, id)| id).collect())
}

fn make(index: &mut Index, edit: PlaylistEdit) -> EditOutcome {
    index.edit_playlists(edit, 7).unwrap()
}

fn create(index: &mut Index, name: &str, tracks: &[TrackId]) -> PlaylistId {
    let done = make(
        index,
        PlaylistEdit::Create {
            name: name.to_owned(),
            folder: None,
            tracks: tracks.to_vec(),
        },
    );
    PlaylistId(done.created.unwrap())
}

fn playlist(index: &Index, id: PlaylistId) -> Playlist {
    index
        .playlists()
        .unwrap()
        .playlists
        .into_iter()
        .find(|p| p.id == id)
        .unwrap()
}

#[test]
fn holds_each_track_once_in_its_order() {
    let (mut index, ids) = index_of(4);
    let done = index
        .edit_playlists(
            PlaylistEdit::Create {
                name: "Jazz".into(),
                folder: None,
                tracks: vec![ids[2], ids[0], ids[2], ids[1]],
            },
            5,
        )
        .unwrap();
    assert_eq!((done.added, done.already), (3, 1));
    let jazz = PlaylistId(done.created.unwrap());
    assert_eq!(done.playlists.playlists[0].tracks, [ids[2], ids[0], ids[1]]);
    assert_eq!(done.playlists.playlists[0].changed_ms, 5);

    // One already in, one new, one no longer in the index.
    let done = make(
        &mut index,
        PlaylistEdit::Add {
            id: jazz,
            tracks: vec![ids[1], ids[3], TrackId(999)],
        },
    );
    assert_eq!((done.added, done.already), (1, 1));
    assert_eq!(
        playlist(&index, jazz).tracks,
        [ids[2], ids[0], ids[1], ids[3]]
    );
    assert_eq!(playlist(&index, jazz).changed_ms, 7);

    make(
        &mut index,
        PlaylistEdit::Remove {
            id: jazz,
            tracks: vec![ids[0], TrackId(999)],
        },
    );
    make(
        &mut index,
        PlaylistEdit::Add {
            id: jazz,
            tracks: vec![ids[0]],
        },
    );
    assert_eq!(
        playlist(&index, jazz).tracks,
        [ids[2], ids[1], ids[3], ids[0]]
    );

    // Gone with the playlist, not from the index.
    make(&mut index, PlaylistEdit::Delete { id: jazz });
    assert_eq!(index.playlists().unwrap(), Playlists::default());
    assert_eq!(index.count().unwrap(), 4);
    for edit in [
        PlaylistEdit::Delete { id: jazz },
        PlaylistEdit::Add {
            id: jazz,
            tracks: vec![],
        },
        PlaylistEdit::Duplicate { id: jazz },
    ] {
        assert_eq!(
            index.edit_playlists(edit, 1),
            Err(LibraryError::PlaylistNotFound)
        );
    }
}

#[test]
fn names_are_unique_without_case_and_cleaned() {
    let (mut index, _) = index_of(0);
    let jazz = create(&mut index, "  Jazz\n ", &[]);
    assert_eq!(playlist(&index, jazz).name, "Jazz");
    let refused = |index: &mut Index, name: &str| {
        index.edit_playlists(
            PlaylistEdit::Create {
                name: name.into(),
                folder: None,
                tracks: vec![],
            },
            1,
        )
    };
    assert_eq!(
        refused(&mut index, "JAZZ"),
        Err(LibraryError::PlaylistNameTaken {
            name: "JAZZ".into()
        })
    );
    assert_eq!(
        refused(&mut index, " \t "),
        Err(LibraryError::PlaylistNameEmpty)
    );
    // Its own name, in another case: kept.
    make(
        &mut index,
        PlaylistEdit::Rename {
            id: jazz,
            name: "jazz".into(),
        },
    );
    assert_eq!(playlist(&index, jazz).name, "jazz");
    let rock = create(&mut index, &"é".repeat(MAX_NAME_CHARS + 30), &[]);
    assert_eq!(playlist(&index, rock).name.chars().count(), MAX_NAME_CHARS);
    assert_eq!(
        index.edit_playlists(
            PlaylistEdit::Rename {
                id: rock,
                name: "Jazz".into()
            },
            1
        ),
        Err(LibraryError::PlaylistNameTaken {
            name: "Jazz".into()
        })
    );

    // Folders have names of their own: one may be a playlist's.
    let folder = make(
        &mut index,
        PlaylistEdit::CreateFolder {
            name: "Jazz".into(),
        },
    );
    assert!(folder.created.is_some());
    assert_eq!(
        index.edit_playlists(
            PlaylistEdit::CreateFolder {
                name: "JAZZ".into()
            },
            1
        ),
        Err(LibraryError::PlaylistNameTaken {
            name: "JAZZ".into()
        })
    );
}

#[test]
fn copies_and_imports_take_a_free_name() {
    let (mut index, ids) = index_of(2);
    let folder = FolderId(
        make(
            &mut index,
            PlaylistEdit::CreateFolder {
                name: "Soirées".into(),
            },
        )
        .created
        .unwrap(),
    );
    let done = make(
        &mut index,
        PlaylistEdit::Create {
            name: "Jazz".into(),
            folder: Some(folder),
            tracks: ids.clone(),
        },
    );
    let jazz = PlaylistId(done.created.unwrap());
    let copy = PlaylistId(
        make(&mut index, PlaylistEdit::Duplicate { id: jazz })
            .created
            .unwrap(),
    );
    let copied = playlist(&index, copy);
    assert_eq!(
        (copied.name.as_str(), copied.folder, copied.tracks),
        ("Jazz (copie)", Some(folder), ids.clone())
    );
    let again = make(&mut index, PlaylistEdit::Duplicate { id: jazz });
    assert_eq!(
        playlist(&index, PlaylistId(again.created.unwrap())).name,
        "Jazz (copie) (2)"
    );

    let imported = make(
        &mut index,
        PlaylistEdit::Import {
            name: "jazz".into(),
            tracks: vec![ids[1], ids[1]],
        },
    );
    assert_eq!((imported.added, imported.already), (1, 1));
    let imported = playlist(&index, PlaylistId(imported.created.unwrap()));
    assert_eq!(
        (imported.name.as_str(), imported.folder),
        ("jazz (2)", None)
    );
    let unnamed = make(
        &mut index,
        PlaylistEdit::Import {
            name: "\n".into(),
            tracks: vec![],
        },
    );
    assert_eq!(
        playlist(&index, PlaylistId(unnamed.created.unwrap())).name,
        "Liste importée"
    );
    // A long name keeps room for its number.
    let long = "x".repeat(MAX_NAME_CHARS);
    create(&mut index, &long, &[]);
    let numbered = make(
        &mut index,
        PlaylistEdit::Import {
            name: long.clone(),
            tracks: vec![],
        },
    );
    let name = playlist(&index, PlaylistId(numbered.created.unwrap())).name;
    assert_eq!(name.chars().count(), MAX_NAME_CHARS);
    assert!(name.ends_with("x (2)"), "{name}");
}

#[test]
fn reorders_as_the_interface_drags() {
    let t: Vec<TrackId> = (1..=6).map(TrackId).collect();
    let moved = [t[3], t[1]];
    // In the list's order, before the one dropped on.
    assert_eq!(
        reordered(&t, &moved, Some(t[5])),
        [t[0], t[2], t[4], t[1], t[3], t[5]]
    );
    assert_eq!(
        reordered(&t, &moved, None),
        [t[0], t[2], t[4], t[5], t[1], t[3]]
    );
    assert_eq!(
        reordered(&t, &moved, Some(t[0])),
        [t[1], t[3], t[0], t[2], t[4], t[5]]
    );
    // Onto one of themselves, or of no use: nothing moves.
    assert_eq!(reordered(&t, &moved, Some(t[1])), t);
    assert_eq!(reordered(&t, &[TrackId(99)], Some(t[0])), t);

    let (mut index, ids) = index_of(4);
    let list = create(&mut index, "Ordre", &ids);
    make(
        &mut index,
        PlaylistEdit::Reorder {
            id: list,
            tracks: vec![ids[3]],
            before: Some(ids[0]),
        },
    );
    assert_eq!(
        playlist(&index, list).tracks,
        [ids[3], ids[0], ids[1], ids[2]]
    );
    // Added after a reordering: at the end still.
    make(
        &mut index,
        PlaylistEdit::Remove {
            id: list,
            tracks: vec![ids[1]],
        },
    );
    make(
        &mut index,
        PlaylistEdit::Add {
            id: list,
            tracks: vec![ids[1]],
        },
    );
    assert_eq!(
        playlist(&index, list).tracks,
        [ids[3], ids[0], ids[2], ids[1]]
    );
}

#[test]
fn folders_hold_playlists_until_they_go() {
    let (mut index, _) = index_of(0);
    let folder = FolderId(
        make(
            &mut index,
            PlaylistEdit::CreateFolder {
                name: "Voiture".into(),
            },
        )
        .created
        .unwrap(),
    );
    let list = create(&mut index, "Route", &[]);
    make(
        &mut index,
        PlaylistEdit::MoveTo {
            id: list,
            folder: Some(folder),
        },
    );
    assert_eq!(playlist(&index, list).folder, Some(folder));
    make(
        &mut index,
        PlaylistEdit::RenameFolder {
            id: folder,
            name: "Trajets".into(),
        },
    );
    assert_eq!(index.playlists().unwrap().folders[0].name, "Trajets");
    make(&mut index, PlaylistEdit::DeleteFolder { id: folder });
    let left = index.playlists().unwrap();
    assert!(left.folders.is_empty());
    assert_eq!(left.playlists[0].folder, None);
    for edit in [
        PlaylistEdit::MoveTo {
            id: list,
            folder: Some(folder),
        },
        PlaylistEdit::DeleteFolder { id: folder },
        PlaylistEdit::Create {
            name: "Ailleurs".into(),
            folder: Some(folder),
            tracks: vec![],
        },
    ] {
        assert_eq!(
            index.edit_playlists(edit, 1),
            Err(LibraryError::PlaylistNotFound)
        );
    }
}

#[test]
fn a_playlist_holds_a_hundred_thousand_tracks_at_most() {
    let (mut index, _) = index_of(0);
    // Inserted by SQL: a scan of so many would take long.
    index
        .conn
        .execute_batch(&format!(
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {})
             INSERT INTO tracks (path, size, modified_ms, format, has_cover)
             SELECT 'D:\\Musique\\' || i || '.flac', 1, 1, 'FLAC', 0 FROM n;",
            MAX_TRACKS + 1
        ))
        .unwrap();
    let ids: Vec<TrackId> = index
        .known_under(Path::new(r"D:\Musique"))
        .unwrap()
        .into_values()
        .map(|k| k.id)
        .collect();
    let all = PlaylistEdit::Create {
        name: "Tout".into(),
        folder: None,
        tracks: ids.clone(),
    };
    assert_eq!(
        index.edit_playlists(all, 1),
        Err(LibraryError::PlaylistFull { max: MAX_TRACKS })
    );
    // Refused whole: no playlist half made.
    assert!(index.playlists().unwrap().playlists.is_empty());
    let list = create(&mut index, "Presque tout", &ids[..MAX_TRACKS]);
    assert_eq!(playlist(&index, list).tracks.len(), MAX_TRACKS);
    assert_eq!(
        index.edit_playlists(
            PlaylistEdit::Add {
                id: list,
                tracks: vec![ids[MAX_TRACKS]],
            },
            1
        ),
        Err(LibraryError::PlaylistFull { max: MAX_TRACKS })
    );
}

#[test]
fn a_track_in_a_playlist_stays_however_long_its_file_is_gone() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Musique");
    fs::create_dir(&root).unwrap();
    for name in ["kept.mp3", "gone.mp3"] {
        tagged_copy("tone.mp3", &root.join(name), name);
    }
    let mut index = Index::open_in_memory().unwrap();
    let now = 1_800_000_000_000;
    scan_folder_at(&mut index, &root, now).unwrap();
    let root = crate::library::paths::normalize_root(&root).unwrap();
    let id = |index: &Index, name: &str| {
        index
            .track_by_path(root.join(name).to_str().unwrap())
            .unwrap()
            .map(|t| (t.id, t.status))
    };
    let (kept, _) = id(&index, "kept.mp3").unwrap();
    let list = create(&mut index, "Gardés", &[kept]);
    for name in ["kept.mp3", "gone.mp3"] {
        fs::remove_file(root.join(name)).unwrap();
    }
    scan_folder_at(&mut index, &root, now + 1).unwrap();
    scan_folder_at(&mut index, &root, now + 2 + KEEP_GONE_MS).unwrap();
    assert_eq!(
        id(&index, "gone.mp3"),
        None,
        "out of the index after 30 days"
    );
    assert_eq!(
        id(&index, "kept.mp3"),
        Some((kept, TrackStatus::Missing { since_ms: now + 1 })),
        "kept, missing, with its last tags"
    );
    assert_eq!(playlist(&index, list).tracks, [kept]);

    // The file back: the same track, present again.
    tagged_copy("tone.mp3", &root.join("kept.mp3"), "kept.mp3");
    scan_folder_at(&mut index, &root, now + 3 + KEEP_GONE_MS).unwrap();
    assert_eq!(id(&index, "kept.mp3"), Some((kept, TrackStatus::Present)));
}

#[test]
fn exports_the_tracks_with_the_names_the_list_shows() {
    let (mut index, ids) = index_of(2);
    index
        .conn
        .execute(
            "UPDATE tracks SET title = NULL, artist = NULL, album_artist = 'Album' WHERE id = ?1",
            [ids[1].0],
        )
        .unwrap();
    let list = create(&mut index, "Export", &[ids[1], ids[0]]);
    let tracks = index.playlist_export(list).unwrap();
    assert_eq!(
        tracks,
        [
            ExportTrack {
                path: r"D:\Musique\001.flac".into(),
                title: "001".into(),
                artist: Some("Album".into()),
                duration_ms: Some(61_400),
            },
            ExportTrack {
                path: r"D:\Musique\000.flac".into(),
                title: "Titre 0".into(),
                artist: Some("Artiste".into()),
                duration_ms: Some(61_400),
            },
        ]
    );
    assert_eq!(index.playlist_name(list).unwrap(), "Export");
    assert_eq!(
        index.playlist_export(PlaylistId(99)),
        Err(LibraryError::PlaylistNotFound)
    );
}

#[test]
fn a_file_name_is_one_windows_takes() {
    assert_eq!(file_name("AC/DC: « Live » ?"), "AC_DC_ « Live » _");
    assert_eq!(file_name("Fin. "), "Fin");
    assert_eq!(file_name("..."), "Liste");
}

#[test]
fn reads_a_file_to_import_m3u_or_ongaku() {
    let dir = tempfile::tempdir().unwrap();
    let m3u = dir.path().join("Voiture.m3u8");
    fs::write(
        &m3u,
        "#EXTM3U\r\n#EXTINF:61,Artiste - Titre\r\nMusique\\a.flac\r\n",
    )
    .unwrap();
    let Imported::M3u { name, read } = read_import(&m3u).unwrap() else {
        panic!("not read as M3U");
    };
    assert_eq!(name, "Voiture");
    assert_eq!(read.entries.len(), 1);
    let folder = crate::library::paths::normalize_root(dir.path()).unwrap();
    assert_eq!(
        read.entries[0].path,
        format!(r"{}\Musique\a.flac", folder.display())
    );

    let backup = dir.path().join("ongaku.json");
    fs::write(
        &backup,
        r#" {"format":"ongaku-backup","playlists":[{"name":"Voiture","tracks":[]}]}"#,
    )
    .unwrap();
    assert!(matches!(
        read_import(&backup).unwrap(),
        Imported::Ongaku { playlists } if playlists[0].name == "Voiture"
    ));

    let binary = dir.path().join("image.m3u");
    fs::write(&binary, [0xFF, 0xD8, 0, 1]).unwrap();
    assert_eq!(read_import(&binary), Err(LibraryError::NotPlaylistFile));
    let other_json = dir.path().join("autre.json");
    fs::write(&other_json, r#"{"format":"kanade-marks"}"#).unwrap();
    assert_eq!(read_import(&other_json), Err(LibraryError::NotPlaylistFile));
}
