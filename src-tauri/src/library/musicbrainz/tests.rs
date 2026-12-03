use serde_json::json;

use super::sample::{self, mbid};
use super::*;
use crate::online::{self, fake::FakeWeb};

fn terms(release: Option<String>) -> Terms {
    Terms {
        album: "Abbey Road".into(),
        artist: Some("The Beatles".into()),
        release,
    }
}

fn read(web: &FakeWeb, terms: &Terms) -> Result<Vec<Edition>, NetError> {
    tauri::async_runtime::block_on(editions(web, terms))
}

fn query(url: &Url, key: &str) -> Option<String> {
    url.query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
}

const SIDE: &[(&str, u64)] = &[("Come Together", 259_946), ("Something", 182_293)];

#[test]
fn a_search_reads_the_editions_of_the_first_two_groups() {
    let web = FakeWeb::default()
        .answer(
            "query=",
            &sample::search(&[(1, 100), (2, 100), (3, 200), (4, 300)]),
        )
        .answer(
            &format!("release-group={}", mbid(100)),
            &sample::browse(vec![
                sample::release(1, "Abbey Road", "The Beatles", &[SIDE, SIDE]),
                sample::release(2, "Abbey Road", "The Beatles", &[SIDE]),
            ]),
        )
        .answer(
            &format!("release-group={}", mbid(200)),
            &sample::browse(vec![sample::release(
                3,
                "Abbey Road",
                "The Beatles",
                &[SIDE],
            )]),
        );
    let found = read(&web, &terms(None)).unwrap();
    assert_eq!(
        found.iter().map(|e| e.id.clone()).collect::<Vec<_>>(),
        [mbid(1), mbid(2), mbid(3)]
    );
    let asked = web.asked();
    assert_eq!(asked.len(), 3, "the third group is not read");
    assert!(asked.iter().all(online::allowed), "{asked:?}");
    assert_eq!(
        query(&asked[0], "query").unwrap(),
        r#"release:"Abbey Road" AND artist:"The Beatles""#
    );
    assert_eq!(query(&asked[0], "fmt").unwrap(), "json");
    assert_eq!(query(&asked[1], "release-group").unwrap(), mbid(100));
    assert_eq!(
        query(&asked[1], "inc").unwrap(),
        "artist-credits recordings"
    );

    let first = &found[0];
    assert_eq!(first.group, mbid(100));
    assert_eq!(first.title, "Abbey Road");
    assert_eq!(first.artist, "The Beatles");
    assert_eq!(first.artist_id, Some(mbid(1)));
    assert_eq!(first.date.as_deref(), Some("1969-09-26"));
    assert_eq!(first.year(), Some(1969));
    assert_eq!(first.country.as_deref(), Some("GB"));
    assert_eq!(first.status.as_deref(), Some("Official"));
    assert_eq!(first.formats, ["CD"], "each format once");
    assert_eq!(first.track_count(), 4);
    let last = first.tracks().last().unwrap();
    assert_eq!((last.disc, last.number), (2, 2));
    assert_eq!(last.title, "Something");
    assert_eq!(last.artist, "The Beatles");
    assert_eq!(last.length_ms, Some(182_293));
    assert_eq!(last.id, Some(mbid(1101)));
    assert_eq!(last.recording, Some(mbid(1601)));
}

#[test]
fn an_album_without_its_artist_is_searched_by_its_title() {
    let web = FakeWeb::default().answer("query=", &sample::search(&[]));
    let alone = Terms {
        artist: None,
        ..terms(None)
    };
    assert_eq!(read(&web, &alone).unwrap(), []);
    assert_eq!(
        query(&web.asked()[0], "query").unwrap(),
        r#"release:"Abbey Road""#
    );
}

#[test]
fn the_release_the_files_name_gives_its_group_without_a_search() {
    let web = FakeWeb::default()
        .answer(&format!("release/{}", mbid(9)), &sample::lookup(9, 900))
        .answer(
            &format!("release-group={}", mbid(900)),
            &sample::browse(vec![sample::release(
                9,
                "Abbey Road",
                "The Beatles",
                &[SIDE],
            )]),
        );
    let found = read(&web, &terms(Some(mbid(9)))).unwrap();
    assert_eq!(found[0].id, mbid(9));
    let asked = web.asked();
    assert_eq!(asked.len(), 2);
    assert_eq!(asked[0].path(), format!("/ws/2/release/{}", mbid(9)));
    assert_eq!(query(&asked[0], "inc").unwrap(), "release-groups");
}

