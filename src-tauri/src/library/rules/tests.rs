use super::*;
use crate::library::index::{Changes, Index};
use crate::library::track::{FileStamp, Track};

const NOW: i64 = 1_800_000_000_000;

/// A track of the library 1, at its root, present, never played.
fn track(id: i64) -> RuleTrack {
    RuleTrack {
        id: TrackId(id),
        library: 1,
        folder: String::new(),
        file: format!("{id}.flac"),
        title: format!("Titre {id}"),
        artist: Some("Artiste".to_owned()),
        album_artist: None,
        album: Some("Album".to_owned()),
        disc: None,
        number: None,
        year: None,
        genre: None,
        format: "FLAC".to_owned(),
        duration_ms: Some(180_000),
        size: 30 * MEGABYTE,
        added_ms: Some(NOW - DAY_MS),
        favorite: false,
        rating: 0,
        lossless: Some(true),
        plays: 0,
        played_ms: None,
    }
}

/// A folder of any library, as a rule of Ongaku's says it.
fn anywhere(folder: &str) -> RuleFolder {
    RuleFolder {
        library: None,
        folder: folder.to_owned(),
    }
}

fn within(library: i64, folder: &str) -> RuleFolder {
    RuleFolder {
        library: Some(library),
        folder: folder.to_owned(),
    }
}

fn ids(list: &[TrackId]) -> Vec<i64> {
    list.iter().map(|t| t.0).collect()
}

/// The ids `rule` holds of `tracks`.
fn held(rule: &Rule, tracks: &[RuleTrack]) -> Vec<i64> {
    ids(&select(rule, tracks, NOW))
}

#[test]
fn a_rule_needs_a_condition_or_a_limit_and_sound_bounds() {
    let invalid = |problem| Err(LibraryError::InvalidRule { problem });
    assert_eq!(Rule::default().checked(), invalid(RuleProblem::Empty));
    let blank = Rule {
        genre: " \u{7} ".into(),
        formats: vec![" ".into()],
        ..Rule::default()
    };
    assert_eq!(blank.checked(), invalid(RuleProblem::Empty));
    let limited = Rule {
        limit: Some(Limit {
            unit: LimitUnit::Tracks,
            value: 50,
        }),
        ..Rule::default()
    };
    assert!(limited.checked().is_ok());
    for reversed in [
        Rule {
            year_from: 2000,
            year_to: 1990,
            ..Rule::default()
        },
        Rule {
            min_seconds: 300,
            max_seconds: 60,
            ..Rule::default()
        },
        Rule {
            min_plays: 3,
            max_plays: Some(1),
            ..Rule::default()
        },
    ] {
        assert_eq!(reversed.checked(), invalid(RuleProblem::Range));
    }
    // One bound alone is fine, and so are equal ones.
    for one in [
        Rule {
            year_from: 1990,
            ..Rule::default()
        },
        Rule {
            year_to: 1990,
            year_from: 1990,
            ..Rule::default()
        },
        Rule {
            max_plays: Some(0),
            ..Rule::default()
        },
    ] {
        assert!(one.checked().is_ok());
    }
    let stars = Rule {
        min_rating: 6,
        ..Rule::default()
    };
    assert_eq!(stars.checked(), invalid(RuleProblem::Rating));
    for value in [0, MAX_LIMIT + 1] {
        let limit = Rule {
            limit: Some(Limit {
                unit: LimitUnit::Minutes,
                value,
            }),
            ..Rule::default()
        };
        assert_eq!(limit.checked(), invalid(RuleProblem::Limit));
    }
}

