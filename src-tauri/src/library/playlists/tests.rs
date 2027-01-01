use std::fs;
use std::path::Path;

use super::*;
use crate::library::index::{Changes, TrackStatus};
use crate::library::libraries::TooBroad;
use crate::library::rules::{AutoKind, Order, RuleFolder};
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

/// KAN-176: « Annuler » after a playlist deleted.
#[test]
fn a_playlist_deleted_comes_back_as_it_was() {
    let (mut index, ids) = index_of(4);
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
    let list = create(&mut index, "Route", &[ids[2], ids[0], ids[3]]);
    make(
        &mut index,
        PlaylistEdit::MoveTo {
            id: list,
            folder: Some(folder),
        },
    );
    let by_rule = create_rule(&mut index, "Jazz", jazz());
    let before = index.playlists().unwrap();

    let deleted = index
        .edit_playlists(PlaylistEdit::Delete { id: list }, 50)
        .unwrap();
    let ruled = index
        .edit_playlists(PlaylistEdit::Delete { id: by_rule }, 51)
        .unwrap();
    assert!(ruled.playlists.playlists.is_empty());
    for (done, id) in [(ruled, by_rule), (deleted, list)] {
        let undo = done.undo.unwrap();
        let back = index
            .edit_playlists(PlaylistEdit::Undo { undo }, 60)
            .unwrap();
        assert_eq!((back.created, back.undo), (Some(id.0), None));
        // Once only.
        assert_eq!(
            index.edit_playlists(PlaylistEdit::Undo { undo }, 61),
            Err(LibraryError::NothingToPutBack)
        );
    }
    assert_eq!(index.playlists().unwrap(), before);

    // Its name taken and its folder gone since, a track out of the index.
    let undo = make(&mut index, PlaylistEdit::Delete { id: list }).undo;
    create(&mut index, "ROUTE", &[]);
    make(&mut index, PlaylistEdit::DeleteFolder { id: folder });
    index
        .conn
        .execute("DELETE FROM tracks WHERE id = ?1", [ids[0].0])
        .unwrap();
    let undo = undo.unwrap();
    make(&mut index, PlaylistEdit::Undo { undo });
    let back = playlist(&index, list);
    assert_eq!((back.name.as_str(), back.folder), ("Route (2)", None));
    assert_eq!(back.tracks, [ids[2], ids[3]]);
}

/// KAN-176: « Annuler » after tracks taken out of a playlist.
#[test]
fn tracks_taken_out_come_back_to_their_place() {
    let (mut index, ids) = index_of(7);
    let list = create(&mut index, "Route", &ids[..6]);
    let take = |index: &mut Index, tracks: &[TrackId]| {
        make(
            index,
            PlaylistEdit::Remove {
                id: list,
                tracks: tracks.to_vec(),
            },
        )
        .undo
    };
    // Nothing of it taken: nothing to undo.
    assert_eq!(take(&mut index, &[ids[6]]), None);

    let undo = take(&mut index, &[ids[0], ids[3], ids[4]]).unwrap();
    let back = make(&mut index, PlaylistEdit::Undo { undo });
    assert_eq!(back.created, Some(list.0));
    assert_eq!(playlist(&index, list).tracks, ids[..6]);

    // Changed since: what was done to it stays.
    let undo = take(&mut index, &[ids[0], ids[3], ids[4]]).unwrap();
    make(
        &mut index,
        PlaylistEdit::Add {
            id: list,
            tracks: vec![ids[6], ids[4]],
        },
    );
    make(
        &mut index,
        PlaylistEdit::Reorder {
            id: list,
            tracks: vec![ids[2]],
            before: Some(ids[1]),
        },
    );
    make(&mut index, PlaylistEdit::Undo { undo });
    assert_eq!(
        playlist(&index, list).tracks,
        [ids[0], ids[2], ids[3], ids[1], ids[5], ids[6], ids[4]]
    );

    // The playlist deleted since: refused, and still to undo once it is back.
    let undo = take(&mut index, &[ids[0]]).unwrap();
    let deleted = make(&mut index, PlaylistEdit::Delete { id: list }).undo;
    assert_eq!(
        index.edit_playlists(PlaylistEdit::Undo { undo }, 9),
        Err(LibraryError::PlaylistNotFound)
    );
    for undo in [deleted.unwrap(), undo] {
        make(&mut index, PlaylistEdit::Undo { undo });
    }
    assert_eq!(playlist(&index, list).tracks[0], ids[0]);
}

