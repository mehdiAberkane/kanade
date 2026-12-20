use std::path::PathBuf;

use image::codecs::jpeg::JpegEncoder;
use lofty::config::WriteOptions;

use super::*;
use crate::library::sound::tests::{add_id3v1_comment, id3v1, id3v1_comment, mp3_in_wav};
use crate::library::track::tests::{FIXTURES, PNG_1X1, fixture, stamp_of, tagged_copy};
use crate::library::track::{read_cover, read_track};

/// A small JPEG of one colour, as Kanade would make one.
fn jpeg(red: u8) -> Vec<u8> {
    let image = image::RgbImage::from_pixel(8, 8, image::Rgb([red, 40, 90]));
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, 90)
        .encode_image(&image)
        .unwrap();
    out
}

fn copy_in(dir: &Path, name: &str) -> PathBuf {
    let path = dir.join(name);
    tagged_copy(name, &path, "So What");
    path
}

fn cover(path: &Path, picture: Option<&Picture>) -> Option<CoverWritten> {
    write_cover(path, stamp_of(path), picture).unwrap()
}

/// Every picture of the file, by type, as lofty reads them.
fn pictures(path: &Path) -> Vec<(PictureType, Vec<u8>)> {
    let file = lofty::read_from_path(path).unwrap();
    file.tags()
        .iter()
        .flat_map(Tag::pictures)
        .map(|p| (p.pic_type(), p.data().to_vec()))
        .collect()
}

#[test]
fn writes_the_cover_of_every_format_and_reads_it_back() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = copy_in(dir.path(), name);
        let red = jpeg(200);
        let done = cover(&path, Some(&jpeg_cover(red.clone()))).expect("written");
        // The cover before, for the undo: the fixture's PNG.
        assert_eq!(
            done.before.as_ref().map(Picture::data),
            Some(PNG_1X1),
            "{name}"
        );
        assert_eq!(read_cover(&path).as_deref(), Some(red.as_slice()), "{name}");
        let track = read_track(&path, stamp_of(&path)).unwrap();
        assert_eq!(done.track, track, "{name}");
        assert!(track.has_cover, "{name}");
        assert_eq!(track.title.as_deref(), Some("So What"), "{name}");
        // One cover, not two.
        assert_eq!(pictures(&path).len(), 1, "{name}: {:?}", pictures(&path));
        // Asked again: nothing to write.
        assert_eq!(cover(&path, Some(&jpeg_cover(red))), None, "{name}");
        assert!(!dir.path().join(".kanade-tags.tmp").exists(), "{name}");
    }
}

#[test]
fn takes_the_cover_out_then_puts_the_one_before_back() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = copy_in(dir.path(), name);
        let done = cover(&path, None).expect("taken out");
        assert_eq!(read_cover(&path), None, "{name}");
        assert!(
            !read_track(&path, stamp_of(&path)).unwrap().has_cover,
            "{name}"
        );
        assert_eq!(cover(&path, None), None, "{name}");
        // The undo: the picture found before, as it was.
        cover(&path, done.before.as_ref()).expect("put back");
        assert_eq!(read_cover(&path).as_deref(), Some(PNG_1X1), "{name}");
    }
}

#[test]
fn keeps_the_other_pictures_and_every_item() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = copy_in(dir.path(), name);
        let back = jpeg(10);
        {
            let mut file = lofty::read_from_path(&path).unwrap();
            let tag = file.primary_tag_mut().unwrap();
            tag.push_picture(
                Picture::unchecked(back.clone())
                    .pic_type(PictureType::CoverBack)
                    .mime_type(MimeType::Jpeg)
                    .build(),
            );
            tag.insert_text(ItemKey::Comment, "Garder".to_owned());
            file.save_to_path(&path, WriteOptions::default()).unwrap();
        }
        let red = jpeg(220);
        cover(&path, Some(&jpeg_cover(red.clone()))).expect("written");
        let found = pictures(&path);
        assert!(
            found.iter().any(|(_, data)| *data == back),
            "{name}: {found:?}"
        );
        assert!(found.iter().any(|(_, data)| *data == red), "{name}");
        assert_eq!(found.len(), 2, "{name}");
        let file = lofty::read_from_path(&path).unwrap();
        assert_eq!(
            file.primary_tag().unwrap().get_string(ItemKey::Comment),
            Some("Garder"),
            "{name}"
        );
        if *name == "tone.m4a" {
            // An MP4's cover is its first picture: replaced in place.
            assert_eq!(found[0].1, red);
        }
    }
}

