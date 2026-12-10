use std::path::PathBuf;

use lofty::prelude::*;

use super::*;
use crate::library::cover_lighten::Strip;
use crate::library::libraries::TooBroad;
use crate::library::scanner::Recorder;
use crate::library::track::read_cover;
use crate::library::track::tests::{FIXTURES, PNG_1X1, tagged_copy};

struct Setup {
    root: PathBuf,
    journal: PathBuf,
    service: LibraryService,
    /// Last: the fields go in their order, and Windows removes no folder
    /// whose files the service still has open.
    _dir: tempfile::TempDir,
}

/// A library of the fixtures, tagged with a PNG cover, scanned.
fn setup() -> Setup {
    setup_with(&[])
}

/// The same, the files holding `pictures` in place of the PNG, if any.
fn setup_with(pictures: &[Picture]) -> Setup {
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
    for (file, _) in FIXTURES {
        tagged_copy(file, &root.join(file), "So What");
        if !pictures.is_empty() {
            let mut tagged = lofty::read_from_path(root.join(file)).unwrap();
            let tag = tagged.primary_tag_mut().unwrap();
            // All of them: an MP4's are of no type.
            while !tag.pictures().is_empty() {
                tag.remove_picture(0);
            }
            for picture in pictures {
                tag.push_picture(picture.clone());
            }
            tagged
                .save_to_path(root.join(file), lofty::config::WriteOptions::default())
                .unwrap();
        }
    }
    service.add(&root).unwrap();
    service.wait_idle();
    Setup {
        root,
        journal: dir.path().join("cache").join("cover-undo"),
        service,
        _dir: dir,
    }
}

impl Setup {
    fn ids(&self) -> Vec<TrackId> {
        FIXTURES
            .iter()
            .map(|(file, _)| {
                let path = paths::normalize_root(&self.root.join(file)).unwrap();
                self.service
                    .index()
                    .track_by_path(path.to_str().unwrap())
                    .unwrap()
                    .unwrap()
                    .id
            })
            .collect()
    }

    fn covers(&self) -> Vec<Option<Vec<u8>>> {
        FIXTURES
            .iter()
            .map(|(file, _)| read_cover(&self.root.join(file)))
            .collect()
    }
}

/// A JPEG of `width` × `height`, of one colour.
fn jpeg(width: u32, height: u32) -> Vec<u8> {
    let image = image::RgbImage::from_pixel(width, height, image::Rgb([180, 20, 60]));
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90)
        .encode_image(&image)
        .unwrap();
    out
}

#[test]
fn writes_an_albums_cover_and_puts_the_old_ones_back() {
    let s = setup();
    let ids = s.ids();
    let cover = covers::prepare(&jpeg(40, 40)).unwrap();
    let mut heard = Vec::new();
    let report = s
        .service
        .write_cover(&ids, cover.clone(), &s.journal, |p| heard.push(p))
        .unwrap();
    assert_eq!(report.written, FIXTURES.len());
    let total = FIXTURES.len();
    assert_eq!(heard.first(), Some(&TagProgress { done: 0, total }));
    assert_eq!(heard.last(), Some(&TagProgress { done: total, total }));
    assert!(
        s.covers()
            .iter()
            .all(|c| c.as_deref() == Some(cover.as_slice()))
    );
    // The index follows: a scan finds nothing to read again.
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    let last = s.service.list().unwrap()[0]
        .library
        .last_scan
        .clone()
        .unwrap();
    assert_eq!(last.updated, 0);
    // The same again: nothing written, nothing to undo for it.
    let again = s
        .service
        .write_cover(&ids, cover, &s.journal, |_| {})
        .unwrap();
    assert_eq!(again.unchanged, FIXTURES.len());
    assert_eq!(
        s.service.last_cover_change(&s.journal).map(|c| c.files),
        Some(FIXTURES.len())
    );

    let undone = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(undone.written, FIXTURES.len());
    assert!(s.covers().iter().all(|c| c.as_deref() == Some(PNG_1X1)));
    assert_eq!(s.service.last_cover_change(&s.journal), None);
    // The covers kept aside are gone with the change.
    let left: Vec<_> = fs::read_dir(&s.journal)
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, [JOURNAL_NAME]);
    assert_eq!(
        s.service.undo_cover(&s.journal, |_| {}),
        Err(LibraryError::NoCoverChange)
    );
}

