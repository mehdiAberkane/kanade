use std::path::{Path, PathBuf};

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::{ImageEncoder, RgbImage};
use lofty::config::WriteOptions;
use lofty::picture::PictureType;
use lofty::tag::ItemKey;

use super::*;
use crate::library::sound::tests::{add_id3v1_comment, id3v1_comment};
use crate::library::tag_write::{inspect, rewrite};
use crate::library::track::tests::{FIXTURES, fixture, index_last, stamp_of, tagged_copy};
use crate::library::track::{read_cover, read_track};

/// An image of `width` × `height` that compresses badly: a photo's weight.
fn noise(width: u32, height: u32) -> RgbImage {
    let mut seed: u32 = 0x9e37_79b9;
    RgbImage::from_fn(width, height, |_, _| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let [r, g, b, _] = seed.to_le_bytes();
        image::Rgb([r, g, b])
    })
}

fn jpeg(image: &RgbImage) -> Vec<u8> {
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, 95)
        .encode_image(image)
        .unwrap();
    out
}

fn png(image: &RgbImage) -> Vec<u8> {
    let mut out = Vec::new();
    PngEncoder::new(&mut out)
        .write_image(
            image.as_raw(),
            image.width(),
            image.height(),
            image::ExtendedColorType::Rgb8,
        )
        .unwrap();
    out
}

fn picture(kind: PictureType, data: Vec<u8>, mime: MimeType) -> Picture {
    Picture::unchecked(data)
        .pic_type(kind)
        .mime_type(mime)
        .build()
}

/// A fixture tagged, holding `pictures` in its main block and no other.
fn copy_with(dir: &Path, name: &str, pictures: &[Picture]) -> PathBuf {
    let path = dir.join(name);
    tagged_copy(name, &path, "So What");
    let mut file = lofty::read_from_path(&path).unwrap();
    let tag = file.primary_tag_mut().unwrap();
    while !tag.pictures().is_empty() {
        tag.remove_picture(0);
    }
    for picture in pictures {
        tag.push_picture(picture.clone());
    }
    tag.insert_text(ItemKey::Comment, "Garder".to_owned());
    file.save_to_path(&path, WriteOptions::default()).unwrap();
    path
}

/// Every picture of the file, as lofty reads them.
fn pictures(path: &Path) -> Vec<Picture> {
    lofty::read_from_path(path)
        .unwrap()
        .tags()
        .iter()
        .flat_map(Tag::pictures)
        .cloned()
        .collect()
}

fn lighten(
    path: &Path,
    lightening: &Lightening,
    shrink: Option<u32>,
    strip: Strip,
) -> Option<PicturesChange> {
    let options = LightenOptions { shrink, strip }.checked().unwrap();
    rewrite(
        path,
        stamp_of(path),
        &Lighten {
            options,
            lightening,
        },
    )
    .unwrap()
    .map(|(change, _)| change)
}

fn restore(path: &Path, blocks: Blocks) -> bool {
    rewrite(path, stamp_of(path), &Restore(blocks))
        .unwrap()
        .is_some()
}

fn longest_side(picture: &Picture) -> u32 {
    let (w, h) = dimensions(picture.data());
    w.unwrap().max(h.unwrap())
}

/// The same pictures, by what Kanade compares: an MP4 keeps no type.
fn same_pictures(path: &Path, expected: &[Picture], name: &str) {
    let found = pictures(path);
    assert_eq!(found.len(), expected.len(), "{name}");
    for (a, b) in found.iter().zip(expected) {
        assert_eq!(a.data(), b.data(), "{name}");
        assert_eq!(a.mime_type(), b.mime_type(), "{name}");
        if !name.ends_with(".m4a") {
            assert_eq!(a.pic_type(), b.pic_type(), "{name}");
        }
    }
}

