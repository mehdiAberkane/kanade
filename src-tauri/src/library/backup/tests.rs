use std::fs::{self, File};
use std::path::Path;

use super::*;
use crate::audio::Moment;
use crate::audio::equalizer::Preset;
use crate::audio::gain::Mode;
use crate::library::index::{Changes, TrackStatus};
use crate::library::naming;
use crate::library::playlists::{FolderId, PlaylistEdit};
use crate::library::rules::{Rule, RuleFolder};

const NOW: i64 = 1_800_000_000_000;

fn track(path: &str, title: &str, artist: &str, album: &str, duration_ms: u64) -> Track {
    let mut track = Track::bare(
        path.to_owned(),
        FileStamp {
            size: 1000,
            modified_ms: 1,
        },
    );
    track.title = Some(title.to_owned());
    track.artist = Some(artist.to_owned());
    track.album = Some(album.to_owned());
    track.duration_ms = Some(duration_ms);
    track
}

/// Adds the tracks to the index; their ids in order.
fn insert(index: &mut Index, tracks: &[Track]) -> Vec<TrackId> {
    index
        .apply(&Changes {
            insert: tracks.to_vec(),
            ..Changes::default()
        })
        .unwrap();
    tracks
        .iter()
        .map(|t| index.track_by_path(&t.path).unwrap().unwrap().id)
        .collect()
}

fn set_missing(index: &Index, id: TrackId) {
    index
        .conn
        .execute(
            "UPDATE tracks SET status = 'missing', status_since_ms = 1 WHERE id = ?1",
            [id.0],
        )
        .unwrap();
}

fn anywhere(_: &str) -> bool {
    true
}

fn cx(too_broad: &TooBroad) -> Context<'_> {
    Context {
        too_broad,
        player_found: &anywhere,
        roots: Roots::Written,
    }
}

/// The context of the import, its libraries' folders `found`.
fn found_cx<'a>(too_broad: &'a TooBroad, found: &'a [Result<String, LibraryError>]) -> Context<'a> {
    Context {
        roots: Roots::Found(found),
        ..cx(too_broad)
    }
}

/// A PC where the user made something of everything: the library
/// « Musique » of `dir`, five tracks (the fifth neither marked nor in a
/// playlist, nor ignored, nor played), favourites and ratings, listens, a
/// playlist in a folder, settings, reports ignored, a change of tags and a
/// tidying.
fn source(dir: &Path) -> (Index, String, Vec<TrackId>) {
    let music = dir.join("Musique");
    fs::create_dir(&music).unwrap();
    let mut index = Index::open_in_memory().unwrap();
    let root = index
        .add_library(&music, &TooBroad::default(), NOW)
        .unwrap()
        .root;
    let ids = insert(
        &mut index,
        &[
            track(
                &format!(r"{root}\A\01.mp3"),
                "Un",
                "Alpha",
                "Premier",
                200_000,
            ),
            track(
                &format!(r"{root}\A\02.mp3"),
                "Deux",
                "Alpha",
                "Premier",
                180_000,
            ),
            track(
                &format!(r"{root}\B\01.flac"),
                "Trois",
                "Beta",
                "Second",
                240_000,
            ),
            track(
                &format!(r"{root}\B\02.flac"),
                "Quatre",
                "Beta",
                "Second",
                300_000,
            ),
            track(
                &format!(r"{root}\B\03.flac"),
                "Cinq",
                "Beta",
                "Second",
                310_000,
            ),
        ],
    );
    index.mark_tracks(&[ids[0]], Some(true), Some(5)).unwrap();
    index.mark_tracks(&[ids[1]], None, Some(3)).unwrap();
    // Played twice and once skipped, an hour of listening (KAN-48).
    index.record_play(ids[0], NOW - 7_200_000).unwrap();
    index.record_play(ids[0], NOW - 3_600_000).unwrap();
    index.record_skip(ids[1]).unwrap();
    index
        .add_listened(NOW - 3_600_000, std::time::Duration::from_secs(60))
        .unwrap();
    let folder = index
        .edit_playlists(
            PlaylistEdit::CreateFolder {
                name: "Soirées".into(),
            },
            NOW,
        )
        .unwrap()
        .created
        .unwrap();
    index
        .edit_playlists(
            PlaylistEdit::Create {
                name: "Jazz".into(),
                folder: Some(FolderId(folder)),
                tracks: vec![ids[2], ids[0]],
            },
            NOW,
        )
        .unwrap();
    index
        .save_health_ignored(vec![
            format!("tags|track:{}", ids[3].0),
            format!("doublons|{},{}", ids[0].0, ids[1].0),
            "sans-pochette|album:premier".into(),
        ])
        .unwrap();
    index
        .save_settings(&Settings {
            scan_on_startup: false,
            ..Settings::default()
        })
        .unwrap();
    index
        .save_appearance(Appearance {
            theme: "light".into(),
            ..Appearance::default()
        })
        .unwrap();
    index.save_player_choice(&PlayerChoice::Default).unwrap();
    index
        .save_player(
            &Moment {
                leveling: Leveling {
                    mode: Mode::Album,
                    ..Leveling::default()
                },
                crossfade: Crossfade {
                    seconds: 6.0,
                    albums_gapless: false,
                },
                equalizer: Equalizer {
                    on: true,
                    preset: Preset::Bass,
                    ..Equalizer::default()
                },
                endless: true,
                always_previous: true,
                ..Moment::default()
            },
            None,
        )
        .unwrap();
    index.save_tidy_template(naming::TEMPLATES[1]).unwrap();
    index
        .save_json(send::TEMPLATE, &naming::TEMPLATES[2])
        .unwrap();

    index
        .conn
        .execute("INSERT INTO tag_changes (done_ms) VALUES (?1)", [NOW])
        .unwrap();
    index
        .conn
        .execute(
            "INSERT INTO tag_edits (change_id, track_id, before, after) \
             VALUES (1, ?1, '{\"title\":\"1\"}', '{\"title\":\"Un\"}')",
            [ids[0].0],
        )
        .unwrap();
    let change = index.start_tidy_change(NOW).unwrap();
    index
        .conn
        .execute(
            "INSERT INTO tidy_moves (change_id, seq, track_id, from_path, to_path) \
             VALUES (?1, 0, ?2, 'D:\\avant.mp3', 'D:\\après.mp3')",
            params![change, ids[1].0],
        )
        .unwrap();
    (index, root, ids)
}