/// KAN-215: Ctrl+Z after tracks moved in a playlist, and after a playlist
/// by rule frozen.
#[test]
fn an_order_and_a_rule_come_back() {
    let (mut index, ids) = index_of(6);
    let list = create(&mut index, "Route", &ids[..4]);
    let to_front = PlaylistEdit::Reorder {
        id: list,
        tracks: vec![ids[3]],
        before: Some(ids[0]),
    };
    let undo = make(&mut index, to_front.clone()).undo.unwrap();
    // Where it is already: nothing changes, nothing to undo.
    assert_eq!(make(&mut index, to_front).undo, None);
    make(&mut index, PlaylistEdit::Undo { undo });
    assert_eq!(playlist(&index, list).tracks, ids[..4]);

    // Changed since: what was taken out stays out, what was added stays by
    // the track it follows.
    let undo = make(
        &mut index,
        PlaylistEdit::Reorder {
            id: list,
            tracks: vec![ids[0]],
            before: None,
        },
    )
    .undo
    .unwrap();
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
            tracks: vec![ids[4]],
        },
    );
    assert_eq!(
        playlist(&index, list).tracks,
        [ids[2], ids[3], ids[0], ids[4]]
    );
    make(&mut index, PlaylistEdit::Undo { undo });
    assert_eq!(
        playlist(&index, list).tracks,
        [ids[0], ids[4], ids[2], ids[3]]
    );

    let ruled = create_rule(&mut index, "Jazz", jazz());
    let undo = make(&mut index, PlaylistEdit::Freeze { id: ruled })
        .undo
        .unwrap();
    assert_eq!(playlist(&index, ruled).rule, None);
    make(
        &mut index,
        PlaylistEdit::Add {
            id: ruled,
            tracks: vec![ids[5]],
        },
    );
    make(&mut index, PlaylistEdit::Undo { undo });
    assert_eq!(playlist(&index, ruled).rule, Some(jazz()));
    let by_hand: i64 = index
        .conn
        .query_row(
            "SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id = ?1",
            [ruled.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(by_hand, 0);
}

/// KAN-176: « Annuler » after a folder deleted.
#[test]
fn a_folder_deleted_comes_back_with_its_playlists() {
    let (mut index, _) = index_of(0);
    let folder = |index: &mut Index, name: &str| {
        let name = name.to_owned();
        FolderId(
            make(index, PlaylistEdit::CreateFolder { name })
                .created
                .unwrap(),
        )
    };
    let file = |index: &mut Index, id: PlaylistId, folder: FolderId| {
        make(
            index,
            PlaylistEdit::MoveTo {
                id,
                folder: Some(folder),
            },
        );
    };
    let voiture = folder(&mut index, "Voiture");
    let soirees = folder(&mut index, "Soirées");
    let lists = ["Route", "Ville"].map(|name| create(&mut index, name, &[]));
    for list in lists {
        file(&mut index, list, voiture);
    }
    let undo = make(&mut index, PlaylistEdit::DeleteFolder { id: voiture }).undo;
    // One filed elsewhere since, and the name taken.
    file(&mut index, lists[1], soirees);
    folder(&mut index, "voiture");
    let undo = undo.unwrap();
    let back = make(&mut index, PlaylistEdit::Undo { undo });
    assert_eq!(back.created, Some(voiture.0));
    let names: Vec<(FolderId, String)> = back
        .playlists
        .folders
        .into_iter()
        .map(|f| (f.id, f.name))
        .collect();
    assert!(names.contains(&(voiture, "Voiture (2)".into())));
    assert_eq!(playlist(&index, lists[0]).folder, Some(voiture));
    assert_eq!(playlist(&index, lists[1]).folder, Some(soirees));
}

/// Only the last edits can be undone.
#[test]
fn the_oldest_edits_are_forgotten() {
    let (mut index, _) = index_of(0);
    let undos: Vec<u64> = (0..=undo::KEPT)
        .map(|n| {
            let id = create(&mut index, &format!("Liste {n}"), &[]);
            make(&mut index, PlaylistEdit::Delete { id }).undo.unwrap()
        })
        .collect();
    assert_eq!(
        index.edit_playlists(PlaylistEdit::Undo { undo: undos[0] }, 9),
        Err(LibraryError::NothingToPutBack)
    );
    make(&mut index, PlaylistEdit::Undo { undo: undos[1] });
    assert_eq!(index.playlists().unwrap().playlists[0].name, "Liste 1");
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
    let tracks = index.playlist_export(list, 7).unwrap();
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
        index.playlist_export(PlaylistId(99), 7),
        Err(LibraryError::PlaylistNotFound)
    );
}