#[test]
fn makes_the_big_pictures_smaller_in_every_format_and_puts_them_back() {
    let dir = tempfile::tempdir().unwrap();
    let big = jpeg(&noise(1_300, 1_100));
    let small = jpeg(&noise(300, 300));
    let lightening = Lightening::default();
    for (name, _) in FIXTURES {
        let path = copy_with(
            dir.path(),
            name,
            &[
                picture(PictureType::CoverFront, big.clone(), MimeType::Jpeg),
                picture(PictureType::CoverBack, small.clone(), MimeType::Jpeg),
            ],
        );
        let before = pictures(&path);
        let size_before = fs::metadata(&path).unwrap().len();
        let change = lighten(&path, &lightening, Some(800), Strip::None).expect("written");
        let counted = change.counted();
        assert_eq!((counted.shrunk, counted.removed), (1, 0), "{name}");
        assert!(counted.bytes_after < counted.bytes_before / 2, "{name}");
        let after = pictures(&path);
        assert_eq!(after.len(), 2, "{name}");
        assert_eq!(longest_side(&after[0]), 800, "{name}");
        assert_eq!(after[0].mime_type(), Some(&MimeType::Jpeg), "{name}");
        assert_eq!(after[1].data(), small.as_slice(), "{name}");
        // The room won is the pictures', give or take the padding and the
        // pages of an Ogg: less than 1 %.
        let won = size_before - fs::metadata(&path).unwrap().len();
        let said = counted.bytes_before - counted.bytes_after;
        assert!(
            won.abs_diff(said) < said / 100,
            "{name}: {won} won, {said} said"
        );
        // The tags stay, the cover too.
        let track = read_track(&path, stamp_of(&path)).unwrap();
        assert_eq!(track.title.as_deref(), Some("So What"), "{name}");
        assert!(track.has_cover, "{name}");
        let file = lofty::read_from_path(&path).unwrap();
        assert_eq!(
            file.primary_tag().unwrap().get_string(ItemKey::Comment),
            Some("Garder"),
            "{name}"
        );
        // Asked again: nothing to do.
        assert_eq!(
            lighten(&path, &lightening, Some(800), Strip::None),
            None,
            "{name}"
        );
        assert!(!dir.path().join(".kanade-tags.tmp").exists(), "{name}");

        // The undo: the pictures as they were, byte for byte.
        assert!(restore(&path, change.before.clone()), "{name}");
        same_pictures(&path, &before, name);
        assert!(!restore(&path, change.before), "{name}");
    }
}

#[test]
fn takes_out_the_other_pictures_or_all_of_them() {
    let dir = tempfile::tempdir().unwrap();
    let front = jpeg(&noise(64, 64));
    let back = jpeg(&noise(48, 48));
    let leaflet = png(&noise(40, 40));
    let lightening = Lightening::default();
    for (name, _) in FIXTURES {
        let path = copy_with(
            dir.path(),
            name,
            &[
                picture(PictureType::CoverBack, back.clone(), MimeType::Jpeg),
                picture(PictureType::CoverFront, front.clone(), MimeType::Jpeg),
                picture(PictureType::Leaflet, leaflet.clone(), MimeType::Png),
            ],
        );
        let before = pictures(&path);
        let change = lighten(&path, &lightening, None, Strip::Others).expect("written");
        assert_eq!(change.counted().removed, 2, "{name}");
        assert_eq!(change.counted().shrunk, 0, "{name}");
        let left = pictures(&path);
        assert_eq!(left.len(), 1, "{name}");
        // The cover stays: an MP4's is its first picture.
        let kept = if name.ends_with(".m4a") {
            &back
        } else {
            &front
        };
        assert_eq!(left[0].data(), kept.as_slice(), "{name}");
        assert_eq!(
            lighten(&path, &lightening, None, Strip::Others),
            None,
            "{name}"
        );

        let all = lighten(&path, &lightening, None, Strip::All).expect("written");
        assert_eq!(all.counted().removed, 1, "{name}");
        assert!(pictures(&path).is_empty(), "{name}");
        assert!(
            !read_track(&path, stamp_of(&path)).unwrap().has_cover,
            "{name}"
        );
        assert_eq!(read_cover(&path), None, "{name}");
        assert_eq!(
            lighten(&path, &lightening, None, Strip::All),
            None,
            "{name}"
        );

        // Undone, the last first.
        assert!(restore(&path, all.before), "{name}");
        assert_eq!(pictures(&path).len(), 1, "{name}");
        assert!(restore(&path, change.before), "{name}");
        same_pictures(&path, &before, name);
    }
}