#[test]
fn gives_a_cover_to_a_file_without_tags() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = dir.path().join(name);
        fs::copy(fixture(name), &path).unwrap();
        let red = jpeg(120);
        let done = cover(&path, Some(&jpeg_cover(red.clone()))).expect("written");
        assert_eq!(done.before, None, "{name}");
        assert_eq!(read_cover(&path).as_deref(), Some(red.as_slice()), "{name}");
    }
}

/// KAN-125: the cover of an MP3 in a WAV header goes in an ID3v2 in front,
/// and out of it.
#[test]
fn gives_a_cover_to_an_mp3_in_a_wav_header() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("riff.mp3");
    let original = [mp3_in_wav(&[]), id3v1("Old Song", "Old Band")].concat();
    fs::write(&path, &original).unwrap();
    let red = jpeg(120);
    let done = cover(&path, Some(&jpeg_cover(red.clone()))).expect("written");
    assert_eq!(read_cover(&path).as_deref(), Some(red.as_slice()));
    assert_eq!(done.track.title.as_deref(), Some("Old Song"));
    assert!(fs::read(&path).unwrap().ends_with(&original));
    cover(&path, None).expect("written");
    assert_eq!(read_cover(&path), None);
    let track = read_track(&path, stamp_of(&path)).unwrap();
    assert_eq!(track.title.as_deref(), Some("Old Song"));
}

/// KAN-132: the comment of 30 characters of an ID3v1 block, which lofty
/// cuts to 28, is put back whole: the cover is written, and undone.
#[test]
fn gives_a_cover_to_an_mp3_whose_id3v1_has_a_long_comment() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.mp3");
    let block = add_id3v1_comment(&path, b"Ripped by someone, 30 letters!");
    let red = jpeg(120);
    let done = cover(&path, Some(&jpeg_cover(red.clone()))).expect("written");
    assert_eq!(read_cover(&path).as_deref(), Some(red.as_slice()));
    assert_eq!(id3v1_comment(&path), block[97..127]);
    cover(&path, done.before.as_ref()).expect("written");
    assert_eq!(read_cover(&path).as_deref(), Some(PNG_1X1));
    assert_eq!(id3v1_comment(&path), block[97..127]);
}

#[test]
fn leaves_the_audio_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let kept = dir.path().join(format!("kept-{name}"));
        tagged_copy(name, &kept, "So What");
        let path = dir.path().join(name);
        fs::copy(&kept, &path).unwrap();
        cover(&path, Some(&jpeg_cover(jpeg(30)))).expect("written");
        if name.ends_with(".m4a") {
            // lofty lays the atoms out anew: the audio is the same bytes.
            assert!(mdat(&kept) == mdat(&path), "{name}: the audio changed");
            continue;
        }
        for file in [&kept, &path] {
            for tag_type in [
                TagType::Id3v2,
                TagType::Id3v1,
                TagType::Ape,
                TagType::VorbisComments,
                TagType::Mp4Ilst,
                TagType::RiffInfo,
            ] {
                // A tag the format cannot hold: nothing to remove.
                let _ = tag_type.remove_from_path(file, WriteOptions::default());
            }
            if file.extension().is_some_and(|e| e == "flac") {
                let mut flac = FlacFile::read_from(
                    &mut fs::File::open(file).unwrap(),
                    lofty::config::ParseOptions::new(),
                )
                .unwrap();
                flac.remove_pictures();
                flac.save_to_path(file, WriteOptions::default()).unwrap();
            }
        }
        assert!(
            fs::read(&kept).unwrap() == fs::read(&path).unwrap(),
            "{name}: the audio changed"
        );
    }
}

