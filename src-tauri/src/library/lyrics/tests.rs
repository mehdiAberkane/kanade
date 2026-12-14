use std::fs;
use std::path::Path;

use encoding_rs::{SHIFT_JIS, WINDOWS_1251, WINDOWS_1252};
use lofty::config::WriteOptions;
use lofty::prelude::*;

use super::*;
use crate::library::track::tests::{FIXTURES, fixture, tagged_copy};

const SYNCED: &str = "[ti:So What]\n[00:12.00]So what\n[00:15.50]So what, so what\n";

/// A copy of the fixture `name` at `dest`, its lyrics in its tags.
pub(crate) fn with_lyrics(name: &str, dest: &Path, lyrics: &str) {
    tagged_copy(name, dest, "So What");
    let mut file = lofty::read_from_path(dest).unwrap();
    let tag = file.primary_tag_mut().unwrap();
    if !tag.insert_text(ItemKey::Lyrics, lyrics.to_owned()) {
        // ID3v2 keeps them as USLT, which lofty names so.
        assert!(tag.insert_text(ItemKey::UnsyncLyrics, lyrics.to_owned()));
    }
    file.save_to_path(dest, WriteOptions::default()).unwrap();
}

fn text(found: &Found) -> (&str, Option<&str>) {
    match found {
        Found::Text { text, encoding } => (text, *encoding),
        other => panic!("no text: {other:?}"),
    }
}

#[test]
fn utf8_with_or_without_its_mark_is_read_as_is() {
    assert_eq!(decode(SYNCED.as_bytes()), (SYNCED.to_owned(), None));
    let marked = [b"\xEF\xBB\xBF".as_slice(), "Ça été".as_bytes()].concat();
    assert_eq!(decode(&marked), ("Ça été".to_owned(), None));
    assert_eq!(decode(b""), (String::new(), None));
}

#[test]
fn utf16_is_read_with_or_without_its_mark() {
    let lyrics = "[00:12.00]Ça été\n[00:15.50]夜に駆ける\n";
    let little: Vec<u8> = lyrics.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let big: Vec<u8> = lyrics.encode_utf16().flat_map(u16::to_be_bytes).collect();
    for (bytes, name) in [(&little, "UTF-16LE"), (&big, "UTF-16BE")] {
        let marked = [
            if name == "UTF-16LE" {
                b"\xFF\xFE".as_slice()
            } else {
                b"\xFE\xFF".as_slice()
            },
            bytes,
        ]
        .concat();
        assert_eq!(decode(&marked), (lyrics.to_owned(), Some(name)), "{name}");
        assert_eq!(decode(bytes), (lyrics.to_owned(), Some(name)), "{name}");
    }
}

#[test]
fn an_old_encoding_is_recognised() {
    // Western Europe, Japan, Russia: what old `.lrc` files are in.
    let cases = [
        (
            "[00:01.00]Ça été là où l'été dérive\n[00:04.00]Où es-tu, ô cœur ?\n",
            WINDOWS_1252,
        ),
        (
            "[00:12.00]沈むように溶けてゆくように\n[00:15.50]二人だけの空が広がる夜に\n",
            SHIFT_JIS,
        ),
        (
            "[00:01.00]Белый снег, серый лёд\n[00:04.00]На растрескавшейся земле\n",
            WINDOWS_1251,
        ),
    ];
    for (lyrics, encoding) in cases {
        let (bytes, _, lossy) = encoding.encode(lyrics);
        assert!(!lossy);
        assert_eq!(
            decode(&bytes),
            (lyrics.to_owned(), Some(encoding.name())),
            "{}",
            encoding.name()
        );
    }
}

#[test]
fn bytes_that_do_not_decode_never_fail() {
    let (text, _) = decode(&[0x81, 0xFF, 0xFE, 0x00, 0xC3]);
    assert!(!text.is_empty());
}

#[test]
fn the_lrc_beside_a_track_is_read_first_named_like_it() {
    let dir = tempfile::tempdir().unwrap();
    let song = dir.path().join("01 So What.mp3");
    with_lyrics("tone.mp3", &song, "So what (from the tags)");
    // Any case: Windows finds it as written.
    fs::write(dir.path().join("01 So What.LRC"), SYNCED).unwrap();

    let found = read(&song);
    assert_eq!(text(&found.lrc), (SYNCED, None));
    assert_eq!(text(&found.tags), ("So what (from the tags)", None));
}