#[test]
fn keeps_the_first_picture_when_none_is_a_cover() {
    let dir = tempfile::tempdir().unwrap();
    let first = jpeg(&noise(30, 30));
    let other = jpeg(&noise(20, 20));
    let path = copy_with(
        dir.path(),
        "tone.mp3",
        &[
            picture(PictureType::Artist, first.clone(), MimeType::Jpeg),
            picture(PictureType::Media, other, MimeType::Jpeg),
        ],
    );
    lighten(&path, &Lightening::default(), None, Strip::Others).expect("written");
    let left = pictures(&path);
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].data(), first.as_slice());
}

/// KAN-132: the comment of 30 characters of an ID3v1 block, which lofty
/// cuts to 28, is put back whole: the pictures are taken out, and back.
#[test]
fn lightens_an_mp3_whose_id3v1_has_a_long_comment() {
    let dir = tempfile::tempdir().unwrap();
    let front = jpeg(&noise(30, 30));
    let back = jpeg(&noise(20, 20));
    let path = copy_with(
        dir.path(),
        "tone.mp3",
        &[
            picture(PictureType::CoverFront, front, MimeType::Jpeg),
            picture(PictureType::CoverBack, back, MimeType::Jpeg),
        ],
    );
    let block = add_id3v1_comment(&path, &[b' '; 30]);
    let before = pictures(&path);
    let change = lighten(&path, &Lightening::default(), None, Strip::Others).expect("written");
    assert_eq!(pictures(&path).len(), 1);
    assert_eq!(id3v1_comment(&path), block[97..127]);
    assert!(restore(&path, change.before));
    same_pictures(&path, &before, "tone.mp3");
    assert_eq!(id3v1_comment(&path), block[97..127]);
}

#[test]
fn makes_a_heavy_picture_lighter_even_when_it_is_not_too_big() {
    let dir = tempfile::tempdir().unwrap();
    // 700 px, under the size asked, but a PNG of more than a megabyte.
    let heavy = png(&noise(700, 700));
    assert!(heavy.len() > HEAVY_BYTES);
    let path = copy_with(
        dir.path(),
        "tone.flac",
        &[picture(
            PictureType::CoverFront,
            heavy.clone(),
            MimeType::Png,
        )],
    );
    let change = lighten(&path, &Lightening::default(), Some(1_200), Strip::None).expect("written");
    let after = pictures(&path);
    assert_eq!(longest_side(&after[0]), 700);
    assert_eq!(after[0].mime_type(), Some(&MimeType::Jpeg));
    assert!(after[0].data().len() < heavy.len());
    assert_eq!(change.counted().shrunk, 1);
}

#[test]
fn leaves_the_pictures_already_light() {
    let dir = tempfile::tempdir().unwrap();
    let lightening = Lightening::default();
    // The fixtures' cover: a PNG of one pixel.
    for (name, _) in FIXTURES {
        let path = dir.path().join(name);
        tagged_copy(name, &path, "So What");
        assert_eq!(
            lighten(&path, &lightening, Some(800), Strip::None),
            None,
            "{name}"
        );
    }
    // A big image that a JPEG would not make lighter (one colour): left.
    let flat = png(&RgbImage::from_pixel(
        1_600,
        1_600,
        image::Rgb([20, 20, 20]),
    ));
    let path = copy_with(
        dir.path(),
        "tone.ogg",
        &[picture(
            PictureType::CoverFront,
            flat.clone(),
            MimeType::Png,
        )],
    );
    let lighter = lightening.lighter(&pictures(&path)[0], 800);
    if let Some(jpeg) = lighter {
        assert!(jpeg.data().len() < flat.len());
    } else {
        assert_eq!(lighten(&path, &lightening, Some(800), Strip::None), None);
    }
    // A file without any tag: nothing to do either.
    let bare = dir.path().join("bare.mp3");
    fs::copy(fixture("tone.mp3"), &bare).unwrap();
    assert_eq!(lighten(&bare, &lightening, Some(800), Strip::All), None);
}