/// The audio of an MP4 file: its `mdat` atom.
fn mdat(path: &Path) -> Vec<u8> {
    let bytes = fs::read(path).unwrap();
    let mut at = 0;
    while at + 8 <= bytes.len() {
        let size = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        if &bytes[at + 4..at + 8] == b"mdat" {
            return bytes[at + 8..at + size].to_vec();
        }
        at += size;
    }
    panic!("no mdat in {}", path.display());
}

#[test]
fn refuses_what_the_tags_refuse() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.flac");
    let red = jpeg_cover(jpeg(1));
    let old = FileStamp {
        size: 1,
        modified_ms: 1,
    };
    assert_eq!(write_cover(&path, old, Some(&red)), Err(Refusal::Changed));
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions.clone()).unwrap();
    assert_eq!(
        write_cover(&path, stamp_of(&path), Some(&red)),
        Err(Refusal::ReadOnly)
    );
    #[allow(
        clippy::permissions_set_readonly_false,
        reason = "on Windows, it only clears the read-only attribute"
    )]
    permissions.set_readonly(false);
    fs::set_permissions(&path, permissions).unwrap();
    let text = dir.path().join("notes.txt");
    fs::write(&text, "pas de musique").unwrap();
    assert_eq!(
        write_cover(&text, stamp_of(&text), Some(&red)),
        Err(Refusal::Unsupported)
    );
}

/// What the check refuses, each on its own: the copy read back must be the
/// file with its cover, and nothing else changed.
#[test]
fn refuses_a_copy_that_is_not_the_file_with_its_cover() {
    let dir = tempfile::tempdir().unwrap();
    let mp3 = copy_in(dir.path(), "tone.mp3");
    let flac = copy_in(dir.path(), "tone.flac");
    let read = |path: &Path| lofty::read_from_path(path).unwrap();
    let red = jpeg_cover(jpeg(200));
    // The copy as it should be: the same file, the red cover in place of
    // the PNG.
    let written = |change: &dyn Fn(&mut Tag)| {
        let mut file = read(&mp3);
        let tag = file.primary_tag_mut().unwrap();
        tag.remove_picture_type(PictureType::CoverFront);
        tag.push_picture(red.clone());
        change(tag);
        file
    };
    let refused =
        |before: &TaggedFile, after: &TaggedFile, cover: Option<&Picture>| match check_cover(
            before, after, cover,
        ) {
            Err(Refusal::Differs { what }) => what,
            other => panic!("{other:?}"),
        };
    let before = read(&mp3);
    assert!(check_cover(&before, &written(&|_| ()), Some(&red)).is_ok());

    assert_eq!(
        refused(&before, &read(&flac), Some(&red)),
        Difference::Sound
    );
    let mut gone = written(&|_| ());
    gone.remove(TagType::Id3v2);
    assert_eq!(
        refused(&before, &gone, Some(&red)),
        Difference::BlockMissing
    );
    let retitled = written(&|tag| tag.set_title("Autre".to_owned()));
    assert_eq!(refused(&before, &retitled, Some(&red)), Difference::Items);
    let mut added = written(&|_| ());
    let mut ape = Tag::new(TagType::Ape);
    ape.set_title("So What".to_owned());
    added.insert_tag(ape);
    assert_eq!(refused(&before, &added, Some(&red)), Difference::BlockAdded);
    assert_eq!(
        refused(&before, &written(&|_| ()), Some(&jpeg_cover(jpeg(10)))),
        Difference::Cover
    );
    assert_eq!(refused(&before, &written(&|_| ()), None), Difference::Cover);

    // A back cover lost on the way.
    let mut with_back = read(&mp3);
    with_back.primary_tag_mut().unwrap().push_picture(
        Picture::unchecked(jpeg(10))
            .pic_type(PictureType::CoverBack)
            .mime_type(MimeType::Jpeg)
            .build(),
    );
    assert_eq!(
        refused(&with_back, &written(&|_| ()), Some(&red)),
        Difference::Pictures
    );

    // A block that held nothing but a front cover may go.
    let mut only_cover = read(&mp3);
    let mut ape = Tag::new(TagType::Ape);
    ape.push_picture(jpeg_cover(jpeg(30)));
    only_cover.insert_tag(ape);
    assert!(check_cover(&only_cover, &written(&|_| ()), Some(&red)).is_ok());
}