/// KAN-64: a `.lrc` is told from another by its bytes, even when both read
/// the same; one not read has nothing to tell it by.
#[test]
fn a_lrc_has_a_version_that_changes_with_it() {
    let dir = tempfile::tempdir().unwrap();
    let song = dir.path().join("song.mp3");
    let lrc = dir.path().join("song.lrc");
    assert_eq!(read(&song).lrc_version, None);
    fs::write(&lrc, SYNCED).unwrap();
    let version = read(&song).lrc_version.unwrap();
    assert_eq!(version.len(), 16);
    assert_eq!(lrc_version(&lrc), Some(version.clone()));
    fs::write(&lrc, SYNCED.replace('\n', "\r\n")).unwrap();
    assert_ne!(read(&song).lrc_version.unwrap(), version);
    // Blank, it is a file all the same.
    fs::write(&lrc, " ").unwrap();
    assert!(read(&song).lrc_version.is_some());
    fs::write(&lrc, "a".repeat(600 * 1024)).unwrap();
    assert_eq!(read(&song).lrc_version, None);
}

#[test]
fn lyrics_in_the_tags_of_every_format_are_read_whole() {
    // Longer than the 1,024 characters a tag value is cut to in the list.
    let long = "So what, so what\n".repeat(200);
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = dir.path().join(name);
        with_lyrics(name, &path, &long);
        let found = read(&path);
        assert_eq!(found.lrc, Found::None, "{name}");
        assert_eq!(text(&found.tags), (long.as_str(), None), "{name}");
    }
}

#[test]
fn a_track_without_lyrics_has_none_anywhere() {
    let dir = tempfile::tempdir().unwrap();
    let song = dir.path().join("song.flac");
    tagged_copy("tone.flac", &song, "So What");
    // Blanks are no lyrics; a folder named like a `.lrc` is no file.
    fs::create_dir(dir.path().join("song.lrc")).unwrap();
    assert_eq!(
        read(&song),
        TrackLyrics {
            lrc: Found::None,
            tags: Found::None,
            lrc_version: None,
        }
    );
    fs::remove_dir(dir.path().join("song.lrc")).unwrap();
    fs::write(dir.path().join("song.lrc"), " \r\n\t\n").unwrap();
    assert_eq!(read(&song).lrc, Found::None);
    // A WMA without lyrics; a file gone has no tags to read.
    fs::copy(fixture("tone.wma"), dir.path().join("old.wma")).unwrap();
    assert_eq!(read(&dir.path().join("old.wma")).tags, Found::None);
    assert_eq!(read(&dir.path().join("gone.mp3")).tags, Found::None);
}

#[test]
fn lyrics_too_large_are_not_read() {
    let dir = tempfile::tempdir().unwrap();
    let song = dir.path().join("song.mp3");
    // 5 MB of `.lrc`, 600 KB in the tags.
    let big = "[00:01.00]So what\n".repeat(5 * 1024 * 1024 / 18);
    fs::write(dir.path().join("song.lrc"), &big).unwrap();
    with_lyrics("tone.mp3", &song, &"So what\n".repeat(600 * 1024 / 8));
    let found = read(&song);
    assert_eq!(
        found.lrc,
        Found::TooLarge {
            bytes: u64::try_from(big.len()).unwrap()
        }
    );
    assert_eq!(found.tags, Found::TooLarge { bytes: 600 * 1024 });

    // Up to the bound, it reads.
    let fits = "a".repeat(usize::try_from(MAX_LYRICS_BYTES).unwrap());
    fs::write(dir.path().join("song.lrc"), &fits).unwrap();
    assert_eq!(text(&read(&song).lrc).0.len(), fits.len());
}

#[test]
fn a_damaged_file_says_its_tags_do_not_read() {
    let dir = tempfile::tempdir().unwrap();
    let song = dir.path().join("broken.flac");
    fs::write(&song, b"fLaC not really").unwrap();
    fs::write(dir.path().join("broken.lrc"), "So what").unwrap();
    let found = read(&song);
    assert_eq!(text(&found.lrc), ("So what", None));
    assert!(matches!(found.tags, Found::Unreadable { .. }), "{found:?}");
}

#[test]
fn what_was_found_reads_as_the_interface_expects() {
    let json = serde_json::to_value(TrackLyrics {
        lrc: Found::Text {
            text: "So what".to_owned(),
            encoding: Some("Shift_JIS"),
        },
        tags: Found::TooLarge { bytes: 9 },
        lrc_version: Some("0f".to_owned()),
    })
    .unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "lrc": { "state": "text", "text": "So what", "encoding": "Shift_JIS" },
            "tags": { "state": "tooLarge", "bytes": 9 },
            "lrcVersion": "0f",
        })
    );
    for (found, state) in [
        (Found::None, "none"),
        (Found::OnlineOnly, "onlineOnly"),
        (
            Found::Unreadable {
                message: "locked".to_owned(),
            },
            "unreadable",
        ),
    ] {
        assert_eq!(serde_json::to_value(found).unwrap()["state"], state);
    }
}
