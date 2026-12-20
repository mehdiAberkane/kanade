use super::*;
use crate::library::asf::tests::tagged_wma;
use crate::library::sound::tests::{id3v1, mp3_in_wav, riff_info, wav};
use lofty::config::WriteOptions;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::tag::{ItemValue, TagItem};
use std::path::PathBuf;

/// A 1×1 PNG, used as cover art in the tests.
pub(crate) const PNG_1X1: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
    0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
    0x42, 0x60, 0x82,
];

/// The test files: one second of a 440 Hz tone, without tags (see
/// tests/fixtures/README.md), with the format lofty should report.
pub(crate) const FIXTURES: &[(&str, &str)] = &[
    ("tone.mp3", "MP3"),
    ("tone.flac", "FLAC"),
    ("tone.m4a", "MP4"),
    ("tone.ogg", "Ogg Vorbis"),
    ("tone.opus", "Opus"),
    ("tone.wav", "WAV"),
];

pub(crate) fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join(name)
}

/// Whether the MP4 at `path` has its index (`moov`) after its sound
/// (`mdat`), as ffmpeg lays it out by default (KAN-98).
pub(crate) fn index_last(path: &Path) -> bool {
    let bytes = fs::read(path).unwrap();
    let mut at = 0;
    let mut kinds = Vec::new();
    while at + 8 <= bytes.len() {
        let size = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap());
        kinds.push(bytes[at + 4..at + 8].to_vec());
        at += usize::try_from(size).unwrap().max(8);
    }
    let place = |kind: &[u8]| kinds.iter().position(|k| k == kind).unwrap();
    place(b"moov") > place(b"mdat")
}

pub(crate) fn stamp_of(path: &Path) -> FileStamp {
    FileStamp::of(&fs::metadata(path).unwrap())
}

/// Copies a fixture to `dest` and writes a full set of tags into it.
pub(crate) fn tagged_copy(fixture_name: &str, dest: &Path, title: &str) {
    tagged_copy_with(fixture_name, dest, title, PNG_1X1.to_vec());
}

/// The same, with `cover` as the front cover.
pub(crate) fn tagged_copy_with(fixture_name: &str, dest: &Path, title: &str, cover: Vec<u8>) {
    fs::copy(fixture(fixture_name), dest).unwrap();
    let mut file = lofty::read_from_path(dest).unwrap();
    let tag_type = file.primary_tag_type();
    let mut tag = Tag::new(tag_type);
    tag.set_title(title.to_owned());
    tag.set_artist("Kanade Test Artist".to_owned());
    tag.set_album("Test Album".to_owned());
    tag.insert_text(ItemKey::AlbumArtist, "Various Artists".to_owned());
    tag.set_genre("Jazz".to_owned());
    tag.set_track(3);
    tag.set_disk(2);
    tag.insert_text(ItemKey::RecordingDate, "2021".to_owned());
    tag.push_picture(
        Picture::unchecked(cover)
            .pic_type(PictureType::CoverFront)
            .mime_type(MimeType::Png)
            .build(),
    );
    file.insert_tag(tag);
    file.save_to_path(dest, WriteOptions::default()).unwrap();
}

/// Gives `key` these values, one by one, in the main block of `path`.
pub(crate) fn set_values(path: &Path, key: ItemKey, values: &[&str], options: WriteOptions) {
    let mut file = lofty::read_from_path(path).unwrap();
    let tag = file.primary_tag_mut().unwrap();
    tag.remove_key(key);
    for value in values {
        assert!(tag.push(TagItem::new(key, ItemValue::Text((*value).to_owned()))));
    }
    file.save_to_path(path, options).unwrap();
}

fn read(path: &Path) -> Result<Track, ReadError> {
    read_track(path, stamp_of(path))
}

/// KAN-130: the details an older Kanade kept, with its lyrics, still read.
#[test]
fn details_kept_with_the_lyrics_still_read() {
    let details: TrackDetails = serde_json::from_str(r#"{"channels":2,"lyrics":true}"#).unwrap();
    assert_eq!(
        details,
        TrackDetails {
            channels: Some(2),
            ..TrackDetails::default()
        }
    );
}

#[test]
fn recognises_audio_files_by_extension() {
    for name in ["a.mp3", "b.FLAC", "c.m4a", "d.opus", "e.wma", "f.Mp4"] {
        assert!(is_audio_file(Path::new(name)), "{name}");
    }
    for name in ["cover.jpg", "notes.txt", "playlist.m3u", "no_extension"] {
        assert!(!is_audio_file(Path::new(name)), "{name}");
    }
}

#[test]
fn reads_format_and_duration_of_untagged_files() {
    for (name, format) in FIXTURES {
        let path = fixture(name);
        let track = read(&path).unwrap();
        assert_eq!(track.format, *format, "{name}");
        assert_eq!(track.title, None, "{name}");
        assert!(!track.has_cover, "{name}");
        let ms = track
            .duration_ms
            .unwrap_or_else(|| panic!("{name}: no duration"));
        // One second of audio; the MP3 encoder drops the last partial
        // frame, so it lasts 0.89 s.
        assert!((850..=1100).contains(&ms), "{name}: {ms} ms");
        assert_eq!(track.display_title(), "tone", "{name}");
    }
}

#[test]
fn reads_the_tags_of_every_format() {
    let dir = tempfile::tempdir().unwrap();
    for (name, format) in FIXTURES {
        let path = dir.path().join(name);
        tagged_copy(name, &path, "So What");
        let track = read(&path).unwrap();
        assert_eq!(track.format, *format, "{name}");
        assert_eq!(track.title.as_deref(), Some("So What"), "{name}");
        assert_eq!(
            track.artist.as_deref(),
            Some("Kanade Test Artist"),
            "{name}"
        );
        assert_eq!(track.album.as_deref(), Some("Test Album"), "{name}");
        assert_eq!(
            track.album_artist.as_deref(),
            Some("Various Artists"),
            "{name}"
        );
        assert_eq!(track.genre.as_deref(), Some("Jazz"), "{name}");
        assert_eq!(track.track_number, Some(3), "{name}");
        assert_eq!(track.disc_number, Some(2), "{name}");
        assert_eq!(track.year, Some(2021), "{name}");
        assert!(track.has_cover, "{name}: cover");
        assert!(track.bitrate_kbps.is_some(), "{name}: bitrate");
    }
}

/// KAN-59: several artists, album artists and genres, in each format and
/// in both versions of ID3v2 an MP3 may have.
#[test]
fn reads_every_artist_and_genre_of_every_format() {
    let dir = tempfile::tempdir().unwrap();
    let formats = FIXTURES
        .iter()
        .flat_map(|(name, _)| [(name, false), (name, true)]);
    for (name, id3v23) in formats {
        let path = dir.path().join(name);
        tagged_copy(name, &path, "So What");
        let alone = read(&path).unwrap();
        assert_eq!(alone.more, MoreNames::default(), "{name}");
        assert_eq!(alone.artist_text().as_deref(), Some("Kanade Test Artist"));

        let options = WriteOptions::default().use_id3v23(id3v23);
        let set = |key, values: &[&str]| set_values(&path, key, values, options);
        set(ItemKey::TrackArtist, &["Camille", "AC/DC", "Zoé & Léo"]);
        set(ItemKey::AlbumArtist, &["Camille", "camille", "Zoé"]);
        set(ItemKey::Genre, &["Rock", "Électro", "rock", "Anime"]);
        let track = read(&path).unwrap();
        let said = format!("{name}, ID3v2.3: {id3v23}");
        assert_eq!(track.artist.as_deref(), Some("Camille"), "{said}");
        assert_eq!(track.album_artist.as_deref(), Some("Camille"), "{said}");
        assert_eq!(track.genre.as_deref(), Some("Rock"), "{said}");
        let more = |field| track.more.of(field).collect::<Vec<_>>();
        assert_eq!(more(NameField::Artist), ["AC/DC", "Zoé & Léo"], "{said}");
        assert_eq!(more(NameField::AlbumArtist), ["Zoé"], "{said}");
        assert_eq!(more(NameField::Genre), ["Électro", "Anime"], "{said}");
        assert_eq!(
            track.artist_text().as_deref(),
            Some("Camille; AC/DC; Zoé & Léo"),
            "{said}"
        );
    }
}

/// KAN-59: a WMA has a field of the same name for each artist.
#[test]
fn reads_every_artist_and_genre_of_a_wma() {
    use crate::library::asf::tests::{Put, content_description, extended, with_objects};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("several.wma");
    let file = with_objects(
        &fs::read(fixture("tone.wma")).unwrap(),
        &[
            content_description(["Duo", "Camille", "", "", ""]),
            extended(&[
                ("Author", Put::Text("Camille")),
                ("Author", Put::Text("Zoé")),
                ("WM/Genre", Put::Text("Rock")),
                ("WM/Genre", Put::Dword(17)),
                ("WM/Genre", Put::Text("Pop")),
            ]),
        ],
    );
    fs::write(&path, file).unwrap();
    let track = read(&path).unwrap();
    assert_eq!(track.artist_text().as_deref(), Some("Camille; Zoé"));
    assert_eq!(track.genre.as_deref(), Some("Rock"));
    assert_eq!(track.more.of(NameField::Genre).collect::<Vec<_>>(), ["Pop"]);
}

#[test]
fn a_corrupted_file_is_a_content_error() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("broken.mp3");
    fs::write(&path, b"this is not an mp3 file at all").unwrap();
    assert_eq!(read(&path).unwrap_err().kind, ReadErrorKind::Content);
}