#[test]
fn leaves_a_file_changed_since_and_undoes_the_others() {
    let s = setup();
    let ids = s.ids();
    let cover = covers::prepare(&jpeg(10, 10)).unwrap();
    s.service
        .write_cover(&ids, cover, &s.journal, |_| {})
        .unwrap();
    // Another program writes the first file: a scan reads it again.
    let first = s.root.join(FIXTURES[0].0);
    tagged_copy(FIXTURES[0].0, &first, "Changé");
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    let report = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(report.written, FIXTURES.len() - 1);
    assert_eq!(report.refused.len(), 1);
    assert_eq!(report.refused[0].refusal, Refusal::Changed);
    assert_eq!(s.covers()[1].as_deref(), Some(PNG_1X1));
}

#[test]
fn stops_when_asked_and_undoes_the_rest_later() {
    let s = setup();
    let ids = s.ids();
    let cover = covers::prepare(&jpeg(12, 12)).unwrap();
    let stopped = s
        .service
        .write_cover(&ids, cover.clone(), &s.journal, |p| {
            if p.done == 0 {
                assert_eq!(
                    s.service.write_cover(&ids, Vec::new(), &s.journal, |_| {}),
                    Err(LibraryError::CoversBusy)
                );
                s.service.cancel_cover();
            }
        })
        .unwrap();
    assert!(stopped.cancelled);
    assert_eq!(stopped.written, 0);
    assert_eq!(s.service.last_cover_change(&s.journal), None);

    s.service
        .write_cover(&ids, cover, &s.journal, |_| {})
        .unwrap();
    let half = s
        .service
        .undo_cover(&s.journal, |p| {
            if p.done == 0 {
                s.service.cancel_cover();
            }
        })
        .unwrap();
    assert!(half.cancelled);
    assert_eq!(
        s.service.last_cover_change(&s.journal).map(|c| c.files),
        Some(FIXTURES.len())
    );
    let rest = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(rest.written, FIXTURES.len());
}

/// The index refuses the second file (KAN-83): the batch stops there,
/// that file written, and both files written are undone.
#[test]
fn an_error_in_a_batch_keeps_the_undo_of_every_file_written() {
    let s = setup();
    let ids = s.ids();
    let refuse = format!(
        "CREATE TRIGGER refuse BEFORE UPDATE ON tracks WHEN OLD.id = {}          BEGIN SELECT RAISE(ABORT, 'refused'); END",
        ids[1].0
    );
    s.service.index().conn.execute_batch(&refuse).unwrap();
    let cover = covers::prepare(&jpeg(14, 14)).unwrap();
    assert!(
        s.service
            .write_cover(&ids, cover.clone(), &s.journal, |_| {})
            .is_err()
    );
    let written = s.covers();
    assert_eq!(written[0].as_deref(), Some(cover.as_slice()));
    assert_eq!(written[1].as_deref(), Some(cover.as_slice()));
    assert_eq!(written[2].as_deref(), Some(PNG_1X1));
    assert_eq!(
        s.service.last_cover_change(&s.journal).map(|c| c.files),
        Some(2)
    );

    // The scan reads the second file again; the undo puts both back.
    s.service
        .index()
        .conn
        .execute_batch("DROP TRIGGER refuse")
        .unwrap();
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    let undone = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(undone.written, 2);
    assert!(s.covers().iter().all(|c| c.as_deref() == Some(PNG_1X1)));
}

