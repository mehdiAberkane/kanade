use std::fs;
use std::path::{Path, PathBuf};

use lofty::config::WriteOptions;
use lofty::tag::ItemKey;

use super::*;
use crate::library::index::TrackStatus;
use crate::library::libraries::{Settings, TooBroad};
use crate::library::musicbrainz::Disc;
use crate::library::musicbrainz::sample::{self, mbid};
use crate::library::scanner::Recorder;
use crate::library::track::FileStamp;
use crate::library::track::tests::{FIXTURES, fixture};
use crate::online::NetError;
use crate::online::fake::FakeWeb;
use crate::store;

fn file(id: i64, title: Option<&str>, number: Option<u32>, disc: Option<u32>) -> IndexedTrack {
    let mut track = Track::bare(
        format!(r"D:\Musique\{id}.mp3"),
        FileStamp {
            size: 1,
            modified_ms: 1,
        },
    );
    track.title = title.map(str::to_owned);
    track.track_number = number;
    track.disc_number = disc;
    track.duration_ms = Some(200_000);
    IndexedTrack {
        id: TrackId(id),
        status: TrackStatus::Present,
        track,
    }
}

fn track(disc: u32, number: u32, title: &str, length_ms: u64) -> EditionTrack {
    EditionTrack {
        disc,
        number,
        title: title.into(),
        artist: "The Beatles".into(),
        artist_id: Some(mbid(1)),
        length_ms: Some(length_ms),
        recording: Some(mbid(500 + number)),
        id: Some(mbid(600 + number)),
    }
}

fn edition(id: u32, discs: Vec<Vec<EditionTrack>>) -> Edition {
    Edition {
        id: mbid(id),
        group: mbid(100),
        title: "Abbey Road".into(),
        artist: "The Beatles".into(),
        artist_id: Some(mbid(1)),
        date: Some("1969-09-26".into()),
        country: Some("GB".into()),
        status: Some("Official".into()),
        formats: vec!["CD".into()],
        covers: 0,
        discs: discs
            .into_iter()
            .zip(1..)
            .map(|(tracks, number)| Disc { number, tracks })
            .collect(),
    }
}

fn titles(pairs: &[Option<&EditionTrack>]) -> Vec<Option<String>> {
    pairs.iter().map(|p| p.map(|t| t.title.clone())).collect()
}

#[test]
fn the_search_names_the_album_most_files_name() {
    let mut tracks: Vec<IndexedTrack> = (1..=4).map(|n| file(n, None, None, None)).collect();
    assert_eq!(terms(&tracks), None, "no album: nothing to search");
    for (t, album) in tracks
        .iter_mut()
        .zip(["Abbey Rd", "Abbey Road", " Abbey Road ", ""])
    {
        t.track.album = Some(album.into());
        t.track.artist = Some("The Beatles".into());
    }
    tracks[3].track.details.musicbrainz_release = Some(mbid(9));
    assert_eq!(
        terms(&tracks),
        Some(Terms {
            album: "Abbey Road".into(),
            artist: Some("The Beatles".into()),
            release: Some(mbid(9)),
        })
    );
    tracks[0].track.album_artist = Some("Various Artists".into());
    assert_eq!(
        terms(&tracks).unwrap().artist.as_deref(),
        Some("Various Artists"),
        "the album's artist first"
    );
    // One name of a list (KAN-59): MusicBrainz knows no « A; B ».
    tracks[0].track.album_artist = Some("The Beatles; Billy Preston".into());
    assert_eq!(
        terms(&tracks).unwrap().artist.as_deref(),
        Some("The Beatles")
    );
    // Equals: the first met.
    assert_eq!(
        most_common([Some("b"), Some("a"), Some("a"), Some("b")].into_iter()),
        Some("b".into())
    );
}

#[test]
fn files_pair_with_tracks_by_number_then_by_title_at_a_close_duration() {
    let album = edition(
        1,
        vec![vec![
            track(1, 1, "Come Together", 200_000),
            track(1, 2, "Something", 180_000),
            track(1, 3, "Don't Stop", 240_000),
        ]],
    );
    let mut far = file(2, Some("Something"), Some(2), None);
    far.track.duration_ms = Some(300_000);
    let mut unknown = file(3, Some("dont STOP!"), None, None);
    unknown.track.duration_ms = None;
    let tracks = vec![
        file(1, Some("Track 01"), Some(1), Some(1)),
        far,
        unknown,
        file(4, Some("Come Together"), Some(1), None),
        file(5, None, Some(0), None),
    ];
    assert_eq!(
        titles(&pair(&tracks, &album)),
        [
            Some("Come Together".into()),
            None,
            Some("Don't Stop".into()),
            None,
            None
        ],
        "too far, or a track already taken: left alone"
    );
}