#[test]
fn a_release_gone_from_musicbrainz_is_searched_by_name() {
    let web = FakeWeb::default()
        .fail("release/", NetError::Status { code: 404 })
        .answer("query=", &sample::search(&[(1, 100)]))
        .answer("release-group=", &sample::browse(vec![]));
    assert_eq!(read(&web, &terms(Some(mbid(9)))).unwrap(), []);
    assert_eq!(web.asked().len(), 3);
}

#[test]
fn a_failure_is_said_as_it_is() {
    let offline = FakeWeb::default().fail("release/", NetError::Offline);
    assert_eq!(
        read(&offline, &terms(Some(mbid(9)))),
        Err(NetError::Offline)
    );
    let busy = FakeWeb::default().fail("query=", NetError::Status { code: 503 });
    assert_eq!(
        read(&busy, &terms(None)),
        Err(NetError::Status { code: 503 })
    );
    let browse = FakeWeb::default()
        .answer("query=", &sample::search(&[(1, 100)]))
        .fail("release-group=", NetError::TimedOut);
    assert_eq!(read(&browse, &terms(None)), Err(NetError::TimedOut));
}

#[test]
fn an_answer_that_is_not_json_is_a_bad_response() {
    let web = FakeWeb::default().raw("query=", b"<html>busy</html>");
    assert_eq!(read(&web, &terms(None)), Err(NetError::BadResponse));
}

#[test]
fn only_an_identifier_is_sent_as_one() {
    assert!(is_mbid(&mbid(9)));
    assert!(is_mbid("b84ee12a-09ef-421b-82de-0441a926375b"));
    for odd in [
        "",
        "../../../etc",
        "B84EE12A-09EF-421B-82DE-0441A926375B",
        "b84ee12a-09ef-421b-82de-0441a926375",
        "b84ee12a-09ef-421b-82de-0441a926375b-0",
        "b84ee12a09ef421b82de0441a926375b",
        "g84ee12a-09ef-421b-82de-0441a926375b",
        "b84ee12a-09ef-421b-82de-0441a926375b?inc=x",
    ] {
        assert!(!is_mbid(odd), "{odd}");
    }
    // A release named oddly by a file: never put in an address.
    let web = FakeWeb::default().answer("query=", &sample::search(&[]));
    read(&web, &terms(Some("../../ws/2/artist".into()))).unwrap();
    assert_eq!(web.asked().len(), 1);
    assert!(query(&web.asked()[0], "query").is_some());
}

