use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use lofty::config::WriteOptions;
use lofty::prelude::*;
use lofty::tag::Tag;

use super::*;
use crate::library::file_job::BEFORE_DISK;
use crate::library::index::Changes;
use crate::library::libraries::TooBroad;
use crate::library::naming::DEFAULT_TEMPLATE;
use crate::library::scanner::Recorder;
use crate::library::service::LibraryService;
use crate::library::track::tests::fixture;
use crate::store;

pub(crate) struct Setup {
    pub root: PathBuf,
    pub service: LibraryService,
    /// Last: the fields go in their order, and Windows removes no folder
    /// whose files the service still has open.
    pub _dir: tempfile::TempDir,
}

/// A song's tags.
#[derive(Clone, Copy)]
pub(crate) struct Song<'a> {
    pub artist: &'a str,
    pub album: &'a str,
    pub year: Option<u32>,
    pub disc: Option<u32>,
    pub track: Option<u32>,
    pub title: &'a str,
}

pub(crate) const SO_WHAT: Song<'static> = Song {
    artist: "Miles Davis",
    album: "Kind of Blue",
    year: Some(1959),
    disc: None,
    track: Some(1),
    title: "So What",
};

/// A copy of the FLAC fixture at `at` under `root`, tagged as `song`.
pub(crate) fn song(root: &Path, at: &str, song: Song<'_>) -> PathBuf {
    song_of("tone.flac", root, at, song)
}

pub(crate) fn song_of(fixture_name: &str, root: &Path, at: &str, song: Song<'_>) -> PathBuf {
    let dest = root.join(at);
    fs::create_dir_all(dest.parent().unwrap()).unwrap();
    fs::copy(fixture(fixture_name), &dest).unwrap();
    let mut file = lofty::read_from_path(&dest).unwrap();
    let mut tag = Tag::new(file.primary_tag_type());
    tag.set_artist(song.artist.to_owned());
    tag.set_album(song.album.to_owned());
    tag.set_title(song.title.to_owned());
    if let Some(n) = song.track {
        tag.set_track(n);
    }
    if let Some(d) = song.disc {
        tag.set_disk(d);
    }
    if let Some(y) = song.year {
        tag.insert_text(ItemKey::RecordingDate, y.to_string());
    }
    file.insert_tag(tag);
    file.save_to_path(&dest, WriteOptions::default()).unwrap();
    dest
}

/// A library at `Musique`, with what `fill` puts in it, scanned.
pub(crate) fn library(fill: impl FnOnce(&Path)) -> Setup {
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
    fill(&root);
    service.add(&root).unwrap();
    service.wait_idle();
    let root = paths::normalize_root(&root).unwrap();
    Setup {
        _dir: dir,
        root,
        service,
    }
}

impl Setup {
    pub(crate) fn id(&self, at: &str) -> TrackId {
        let path = self.root.join(at);
        self.service
            .index()
            .track_by_path(path.to_str().unwrap())
            .unwrap()
            .unwrap_or_else(|| panic!("{at} not indexed"))
            .id
    }

    pub(crate) fn all(&self) -> Vec<TrackId> {
        self.service
            .index()
            .tracks()
            .unwrap()
            .into_iter()
            .map(|t| t.id)
            .collect()
    }

    fn preview(&self, ids: &[TrackId], template: &str) -> TidyPreview {
        let template = Template::parse(template).unwrap();
        plan(|| self.service.reads(), ids, &template)
            .unwrap()
            .preview()
    }
}

/// The moves of a preview as (from, to, why it stays).
fn moves(preview: &TidyPreview) -> Vec<(&str, &str, Option<Left>)> {
    preview
        .moves
        .iter()
        .map(|m| (m.from.as_str(), m.to.as_str(), m.left.clone()))
        .collect()
}

