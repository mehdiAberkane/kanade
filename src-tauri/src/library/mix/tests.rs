use std::time::Duration;

use super::*;

/// Track `id` by `artist`, of these genres and this year.
fn track(id: i64, artist: &str, genre: &str, year: u32) -> MixTrack {
    MixTrack {
        id: TrackId(id),
        path: format!(r"D:\Musique\{id}.flac"),
        artist: (!artist.is_empty()).then(|| fold(artist)),
        genres: genres(Some(genre), &MoreNames::default()),
        decade: (year > 0).then_some(year / 10),
        plays: true,
    }
}

fn ids(list: &[i64]) -> Vec<TrackId> {
    list.iter().copied().map(TrackId).collect()
}

/// The mix of `seeds`, the first of them played before it.
fn mix_of(
    seeds: &[i64],
    tracks: &[MixTrack],
    listens: &[Listened],
    without: &[i64],
    size: usize,
) -> Vec<i64> {
    let found: Vec<&MixTrack> = seeds
        .iter()
        .map(|id| tracks.iter().find(|t| t.id.0 == *id).unwrap())
        .collect();
    let wanted = Wanted {
        seeds: &found,
        after: found.first().copied(),
        without: &ids(without).into_iter().collect(),
        size,
    };
    close_to(&wanted, tracks, listens, &mut Shuffler::new(5), |_| {
        ControlFlow::Continue(true)
    })
    .into_iter()
    .map(|id| id.0)
    .collect()
}

#[test]
fn the_closest_come_first_by_artist_genre_and_decade() {
    let tracks = [
        track(1, "Camille", "Rock", 1994),
        track(2, "Autre", "", 0),
        // The artist and the decade (6), the genre and the decade (5), the
        // artist alone (4), the genre alone (3), the decade alone (2).
        track(3, "camille", "Jazz", 1999),
        track(4, "Zoé", "Pop; rock", 1990),
        track(5, "CAMILLE", "", 2010),
        track(6, "Yann", "ROCK", 1980),
        track(7, "Xavier", "Jazz", 1991),
    ];
    // Never the same artist twice in a row: Camille starts, then waits.
    assert_eq!(mix_of(&[1], &tracks, &[], &[1], 50), [4, 3, 6, 5, 7, 2]);
    assert_eq!(mix_of(&[1], &tracks, &[], &[1, 4], 2), [6, 3]);
    assert!(mix_of(&[1], &tracks, &[], &[1], 0).is_empty());
}

/// KAN-59: the first artist of several, and every genre, cut or not.
#[test]
fn a_mix_reads_every_genre_and_the_first_artist() {
    let mut index = Index::open_in_memory().unwrap();
    let mut track = crate::library::Track::bare(
        r"D:\Musique\a.flac".to_owned(),
        crate::library::FileStamp {
            size: 1,
            modified_ms: 1,
        },
    );
    let mut more = MoreNames::default();
    track.artist = more.read(NameField::Artist, ["A feat. B; C", "D"].into_iter());
    track.genre = more.read(NameField::Genre, ["Rock; Pop", "JAZZ"].into_iter());
    track.more = more;
    index
        .apply(&crate::library::index::Changes {
            insert: vec![track],
            ..Default::default()
        })
        .unwrap();
    let mixed = |featuring| mix_tracks(&index.conn, featuring, |_| true, &[]).unwrap();
    assert_eq!(mixed(true)[0].artist.as_deref(), Some("a"));
    assert_eq!(mixed(false)[0].artist.as_deref(), Some("a feat. b"));
    assert_eq!(mixed(true)[0].genres, ["rock", "pop", "jazz"]);
}

#[test]
fn an_artist_comes_twice_in_a_row_only_when_no_other_is_left() {
    let tracks: Vec<MixTrack> = (1..=4)
        .map(|id| track(id, "Seul", "Rock", 1990))
        .chain([track(5, "Un autre", "", 0)])
        .collect();
    let mix = mix_of(&[1], &tracks, &[], &[1], 50);
    assert_eq!(mix[0], 5);
    let mut rest = mix[1..].to_vec();
    rest.sort_unstable();
    assert_eq!(rest, [2, 3, 4]);

    // Those of no known artist are one artist, and bring no one.
    let tracks = [
        track(1, "", "", 0),
        track(2, "", "", 0),
        track(3, "", "", 0),
        track(4, "Quelqu'un", "", 0),
    ];
    assert_eq!(mix_of(&[1], &tracks, &[], &[1], 50)[0], 4);
}