#[test]
fn a_file_name_is_one_windows_takes() {
    assert_eq!(file_name("AC/DC: « Live » ?"), "AC_DC_ « Live » _");
    assert_eq!(file_name("Fin. "), "Fin");
    assert_eq!(file_name("..."), "Liste");
    // KAN-109: as the tidying cleans a name.
    assert_eq!(file_name("Aux"), "_Aux");
    assert_eq!(file_name("com¹ "), "_com¹");
    assert_eq!(file_name("  Matin"), "Matin");
    let long = file_name(&"🎷".repeat(200));
    assert!(long.encode_utf16().count() + ".m3u8".len() <= naming::MAX_NAME_UNITS);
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
        Imported::Ongaku { lists } if lists.playlists[0].name == "Voiture"
    ));
    // The interface reads Ongaku's playlists and rules side by side.
    let json = serde_json::to_value(read_import(&backup).unwrap()).unwrap();
    assert_eq!(json["kind"], "ongaku");
    assert_eq!(json["playlists"][0]["name"], "Voiture");
    assert_eq!(json["ruleLists"], serde_json::json!([]));

    let binary = dir.path().join("image.m3u");
    fs::write(&binary, [0xFF, 0xD8, 0, 1]).unwrap();
    assert_eq!(read_import(&binary), Err(LibraryError::NotPlaylistFile));
    let other_json = dir.path().join("autre.json");
    fs::write(&other_json, r#"{"format":"kanade-marks"}"#).unwrap();
    assert_eq!(read_import(&other_json), Err(LibraryError::NotPlaylistFile));
}

/// `index_of(n)`, its tracks under the library `D:\Musique`.
fn library_of(n: usize) -> (Index, Vec<TrackId>) {
    let (index, ids) = index_of(n);
    index
        .conn
        .execute(
            r"INSERT INTO libraries (name, root, root_key, added_ms)
              VALUES ('Musique', 'D:\Musique', 'd:\musique', 1)",
            [],
        )
        .unwrap();
    (index, ids)
}

fn jazz() -> Rule {
    Rule {
        genre: "Jazz".into(),
        ..Rule::default()
    }
}

fn create_rule(index: &mut Index, name: &str, rule: Rule) -> PlaylistId {
    let done = make(
        index,
        PlaylistEdit::CreateRule {
            name: name.to_owned(),
            folder: None,
            rule,
        },
    );
    PlaylistId(done.created.unwrap())
}

fn resolved(index: &Index, id: PlaylistId) -> Playlist {
    index
        .playlists_at(7)
        .unwrap()
        .playlists
        .into_iter()
        .find(|p| p.id == id)
        .unwrap()
}

fn set_genre(index: &Index, id: TrackId, genre: &str) {
    index
        .conn
        .execute(
            "UPDATE tracks SET genre = ?2 WHERE id = ?1",
            params![id.0, genre],
        )
        .unwrap();
}

#[test]
fn a_playlist_by_rule_follows_the_tracks_tagged_added_and_gone() {
    let (mut index, ids) = library_of(4);
    set_genre(&index, ids[1], "Jazz");
    set_genre(&index, ids[3], "jazz; Blues");
    let list = create_rule(&mut index, "Jazz", jazz());
    // Kept as its rule, never its tracks.
    let kept = playlist(&index, list);
    assert_eq!(kept.rule, Some(jazz()));
    assert!(kept.tracks.is_empty());
    assert_eq!(resolved(&index, list).tracks, [ids[1], ids[3]]);
    // Tagged anew, gone, excluded: the playlist follows.
    set_genre(&index, ids[0], "Jazz");
    index
        .conn
        .execute_batch(&format!(
            "UPDATE tracks SET status = 'missing' WHERE id = {};
             UPDATE tracks SET excluded_ms = 1 WHERE id = {};",
            ids[1].0, ids[3].0
        ))
        .unwrap();
    assert_eq!(resolved(&index, list).tracks, [ids[0]]);
    // Its export writes what it holds now.
    let written = index.playlist_export(list, 7).unwrap();
    assert_eq!(written.len(), 1);
    assert_eq!(written[0].title, "Titre 0");
    assert_eq!(index.playlist_tracks(list, 7).unwrap(), [ids[0]]);
}