/// The cover a file held cannot be kept aside (KAN-83): the file is left
/// as it was, its cover never lost.
#[test]
fn a_file_whose_cover_cannot_be_kept_aside_is_left() {
    let s = setup();
    let ids = s.ids();
    // A file where the journal's folder goes: nothing is kept aside.
    fs::create_dir_all(s.journal.parent().unwrap()).unwrap();
    fs::write(&s.journal, b"").unwrap();
    let cover = covers::prepare(&jpeg(15, 15)).unwrap();
    let report = s
        .service
        .write_cover(&ids, cover, &s.journal, |_| {})
        .unwrap();
    assert_eq!(report.written, 0);
    assert_eq!(report.refused.len(), FIXTURES.len());
    assert!(matches!(
        &report.refused[0].refusal,
        Refusal::Failed { message } if message.starts_with("the pictures it holds could not be kept aside")
    ));
    assert!(s.covers().iter().all(|c| c.as_deref() == Some(PNG_1X1)));
    assert!(!s.root.join(crate::library::tag_write::TEMP_NAME).exists());
}

/// A file another program holds is undone later (KAN-83); an image no
/// change uses any more is deleted.
#[cfg(windows)]
#[test]
fn a_file_held_open_stays_to_undo() {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 1;
    let s = setup();
    let ids = s.ids();
    let cover = covers::prepare(&jpeg(13, 13)).unwrap();
    s.service
        .write_cover(&ids, cover, &s.journal, |_| {})
        .unwrap();
    let stray = s.journal.join("1-1.img");
    fs::write(&stray, b"left by a crash").unwrap();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(s.root.join(FIXTURES[0].0))
        .unwrap();
    let undone = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(undone.written, FIXTURES.len() - 1);
    assert_eq!(undone.refused[0].refusal, Refusal::InUse);
    assert_eq!(
        s.service.last_cover_change(&s.journal).map(|c| c.files),
        Some(1)
    );
    assert!(!stray.exists());
    drop(held);
    let rest = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(rest.written, 1);
    assert_eq!(s.service.last_cover_change(&s.journal), None);
    assert!(s.covers().iter().all(|c| c.as_deref() == Some(PNG_1X1)));
    // Every image kept aside is gone with its change.
    let images = fs::read_dir(&s.journal)
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| e.file_name().to_string_lossy().ends_with(".img"))
        .count();
    assert_eq!(images, 0);
}

#[test]
fn lists_the_pictures_and_makes_a_cover_from_one() {
    let s = setup();
    let ids = s.ids();
    let found = s.service.cover_pictures(&ids).unwrap();
    assert_eq!((found.tracks, found.read, found.without), (6, 6, 0));
    assert_eq!(found.pictures.len(), 1);
    let key = found.pictures[0].key.clone();
    let thumbnail = s
        .service
        .cover_picture(&ids, &key, covers::CoverSize::Small)
        .unwrap();
    assert_eq!(&thumbnail[..2], [0xFF, 0xD8]);
    let made = s.service.cover_from(&ids, &key).unwrap();
    assert_eq!(&made[..2], [0xFF, 0xD8]);
    assert!(
        s.service
            .cover_picture(&ids, "nope", covers::CoverSize::Small)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        s.service.cover_from(&ids, album_covers::FOLDER_KEY),
        Err(LibraryError::NoFolderImage)
    );
    assert_eq!(
        s.service.cover_from(&ids, "nope"),
        Err(LibraryError::NotACover)
    );
    fs::write(s.root.join("folder.png"), PNG_1X1).unwrap();
    assert!(s.service.cover_from(&ids, album_covers::FOLDER_KEY).is_ok());
}

#[test]
fn extracts_the_cover_without_writing_over_a_file() {
    let s = setup();
    let ids = s.ids();
    let other = s.root.join("Autre");
    fs::create_dir(&other).unwrap();
    // A folder of tracks without cover, and one with its cover.jpg.
    fs::copy(
        crate::library::track::tests::fixture("tone.mp3"),
        other.join("bare.mp3"),
    )
    .unwrap();
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    let bare = s
        .service
        .index()
        .track_by_path(
            paths::normalize_root(&other.join("bare.mp3"))
                .unwrap()
                .to_str()
                .unwrap(),
        )
        .unwrap()
        .unwrap()
        .id;
    let mut all = ids.clone();
    all.push(bare);
    let report = s.service.extract_cover(&all).unwrap();
    assert_eq!(report.written, ["Musique"]);
    assert_eq!(report.without, ["Autre"]);
    let written = fs::read(s.root.join("cover.jpg")).unwrap();
    assert_eq!(&written[..2], [0xFF, 0xD8]);
    // Again: the file there stays as it is.
    fs::write(s.root.join("cover.jpg"), b"mine").unwrap();
    let again = s.service.extract_cover(&ids).unwrap();
    assert_eq!(again.kept, ["Musique"]);
    assert_eq!(fs::read(s.root.join("cover.jpg")).unwrap(), b"mine");
}