#[test]
fn tracks_played_one_after_the_other_are_close() {
    const MINUTE: i64 = 60_000;
    let tracks: Vec<MixTrack> = (1..=6)
        .map(|id| track(id, &format!("Artiste {id}"), "", 0))
        .collect();
    let at = |minute: i64, id: i64| (minute * MINUTE, Some(TrackId(id)));
    let listens = [
        at(0, 2),
        at(4, 1),
        at(8, 3),
        // The same again, and half an hour later: not followed.
        at(12, 1),
        at(16, 1),
        at(47, 4),
        // A track gone from Kanade between the two.
        at(100, 1),
        (103 * MINUTE, None),
        at(106, 5),
    ];
    let times = followed(&ids(&[1]).into_iter().collect(), &listens);
    assert_eq!(
        times,
        HashMap::from([(TrackId(2), 1), (TrackId(3), 2)]),
        "{times:?}"
    );
    assert_eq!(mix_of(&[1], &tracks, &listens, &[1], 2), [3, 2]);

    // Three times are worth an artist and a decade, and no more.
    let often: Vec<Listened> = (0..20).map(|n| at(n, 1 + n % 2)).collect();
    let like = Likeness::of(&[&tracks[0]], &often);
    assert_eq!(like.score(&tracks[1]), MAX_FOLLOWED);
}

#[test]
fn started_from_an_album_the_rare_genre_does_not_count() {
    let mut tracks: Vec<MixTrack> = (1..=8)
        .map(|id| track(id, "Camille", "Rock", 1994))
        .collect();
    // One Jazz track, of the 1970s, among eight: less than one in four.
    tracks[7] = track(8, "Camille", "Jazz", 1975);
    tracks.extend([
        track(9, "Miles", "Jazz", 1975),
        track(10, "Zoé", "Rock", 1994),
    ]);
    let seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    assert_eq!(mix_of(&seeds, &tracks, &[], &seeds, 50), [10, 9]);
    // Half of them: it does.
    let like = Likeness::of(&[&tracks[0], &tracks[7]], &[]);
    assert_eq!(like.score(&tracks[8]), SAME_GENRE + SAME_DECADE);
    // The tracks without a genre do not weigh.
    let bare = track(20, "Camille", "", 0);
    let like = Likeness::of(&[&tracks[7], &bare, &bare, &bare, &bare, &bare], &[]);
    assert_eq!(like.score(&tracks[8]), SAME_GENRE + SAME_DECADE);
}

#[test]
fn only_what_plays_and_is_kept_is_taken() {
    let mut tracks: Vec<MixTrack> = (1..=9)
        .map(|id| track(id, &format!("Artiste {id}"), "Rock", 1994))
        .collect();
    tracks[1].plays = false;
    let wanted = Wanted {
        seeds: &[&tracks[0]],
        after: None,
        without: &ids(&[1]).into_iter().collect(),
        size: 50,
    };
    let taken = |most: usize| {
        let mut asked = 0;
        let mut taken = close_to(&wanted, &tracks, &[], &mut Shuffler::new(5), |t| {
            asked += 1;
            if asked > most {
                return ControlFlow::Break(());
            }
            ControlFlow::Continue(t.id.0 != 3)
        });
        taken.sort_unstable();
        taken
    };
    assert_eq!(taken(50), ids(&[4, 5, 6, 7, 8, 9]));
    assert!(taken(3).len() <= 3);
    assert!(taken(0).is_empty());
}

#[test]
fn another_mix_each_time() {
    let tracks: Vec<MixTrack> = (1..=40)
        .map(|id| track(id, &format!("Artiste {id}"), "Rock", 1994))
        .collect();
    let wanted = Wanted {
        seeds: &[&tracks[0]],
        after: None,
        without: &HashSet::new(),
        size: 40,
    };
    let drawn = |seed| {
        close_to(&wanted, &tracks, &[], &mut Shuffler::new(seed), |_| {
            ControlFlow::Continue(true)
        })
    };
    assert_eq!(drawn(3), drawn(3));
    assert_ne!(drawn(3), drawn(4));
}

mod in_a_library {
    use super::*;
    use crate::library::TooBroad;
    use crate::library::asf::tests::tagged_wma;
    use crate::library::scanner::Recorder;
    use crate::library::track::tests::tagged_copy;
    use crate::library::watcher::Timing;

    struct Setup {
        service: LibraryService,
        /// Last: Windows removes no folder whose files are still open.
        _dir: tempfile::TempDir,
    }

    /// A library of five files: MP3, FLAC, M4A, Ogg Vorbis and WMA, which
    /// the player does not read.
    fn setup() -> Setup {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        for file in ["tone.mp3", "tone.flac", "tone.m4a", "tone.ogg"] {
            tagged_copy(file, &music.join(file), file);
        }
        tagged_wma(&music.join("tone.wma"), "tone.wma");
        let data = dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        let service = LibraryService::with_timing(
            store::connect(opened.index, &data).unwrap(),
            Recorder::default(),
            TooBroad::default(),
            // A file removed stays in the index: not seen before the end.
            Timing {
                quiet: Duration::from_secs(3_600),
                max_wait: Duration::from_secs(3_600),
                ..Timing::default()
            },
        );
        service.add(&music).unwrap();
        service.wait_idle();
        Setup { service, _dir: dir }
    }

    impl Setup {
        fn id(&self, format: &str) -> TrackId {
            self.service
                .tracks()
                .unwrap()
                .into_iter()
                .find(|row| row.13 == format)
                .map(|row| TrackId(row.0))
                .unwrap()
        }
    }