#[test]
fn a_file_that_cannot_be_opened_is_an_access_error() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("gone.flac");
    let stamp = FileStamp {
        size: 10,
        modified_ms: 0,
    };
    let error = read_track(&path, stamp).unwrap_err();
    assert_eq!(error.kind, ReadErrorKind::Access, "{error}");
    assert!(error.kind.retry());
}

/// A file another program holds open without sharing it.
#[cfg(windows)]
#[test]
fn a_locked_file_is_an_access_error() {
    use std::os::windows::fs::OpenOptionsExt;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tone.ogg");
    fs::copy(fixture("tone.ogg"), &path).unwrap();
    let _lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    assert_eq!(read(&path).unwrap_err().kind, ReadErrorKind::Access);
}

/// KAN-100: a WMA's header, which lofty does not read, gives its tags,
/// duration and quality; untagged, its duration and quality.
#[test]
fn reads_the_tags_duration_and_quality_of_a_wma() {
    let track = read(&fixture("tone.wma")).unwrap();
    assert_eq!(
        (
            track.format.as_str(),
            track.title.as_deref(),
            track.duration_ms,
            track.bitrate_kbps,
            track.sample_rate,
            track.details.channels,
        ),
        ("WMA", None, Some(929), Some(64), Some(44_100), Some(1))
    );
    assert_eq!(
        (track.lossless, track.codec.as_deref(), track.bit_depth),
        (Some(false), None, None)
    );
    assert!(!track.has_cover);
    assert_eq!(track.display_title(), "tone");
    assert!(track.details.tag_types.is_empty());
    assert!(!track.details.extension_mismatch);

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Old Song.WMA");
    tagged_wma(&path, "So What");
    let track = read(&path).unwrap();
    assert_eq!(track.title.as_deref(), Some("So What"));
    assert_eq!(track.artist.as_deref(), Some("Kanade Test Artist"));
    assert_eq!(track.album.as_deref(), Some("Test Album"));
    assert_eq!(track.album_artist.as_deref(), Some("Various Artists"));
    assert_eq!(track.genre.as_deref(), Some("Jazz"));
    assert_eq!(
        (track.track_number, track.disc_number, track.year),
        (Some(3), Some(2), Some(2021))
    );
    assert!(track.has_cover);
    let cover = track.details.cover.unwrap();
    assert_eq!((cover.width, cover.height), (Some(1), Some(1)));
    assert_eq!(cover.bytes, u64::try_from(PNG_1X1.len()).unwrap());
    assert_eq!(track.details.tag_types, ["ASF"]);
    assert!(!track.details.extension_mismatch, "WMA is the extension");
    assert!(track.details.created_ms.is_some());
}

/// Every other field Kanade keeps, as the programs that write WMA files
/// name them: Windows Media Player, Picard, MediaMonkey.
#[test]
fn reads_every_field_of_a_wma() {
    use crate::library::asf::tests::{Put, content_description, extended, library, with_objects};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("full.wma");
    let file = with_objects(
        &fs::read(fixture("tone.wma")).unwrap(),
        &[
            content_description(["Boléro", "Ravel", "©", "Prise 2", ""]),
            extended(&[
                ("WM/Composer", Put::Text("Maurice Ravel")),
                ("WM/TrackNumber", Put::Text("4/12")),
                ("WM/PartOfSet", Put::Text("1/2")),
                ("WM/Year", Put::Text("1928-11-22")),
                ("WM/IsCompilation", Put::Bool(true)),
                ("WM/TitleSortOrder", Put::Text("Bolero")),
                ("WM/ArtistSortOrder", Put::Text("Ravel, Maurice")),
                ("WM/AlbumArtistSortOrder", Put::Text("Ravel")),
                ("WM/AlbumSortOrder", Put::Text("Orchestral")),
                ("WM/ContentGroupDescription", Put::Text("Ballets")),
                ("WM/OriginalReleaseYear", Put::Text("1928")),
                ("REPLAYGAIN_TRACK_GAIN", Put::Text("-6.20 dB")),
                ("replaygain_track_peak", Put::Text("0.988525")),
                ("REPLAYGAIN_ALBUM_GAIN", Put::Text("-7.10 dB")),
                ("REPLAYGAIN_ALBUM_PEAK", Put::Text("1.000000")),
                ("MusicBrainz/Track Id", Put::Text("rec-1")),
                ("MusicBrainz/Album Id", Put::Text("rel-1")),
                ("MusicBrainz/Artist Id", Put::Text("art-1")),
                ("WM/SharedUserRating", Put::Dword(75)),
            ]),
            // Lyrics, which Kanade no longer reads (KAN-130): read past.
            library(&[("WM/Lyrics", Put::Text("Paroles\nsur deux lignes"))]),
        ],
    );
    fs::write(&path, file).unwrap();
    let track = read(&path).unwrap();
    assert_eq!(track.title.as_deref(), Some("Boléro"));
    assert_eq!(track.artist.as_deref(), Some("Ravel"));
    assert_eq!(track.composer.as_deref(), Some("Maurice Ravel"));
    assert_eq!(
        (track.track_number, track.disc_number, track.year),
        (Some(4), Some(1), Some(1928))
    );
    let expected = TrackDetails {
        channels: Some(1),
        compilation: true,
        track_total: Some(12),
        disc_total: Some(2),
        sort_title: Some("Bolero".into()),
        sort_artist: Some("Ravel, Maurice".into()),
        sort_album_artist: Some("Ravel".into()),
        sort_album: Some("Orchestral".into()),
        grouping: Some("Ballets".into()),
        comment: Some("Prise 2".into()),
        date: Some("1928-11-22".into()),
        original_date: Some("1928".into()),
        replay_gain_track: Some("-6.20 dB".into()),
        replay_gain_track_peak: Some("0.988525".into()),
        replay_gain_album: Some("-7.10 dB".into()),
        replay_gain_album_peak: Some("1.000000".into()),
        musicbrainz_recording: Some("rec-1".into()),
        musicbrainz_release: Some("rel-1".into()),
        musicbrainz_artist: Some("art-1".into()),
        tag_types: vec!["ASF".into()],
        rating: Some(4),
        created_ms: track.details.created_ms,
        ..TrackDetails::default()
    };
    assert_eq!(track.details, expected);

    // The older WM/Track counts from 0; totals in fields of their own.
    let path = dir.path().join("old.wma");
    let file = with_objects(
        &fs::read(fixture("tone.wma")).unwrap(),
        &[extended(&[
            ("WM/Track", Put::Dword(0)),
            ("TotalTracks", Put::Text("9")),
            ("TotalDiscs", Put::Dword(3)),
            ("WM/IsCompilation", Put::Text("true")),
        ])],
    );
    fs::write(&path, file).unwrap();
    let track = read(&path).unwrap();
    assert_eq!(track.track_number, Some(1));
    assert_eq!(
        (
            track.details.track_total,
            track.details.disc_total,
            track.details.compilation
        ),
        (Some(9), Some(3), true)
    );
}

/// The cover Kanade shows, and every picture, come from the WMA's header;
/// a cover over 64 KB from its Metadata Library.
#[test]
fn a_wma_gives_its_cover_and_its_pictures() {
    use crate::library::asf::tests::{Put, extended, library, picture_value, with_objects};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("covered.wma");
    let big: Vec<u8> = (0..70_000_u32).map(|i| i.to_le_bytes()[1]).collect();
    let file = with_objects(
        &fs::read(fixture("tone.wma")).unwrap(),
        &[
            extended(&[(
                "WM/Picture",
                Put::Bytes(picture_value(4, "image/png", "Dos", PNG_1X1)),
            )]),
            library(&[(
                "WM/Picture",
                Put::Bytes(picture_value(3, "image/jpeg", "", &big)),
            )]),
        ],
    );
    fs::write(&path, file).unwrap();
    assert_eq!(read_cover(&path), Some(big.clone()));
    let pictures = read_pictures(&path).unwrap();
    let seen: Vec<_> = pictures
        .iter()
        .map(|(p, front)| (p.pic_type(), p.description(), p.data().len(), *front))
        .collect();
    assert_eq!(
        seen,
        [
            (PictureType::CoverBack, Some("Dos"), PNG_1X1.len(), false),
            (PictureType::CoverFront, None, big.len(), true),
        ]
    );
    assert_eq!(pictures[1].0.mime_type(), Some(&MimeType::Jpeg));
    // Not an image Kanade decodes: a cover without its size.
    let track = read(&path).unwrap();
    let cover = track.details.cover.unwrap();
    assert_eq!(
        (cover.width, cover.bytes),
        (None, u64::try_from(big.len()).unwrap())
    );

    // None in an untagged WMA, nor in a damaged one.
    assert_eq!(read_cover(&fixture("tone.wma")), None);
    assert_eq!(read_pictures(&fixture("tone.wma")), Some(Vec::new()));
    let broken = dir.path().join("broken.wma");
    fs::write(&broken, &fs::read(fixture("tone.wma")).unwrap()[..100]).unwrap();
    assert_eq!(read_cover(&broken), None);
    assert_eq!(read_pictures(&broken), None);
}