#[test]
fn a_rule_is_kept_cleaned() {
    let rule = Rule {
        genre: "  Rock\n ".into(),
        artist: "x".repeat(MAX_TEXT_CHARS + 10),
        folders: vec![
            anywhere(r"\Rock//Années 80\ "),
            anywhere("rock/ANNÉES 80"),
            anywhere(r" \ "),
            within(1, "Rock/Années 80"),
            anywhere(&"x".repeat(MAX_FOLDER_CHARS + 10)),
        ],
        formats: vec!["FLAC".into(), "flac".into(), " MP3 ".into(), String::new()],
        ..Rule::default()
    }
    .checked()
    .unwrap();
    assert_eq!(rule.genre, "Rock");
    assert_eq!(rule.artist.chars().count(), MAX_TEXT_CHARS);
    // Each once in a library, as first typed; a blank one is none.
    assert_eq!(
        rule.folders,
        [
            anywhere("Rock/Années 80"),
            within(1, "Rock/Années 80"),
            anywhere(&"x".repeat(MAX_FOLDER_CHARS)),
        ]
    );
    assert_eq!(rule.formats, ["FLAC", "MP3"]);
    let many = Rule {
        formats: (0..40).map(|i| format!("F{i}")).collect(),
        ..Rule::default()
    }
    .checked()
    .unwrap();
    assert_eq!(many.formats.len(), MAX_FORMATS);
}

#[test]
fn a_rule_follows_a_hundred_folders_at_most() {
    let following = |count: usize| {
        Rule {
            folders: (0..count).map(|i| anywhere(&format!("D{i}"))).collect(),
            ..Rule::default()
        }
        .checked()
    };
    assert_eq!(following(MAX_FOLDERS).unwrap().folders.len(), MAX_FOLDERS);
    assert_eq!(
        following(MAX_FOLDERS + 1),
        Err(LibraryError::InvalidRule {
            problem: RuleProblem::Folders
        })
    );
    // Blank ones only: no condition left.
    let blank = Rule {
        folders: vec![within(1, " / ")],
        ..Rule::default()
    };
    assert_eq!(
        blank.checked(),
        Err(LibraryError::InvalidRule {
            problem: RuleProblem::Empty
        })
    );
}

