use serde_json::{Value, json};

use super::*;
use crate::library::libraries::{Settings, TooBroad};
use crate::library::musicbrainz::sample::mbid;
use crate::library::scanner::Recorder;
use crate::online::{self, fake::FakeWeb};
use crate::store;

/// Cover Art Archive's listing of an edition, as it answers.
fn listing(images: &[Value]) -> Value {
    json!({ "images": images, "release": format!("https://musicbrainz.org/release/{}", mbid(1)) })
}

fn image(id: &Value, types: &[&str], front: bool, sizes: &[&str]) -> Value {
    let thumbnails: serde_json::Map<String, Value> = sizes
        .iter()
        .map(|size| {
            (
                (*size).to_owned(),
                json!(format!(
                    "http://coverartarchive.org/release/x/{id}-{size}.jpg"
                )),
            )
        })
        .collect();
    json!({
        "approved": true,
        "back": types.contains(&"Back"),
        "comment": "",
        "edit": 1,
        "front": front,
        "id": id,
        "image": format!("http://coverartarchive.org/release/x/{id}.png"),
        "thumbnails": thumbnails,
        "types": types
    })
}

const ALL: &[&str] = &["250", "500", "1200", "small", "large"];

fn list(web: &FakeWeb, release: &str) -> Result<Vec<OnlineImage>, NetError> {
    tauri::async_runtime::block_on(images(web, release))
}

fn found(id: &str, kind: PictureKind, large: u32) -> OnlineImage {
    OnlineImage {
        id: id.into(),
        kind,
        comment: None,
        large,
    }
}

#[test]
fn the_images_are_listed_the_front_cover_first() {
    let mut booklet = image(&json!(30), &["Booklet"], false, ALL);
    booklet["comment"] = json!("page 2\u{7}");
    let web = FakeWeb::default().answer(
        "coverartarchive.org/release/",
        &listing(&[
            image(&json!(10), &["Back", "Spine"], false, ALL),
            booklet,
            image(
                &json!("20"),
                &["Front"],
                true,
                &["250", "500", "small", "large"],
            ),
            image(&json!(40), &["Medium"], false, ALL),
            image(&json!(50), &["Liner"], false, ALL),
            image(&json!(60), &["Obi"], false, ALL),
            image(&json!(70), &[], true, ALL),
            // Not an image Kanade can name: left.
            image(&json!("../../x"), &["Front"], true, ALL),
            image(&json!("12345678901234567890123"), &["Front"], true, ALL),
            image(&json!(-3), &["Front"], true, ALL),
            json!({ "types": ["Front"], "front": true }),
        ]),
    );
    let images = list(&web, &mbid(1)).unwrap();
    let mut booklet = found("30", PictureKind::Leaflet, 1200);
    booklet.comment = Some("page 2".into());
    assert_eq!(
        images,
        [
            found("20", PictureKind::Front, 500),
            found("70", PictureKind::Front, 1200),
            found("10", PictureKind::Back, 1200),
            booklet,
            found("40", PictureKind::Media, 1200),
            found("50", PictureKind::Leaflet, 1200),
            found("60", PictureKind::Other, 1200),
        ]
    );
    let asked = web.asked();
    assert_eq!(
        asked
            .iter()
            .map(|url| url.as_str().to_owned())
            .collect::<Vec<_>>(),
        [format!("https://coverartarchive.org/release/{}", mbid(1))]
    );
    assert!(asked.iter().all(online::allowed));
    // As the interface receives them: the version taken stays here.
    assert_eq!(
        serde_json::to_value(&images[0]).unwrap(),
        json!({ "id": "20", "kind": "front", "comment": null })
    );
}