/// A WMA whose header is cut, or a file named `.wma` that is nothing, is
/// damaged content.
#[test]
fn a_damaged_wma_is_a_content_error() {
    let dir = tempfile::tempdir().unwrap();
    let cut = dir.path().join("cut.wma");
    fs::write(&cut, &fs::read(fixture("tone.wma")).unwrap()[..100]).unwrap();
    let error = read(&cut).unwrap_err();
    assert_eq!(error.kind, ReadErrorKind::Content);
    assert_eq!(error.message, "ASF header: the file ends within it");
    let junk = dir.path().join("Old Song.WMA");
    fs::write(&junk, b"not a WMA at all").unwrap();
    assert_eq!(read(&junk).unwrap_err().kind, ReadErrorKind::Content);
}

#[test]
fn blank_tag_values_count_as_missing() {
    assert_eq!(clean(Some("  ")), None);
    assert_eq!(clean(Some(" Miles Davis ")), Some("Miles Davis".to_owned()));
    assert_eq!(clean(None), None);
}

#[test]
fn a_huge_tag_value_is_cut() {
    let huge = "é".repeat(MAX_TAG_CHARS * 3);
    let kept = clean(Some(&huge)).unwrap();
    assert_eq!(kept.chars().count(), MAX_TAG_CHARS);

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tone.flac");
    tagged_copy("tone.flac", &path, &"A".repeat(2_000_000));
    let track = read(&path).unwrap();
    assert_eq!(track.title.unwrap().len(), MAX_TAG_CHARS);
}

#[test]
fn the_message_of_a_caught_panic_is_kept() {
    let literal = catch_unwind(|| panic!("bad atom")).unwrap_err();
    assert_eq!(panic_message(literal.as_ref()), "bad atom");
    let size = 7;
    let formatted = catch_unwind(|| panic!("index {size} out of range")).unwrap_err();
    assert_eq!(panic_message(formatted.as_ref()), "index 7 out of range");
    let other = catch_unwind(|| std::panic::panic_any(42)).unwrap_err();
    assert_eq!(panic_message(other.as_ref()), "");
}

#[test]
fn a_file_too_large_is_not_read() {
    let stamp = FileStamp {
        size: MAX_FILE_SIZE + 1,
        modified_ms: 0,
    };
    let error = read_track(&fixture("tone.mp3"), stamp).unwrap_err();
    assert_eq!(error.kind, ReadErrorKind::Content);
    assert!(error.message.contains("too large"), "{error}");
}

/// The tone MP3 behind an ID3v2.4 tag made of `frames` (id, body), written
/// by hand: lofty itself refuses to write an item over ALLOCATION_LIMIT.
pub(crate) fn mp3_with_id3(frames: &[(&[u8; 4], Vec<u8>)]) -> Vec<u8> {
    let syncsafe = |n: usize| {
        let n = u32::try_from(n).unwrap();
        [n >> 21, n >> 14, n >> 7, n].map(|b| u8::try_from(b & 0x7F).unwrap())
    };
    let mut body = Vec::new();
    for (id, data) in frames {
        body.extend_from_slice(*id);
        body.extend_from_slice(&syncsafe(data.len()));
        body.extend_from_slice(&[0, 0]);
        body.extend_from_slice(data);
    }
    let mut file = b"ID3\x04\x00\x00".to_vec();
    file.extend_from_slice(&syncsafe(body.len()));
    file.extend_from_slice(&body);
    file.extend_from_slice(&fs::read(fixture("tone.mp3")).unwrap());
    file
}

/// A 50 MB cover: lofty refuses to allocate it, the tags are read without
/// it, and the track still says it has a cover.
#[test]
fn a_huge_cover_is_not_loaded_but_noticed() {
    let mut cover = b"\x00image/png\x00\x03\x00".to_vec();
    cover.extend_from_slice(PNG_1X1);
    cover.resize(50 * 1024 * 1024, 0x55);
    let file = mp3_with_id3(&[(b"TIT2", b"\x03Big cover".to_vec()), (b"APIC", cover)]);

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("big-cover.mp3");
    fs::write(&path, file).unwrap();
    let track = read(&path).unwrap();
    assert_eq!(track.title.as_deref(), Some("Big cover"));
    assert!(track.has_cover);
    assert!(track.duration_ms.is_some());
}

// --- Damaged and hostile files -------------------------------------------

/// Little-endian and big-endian writes into a copy of some bytes.
fn patched(bytes: &[u8], at: usize, with: &[u8]) -> Vec<u8> {
    let mut out = bytes.to_vec();
    if at + with.len() <= out.len() {
        out[at..at + with.len()].copy_from_slice(with);
    }
    out
}

/// Files made from the fixtures: truncated at several lengths, sizes in
/// their headers falsified, a tag that claims more bytes than the file has,
/// a cover announced huge. Generated here, not committed.
fn damaged_corpus(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    for name in FIXTURES.iter().map(|(name, _)| *name).chain(["tone.wma"]) {
        let bytes = fs::read(fixture(name)).unwrap();
        let n = bytes.len();
        let (stem, ext) = name.split_once('.').unwrap();
        for cut in [0, 1, 4, 12, 64, 512, n / 4, n / 2, n * 3 / 4, n - 1] {
            files.push((
                format!("{stem}-cut{cut}.{ext}"),
                bytes[..cut.min(n)].to_vec(),
            ));
        }
    }

    let wav = fs::read(fixture("tone.wav")).unwrap();
    files.push(("riff-size.wav".into(), patched(&wav, 4, &[0xFF; 4])));
    if let Some(data) = wav.windows(4).position(|w| w == b"data") {
        files.push((
            "data-size.wav".into(),
            patched(&wav, data + 4, &[0xF0, 0xFF, 0xFF, 0xFF]),
        ));
    }

    let flac = fs::read(fixture("tone.flac")).unwrap();
    // STREAMINFO announced 16 MB long, then as a 16 MB PICTURE block.
    files.push((
        "streaminfo-size.flac".into(),
        patched(&flac, 5, &[0xFF, 0xFF, 0xFF]),
    ));
    files.push((
        "picture-size.flac".into(),
        patched(&flac, 4, &[0x06, 0xFF, 0xFF, 0xFF]),
    ));

    let m4a = fs::read(fixture("tone.m4a")).unwrap();
    files.push(("atom-size.m4a".into(), patched(&m4a, 0, &[0xFF; 4])));
    files.push(("atom-zero.m4a".into(), patched(&m4a, 0, &[0x00; 4])));
    // Size 1: a 64-bit size follows, here far beyond the file.
    let mut big_atom = patched(&m4a, 0, &[0, 0, 0, 1]);
    big_atom.splice(8..8, [0x7F, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);
    files.push(("atom-64bit.m4a".into(), big_atom));

    let mp3 = fs::read(fixture("tone.mp3")).unwrap();
    // An ID3v2 tag announcing 256 MB in front of a 6 KB file.
    let mut id3 = b"ID3\x04\x00\x00\x7F\x7F\x7F\x7F".to_vec();
    id3.extend_from_slice(&mp3);
    files.push(("id3-size.mp3".into(), id3));
    // An APIC (cover) frame announcing 256 MB.
    let mut apic =
        b"ID3\x04\x00\x00\x00\x00\x01\x00APIC\x7F\x7F\x7F\x7F\x00\x00\x00image/png\x00\x03\x00"
            .to_vec();
    apic.extend_from_slice(PNG_1X1);
    apic.extend_from_slice(&mp3);
    files.push(("apic-size.mp3".into(), apic));

    // KAN-100: a WMA's header announced as big as it gets, and as many
    // objects.
    let wma = fs::read(fixture("tone.wma")).unwrap();
    files.push(("header-size.wma".into(), patched(&wma, 16, &[0xFF; 8])));
    files.push(("object-count.wma".into(), patched(&wma, 24, &[0xFF; 4])));
    files.push(("object-size.wma".into(), patched(&wma, 46, &[0xFF; 8])));

    let ogg = fs::read(fixture("tone.ogg")).unwrap();
    files.push(("page-segments.ogg".into(), patched(&ogg, 26, &[0xFF])));
    files.push(("page-crc.ogg".into(), patched(&ogg, 22, &[0, 0, 0, 0])));

    files
        .into_iter()
        .map(|(name, bytes)| {
            let path = dir.join(name);
            fs::write(&path, bytes).unwrap();
            path
        })
        .collect()
}

/// Reads every file; returns those on which lofty panicked (caught).
fn panics_on(files: &[PathBuf]) -> Vec<String> {
    files
        .iter()
        .filter_map(|path| match read(path) {
            Err(e) if e.kind == ReadErrorKind::Panic => Some(format!("{}: {e}", path.display())),
            _ => None,
        })
        .collect()
}

#[test]
fn damaged_and_hostile_files_are_errors_never_panics() {
    let dir = tempfile::tempdir().unwrap();
    let files = damaged_corpus(dir.path());
    assert!(files.len() > 70, "{} files", files.len());
    let panics = panics_on(&files);
    assert!(
        panics.is_empty(),
        "a reader panicked (report lofty's): {panics:#?}"
    );
}

/// xorshift64*: deterministic, so a failure can be replayed from its seed.
pub(crate) struct Rng(pub(crate) u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    pub(crate) fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % u64::try_from(n.max(1)).unwrap()).unwrap()
    }

    pub(crate) fn byte(&mut self) -> u8 {
        self.next().to_le_bytes()[0]
    }
}