#[test]
fn files_without_disc_numbers_count_through_the_discs() {
    let album = edition(
        1,
        vec![
            vec![track(1, 1, "A", 200_000), track(1, 2, "B", 200_000)],
            vec![track(2, 1, "C", 200_000), track(2, 2, "D", 200_000)],
        ],
    );
    let through: Vec<IndexedTrack> = (1..=5)
        .map(|n| file(n.into(), None, Some(n), None))
        .collect();
    assert_eq!(
        titles(&pair(&through, &album)),
        [
            Some("A".into()),
            Some("B".into()),
            Some("C".into()),
            Some("D".into()),
            None
        ]
    );
    // One disc said: the numbers are the discs' own.
    let mut discs = through;
    discs[2].track.disc_number = Some(2);
    discs[2].track.track_number = Some(1);
    discs[3].track.disc_number = Some(2);
    discs[3].track.track_number = Some(2);
    assert_eq!(
        titles(&pair(&discs[..4], &album)),
        [
            Some("A".into()),
            Some("B".into()),
            Some("C".into()),
            Some("D".into())
        ]
    );
}

#[test]
fn the_best_edition_comes_first() {
    let tracks: Vec<IndexedTrack> = (1..=2)
        .map(|n| file(n.into(), None, Some(n), None))
        .collect();
    let mut bootleg = edition(
        2,
        vec![vec![track(1, 1, "A", 200_000), track(1, 2, "B", 200_000)]],
    );
    bootleg.status = Some("Bootleg".into());
    let official = edition(
        3,
        vec![vec![track(1, 1, "A", 200_000), track(1, 2, "B", 200_000)]],
    );
    let longer = edition(
        4,
        vec![vec![
            track(1, 1, "A", 200_000),
            track(1, 2, "B", 200_000),
            track(1, 3, "C", 200_000),
        ]],
    );
    let slower = edition(
        5,
        vec![vec![track(1, 1, "A", 210_000), track(1, 2, "B", 210_000)]],
    );
    let one = edition(6, vec![vec![track(1, 1, "A", 200_000)]]);
    let known = edition(7, vec![vec![track(1, 9, "Z", 1)]]);
    let editions = [one, longer, slower, bootleg, official, known];
    let ranked = rank(&tracks, &editions, Some(&mbid(7)));
    assert_eq!(
        ranked.iter().map(|s| s.id.clone()).collect::<Vec<_>>(),
        [mbid(7), mbid(3), mbid(2), mbid(5), mbid(4), mbid(6)]
    );
    let best = &ranked[1];
    assert_eq!((best.matched, best.files, best.tracks), (2, 2, 2));
    assert_eq!(best.length_gap_ms, Some(0));
    assert_eq!(ranked[3].length_gap_ms, Some(10_000));
    assert!(ranked[0].known && !best.known);
    assert_eq!(ranked[0].length_gap_ms, None, "nothing paired");
}