/// KAN-109: an extraction cut short leaves no cover.jpg, half written or
/// empty; an empty one, as one cut short before could leave, holds no
/// cover: written over.
#[test]
fn a_cover_extracted_is_written_whole() {
    let s = setup();
    let ids = s.ids();
    let cover = s.root.join("cover.jpg");
    assert!(matches!(
        crate::library::whole_file::cut_short(|| s.service.extract_cover(&ids)),
        Err(LibraryError::Io { .. })
    ));
    assert!(!cover.exists());
    fs::write(&cover, b"").unwrap();
    let report = s.service.extract_cover(&ids).unwrap();
    assert_eq!(report.written, ["Musique"]);
    assert_eq!(&fs::read(&cover).unwrap()[..2], [0xFF, 0xD8]);
}

#[test]
fn keeps_the_last_changes_within_their_weight() {
    let dir = tempfile::tempdir().unwrap();
    let mut journal = Journal::default();
    for done_ms in 0..5 {
        let picture = cover_write::jpeg_cover(vec![7; 100]);
        let stored = store_picture(dir.path(), format!("{done_ms}.img"), &picture).unwrap();
        journal.changes.push(Recorded {
            done_ms,
            files: vec![Entry {
                track: 1,
                size: 1,
                modified_ms: 1,
                before: Some(stored),
                pictures: None,
            }],
        });
    }
    journal.trim(dir.path(), 3, u64::MAX);
    assert_eq!(
        journal
            .changes
            .iter()
            .map(|c| c.done_ms)
            .collect::<Vec<_>>(),
        [2, 3, 4]
    );
    assert!(!dir.path().join("0.img").exists());
    // Too heavy: the oldest go, never the last one.
    journal.trim(dir.path(), 10, 150);
    assert_eq!(
        journal
            .changes
            .iter()
            .map(|c| c.done_ms)
            .collect::<Vec<_>>(),
        [4]
    );
    journal.trim(dir.path(), 10, 0);
    assert_eq!(journal.changes.len(), 1);
    let picture = stored_picture(
        dir.path(),
        journal.changes[0].files[0].before.as_ref().unwrap(),
    )
    .unwrap();
    assert_eq!(picture.data(), [7; 100]);
    assert_eq!(picture.pic_type(), PictureType::CoverFront);
    // A journal that does not read is none.
    fs::write(dir.path().join(JOURNAL_NAME), b"{").unwrap();
    assert!(Journal::read(dir.path()).changes.is_empty());
}

/// A file gone or damaged is said, not written. The undo takes out the
/// cover of a file that had none, puts a described one back as it was, and
/// says a cover kept aside that went missing.
#[test]
fn says_what_it_cannot_write_and_undoes_to_what_was_there() {
    use lofty::config::WriteOptions;
    use lofty::prelude::*;

    let s = setup();
    let ids = s.ids();
    let path = |name: &str| s.root.join(name);
    // The MP3's cover gets a description; the WAV loses its own.
    for (name, description) in [("tone.mp3", Some("Recto")), ("tone.wav", None)] {
        let mut file = lofty::read_from_path(path(name)).unwrap();
        let tag = file.primary_tag_mut().unwrap();
        tag.remove_picture_type(PictureType::CoverFront);
        if let Some(description) = description {
            tag.push_picture(
                Picture::unchecked(PNG_1X1.to_vec())
                    .pic_type(PictureType::CoverFront)
                    .mime_type(MimeType::Png)
                    .description(description.to_owned())
                    .build(),
            );
        }
        file.save_to_path(path(name), WriteOptions::default())
            .unwrap();
    }
    fs::remove_file(path("tone.ogg")).unwrap();
    fs::write(path("tone.opus"), b"pas du son").unwrap();
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();

    let cover = covers::prepare(&jpeg(16, 16)).unwrap();
    let report = s
        .service
        .write_cover(&ids, cover, &s.journal, |_| {})
        .unwrap();
    assert_eq!(report.written, FIXTURES.len() - 2);
    let mut refused: Vec<_> = report.refused.iter().map(|r| r.refusal.clone()).collect();
    refused.sort_by_key(|r| format!("{r:?}"));
    assert_eq!(refused, [Refusal::Damaged, Refusal::Gone]);

    // The FLAC's cover kept aside is lost: that file stays as it is.
    let flac_id = ids[1].0;
    for entry in fs::read_dir(&s.journal).unwrap().filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.ends_with(&format!("-{flac_id}.img")) {
            fs::remove_file(entry.path()).unwrap();
        }
    }
    let undone = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(undone.written, FIXTURES.len() - 3);
    assert_eq!(
        undone.refused[0].refusal,
        Refusal::Failed {
            message: "the cover kept aside is gone".to_owned()
        }
    );
    assert_eq!(read_cover(&path("tone.wav")), None);
    let file = lofty::read_from_path(path("tone.mp3")).unwrap();
    let back = &file.primary_tag().unwrap().pictures()[0];
    assert_eq!((back.data(), back.description()), (PNG_1X1, Some("Recto")));
}