#[test]
fn reads_the_single_folder_of_ongaku_and_of_the_rules_kept_before() {
    let before: Rule = serde_json::from_str(r#"{"library":2,"folder":"Rock/Live"}"#).unwrap();
    assert_eq!(
        before,
        Rule {
            library: Some(2),
            folders: vec![anywhere("Rock/Live")],
            ..Rule::default()
        }
    );
    let json = r#"{"library":2,"folders":[{"folder":"Rock/Live"}],"order":"library"}"#;
    assert_eq!(serde_json::to_string(&before).unwrap(), json);
    let several: Rule = serde_json::from_str(
        r#"{"folders":[{"library":1,"folder":"A"},{"folder":"B"}],"order":"folder"}"#,
    )
    .unwrap();
    assert_eq!(
        several,
        Rule {
            folders: vec![within(1, "A"), anywhere("B")],
            order: Order::Folder,
            ..Rule::default()
        }
    );
    assert!(serde_json::from_str::<Rule>(r#"{"folder":3}"#).is_err());
}

#[test]
fn reads_ongakus_words_and_writes_only_what_is_set() {
    // A rule of Ongaku's backup: zero and empty are no condition.
    let rule: Rule = serde_json::from_str(
        r#"{"name":"Rock 90","genre":"Rock","yearFrom":1990,"yearTo":1999,
            "minSeconds":0,"maxSeconds":0,"folder":""}"#,
    )
    .unwrap();
    assert_eq!(
        rule,
        Rule {
            genre: "Rock".into(),
            year_from: 1990,
            year_to: 1999,
            ..Rule::default()
        }
    );
    assert_eq!(
        serde_json::to_string(&rule).unwrap(),
        r#"{"genre":"Rock","yearFrom":1990,"yearTo":1999,"order":"library"}"#
    );
    let full = Rule {
        max_plays: Some(0),
        lossless: Some(false),
        limit: Some(Limit {
            unit: LimitUnit::Megabytes,
            value: 1024,
        }),
        order: Order::Random,
        seed: 7,
        ..Rule::default()
    };
    let json = serde_json::to_string(&full).unwrap();
    assert_eq!(
        json,
        r#"{"lossless":false,"maxPlays":0,"order":"random","limit":{"unit":"megabytes","value":1024},"seed":7}"#
    );
    assert_eq!(serde_json::from_str::<Rule>(&json).unwrap(), full);
}

#[test]
fn folds_case_and_accents_as_the_interface_searches() {
    assert_eq!(fold("  Beyoncé "), "beyonce");
    assert_eq!(fold("ÉLODIE Frégé"), "elodie frege");
    assert_eq!(fold("Straße"), "straße");
    assert_eq!(fold("AC/DC"), "ac/dc");
    assert_eq!(fold("Ångström"), fold("angstrom"));
}

#[test]
fn cuts_the_guests_as_ongaku_and_the_interface_do() {
    assert_eq!(
        split_featuring("Ke$ha feat. 3OH!3"),
        ("Ke$ha", Some("3OH!3"))
    );
    assert_eq!(
        split_featuring("Ke$ha (ft. Pitbull)"),
        ("Ke$ha", Some("Pitbull"))
    );
    assert_eq!(
        split_featuring("Ke$ha Featuring Iggy"),
        ("Ke$ha", Some("Iggy"))
    );
    assert_eq!(
        split_featuring("Ke$ha [feat Lil Wayne]"),
        ("Ke$ha", Some("Lil Wayne"))
    );
    assert_eq!(split_featuring(" A ft. B "), ("A", Some("B")));
    assert_eq!(split_featuring("A  FEAT.  B"), ("A", Some("B")));
    for name in [
        "Feather Lane",
        "Swift Featherweight",
        "Simon & Garfunkel",
        "Earth, Wind & Fire",
        "A feat.B",
        "Æon ftw x",
    ] {
        assert_eq!(split_featuring(name), (name, None));
    }
    // Nothing before it: the whole name; nothing after it: no guest.
    assert_eq!(split_featuring(" feat. B"), ("feat. B", None));
    assert_eq!(split_featuring("A (feat. )"), ("A", None));
    assert_eq!(split_featuring("A feat. B))"), ("A", Some("B)")));
}

#[test]
fn a_genre_is_one_of_the_tracks_whole_without_case() {
    let mut tracks: Vec<RuleTrack> = (1..=5).map(track).collect();
    tracks[0].genre = Some("Rock".into());
    tracks[1].genre = Some("Pop; ROCK".into());
    tracks[2].genre = Some("Rockabilly".into());
    tracks[3].genre = Some("Pop\0rock ".into());
    let rule = Rule {
        genre: "rock".into(),
        ..Rule::default()
    };
    assert_eq!(held(&rule, &tracks), [1, 2, 4]);
    // Accents count, as in Ongaku.
    tracks[4].genre = Some("Électro".into());
    let electro = Rule {
        genre: "electro".into(),
        ..Rule::default()
    };
    assert!(held(&electro, &tracks).is_empty());
}

#[test]
fn years_and_durations_are_bounds_both_included() {
    let mut tracks: Vec<RuleTrack> = (1..=5).map(track).collect();
    for (t, year) in tracks
        .iter_mut()
        .zip([Some(1989), Some(1990), Some(1999), Some(0), None])
    {
        t.year = year;
    }
    let nineties = Rule {
        year_from: 1990,
        year_to: 1999,
        ..Rule::default()
    };
    assert_eq!(held(&nineties, &tracks), [2, 3]);
    let since = Rule {
        year_from: 1990,
        ..Rule::default()
    };
    assert_eq!(held(&since, &tracks), [2, 3]);
    let until = Rule {
        year_to: 1990,
        ..Rule::default()
    };
    // An unknown year (0 or none) meets no bound.
    assert_eq!(held(&until, &tracks), [1, 2]);

    for (t, ms) in tracks.iter_mut().zip([
        Some(59_999),
        Some(60_000),
        Some(120_999),
        Some(121_000),
        None,
    ]) {
        t.duration_ms = ms;
    }
    let minutes = Rule {
        min_seconds: 60,
        max_seconds: 120,
        ..Rule::default()
    };
    // Whole seconds: 120.999 s is 120 s.
    assert_eq!(held(&minutes, &tracks), [2, 3]);
    let longer = Rule {
        min_seconds: 121,
        ..Rule::default()
    };
    assert_eq!(held(&longer, &tracks), [4]);
}

#[test]
fn an_artist_is_the_tracks_the_albums_or_a_guest() {
    let mut tracks: Vec<RuleTrack> = (1..=5).map(track).collect();
    tracks[0].artist = Some("Beyoncé".into());
    tracks[1].artist = Some("Jay-Z feat. BEYONCE".into());
    tracks[2].artist = Some("Destiny's Child".into());
    tracks[2].album_artist = Some("Beyonce".into());
    tracks[3].artist = Some("Beyoncé & Jay-Z".into());
    tracks[4].artist = None;
    let rule = Rule {
        artist: "beyonce".into(),
        ..Rule::default()
    };
    // In the library's order: by artist, the album's first.
    assert_eq!(held(&rule, &tracks), [1, 3, 2]);
    let main = Rule {
        artist: "Jay-Z".into(),
        ..Rule::default()
    };
    assert_eq!(held(&main, &tracks), [2]);
}

/// KAN-59: one of the artists joined by « ; », guests included.
#[test]
fn an_artist_is_one_of_several() {
    let mut tracks: Vec<RuleTrack> = (1..=3).map(track).collect();
    tracks[0].artist = Some("Sum 41; Nelly feat. Kelly; Ja Rule".into());
    tracks[1].album_artist = Some("Nelly;".into());
    tracks[2].artist = Some("Nelly Furtado".into());
    let by = |artist: &str| {
        let rule = Rule {
            artist: artist.into(),
            ..Rule::default()
        };
        held(&rule, &tracks)
    };
    assert_eq!(by("nelly"), [2, 1]);
    assert_eq!(by("KELLY"), [1]);
    assert_eq!(by("Ja Rule"), [1]);
    assert_eq!(by("Sum 41; Nelly feat. Kelly; Ja Rule"), [1]);
    assert_eq!(by("Rule"), [0; 0]);
}

#[test]
fn formats_lossless_and_library() {
    let mut tracks: Vec<RuleTrack> = (1..=4).map(track).collect();
    tracks[1].format = "MP3".into();
    tracks[1].lossless = Some(false);
    tracks[2].format = "WMA".into();
    tracks[2].lossless = None;
    tracks[3].library = 2;
    let formats = Rule {
        formats: vec!["mp3".into(), "WMA".into()],
        ..Rule::default()
    };
    assert_eq!(held(&formats, &tracks), [2, 3]);
    let lossless = Rule {
        lossless: Some(true),
        ..Rule::default()
    };
    assert_eq!(held(&lossless, &tracks), [1, 4]);
    // Unknown is neither.
    let lossy = Rule {
        lossless: Some(false),
        ..Rule::default()
    };
    assert_eq!(held(&lossy, &tracks), [2]);
    let library = Rule {
        library: Some(2),
        ..Rule::default()
    };
    assert_eq!(held(&library, &tracks), [4]);
}

#[test]
fn a_folder_holds_its_subfolders_not_its_namesakes() {
    let mut tracks: Vec<RuleTrack> = (1..=5).map(track).collect();
    tracks[0].folder = "rock".into();
    tracks[1].folder = r"rock\années 80".into();
    tracks[2].folder = "rockabilly".into();
    tracks[3].folder = r"pop\rock".into();
    tracks[4].folder = "rock".into();
    tracks[4].library = 2;
    let rule = Rule {
        folders: vec![anywhere("/Rock/")],
        ..Rule::default()
    };
    assert_eq!(held(&rule, &tracks), [1, 2, 5]);
    let deeper = Rule {
        folders: vec![anywhere(r"ROCK\Années 80")],
        ..Rule::default()
    };
    assert_eq!(held(&deeper, &tracks), [2]);
    let in_library = Rule {
        folders: vec![anywhere("rock")],
        library: Some(1),
        ..Rule::default()
    };
    assert_eq!(held(&in_library, &tracks), [1, 2]);
    // Each folder in its own library: not the other's of the same name.
    let following = |folders: Vec<RuleFolder>| Rule {
        folders,
        ..Rule::default()
    };
    assert_eq!(held(&following(vec![within(2, "Rock")]), &tracks), [5]);
    let both = following(vec![within(2, "Rock"), within(1, "Pop")]);
    assert_eq!(held(&both, &tracks), [4, 5]);
    assert!(held(&following(vec![within(3, "Rock")]), &tracks).is_empty());
}

#[test]
fn the_folders_order_is_the_one_the_folders_view_plays() {
    let at = |id: i64, library: i64, folder: &str, file: &str| RuleTrack {
        library,
        folder: folder.to_owned(),
        file: file.to_owned(),
        ..track(id)
    };
    let tracks = [
        at(1, 1, r"rock\disque 10", "01.flac"),
        at(2, 1, r"rock\disque 2", "10 - z.flac"),
        at(3, 1, r"rock\disque 2", "9 - a.flac"),
        at(4, 1, "rock", "zz.flac"),
        at(5, 1, r"rock\disque 2\bonus", "1.flac"),
        at(6, 1, "jazz", "b.flac"),
        at(7, 1, r"rock\été", "1.flac"),
        at(8, 1, r"rock\ete", "2.flac"),
        at(9, 1, r"rock\été", "3.flac"),
        at(10, 2, "rock", "a.flac"),
    ];
    let rule = |folders: Vec<RuleFolder>| Rule {
        folders,
        order: Order::Folder,
        ..Rule::default()
    };
    // Its own files, then each folder's, numbers counted; « ete » and
    // « été » sort alike without being mixed.
    let rock = rule(vec![within(1, "Rock")]);
    assert_eq!(held(&rock, &tracks), [4, 3, 2, 5, 1, 8, 7, 9]);
    // Several folders: in the rule's order, a track with the first that
    // holds it.
    let several = rule(vec![
        within(1, "Rock/Disque 2"),
        within(1, "Jazz"),
        anywhere("Rock"),
    ]);
    assert_eq!(held(&several, &tracks), [3, 2, 5, 6, 4, 1, 8, 7, 9, 10]);
    // Without a folder: library by library.
    let all = Rule {
        artist: "Artiste".into(),
        ..rule(Vec::new())
    };
    assert_eq!(held(&all, &tracks), [6, 4, 3, 2, 5, 1, 8, 7, 9, 10]);
}

#[test]
fn names_sort_as_the_interfaces_collator_sorts_them() {
    // Sorted by `Intl.Collator("fr", { numeric: true, sensitivity: "base" })`,
    // the interface's (tracks.ts).
    let sorted = [
        "_intro", "- intro", "(live)", "[bonus]", "#1", "0", "1", "02", "3.mp3", "10", "010 b",
        "a", "a b", "a_b", "a-b", "a1", "a2", "a10", "ab", "æon", "été", "ODE", "œuvre", "of", "ß",
        "st", "z", "Ж",
    ];
    let mut names = sorted;
    names.reverse();
    names.sort_by_key(|name| natural_key(name));
    assert_eq!(names, sorted);
    for same in [("02", "2"), ("Été", "ete"), ("œ", "OE")] {
        assert_eq!(natural_key(same.0), natural_key(same.1), "{same:?}");
    }
}

#[test]
fn ratings_plays_and_tracks_added_lately() {
    let mut tracks: Vec<RuleTrack> = (1..=5).map(track).collect();
    for (t, (rating, plays)) in tracks
        .iter_mut()
        .zip([(0, 0), (3, 1), (4, 2), (5, 10), (2, 0)])
    {
        t.rating = rating;
        t.plays = plays;
    }
    let rated = Rule {
        min_rating: 4,
        ..Rule::default()
    };
    assert_eq!(held(&rated, &tracks), [3, 4]);
    let never = Rule {
        max_plays: Some(0),
        ..Rule::default()
    };
    assert_eq!(held(&never, &tracks), [1, 5]);
    let some = Rule {
        min_plays: 1,
        max_plays: Some(2),
        ..Rule::default()
    };
    assert_eq!(held(&some, &tracks), [2, 3]);

    tracks[0].added_ms = Some(NOW - 30 * DAY_MS);
    tracks[1].added_ms = Some(NOW - 30 * DAY_MS - 1);
    tracks[2].added_ms = None;
    let lately = Rule {
        added_days: 30,
        ..Rule::default()
    };
    assert_eq!(held(&lately, &tracks), [1, 4, 5]);
}

#[test]
fn conditions_all_hold_together() {
    let mut tracks: Vec<RuleTrack> = (1..=3).map(track).collect();
    tracks[0].genre = Some("Jazz".into());
    tracks[0].year = Some(1959);
    tracks[1].genre = Some("Jazz".into());
    tracks[1].year = Some(1972);
    tracks[2].year = Some(1959);
    let rule = Rule {
        genre: "Jazz".into(),
        year_from: 1950,
        year_to: 1959,
        ..Rule::default()
    };
    assert_eq!(held(&rule, &tracks), [1]);
}

#[test]
fn orders_by_library_added_rating_or_at_random() {
    let mut tracks: Vec<RuleTrack> = (1..=6).map(track).collect();
    let set = |t: &mut RuleTrack, artist: &str, album: &str, disc, number, title: &str| {
        t.artist = Some(artist.into());
        t.album = Some(album.into());
        t.disc = disc;
        t.number = number;
        t.title = title.into();
    };
    set(&mut tracks[0], "Zaz", "Recto", None, Some(1), "Un");
    set(&mut tracks[1], "Ébène", "B", Some(2), Some(1), "Deux");
    set(&mut tracks[2], "ebene", "a", None, None, "Trois");
    set(&mut tracks[3], "Ébène", "B", Some(1), Some(2), "Quatre");
    set(&mut tracks[4], "Ébène", "B", Some(1), Some(1), "Cinq");
    set(&mut tracks[5], "Autre", "Compil", None, Some(3), "Six");
    // The album's artist comes first: a compilation stays together.
    tracks[5].album_artist = Some("Zaz".into());
    let all = Rule {
        limit: Some(Limit {
            unit: LimitUnit::Tracks,
            value: 100,
        }),
        ..Rule::default()
    };
    assert_eq!(held(&all, &tracks), [3, 5, 4, 2, 6, 1]);

    for (t, added) in tracks.iter_mut().zip([5, 3, 9, 1, 3, 7]) {
        t.added_ms = Some(added);
    }
    tracks[1].title = "Bis".into();
    let added = Rule {
        order: Order::Added,
        ..all.clone()
    };
    // The newest first; same day, by title.
    assert_eq!(held(&added, &tracks), [3, 6, 1, 2, 5, 4]);

    for (t, (rating, plays)) in
        tracks
            .iter_mut()
            .zip([(5, 1), (5, 4), (0, 9), (3, 0), (3, 0), (4, 2)])
    {
        t.rating = rating;
        t.plays = plays;
    }
    let rating = Rule {
        order: Order::Rating,
        ..all.clone()
    };
    assert_eq!(held(&rating, &tracks), [2, 1, 6, 5, 4, 3]);

    let random = Rule {
        order: Order::Random,
        seed: 1,
        ..all
    };
    let drawn = held(&random, &tracks);
    let mut sorted = drawn.clone();
    sorted.sort_unstable();
    assert_eq!(sorted, [1, 2, 3, 4, 5, 6]);
    // The same until another seed: a track added keeps the others' order.
    assert_eq!(held(&random, &tracks), drawn);
    tracks.push(track(7));
    let again: Vec<i64> = held(&random, &tracks)
        .into_iter()
        .filter(|id| *id != 7)
        .collect();
    assert_eq!(again, drawn);
    let draws: std::collections::HashSet<Vec<i64>> = (2..12)
        .map(|seed| {
            held(
                &Rule {
                    seed,
                    ..random.clone()
                },
                &tracks,
            )
        })
        .collect();
    assert!(draws.len() > 5, "{draws:?}");
}

#[test]
fn a_limit_stops_at_the_first_track_beyond_it() {
    let mut tracks: Vec<RuleTrack> = (1..=5).map(track).collect();
    for (t, (minutes, megabytes)) in
        tracks
            .iter_mut()
            .zip([(50, 400), (40, 300), (40, 300), (10, 100), (1, 1)])
    {
        t.duration_ms = Some(minutes * 60_000);
        t.size = megabytes * MEGABYTE;
    }
    tracks[3].duration_ms = None;
    let limit = |unit, value| Rule {
        limit: Some(Limit { unit, value }),
        ..Rule::default()
    };
    assert_eq!(held(&limit(LimitUnit::Tracks, 2), &tracks), [1, 2]);
    assert_eq!(
        held(&limit(LimitUnit::Tracks, 50), &tracks),
        [1, 2, 3, 4, 5]
    );
    // Two hours: 50 + 40 min, the next 40 would go beyond.
    assert_eq!(held(&limit(LimitUnit::Minutes, 120), &tracks), [1, 2]);
    // A track of no known duration weighs nothing.
    assert_eq!(held(&limit(LimitUnit::Minutes, 130), &tracks), [1, 2, 3, 4]);
    assert_eq!(
        held(&limit(LimitUnit::Minutes, 131), &tracks),
        [1, 2, 3, 4, 5]
    );
    // One gigabyte: 400 + 300 + 300 Mo.
    assert_eq!(held(&limit(LimitUnit::Megabytes, 1024), &tracks), [1, 2, 3]);
    assert!(held(&limit(LimitUnit::Megabytes, 100), &tracks).is_empty());
}

#[test]
fn the_automatic_playlists_are_ongakus() {
    let mut tracks: Vec<RuleTrack> = (1..=6).map(track).collect();
    let plays = [
        (0, None),
        (5, Some(NOW - 2 * DAY_MS)),
        (5, Some(NOW - DAY_MS)),
        (1, Some(NOW - 40 * DAY_MS)),
        (1, Some(NOW - 50 * DAY_MS)),
        (0, None),
    ];
    for (t, (count, last)) in tracks.iter_mut().zip(plays) {
        t.plays = count;
        t.played_ms = last;
    }
    for (t, added) in tracks
        .iter_mut()
        .zip([Some(6), Some(2), None, Some(9), Some(4), Some(6)])
    {
        t.added_ms = added;
    }
    tracks[0].title = "Zèbre".into();
    tracks[5].title = "abricot".into();
    let auto = |tracks: &[RuleTrack], kind, size| ids(&automatic(kind, tracks, size, NOW));
    // The newest added first, ties by title; an unknown date is left out.
    assert_eq!(auto(&tracks, AutoKind::Recent, 10), [4, 6, 1, 5, 2]);
    assert_eq!(auto(&tracks, AutoKind::Recent, 2), [4, 6]);
    assert_eq!(auto(&tracks, AutoKind::Top, 10), [3, 2, 4, 5]);
    assert_eq!(auto(&tracks, AutoKind::RecentlyPlayed, 3), [3, 2, 4]);
    assert_eq!(auto(&tracks, AutoKind::NeverPlayed, 10), [6, 1]);
    assert_eq!(auto(&tracks, AutoKind::LeastPlayed, 10), [5, 4, 2, 3]);
    assert!(auto(&tracks, AutoKind::Top, 0).is_empty());

    for i in [0, 1, 3, 4] {
        tracks[i].favorite = true;
    }
    // Favourites not played for 30 days, never played first.
    assert_eq!(auto(&tracks, AutoKind::Rediscover, 10), [1, 5, 4]);

    for (t, rating) in tracks.iter_mut().zip([4, 0, 5, 4, 0, 4]) {
        t.rating = rating;
    }
    // The best rated, then the most played, then by title.
    assert_eq!(auto(&tracks, AutoKind::BestRated, 10), [3, 4, 6, 1]);
    assert_eq!(auto(&tracks, AutoKind::BestRated, 2), [3, 4]);
}

#[test]
fn the_names_of_the_automatic_playlists_are_ongakus() {
    let names: Vec<String> = AUTO_KINDS.iter().map(|k| k.name(50)).collect();
    assert_eq!(
        names,
        [
            "Ajouts récents",
            "Top 50",
            "Écoutés récemment",
            "Jamais écoutés",
            "Les moins écoutés",
            "Redécouvertes",
            "Mieux notés",
        ]
    );
    assert_eq!(AutoKind::Top.name(200), "Top 200");
}

#[test]
fn rules_see_the_tracks_present_under_a_library() {
    let mut index = Index::open_in_memory().unwrap();
    index
        .conn
        .execute_batch(
            r"INSERT INTO libraries (name, root, root_key, added_ms)
              VALUES ('Musique', 'D:\Musique', 'd:\musique', 1),
                     ('Autre', 'E:\', 'e:\', 1);",
        )
        .unwrap();
    let paths = [
        r"D:\Musique\Rock\Années 80\a.flac",
        r"D:\Musique\b.mp3",
        r"D:\Musique\gone.flac",
        r"D:\Musique\Exclu\c.flac",
        r"F:\Ailleurs\d.flac",
        r"E:\Jazz\e.m4a",
        r"D:\MusiqueBis\f.flac",
    ];
    let tracks = paths
        .iter()
        .map(|path| {
            let mut track = Track::bare(
                (*path).to_owned(),
                FileStamp {
                    size: 1,
                    modified_ms: 1,
                },
            );
            track.title = Some("Titre".into());
            track
        })
        .collect();
    index
        .apply(&Changes {
            insert: tracks,
            ..Changes::default()
        })
        .unwrap();
    index
        .conn
        .execute_batch(
            r"UPDATE tracks SET status = 'missing' WHERE path LIKE '%gone%';
              UPDATE tracks SET excluded_ms = 1 WHERE path LIKE '%Exclu%';
              UPDATE tracks SET title = NULL, format = 'MP3' WHERE path LIKE '%b.mp3';
              UPDATE tracks SET format = 'MP4', bitrate_kbps = 900 WHERE path LIKE '%e.m4a';
              UPDATE tracks SET lossless = 0, rating = 4, favorite = 1, plays = 3,
                  played_ms = 9 WHERE path LIKE '%a.flac';",
        )
        .unwrap();
    let mut seen = rule_tracks(&index.conn).unwrap();
    seen.sort_by_key(|t| t.folder.clone());
    let files: Vec<&str> = seen.iter().map(|t| t.file.as_str()).collect();
    assert_eq!(files, ["b.mp3", "e.m4a", "a.flac"]);
    let short: Vec<(i64, &str, &str, Option<bool>)> = seen
        .iter()
        .map(|t| (t.library, t.folder.as_str(), t.title.as_str(), t.lossless))
        .collect();
    assert_eq!(
        short,
        [
            (1, "", "b", Some(false)),
            (2, "jazz", "Titre", Some(true)),
            (1, r"rock\années 80", "Titre", Some(false)),
        ]
    );
    let a = &seen[2];
    assert_eq!(
        (a.rating, a.favorite, a.plays, a.played_ms),
        (4, true, 3, Some(9))
    );
}
