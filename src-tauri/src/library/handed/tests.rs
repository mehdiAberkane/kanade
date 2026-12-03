use std::fs;

use super::*;
use crate::library::libraries::TooBroad;
use crate::library::passing::Passing;
use crate::library::scanner::Recorder;
use crate::library::track::tests::{FIXTURES, tagged_copy};
use crate::store;

struct Setup {
    root: PathBuf,
    /// Music out of every library: a download, a USB key.
    outside: PathBuf,
    service: LibraryService,
    /// Last: Windows removes no folder whose files the service has open.
    dir: tempfile::TempDir,
}

/// A library of the fixtures, scanned and not watched; a folder of music
/// out of it.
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
        tagged_copy(file, &root.join(file), file);
    }
    let library = service.add(&root).unwrap();
    service.wait_idle();
    service.set_watch(library.id, false).unwrap();
    let outside = dir.path().join("Ailleurs");
    fs::create_dir_all(outside.join("CD1")).unwrap();
    tagged_copy("tone.mp3", &outside.join("10 - b.mp3"), "B");
    tagged_copy("tone.flac", &outside.join("2 - a.flac"), "A");
    tagged_copy("tone.wav", &outside.join("CD1").join("1 - c.wav"), "C");
    fs::write(outside.join("notes.txt"), "la").unwrap();
    Setup {
        root,
        outside,
        service,
        dir,
    }
}

impl Setup {
    fn indexed(&self, file: &str) -> TrackId {
        let path = paths::normalize_root(&self.root.join(file)).unwrap();
        self.service
            .index()
            .track_by_path(path.to_str().unwrap())
            .unwrap()
            .unwrap()
            .id
    }
}

#[test]
fn a_file_of_a_library_is_its_track_of_the_index() {
    let s = setup();
    let id = s.indexed("tone.flac");
    // As Windows hands it, whatever its case.
    let file = PathBuf::from(s.root.join("tone.flac").to_str().unwrap().to_uppercase());
    for passing in [true, false] {
        let found = s.service.find_handed(std::slice::from_ref(&file), passing);
        assert_eq!(found.ids(), [id]);
        assert_eq!((found.outside, found.ignored), (0, 0));
        // The path as the index writes it.
        assert_eq!(
            found.tracks[0].0,
            paths::normalize_root(&s.root.join("tone.flac")).unwrap()
        );
    }
    // A whole library dropped: its tracks, in the order of their names.
    let found = s.service.find_handed(std::slice::from_ref(&s.root), false);
    assert_eq!(found.tracks.len(), FIXTURES.len());
    assert!(found.ids().iter().all(|id| !Passing::is_passing(*id)));
}

#[test]
fn a_file_out_of_every_library_is_played_in_passing() {
    let s = setup();
    let file = s.outside.join("2 - a.flac");
    let found = s.service.find_handed(std::slice::from_ref(&file), true);
    assert_eq!(found.tracks.len(), 1);
    assert!(Passing::is_passing(found.tracks[0].1));
    // Again: the same track.
    let again = s.service.find_handed(std::slice::from_ref(&file), true);
    assert_eq!(again.ids(), found.ids());

    // A playlist holds tracks of the index only: counted out.
    let found = s
        .service
        .find_handed(&[file, s.root.join("tone.mp3")], false);
    assert_eq!(found.ids(), [s.indexed("tone.mp3")]);
    assert_eq!(found.outside, 1);
}

#[test]
fn a_folder_gives_its_audio_files_in_the_order_of_their_names() {
    let s = setup();
    let found = s
        .service
        .find_handed(std::slice::from_ref(&s.outside), true);
    let names: Vec<String> = found
        .tracks
        .iter()
        .map(|(path, _)| {
            path.strip_prefix(paths::normalize_root(&s.outside).unwrap())
                .unwrap()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    assert_eq!(names, ["2 - a.flac", "10 - b.mp3", r"CD1\1 - c.wav"]);
    assert_eq!(found.ignored, 0);
    assert!(found.ids().iter().all(|id| Passing::is_passing(*id)));
}

#[test]
fn what_is_neither_audio_nor_a_folder_is_ignored() {
    let s = setup();
    let found = s.service.find_handed(
        &[
            s.outside.join("notes.txt"),
            s.dir.path().join("absent.mp3"),
            s.root.join("tone.mp3"),
        ],
        true,
    );
    assert_eq!(found.ids(), [s.indexed("tone.mp3")]);
    assert_eq!(found.ignored, 2);
}

#[test]
fn a_track_the_index_thinks_gone_is_played_in_passing() {
    let s = setup();
    let id = s.indexed("tone.mp3");
    let file = s.root.join("tone.mp3");
    let kept = fs::read(&file).unwrap();
    fs::remove_file(&file).unwrap();
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    // Back before the next scan: read in passing, the index left as it is.
    fs::write(&file, kept).unwrap();
    let found = s.service.find_handed(std::slice::from_ref(&file), true);
    assert_eq!(found.tracks.len(), 1);
    assert_ne!(found.tracks[0].1, id);
    assert!(Passing::is_passing(found.tracks[0].1));
}

#[test]
fn what_is_handed_at_once_is_bounded() {
    let s = setup();
    let many = s.dir.path().join("Beaucoup");
    fs::create_dir(&many).unwrap();
    for n in 0..=MAX_FILES {
        fs::write(many.join(format!("{n}.mp3")), b"").unwrap();
    }
    let found = s
        .service
        .find_handed(&[many, s.outside.join("2 - a.flac")], false);
    assert_eq!(found.outside, MAX_FILES);
    assert!(found.tracks.is_empty());
}

#[test]
fn names_compare_their_numbers_as_numbers() {
    use std::cmp::Ordering::{Equal, Greater, Less};
    for (a, b, order) in [
        ("2 - a", "10 - b", Less),
        ("piste 9", "piste 10", Less),
        ("a02", "a2", Equal),
        ("a", "b", Less),
        ("ab", "a", Greater),
        ("", "a", Less),
        ("cd1", "cd1", Equal),
        ("1 - z", "1 - a", Greater),
    ] {
        assert_eq!(natural(a, b), order, "{a} / {b}");
    }
}
