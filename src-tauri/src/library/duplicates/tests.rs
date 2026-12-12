use super::*;
use crate::library::libraries::TooBroad;
use crate::library::playlists::PlaylistEdit;
use crate::library::scanner::Recorder;
use crate::library::track::tests::{fixture, tagged_copy};

/// A folder for a bin: the tests never touch the user's recycle bin.
pub(crate) struct FolderBin {
    dir: PathBuf,
    /// A file name the bin refuses.
    pub(crate) refuse: Option<&'static str>,
}

impl FolderBin {
    pub(crate) fn at(dir: PathBuf) -> Self {
        Self { dir, refuse: None }
    }
}

impl Bin for FolderBin {
    fn delete(&self, path: &Path) -> io::Result<()> {
        if self.refuse.is_some_and(|name| path.ends_with(name)) {
            return Err(io::Error::other("refusé par Windows"));
        }
        fs::rename(path, self.dir.join(path.file_name().unwrap()))
    }

    fn restore(&self, paths: &[PathBuf], _since_ms: i64) -> io::Result<Vec<PathBuf>> {
        let mut back = Vec::new();
        for path in paths {
            let kept = self.dir.join(path.file_name().unwrap());
            if kept.exists() && !path.exists() {
                fs::rename(kept, path)?;
                back.push(path.clone());
            }
        }
        Ok(back)
    }
}

struct Setup {
    root: PathBuf,
    bin: FolderBin,
    service: LibraryService,
    /// Last: Windows removes no folder whose files the service has open.
    _dir: tempfile::TempDir,
}

/// A library holding:
/// - `x.mp3` and `x (1).mp3`: the same file;
/// - `y.ogg` and `y2.ogg`: the same sound, tagged apart;
/// - `z.opus` and `z (1).opus`: the same file of a format without print;
/// - `w.wav`, alone.
fn setup() -> Setup {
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
    tagged_copy("tone.mp3", &root.join("x.mp3"), "X");
    fs::copy(root.join("x.mp3"), root.join("x (1).mp3")).unwrap();
    tagged_copy("tone.ogg", &root.join("y.ogg"), "Y");
    tagged_copy("tone.ogg", &root.join("y2.ogg"), "Y, une copie retaguée");
    tagged_copy("tone.opus", &root.join("z.opus"), "Z");
    fs::copy(root.join("z.opus"), root.join("z (1).opus")).unwrap();
    tagged_copy("tone.wav", &root.join("w.wav"), "W");
    service.add(&root).unwrap();
    service.wait_idle();
    let bin = dir.path().join("Corbeille");
    fs::create_dir(&bin).unwrap();
    Setup {
        root,
        bin: FolderBin::at(bin),
        service,
        _dir: dir,
    }
}

impl Setup {
    fn id(&self, name: &str) -> TrackId {
        let path = paths::normalize_root(&self.root.join(name)).unwrap();
        self.service
            .index()
            .track_by_path(path.to_str().unwrap())
            .unwrap()
            .unwrap()
            .id
    }

    fn status(&self, id: TrackId) -> TrackStatus {
        self.service.index().track(id).unwrap().unwrap().status
    }

    /// Every print made, as the scan thread does it in the background.
    fn print_all(&self) {
        let mut index = self.service.index();
        for item in index.to_print(TrackId(0), usize::MAX).unwrap() {
            let print = fingerprint::print(Path::new(&item.path));
            index.set_print(item.id, item.stamp, print).unwrap();
        }
    }
}

/// Counts the files the searches of this thread read, from now on.
fn counting_reads() -> std::rc::Rc<std::cell::Cell<usize>> {
    let reads = std::rc::Rc::new(std::cell::Cell::new(0));
    let counted = std::rc::Rc::clone(&reads);
    BEFORE_READ.set(Some(Box::new(move || counted.set(counted.get() + 1))));
    reads
}