#[test]
fn the_estimate_reads_without_writing() {
    let dir = tempfile::tempdir().unwrap();
    let big = jpeg(&noise(1_000, 1_000));
    let path = copy_with(
        dir.path(),
        "tone.mp3",
        &[picture(
            PictureType::CoverFront,
            big.clone(),
            MimeType::Jpeg,
        )],
    );
    let stamp = stamp_of(&path);
    let lightening = Lightening::default();
    let options = LightenOptions {
        shrink: Some(800),
        strip: Strip::None,
    };
    let lighten = Lighten {
        options,
        lightening: &lightening,
    };
    let change = inspect(&path, stamp, &lighten).unwrap().unwrap();
    assert_eq!(change.counted().shrunk, 1);
    assert_eq!(stamp_of(&path), stamp);
    assert_eq!(pictures(&path)[0].data(), big.as_slice());
    // The writing finds the JPEG the estimate made: the same bytes.
    let (written, _) = rewrite(&path, stamp, &lighten).unwrap().unwrap();
    assert_eq!(written, change);
}

#[test]
fn the_memo_starts_again_when_full() {
    let lightening = Lightening::default();
    let big = picture(
        PictureType::CoverFront,
        jpeg(&noise(900, 900)),
        MimeType::Jpeg,
    );
    let first = lightening.lighter(&big, 800).unwrap();
    assert_eq!(lightening.memo.lock().unwrap().found.len(), 1);
    lightening.memo.lock().unwrap().bytes = MEMO_BYTES;
    let again = lightening.lighter(&big, 1_000).unwrap();
    let memo = lightening.memo.lock().unwrap();
    assert_eq!(memo.found.len(), 1);
    assert_eq!(memo.bytes, again.data().len());
    assert_ne!(first.data(), again.data());
}

#[test]
fn an_estimate_stops_when_another_begins() {
    let lightening = Lightening::default();
    let first = lightening.begin();
    assert!(lightening.current(first));
    let second = lightening.begin();
    assert!(!lightening.current(first));
    assert!(lightening.current(second));
    lightening.stop();
    assert!(!lightening.current(second));
}

