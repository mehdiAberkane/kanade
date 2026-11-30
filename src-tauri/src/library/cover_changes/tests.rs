use std::path::PathBuf;

use super::*;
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
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let opened = store::open(&data, store::now_ms()).unwrap();
    let service = LibraryService::new(
        opened.index,
        store::open_writer(&data).unwrap(),
        Recorder::default(),
        TooBroad::default(),
    );
    let root = dir.path().join("Musique");
    fs::create_dir(&root).unwrap();
    for (file, _) in FIXTURES {
        tagged_copy(file, &root.join(file), "So What");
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