/// A JPEG of `width` × `height` that compresses badly: a photo's weight.
fn photo(width: u32, height: u32) -> Vec<u8> {
    let mut seed: u32 = 7;
    let image = image::RgbImage::from_fn(width, height, |_, _| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let [r, g, b, _] = seed.to_le_bytes();
        image::Rgb([r, g, b])
    });
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 95)
        .encode_image(&image)
        .unwrap();
    out
}

fn typed(kind: PictureType, data: Vec<u8>) -> Picture {
    Picture::unchecked(data)
        .pic_type(kind)
        .mime_type(MimeType::Jpeg)
        .build()
}

impl Setup {
    fn sizes(&self) -> u64 {
        FIXTURES
            .iter()
            .map(|(file, _)| fs::metadata(self.root.join(file)).unwrap().len())
            .sum()
    }

    fn pictures(&self) -> Vec<Vec<Vec<u8>>> {
        FIXTURES
            .iter()
            .map(|(file, _)| {
                lofty::read_from_path(self.root.join(file))
                    .unwrap()
                    .tags()
                    .iter()
                    .flat_map(lofty::tag::Tag::pictures)
                    .map(|p| p.data().to_vec())
                    .collect()
            })
            .collect()
    }

    /// The images kept aside in the journal's folder.
    fn kept(&self) -> usize {
        fs::read_dir(&self.journal)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name() != JOURNAL_NAME)
            .count()
    }

    fn preview(&self, ids: &[TrackId], options: LightenOptions) -> LightenPreview {
        self.service
            .lighten_preview(ids, options, &Lightening::default(), || false, |_| {})
            .unwrap()
            .unwrap()
    }
}

const SHRINK: LightenOptions = LightenOptions {
    shrink: Some(800),
    strip: Strip::None,
};

