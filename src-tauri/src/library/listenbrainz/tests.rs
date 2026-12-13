use serde_json::{Value, json};

use super::*;
use crate::library::index::Changes;
use crate::library::track::{FileStamp, Track};
use crate::online::fake::FakeWeb;

const NOW: i64 = 1_765_600_000_000;

fn waiting(artist: &str, title: &str, album: Option<&str>) -> Waiting {
    Waiting {
        row: 1,
        at_ms: NOW,
        artist: artist.to_owned(),
        title: title.to_owned(),
        album: album.map(str::to_owned),
    }
}

/// An index with two tracks, and their ids.
fn index() -> (Index, TrackId, TrackId) {
    let mut index = Index::open_in_memory().unwrap();
    let tracks = ["Un", "Deux"]
        .iter()
        .map(|title| {
            let stamp = FileStamp {
                size: 1,
                modified_ms: 1,
            };
            let mut track = Track::bare(format!(r"D:\Musique\{title}.flac"), stamp);
            track.title = Some((*title).to_owned());
            track.artist = Some("Artiste".to_owned());
            track
        })
        .collect();
    index
        .apply(&Changes {
            insert: tracks,
            ..Changes::default()
        })
        .unwrap();
    (index, TrackId(1), TrackId(2))
}

fn ways(index: &Index) -> Vec<Option<i64>> {
    index
        .conn
        .prepare("SELECT sending FROM listens ORDER BY rowid")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn a_token_is_what_can_go_in_a_header_and_is_never_printed() {
    let token = Token::read("  6F9A2c01-aaaa-bbbb-cccc-0123456789ab\r\n").unwrap();
    assert_eq!(token.secret(), "6F9A2c01-aaaa-bbbb-cccc-0123456789ab");
    assert_eq!(format!("{token:?}"), "Token(…)");
    for text in ["", "   ", "deux mots", "a\nb", "é", &"a".repeat(101)] {
        assert!(Token::read(text).is_none(), "{text:?}");
    }
}

#[test]
fn a_listen_is_its_artist_title_album_and_start_and_nothing_else() {
    let sent = waiting(" Daft Punk ", "One\u{0} More Time", Some("Discovery"))
        .payload()
        .unwrap();
    assert_eq!(
        sent,
        json!({
            // Counted 30 s after it started.
            "listened_at": NOW / 1_000 - 30,
            "track_metadata": {
                "artist_name": "Daft Punk",
                "track_name": "One More Time",
                "release_name": "Discovery",
                "additional_info": {
                    "media_player": "Kanade",
                    "submission_client": "Kanade",
                    "submission_client_version": env!("CARGO_PKG_VERSION"),
                },
            },
        })
    );
    // Without an album, its key is left out, not empty.
    for album in [None, Some(" ")] {
        let sent = waiting("A", "B", album).payload().unwrap();
        assert_eq!(sent["track_metadata"].get("release_name"), None);
    }
    // ListenBrainz takes none without a title or an artist.
    assert_eq!(waiting("", "B", None).payload(), None);
    assert_eq!(waiting("A", "\u{1}", None).payload(), None);
}

#[test]
fn a_request_says_one_listen_or_many() {
    let read = |body: &[u8]| serde_json::from_slice::<Value>(body).unwrap();
    let one = json!({ "listened_at": 1 });
    assert_eq!(
        read(&body(std::slice::from_ref(&one))),
        json!({ "listen_type": "single", "payload": [one] })
    );
    assert_eq!(
        read(&body(&[one.clone(), one.clone()])),
        json!({ "listen_type": "import", "payload": [one, one] })
    );
}

#[test]
fn a_listen_weighs_what_listenbrainz_takes() {
    // Its documentation: 10,240 bytes a listen, 1,000 listens and
    // 10,240,000 bytes a request at most.
    for odd in ["🎵", "\"", "\\", "é"] {
        let long = odd.repeat(1_024);
        let listen = waiting(&long, &long, Some(&long)).payload().unwrap();
        assert!(listen.to_string().len() < 10_240, "{odd}");
    }
    const { assert!(BATCH <= 1_000) };
}

#[test]
fn the_token_s_account_is_asked_of_listenbrainz() {
    let token = Token::read("a-token").unwrap();
    let asked = |web: &FakeWeb| tauri::async_runtime::block_on(account_of(web, &token));
    let web = FakeWeb::default().answer(
        "api.listenbrainz.org/1/validate-token",
        &json!({ "code": 200, "valid": true, "user_name": "melomane" }),
    );
    assert_eq!(asked(&web), Ok(Some("melomane".to_owned())));
    // A GET, the token in its header only.
    assert_eq!(web.sent(), [("a-token".to_owned(), Value::Null)]);
    assert_eq!(web.asked()[0].query(), None);

    let no_one = json!({ "code": 200, "valid": false, "message": "Token invalid." });
    for web in [
        FakeWeb::default().answer("validate-token", &no_one),
        FakeWeb::default().fail("validate-token", NetError::Status { code: 401 }),
        FakeWeb::default().fail("validate-token", NetError::Status { code: 400 }),
    ] {
        assert_eq!(asked(&web), Ok(None));
    }
    for (web, error) in [
        (
            FakeWeb::default().raw("validate-token", b"<html>"),
            NetError::BadResponse,
        ),
        (
            FakeWeb::default().fail("validate-token", NetError::Offline),
            NetError::Offline,
        ),
    ] {
        assert_eq!(asked(&web), Err(error));
    }
}

#[test]
fn a_listen_waits_once_heard_enough_and_only_while_the_sending_is_on() {
    let (mut index, one, two) = index();
    // Off: kept here.
    index.record_play(one, NOW).unwrap();
    assert_eq!(ways(&index), [Some(way::SHORT)]);
    index.heard_half(one).unwrap();
    assert_eq!(ways(&index), [None]);

    index.connect_listenbrainz("melomane").unwrap();
    assert_eq!(
        index.listenbrainz_account().unwrap(),
        Account {
            user: "melomane".to_owned(),
            connected: true,
            on: true
        }
    );
    // Only the last playback of the track, and only once it counted.
    index.record_play(one, NOW + 1_000).unwrap();
    index.record_play(two, NOW + 2_000).unwrap();
    index.heard_half(one).unwrap();
    assert_eq!(
        ways(&index),
        [None, Some(way::WAITING), Some(way::SHORT)],
        "« Deux » was skipped before its half"
    );
    index.turn_listenbrainz(false).unwrap();
    index.heard_half(two).unwrap();
    assert_eq!(ways(&index), [None, Some(way::WAITING), None]);
    assert_eq!(
        index.listens_on_their_way().unwrap(),
        Ways {
            waiting: 1,
            history: 2,
            ..Ways::default()
        }
    );
    // Said twice, or of a track gone: nothing.
    index.heard_half(two).unwrap();
    index.heard_half(TrackId(99)).unwrap();
    assert_eq!(ways(&index), [None, Some(way::WAITING), None]);
}

#[test]
fn the_history_waits_only_when_asked_and_without_what_cannot_go() {
    let (mut index, one, _) = index();
    index.record_play(one, NOW + 5_000).unwrap();
    index
        .conn
        .execute_batch(
            "INSERT INTO listens (at_ms, title, artist, album_artist, album) VALUES
                 (2000, 'Vieux', NULL, 'Groupe', 'Album'), (1000, 'Ancien', 'Artiste', NULL, NULL),
                 (3000, 'Sans artiste', NULL, NULL, NULL);",
        )
        .unwrap();
    assert_eq!(index.listens_on_their_way().unwrap().history, 2);
    assert_eq!(index.send_history().unwrap(), 2);
    let next = index.waiting_listens(10).unwrap();
    let told: Vec<_> = next
        .iter()
        .map(|w| (w.at_ms, w.artist.as_str(), w.title.as_str()))
        .collect();
    assert_eq!(
        told,
        [(1000, "Artiste", "Ancien"), (2000, "Groupe", "Vieux")]
    );
    assert_eq!(index.waiting_listens(1).unwrap().len(), 1);
}

#[test]
fn another_account_has_none_of_the_listens_yet() {
    let (mut index, one, _) = index();
    index.connect_listenbrainz("melomane").unwrap();
    for at in 0..4 {
        index.record_play(one, NOW + at).unwrap();
        index.heard_half(one).unwrap();
    }
    index.record_play(one, NOW + 4).unwrap();
    let rows: Vec<i64> = index
        .waiting_listens(10)
        .unwrap()
        .iter()
        .map(|w| w.row)
        .collect();
    index.settle_listens(&rows[..1], way::SENT).unwrap();
    index.settle_listens(&rows[1..2], way::REFUSED).unwrap();

    // Disconnected: what waited stays here, and a request that was on its
    // way does not change it.
    index.disconnect_listenbrainz().unwrap();
    index.settle_listens(&rows[2..3], way::SENT).unwrap();
    let after = [
        Some(way::SENT),
        Some(way::REFUSED),
        None,
        None,
        Some(way::SHORT),
    ];
    assert_eq!(ways(&index), after);
    let account = index.listenbrainz_account().unwrap();
    assert!(!account.connected && !account.on);
    // The same account again: it has what it has.
    index.connect_listenbrainz("melomane").unwrap();
    assert_eq!(ways(&index), after);
    // Another one: nothing, but what was not heard enough.
    index.connect_listenbrainz("autre").unwrap();
    assert_eq!(ways(&index), [None, None, None, None, Some(way::SHORT)]);
}