#[test]
fn plans_each_track_where_the_template_puts_it() {
    let s = library(|root| {
        song(root, r"Nouveau dossier (3)\track01.flac", SO_WHAT);
        song(
            root,
            r"Nouveau dossier (3)\track02.flac",
            Song {
                track: Some(2),
                title: "Freddie Freeloader",
                ..SO_WHAT
            },
        );
        song(
            root,
            r"Miles Davis\1959 - Kind of Blue\03 - Blue in Green.flac",
            Song {
                track: Some(3),
                title: "Blue in Green",
                ..SO_WHAT
            },
        );
    });
    let preview = s.preview(&s.all(), DEFAULT_TEMPLATE);
    assert_eq!(preview.unchanged, 1);
    assert_eq!(
        moves(&preview),
        [
            (
                r"Nouveau dossier (3)\track01.flac",
                r"Miles Davis\1959 - Kind of Blue\01 - So What.flac",
                None
            ),
            (
                r"Nouveau dossier (3)\track02.flac",
                r"Miles Davis\1959 - Kind of Blue\02 - Freddie Freeloader.flac",
                None
            ),
        ]
    );
    assert!(
        preview
            .moves
            .iter()
            .all(|m| m.library == "Musique" && m.id.is_some())
    );
    // Only the tracks asked for, each once.
    let one = s.id(r"Nouveau dossier (3)\track02.flac");
    let preview = s.preview(&[one, one, TrackId(999)], r"{artiste}\{titre}");
    assert_eq!(
        moves(&preview),
        [(
            r"Nouveau dossier (3)\track02.flac",
            r"Miles Davis\Freddie Freeloader.flac",
            None
        )]
    );
    assert_eq!(
        libraries_of(&s.service.index(), &[one, TrackId(999)])
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn numbers_with_the_disc_only_an_album_of_several() {
    let s = library(|root| {
        for (disc, track) in [(1, 1), (1, 2), (2, 1)] {
            song(
                root,
                &format!(r"Box\d{disc}t{track}.flac"),
                Song {
                    disc: Some(disc),
                    track: Some(track),
                    title: "T",
                    album: "Box",
                    ..SO_WHAT
                },
            );
        }
        song(
            root,
            r"Single\a.flac",
            Song {
                disc: Some(1),
                ..SO_WHAT
            },
        );
    });
    let preview = s.preview(&s.all(), r"{album}\[{piste} - ]{titre}");
    let mut targets: Vec<&str> = preview.moves.iter().map(|m| m.to.as_str()).collect();
    targets.sort_unstable();
    assert_eq!(
        targets,
        [
            r"Box\1-01 - T.flac",
            r"Box\1-02 - T.flac",
            r"Box\2-01 - T.flac",
            r"Kind of Blue\01 - So What.flac"
        ]
    );
}

#[test]
fn a_hostile_tag_never_leads_out_of_the_library() {
    let s = library(|root| {
        song(
            root,
            "a.flac",
            Song {
                artist: r"..\..",
                album: "..",
                title: r"..\..\Windows\System32\evil",
                ..SO_WHAT
            },
        );
    });
    let preview = s.preview(&s.all(), DEFAULT_TEMPLATE);
    let (_, to, left) = moves(&preview)[0].clone();
    assert_eq!(left, None);
    // The album « .. » is the end of its folder's name: its dots go.
    assert_eq!(to, r".._\1959 -\01 - .._.._Windows_System32_evil.flac");
    let template = Template::parse(DEFAULT_TEMPLATE).unwrap();
    let ids = s.all();
    let plan = plan(|| s.service.reads(), &ids, &template).unwrap();
    assert!(paths::is_under(
        &plan.moves[0].to.to_string_lossy(),
        &s.root.to_string_lossy()
    ));
}

#[test]
fn two_files_to_one_name_or_a_name_taken_stay() {
    let s = library(|root| {
        // The same song twice: neither knows which one keeps the name.
        song(root, r"A\x.flac", SO_WHAT);
        song(root, r"B\x.flac", SO_WHAT);
        // A name taken by a file the tidying leaves.
        let freddie = Song {
            track: Some(2),
            title: "Freddie Freeloader",
            ..SO_WHAT
        };
        song(root, r"C\y.flac", freddie);
        fs::create_dir_all(root.join(r"Miles Davis\1959 - Kind of Blue")).unwrap();
        fs::write(
            root.join(r"Miles Davis\1959 - Kind of Blue\02 - Freddie Freeloader.flac"),
            b"not music",
        )
        .unwrap();
    });
    let ids = [s.id(r"A\x.flac"), s.id(r"B\x.flac"), s.id(r"C\y.flac")];
    let preview = s.preview(&ids, DEFAULT_TEMPLATE);
    let mut got = moves(&preview);
    got.sort_by_key(|m| m.0);
    assert_eq!(
        got,
        [
            (
                r"A\x.flac",
                r"Miles Davis\1959 - Kind of Blue\01 - So What.flac",
                Some(Left::Collision)
            ),
            (
                r"B\x.flac",
                r"Miles Davis\1959 - Kind of Blue\01 - So What.flac",
                Some(Left::Collision)
            ),
            (
                r"C\y.flac",
                r"Miles Davis\1959 - Kind of Blue\02 - Freddie Freeloader.flac",
                Some(Left::Exists)
            ),
        ]
    );
}

#[test]
fn a_name_freed_by_the_tidying_is_not_taken() {
    let s = library(|root| {
        // b.flac goes away, a.flac takes its name: a chain, not a clash.
        song(
            root,
            "a.flac",
            Song {
                title: "b",
                ..SO_WHAT
            },
        );
        song(
            root,
            "b.flac",
            Song {
                title: "c",
                ..SO_WHAT
            },
        );
    });
    let preview = s.preview(&s.all(), "{titre}");
    assert_eq!(
        moves(&preview),
        [("a.flac", "b.flac", None), ("b.flac", "c.flac", None)]
    );
    // Only one of them: the other keeps its name.
    let a = s.id("a.flac");
    assert_eq!(
        moves(&s.preview(&[a], "{titre}")),
        [("a.flac", "b.flac", Some(Left::Exists))]
    );
}

#[test]
fn a_name_differing_only_by_case_is_a_rename() {
    let s = library(|root| {
        song(root, "so what.flac", SO_WHAT);
    });
    let preview = s.preview(&s.all(), "{titre}");
    assert_eq!(moves(&preview), [("so what.flac", "So What.flac", None)]);
}

#[test]
fn a_track_gone_or_unreadable_stays() {
    let s = library(|root| {
        song(root, "gone.flac", SO_WHAT);
        song(
            root,
            "damaged.flac",
            Song {
                title: "Other",
                ..SO_WHAT
            },
        );
    });
    let (gone, damaged) = (s.id("gone.flac"), s.id("damaged.flac"));
    fs::remove_file(s.root.join("gone.flac")).unwrap();
    fs::write(s.root.join("damaged.flac"), b"no longer flac").unwrap();
    s.service
        .scan(s.service.list().unwrap()[0].library.id, false)
        .unwrap();
    s.service.wait_idle();
    let preview = s.preview(&[gone, damaged], "{titre}");
    let mut got = moves(&preview);
    got.sort_by_key(|m| m.0);
    assert_eq!(
        got,
        [
            ("damaged.flac", "Other.flac", Some(Left::Damaged)),
            ("gone.flac", "So What.flac", Some(Left::Gone)),
        ]
    );
}

/// A name that a track gone keeps in the index is taken, even written in
/// another case, accents included: the index on `lower(path)` finds it,
/// where the whole table was read (KAN-104).
#[test]
fn a_name_a_track_gone_keeps_is_taken_whatever_its_case() {
    let s = library(|root| {
        song(
            root,
            r"Rip\a.flac",
            Song {
                title: "Été",
                ..SO_WHAT
            },
        );
        song(
            root,
            r"Rip\b.flac",
            Song {
                track: Some(2),
                ..SO_WHAT
            },
        );
        for gone in ["ÉTÉ.flac", "SO WHAT.flac"] {
            song(
                root,
                gone,
                Song {
                    title: "Gone",
                    ..SO_WHAT
                },
            );
        }
    });
    for gone in ["ÉTÉ.flac", "SO WHAT.flac"] {
        fs::remove_file(s.root.join(gone)).unwrap();
    }
    s.service
        .scan(s.service.list().unwrap()[0].library.id, false)
        .unwrap();
    s.service.wait_idle();
    let ids = [s.id(r"Rip\a.flac"), s.id(r"Rip\b.flac")];
    assert_eq!(
        moves(&s.preview(&ids, "{titre}")),
        [
            (r"Rip\a.flac", "Été.flac", Some(Left::Exists)),
            (r"Rip\b.flac", "So What.flac", Some(Left::Exists)),
        ]
    );
    // Other names are free.
    let sub = "{album}\\{titre}";
    assert!(
        moves(&s.preview(&ids, sub))
            .iter()
            .all(|(_, _, left)| left.is_none())
    );
}

/// The preview is made again at each key typed in the template: the disk
/// is read with the index let go, or every command and the player wait
/// on a large library (KAN-104).
#[test]
fn the_index_is_free_while_the_disk_is_read() {
    let Setup { service, _dir, .. } = library(|root| {
        song(root, r"Rip\track01.flac", SO_WHAT);
        fs::write(root.join(r"Rip\cover.jpg"), b"jpg").unwrap();
        fs::write(root.join(r"Rip\track01.lrc"), b"[00:01]So").unwrap();
    });
    let service = Arc::new(service);
    let looks = Arc::new(AtomicUsize::new(0));
    {
        let service = Arc::clone(&service);
        let looks = Arc::clone(&looks);
        BEFORE_DISK.set(Some(Box::new(move || {
            assert!(
                service.index_is_free() && service.reads_is_free(),
                "the disk is read, the index held"
            );
            looks.fetch_add(1, Ordering::Relaxed);
        })));
    }
    let ids: Vec<TrackId> = service
        .reads()
        .tracks()
        .unwrap()
        .iter()
        .map(|t| t.id)
        .collect();
    let preview = service.tidy_preview(&ids, DEFAULT_TEMPLATE);
    let report = service.tidy(&ids, DEFAULT_TEMPLATE, |_| {});
    BEFORE_DISK.set(None);
    assert_eq!(preview.unwrap().moves.len(), 3);
    let report = report.unwrap();
    assert_eq!((report.moved, report.neighbours), (1, 2));
    // By the preview, then again by the tidying: the way to the track's
    // new folder (KAN-108), its new name, its lyrics, its album's folder,
    // then the three new names.
    assert_eq!(looks.load(Ordering::Relaxed), 2 * 7);
}

/// The cost of the preview of one album of 12 tracks, the index holding
/// others, none on the disk: 1,000 tracks in the tests, 50,000 to measure,
/// in release:
/// `$env:KANADE_TIDY_ROWS=50000; cargo test --release --lib tidy_cost -- --nocapture`.
#[test]
fn tidy_cost() {
    let count: usize = std::env::var("KANADE_TIDY_ROWS").map_or(1_000, |n| n.parse().unwrap());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Musique");
    fs::create_dir(&root).unwrap();
    let mut index = Index::open_in_memory().unwrap();
    index.add_library(&root, &TooBroad::default(), 0).unwrap();
    let root = paths::normalize_root(&root).unwrap();
    let tracks = (0..count)
        .map(|i| {
            let path = root.join(format!(r"Rip {}\{i}.flac", i / 12));
            let mut t = crate::library::Track::bare(
                path.to_string_lossy().into_owned(),
                FileStamp {
                    size: 30_000_000,
                    modified_ms: 0,
                },
            );
            t.title = Some(format!("Titre {i}"));
            t.artist = Some(format!("Artiste {}", i / 500));
            t.album = Some(format!("Album {}", i / 12));
            t.track_number = u32::try_from(i % 12 + 1).ok();
            // One album in 20 of two discs.
            t.disc_number = Some(if (i / 12) % 20 == 1 { 2 } else { 1 });
            t
        })
        .collect();
    index
        .apply(&Changes {
            insert: tracks,
            ..Changes::default()
        })
        .unwrap();
    let ids: Vec<TrackId> = (0..12)
        .map(|i| {
            let path = root.join(format!(r"Rip 0\{i}.flac"));
            index
                .track_by_path(&path.to_string_lossy())
                .unwrap()
                .unwrap()
                .id
        })
        .collect();
    let template = Template::parse(DEFAULT_TEMPLATE).unwrap();
    let start = Instant::now();
    let plan = plan(|| &index, &ids, &template).unwrap();
    eprintln!("TIDY one album among {count} tracks: {:?}", start.elapsed());
    assert_eq!(plan.moves.len(), 12);
    assert!(plan.moves.iter().all(|m| m.left.is_none()));
}

#[test]
fn neighbours_follow_their_album() {
    let s = library(|root| {
        song(root, r"Rip\track01.flac", SO_WHAT);
        song(
            root,
            r"Rip\track02.flac",
            Song {
                track: Some(2),
                title: "Freddie",
                ..SO_WHAT
            },
        );
        fs::write(root.join(r"Rip\cover.jpg"), b"jpg").unwrap();
        fs::write(root.join(r"Rip\booklet.pdf"), b"pdf").unwrap();
        fs::write(root.join(r"Rip\track01.lrc"), b"[00:01]So").unwrap();
        fs::create_dir(root.join(r"Rip\Scans")).unwrap();
        fs::write(root.join(r"Rip\Scans\back.png"), b"png").unwrap();
    });
    let preview = s.preview(&s.all(), DEFAULT_TEMPLATE);
    let album = r"Miles Davis\1959 - Kind of Blue";
    let expected: Vec<(String, String)> = [
        (r"Rip\track01.flac", r"01 - So What.flac"),
        (r"Rip\track02.flac", r"02 - Freddie.flac"),
        (r"Rip\track01.lrc", r"01 - So What.lrc"),
        (r"Rip\booklet.pdf", "booklet.pdf"),
        (r"Rip\cover.jpg", "cover.jpg"),
        (r"Rip\Scans\back.png", r"Scans\back.png"),
    ]
    .iter()
    .map(|(from, to)| ((*from).to_owned(), format!(r"{album}\{to}")))
    .collect();
    let got: Vec<(String, String)> = preview
        .moves
        .iter()
        .map(|m| (m.from.clone(), m.to.clone()))
        .collect();
    assert_eq!(got, expected);
    assert!(preview.moves.iter().all(|m| m.left.is_none()));
    assert_eq!(preview.moves.iter().filter(|m| m.id.is_none()).count(), 4);
}

/// KAN-108: a junction where the template puts an album leads out of the
/// library, whatever the path says: its tracks stay, and say why.
#[test]
fn a_junction_on_the_way_keeps_the_tracks_where_they_are() {
    let s = library(|root| {
        song(root, r"Rip\track01.flac", SO_WHAT);
    });
    let outside = s.root.parent().unwrap().join("Ailleurs");
    fs::create_dir(&outside).unwrap();
    paths::junction(&s.root.join("Miles Davis"), &outside);
    let preview = s.preview(&s.all(), DEFAULT_TEMPLATE);
    assert_eq!(
        moves(&preview),
        [(
            r"Rip\track01.flac",
            r"Miles Davis\1959 - Kind of Blue\01 - So What.flac",
            Some(Left::Link)
        )]
    );
}

/// KAN-108: a name that only lowering takes for the track's own (the
/// Kelvin sign for « k ») is another name to NTFS: taken by another file.
#[test]
fn a_name_lowering_alone_takes_for_its_own_is_taken() {
    let s = library(|root| {
        song(
            root,
            "kelvin.flac",
            Song {
                title: "\u{212a}elvin",
                ..SO_WHAT
            },
        );
    });
    let other = s.root.join("\u{212a}elvin.flac");
    fs::write(&other, b"another file").unwrap();
    let preview = s.preview(&s.all(), "{titre}");
    assert_eq!(
        moves(&preview),
        [("kelvin.flac", "\u{212a}elvin.flac", Some(Left::Exists))]
    );
}

/// KAN-108: the empty file a tidying cut short left at a name keeps it no
/// more, read by the scan since or not; a file with something in it does.
#[test]
fn an_empty_file_left_at_a_name_does_not_take_it() {
    let s = library(|root| {
        song(root, "a.flac", SO_WHAT);
        fs::write(root.join("So What.flac"), b"").unwrap();
        song(
            root,
            "b.flac",
            Song {
                title: "Freddie",
                ..SO_WHAT
            },
        );
    });
    let library = s.service.list().unwrap()[0].library.id;
    s.service.set_watch(library, false).unwrap();
    // Left after the scan: not in the index.
    fs::write(s.root.join("Freddie.flac"), b"").unwrap();
    let (a, b) = (s.id("a.flac"), s.id("b.flac"));
    let template = Template::parse("{titre}").unwrap();
    let plan = plan(|| s.service.reads(), &[a, b], &template).unwrap();
    let empty = s.id("So What.flac");
    let got: Vec<_> = plan
        .moves
        .iter()
        .map(|m| (m.track, m.left.clone(), m.replaces))
        .collect();
    assert_eq!(got, [(Some(a), None, Some(empty)), (Some(b), None, None)]);
    // Something in it: taken.
    fs::write(s.root.join("Freddie.flac"), b"x").unwrap();
    assert_eq!(
        moves(&s.preview(&[b], "{titre}")),
        [("b.flac", "Freddie.flac", Some(Left::Exists))]
    );
}

/// KAN-108: the copy a writing of tags left behind, Kanade stopped, is no
/// neighbour of its album: it stays where the writing will look for it.
#[test]
fn the_copy_of_a_writing_of_tags_stays() {
    let s = library(|root| {
        song(root, r"Rip\track01.flac", SO_WHAT);
        fs::write(root.join(r"Rip\cover.jpg"), b"jpg").unwrap();
        fs::write(root.join(r"Rip\.kanade-tags.tmp"), b"copy").unwrap();
        fs::create_dir(root.join(r"Rip\Scans")).unwrap();
        fs::write(root.join(r"Rip\Scans\.KANADE-TAGS.TMP"), b"copy").unwrap();
        fs::write(root.join(r"Rip\Scans\back.png"), b"png").unwrap();
    });
    let preview = s.preview(&s.all(), DEFAULT_TEMPLATE);
    let from: Vec<&str> = preview.moves.iter().map(|m| m.from.as_str()).collect();
    assert_eq!(
        from,
        [r"Rip\track01.flac", r"Rip\cover.jpg", r"Rip\Scans\back.png"]
    );
}

#[test]
fn neighbours_stay_when_their_folder_does_not_go_whole() {
    let s = library(|root| {
        // Two albums in one folder: whose is the cover?
        song(root, r"Mixed\a.flac", SO_WHAT);
        song(
            root,
            r"Mixed\b.flac",
            Song {
                album: "Sketches of Spain",
                ..SO_WHAT
            },
        );
        fs::write(root.join(r"Mixed\cover.jpg"), b"jpg").unwrap();
        // A track asked for, another not: the folder stays.
        song(
            root,
            r"Half\a.flac",
            Song {
                album: "Half",
                ..SO_WHAT
            },
        );
        song(
            root,
            r"Half\b.flac",
            Song {
                album: "Half",
                title: "B",
                ..SO_WHAT
            },
        );
        fs::write(root.join(r"Half\cover.jpg"), b"jpg").unwrap();
        // A file Kanade cannot read, which stays: the folder stays too.
        song(
            root,
            r"Odd\a.flac",
            Song {
                album: "Odd",
                ..SO_WHAT
            },
        );
        fs::write(root.join(r"Odd\extra.mp3"), b"not music").unwrap();
        fs::write(root.join(r"Odd\cover.jpg"), b"jpg").unwrap();
        // Tracks right in the library's folder: its files are not an album's.
        song(
            root,
            "root.flac",
            Song {
                album: "Root",
                ..SO_WHAT
            },
        );
        fs::write(root.join("notes.txt"), b"mine").unwrap();
    });
    let mut ids = s.all();
    ids.retain(|id| *id != s.id(r"Half\b.flac"));
    let preview = s.preview(&ids, DEFAULT_TEMPLATE);
    assert!(
        preview.moves.iter().all(|m| m.id.is_some()),
        "{:?}",
        moves(&preview)
    );
    assert_eq!(preview.moves.len(), 6);
}

#[test]
fn an_album_in_disc_folders_takes_its_neighbours_along() {
    let s = library(|root| {
        for disc in [1, 2] {
            song(
                root,
                &format!(r"Box\CD{disc}\t1.flac"),
                Song {
                    album: "Box",
                    disc: Some(disc),
                    ..SO_WHAT
                },
            );
            // The same name in each disc's folder: they would clash.
            fs::write(root.join(format!(r"Box\CD{disc}\folder.jpg")), b"jpg").unwrap();
        }
        fs::write(root.join(r"Box\cover.jpg"), b"jpg").unwrap();
    });
    let preview = s.preview(&s.all(), DEFAULT_TEMPLATE);
    let album = r"Miles Davis\1959 - Box";
    let mut neighbours: Vec<(&str, &str, Option<Left>)> = moves(&preview)
        .into_iter()
        .filter(|m| !m.0.ends_with(".flac"))
        .collect();
    neighbours.sort_by_key(|m| m.0);
    assert_eq!(
        neighbours,
        [
            (
                r"Box\CD1\folder.jpg",
                &*format!(r"{album}\folder.jpg"),
                Some(Left::Collision)
            ),
            (
                r"Box\CD2\folder.jpg",
                &*format!(r"{album}\folder.jpg"),
                Some(Left::Collision)
            ),
            (r"Box\cover.jpg", &*format!(r"{album}\cover.jpg"), None),
        ]
    );
}

#[test]
fn a_neighbour_never_takes_a_name_taken() {
    let s = library(|root| {
        song(root, r"Rip\a.flac", SO_WHAT);
        fs::write(root.join(r"Rip\cover.jpg"), b"new").unwrap();
        fs::create_dir_all(root.join(r"Miles Davis\1959 - Kind of Blue")).unwrap();
        fs::write(
            root.join(r"Miles Davis\1959 - Kind of Blue\cover.jpg"),
            b"old",
        )
        .unwrap();
    });
    let preview = s.preview(&s.all(), DEFAULT_TEMPLATE);
    assert_eq!(preview.moves[1].left, Some(Left::Exists));
}

#[test]
fn knows_the_folders_of_a_disc() {
    for name in [
        "CD1", "cd 2", "Disc 3", "disc-04", "Disk_1", "Disque 2", "CD.2",
    ] {
        assert!(is_disc_folder(name), "{name}");
    }
    for name in [
        "CD",
        "Disco",
        "CD1 bonus",
        "Discography",
        "Kind of Blue",
        "2",
    ] {
        assert!(!is_disc_folder(name), "{name}");
    }
}

#[test]
fn a_preview_says_where_the_left_files_are_kept() {
    let left = serde_json::to_value(Left::Failed {
        message: "x".into(),
    })
    .unwrap();
    assert_eq!(
        left,
        serde_json::json!({ "reason": "failed", "message": "x" })
    );
    assert_eq!(
        serde_json::to_value(Left::AlbumLeft).unwrap(),
        serde_json::json!({ "reason": "album_left" })
    );
}

#[test]
fn a_taken_name_is_anything_there() {
    let dir = tempfile::tempdir().unwrap();
    assert!(!taken(&dir.path().join("none")));
    fs::write(dir.path().join("file"), b"").unwrap();
    assert!(taken(&dir.path().join("file")));
    assert!(taken(dir.path()));
}