#[test]
fn makes_the_covers_lighter_says_the_room_won_and_undoes_it() {
    let s = setup_with(&[typed(PictureType::CoverFront, photo(1_200, 1_200))]);
    let ids = s.ids();
    let before = s.pictures();
    let lightening = Lightening::default();
    let mut heard = Vec::new();
    let preview = s
        .service
        .lighten_preview(&ids, SHRINK, &lightening, || false, |p| heard.push(p))
        .unwrap()
        .unwrap();
    let total = FIXTURES.len();
    assert_eq!(heard.last(), Some(&TagProgress { done: total, total }));
    assert_eq!(
        (
            preview.tracks,
            preview.files,
            preview.shrunk,
            preview.removed
        ),
        (total, total, total, 0)
    );
    assert_eq!((preview.unchanged, preview.left), (0, 0));
    let said = preview.bytes_before - preview.bytes_after;
    // Nothing written yet.
    assert_eq!(s.pictures(), before);

    let size_before = s.sizes();
    let report = s
        .service
        .lighten_covers(&ids, SHRINK, &lightening, &s.journal, |_| {})
        .unwrap();
    assert_eq!(report.report.written, total);
    // The room won is measured on the files written.
    assert_eq!(report.size_before, size_before);
    assert_eq!(report.size_after, s.sizes());
    let won = report.size_before - report.size_after;
    assert!(won.abs_diff(said) < said / 100, "{won} won, {said} said");
    // The cover is kept aside once for the six files.
    assert_eq!(s.kept(), 1);
    let last = s.service.last_cover_change(&s.journal).unwrap();
    assert_eq!((last.files, last.lightened), (total, true));
    // The index follows: a scan finds nothing to read again.
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    let scanned = s.service.list().unwrap()[0]
        .library
        .last_scan
        .clone()
        .unwrap();
    assert_eq!(scanned.updated, 0);
    // Nothing more to make lighter.
    let again = s.preview(&ids, SHRINK);
    assert_eq!((again.files, again.unchanged), (0, total));

    let undone = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(undone.written, total);
    assert_eq!(s.pictures(), before);
    assert_eq!(s.kept(), 0);
    assert_eq!(s.service.last_cover_change(&s.journal), None);
}

/// Changes that keep the same image aside share it: undoing the last one
/// leaves it to the one before.
#[test]
fn keeps_an_image_that_two_changes_share() {
    let front = photo(64, 64);
    let back = photo(40, 40);
    let s = setup_with(&[
        typed(PictureType::CoverFront, front),
        typed(PictureType::CoverBack, back),
    ]);
    let ids = s.ids();
    let before = s.pictures();
    let lightening = Lightening::default();
    let others = LightenOptions {
        shrink: None,
        strip: Strip::Others,
    };
    let preview = s.preview(&ids, others);
    assert_eq!(
        (preview.files, preview.removed),
        (FIXTURES.len(), FIXTURES.len())
    );
    s.service
        .lighten_covers(&ids, others, &lightening, &s.journal, |_| {})
        .unwrap();
    assert_eq!(s.kept(), 2);
    let all = LightenOptions {
        shrink: None,
        strip: Strip::All,
    };
    s.service
        .lighten_covers(&ids, all, &lightening, &s.journal, |_| {})
        .unwrap();
    assert!(s.pictures().iter().all(Vec::is_empty));
    assert_eq!(s.kept(), 2);

    s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(s.kept(), 2);
    assert!(s.pictures().iter().all(|p| p.len() == 1));
    s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(s.kept(), 0);
    let mut back_again = s.pictures();
    let mut expected = before;
    for list in back_again.iter_mut().chain(expected.iter_mut()) {
        list.sort();
    }
    for (((file, _), now), was) in FIXTURES.iter().zip(&back_again).zip(&expected) {
        let lens = |l: &Vec<Vec<u8>>| l.iter().map(Vec::len).collect::<Vec<_>>();
        assert!(
            now == was,
            "{file}: {:?} now, {:?} before",
            lens(now),
            lens(was)
        );
    }
}

/// A batch stopped leaves each file whole, as it was or as asked, and
/// what it wrote is undone; a file it cannot write is said.
#[test]
fn a_batch_stopped_leaves_each_file_whole_and_is_undone() {
    let big = photo(1_000, 1_000);
    let s = setup_with(&[typed(PictureType::CoverFront, big)]);
    let ids = s.ids();
    let before = s.pictures();
    let lightening = Lightening::default();
    let stopped = s
        .service
        .lighten_covers(&ids, SHRINK, &lightening, &s.journal, |p| {
            if p.done == 0 {
                assert_eq!(
                    s.service
                        .lighten_covers(&ids, SHRINK, &lightening, &s.journal, |_| {}),
                    Err(LibraryError::CoversBusy)
                );
                s.service.cancel_cover();
            }
        })
        .unwrap();
    assert!(stopped.report.cancelled);
    assert_eq!(stopped.report.written, 0);
    assert_eq!((stopped.size_before, stopped.size_after), (0, 0));
    assert_eq!(s.pictures(), before);
    assert_eq!(s.service.last_cover_change(&s.journal), None);

    // One file gone: the others are written, then undone.
    fs::remove_file(s.root.join("tone.ogg")).unwrap();
    let preview = s.preview(&ids, SHRINK);
    assert_eq!((preview.files, preview.left), (FIXTURES.len() - 1, 1));
    let report = s
        .service
        .lighten_covers(&ids, SHRINK, &lightening, &s.journal, |_| {})
        .unwrap();
    assert_eq!(report.report.written, FIXTURES.len() - 1);
    assert_eq!(report.report.refused[0].refusal, Refusal::Gone);
    let undone = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(undone.written, FIXTURES.len() - 1);
    let now = s.pictures_but("tone.ogg");
    assert_eq!(now, before_but(&before, "tone.ogg"));
}