#[test]
fn an_edition_writes_what_differs_and_always_its_identifiers() {
    let album = edition(
        1,
        vec![
            vec![
                track(1, 1, "Come Together", 200_000),
                track(1, 2, "Something", 180_000),
            ],
            vec![track(2, 1, "Here Comes the Sun", 185_000)],
        ],
    );
    let at = &album.discs[0].tracks[1];
    let mut current = Tag::new(lofty::tag::TagType::VorbisComments);
    current.insert_text(ItemKey::TrackTitle, "Something".into());
    current.insert_text(ItemKey::TrackNumber, "02".into());
    current.insert_text(ItemKey::RecordingDate, "1969-10-31".into());
    let everything = [
        TagField::Title,
        TagField::Artist,
        TagField::Album,
        TagField::AlbumArtist,
        TagField::Year,
        TagField::Track,
        TagField::Disc,
    ];
    let values = target(&album, at, &everything).values(&current).unwrap();
    let text = |key| values.0.get(&key).cloned();
    assert_eq!(text(Key::Title), None, "the same title");
    assert_eq!(text(Key::Track), None, "« 02 » already is track 2");
    assert_eq!(text(Key::Date), None, "the same year keeps the full date");
    assert_eq!(text(Key::TrackTotal), Some(vec!["2".into()]));
    assert_eq!(text(Key::Disc), Some(vec!["1".into()]));
    assert_eq!(text(Key::DiscTotal), Some(vec!["2".into()]));
    assert_eq!(text(Key::Artist), Some(vec!["The Beatles".into()]));
    assert_eq!(text(Key::Album), Some(vec!["Abbey Road".into()]));
    assert_eq!(text(Key::AlbumArtist), Some(vec!["The Beatles".into()]));
    assert_eq!(text(Key::MusicBrainzRecording), Some(vec![mbid(502)]));
    assert_eq!(text(Key::MusicBrainzTrack), Some(vec![mbid(602)]));
    assert_eq!(text(Key::MusicBrainzRelease), Some(vec![mbid(1)]));
    assert_eq!(text(Key::MusicBrainzReleaseGroup), Some(vec![mbid(100)]));
    assert_eq!(text(Key::MusicBrainzArtist), Some(vec![mbid(1)]));
    assert_eq!(text(Key::MusicBrainzReleaseArtist), Some(vec![mbid(1)]));

    current.insert_text(ItemKey::RecordingDate, "2009".into());
    current.insert_text(ItemKey::Year, "2009".into());
    let values = target(&album, at, &[TagField::Year])
        .values(&current)
        .unwrap();
    assert_eq!(values.0.get(&Key::Date), Some(&vec!["1969".to_owned()]));
    assert_eq!(
        values.0.get(&Key::Year),
        Some(&vec![]),
        "a year apart removed"
    );

    // No field chosen: the identifiers alone.
    let ids = target(&album, at, &[]).values(&current).unwrap();
    assert!(
        ids.0
            .keys()
            .all(|k| format!("{k:?}").starts_with("MusicBrainz")),
        "{ids:?}"
    );
    assert_eq!(ids.0.len(), 6);
}

struct Setup {
    root: PathBuf,
    service: LibraryService,
    _dir: tempfile::TempDir,
}

/// A library of the fixtures, one second each, « Track 1 » to « Track 6 »
/// of « Kind of Blue », numbered without discs, scanned.
fn setup() -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let opened = store::open(&data, store::now_ms()).unwrap();
    let service = LibraryService::new(
        store::connect(opened.index, &data).unwrap(),
        Recorder::default(),
        TooBroad::default(),
    );
    let root = dir.path().join("Musique");
    fs::create_dir(&root).unwrap();
    for (n, (name, _)) in (1..).zip(FIXTURES) {
        numbered_copy(name, &root.join(name), n);
    }
    service.add(&root).unwrap();
    service.wait_idle();
    Setup {
        root,
        service,
        _dir: dir,
    }
}

fn numbered_copy(fixture_name: &str, dest: &Path, n: u32) {
    fs::copy(fixture(fixture_name), dest).unwrap();
    let mut file = lofty::read_from_path(dest).unwrap();
    let mut tag = Tag::new(file.primary_tag_type());
    tag.set_title(format!("Track {n}"));
    tag.set_artist("Miles Davis".into());
    tag.set_album("Kind of Blue".into());
    tag.set_track(n);
    tag.insert_text(ItemKey::RecordingDate, "1997".into());
    file.insert_tag(tag);
    file.save_to_path(dest, WriteOptions::default()).unwrap();
}

impl Setup {
    fn ids(&self) -> Vec<TrackId> {
        FIXTURES
            .iter()
            .map(|(name, _)| {
                let path = crate::library::paths::normalize_root(&self.root.join(name)).unwrap();
                self.service
                    .index()
                    .track_by_path(path.to_str().unwrap())
                    .unwrap()
                    .unwrap()
                    .id
            })
            .collect()
    }

    fn turn_on(&self) {
        self.service
            .save_settings(&Settings {
                online_lookup: true,
                ..Settings::default()
            })
            .unwrap();
    }

    fn search(&self, web: &FakeWeb) -> Result<(Lookup, Vec<EditionSummary>), LibraryError> {
        tauri::async_runtime::block_on(self.service.search_online(web, &self.ids()))
    }

    fn tag(&self, name: &str) -> Tag {
        let file = lofty::read_from_path(self.root.join(name)).unwrap();
        file.primary_tag().unwrap().clone()
    }
}

const TRACKS: [(&str, u64); 6] = [
    ("So What", 1000),
    ("Freddie Freeloader", 1000),
    ("Blue in Green", 1000),
    ("All Blues", 1000),
    ("Flamenco Sketches", 1000),
    ("Flamenco Sketches (Alternate Take)", 1000),
];