/// KAN-105: a second search reads no file unchanged since the first; one
/// changed, same size, is read again, and is no longer the same bytes.
#[test]
fn a_second_search_reads_no_file_unchanged() {
    let s = setup();
    let library = s.service.list().unwrap()[0].library.id;
    s.service.set_watch(library, false).unwrap();
    s.print_all();
    let reads = counting_reads();
    let first = s.service.find_duplicates().unwrap();
    // Kept by the scan thread.
    s.service.wait_idle();
    // x.mp3 and its copy, z.opus and its copy, and y.ogg and y2.ogg: the
    // same sound and the same size, compared byte for byte.
    assert_eq!(reads.get(), 6);
    let again = s.service.find_duplicates().unwrap();
    assert_eq!(reads.get(), 6);
    assert_eq!(again, first);

    let copy = s.root.join("x (1).mp3");
    let mut bytes = fs::read(&copy).unwrap();
    *bytes.last_mut().unwrap() ^= 0xff;
    std::thread::sleep(Duration::from_millis(20));
    fs::write(&copy, bytes).unwrap();
    let changed = s.service.find_duplicates().unwrap();
    assert_eq!(reads.get(), 7);
    BEFORE_READ.set(None);
    // Its print, not read again without a scan, still says the same sound:
    // the bytes apart, the group is no longer identical.
    let kind = |found: &Duplicates| {
        found
            .groups
            .iter()
            .find(|g| g.ids.contains(&s.id("x (1).mp3")))
            .map(|g| g.kind)
    };
    assert_eq!(kind(&first), Some(DuplicateKind::Identical));
    assert_eq!(kind(&changed), Some(DuplicateKind::Sound));
}