    #[test]
    fn a_mix_starts_with_one_of_its_tracks_then_those_the_player_reads() {
        let s = setup();
        let (mp3, wma) = (s.id("MP3"), s.id("WMA"));
        let mix = s.service.mix(&[mp3]).unwrap();
        assert_eq!(mix.len(), 4);
        assert_eq!(mix[0], mp3);
        assert!(!mix.contains(&wma));
        // From a track the player does not read: those close to it.
        let mix = s.service.mix(&[wma]).unwrap();
        assert_eq!(mix.len(), 4);
        assert!(!mix.contains(&wma));
        // From both: the one that plays first.
        assert_eq!(s.service.mix(&[wma, mp3]).unwrap()[0], mp3);
        // Another player may read it.
        s.service
            .save_player_choice(&PlayerChoice::Default)
            .unwrap();
        assert_eq!(s.service.mix(&[wma]).unwrap().len(), 5);
        assert!(s.service.mix(&[TrackId(99)]).unwrap().is_empty());
        assert!(s.service.mix(&[]).unwrap().is_empty());
    }

    #[test]
    fn more_like_the_last_one_never_takes_those_of_the_queue() {
        let s = setup();
        let (mp3, flac) = (s.id("MP3"), s.id("FLAC"));
        let more = |queued: &[TrackId], size| s.service.more_like(mp3, queued, size, true).unwrap();
        let found = more(&[mp3, flac], 10);
        assert_eq!(found.len(), 2);
        assert!(!found.contains(&mp3) && !found.contains(&flac));
        assert_eq!(more(&[mp3], 2).len(), 2);
        // The whole library in the queue: nothing to add.
        assert!(more(&s.service.mix(&[mp3]).unwrap(), 10).is_empty());
        // A file played in passing is close to nothing.
        let passing = s.service.more_like(TrackId(-1), &[], 10, true).unwrap();
        assert!(passing.is_empty());

        // Added without being asked for, a file gone since is left out;
        // asked for, it is skipped as its turn comes, like any other.
        let path = s.service.track_paths(&[flac]).unwrap().remove(0);
        fs::remove_file(path).unwrap();
        assert!(!more(&[mp3], 10).contains(&flac));
        let asked = s.service.more_like(mp3, &[mp3], 10, false).unwrap();
        assert!(asked.contains(&flac));
    }

    #[test]
    fn the_tracks_of_a_library_offline_are_left_out() {
        let s = setup();
        let mp3 = s.id("MP3");
        let offline = crate::library::LastScan {
            outcome: ScanOutcome::Unavailable {
                message: "gone".into(),
            },
            ..Default::default()
        };
        s.service
            .index()
            .conn
            .execute(
                "UPDATE libraries SET last_scan = ?1",
                [serde_json::to_string(&offline).unwrap()],
            )
            .unwrap();
        assert!(s.service.mix(&[mp3]).unwrap().is_empty());
    }
}

/// The cost of a mix: 1,000 tracks in the tests, 50,000 and 100,000 listens
/// to measure, in release:
/// `$env:KANADE_MIX_ROWS=50000; cargo test --release --lib mix_cost -- --nocapture`.
#[test]
fn mix_cost() {
    let count: i64 = std::env::var("KANADE_MIX_ROWS").map_or(1_000, |n| n.parse().unwrap());
    let mut index = Index::open_in_memory().unwrap();
    let tracks = (0..count)
        .map(|i| {
            let mut track = crate::library::Track::bare(
                format!(r"D:\Musique\Artiste {}\{i}.flac", i % 900),
                crate::library::FileStamp {
                    size: 1,
                    modified_ms: 1,
                },
            );
            track.artist = Some(format!("Artiste Élégant {}", i % 900));
            track.genre =
                Some(["Jazz", "Rock; Pop", "Électro"][usize::try_from(i % 3).unwrap()].into());
            track.year = Some(1960 + u32::try_from(i % 60).unwrap());
            track
        })
        .collect();
    index
        .apply(&crate::library::index::Changes {
            insert: tracks,
            ..Default::default()
        })
        .unwrap();
    index
        .conn
        .execute(
            "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?1 * 2) \
             INSERT INTO listens (at_ms, track_id, title) \
             SELECT i * 200000, i % ?1 + 1, 'Titre' FROM n",
            [count],
        )
        .unwrap();
    let start = std::time::Instant::now();
    let (tracks, listens) = index.mixable().unwrap();
    let read = start.elapsed();
    let seed = &tracks[3];
    let wanted = Wanted {
        seeds: &[seed],
        after: Some(seed),
        without: &HashSet::from([seed.id]),
        size: MIX_SIZE,
    };
    let start = std::time::Instant::now();
    let mix = close_to(&wanted, &tracks, &listens, &mut shuffler(), |_| {
        ControlFlow::Continue(true)
    });
    let made = start.elapsed();
    assert_eq!(mix.len(), MIX_SIZE);
    println!(
        "{} tracks, {} listens: read in {read:?}, mixed in {made:?}",
        tracks.len(),
        listens.len()
    );
}