/// KAN-101: the gains an Opus says its own way (R128, in 1/256 dB to
/// -23 LUFS), kept as ReplayGain's, which win when both are there. Those of
/// another format are not read: docs/volume.md.
#[test]
fn the_gains_of_an_opus_are_read_as_replay_gain() {
    use lofty::ogg::tag::VorbisComments;

    let dir = tempfile::tempdir().unwrap();
    let gains = |fixture_name: &str, fields: &[(&str, &str)]| {
        let path = dir.path().join(fixture_name);
        fs::copy(fixture(fixture_name), &path).unwrap();
        let mut tag = VorbisComments::new();
        for (key, value) in fields {
            tag.push((*key).to_owned(), (*value).to_owned());
        }
        tag.save_to_path(&path, WriteOptions::default()).unwrap();
        let details = read(&path).unwrap().details;
        (details.replay_gain_track, details.replay_gain_album)
    };
    let text = |gain: &str| Some(gain.to_owned());
    let both = [("R128_TRACK_GAIN", "-2867"), ("R128_ALBUM_GAIN", "0")];
    assert_eq!(
        gains("tone.opus", &both),
        (text("-6.20 dB"), text("5.00 dB"))
    );
    let same = [("R128_TRACK_GAIN", " -1280 ")];
    assert_eq!(gains("tone.opus", &same), (text("0.00 dB"), None));
    let analysed = [both[0], both[1], ("REPLAYGAIN_TRACK_GAIN", "-7.00 dB")];
    assert_eq!(
        gains("tone.opus", &analysed),
        (text("-7.00 dB"), text("5.00 dB"))
    );
    // Written wrong: missing, never a guess.
    for bad in ["", "loud", "-6.20 dB", "40000", "1e3"] {
        let bad = [("R128_TRACK_GAIN", bad)];
        assert_eq!(gains("tone.opus", &bad), (None, None), "{bad:?}");
    }
    assert_eq!(gains("tone.ogg", &both), (None, None));
}