#[test]
fn a_playlist_by_rule_changes_its_rule_and_freezes() {
    let (mut index, ids) = library_of(3);
    set_genre(&index, ids[0], "Jazz");
    set_genre(&index, ids[2], "Rock");
    let list = create_rule(&mut index, "Choix", jazz());
    let rock = Rule {
        genre: "rock".into(),
        ..Rule::default()
    };
    let done = make(
        &mut index,
        PlaylistEdit::SetRule {
            id: list,
            rule: rock.clone(),
        },
    );
    let shown = done
        .playlists
        .playlists
        .iter()
        .find(|p| p.id == list)
        .unwrap();
    assert_eq!(shown.tracks, [ids[2]]);
    assert_eq!(shown.rule, Some(rock));
    // Frozen: a playlist by hand, with what its rule held.
    let done = make(&mut index, PlaylistEdit::Freeze { id: list });
    assert_eq!(done.added, 1);
    set_genre(&index, ids[0], "Rock");
    let frozen = resolved(&index, list);
    assert_eq!(frozen.rule, None);
    assert_eq!(frozen.tracks, [ids[2]]);
    // Now by hand: tracks go in and out, and it has no rule to change.
    make(
        &mut index,
        PlaylistEdit::Add {
            id: list,
            tracks: vec![ids[1]],
        },
    );
    assert_eq!(resolved(&index, list).tracks, [ids[2], ids[1]]);
    for edit in [
        PlaylistEdit::Freeze { id: list },
        PlaylistEdit::SetRule {
            id: list,
            rule: jazz(),
        },
    ] {
        assert_eq!(
            index.edit_playlists(edit, 8),
            Err(LibraryError::PlaylistByHand)
        );
    }
    assert_eq!(
        index.edit_playlists(PlaylistEdit::Freeze { id: PlaylistId(99) }, 8),
        Err(LibraryError::PlaylistNotFound)
    );
}

#[test]
fn a_playlist_by_rule_takes_no_track_by_hand() {
    let (mut index, ids) = library_of(2);
    let list = create_rule(&mut index, "Jazz", jazz());
    for edit in [
        PlaylistEdit::Add {
            id: list,
            tracks: vec![ids[0]],
        },
        PlaylistEdit::Remove {
            id: list,
            tracks: vec![ids[0]],
        },
        PlaylistEdit::Reorder {
            id: list,
            tracks: vec![ids[0]],
            before: None,
        },
    ] {
        assert_eq!(
            index.edit_playlists(edit, 8),
            Err(LibraryError::PlaylistByRule)
        );
    }
    // Renamed, moved, copied (with its rule) and deleted as any other.
    make(
        &mut index,
        PlaylistEdit::Rename {
            id: list,
            name: "Jazz !".into(),
        },
    );
    let copy = make(&mut index, PlaylistEdit::Duplicate { id: list }).created;
    let copy = playlist(&index, PlaylistId(copy.unwrap()));
    assert_eq!(copy.name, "Jazz ! (copie)");
    assert_eq!(copy.rule, Some(jazz()));
    make(&mut index, PlaylistEdit::Delete { id: list });
    assert_eq!(index.playlists().unwrap().playlists.len(), 1);
}