impl Setup {
    fn pictures_but(&self, gone: &str) -> Vec<Vec<Vec<u8>>> {
        FIXTURES
            .iter()
            .filter(|(file, _)| *file != gone)
            .map(|(file, _)| {
                lofty::read_from_path(self.root.join(file))
                    .unwrap()
                    .tags()
                    .iter()
                    .flat_map(lofty::tag::Tag::pictures)
                    .map(|p| p.data().to_vec())
                    .collect()
            })
            .collect()
    }
}

fn before_but(before: &[Vec<Vec<u8>>], gone: &str) -> Vec<Vec<Vec<u8>>> {
    FIXTURES
        .iter()
        .zip(before)
        .filter(|((file, _), _)| *file != gone)
        .map(|(_, pictures)| pictures.clone())
        .collect()
}

#[test]
fn the_estimate_stops_when_asked_and_refuses_what_it_cannot_do() {
    let s = setup();
    let ids = s.ids();
    let lightening = Lightening::default();
    let mut asked = 0;
    let stopped = s
        .service
        .lighten_preview(
            &ids,
            SHRINK,
            &lightening,
            || {
                asked += 1;
                asked > 2
            },
            |_| {},
        )
        .unwrap();
    assert_eq!(stopped, None);
    // The fixtures' cover is one pixel: nothing to make smaller.
    let preview = s.preview(&ids, SHRINK);
    assert_eq!((preview.files, preview.unchanged), (0, FIXTURES.len()));
    assert_eq!(preview.bytes_before, 0);

    let nothing = LightenOptions {
        shrink: None,
        strip: Strip::None,
    };
    assert_eq!(
        s.service
            .lighten_preview(&ids, nothing, &lightening, || false, |_| {}),
        Err(LibraryError::InvalidLighten)
    );
    assert_eq!(
        s.service
            .lighten_covers(&ids, nothing, &lightening, &s.journal, |_| {}),
        Err(LibraryError::InvalidLighten)
    );
}

/// The undo of covers made lighter whose images went missing from the
/// journal's folder: those files stay as they are.
#[test]
fn says_the_pictures_kept_aside_that_went_missing() {
    let s = setup();
    let ids = s.ids();
    let all = LightenOptions {
        shrink: None,
        strip: Strip::All,
    };
    s.service
        .lighten_covers(&ids, all, &Lightening::default(), &s.journal, |_| {})
        .unwrap();
    for entry in fs::read_dir(&s.journal).unwrap().filter_map(Result::ok) {
        if entry.file_name() != JOURNAL_NAME {
            fs::remove_file(entry.path()).unwrap();
        }
    }
    let undone = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(undone.written, 0);
    assert_eq!(undone.refused.len(), FIXTURES.len());
    assert!(s.covers().iter().all(Option::is_none));
}

/// Two covers written, then undone one after the other: the second undo
/// finds the files as the first left them.
#[test]
fn undoes_two_changes_in_turn() {
    let s = setup();
    let ids = s.ids();
    for side in [20, 30] {
        let cover = covers::prepare(&jpeg(side, side)).unwrap();
        s.service
            .write_cover(&ids, cover, &s.journal, |_| {})
            .unwrap();
    }
    let first = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(first.written, FIXTURES.len());
    let second = s.service.undo_cover(&s.journal, |_| {}).unwrap();
    assert_eq!(second.written, FIXTURES.len(), "{:?}", second.refused);
    assert!(s.covers().iter().all(|c| c.as_deref() == Some(PNG_1X1)));
}