/// Short fuzzing: random bytes changed, inserted or cut in tagged fixtures.
/// 300 files per run; `KANADE_FUZZ_ITERATIONS` asks for more (the weekly
/// fuzz workflow), `KANADE_FUZZ_SEED` replays a run.
#[test]
fn fuzzed_files_are_errors_never_panics() {
    let iterations: usize = std::env::var("KANADE_FUZZ_ITERATIONS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(300);
    let seed: u64 = std::env::var("KANADE_FUZZ_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0x4B41_4E41_4445);
    let dir = tempfile::tempdir().unwrap();
    let mut sources: Vec<(String, Vec<u8>)> = FIXTURES
        .iter()
        .map(|(name, _)| {
            let path = dir.path().join(format!("source-{name}"));
            tagged_copy(name, &path, "Fuzz");
            (name.to_string(), fs::read(&path).unwrap())
        })
        .collect();
    // lofty does not write ASF: the WMA is tagged by Kanade's tests.
    let wma = dir.path().join("source-tone.wma");
    tagged_wma(&wma, "Fuzz");
    sources.push(("tone.wma".to_owned(), fs::read(&wma).unwrap()));
    for name in ["riff.mp3", "riff.wav"] {
        let bytes = [mp3_in_wav(&[]), id3v1("Fuzz", "Fuzz")].concat();
        sources.push((name.to_owned(), bytes));
    }

    let mut rng = Rng(seed);
    let mut panics = Vec::new();
    for i in 0..iterations {
        let (name, source) = &sources[rng.below(sources.len())];
        let mut bytes = source.clone();
        for _ in 0..=rng.below(8) {
            let at = rng.below(bytes.len());
            match rng.below(4) {
                0 => bytes.truncate(at),
                1 => bytes.insert(at, rng.byte()),
                _ => {
                    if let Some(b) = bytes.get_mut(at) {
                        *b = rng.byte();
                    }
                }
            }
        }
        let path = dir.path().join(format!("fuzz-{i}-{name}"));
        fs::write(&path, &bytes).unwrap();
        if let Err(e) = read(&path)
            && e.kind == ReadErrorKind::Panic
        {
            // Kept for the report to lofty.
            let keep = dir.path().join(format!("panic-{i}-{name}"));
            fs::copy(&path, &keep).unwrap();
            panics.push(format!("seed {seed} iteration {i} ({name}): {e}"));
        }
        fs::remove_file(&path).unwrap();
    }
    assert!(
        panics.is_empty(),
        "a reader panicked (report lofty's): {panics:#?}"
    );
}

/// KAN-26: every field written with lofty into each format, then read
/// back by Kanade. A format that cannot keep a field is a hole of lofty
/// (or of the format), listed here and in the report of KAN-26.
#[test]
fn reads_back_the_new_fields_of_every_format() {
    let fields: &[(&str, ItemKey, &str)] = &[
        ("composer", ItemKey::Composer, "Bill Evans"),
        ("grouping", ItemKey::ContentGroup, "Sessions"),
        ("comment", ItemKey::Comment, "Prise 2"),
        ("sort_title", ItemKey::TrackTitleSortOrder, "So What (tri)"),
        ("sort_artist", ItemKey::TrackArtistSortOrder, "Davis, Miles"),
        (
            "sort_album_artist",
            ItemKey::AlbumArtistSortOrder,
            "Davis, M.",
        ),
        ("sort_album", ItemKey::AlbumTitleSortOrder, "Kind of Blue"),
        ("date", ItemKey::RecordingDate, "1959-03-02"),
        ("original_date", ItemKey::OriginalReleaseDate, "1959-08-17"),
        ("compilation", ItemKey::FlagCompilation, "1"),
        ("rg_track", ItemKey::ReplayGainTrackGain, "-6.20 dB"),
        ("rg_track_peak", ItemKey::ReplayGainTrackPeak, "0.988525"),
        ("rg_album", ItemKey::ReplayGainAlbumGain, "-7.10 dB"),
        ("rg_album_peak", ItemKey::ReplayGainAlbumPeak, "1.000000"),
        (
            "mb_recording",
            ItemKey::MusicBrainzRecordingId,
            "0b8f0e43-6f7c-4d5e-9f1a-2b3c4d5e6f70",
        ),
        (
            "mb_release",
            ItemKey::MusicBrainzReleaseId,
            "1c9f1e54-7a8d-4e6f-8a2b-3c4d5e6f7081",
        ),
        (
            "mb_artist",
            ItemKey::MusicBrainzArtistId,
            "561d854a-6a28-4aa7-8c99-323e6ce46c2a",
        ),
    ];
    let dir = tempfile::tempdir().unwrap();
    let mut holes = Vec::new();
    for (name, _) in FIXTURES {
        let path = dir.path().join(name);
        tagged_copy(name, &path, "So What");
        let mut file = lofty::read_from_path(&path).unwrap();
        let tag = file.primary_tag_mut().unwrap();
        for (_, key, value) in fields {
            tag.insert_text(*key, (*value).to_owned());
        }
        tag.set_track_total(9);
        tag.set_disk_total(2);
        file.save_to_path(&path, WriteOptions::default()).unwrap();

        let track = read(&path).unwrap();
        let d = &track.details;
        let flag = |on: bool, value: &str| on.then(|| value.to_owned());
        let read_back = [
            track.composer.clone(),
            d.grouping.clone(),
            d.comment.clone(),
            d.sort_title.clone(),
            d.sort_artist.clone(),
            d.sort_album_artist.clone(),
            d.sort_album.clone(),
            d.date.clone(),
            d.original_date.clone(),
            flag(d.compilation, "1"),
            d.replay_gain_track.clone(),
            d.replay_gain_track_peak.clone(),
            d.replay_gain_album.clone(),
            d.replay_gain_album_peak.clone(),
            d.musicbrainz_recording.clone(),
            d.musicbrainz_release.clone(),
            d.musicbrainz_artist.clone(),
        ];
        for ((field, _, want), have) in fields.iter().zip(&read_back) {
            if have.as_deref() != Some(*want) {
                holes.push(format!("{name}: {field} = {have:?}"));
            }
        }
        if (d.track_total, d.disc_total) != (Some(9), Some(2)) {
            holes.push(format!(
                "{name}: totals = {:?}",
                (d.track_total, d.disc_total)
            ));
        }
    }
    assert_eq!(holes, Vec::<String>::new());
}

/// KAN-26: what the sound is, format by format; the blocks of tags, the
/// cover and the file's date.
#[test]
fn tells_the_quality_the_blocks_and_the_cover_of_every_format() {
    let dir = tempfile::tempdir().unwrap();
    let mut seen = Vec::new();
    for (name, _) in FIXTURES {
        let path = dir.path().join(name);
        tagged_copy(name, &path, "So What");
        let track = read(&path).unwrap();
        let d = &track.details;
        seen.push((
            *name,
            track.sample_rate,
            track.bit_depth,
            track.codec.clone(),
            track.lossless,
            d.channels,
            d.tag_types.join(" + "),
        ));
        assert_eq!(
            d.cover,
            Some(CoverInfo {
                width: Some(1),
                height: Some(1),
                bytes: PNG_1X1.len() as u64,
                hash: crate::library::fingerprint::fnv1a(PNG_1X1),
            }),
            "{name}"
        );
        assert!(!d.extension_mismatch && !d.tags_disagree, "{name}");
        assert!(d.created_ms.is_some_and(|ms| ms > 0), "{name}");
    }
    let tag = |s: &str| s.to_owned();
    assert_eq!(
        seen,
        [
            (
                "tone.mp3",
                Some(44_100),
                None,
                None,
                Some(false),
                Some(1),
                tag("ID3v2.4")
            ),
            (
                "tone.flac",
                Some(44_100),
                Some(16),
                None,
                Some(true),
                Some(1),
                tag("Vorbis")
            ),
            (
                "tone.m4a",
                Some(44_100),
                None,
                Some(tag("AAC")),
                Some(false),
                Some(1),
                tag("MP4")
            ),
            (
                "tone.ogg",
                Some(44_100),
                None,
                None,
                Some(false),
                Some(1),
                tag("Vorbis")
            ),
            (
                "tone.opus",
                Some(48_000),
                None,
                None,
                Some(false),
                Some(1),
                tag("Vorbis")
            ),
            (
                "tone.wav",
                Some(44_100),
                Some(16),
                None,
                Some(true),
                Some(1),
                tag("ID3v2")
            ),
        ]
    );
}

/// A FLAC named `.mp3` reads as a FLAC, and says its extension lies; an
/// Opus named `.ogg` is no lie. A WMA named `.mp3` reads as a WMA, an MP3
/// named `.wma` as an MP3: both lie.
#[test]
fn reads_a_file_by_its_content_and_says_when_its_extension_lies() {
    let dir = tempfile::tempdir().unwrap();
    // Tagged as a FLAC, then named as an MP3.
    let flac = dir.path().join("lying.flac");
    tagged_copy("tone.flac", &flac, "Faux MP3");
    let lying = dir.path().join("lying.mp3");
    fs::rename(&flac, &lying).unwrap();
    let track = read(&lying).unwrap();
    assert_eq!(
        (
            track.format.as_str(),
            track.title.as_deref(),
            track.lossless
        ),
        ("FLAC", Some("Faux MP3"), Some(true))
    );
    assert!(track.details.extension_mismatch);

    let opus = dir.path().join("opus.ogg");
    fs::copy(fixture("tone.opus"), &opus).unwrap();
    let track = read(&opus).unwrap();
    assert_eq!(track.format, "Opus");
    assert!(!track.details.extension_mismatch);

    let wma = dir.path().join("wma.mp3");
    fs::copy(fixture("tone.wma"), &wma).unwrap();
    let track = read(&wma).unwrap();
    assert_eq!(
        (track.format.as_str(), track.duration_ms),
        ("WMA", Some(929))
    );
    assert!(track.details.extension_mismatch);

    let mp3 = dir.path().join("mp3.wma");
    fs::copy(fixture("tone.mp3"), &mp3).unwrap();
    let track = read(&mp3).unwrap();
    assert_eq!(track.format, "MP3");
    assert!(track.details.extension_mismatch);
}

/// KAN-125: an MP3 in a WAV header is lossy, and a file named `.mp3` is an
/// MP3. One named `.wav` stays a WAV, whose codec is said. Their ID3v1 is
/// after the end of the WAV, where a WAV has none.
#[test]
fn an_mp3_in_a_wav_header_is_lossy_and_its_tags_are_read() {
    let dir = tempfile::tempdir().unwrap();
    let alone = mp3_in_wav(&[]);
    let tagged = [alone.clone(), id3v1("All That She Wants", "Ace of Base")].concat();
    let of = |name: &str, bytes: &[u8]| {
        let path = dir.path().join(name);
        fs::write(&path, bytes).unwrap();
        let track = read(&path).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(track.lossless, Some(false), "{name}");
        assert_eq!(track.bit_depth, None, "{name}");
        assert_eq!(track.bitrate_kbps, Some(64), "{name}");
        assert!(track.duration_ms.is_some_and(|ms| ms > 800), "{name}");
        assert!(!track.details.extension_mismatch, "{name}");
        (
            track.format,
            track.codec.unwrap_or_default(),
            track.title.unwrap_or_default(),
            track.artist.unwrap_or_default(),
            track.details.tag_types.join(" + "),
        )
    };
    let said = |texts: [&str; 5]| texts.map(str::to_owned).into();
    let nothing: (String, String, String, String, String) = said(["MP3", "", "", "", ""]);
    assert_eq!(of("alone.mp3", &alone), nothing);
    assert_eq!(
        of("tagged.mp3", &tagged),
        said(["MP3", "", "All That She Wants", "Ace of Base", "ID3v1"])
    );
    assert_eq!(of("alone.wav", &alone), said(["WAV", "MP3", "", "", ""]));
    assert_eq!(
        of("tagged.wav", &tagged),
        said(["WAV", "MP3", "All That She Wants", "Ace of Base", "ID3v1"])
    );
    // Its samples not counted: lofty refuses it as a WAV, yet it plays.
    let mp3 = fs::read(fixture("tone.mp3")).unwrap();
    let uncounted = wav(&mp3, 0x55, u32::try_from(mp3.len()).unwrap(), &[]);
    assert_eq!(
        of("uncounted.wav", &uncounted),
        said(["WAV", "MP3", "", "", ""])
    );
}

/// KAN-125: the tags a WAV has of its own come first, whatever its name: it
/// is then read, and written, as the WAV it is.
#[test]
fn an_mp3_in_a_wav_with_its_own_tags_stays_a_wav() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = [
        mp3_in_wav(&riff_info("Eyes On Me", "Faye Wong")),
        id3v1("Eyes", "Faye"),
    ]
    .concat();
    for (name, lies) in [("own.mp3", true), ("own.wav", false)] {
        let path = dir.path().join(name);
        fs::write(&path, &bytes).unwrap();
        let track = read(&path).unwrap();
        assert_eq!(
            (
                track.format.as_str(),
                track.codec.as_deref(),
                track.lossless
            ),
            ("WAV", Some("MP3"), Some(false)),
            "{name}"
        );
        assert_eq!(
            (track.title.as_deref(), track.artist.as_deref()),
            (Some("Eyes On Me"), Some("Faye Wong")),
            "{name}"
        );
        assert_eq!(track.details.extension_mismatch, lies, "{name}");
    }
}

/// KAN-125: a WAV of samples is lossless; of another codec, it is not, and
/// its bits say nothing.
#[test]
fn tells_the_codec_of_a_wav() {
    assert_eq!(read(&fixture("tone.wav")).unwrap().lossless, Some(true));
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("phone.wav");
    let fact = [b"fact\x04\0\0\0".as_slice(), &8_000_u32.to_le_bytes()].concat();
    fs::write(&path, wav(&[0x55; 8_000], 0x06, 8_000, &fact)).unwrap();
    let track = read(&path).unwrap();
    assert_eq!(
        (
            track.format.as_str(),
            track.codec.as_deref(),
            track.lossless,
            track.bit_depth
        ),
        ("WAV", Some("A-law"), Some(false), None)
    );
    let of = |format| {
        let codec = Codec::of_wav(format);
        (codec.name, codec.lossless)
    };
    assert_eq!(of(WavFormat::PCM), (None, true));
    assert_eq!(of(WavFormat::IEEE_FLOAT), (None, true));
    assert_eq!(of(WavFormat::Other(0x07)), (Some("µ-law"), false));
    assert_eq!(of(WavFormat::Other(0x50)), (Some("MP2"), false));
    assert_eq!(of(WavFormat::Other(0x55)), (Some("MP3"), false));
    assert_eq!(of(WavFormat::Other(0xF1AC)), (Some("FLAC"), true));
    // Unknown: compressed, and nearly always with a loss.
    assert_eq!(of(WavFormat::Other(0x31)), (None, false));
}

/// Two blocks disagree on the title, the artist, the album, the year or
/// the track; an ID3v1 block keeps 30 Latin-1 characters of a text.
#[test]
fn tells_when_two_blocks_of_tags_disagree() {
    let block = |tag_type: TagType, title: &str, track: u32| {
        let mut tag = Tag::new(tag_type);
        tag.set_title(title.to_owned());
        tag.set_track(track);
        tag
    };
    let v2 = |title: &str| block(TagType::Id3v2, title, 3);
    let v1 = |title: &str| block(TagType::Id3v1, title, 3);
    let long = "A Love Supreme, Part I: Acknowledgement";
    assert!(!tags_disagree(&[v2("So What"), v1("so what ")]));
    assert!(tags_disagree(&[v2("So What"), v1("Freddie Freeloader")]));
    // ID3v1 cut the title: it agrees with the whole one.
    let cut: String = long.chars().take(30).collect();
    assert!(!tags_disagree(&[v2(long), v1(&cut)]));
    // A title ID3v1 cannot hold is not compared.
    assert!(!tags_disagree(&[v2("Ōkami"), v1("?kami")]));
    // Without ID3v1, the whole texts compare.
    assert!(tags_disagree(&[v2(long), block(TagType::Ape, &cut, 3)]));
    assert!(tags_disagree(&[
        v2("So What"),
        block(TagType::Ape, "So What", 4)
    ]));
    // A value missing on one side says nothing.
    assert!(!tags_disagree(&[v2("So What"), Tag::new(TagType::Ape)]));
    assert!(!tags_disagree(&[v2("So What")]));
}

#[test]
fn names_the_blocks_codecs_and_formats_kept_without_loss() {
    assert_eq!(tag_type_name(TagType::Id3v2, Some(3)), "ID3v2.3");
    assert_eq!(tag_type_name(TagType::Id3v2, Some(9)), "ID3v2");
    assert_eq!(
        [
            TagType::Id3v1,
            TagType::Ape,
            TagType::RiffInfo,
            TagType::AiffText,
            TagType::Mp4Ilst
        ]
        .map(|t| tag_type_name(t, None)),
        ["ID3v1", "APE", "RIFF INFO", "AIFF", "MP4"]
    );
    assert_eq!(
        [Mp4Codec::AAC, Mp4Codec::ALAC, Mp4Codec::MP3, Mp4Codec::FLAC].map(codec_name),
        ["AAC", "ALAC", "MP3", "FLAC"]
    );
    assert!(Codec::of_mp4(Mp4Codec::ALAC).lossless);
    assert!(!Codec::of_mp4(Mp4Codec::AAC).lossless);
    assert_eq!(lossless(FileType::Mp4), None);
    assert_eq!(lossless(FileType::Ape), Some(true));
    assert_eq!(lossless(FileType::Mpc), Some(false));
}

/// KAN-49: the rating each player writes reads as its stars, whatever the
/// block and the scale; a play counter alone is no rating.
#[test]
fn reads_the_rating_each_player_writes() {
    use crate::library::rating::tests::{Ratings, add_ratings, popm, txxx};
    use crate::library::rating::{PICARD_EMAIL, WMP_EMAIL};
    use lofty::mp4::AtomData;

    let dir = tempfile::tempdir().unwrap();
    let cases: Vec<(&str, Ratings, Option<u8>)> = vec![
        // Windows Media Player and the Explorer, MusicBee, MediaMonkey's
        // half star, Picard, a play counter only.
        (
            "tone.mp3",
            Ratings::Id3v2(vec![popm(WMP_EMAIL, 196, 0)]),
            Some(4),
        ),
        (
            "tone.mp3",
            Ratings::Id3v2(vec![popm("MusicBee", 128, 9)]),
            Some(3),
        ),
        (
            "tone.mp3",
            Ratings::Id3v2(vec![popm("no@email", 54, 7)]),
            Some(2),
        ),
        (
            "tone.mp3",
            Ratings::Id3v2(vec![popm(PICARD_EMAIL, 153, 0)]),
            Some(3),
        ),
        ("tone.mp3", Ratings::Id3v2(vec![popm("x@y", 0, 12)]), None),
        // Strawberry, Clementine: FMPS; an APE block.
        (
            "tone.mp3",
            Ratings::Id3v2(vec![txxx("FMPS_Rating", "0.8")]),
            Some(4),
        ),
        ("tone.mp3", Ratings::Ape("60"), Some(3)),
        (
            "tone.wav",
            Ratings::Id3v2(vec![popm(WMP_EMAIL, 64, 0)]),
            Some(2),
        ),
        // foobar2000 (1 to 5), MusicBee and MediaMonkey (0 to 100).
        ("tone.flac", Ratings::Vorbis(vec![("RATING", "5")]), Some(5)),
        (
            "tone.flac",
            Ratings::Vorbis(vec![("RATING", "60")]),
            Some(3),
        ),
        (
            "tone.ogg",
            Ratings::Vorbis(vec![("FMPS_RATING", "0.4")]),
            Some(2),
        ),
        (
            "tone.opus",
            Ratings::Vorbis(vec![("RATING:quodlibet@lists.sacredchao.net", "0.6")]),
            Some(3),
        ),
        (
            "tone.m4a",
            Ratings::Mp4(AtomData::UTF8("80".into())),
            Some(4),
        ),
    ];
    for (i, (name, ratings, stars)) in cases.into_iter().enumerate() {
        let path = dir.path().join(format!("{i}-{name}"));
        tagged_copy(name, &path, "Rated");
        assert_eq!(read(&path).unwrap().details.rating, None, "{name}");
        add_ratings(&path, ratings);
        let track = read(&path).unwrap();
        assert_eq!(track.details.rating, stars, "{i}: {name}");
        assert_eq!(track.title.as_deref(), Some("Rated"));
    }
}

/// `head` and then the sound of tone.mp3, written as `name` in `dir`: the
/// damaged files of KAN-97.
pub(crate) fn damaged_mp3(dir: &Path, name: &str, head: &[u8]) -> PathBuf {
    let path = dir.join(name);
    let mut bytes = head.to_vec();
    bytes.extend(fs::read(fixture("tone.mp3")).unwrap());
    fs::write(&path, bytes).unwrap();
    path
}

/// A Lyrics3v2 block (KAN-138), as old taggers wrote them at the end of an
/// MP3: the indications field of the first version of the format, two
/// characters, and a CRC field no version names.
pub(crate) fn lyrics3v2(fields: &[(&str, &str)]) -> Vec<u8> {
    let mut block = b"LYRICSBEGIN".to_vec();
    for (id, value) in fields {
        block.extend_from_slice(id.as_bytes());
        block.extend_from_slice(format!("{:05}", value.len()).as_bytes());
        block.extend_from_slice(value.as_bytes());
    }
    let size = block.len();
    block.extend_from_slice(format!("{size:06}LYRICS200").as_bytes());
    block
}

#[test]
fn leaves_aside_the_lyrics3_blocks_of_an_mp3() {
    use crate::library::id3v2_year::tests::{latin1, tag};
    use crate::library::sound::tests::id3v1;
    let dir = tempfile::tempdir().unwrap();
    let head = tag(
        3,
        &[
            (b"TIT2", latin1("So What")),
            (b"TPE1", latin1("Miles Davis")),
        ],
    );
    let path = damaged_mp3(dir.path(), "lyrics3.mp3", &head);
    let mut bytes = fs::read(&path).unwrap();
    bytes.extend(lyrics3v2(&[
        ("IND", "00"),
        ("EAL", "Another Album"),
        ("ETT", "Another Title"),
        ("EAR", "Another Artist"),
        ("CRC", "23FC3B11"),
    ]));
    bytes.extend(id3v1("So What", "Miles Davis"));
    fs::write(&path, bytes).unwrap();
    let track = read_track(&path, stamp_of(&path)).unwrap();
    assert_eq!(track.title.as_deref(), Some("So What"));
    assert_eq!(track.artist.as_deref(), Some("Miles Davis"));
    assert_eq!(track.album, None);
    assert_eq!(track.details.tag_types, ["ID3v2.3", "ID3v1"]);
    assert!(!track.details.tags_disagree);
    assert!(!track.details.tags_unreadable);
}

/// Whether lofty's default read fails on the file: the case is a damaged one.
fn fails_by_default(path: &Path) -> bool {
    let file = fs::File::open(path).unwrap();
    let options = ParseOptions::new().parsing_mode(ParsingMode::BestAttempt);
    read_lofty(file, None, FileType::from_path(path), options).is_err()
}

#[test]
fn reads_the_tags_leniently_when_a_date_is_written_badly() {
    use crate::library::id3v2_year::tests::{latin1, tag};
    let dir = tempfile::tempdir().unwrap();
    for (date, year) in [
        ("12/22/2011", Some(2011)),
        ("2005.12.xx", Some(2005)),
        ("vers 1970-75", None),
    ] {
        let path = damaged_mp3(
            dir.path(),
            "date.mp3",
            &tag(
                3,
                &[
                    (b"TIT2", latin1("So What")),
                    (b"TPE1", latin1("Miles Davis")),
                    (b"TYER", latin1(date)),
                ],
            ),
        );
        assert!(fails_by_default(&path), "{date}");
        let track = read_track(&path, stamp_of(&path)).unwrap();
        assert_eq!(track.format, "MP3", "{date}");
        assert_eq!(track.title.as_deref(), Some("So What"), "{date}");
        assert_eq!(track.artist.as_deref(), Some("Miles Davis"), "{date}");
        assert_eq!(track.year, year, "{date}");
        assert!(track.duration_ms.is_some(), "{date}");
        assert!(!track.details.tags_unreadable, "{date}");
    }
}

#[test]
fn reads_the_tags_leniently_when_a_frame_is_cut_short() {
    use crate::library::id3v2_year::tests::{latin1, tag};
    let dir = tempfile::tempdir().unwrap();
    // A comment cut before its language: lofty 0.26 leaves it in its
    // lenient read, and keeps the rest of the tag.
    let comment = tag(3, &[(b"TIT2", latin1("So What")), (b"COMM", vec![0, b'e'])]);
    let path = damaged_mp3(dir.path(), "comment.mp3", &comment);
    assert!(fails_by_default(&path));
    let track = read_track(&path, stamp_of(&path)).unwrap();
    assert_eq!(track.title.as_deref(), Some("So What"));
    assert!(!track.details.tags_unreadable);
}

#[test]
fn reads_the_sound_without_the_tags_when_they_do_not_read_at_all() {
    use crate::library::id3v2_year::tests::{latin1, tag};
    let dir = tempfile::tempdir().unwrap();
    // A comment in a text encoding ID3v2 does not have.
    let encoding = tag(
        3,
        &[
            (b"TIT2", latin1("So What")),
            (b"COMM", vec![9, b'e', b'n', b'g', 0, b'x']),
        ],
    );
    // An album said to be in UTF-8, which it is not.
    let utf8 = tag(
        4,
        &[
            (b"TIT2", latin1("So What")),
            (b"TALB", vec![3, 0xff, 0xfe, 0xfd]),
        ],
    );
    for (name, head) in [("encoding.mp3", encoding), ("utf8.mp3", utf8)] {
        let path = damaged_mp3(dir.path(), name, &head);
        assert!(fails_by_default(&path), "{name}");
        let track = read_track(&path, stamp_of(&path)).unwrap();
        assert_eq!(track.format, "MP3", "{name}");
        assert_eq!(track.title, None, "{name}");
        assert!(track.duration_ms.is_some(), "{name}");
        assert!(track.details.tags_unreadable, "{name}");
        assert!(track.details.tag_types.is_empty(), "{name}");
    }
}

#[test]
fn reads_as_its_extension_says_a_file_its_content_misleads() {
    use crate::library::id3v2_year::tests::{latin1, tag};
    let dir = tempfile::tempdir().unwrap();
    // Bytes between the tag and the sound that look like AAC.
    let mut junk = tag(3, &[(b"TIT2", latin1("So What"))]);
    junk.extend_from_slice(&[0xff, 0xf1, 0x50, 0x80, 0x00, 0x1f, 0xfc, 0x00]);
    // A RIFF header cut short before the sound.
    let riff = b"RIFF\x24\x00\x00\x00WAVEfmt ".to_vec();
    for (name, head, title) in [
        ("junk.mp3", junk, Some("So What")),
        ("riff.mp3", riff, None),
    ] {
        let path = damaged_mp3(dir.path(), name, &head);
        assert!(fails_by_default(&path), "{name}");
        let track = read_track(&path, stamp_of(&path)).unwrap();
        assert_eq!(track.format, "MP3", "{name}");
        assert_eq!(track.title.as_deref(), title, "{name}");
        assert!(track.duration_ms.is_some(), "{name}");
        assert!(!track.details.tags_unreadable, "{name}");
        assert!(!track.details.extension_mismatch, "{name}");
    }
}

#[test]
fn a_file_that_reads_in_no_way_is_said_as_the_first_read_said() {
    let dir = tempfile::tempdir().unwrap();
    let page = dir.path().join("page.mp3");
    fs::write(&page, b"<html><body>404 Not Found</body></html>").unwrap();
    let empty = dir.path().join("empty.mp3");
    fs::write(&empty, b"").unwrap();
    for path in [page, empty] {
        let error = read_track(&path, stamp_of(&path)).unwrap_err();
        assert_eq!(error.kind, ReadErrorKind::Content, "{path:?}");
    }
}

/// A track number of four billion would have the interface count to it
/// (KAN-84): past the editor's numbers, a tag's number is left out.
#[test]
fn a_giant_number_is_left_out() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = dir.path().join(name);
        tagged_copy(name, &path, "So What");
        let mut file = lofty::read_from_path(&path).unwrap();
        let tag = file.primary_tag_mut().unwrap();
        // An MP4 keeps its numbers on 16 bits.
        let huge = if name.ends_with(".m4a") {
            u32::from(u16::MAX)
        } else {
            u32::MAX
        };
        tag.set_track(huge);
        tag.set_track_total(huge);
        tag.set_disk(MAX_NUMBER + 1);
        tag.set_disk_total(MAX_NUMBER);
        file.save_to_path(&path, WriteOptions::default()).unwrap();
        let raw = lofty::read_from_path(&path).unwrap();
        assert_eq!(raw.primary_tag().unwrap().track(), Some(huge), "{name}");

        let track = read(&path).unwrap();
        assert_eq!(track.track_number, None, "{name}");
        assert_eq!(track.disc_number, None, "{name}");
        assert_eq!(track.details.track_total, None, "{name}");
        assert_eq!(track.details.disc_total, Some(MAX_NUMBER), "{name}");
        assert_eq!(track.title.as_deref(), Some("So What"), "{name}");
    }
    assert_eq!(bounded_year(Some(0)), None);
    assert_eq!(bounded_year(Some(2021)), Some(2021));
    assert_eq!(bounded_year(Some(10_000)), None);
}