#[test]
fn refuses_a_size_not_offered_or_nothing_to_do() {
    let ok = |shrink, strip| LightenOptions { shrink, strip }.checked().is_ok();
    assert!(ok(Some(1_200), Strip::None));
    assert!(ok(None, Strip::Others));
    assert!(ok(Some(800), Strip::All));
    assert!(!ok(Some(1_234), Strip::Others));
    assert!(!ok(None, Strip::None));
    assert_eq!(
        LightenOptions {
            shrink: Some(10),
            strip: Strip::None
        }
        .checked(),
        Err(LibraryError::InvalidLighten)
    );
    let options: LightenOptions =
        serde_json::from_str(r#"{ "shrink": 1500, "strip": "others" }"#).unwrap();
    assert_eq!(
        options,
        LightenOptions {
            shrink: Some(1_500),
            strip: Strip::Others
        }
    );
}

#[test]
fn names_the_blocks_in_the_journal() {
    for tag_type in [
        TagType::Id3v2,
        TagType::Ape,
        TagType::VorbisComments,
        TagType::Mp4Ilst,
    ] {
        assert_eq!(block_of(block_name(tag_type)), Some(tag_type));
    }
    assert_eq!(block_name(TagType::Id3v1), "other");
    assert_eq!(block_of("other"), None);
}

/// What the check of a copy sees: the file, its rating.
fn tagged(path: &Path) -> Tagged {
    Tagged {
        file: lofty::read_from_path(path).unwrap(),
        stars: None,
    }
}

#[test]
fn the_check_refuses_a_copy_that_differs() {
    let dir = tempfile::tempdir().unwrap();
    let cover = picture(
        PictureType::CoverFront,
        jpeg(&noise(16, 16)),
        MimeType::Jpeg,
    );
    let path = copy_with(dir.path(), "tone.mp3", std::slice::from_ref(&cover));
    let before = tagged(&path);
    let blocks: Blocks = vec![(TagType::Id3v2, vec![cover.clone()])];
    assert_eq!(check_pictures(&before, &tagged(&path), &blocks), Ok(()));
    let refused = |after: &Tagged, blocks: &Blocks| match check_pictures(&before, after, blocks) {
        Err(Refusal::Differs { what }) => what,
        other => panic!("{other:?}"),
    };

    // Another rating.
    let mut rated = tagged(&path);
    rated.stars = Some(3);
    assert_eq!(refused(&rated, &blocks), Difference::Rating);
    // Pictures other than those asked.
    assert_eq!(
        refused(&tagged(&path), &vec![(TagType::Id3v2, Vec::new())]),
        Difference::Pictures
    );
    // An item changed.
    let changed = dir.path().join("changed.mp3");
    fs::copy(&path, &changed).unwrap();
    let mut file = lofty::read_from_path(&changed).unwrap();
    file.primary_tag_mut()
        .unwrap()
        .insert_text(ItemKey::Comment, "Autre".to_owned());
    file.save_to_path(&changed, WriteOptions::default())
        .unwrap();
    assert_eq!(refused(&tagged(&changed), &blocks), Difference::Items);
    // A block added.
    let added = dir.path().join("added.mp3");
    fs::copy(&path, &added).unwrap();
    let mut file = lofty::read_from_path(&added).unwrap();
    let mut ape = Tag::new(TagType::Ape);
    ape.set_title("Ajout".to_owned());
    file.insert_tag(ape);
    file.save_to_path(&added, WriteOptions::default()).unwrap();
    assert_eq!(refused(&tagged(&added), &blocks), Difference::BlockAdded);
    // A block gone with its items.
    let bare = dir.path().join("bare.mp3");
    fs::copy(fixture("tone.mp3"), &bare).unwrap();
    assert_eq!(refused(&tagged(&bare), &blocks), Difference::BlockMissing);
    // Other audio.
    let flac = copy_with(dir.path(), "tone.flac", &[cover]);
    assert_eq!(refused(&tagged(&flac), &blocks), Difference::Sound);
}

#[test]
fn checks_the_sound_of_an_mp4_whose_index_comes_last() {
    // ffmpeg's default layout (KAN-98): its sound is decoded, so the copy
    // is checked for real, and lofty moves the sound the right way.
    let dir = tempfile::tempdir().unwrap();
    let big = jpeg(&noise(1_300, 1_100));
    let path = copy_with(
        dir.path(),
        "tone-moov-last.m4a",
        &[picture(PictureType::CoverFront, big, MimeType::Jpeg)],
    );
    assert!(index_last(&path));
    let sound = fingerprint::print(&path).expect("printed");
    let change = lighten(&path, &Lightening::default(), Some(800), Strip::None).expect("written");
    assert_eq!(change.counted().shrunk, 1);
    assert_eq!(fingerprint::print(&path), Some(sound));
    assert!(restore(&path, change.before));
    assert_eq!(fingerprint::print(&path), Some(sound));
}

#[test]
fn refuses_a_copy_whose_sound_cannot_be_checked() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_with(dir.path(), "tone.m4a", &[]);
    assert_eq!(same_sound(&path, &path, FileType::Mp4), Ok(()));
    let refused = |original: &Path, copy: &Path| match same_sound(original, copy, FileType::Mp4) {
        Err(Refusal::Failed { message }) => message,
        other => panic!("{other:?}"),
    };
    // Another sound.
    assert_eq!(
        same_sound(&path, &fixture("tone.flac"), FileType::Mp4),
        Err(Refusal::Differs {
            what: Difference::Sound
        })
    );
    // An original whose sound does not decode: two missing prints are not
    // the same sound (KAN-98).
    let undecodable = dir.path().join("undecodable.m4a");
    fs::write(&undecodable, &fs::read(&path).unwrap()[..64]).unwrap();
    assert!(refused(&undecodable, &undecodable).contains("could not be decoded"));
    // Only an MP4 has its sound moved: the others are not decoded.
    assert_eq!(
        same_sound(&undecodable, &undecodable, FileType::Mpeg),
        Ok(())
    );
}