/// MusicBrainz, as it would answer for « Kind of Blue »: two editions, the
/// first with the six tracks, the other with four.
fn musicbrainz() -> FakeWeb {
    FakeWeb::default()
        .answer("query=", &sample::search(&[(1, 100), (2, 100)]))
        .answer(
            "release-group=",
            &sample::browse(vec![
                sample::release(2, "Kind of Blue", "Miles Davis", &[&TRACKS[..4]]),
                sample::release(1, "Kind of Blue", "Miles Davis", &[&TRACKS]),
            ]),
        )
}

#[test]
fn nothing_is_asked_until_the_search_is_turned_on() {
    let s = setup();
    let web = musicbrainz();
    assert_eq!(s.search(&web), Err(LibraryError::OnlineOff));
    assert!(web.asked().is_empty());
    s.turn_on();
    let nothing = tauri::async_runtime::block_on(s.service.search_online(&web, &[]));
    assert_eq!(nothing, Err(LibraryError::NothingToSearch));
    let offline = FakeWeb::default().fail("query=", NetError::Offline);
    assert_eq!(
        s.search(&offline),
        Err(LibraryError::Online {
            error: NetError::Offline
        })
    );
    assert_eq!(
        serde_json::to_value(LibraryError::Online {
            error: NetError::Status { code: 503 }
        })
        .unwrap(),
        serde_json::json!({ "code": "online", "error": { "kind": "status", "code": 503 } })
    );
}