/// KAN-105: a search outrun by a newer one stops reading, and what it
/// hashed is kept for the next.
#[test]
fn a_search_outrun_stops_and_keeps_what_it_read() {
    let Setup { service, _dir, .. } = setup();
    let service = std::sync::Arc::new(service);
    let library = service.list().unwrap()[0].library.id;
    service.set_watch(library, false).unwrap();
    let reads = std::rc::Rc::new(std::cell::Cell::new(0));
    {
        let (service, reads) = (std::sync::Arc::clone(&service), std::rc::Rc::clone(&reads));
        BEFORE_READ.set(Some(Box::new(move || {
            reads.set(reads.get() + 1);
            // Another search starts as this one reads its first file.
            if reads.get() == 1 {
                service.duplicate_searches.fetch_add(1, Ordering::SeqCst);
            }
        })));
    }
    assert_eq!(
        service.find_duplicates(),
        Err(LibraryError::DuplicatesOutdated)
    );
    assert_eq!(reads.get(), 1);
    service.wait_idle();
    let kept: i64 = service
        .index()
        .conn
        .query_row(
            "SELECT count(*) FROM tracks WHERE whole_hash IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(kept, 1);
    // The next reads only the ones not hashed yet.
    let reads = counting_reads();
    service.find_duplicates().unwrap();
    BEFORE_READ.set(None);
    assert_eq!(reads.get(), 5);
}

#[test]
fn finds_the_same_file_and_the_same_sound() {
    let s = setup();
    // The scan thread may have printed some already.
    let before = s.service.find_duplicates().unwrap();
    assert!(before.unprinted <= 7);
    s.print_all();
    let found = s.service.find_duplicates().unwrap();
    assert_eq!(found.unprinted, 0);
    let named = |ids: &[&str]| ids.iter().map(|n| s.id(n)).collect::<Vec<_>>();
    let mut expected = vec![
        DuplicateGroup {
            kind: DuplicateKind::Identical,
            ids: named(&["x.mp3", "x (1).mp3"]),
        },
        DuplicateGroup {
            kind: DuplicateKind::Identical,
            ids: named(&["z.opus", "z (1).opus"]),
        },
        DuplicateGroup {
            kind: DuplicateKind::Sound,
            ids: named(&["y.ogg", "y2.ogg"]),
        },
    ];
    for group in &mut expected {
        group.ids.sort();
    }
    expected.sort_by_key(|g| (g.kind == DuplicateKind::Sound, g.ids[0]));
    assert_eq!(found.groups, expected);
}

#[test]
fn sends_the_ones_let_go_to_the_bin_and_gives_their_marks_and_playlists_to_the_one_kept() {
    let s = setup();
    let (keep, copy) = (s.id("x.mp3"), s.id("x (1).mp3"));
    s.service
        .index()
        .mark_tracks(&[copy], Some(true), Some(4))
        .unwrap();
    // Played and skipped, each of them (KAN-48).
    {
        let mut index = s.service.index();
        index.record_play(keep, 1_000).unwrap();
        index.record_play(copy, 5_000).unwrap();
        index.record_play(copy, 3_000).unwrap();
        index.record_skip(copy).unwrap();
    }
    for (name, tracks) in [("Soir", vec![copy]), ("Matin", vec![keep, copy])] {
        s.service
            .edit_playlists(PlaylistEdit::Create {
                name: name.to_owned(),
                folder: None,
                tracks,
            })
            .unwrap();
    }
    let size = fs::metadata(s.root.join("x (1).mp3")).unwrap().len();

    let report = s
        .service
        .trash_duplicates(
            &[LetGo {
                keep,
                trash: vec![copy, keep, copy],
            }],
            &s.bin,
        )
        .unwrap();
    assert_eq!((report.trashed, report.freed), (1, size));
    assert!(report.refused.is_empty());
    assert!(!s.root.join("x (1).mp3").exists());
    assert!(s.bin.dir.join("x (1).mp3").exists());
    assert!(matches!(s.status(copy), TrackStatus::Missing { .. }));
    let marks: (bool, i64) = s
        .service
        .index()
        .conn
        .query_row(
            "SELECT favorite, rating FROM tracks WHERE id = ?1",
            [keep.0],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(marks, (true, 4));
    // Its listens moved to the one kept, its history too.
    let index = s.service.index();
    let counts = |id| index.counts(id).unwrap().unwrap();
    assert_eq!(
        (
            counts(keep).plays,
            counts(keep).played_ms,
            counts(keep).skips
        ),
        (3, Some(5_000), 1)
    );
    assert_eq!(
        (
            counts(copy).plays,
            counts(copy).played_ms,
            counts(copy).skips
        ),
        (0, None, 0)
    );
    let history: i64 = index
        .conn
        .query_row(
            "SELECT COUNT(*) FROM listens WHERE track_id = ?1",
            [keep.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(history, 3);
    drop(index);
    let lists = s.service.playlists().unwrap().playlists;
    assert!(lists.iter().all(|p| p.tracks == [keep]), "{lists:?}");
    assert_eq!(s.service.last_trash().unwrap().map(|c| c.files), Some(1));

    // Undone: the file is back, its track too, same id.
    let restored = s.service.undo_trash(&s.bin).unwrap();
    assert_eq!(
        restored,
        RestoreReport {
            restored: 1,
            missing: 0
        }
    );
    s.service.wait_idle();
    assert!(s.root.join("x (1).mp3").exists());
    assert_eq!(s.status(copy), TrackStatus::Present);
    assert_eq!(s.service.last_trash().unwrap(), None);
    assert_eq!(
        s.service.undo_trash(&s.bin),
        Err(LibraryError::NoTrashChange)
    );
}

#[test]
fn lets_go_of_nothing_that_changed_left_or_is_not_its_to_take() {
    let mut s = setup();
    let ids = |names: &[&str]| names.iter().map(|n| s.id(n)).collect::<Vec<_>>();
    let [keep, changed, gone, refused, outside] =
        ids(&["x.mp3", "x (1).mp3", "y.ogg", "y2.ogg", "w.wav"])[..]
    else {
        unreachable!()
    };
    // Changed since it was read: another program wrote it.
    fs::write(s.root.join("x (1).mp3"), b"autre chose").unwrap();
    // Gone since it was read.
    fs::remove_file(s.root.join("y.ogg")).unwrap();
    // Refused by the bin.
    s.bin.refuse = Some("y2.ogg");
    // Under no library: never touched.
    let elsewhere = s.bin.dir.parent().unwrap().join("w.wav");
    fs::copy(fixture("tone.wav"), &elsewhere).unwrap();
    s.service
        .index()
        .conn
        .execute(
            "UPDATE tracks SET path = ?2 WHERE id = ?1",
            params![outside.0, elsewhere.to_str().unwrap()],
        )
        .unwrap();

    let report = s
        .service
        .trash_duplicates(
            &[
                LetGo {
                    keep,
                    trash: vec![changed, gone, refused, outside, TrackId(999)],
                },
                // The track kept is not there: nothing goes for it.
                LetGo {
                    keep: TrackId(998),
                    trash: vec![keep],
                },
            ],
            &s.bin,
        )
        .unwrap();
    assert_eq!(report.trashed, 0);
    let reasons: Vec<(TrackId, TrashRefusal)> = report
        .refused
        .into_iter()
        .map(|r| (r.id, r.refusal))
        .collect();
    assert_eq!(
        reasons,
        [
            (changed, TrashRefusal::Changed),
            (gone, TrashRefusal::Gone),
            (
                refused,
                TrashRefusal::Failed {
                    message: "refusé par Windows".to_owned()
                }
            ),
            (outside, TrashRefusal::Outside),
            (TrackId(999), TrashRefusal::Gone),
            (keep, TrashRefusal::KeptGone),
        ]
    );
    assert!(elsewhere.exists() && s.root.join("y2.ogg").exists());
    // Nothing sent: nothing to undo.
    assert_eq!(s.service.last_trash().unwrap(), None);
}

/// KAN-108: a file under a folder ending with a dot stays: the bin would
/// reach the twin without the dot, the file kept.
#[test]
fn lets_go_of_no_file_whose_folder_windows_would_trim() {
    let s = setup();
    let keep = s.id("x.mp3");
    let twin = s.id("x (1).mp3");
    // As the index writes it: on GitHub, the temporary folder has a short
    // name (RUNNER~1) that no library holds.
    let dotted = paths::normalize_root(&s.root)
        .unwrap()
        .join(r"Album.\x (1).mp3");
    fs::create_dir(paths::for_io(&s.root.join("Album."))).unwrap();
    fs::rename(
        paths::for_io(&s.root.join("x (1).mp3")),
        paths::for_io(&dotted),
    )
    .unwrap();
    s.service
        .index()
        .conn
        .execute(
            "UPDATE tracks SET path = ?2 WHERE id = ?1",
            params![twin.0, dotted.to_str().unwrap()],
        )
        .unwrap();
    let report = s
        .service
        .trash_duplicates(
            &[LetGo {
                keep,
                trash: vec![twin],
            }],
            &s.bin,
        )
        .unwrap();
    assert_eq!(report.trashed, 0);
    assert_eq!(
        report.refused,
        [Refused {
            id: twin,
            refusal: TrashRefusal::Trimmed
        }]
    );
    assert!(fs::metadata(paths::for_io(&dotted)).is_ok());
    assert!(s.root.join("x.mp3").is_file());
}

/// KAN-83: the index refuses the second group; the files sent to the bin
/// before it, its own too, are put back by the undo.
#[test]
fn an_error_in_a_sending_keeps_its_undo() {
    let s = setup();
    let ys = [s.id("y.ogg"), s.id("y2.ogg")];
    let xs = [s.id("x.mp3"), s.id("x (1).mp3")];
    let refuse = format!(
        "CREATE TRIGGER refuse BEFORE UPDATE ON tracks WHEN OLD.id = {}          BEGIN SELECT RAISE(ABORT, 'refused'); END",
        xs[0].0
    );
    s.service.index().conn.execute_batch(&refuse).unwrap();
    let groups = [
        LetGo {
            keep: ys[0],
            trash: vec![ys[1]],
        },
        LetGo {
            keep: xs[0],
            trash: vec![xs[1]],
        },
    ];
    assert!(s.service.trash_duplicates(&groups, &s.bin).is_err());
    assert!(!s.root.join("y2.ogg").exists());
    assert!(!s.root.join("x (1).mp3").exists());
    assert_eq!(s.service.last_trash().unwrap().map(|c| c.files), Some(2));

    s.service
        .index()
        .conn
        .execute_batch("DROP TRIGGER refuse")
        .unwrap();
    let back = s.service.undo_trash(&s.bin).unwrap();
    assert_eq!(back.restored, 2);
    assert!(s.root.join("y2.ogg").is_file() && s.root.join("x (1).mp3").is_file());
}

/// KAN-83: the file kept, deleted since the last scan, keeps its twin.
#[test]
fn keeps_the_twin_of_a_file_deleted_since_the_scan() {
    let s = setup();
    let xs = [s.id("x.mp3"), s.id("x (1).mp3")];
    fs::remove_file(s.root.join("x.mp3")).unwrap();
    let report = s
        .service
        .trash_duplicates(
            &[LetGo {
                keep: xs[0],
                trash: vec![xs[1]],
            }],
            &s.bin,
        )
        .unwrap();
    assert_eq!(report.trashed, 0);
    assert_eq!(report.refused[0].refusal, TrashRefusal::KeptGone);
    assert!(s.root.join("x (1).mp3").is_file());
}

#[test]
fn an_undo_says_the_files_the_bin_no_longer_has() {
    let s = setup();
    let (keep, copy) = (s.id("z.opus"), s.id("z (1).opus"));
    s.service
        .trash_duplicates(
            &[LetGo {
                keep,
                trash: vec![copy],
            }],
            &s.bin,
        )
        .unwrap();
    // The bin emptied meanwhile.
    fs::remove_file(s.bin.dir.join("z (1).opus")).unwrap();
    let restored = s.service.undo_trash(&s.bin).unwrap();
    assert_eq!(
        restored,
        RestoreReport {
            restored: 0,
            missing: 1
        }
    );
}

/// The cost of the search, on `KANADE_DUPLICATE_ROWS` tracks (1,000 in
/// the tests), one in a hundred printed like the one before it:
/// `$env:KANADE_DUPLICATE_ROWS=50000; cargo test --release --lib duplicates_cost -- --nocapture`.
#[test]
fn duplicates_cost() {
    let count: i64 = std::env::var("KANADE_DUPLICATE_ROWS").map_or(1_000, |n| n.parse().unwrap());
    let mut index = Index::open_in_memory().unwrap();
    let tracks = (0..count)
        .map(|i| {
            let mut t = crate::library::Track::bare(
                format!(r"D:\Musique\{:03}\{i:05}.flac", i / 100),
                FileStamp {
                    size: 30_000_000 + u64::try_from(i).unwrap(),
                    modified_ms: 1,
                },
            );
            t.format = "FLAC".to_owned();
            t
        })
        .collect();
    index
        .apply(&crate::library::index::Changes {
            insert: tracks,
            ..Default::default()
        })
        .unwrap();
    index
        .conn
        .execute_batch("UPDATE tracks SET print = CASE WHEN id % 100 = 0 THEN id - 1 ELSE id END")
        .unwrap();
    let start = std::time::Instant::now();
    let groups = groups_of(
        &index.duplicate_candidates().unwrap(),
        &mut Hashes::new(&|| true),
    );
    eprintln!(
        "DUPLICATES {count} rows: {:?}, {} groups",
        start.elapsed(),
        groups.len()
    );
    assert_eq!(groups.len(), usize::try_from(count / 100).unwrap());
}