/// How a test file writes its numbers with a zero before them (KAN-140):
/// the track's « 03/12 » and the disc's « 01/02 », each block its own way.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Padded {
    /// TRCK and TPOS, in an ID3v2.4 or ID3v2.3 block.
    Id3v2 { v23: bool },
    /// Track and Disc, in an APE block of an MP3.
    Ape,
    /// TRACKNUMBER « 03 » and its own TRACKTOTAL, DISCNUMBER « 01/02 ».
    Vorbis,
}

/// The fixtures and blocks of KAN-140.
pub(crate) const PADDED: &[(&str, Padded)] = &[
    ("tone.mp3", Padded::Id3v2 { v23: false }),
    ("tone.mp3", Padded::Id3v2 { v23: true }),
    ("tone.mp3", Padded::Ape),
    ("tone.wav", Padded::Id3v2 { v23: false }),
    ("tone.flac", Padded::Vorbis),
    ("tone.ogg", Padded::Vorbis),
    ("tone.opus", Padded::Vorbis),
];

/// Writes into `path`, a fixture tagged by `tagged_copy`, its numbers with
/// a zero before them, as `padded` says.
pub(crate) fn pad_numbers(path: &Path, padded: Padded) {
    use lofty::ape::{ApeItem, ApeTag};
    use lofty::id3::v2::{Frame, FrameId, Id3v2Tag, TextInformationFrame};
    use lofty::ogg::tag::VorbisComments;
    fn pad_id3v2(tag: &mut Id3v2Tag) {
        for (id, value) in [("TRCK", "03/12"), ("TPOS", "01/02")] {
            tag.insert(Frame::Text(TextInformationFrame::new(
                FrameId::new(id).unwrap().into_owned(),
                lofty::TextEncoding::UTF8,
                value.to_owned(),
            )));
        }
    }
    fn pad_vorbis(comments: &mut VorbisComments) {
        for (key, value) in [
            ("TRACKNUMBER", "03"),
            ("TRACKTOTAL", "12"),
            ("DISCNUMBER", "01/02"),
        ] {
            comments.insert(key.to_owned(), value.to_owned());
        }
    }
    let options = ParseOptions::new().implicit_conversions(false);
    let mut io = fs::File::open(path).unwrap();
    let extension = path.extension().unwrap().to_str().unwrap();
    match (padded, extension) {
        (Padded::Id3v2 { v23 }, "mp3") => {
            let mut file = lofty::mpeg::MpegFile::read_from(&mut io, options).unwrap();
            pad_id3v2(file.id3v2_mut().unwrap());
            drop(io);
            let write = WriteOptions::default().use_id3v23(v23);
            file.save_to_path(path, write).unwrap();
        }
        (Padded::Id3v2 { v23 }, "wav") => {
            let mut file = lofty::iff::wav::WavFile::read_from(&mut io, options).unwrap();
            pad_id3v2(file.id3v2_mut().unwrap());
            drop(io);
            let write = WriteOptions::default().use_id3v23(v23);
            file.save_to_path(path, write).unwrap();
        }
        (Padded::Ape, "mp3") => {
            drop(io);
            let mut ape = ApeTag::new();
            ape.set_title("So What".to_owned());
            for (key, value) in [("Track", "03/12"), ("Disc", "01/02")] {
                let item = ApeItem::new(key.to_owned(), ItemValue::Text(value.to_owned()));
                ape.insert(item.unwrap());
            }
            ape.save_to_path(path, WriteOptions::default()).unwrap();
        }
        (Padded::Vorbis, "flac") => {
            let mut file = lofty::flac::FlacFile::read_from(&mut io, options).unwrap();
            pad_vorbis(file.vorbis_comments_mut().unwrap());
            drop(io);
            file.save_to_path(path, WriteOptions::default()).unwrap();
        }
        (Padded::Vorbis, "ogg") => {
            let mut file = lofty::ogg::VorbisFile::read_from(&mut io, options).unwrap();
            pad_vorbis(file.vorbis_comments_mut());
            drop(io);
            file.save_to_path(path, WriteOptions::default()).unwrap();
        }
        (Padded::Vorbis, "opus") => {
            let mut file = lofty::ogg::OpusFile::read_from(&mut io, options).unwrap();
            pad_vorbis(file.vorbis_comments_mut());
            drop(io);
            file.save_to_path(path, WriteOptions::default()).unwrap();
        }
        other => panic!("no such case: {other:?}"),
    }
    let written = numbers_written(path);
    assert!(
        written.iter().any(|field| field.ends_with("=03")),
        "{written:?}"
    );
}