#[test]
fn a_block_emptied_of_its_only_pictures_may_go() {
    let dir = tempfile::tempdir().unwrap();
    // An ID3v2 block of nothing but a picture, the text in an APE one.
    let path = dir.path().join("tone.mp3");
    fs::copy(fixture("tone.mp3"), &path).unwrap();
    let cover = picture(
        PictureType::CoverFront,
        jpeg(&noise(12, 12)),
        MimeType::Jpeg,
    );
    let mut file = lofty::read_from_path(&path).unwrap();
    let mut id3 = Tag::new(TagType::Id3v2);
    id3.push_picture(cover);
    file.insert_tag(id3);
    let mut ape = Tag::new(TagType::Ape);
    ape.set_title("So What".to_owned());
    file.insert_tag(ape);
    file.save_to_path(&path, WriteOptions::default()).unwrap();
    let change = lighten(&path, &Lightening::default(), None, Strip::All).expect("written");
    assert_eq!(change.counted().removed, 1);
    let file = lofty::read_from_path(&path).unwrap();
    assert!(file.tag(TagType::Id3v2).is_none());
    assert_eq!(
        file.tag(TagType::Ape).unwrap().title().as_deref(),
        Some("So What")
    );
    // And comes back with it.
    assert!(restore(&path, change.before));
    let file = lofty::read_from_path(&path).unwrap();
    assert_eq!(file.tag(TagType::Id3v2).unwrap().pictures().len(), 1);
}

/// KAN-140: a number written « 03 » stays so, the pictures lightened.
#[test]
fn keeps_the_numbers_as_the_file_wrote_them() {
    use crate::library::track::tests::{PADDED, numbers_written, pad_numbers};
    let dir = tempfile::tempdir().unwrap();
    let big = jpeg(&noise(1_300, 1_100));
    for (i, (name, padded)) in PADDED.iter().enumerate() {
        let path = dir.path().join(format!("{i}-{name}"));
        fs::rename(
            copy_with(
                dir.path(),
                name,
                &[picture(
                    PictureType::CoverFront,
                    big.clone(),
                    MimeType::Jpeg,
                )],
            ),
            &path,
        )
        .unwrap();
        pad_numbers(&path, *padded);
        let before = numbers_written(&path);
        let lightening = Lightening::default();
        lighten(&path, &lightening, Some(800), Strip::None).expect("written");
        assert_eq!(numbers_written(&path), before, "{name} {padded:?}");
    }
}

/// KAN-141: what lofty reads its own way stays as the file wrote it, the
/// pictures lightened.
#[test]
fn keeps_what_lofty_reads_its_own_way() {
    use crate::library::id3v2_year::tests::tag;
    use crate::library::track::tests::{
        damaged_mp3, frames_once_written, frames_written, written_their_way,
    };
    let dir = tempfile::tempdir().unwrap();
    let big = jpeg(&noise(1_300, 1_100));
    let picture = [&b"\0image/jpeg\0\x03\0"[..], &big].concat();
    for own in written_their_way() {
        // The same block, a big front cover first.
        let frames = [vec![(&b"APIC"[..], picture.clone())], own.frames.clone()].concat();
        let head = tag(own.version, &frames);
        let path = damaged_mp3(dir.path(), own.name, &head);
        let before = frames_written(&path, own.kept);
        let lightening = Lightening::default();
        lighten(&path, &lightening, Some(800), Strip::None).expect("written");
        assert_eq!(
            frames_written(&path, own.kept),
            frames_once_written(&own, before),
            "{}",
            own.name
        );
        assert_eq!(fs::read(&path).unwrap()[3], own.version, "{}", own.name);
    }
}