#[test]
fn a_search_ranks_the_editions_and_previews_one() {
    let s = setup();
    s.turn_on();
    let web = musicbrainz();
    let (lookup, editions) = s.search(&web).unwrap();
    assert_eq!(lookup.tracks, s.ids());
    assert_eq!(
        editions.iter().map(|e| e.id.clone()).collect::<Vec<_>>(),
        [mbid(1), mbid(2)]
    );
    let best = &editions[0];
    assert_eq!((best.matched, best.files, best.tracks), (6, 6, 6));
    assert_eq!(editions[1].matched, 4);
    let query = web.asked()[0]
        .query_pairs()
        .find(|(k, _)| k == "query")
        .unwrap()
        .1
        .into_owned();
    assert_eq!(query, r#"release:"Kind of Blue" AND artist:"Miles Davis""#);

    let rows = s.service.preview_online(&lookup, &mbid(2)).unwrap();
    assert_eq!(rows.len(), 6);
    assert_eq!(rows[0].before.title.as_deref(), Some("Track 1"));
    assert_eq!(rows[0].before.year, Some(1997));
    let after = rows[0].after.as_ref().unwrap();
    assert_eq!(after.title.as_deref(), Some("So What"));
    assert_eq!((after.track, after.track_total), (Some(1), Some(4)));
    assert_eq!((after.disc, after.disc_total), (Some(1), Some(1)));
    assert_eq!(after.year, Some(1969));
    assert_eq!(rows[5].after, None, "no fifth or sixth track there");
    assert_eq!(
        s.service.preview_online(&lookup, "elsewhere"),
        Err(LibraryError::UnknownEdition)
    );
}

#[test]
fn an_edition_written_is_in_every_format_and_undone() {
    let s = setup();
    s.turn_on();
    let (lookup, _) = s.search(&musicbrainz()).unwrap();
    let everything = [
        TagField::Title,
        TagField::Artist,
        TagField::Album,
        TagField::AlbumArtist,
        TagField::Year,
        TagField::Track,
        TagField::Disc,
    ];
    let mut heard = Vec::new();
    let report = s
        .service
        .write_online(&lookup, &mbid(1), &everything, |p| heard.push(p))
        .unwrap();
    assert_eq!(report.refused, [], "{report:?}");
    assert_eq!(report.written, FIXTURES.len());
    assert_eq!(heard.last().unwrap().done, FIXTURES.len());
    for (n, (name, _)) in (0..).zip(FIXTURES) {
        let tag = s.tag(name);
        let text = |key| tag.get_string(key).map(str::to_owned);
        assert_eq!(
            text(ItemKey::TrackTitle).as_deref(),
            Some(TRACKS[n].0),
            "{name}"
        );
        assert_eq!(
            text(ItemKey::AlbumArtist).as_deref(),
            Some("Miles Davis"),
            "{name}"
        );
        assert_eq!(tag.date().map(|d| d.year), Some(1969), "{name}");
        assert_eq!(tag.track(), Some(u32::try_from(n).unwrap() + 1), "{name}");
        assert_eq!(tag.track_total(), Some(6), "{name}");
        assert_eq!((tag.disk(), tag.disk_total()), (Some(1), Some(1)), "{name}");
        assert_eq!(text(ItemKey::MusicBrainzReleaseId), Some(mbid(1)), "{name}");
        assert_eq!(
            text(ItemKey::MusicBrainzReleaseGroupId),
            Some(mbid(100)),
            "{name}"
        );
        assert_eq!(text(ItemKey::MusicBrainzArtistId), Some(mbid(1)), "{name}");
        assert_eq!(
            text(ItemKey::MusicBrainzReleaseArtistId),
            Some(mbid(1)),
            "{name}"
        );
        assert_eq!(
            text(ItemKey::MusicBrainzRecordingId),
            Some(mbid(1500 + u32::try_from(n).unwrap())),
            "{name}"
        );
        assert_eq!(
            text(ItemKey::MusicBrainzTrackId),
            Some(mbid(1000 + u32::try_from(n).unwrap())),
            "{name}"
        );
    }
    let id = s.ids()[0];
    let first = s.service.index().track(id).unwrap().unwrap().track;
    assert_eq!(first.title.as_deref(), Some("So What"), "the index follows");
    assert_eq!(first.details.musicbrainz_release, Some(mbid(1)));

    let undone = s.service.undo_tags(|_| {}).unwrap();
    assert_eq!(undone.written, FIXTURES.len());
    for (n, (name, _)) in (1..).zip(FIXTURES) {
        let tag = s.tag(name);
        assert_eq!(tag.title().as_deref(), Some(format!("Track {n}").as_str()));
        assert_eq!(
            tag.get_string(ItemKey::MusicBrainzReleaseId),
            None,
            "{name}"
        );
        assert_eq!(tag.date().map(|d| d.year), Some(1997), "{name}");
        assert_eq!(tag.track_total(), None, "{name}");
    }
}

#[test]
fn the_fields_left_out_stay_as_they_are() {
    let s = setup();
    s.turn_on();
    let (lookup, _) = s.search(&musicbrainz()).unwrap();
    assert_eq!(
        s.service.write_online(&lookup, "elsewhere", &[], |_| {}),
        Err(LibraryError::UnknownEdition)
    );
    // The edition of four tracks: two files left alone.
    let report = s
        .service
        .write_online(&lookup, &mbid(2), &[TagField::Album], |_| {})
        .unwrap();
    assert_eq!(report.written, 4);
    let mp3 = s.tag("tone.mp3");
    assert_eq!(mp3.title().as_deref(), Some("Track 1"));
    assert_eq!(mp3.track_total(), None);
    assert_eq!(
        mp3.get_string(ItemKey::MusicBrainzReleaseId),
        Some(mbid(2).as_str())
    );
    let wav = s.tag("tone.wav");
    assert_eq!(
        wav.get_string(ItemKey::MusicBrainzReleaseId),
        None,
        "not paired"
    );
    assert_eq!(
        s.service
            .write_online(&lookup, &mbid(2), &[TagField::Album], |_| {}),
        Ok(TagReport {
            unchanged: 4,
            ..TagReport::default()
        }),
        "written already"
    );
}

#[test]
fn a_search_of_covers_keeps_the_editions_cover_art_archive_has_images_of() {
    let s = setup();
    let mut bare = sample::release(2, "Kind of Blue", "Miles Davis", &[&TRACKS[..4]]);
    bare["cover-art-archive"] = serde_json::json!({ "artwork": false, "count": 0 });
    let web = FakeWeb::default()
        .answer("query=", &sample::search(&[(1, 100), (2, 100)]))
        .answer(
            "release-group=",
            &sample::browse(vec![
                bare,
                sample::release(1, "Kind of Blue", "Miles Davis", &[&TRACKS]),
            ]),
        );
    let search =
        |web: &FakeWeb| tauri::async_runtime::block_on(s.service.search_covers(web, &s.ids()));
    assert_eq!(search(&web), Err(LibraryError::OnlineOff));
    assert!(web.asked().is_empty());
    s.turn_on();
    let found = search(&web).unwrap();
    assert_eq!(
        found
            .iter()
            .map(|e| (e.id.clone(), e.covers))
            .collect::<Vec<_>>(),
        [(mbid(1), 2)],
        "the edition without images is left"
    );
}