/// KAN-129: the folder of one library only, on real files.
#[test]
fn a_playlist_that_follows_a_folder_takes_its_files_as_they_come_and_go() {
    let dir = tempfile::tempdir().unwrap();
    let mut index = Index::open_in_memory().unwrap();
    let roots = ["Musique", "Autre"].map(|name| {
        let root = dir.path().join(name);
        fs::create_dir_all(root.join(r"Rock\Live")).unwrap();
        tagged_copy("tone.mp3", &root.join(r"Rock\02.mp3"), name);
        tagged_copy("tone.mp3", &root.join("Ailleurs.mp3"), name);
        let library = index.add_library(&root, &TooBroad::default(), 1).unwrap();
        scan_folder_at(&mut index, &root, 1).unwrap();
        (root, library.id.0)
    });
    let (root, library) = &roots[0];
    let rule = Rule {
        folders: vec![RuleFolder {
            library: Some(*library),
            folder: "rock".into(),
        }],
        order: Order::Folder,
        ..Rule::default()
    };
    let list = create_rule(&mut index, "Rock", rule);
    let held = |index: &Index| -> Vec<String> {
        resolved(index, list)
            .tracks
            .iter()
            .map(|id| {
                let path: String = index
                    .conn
                    .query_row("SELECT path FROM tracks WHERE id = ?1", [id.0], |r| {
                        r.get(0)
                    })
                    .unwrap();
                let (_, inside) = path.split_once(r"\Musique\").expect("in this library");
                inside.to_owned()
            })
            .collect()
    };
    assert_eq!(held(&index), [r"Rock\02.mp3"]);
    // Added, at any depth: in the list, where the folder has them.
    tagged_copy("tone.mp3", &root.join(r"Rock\Live\01.mp3"), "Live");
    tagged_copy("tone.mp3", &root.join(r"Rock\10.mp3"), "Dix");
    tagged_copy("tone.mp3", &root.join(r"Rock\1.mp3"), "Un");
    scan_folder_at(&mut index, root, 2).unwrap();
    let all = [
        r"Rock\1.mp3",
        r"Rock\02.mp3",
        r"Rock\10.mp3",
        r"Rock\Live\01.mp3",
    ];
    assert_eq!(held(&index), all);
    // Taken away: out of it.
    fs::remove_file(root.join(r"Rock\02.mp3")).unwrap();
    scan_folder_at(&mut index, root, 3).unwrap();
    assert_eq!(held(&index), [all[0], all[2], all[3]]);
}

#[test]
fn a_rule_is_checked_before_it_is_kept() {
    let (mut index, _) = library_of(1);
    let refused = |index: &mut Index, rule: Rule| {
        index.edit_playlists(
            PlaylistEdit::CreateRule {
                name: "Liste".into(),
                folder: None,
                rule,
            },
            8,
        )
    };
    assert_eq!(
        refused(&mut index, Rule::default()),
        Err(LibraryError::InvalidRule {
            problem: RuleProblem::Empty
        })
    );
    let elsewhere = Rule {
        library: Some(42),
        ..Rule::default()
    };
    assert_eq!(
        refused(&mut index, elsewhere),
        Err(LibraryError::InvalidRule {
            problem: RuleProblem::Library
        })
    );
    let followed = |library: i64| Rule {
        folders: vec![RuleFolder {
            library: Some(library),
            folder: "Rock".into(),
        }],
        ..Rule::default()
    };
    assert_eq!(
        refused(&mut index, followed(42)),
        Err(LibraryError::InvalidRule {
            problem: RuleProblem::Library
        })
    );
    create_rule(&mut index, "Rock", followed(1));
    let here = Rule {
        library: Some(1),
        ..Rule::default()
    };
    assert!(refused(&mut index, here).is_ok());
    assert_eq!(
        refused(&mut index, jazz()),
        Err(LibraryError::PlaylistNameTaken {
            name: "Liste".into()
        })
    );
    let missing_folder = index.edit_playlists(
        PlaylistEdit::CreateRule {
            name: "Autre".into(),
            folder: Some(FolderId(9)),
            rule: jazz(),
        },
        8,
    );
    assert_eq!(missing_folder, Err(LibraryError::PlaylistNotFound));
    assert_eq!(
        index.edit_playlists(
            PlaylistEdit::SetRule {
                id: PlaylistId(99),
                rule: jazz()
            },
            8
        ),
        Err(LibraryError::PlaylistNotFound)
    );
}

#[test]
fn a_playlist_by_rule_of_ongaku_takes_a_free_name() {
    let (mut index, _) = library_of(1);
    create(&mut index, "Rock 90", &[]);
    let done = make(
        &mut index,
        PlaylistEdit::ImportRule {
            name: "rock 90".into(),
            rule: jazz(),
        },
    );
    let imported = playlist(&index, PlaylistId(done.created.unwrap()));
    assert_eq!(imported.name, "rock 90 (2)");
    assert_eq!(imported.rule, Some(jazz()));
    let unnamed = make(
        &mut index,
        PlaylistEdit::ImportRule {
            name: " ".into(),
            rule: jazz(),
        },
    );
    assert_eq!(
        playlist(&index, PlaylistId(unnamed.created.unwrap())).name,
        "Liste importée"
    );
}

#[test]
fn a_rule_kanade_cannot_read_holds_nothing() {
    let (mut index, ids) = library_of(2);
    set_genre(&index, ids[0], "Jazz");
    let list = create_rule(&mut index, "Jazz", jazz());
    index
        .conn
        .execute("UPDATE playlists SET rule = '{\"genre\": 3}'", [])
        .unwrap();
    assert!(resolved(&index, list).tracks.is_empty());
}

#[test]
fn the_automatic_playlists_come_with_the_playlists() {
    let (mut index, ids) = library_of(3);
    index
        .conn
        .execute_batch(&format!(
            "UPDATE tracks SET plays = 4, played_ms = 5 WHERE id = {};
             UPDATE tracks SET rating = 5 WHERE id = {};",
            ids[2].0, ids[1].0
        ))
        .unwrap();
    // None when the playlists are read as they are kept.
    assert!(index.playlists().unwrap().auto.is_empty());
    let auto = index.playlists_at(7).unwrap().auto;
    let names: Vec<&str> = auto.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(names[..2], ["Ajouts récents", "Top 50"]);
    let of = |kind| &auto.iter().find(|a| a.kind == kind).unwrap().tracks;
    assert_eq!(*of(AutoKind::Top), [ids[2]]);
    assert_eq!(*of(AutoKind::BestRated), [ids[1]]);
    assert_eq!(*of(AutoKind::NeverPlayed), [ids[0], ids[1]]);
    // Their size is the user's.
    let mut settings = index.settings().unwrap();
    settings.auto_list_size = 25;
    index.save_settings(&settings).unwrap();
    assert_eq!(index.playlists_at(7).unwrap().auto[1].name, "Top 25");
    // Each edit answers with them too.
    let done = make(
        &mut index,
        PlaylistEdit::CreateFolder {
            name: "Dossier".into(),
        },
    );
    assert_eq!(done.playlists.auto.len(), AUTO_KINDS.len());
}

/// The cost of reading the playlists with five by rule and the automatic
/// ones: 1,000 tracks in the tests, 50,000 to measure, in release:
/// `$env:KANADE_PLAYLIST_ROWS=50000; cargo test --release --lib playlists_cost -- --nocapture`.
#[test]
fn playlists_cost() {
    let count: usize = std::env::var("KANADE_PLAYLIST_ROWS").map_or(1_000, |n| n.parse().unwrap());
    let (mut index, _) = library_of(count);
    index
        .conn
        .execute_batch(
            r"UPDATE tracks SET
               path = 'D:\Musique\Artiste ' || (id / 60) || '\Album ' || (id / 12)
                 || '\' || (id % 12 + 1) || ' - Titre ' || id || '.flac',
               genre = CASE id % 4 WHEN 0 THEN 'Jazz' WHEN 1 THEN 'Rock; Pop' ELSE 'Électro' END,
               year = 1960 + id % 60,
               album = 'Album ' || (id / 12),
               track_number = id % 12 + 1,
               format = 'FLAC',
               size = 30000000,
               added_ms = id * 1000,
               plays = id % 7,
               played_ms = CASE WHEN id % 7 = 0 THEN NULL ELSE id * 500 END,
               rating = id % 6,
               favorite = id % 9 = 0;",
        )
        .unwrap();
    let rules = [
        Rule {
            genre: "Jazz".into(),
            order: rules::Order::Random,
            seed: 3,
            limit: Some(rules::Limit {
                unit: rules::LimitUnit::Tracks,
                value: 50,
            }),
            ..Rule::default()
        },
        Rule {
            year_from: 1990,
            year_to: 1999,
            ..Rule::default()
        },
        Rule {
            artist: "artiste".into(),
            min_rating: 4,
            order: rules::Order::Rating,
            ..Rule::default()
        },
        Rule {
            min_seconds: 60,
            lossless: Some(true),
            order: rules::Order::Added,
            limit: Some(rules::Limit {
                unit: rules::LimitUnit::Minutes,
                value: 120,
            }),
            ..Rule::default()
        },
        Rule {
            max_plays: Some(0),
            limit: Some(rules::Limit {
                unit: rules::LimitUnit::Megabytes,
                value: 1024,
            }),
            ..Rule::default()
        },
        // Every track, as the folders' view plays them (KAN-129).
        Rule {
            library: Some(1),
            order: Order::Folder,
            ..Rule::default()
        },
    ];
    for (i, rule) in rules.into_iter().enumerate() {
        create_rule(&mut index, &format!("Règle {i}"), rule);
    }
    let started = std::time::Instant::now();
    let lists = index.playlists_at(7).unwrap();
    let elapsed = started.elapsed();
    let json = serde_json::to_vec(&lists).unwrap();
    println!(
        "{count} tracks: playlists read in {elapsed:?}, {} bytes; rules hold {:?}",
        json.len(),
        lists
            .playlists
            .iter()
            .map(|p| p.tracks.len())
            .collect::<Vec<_>>()
    );
    assert_eq!(lists.playlists.len(), 6);
    assert_eq!(lists.auto.len(), AUTO_KINDS.len());
    assert_eq!(lists.playlists[0].tracks.len(), 50.min(count.div_ceil(4)));
}