/// An MP3 whose ID3v2 block lofty reads its own way (KAN-141): its name,
/// its block (a version and frames), and the frames to stay as the file
/// wrote them.
pub(crate) struct OwnWay {
    pub name: &'static str,
    pub version: u8,
    pub frames: Vec<(&'static [u8], Vec<u8>)>,
    pub kept: &'static [&'static str],
}

impl OwnWay {
    /// Its ID3v2 block.
    pub(crate) fn head(&self) -> Vec<u8> {
        crate::library::id3v2_year::tests::tag(self.version, &self.frames)
    }
}

/// The MP3s of KAN-141, each made of `tone.mp3` and an ID3v2 block.
pub(crate) fn written_their_way() -> Vec<OwnWay> {
    use crate::library::id3v2_year::tests::latin1;
    let title = || (&b"TIT2"[..], latin1("So What"));
    let utf16 = |text: &str| -> Vec<u8> {
        let mut data = vec![1, 0xFF, 0xFE];
        data.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        data
    };
    let worded = |language: &[u8], description: &str, text: &str| -> Vec<u8> {
        [
            &[0],
            language,
            description.as_bytes(),
            &[0],
            text.as_bytes(),
        ]
        .concat()
    };
    let own = |name, frames: &[(&'static [u8], Vec<u8>)], kept| OwnWay {
        name,
        version: if name == "v24.mp3" { 4 } else { 3 },
        frames: frames.to_vec(),
        kept,
    };
    vec![
        // Frames of ID3v2.4 that ID3v2.3 does not have.
        own(
            "v24.mp3",
            &[
                title(),
                (b"TDRL", latin1("2019-05-17")),
                (b"TSOP", latin1("Davis, Miles")),
                (b"TCON", latin1("(36)Game")),
            ],
            &["TDRL", "TSOP", "TCON"],
        ),
        // Languages lofty refuses to write: zeros, a dot, bytes at random.
        own(
            "languages.mp3",
            &[
                title(),
                (b"COMM", worded(&[0, 0, 0], "", "hello")),
                (b"COMM", worded(b"t. ", "Note", "Live")),
                (b"USLT", worded(&[1, 2, 3], "", "La la")),
            ],
            &["COMM", "USLT"],
        ),
        // Years written as whole dates, which lofty refuses as a timestamp
        // or reads as a day.
        own(
            "dotted.mp3",
            &[
                title(),
                (b"TYER", latin1("2015.03.25")),
                (b"TORY", latin1("1999.01.01")),
            ],
            &["TYER", "TORY", "TDRC", "TDOR"],
        ),
        own(
            "slashed.mp3",
            &[title(), (b"TYER", utf16("03/25/2015"))],
            &["TYER", "TDRC"],
        ),
        own(
            "letter.mp3",
            &[title(), (b"TYER", latin1("o3/25/2015"))],
            &["TYER", "TDRC"],
        ),
        own(
            "american.mp3",
            &[title(), (b"TYER", latin1("12/22/2011"))],
            &["TYER", "TDRC"],
        ),
        // A day and an hour, which lofty joins to the year.
        own(
            "day.mp3",
            &[
                title(),
                (b"TYER", latin1("2015")),
                (b"TDAT", latin1("2503")),
                (b"TIME", latin1("1200")),
            ],
            &["TYER", "TDAT", "TIME", "TDRC"],
        ),
        // Numbers lofty does not read as numbers.
        own(
            "disc.mp3",
            &[title(), (b"TPOS", latin1("/1")), (b"TRCK", latin1("A1"))],
            &["TPOS", "TRCK"],
        ),
        own(
            "site.mp3",
            &[title(), (b"TPOS", latin1("@Some blog [x]"))],
            &["TPOS"],
        ),
        // A genre of ID3v1's list, which lofty reads as its name.
        own(
            "genre.mp3",
            &[title(), (b"TCON", latin1("(13)"))],
            &["TCON"],
        ),
    ]
}

/// The frames named `ids` of the file's ID3v2 block as it writes them,
/// lofty told not to convert them: « TYER 2015.03.25 », « COMM [88, 88, 88]
/// Note: Live ».
pub(crate) fn frames_written(path: &Path, ids: &[&str]) -> Vec<String> {
    use lofty::id3::v2::Frame;
    let options = ParseOptions::new()
        .implicit_conversions(false)
        .read_properties(false);
    let mut io = fs::File::open(path).unwrap();
    let file = lofty::mpeg::MpegFile::read_from(&mut io, options).unwrap();
    let mut frames: Vec<String> = file
        .id3v2()
        .into_iter()
        .flatten()
        .filter(|frame| ids.contains(&frame.id().as_str()))
        .map(|frame| {
            let id = frame.id().as_str();
            match frame {
                Frame::Text(f) => format!("{id} {}", f.value),
                Frame::Timestamp(f) => format!("{id} {}", f.timestamp),
                Frame::Comment(f) => {
                    format!("{id} {:?} {}: {}", f.language, f.description, f.content)
                }
                Frame::UnsynchronizedText(f) => {
                    format!("{id} {:?} {}: {}", f.language, f.description, f.content)
                }
                other => format!("{other:?}"),
            }
        })
        .collect();
    frames.sort();
    frames
}

/// What `frames_written` gives once the file is written: the same, but the
/// languages lofty cannot write, written as an unknown one.
pub(crate) fn frames_once_written(own: &OwnWay, before: Vec<String>) -> Vec<String> {
    if own.name != "languages.mp3" {
        return before;
    }
    let mut after: Vec<String> = [
        "COMM [88, 88, 88] : hello",
        "COMM [88, 88, 88] Note: Live",
        "USLT [88, 88, 88] : La la",
    ]
    .map(str::to_owned)
    .to_vec();
    after.sort();
    after
}

/// The numbers of every block of the file as it writes them, lofty told
/// not to read them as numbers.
pub(crate) fn numbers_written(path: &Path) -> Vec<String> {
    let file = lofty::probe::Probe::open(path)
        .unwrap()
        .options(ParseOptions::new().implicit_conversions(false))
        .read()
        .unwrap();
    let mut fields: Vec<String> = file
        .tags()
        .iter()
        .flat_map(|tag| {
            tag.items()
                .filter(|item| {
                    matches!(
                        item.key(),
                        ItemKey::TrackNumber
                            | ItemKey::TrackTotal
                            | ItemKey::DiscNumber
                            | ItemKey::DiscTotal
                    )
                })
                .map(|item| {
                    let value = item.value().text().unwrap_or_default();
                    format!("{:?} {:?}={value}", tag.tag_type(), item.key())
                })
        })
        .collect();
    fields.sort();
    fields
}