/// What a backup says, each track's id replaced by its rank among their
/// paths: the same data reads the same on any PC. The history and the
/// leveling, which the index does not take back, are left out.
fn by_path(mut backup: Backup) -> Backup {
    let mut paths: Vec<String> = backup.tracks.iter().map(|t| t.path.clone()).collect();
    paths.sort();
    let rank: HashMap<i64, i64> = backup
        .tracks
        .iter()
        .map(|t| {
            let at = paths.iter().position(|p| *p == t.path).unwrap();
            (t.id, i64::try_from(at).unwrap())
        })
        .collect();
    for track in &mut backup.tracks {
        track.id = rank[&track.id];
    }
    backup.tracks.sort_by_key(|t| t.id);
    for list in &mut backup.playlists {
        list.tracks = list.tracks.iter().map(|id| rank[id]).collect();
    }
    for played in &mut backup.listens.tracks {
        played.id = played.id.map(|id| rank[&id]);
    }
    if let Some(ignored) = &mut backup.settings.health_ignored {
        for key in ignored {
            *key = match id_key(key) {
                Some(IdKey::Track { check, id }) => format!("{check}|track:{}", rank[&id]),
                Some(IdKey::Duplicates(ids)) => {
                    let mut ids: Vec<i64> = ids.iter().map(|id| rank[id]).collect();
                    ids.sort_unstable();
                    format!("{DUPLICATES}|{ids:?}")
                }
                None => key.clone(),
            };
        }
    }
    backup.history = History::default();
    backup.settings.leveling = None;
    backup.settings.crossfade = None;
    backup.settings.equalizer = None;
    backup.settings.endless = None;
    backup.settings.always_previous = None;
    backup
}

#[test]
fn a_backup_holds_what_the_user_made_and_reads_back_as_written() {
    let dir = tempfile::tempdir().unwrap();
    let (index, root, ids) = source(dir.path());
    let backup = index.backup("1.2.3", NOW).unwrap();

    assert_eq!(
        (backup.format.as_str(), backup.version, backup.app.as_str()),
        (FORMAT, VERSION, "1.2.3")
    );
    assert_eq!(backup.exported_ms, NOW);
    assert_eq!(
        backup.libraries,
        vec![LibraryEntry {
            id: index.libraries().unwrap()[0].id.0,
            name: "Musique".into(),
            root: root.clone(),
            watch: true,
            exclusions: Exclusions::default(),
        }]
    );
    // Marked, in a playlist, or named by a report ignored: not the fifth.
    let exported: Vec<i64> = backup.tracks.iter().map(|t| t.id).collect();
    assert_eq!(exported, ids[..4].iter().map(|id| id.0).collect::<Vec<_>>());
    let first = &backup.tracks[0];
    assert_eq!(
        (
            first.path.as_str(),
            first.title.as_deref(),
            first.duration_ms,
            first.size,
            first.favorite,
            first.rating
        ),
        (
            format!(r"{root}\A\01.mp3").as_str(),
            Some("Un"),
            Some(200_000),
            1000,
            true,
            5
        )
    );
    assert_eq!(backup.playlist_folders, vec!["Soirées".to_owned()]);
    assert_eq!(
        backup.playlists,
        vec![PlaylistEntry {
            name: "Jazz".into(),
            folder: Some("Soirées".into()),
            changed_ms: NOW,
            tracks: vec![ids[2].0, ids[0].0],
            rule: None,
            rule_library: None,
        }]
    );
    let settings = &backup.settings;
    assert!(!settings.general.as_ref().unwrap().scan_on_startup);
    assert_eq!(settings.appearance.as_ref().unwrap().theme, "light");
    assert_eq!(settings.player, Some(PlayerChoice::Default));
    assert_eq!(settings.leveling.unwrap().mode, Mode::Album);
    assert_eq!(
        settings.tidy_template.as_deref(),
        Some(naming::TEMPLATES[1])
    );
    assert_eq!(
        settings.send_template.as_deref(),
        Some(naming::TEMPLATES[2])
    );
    assert_eq!(settings.health_ignored.as_ref().unwrap().len(), 3);
    assert_eq!(
        (settings.track_view.as_ref(), settings.album_view.as_ref()),
        (None, None)
    );
    assert_eq!(backup.history.tags.len(), 1);
    assert_eq!(backup.history.tags[0].files[0].path, first.path);
    assert_eq!(
        backup.history.tags[0].files[0].after,
        serde_json::json!({ "title": "Un" })
    );
    assert_eq!(
        backup.history.tidyings[0].moves,
        vec![MoveEntry {
            from: r"D:\avant.mp3".into(),
            to: r"D:\après.mp3".into(),
        }]
    );
    assert_eq!(
        backup.saved(),
        Saved {
            libraries: 1,
            playlists: 1,
            favorites: 1,
            ratings: 2,
            listens: 2
        }
    );
    // The listens: the counts on the tracks, the history compact.
    let second = &backup.tracks[1];
    assert_eq!(
        (first.plays, first.played_ms, first.skips),
        (2, Some(NOW - 3_600_000), 0)
    );
    assert_eq!((second.plays, second.played_ms, second.skips), (0, None, 1));
    assert_eq!(
        backup.listens,
        Listens {
            tracks: vec![PlayedTrack {
                id: Some(ids[0].0),
                title: "Un".into(),
                artist: Some("Alpha".into()),
                album_artist: None,
                album: Some("Premier".into()),
            }],
            plays: vec![(NOW - 7_200_000, 0), (NOW - 3_600_000, 0)],
            hours: vec![(NOW / HOUR_MS - 1, 60_000)],
        }
    );

    let json = to_json(&backup);
    assert!(json.contains("\"format\": \"kanade-data\""), "{json}");
    assert_eq!(from_bytes(json.as_bytes()).unwrap(), backup);
}