/// KAN-49: a new cover keeps every rating as it was, which lofty would
/// round (a POPM's half star) or drop (foobar2000's `RATING=5`); a copy
/// whose rating changed is refused.
#[test]
fn keeps_the_ratings_of_every_block() {
    use crate::library::rating::tests::{Ratings, add_ratings, popm, ratings_of};
    use crate::library::tag_write::Tagged;
    use lofty::mp4::AtomData;

    let dir = tempfile::tempdir().unwrap();
    let red = jpeg_cover(jpeg(200));
    let cases = vec![
        (
            "tone.mp3",
            Ratings::Id3v2(vec![popm("no@email", 54, 7), popm("x@y", 0, 2)]),
        ),
        ("tone.flac", Ratings::Vorbis(vec![("RATING", "5")])),
        ("tone.opus", Ratings::Vorbis(vec![("FMPS_RATING", "0.3")])),
        ("tone.m4a", Ratings::Mp4(AtomData::UTF8("70".into()))),
    ];
    for (name, ratings) in cases {
        let path = copy_in(dir.path(), name);
        add_ratings(&path, ratings);
        let before = ratings_of(&path);
        let stars = read_track(&path, stamp_of(&path)).unwrap().details.rating;
        let written = cover(&path, Some(&red)).expect("written");
        assert_eq!(ratings_of(&path), before, "{name}");
        assert_eq!(written.track.details.rating, stars, "{name}");
    }

    let path = copy_in(dir.path(), "tone.flac");
    let file = || lofty::read_from_path(&path).unwrap();
    let front = FrontCover { cover: None };
    let refused = front.check(
        &Tagged {
            file: file(),
            stars: None,
        },
        &Tagged {
            file: file(),
            stars: Some(3),
        },
        &None,
    );
    assert_eq!(
        refused,
        Err(Refusal::Differs {
            what: Difference::Rating
        })
    );
}

/// KAN-140: a number written « 03 » stays so, the cover written.
#[test]
fn keeps_the_numbers_as_the_file_wrote_them() {
    use crate::library::track::tests::{PADDED, numbers_written, pad_numbers};
    let dir = tempfile::tempdir().unwrap();
    for (i, (name, padded)) in PADDED.iter().enumerate() {
        let path = dir.path().join(format!("{i}-{name}"));
        tagged_copy(name, &path, "So What");
        pad_numbers(&path, *padded);
        let before = numbers_written(&path);
        cover(&path, Some(&jpeg_cover(jpeg(200)))).expect("written");
        assert_eq!(numbers_written(&path), before, "{name} {padded:?}");
    }
}

/// KAN-141: what lofty reads its own way stays as the file wrote it, the
/// cover written: an ID3v2.4 block keeps its version and its frames, a
/// language lofty refuses to write is written as an unknown one, dates and
/// numbers not as lofty writes them stay.
#[test]
fn keeps_what_lofty_reads_its_own_way() {
    use crate::library::track::tests::{
        damaged_mp3, frames_once_written, frames_written, written_their_way,
    };
    let dir = tempfile::tempdir().unwrap();
    for own in written_their_way() {
        let path = damaged_mp3(dir.path(), own.name, &own.head());
        let before = frames_written(&path, own.kept);
        cover(&path, Some(&jpeg_cover(jpeg(200)))).expect("written");
        assert_eq!(
            frames_written(&path, own.kept),
            frames_once_written(&own, before),
            "{}",
            own.name
        );
        assert_eq!(fs::read(&path).unwrap()[3], own.version, "{}", own.name);
    }
}