#[test]
fn a_title_stays_one_phrase_of_the_query() {
    assert_eq!(quoted("Abbey Road"), r#""Abbey Road""#);
    assert_eq!(
        quoted(r#"He said "go" \o/ AND artist:x"#),
        r#""He said \"go\" \\o/ AND artist:x""#
    );
    assert_eq!(quoted("a\u{0}b\nc"), r#""abc""#);
}

#[test]
fn what_comes_back_is_bounded() {
    let long = format!("{}\u{7}", "é".repeat(MAX_TAG_CHARS + 10));
    let mut odd = sample::release(1, &long, "  ", &[SIDE]);
    odd["media"][0]["position"] = json!(0);
    odd["media"][0]["tracks"][0]["position"] = json!(99_999);
    odd["media"][0]["tracks"][0]["id"] = json!("not-an-id");
    odd["media"][0]["tracks"][0]["length"] = json!(null);
    odd["media"][0]["tracks"][1]["artist-credit"] = json!([]);
    odd["media"][0]["tracks"][1]["recording"] = json!(null);
    odd["media"][0]["format"] = json!(null);
    odd["date"] = json!("");
    let discs: Vec<&[(&str, u64)]> = vec![SIDE; MAX_DISCS + 5];
    let many_discs = sample::release(2, "Box", "Various Artists", &discs);
    let long_side: Vec<(&str, u64)> = vec![("Track", 1000); MAX_TRACKS + 5];
    let many_tracks = sample::release(3, "Long", "Various Artists", &[&long_side]);
    let mut no_id = sample::release(4, "No id", "X", &[SIDE]);
    no_id["id"] = json!("1234");
    let web = FakeWeb::default()
        .answer("query=", &sample::search(&[(1, 100), (2, 200)]))
        .answer(
            &format!("release-group={}", mbid(100)),
            &sample::browse(vec![odd, many_discs, many_tracks, no_id]),
        )
        .answer(
            &format!("release-group={}", mbid(200)),
            &sample::browse(
                (10..10 + u32::try_from(MAX_EDITIONS).unwrap())
                    .map(|n| sample::release(n, "Abbey Road", "The Beatles", &[SIDE]))
                    .collect(),
            ),
        );
    let found = read(&web, &terms(None)).unwrap();
    assert_eq!(found.len(), MAX_EDITIONS);
    let odd = &found[0];
    assert_eq!(odd.title.chars().count(), MAX_TAG_CHARS);
    assert!(!odd.title.contains('\u{7}'));
    assert_eq!(odd.artist, "", "a blank credit");
    assert_eq!(odd.date, None);
    assert_eq!(odd.year(), None);
    assert!(odd.formats.is_empty());
    assert_eq!(odd.discs[0].number, 1, "a disc 0 counted from its place");
    let first = &odd.discs[0].tracks[0];
    assert_eq!(first.number, 1, "a track 99999 counted from its place");
    assert_eq!(first.id, None);
    assert_eq!(first.length_ms, None);
    let second = &odd.discs[0].tracks[1];
    assert_eq!(second.artist, "", "the album's credit, blank too");
    assert_eq!(second.recording, None);
    assert_eq!(found[1].discs.len(), MAX_DISCS);
    assert_eq!(found[2].track_count(), MAX_TRACKS);
    assert_eq!(
        found[3].id,
        mbid(10),
        "a release without an identifier is left"
    );
}

#[test]
fn a_credit_reads_as_written_and_names_its_first_artist() {
    let credits = vec![
        Credit {
            name: Some("Daft Punk".into()),
            joinphrase: Some(" feat. ".into()),
            artist: Some(Id { id: Some(mbid(5)) }),
        },
        Credit {
            name: Some("Pharrell Williams".into()),
            joinphrase: None,
            artist: None,
        },
    ];
    assert_eq!(
        credit(credits),
        (
            Some("Daft Punk feat. Pharrell Williams".into()),
            Some(mbid(5))
        )
    );
    let mut track = sample::release(1, "Album", "The Band", &[SIDE]);
    track["media"][0]["tracks"][0]["artist-credit"] = json!([]);
    let edition = serde_json::from_value::<Release>(track)
        .unwrap()
        .edition(&mbid(100))
        .unwrap();
    assert_eq!(
        edition.discs[0].tracks[0].artist, "The Band",
        "a track without its own credit: the album's"
    );
}

#[test]
fn the_year_is_the_start_of_the_date() {
    let year = |date: Option<&str>| {
        Edition {
            id: String::new(),
            group: String::new(),
            title: String::new(),
            artist: String::new(),
            artist_id: None,
            date: date.map(str::to_owned),
            country: None,
            status: None,
            formats: vec![],
            discs: vec![],
            covers: 0,
        }
        .year()
    };
    assert_eq!(year(Some("2003-05-12")), Some(2003));
    assert_eq!(year(Some("2003")), Some(2003));
    for odd in [None, Some("20"), Some("0999"), Some("abcd-01")] {
        assert_eq!(year(odd), None, "{odd:?}");
    }
}

#[test]
fn the_images_of_cover_art_archive_are_counted_unless_hidden() {
    let covers = |art: serde_json::Value| {
        let mut release = sample::release(1, "Album", "The Band", &[SIDE]);
        release["cover-art-archive"] = art;
        serde_json::from_value::<Release>(release)
            .unwrap()
            .edition(&mbid(100))
            .unwrap()
            .covers
    };
    assert_eq!(
        covers(json!({ "artwork": true, "count": 3, "darkened": false })),
        3
    );
    assert_eq!(covers(json!({ "artwork": false, "count": 0 })), 0);
    assert_eq!(
        covers(json!({ "artwork": true, "count": 3, "darkened": true })),
        0,
        "hidden at a rights holder's request"
    );
    assert_eq!(covers(json!(null)), 0, "not said: none");
}