#[test]
fn a_file_that_is_no_backup_or_of_a_newer_kanade_is_refused() {
    let refused = |text: &str| from_bytes(text.as_bytes());
    assert_eq!(refused("pas du JSON"), Err(LibraryError::NotBackupFile));
    assert_eq!(refused("[1, 2]"), Err(LibraryError::NotBackupFile));
    assert_eq!(
        refused(r#"{"format": "kanade-marks", "version": 1}"#),
        Err(LibraryError::NotBackupFile)
    );
    assert_eq!(
        refused(r#"{"format": "kanade-data", "version": 3, "libraries": "?"}"#),
        Err(LibraryError::BackupTooNew { version: 3 })
    );
    assert_eq!(
        refused(r#"{"format": "kanade-data", "version": 1, "libraries": "?"}"#),
        Err(LibraryError::NotBackupFile)
    );
    let empty = refused(r#"{"format": "kanade-data", "version": 1}"#).unwrap();
    assert_eq!(empty.holds(), Sections::default());

    let dir = tempfile::tempdir().unwrap();
    let big = dir.path().join("grosse.json");
    File::create(&big)
        .unwrap()
        .set_len(MAX_FILE_BYTES + 1)
        .unwrap();
    assert_eq!(read_file(&big), Err(LibraryError::NotBackupFile));
    assert!(matches!(
        read_file(&dir.path().join("absente.json")),
        Err(LibraryError::Io { .. })
    ));
    let good = dir.path().join("sauvegarde.json");
    fs::write(&good, to_json(&empty)).unwrap();
    assert_eq!(read_file(&good).unwrap().format, FORMAT);
}

#[test]
fn a_part_this_kanade_does_not_read_is_left_out_and_the_rest_made_safe() {
    let json = serde_json::json!({
        "format": "kanade-data",
        "version": 1,
        "app": "9".repeat(100),
        "libraries": [{ "name": "n".repeat(500), "root": r"D:\Musique" }],
        "settings": {
            "general": { "scanOnStartup": false },
            "appearance": 12,
            "trackView": "large",
            "player": { "kind": "ailleurs" },
            "leveling": { "mode": "album", "preampDb": 40.0 },
            "tidyTemplate": "{inconnu}",
            "sendTemplate": naming::TEMPLATES[1],
            "healthIgnored": ["", "a|b", "a|b"],
        },
        "tracks": [{
            "id": 1, "path": r"D:\Musique\a.mp3", "title": "t".repeat(2000), "rating": 9,
            "plays": 3, "playedMs": -5
        }],
        "playlists": [{ "name": "Liste", "tracks": [1, 1] }],
        "listens": {
            "tracks": [{ "id": 1, "title": "t".repeat(2000), "artist": "a".repeat(2000) }],
            "plays": [[1000, 0], [2000, 7], [-1, 0]],
            "hours": [[500_000, 90_000_000], [500_001, 1_000], [0, 5]]
        },
        "history": "perdue",
    });
    let read = from_bytes(json.to_string().as_bytes()).unwrap();

    assert_eq!(read.app.chars().count(), MAX_FORMAT_CHARS);
    assert!(read.libraries[0].watch);
    assert_eq!(
        read.libraries[0].name.chars().count(),
        libraries::MAX_NAME_CHARS
    );
    let settings = &read.settings;
    assert!(!settings.general.as_ref().unwrap().scan_on_startup);
    assert!(settings.general.as_ref().unwrap().ignore_articles);
    assert_eq!(
        (&settings.appearance, &settings.track_view, &settings.player),
        (&None, &None, &None)
    );
    assert_eq!(settings.leveling.unwrap().mode, Mode::Album);
    assert!(settings.leveling.unwrap().preamp_db <= 12.0);
    assert_eq!(settings.tidy_template, None);
    assert_eq!(
        settings.send_template.as_deref(),
        Some(naming::TEMPLATES[1])
    );
    assert_eq!(settings.health_ignored, Some(vec!["a|b".to_owned()]));
    let track = &read.tracks[0];
    assert_eq!(
        track.title.as_ref().map(|t| t.chars().count()),
        Some(MAX_TEXT_CHARS)
    );
    assert_eq!(track.rating, 5);
    assert_eq!((track.plays, track.played_ms), (3, None));
    // A playback of no track described, an hour longer than an hour: out.
    let played = &read.listens.tracks[0];
    assert_eq!(
        (
            played.title.chars().count(),
            played.artist.as_ref().map(|a| a.chars().count())
        ),
        (MAX_TEXT_CHARS, Some(MAX_TEXT_CHARS))
    );
    assert_eq!(read.listens.plays, [(1000, 0)]);
    assert_eq!(read.listens.hours, [(500_001, 1_000)]);
    assert_eq!(read.history, History::default());
    assert_eq!(read.holds(), Sections::ALL);

    // Listens this Kanade does not read: left out, the rest read.
    let json = serde_json::json!({
        "format": "kanade-data",
        "version": 1,
        "tracks": [{ "id": 1, "path": r"D:\Musique\a.mp3", "favorite": true }],
        "listens": { "plays": "souvent" },
    });
    let read = from_bytes(json.to_string().as_bytes()).unwrap();
    assert_eq!(read.listens, Listens::default());
    assert!(read.tracks[0].favorite);
    assert!(!read.holds().listens);
}

#[test]
fn everything_comes_back_in_an_empty_index_its_tracks_missing_until_scanned() {
    let dir = tempfile::tempdir().unwrap();
    let (source, root, _) = source(dir.path());
    let backup = from_bytes(to_json(&source.backup("1", NOW).unwrap()).as_bytes()).unwrap();
    let too_broad = TooBroad::default();

    let mut index = Index::open_in_memory().unwrap();
    let plan = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap();
    let preview = &plan.preview;
    assert_eq!(
        preview.libraries.added,
        vec![NamedRoot {
            name: "Musique".into(),
            root,
        }]
    );
    assert_eq!(
        preview.tracks,
        TracksPreview {
            at_scan: 4,
            ..TracksPreview::default()
        }
    );
    assert_eq!(
        preview.marks,
        MarksPreview {
            favorites: 1,
            ratings_added: 2,
            ..MarksPreview::default()
        }
    );
    assert_eq!(
        preview.playlists,
        PlaylistsPreview {
            added: vec!["Jazz".into()],
            replaced: Vec::new(),
            folders: 1,
        }
    );
    assert_eq!(
        preview.settings,
        SettingsPreview {
            replaced: vec![
                SettingId::General,
                SettingId::Appearance,
                SettingId::Player,
                SettingId::Leveling,
                SettingId::Crossfade,
                SettingId::Equalizer,
                SettingId::Endless,
                SettingId::AlwaysPrevious,
                SettingId::TidyTemplate,
                SettingId::SendTemplate,
            ],
            same: Vec::new(),
            refused: Vec::new(),
            ignored: 3,
        }
    );
    assert_eq!(plan.leveling.map(|l| l.mode), Some(Mode::Album));
    assert_eq!(plan.crossfade.map(|c| c.seconds), Some(6.0));
    assert_eq!(plan.equalizer.map(|e| e.preset), Some(Preset::Bass));
    assert_eq!(plan.endless, Some(true));
    assert_eq!(plan.always_previous, Some(true));
    assert_eq!(
        preview.listens,
        ListensPreview {
            counts: 2,
            plays: 2,
            plays_already: 0,
            hours: 1
        }
    );
    assert_eq!(
        preview.history,
        HistoryPreview {
            tags: 1,
            tidyings: 1
        }
    );
    // Nothing is written by the plan.
    assert!(index.libraries().unwrap().is_empty());

    let added = index.apply_import(&plan, NOW + 1).unwrap();
    assert_eq!(added.len(), 1);
    let tracks = index.tracks().unwrap();
    assert_eq!(tracks.len(), 4);
    assert!(
        tracks
            .iter()
            .all(|t| matches!(t.status, TrackStatus::Missing { .. }))
    );
    let again = index.backup("1", NOW).unwrap();
    assert_eq!(by_path(again), by_path(backup.clone()));

    // Brought in again: all of it is already here.
    let plan = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap();
    let preview = &plan.preview;
    assert_eq!(preview.libraries.already, vec!["Musique".to_owned()]);
    assert!(preview.libraries.added.is_empty());
    assert_eq!(
        preview.tracks,
        TracksPreview {
            by_path: 4,
            ..TracksPreview::default()
        }
    );
    assert_eq!(
        preview.marks,
        MarksPreview {
            favorites_already: 1,
            ratings_same: 2,
            ..MarksPreview::default()
        }
    );
    assert_eq!(preview.playlists.replaced, vec!["Jazz".to_owned()]);
    assert_eq!(preview.playlists.folders, 0);
    // The player's own settings go to the player, not to the index.
    assert_eq!(
        preview.settings.replaced,
        vec![
            SettingId::Leveling,
            SettingId::Crossfade,
            SettingId::Equalizer,
            SettingId::Endless,
            SettingId::AlwaysPrevious
        ]
    );
    assert_eq!(preview.settings.ignored, 0);
    assert_eq!(
        preview.listens,
        ListensPreview {
            plays_already: 2,
            ..ListensPreview::default()
        }
    );
}

#[test]
fn the_larger_counts_win_and_the_history_gains_only_what_it_lacks() {
    let dir = tempfile::tempdir().unwrap();
    let (source, root, _) = source(dir.path());
    let backup = source.backup("1", NOW).unwrap();
    let too_broad = TooBroad::default();

    // Here: « Un » played more, « Deux » skipped less, another playback.
    let mut index = Index::open_in_memory().unwrap();
    index
        .add_library(&dir.path().join("Musique"), &too_broad, NOW)
        .unwrap();
    let here = insert(
        &mut index,
        &[
            track(
                &format!(r"{root}\A\01.mp3"),
                "Un",
                "Alpha",
                "Premier",
                200_000,
            ),
            track(
                &format!(r"{root}\A\02.mp3"),
                "Deux",
                "Alpha",
                "Premier",
                180_000,
            ),
        ],
    );
    for at in [NOW - 3_600_000, NOW, NOW + 1, NOW + 2] {
        index.record_play(here[0], at).unwrap();
    }
    index
        .add_listened(NOW - 3_600_000, std::time::Duration::from_secs(120))
        .unwrap();
    let listens = Sections {
        listens: true,
        ..Sections::default()
    };
    let plan = index
        .import_plan(&backup, listens, &cx(&too_broad))
        .unwrap();
    // « Un »: 4 plays here, the last later; « Deux »: one skip more.
    assert_eq!(
        plan.preview.listens,
        ListensPreview {
            counts: 1,
            plays: 1,
            plays_already: 1,
            hours: 0
        }
    );
    assert_eq!(plan.preview.marks, MarksPreview::default());
    index.apply_import(&plan, NOW).unwrap();
    let counts = |id| index.counts(id).unwrap().unwrap();
    assert_eq!(
        (counts(here[0]).plays, counts(here[0]).played_ms),
        (4, Some(NOW + 2))
    );
    assert_eq!(counts(here[1]).skips, 1);
    let history: Vec<(i64, Option<i64>)> = index
        .conn
        .prepare("SELECT at_ms, track_id FROM listens ORDER BY at_ms, rowid")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert_eq!(
        history,
        [
            (NOW - 7_200_000, Some(here[0].0)),
            (NOW - 3_600_000, Some(here[0].0)),
            (NOW, Some(here[0].0)),
            (NOW + 1, Some(here[0].0)),
            (NOW + 2, Some(here[0].0)),
        ]
    );
    let ms: i64 = index
        .conn
        .query_row("SELECT ms FROM listening_hours", [], |r| r.get(0))
        .unwrap();
    assert_eq!(ms, 120_000);

    // A track played that is nowhere here: its playbacks come in by their
    // tags, tied to no track.
    let mut elsewhere = Index::open_in_memory().unwrap();
    let plan = elsewhere
        .import_plan(&backup, listens, &cx(&too_broad))
        .unwrap();
    assert_eq!(plan.preview.tracks.missing, 2);
    assert_eq!(plan.preview.listens.counts, 0);
    elsewhere.apply_import(&plan, NOW).unwrap();
    let orphans: i64 = elsewhere
        .conn
        .query_row(
            "SELECT COUNT(*) FROM listens WHERE track_id IS NULL AND title = 'Un'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(orphans, 2);
}

#[test]
fn on_another_pc_the_tracks_are_found_by_their_tags_and_duration() {
    let dir = tempfile::tempdir().unwrap();
    let (source, _, _) = source(dir.path());
    let backup = source.backup("1", NOW).unwrap();
    // The source's folder is not on this PC.
    drop(dir);

    let elsewhere = tempfile::tempdir().unwrap();
    let music = elsewhere.path().join("Ma musique");
    fs::create_dir(&music).unwrap();
    let too_broad = TooBroad::default();
    let mut index = Index::open_in_memory().unwrap();
    let root = index.add_library(&music, &too_broad, NOW).unwrap().root;
    let here = insert(
        &mut index,
        &[
            // Another album of the same name: the one of the same album wins.
            track(
                &format!(r"{root}\x\un.mp3"),
                "Un",
                "Alpha",
                "Best of",
                200_000,
            ),
            // Its case and spaces aside, 1.5 s longer: the same recording.
            track(
                &format!(r"{root}\y\un.mp3"),
                " UN",
                "alpha",
                "Premier",
                201_500,
            ),
            // Another album: found by its title and artist.
            track(
                &format!(r"{root}\y\deux.mp3"),
                "Deux",
                "Alpha",
                "Divers",
                180_000,
            ),
            // Twice: the present one, not the older one gone.
            track(
                &format!(r"{root}\z\trois.flac"),
                "Trois",
                "Beta",
                "Second",
                240_000,
            ),
            track(
                &format!(r"{root}\w\trois.flac"),
                "Trois",
                "Beta",
                "Second",
                240_000,
            ),
            // 3 s longer: another recording.
            track(
                &format!(r"{root}\z\quatre.flac"),
                "Quatre",
                "Beta",
                "Second",
                303_000,
            ),
        ],
    );
    set_missing(&index, here[3]);

    // The preview looks for no folder (KAN-82): the source's library is
    // taken as the file writes it.
    let preview = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap()
        .preview;
    assert_eq!(preview.libraries.added.len(), 1);
    assert_eq!(preview.tracks.at_scan, 1);
    // The import does: it is not on this PC.
    let found = find_roots(&backup);
    let plan = index
        .import_plan(&backup, Sections::ALL, &found_cx(&too_broad, &found))
        .unwrap();
    let preview = &plan.preview;
    assert!(matches!(
        preview.libraries.refused[0].error,
        LibraryError::RootUnavailable { .. }
    ));
    assert_eq!(
        preview.tracks,
        TracksPreview {
            by_tags: 3,
            missing: 1,
            missing_named: vec![NamedTrack {
                title: "Quatre".into(),
                artist: Some("Beta".into()),
            }],
            ..TracksPreview::default()
        }
    );
    // Quatre's report is dropped; the duplicates and the album's stay.
    assert_eq!(preview.settings.ignored, 2);

    index.apply_import(&plan, NOW).unwrap();
    let marks: Vec<(i64, bool, u8)> = index
        .conn
        .prepare("SELECT id, favorite, rating FROM tracks WHERE favorite OR rating > 0 ORDER BY id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert_eq!(marks, vec![(here[1].0, true, 5), (here[2].0, false, 3)]);
    let lists = index.playlists().unwrap();
    assert_eq!(lists.playlists[0].tracks, vec![here[4], here[1]]);
    let mut duplicates = [here[1].0, here[2].0];
    duplicates.sort_unstable();
    assert_eq!(
        index.health_ignored().unwrap(),
        vec![
            format!("doublons|{},{}", duplicates[0], duplicates[1]),
            "sans-pochette|album:premier".to_owned(),
        ]
    );
    // No track was added.
    assert_eq!(index.tracks().unwrap().len(), here.len());
}

#[test]
fn only_the_parts_ticked_come_in() {
    let dir = tempfile::tempdir().unwrap();
    let (source, _, _) = source(dir.path());
    let backup = source.backup("1", NOW).unwrap();
    let too_broad = TooBroad::default();

    let mut index = Index::open_in_memory().unwrap();
    let marks = Sections {
        marks: true,
        ..Sections::default()
    };
    let plan = index.import_plan(&backup, marks, &cx(&too_broad)).unwrap();
    assert_eq!(plan.preview.holds, Sections::ALL);
    assert_eq!(plan.preview.libraries, LibrariesPreview::default());
    assert_eq!(plan.preview.playlists, PlaylistsPreview::default());
    assert_eq!(plan.preview.settings, SettingsPreview::default());
    assert_eq!(plan.leveling, None);
    // Without their library, the two tracks marked are nowhere here.
    assert_eq!(plan.preview.tracks.missing, 2);
    index.apply_import(&plan, NOW).unwrap();
    assert!(index.libraries().unwrap().is_empty());
    assert!(index.tracks().unwrap().is_empty());
    assert_eq!(index.settings().unwrap(), Settings::default());

    let libraries_and_marks = Sections {
        libraries: true,
        marks: true,
        ..Sections::default()
    };
    let plan = index
        .import_plan(&backup, libraries_and_marks, &cx(&too_broad))
        .unwrap();
    assert_eq!(plan.preview.tracks.at_scan, 2);
    index.apply_import(&plan, NOW).unwrap();
    assert_eq!(index.libraries().unwrap().len(), 1);
    assert_eq!(index.tracks().unwrap().len(), 2);
    assert!(index.playlists().unwrap().playlists.is_empty());
    assert!(index.health_ignored().unwrap().is_empty());
}

#[test]
fn a_favourite_is_added_a_rating_replaced_and_a_playlist_of_the_same_name_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let (source, root, _) = source(dir.path());
    let backup = source.backup("1", NOW).unwrap();
    let too_broad = TooBroad::default();

    // The same library, scanned here, with marks and a playlist of its own.
    let mut index = Index::open_in_memory().unwrap();
    index
        .add_library(&dir.path().join("Musique"), &too_broad, NOW)
        .unwrap();
    let here = insert(
        &mut index,
        &[
            track(
                &format!(r"{root}\A\01.mp3"),
                "Un",
                "Alpha",
                "Premier",
                200_000,
            ),
            track(
                &format!(r"{root}\A\02.mp3"),
                "Deux",
                "Alpha",
                "Premier",
                180_000,
            ),
            track(
                &format!(r"{root}\B\01.flac"),
                "Trois",
                "Beta",
                "Second",
                240_000,
            ),
            track(
                &format!(r"{root}\B\02.flac"),
                "Quatre",
                "Beta",
                "Second",
                300_000,
            ),
        ],
    );
    index.mark_tracks(&[here[0]], Some(true), Some(5)).unwrap();
    index.mark_tracks(&[here[1]], None, Some(1)).unwrap();
    let mine = index
        .edit_playlists(
            PlaylistEdit::Create {
                name: "JAZZ".into(),
                folder: None,
                tracks: vec![here[3]],
            },
            1,
        )
        .unwrap()
        .created
        .unwrap();

    let plan = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap();
    let preview = &plan.preview;
    assert_eq!(preview.libraries.already, vec!["Musique".to_owned()]);
    assert_eq!(preview.tracks.by_path, 4);
    assert_eq!(
        preview.marks,
        MarksPreview {
            favorites_already: 1,
            ratings_replaced: 1,
            ratings_same: 1,
            ..MarksPreview::default()
        }
    );
    assert_eq!(
        preview.playlists,
        PlaylistsPreview {
            added: Vec::new(),
            replaced: vec!["Jazz".into()],
            folders: 1,
        }
    );

    index.apply_import(&plan, NOW).unwrap();
    assert_eq!(index.tracks().unwrap().len(), 4);
    let rating: u8 = index
        .conn
        .query_row(
            "SELECT rating FROM tracks WHERE id = ?1",
            [here[1].0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(rating, 3);
    let lists = index.playlists().unwrap();
    let list = &lists.playlists[0];
    assert_eq!(lists.playlists.len(), 1);
    assert_eq!(
        (list.id.0, list.name.as_str(), list.changed_ms),
        (mine, "JAZZ", NOW)
    );
    assert_eq!(list.tracks, vec![here[2], here[0]]);
    assert_eq!(list.folder, Some(lists.folders[0].id));
}

#[test]
fn a_playlist_by_rule_travels_with_its_rule_and_its_librarys_root() {
    let dir = tempfile::tempdir().unwrap();
    let (mut source, root, _) = source(dir.path());
    let library = source.libraries().unwrap()[0].id.0;
    let rule = Rule {
        genre: "Jazz".into(),
        library: Some(library),
        ..Rule::default()
    };
    source
        .edit_playlists(
            PlaylistEdit::CreateRule {
                name: "Par règle".into(),
                folder: None,
                rule: rule.clone(),
            },
            1,
        )
        .unwrap();
    let mut backup = source.backup("1", NOW).unwrap();
    let entry = backup
        .playlists
        .iter()
        .find(|p| p.name == "Par règle")
        .unwrap();
    assert!(entry.tracks.is_empty());
    assert_eq!(entry.rule_library.as_deref(), Some(root.as_str()));
    // A rule this Kanade would refuse goes with its playlist.
    backup.playlists.push(PlaylistEntry {
        name: "Vide".into(),
        rule: Some(Rule::default()),
        ..PlaylistEntry::default()
    });
    // Read back as written.
    let json = serde_json::to_string(&backup).unwrap();
    let backup: Backup = serde_json::from_str(&json).unwrap();

    // Here, another library comes first: the file's gets another id. A
    // playlist by rule named as the file's playlist by hand.
    let too_broad = TooBroad::default();
    let mut index = Index::open_in_memory().unwrap();
    let other = dir.path().join("Autre");
    fs::create_dir(&other).unwrap();
    index.add_library(&other, &too_broad, NOW).unwrap();
    index
        .edit_playlists(
            PlaylistEdit::CreateRule {
                name: "Jazz".into(),
                folder: None,
                rule: Rule {
                    min_rating: 4,
                    ..Rule::default()
                },
            },
            1,
        )
        .unwrap();
    let plan = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap();
    assert_eq!(plan.preview.playlists.added, ["Par règle"]);
    assert_eq!(plan.preview.playlists.replaced, ["Jazz"]);
    index.apply_import(&plan, NOW).unwrap();

    let music = index
        .libraries()
        .unwrap()
        .into_iter()
        .find(|l| l.name == "Musique")
        .unwrap();
    assert_ne!(music.id.0, library);
    let lists = index.playlists().unwrap().playlists;
    let by_rule = lists.iter().find(|p| p.name == "Par règle").unwrap();
    assert_eq!(
        by_rule.rule,
        Some(Rule {
            library: Some(music.id.0),
            ..rule
        })
    );
    // Replaced by the file's playlist by hand: no rule left.
    let jazz = lists.iter().find(|p| p.name == "Jazz").unwrap();
    assert_eq!(jazz.rule, None);
    assert_eq!(jazz.tracks.len(), 2);
}

#[test]
fn a_rule_naming_a_library_not_here_holds_any_librarys() {
    let dir = tempfile::tempdir().unwrap();
    let (source, _, _) = source(dir.path());
    let mut backup = source.backup("1", NOW).unwrap();
    backup.playlists = vec![PlaylistEntry {
        name: "Ailleurs".into(),
        rule: Some(Rule {
            folders: vec![followed(None, "Rock"), followed(Some(99), "Jazz")],
            ..Rule::default()
        }),
        rule_library: Some(r"Z:\Nulle part".into()),
        ..PlaylistEntry::default()
    }];
    let too_broad = TooBroad::default();
    let mut index = Index::open_in_memory().unwrap();
    let only_playlists = Sections {
        playlists: true,
        ..Sections::default()
    };
    let plan = index
        .import_plan(&backup, only_playlists, &cx(&too_broad))
        .unwrap();
    index.apply_import(&plan, NOW).unwrap();
    let lists = index.playlists().unwrap().playlists;
    assert_eq!(
        lists[0].rule,
        Some(Rule {
            folders: vec![followed(None, "Rock"), followed(None, "Jazz")],
            ..Rule::default()
        })
    );
}

fn followed(library: Option<i64>, folder: &str) -> RuleFolder {
    RuleFolder {
        library,
        folder: folder.to_owned(),
    }
}

#[test]
fn the_folders_of_a_rule_find_their_libraries_again() {
    let too_broad = TooBroad::default();
    let dir = tempfile::tempdir().unwrap();
    let [music, other] = ["Musique", "Autre"].map(|name| {
        let root = dir.path().join(name);
        fs::create_dir(&root).unwrap();
        root
    });
    // The same two libraries, added in another order: their ids swap.
    let library_of = |roots: [&Path; 2]| {
        let mut index = Index::open_in_memory().unwrap();
        let ids = roots.map(|root| index.add_library(root, &too_broad, NOW).unwrap().id.0);
        (index, ids)
    };
    let (mut source, [there_music, there_other]) = library_of([&music, &other]);
    // The same folder of each: one is not taken for the other.
    let rule = Rule {
        folders: vec![
            followed(Some(there_music), "Rock"),
            followed(Some(there_other), "Rock"),
        ],
        ..Rule::default()
    };
    source
        .edit_playlists(
            PlaylistEdit::CreateRule {
                name: "Rock".into(),
                folder: None,
                rule,
            },
            1,
        )
        .unwrap();
    let written = to_json(&source.backup("1", NOW).unwrap());
    let backup = from_bytes(written.as_bytes()).unwrap();

    let (mut index, [here_other, here_music]) = library_of([&other, &music]);
    assert_ne!((here_music, here_other), (there_music, there_other));
    let plan = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap();
    index.apply_import(&plan, NOW).unwrap();
    let lists = index.playlists().unwrap().playlists;
    assert_eq!(
        lists[0].rule.as_ref().unwrap().folders,
        [
            followed(Some(here_music), "Rock"),
            followed(Some(here_other), "Rock"),
        ]
    );
}

#[test]
fn a_player_not_found_on_this_pc_is_not_chosen() {
    let vlc = r"C:\Program Files\VideoLAN\VLC\vlc.exe";
    let mut source = Index::open_in_memory().unwrap();
    source
        .save_player_choice(&PlayerChoice::Program { path: vlc.into() })
        .unwrap();
    let leveling = Leveling {
        mode: Mode::Track,
        ..Leveling::default()
    };
    source
        .save_player(
            &Moment {
                leveling,
                ..Moment::default()
            },
            None,
        )
        .unwrap();
    // Read back from its file, as an import does.
    let backup = from_bytes(to_json(&source.backup("1", NOW).unwrap()).as_bytes()).unwrap();
    let too_broad = TooBroad::default();

    let mut index = Index::open_in_memory().unwrap();
    index
        .save_player(
            &Moment {
                leveling,
                ..Moment::default()
            },
            None,
        )
        .unwrap();
    let nowhere = Context {
        too_broad: &too_broad,
        player_found: &|_| false,
        roots: Roots::Written,
    };
    let plan = index.import_plan(&backup, Sections::ALL, &nowhere).unwrap();
    assert_eq!(plan.preview.settings.refused, vec![SettingId::Player]);
    assert!(plan.preview.settings.same.contains(&SettingId::Leveling));
    assert_eq!(plan.leveling, None);
    index.apply_import(&plan, NOW).unwrap();
    assert_eq!(index.player_choice().unwrap(), PlayerChoice::Builtin);

    let found = Context {
        too_broad: &too_broad,
        player_found: &|path| path == vlc,
        roots: Roots::Written,
    };
    let plan = index.import_plan(&backup, Sections::ALL, &found).unwrap();
    assert!(plan.preview.settings.replaced.contains(&SettingId::Player));
    index.apply_import(&plan, NOW).unwrap();
    assert_eq!(
        index.player_choice().unwrap(),
        PlayerChoice::Program { path: vlc.into() }
    );
}

#[test]
fn a_library_folder_is_checked_as_one_added_by_hand() {
    let dir = tempfile::tempdir().unwrap();
    // As Kanade writes them: on GitHub, the temporary folder has a short name.
    let base = paths::normalize_root(dir.path()).unwrap();
    let music = base.join("Musique");
    let other = base.join("Autre");
    for folder in [&music, &music.join("Rock"), &other] {
        fs::create_dir(folder).unwrap();
    }
    fs::write(base.join("note.txt"), "").unwrap();
    let too_broad = TooBroad::default();
    let mut index = Index::open_in_memory().unwrap();
    index.add_library(&music, &too_broad, NOW).unwrap();
    let entry = |name: &str, root: &Path| LibraryEntry {
        name: name.into(),
        root: root.display().to_string(),
        ..LibraryEntry::default()
    };
    let backup = Backup {
        format: FORMAT.into(),
        version: VERSION,
        libraries: vec![
            entry("", &other),
            entry("Ma musique", &music),
            entry("Rock", &music.join("Rock")),
            entry("Relative", Path::new("Musique")),
            entry("Absente", &base.join("Absente")),
            entry("Note", &base.join("note.txt")),
            entry("Encore", &other),
        ],
        ..Backup::default()
    };

    // The preview looks for no folder (KAN-82): the ones not here, or not
    // folders, are told at the import.
    let preview = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap()
        .preview;
    let added: Vec<&str> = preview
        .libraries
        .added
        .iter()
        .map(|l| l.name.as_str())
        .collect();
    assert_eq!(added, vec!["Autre", "Absente", "Note"]);
    assert_eq!(preview.libraries.refused.len(), 2);

    let found = find_roots(&backup);
    let plan = index
        .import_plan(&backup, Sections::ALL, &found_cx(&too_broad, &found))
        .unwrap();
    let libraries = &plan.preview.libraries;
    assert_eq!(libraries.added.len(), 1);
    assert_eq!(libraries.added[0].name, "Autre");
    assert_eq!(
        libraries.already,
        vec!["Musique".to_owned(), "Autre".to_owned()]
    );
    let errors: Vec<&LibraryError> = libraries.refused.iter().map(|r| &r.error).collect();
    assert!(matches!(errors[0], LibraryError::InsideLibrary { name } if name == "Musique"));
    assert!(matches!(errors[1], LibraryError::NotAFolder { .. }));
    assert!(matches!(errors[2], LibraryError::RootUnavailable { .. }));
    assert!(matches!(errors[3], LibraryError::NotAFolder { .. }));
    assert_eq!(errors.len(), 4);

    let added = index.apply_import(&plan, NOW).unwrap();
    let library = index.library(added[0]).unwrap().unwrap();
    assert_eq!((library.name.as_str(), library.watch), ("Autre", true));
}

#[test]
fn a_track_comes_in_missing_only_at_a_plain_path_in_a_library() {
    let dir = tempfile::tempdir().unwrap();
    let music = dir.path().join("Musique");
    fs::create_dir(&music).unwrap();
    let too_broad = TooBroad::default();
    let mut index = Index::open_in_memory().unwrap();
    let root = index.add_library(&music, &too_broad, NOW).unwrap().root;
    let favourite = |id: i64, path: String| TrackEntry {
        id,
        path,
        title: Some(format!("Titre {id}")),
        format: "mp3".into(),
        size: 10,
        favorite: true,
        ..TrackEntry::default()
    };
    let backup = Backup {
        format: FORMAT.into(),
        version: VERSION,
        tracks: vec![
            favourite(1, format!(r"{root}\a.mp3")),
            // The same file, as another PC wrote its case.
            favourite(2, format!(r"{root}\A.MP3").to_uppercase()),
            favourite(3, format!(r"{root}\..\b.mp3")),
            favourite(4, dir.path().join("c.mp3").display().to_string()),
        ],
        ..Backup::default()
    };

    let plan = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap();
    let preview = &plan.preview;
    assert_eq!((preview.tracks.at_scan, preview.tracks.missing), (1, 2));
    assert_eq!(preview.marks.favorites, 1);
    index.apply_import(&plan, NOW).unwrap();
    let tracks = index.tracks().unwrap();
    assert_eq!(tracks.len(), 1);
    assert_eq!(tracks[0].track.path, format!(r"{root}\a.mp3"));
    assert_eq!(tracks[0].track.title.as_deref(), Some("Titre 1"));
    assert_eq!(tracks[0].status, TrackStatus::Missing { since_ms: NOW });
    let favorite: bool = index
        .conn
        .query_row("SELECT favorite FROM tracks", [], |r| r.get(0))
        .unwrap();
    assert!(favorite);
}

#[test]
fn the_keys_of_reports_name_their_tracks() {
    assert_eq!(key_ids("tags|track:12"), vec![12]);
    assert_eq!(key_ids("doublons|12,40"), vec![12, 40]);
    assert!(key_ids("doublons|12,x").is_empty());
    assert!(key_ids("tags|track:x").is_empty());
    assert!(key_ids("sans-pochette|album:premier").is_empty());
    assert!(key_ids("rien").is_empty());
    let group = [Target::Local(TrackId(40)), Target::Ghost(7)];
    assert_eq!(
        local_group(&group, |f| (f == 7).then_some(TrackId(12))),
        Some("doublons|12,40".into())
    );
    assert_eq!(local_group(&group, |_| None), None);
    assert_eq!(local_group(&[Target::Local(TrackId(4))], |_| None), None);
}

#[test]
fn names_compare_trimmed_without_case_and_durations_within_two_seconds() {
    assert_eq!(shown_title(Some(" Un Deux "), "x"), "un deux");
    assert_eq!(shown_title(None, r"D:\Musique\Cinq.mp3"), "cinq");
    assert!(same_length(Some(1_000), Some(3_000)));
    assert!(!same_length(Some(1_000), Some(3_001)));
    assert!(same_length(None, None));
    assert!(!same_length(Some(1), None));
    assert!(plain_path(r"D:\Musique\a.mp3"));
    assert!(!plain_path(r"D:\Musique\..\a.mp3"));
    assert!(!plain_path("D:/Musique/../a.mp3"));
    assert!(!plain_path(r"Musique\a.mp3"));
}

#[test]
fn the_columns_of_the_list_and_the_albums_grid_come_with_the_settings() {
    use crate::library::listing::{ColumnPref, SortPref, SortThen};
    let mut source = Index::open_in_memory().unwrap();
    let track_view = TrackView {
        columns: vec![ColumnPref {
            id: "title".into(),
            width: 320,
            visible: true,
            chosen: None,
        }],
        sort: Some(SortPref {
            column: "artist".into(),
            descending: true,
            // The second column goes with the layout (KAN-113).
            then: Some(SortThen {
                column: "year".into(),
                descending: false,
            }),
        }),
        // Rows with covers, the table's columns beside (KAN-202).
        covers: true,
        others: vec![ColumnPref {
            id: "title".into(),
            width: 130,
            visible: true,
            chosen: None,
        }],
    };
    let album_view = AlbumView {
        sort: SortPref {
            column: "year".into(),
            descending: false,
            then: None,
        },
        size: 200,
    };
    source.save_track_view(track_view.clone()).unwrap();
    source.save_album_view(album_view.clone()).unwrap();
    let backup = from_bytes(to_json(&source.backup("1", NOW).unwrap()).as_bytes()).unwrap();
    assert_eq!(
        (&backup.settings.track_view, &backup.settings.album_view),
        (&Some(track_view.clone()), &Some(album_view.clone()))
    );
    let too_broad = TooBroad::default();

    let mut index = Index::open_in_memory().unwrap();
    let plan = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap();
    for id in [SettingId::TrackView, SettingId::AlbumView] {
        assert!(plan.preview.settings.replaced.contains(&id), "{id:?}");
    }
    index.apply_import(&plan, NOW).unwrap();
    assert_eq!(index.track_view().unwrap(), Some(track_view));
    assert_eq!(index.album_view().unwrap(), Some(album_view));

    let again = index
        .import_plan(&backup, Sections::ALL, &cx(&too_broad))
        .unwrap();
    for id in [SettingId::TrackView, SettingId::AlbumView] {
        assert!(again.preview.settings.same.contains(&id), "{id:?}");
    }
}

#[test]
fn a_network_folder_is_refused_from_its_text_never_looked_for() {
    let too_broad = TooBroad::default();
    let index = Index::open_in_memory().unwrap();
    // A share that is a library here already, added by hand.
    index
        .conn
        .execute(
            "INSERT INTO libraries (name, root, root_key, added_ms) VALUES (?1, ?2, ?3, ?4)",
            params!["NAS", r"\\nas\music", r"\\nas\music", NOW],
        )
        .unwrap();
    let entry = |root: &str| LibraryEntry {
        name: String::new(),
        root: root.into(),
        ..LibraryEntry::default()
    };
    // A host that does not exist: looking for it would take a while, and
    // tell another error.
    let backup = Backup {
        format: FORMAT.into(),
        version: VERSION,
        libraries: vec![
            entry(r"\\kanade-test.invalid\musique"),
            entry(r"\\?\UNC\kanade-test.invalid\musique\Jazz"),
            entry("//kanade-test.invalid/autre/"),
            entry(r"\\.\pipe\musique"),
            entry(r"\\NAS\Music\"),
            entry(r"\\nas\music\Jazz"),
            entry(r"\\?\GLOBALROOT\Device\Mup\kanade-test.invalid\musique"),
            entry(r"C:Musique"),
        ],
        ..Backup::default()
    };
    // The import does not look for them either.
    let found = find_roots(&backup);
    assert_eq!(found[0], Ok(r"\\kanade-test.invalid\musique".to_owned()));
    assert_eq!(
        found[1],
        Ok(r"\\kanade-test.invalid\musique\Jazz".to_owned())
    );
    for roots in [Roots::Written, Roots::Found(&found)] {
        let cx = Context {
            roots,
            ..cx(&too_broad)
        };
        let plan = index.import_plan(&backup, Sections::ALL, &cx).unwrap();
        let libraries = &plan.preview.libraries;
        assert!(libraries.added.is_empty());
        assert_eq!(libraries.already, vec!["NAS".to_owned()]);
        let errors: Vec<&LibraryError> = libraries.refused.iter().map(|r| &r.error).collect();
        let network = |root: &str| LibraryError::NetworkRoot { root: root.into() };
        assert_eq!(
            errors[..4],
            [
                &network(r"\\kanade-test.invalid\musique"),
                &network(r"\\kanade-test.invalid\musique\Jazz"),
                &network(r"\\kanade-test.invalid\autre"),
                &network(r"\\.\pipe\musique"),
            ]
        );
        assert!(matches!(errors[4], LibraryError::InsideLibrary { name } if name == "NAS"));
        // Neither a drive nor a share: as a relative folder.
        assert!(matches!(errors[5], LibraryError::NotAFolder { .. }));
        assert!(matches!(errors[6], LibraryError::NotAFolder { .. }));
        assert_eq!(errors.len(), 7);
    }
}