#[test]
fn an_edition_without_images_has_none_and_a_listing_is_bounded() {
    // Cover Art Archive answers 404 (the fake web, to anything not given).
    assert_eq!(list(&FakeWeb::default(), &mbid(1)), Ok(vec![]));
    let many: Vec<Value> = (1..=100)
        .map(|id| image(&json!(id), &["Other"], false, ALL))
        .collect();
    let web = FakeWeb::default().answer("release/", &listing(&many));
    assert_eq!(list(&web, &mbid(1)).unwrap().len(), MAX_IMAGES);
    let web = FakeWeb::default().raw("release/", b"<html>busy</html>");
    assert_eq!(list(&web, &mbid(1)), Err(NetError::BadResponse));
    let web = FakeWeb::default().fail("release/", NetError::Offline);
    assert_eq!(list(&web, &mbid(1)), Err(NetError::Offline));
    let web = FakeWeb::default().answer("release/", &json!({ "images": null }));
    assert_eq!(list(&web, &mbid(1)), Ok(vec![]), "nothing said: none");
}

#[test]
fn every_address_is_made_by_kanade_of_checked_identifiers() {
    let web = FakeWeb::default().raw("coverartarchive.org/release/", b"jpeg");
    let get = |release: &str, image: &OnlineImage, size| {
        tauri::async_runtime::block_on(super::image(&web, release, image, size))
    };
    let front = found("20", PictureKind::Front, 1200);
    assert_eq!(
        get(&mbid(1), &front, CoverSize::Small),
        Ok(b"jpeg".to_vec())
    );
    assert_eq!(
        get(&mbid(1), &front, CoverSize::Large),
        Ok(b"jpeg".to_vec())
    );
    let medium = found("30", PictureKind::Back, 500);
    assert_eq!(
        get(&mbid(1), &medium, CoverSize::Large),
        Ok(b"jpeg".to_vec())
    );
    let release = mbid(1);
    assert_eq!(
        web.asked()
            .iter()
            .map(|url| url.as_str().to_owned())
            .collect::<Vec<_>>(),
        [
            format!("https://coverartarchive.org/release/{release}/20-250.jpg"),
            format!("https://coverartarchive.org/release/{release}/20-1200.jpg"),
            format!("https://coverartarchive.org/release/{release}/30-500.jpg"),
        ]
    );
    assert!(web.asked().iter().all(online::allowed));

    // Identifiers not as they should be: nothing is asked.
    for (release, id) in [
        ("../../ws/2", "20"),
        (release.as_str(), "20/../../x"),
        (release.as_str(), ""),
        (release.as_str(), "2a"),
    ] {
        let odd = found(id, PictureKind::Front, 1200);
        assert_eq!(
            get(release, &odd, CoverSize::Small),
            Err(NetError::NotAllowed),
            "{release} {id}"
        );
    }
    assert_eq!(list(&web, "x"), Err(NetError::NotAllowed));
    assert_eq!(web.asked().len(), 3);
}

#[test]
fn nothing_is_asked_until_the_search_online_is_turned_on() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let opened = store::open(&data, store::now_ms()).unwrap();
    let service = LibraryService::new(
        opened.index,
        store::open_writer(&data).unwrap(),
        Recorder::default(),
        TooBroad::default(),
    );
    let web = FakeWeb::default().raw("-1200.jpg", b"jpeg").answer(
        "release/",
        &listing(&[image(&json!(20), &["Front"], true, ALL)]),
    );
    let front = found("20", PictureKind::Front, 1200);
    let release = mbid(1);
    let both = || {
        tauri::async_runtime::block_on(async {
            (
                service.online_images(&web, &release).await,
                service
                    .online_image(&web, &release, &front, CoverSize::Large)
                    .await,
            )
        })
    };
    assert_eq!(
        both(),
        (Err(LibraryError::OnlineOff), Err(LibraryError::OnlineOff))
    );
    assert!(web.asked().is_empty());

    service
        .save_settings(&Settings {
            online_lookup: true,
            ..Settings::default()
        })
        .unwrap();
    assert_eq!(both(), (Ok(vec![front.clone()]), Ok(b"jpeg".to_vec())));
    let offline = FakeWeb::default().fail("release/", NetError::TimedOut);
    assert_eq!(
        tauri::async_runtime::block_on(service.online_images(&offline, &release)),
        Err(LibraryError::Online {
            error: NetError::TimedOut
        })
    );
}
