use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use super::*;
use crate::library::libraries::TooBroad;
use crate::library::scanner::Recorder;
use crate::library::tag_write::TagField;
use crate::library::track::tests::{FIXTURES, tagged_copy};

struct Setup {
    root: PathBuf,
    service: LibraryService,
    /// Last: the fields go in their order, and Windows removes no folder
    /// whose files the service still has open.
    _dir: tempfile::TempDir,
}

/// A library of the fixtures, tagged, scanned.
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
    for (file, _) in FIXTURES {
        tagged_copy(file, &root.join(file), "So What");
    }
    service.add(&root).unwrap();
    service.wait_idle();
    Setup {
        _dir: dir,
        root,
        service,
    }
}

impl Setup {
    /// The id of the track of `file`, in the library.
    fn id(&self, file: &str) -> TrackId {
        let path = crate::library::paths::normalize_root(&self.root.join(file)).unwrap();
        self.service
            .index()
            .track_by_path(path.to_str().unwrap())
            .unwrap()
            .unwrap()
            .id
    }

    fn ids(&self) -> Vec<TrackId> {
        FIXTURES.iter().map(|(file, _)| self.id(file)).collect()
    }

    fn title(&self, id: TrackId) -> Option<String> {
        self.service.index().track(id).unwrap().unwrap().track.title
    }
}

fn edit(fields: &[(TagField, &str)]) -> TagEdit {
    TagEdit::from_input(
        fields
            .iter()
            .map(|(field, value)| (*field, (*value).to_owned()))
            .collect::<BTreeMap<_, _>>(),
    )
    .unwrap()
}

#[test]
fn writes_each_file_keeps_the_index_up_to_date_and_says_how_far_it_is() {
    let s = setup();
    let ids = s.ids();
    let mut heard = Vec::new();
    let report = s
        .service
        .write_tags(&ids, &edit(&[(TagField::Title, "Blue in Green")]), |p| {
            heard.push(p);
        })
        .unwrap();
    assert_eq!(
        report,
        TagReport {
            written: FIXTURES.len(),
            ..TagReport::default()
        }
    );
    let total = FIXTURES.len();
    assert_eq!(heard.first(), Some(&TagProgress { done: 0, total }));
    assert_eq!(heard.last(), Some(&TagProgress { done: total, total }));
    for id in &ids {
        assert_eq!(s.title(*id).as_deref(), Some("Blue in Green"));
    }
    let change = s.service.last_tag_change().unwrap().unwrap();
    assert_eq!(change.files, FIXTURES.len());

    // The watcher, then a scan, find nothing to read again.
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    let last = s.service.list().unwrap()[0]
        .library
        .last_scan
        .clone()
        .unwrap();
    assert_eq!(last.updated, 0);

    // The same again: every file already has it, nothing to undo for it.
    let again = s
        .service
        .write_tags(&ids, &edit(&[(TagField::Title, "Blue in Green")]), |_| {})
        .unwrap();
    assert_eq!(again.unchanged, FIXTURES.len());
    assert_eq!(s.service.last_tag_change().unwrap(), Some(change));
}

#[test]
fn undoes_the_last_change_then_the_one_before() {
    let s = setup();
    let ids = s.ids();
    s.service
        .write_tags(&ids, &edit(&[(TagField::Title, "First")]), |_| {})
        .unwrap();
    s.service
        .write_tags(&ids[..2], &edit(&[(TagField::Title, "Second")]), |_| {})
        .unwrap();

    let report = s.service.undo_tags(|_| {}).unwrap();
    assert_eq!(report.written, 2);
    assert_eq!(s.title(ids[0]).as_deref(), Some("First"));
    assert_eq!(s.title(ids[2]).as_deref(), Some("First"));

    let report = s.service.undo_tags(|_| {}).unwrap();
    assert_eq!(report.written, FIXTURES.len());
    for id in &ids {
        assert_eq!(s.title(*id).as_deref(), Some("So What"));
    }
    assert_eq!(s.service.last_tag_change().unwrap(), None);
    assert_eq!(
        s.service.undo_tags(|_| {}),
        Err(LibraryError::NothingToUndo)
    );
}

/// KAN-54: an older change undone from the history, the later ones kept;
/// a file whose items a later change wrote again is left as it is.
#[test]
fn undoes_an_older_change_unless_a_later_one_wrote_its_items_again() {
    let s = setup();
    let ids = s.ids();
    s.service
        .write_tags(&ids, &edit(&[(TagField::Title, "First")]), |_| {})
        .unwrap();
    let first = s.service.last_tag_change().unwrap().unwrap().id;
    // Later: the genre of every file, then the title of the first one.
    s.service
        .write_tags(&ids, &edit(&[(TagField::Genre, "Bebop")]), |_| {})
        .unwrap();
    s.service
        .write_tags(&ids[..1], &edit(&[(TagField::Title, "Later")]), |_| {})
        .unwrap();

    let report = s.service.undo_tag_change(Some(first), |_| {}).unwrap();
    assert_eq!(report.written, ids.len() - 1);
    assert_eq!(report.refused.len(), 1);
    assert_eq!(report.refused[0].id, ids[0]);
    assert_eq!(report.refused[0].refusal, Refusal::Changed);
    assert_eq!(s.title(ids[0]).as_deref(), Some("Later"));
    assert_eq!(s.title(ids[1]).as_deref(), Some("So What"));
    let genre = |id| s.service.index().track(id).unwrap().unwrap().track.genre;
    assert_eq!(genre(ids[1]).as_deref(), Some("Bebop"));

    let history = s.service.tag_history().unwrap();
    assert_eq!(history.len(), 3);
    assert_eq!(history[2].id, first);
    assert!(history[2].undone_ms.is_some());
    assert_eq!(history[2].keys, [Key::Title]);
    assert_eq!(history[1].keys, [Key::Genre]);
    assert!(history[0].undone_ms.is_none());
    assert_eq!(
        s.service.tag_change_files(first, 0).unwrap().total,
        ids.len()
    );
    // Undone: not again.
    assert_eq!(
        s.service.undo_tag_change(Some(first), |_| {}),
        Err(LibraryError::NothingToUndo)
    );
    // The last change is still the next undone.
    let undone = s.service.undo_tags(|_| {}).unwrap();
    assert_eq!(undone.written, 1);
    assert_eq!(s.title(ids[0]).as_deref(), Some("First"));
}

#[test]
fn says_which_files_it_could_not_write_and_why() {
    let s = setup();
    let ids = s.ids();
    let locked = s.root.join("tone.flac");
    let mut permissions = fs::metadata(&locked).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&locked, permissions.clone()).unwrap();
    fs::remove_file(s.root.join("tone.ogg")).unwrap();
    // The ogg is still present in the index: its stamp no longer reads.
    let report = s
        .service
        .write_tags(&ids, &edit(&[(TagField::Genre, "Bebop")]), |_| {})
        .unwrap();
    #[allow(clippy::permissions_set_readonly_false)] // Windows: no world-writable mode
    permissions.set_readonly(false);
    fs::set_permissions(&locked, permissions).unwrap();

    assert_eq!(report.written, FIXTURES.len() - 2);
    let refused: Vec<(&str, &Refusal)> = report
        .refused
        .iter()
        .map(|r| (r.name.as_str(), &r.refusal))
        .collect();
    assert_eq!(
        refused,
        [
            ("tone.flac", &Refusal::ReadOnly),
            ("tone.ogg", &Refusal::Gone)
        ]
    );
    let json = serde_json::to_value(&report).unwrap();
    assert_eq!(json["refused"][0]["kind"], "read_only");
    assert_eq!(json["refused"][0]["name"], "tone.flac");
    assert_eq!(json["moreRefused"], 0);

    // Known missing, or unreadable, by the index: not tried.
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    let report = s
        .service
        .write_tags(&ids, &edit(&[(TagField::Genre, "Cool")]), |_| {})
        .unwrap();
    assert_eq!(report.refused[0].refusal, Refusal::Gone);
    let unreadable = IndexedTrack {
        status: TrackStatus::Unreadable {
            since_ms: 0,
            reason: String::new(),
            kind: crate::library::track::ReadErrorKind::Content,
            cause: None,
        },
        ..s.service.index().track(ids[0]).unwrap().unwrap()
    };
    assert_eq!(
        write_one(&unreadable, &edit(&[(TagField::Genre, "Cool")])),
        Err(Refusal::Damaged)
    );
    // A track gone from the index: nothing to write, nothing said.
    let report = s
        .service
        .write_tags(
            &[TrackId(9999)],
            &edit(&[(TagField::Genre, "Cool")]),
            |_| {},
        )
        .unwrap();
    assert_eq!(report, TagReport::default());
}

#[test]
fn lists_the_first_files_refused_and_counts_the_others() {
    let track = IndexedTrack {
        id: TrackId(1),
        status: TrackStatus::Present,
        track: crate::library::track::Track::bare(
            r"C:\Musique\a.mp3".to_owned(),
            crate::library::track::FileStamp {
                size: 1,
                modified_ms: 1,
            },
        ),
    };
    let mut report = TagReport::default();
    for _ in 0..=MAX_REFUSED {
        report.refuse(&track, Refusal::InUse);
    }
    assert_eq!(report.refused.len(), MAX_REFUSED);
    assert_eq!(report.refused[0].name, "a.mp3");
    assert_eq!(report.more_refused, 1);
}

#[test]
fn stops_when_asked_and_runs_one_change_at_a_time() {
    let s = setup();
    let ids = s.ids();
    let report = s
        .service
        .write_tags(&ids, &edit(&[(TagField::Title, "Never")]), |p| {
            if p.done == 0 {
                // Another change while this one runs: refused.
                assert_eq!(
                    s.service
                        .write_tags(&ids, &edit(&[(TagField::Title, "Nor")]), |_| {}),
                    Err(LibraryError::TagsBusy)
                );
                assert_eq!(s.service.undo_tags(|_| {}), Err(LibraryError::TagsBusy));
                s.service.cancel_tags();
            }
        })
        .unwrap();
    assert!(report.cancelled);
    assert_eq!(report.written, 0);
    assert_eq!(s.title(ids[0]).as_deref(), Some("So What"));
    // Nothing written: nothing to undo.
    assert_eq!(s.service.last_tag_change().unwrap(), None);

    // An undo stopped is not done: the next one finishes it.
    s.service
        .write_tags(&ids, &edit(&[(TagField::Title, "Later")]), |_| {})
        .unwrap();
    let stopped = s
        .service
        .undo_tags(|p| {
            if p.done == 0 {
                s.service.cancel_tags();
            }
        })
        .unwrap();
    assert!(stopped.cancelled);
    assert!(s.service.last_tag_change().unwrap().is_some());
    let undone = s.service.undo_tags(|_| {}).unwrap();
    assert_eq!(undone.written, FIXTURES.len());
    assert_eq!(s.service.last_tag_change().unwrap(), None);
}

#[test]
fn writes_a_file_once_when_it_is_asked_twice() {
    let s = setup();
    let id = s.ids()[0];
    let report = s
        .service
        .write_tags(&[id, id], &edit(&[(TagField::Title, "Once")]), |_| {})
        .unwrap();
    assert_eq!(report.written, 1);
}

/// KAN-53: each file its own fields, one change undone as the others; a
/// file asked twice gets the fields asked first.
#[test]
fn writes_each_file_its_own_fields_as_one_change() {
    let s = setup();
    let ids = s.ids();
    let edits: Vec<(TrackId, TagEdit)> = ids
        .iter()
        .enumerate()
        .map(|(i, id)| {
            let title = format!("Take {}", i + 1);
            (*id, edit(&[(TagField::Title, title.as_str())]))
        })
        .chain([(ids[0], edit(&[(TagField::Title, "Again")]))])
        .collect();
    let report = s.service.write_tags_each(&edits, |_| {}).unwrap();
    assert_eq!(report.written, ids.len());
    for (i, id) in ids.iter().enumerate() {
        assert_eq!(s.title(*id), Some(format!("Take {}", i + 1)));
    }
    let change = s.service.last_tag_change().unwrap().unwrap();
    assert_eq!(change.files, ids.len());

    let undone = s.service.undo_tags(|_| {}).unwrap();
    assert_eq!(undone.written, ids.len());
    for id in &ids {
        assert_eq!(s.title(*id).as_deref(), Some("So What"));
    }
}

/// KAN-49: the ratings Kanade holds written into the files, the tracks
/// without one left out, those whose file is gone left out of « all »;
/// the index keeps them, and the undo takes them out of the files again.
#[test]
fn writes_the_ratings_kanade_holds_and_undoes_them() {
    let s = setup();
    let ids = s.ids();
    let stars_in_file = |s: &Setup, id: TrackId| {
        s.service
            .index()
            .track(id)
            .unwrap()
            .unwrap()
            .track
            .details
            .rating
    };
    let none = s.service.write_ratings(None, |_| {}).unwrap();
    assert_eq!(none, TagReport::default());
    assert_eq!(s.service.last_tag_change().unwrap(), None);

    s.service.mark(&ids[..3], None, Some(5)).unwrap();
    s.service.mark(&ids[3..4], None, Some(1)).unwrap();
    // Gone: left out of « all », refused when asked by its id.
    let gone = ids[4];
    let gone_path = s.service.index().track(gone).unwrap().unwrap().track.path;
    s.service.mark(&[gone], None, Some(2)).unwrap();
    fs::remove_file(&gone_path).unwrap();
    s.service
        .scan(s.service.list().unwrap()[0].library.id, false)
        .unwrap();
    s.service.wait_idle();

    let mut heard = Vec::new();
    let all = s.service.write_ratings(None, |p| heard.push(p)).unwrap();
    assert_eq!((all.written, all.refused.len()), (4, 0));
    assert_eq!(heard.last(), Some(&TagProgress { done: 4, total: 4 }));
    for (id, stars) in ids[..4].iter().zip([5, 5, 5, 1]) {
        assert_eq!(stars_in_file(&s, *id), Some(stars));
    }
    assert_eq!(stars_in_file(&s, ids[5]), None, "not rated: left out");
    let asked = s
        .service
        .write_ratings(Some(&[gone, ids[5]]), |_| {})
        .unwrap();
    assert_eq!(asked.refused[0].refusal, Refusal::Gone);
    assert_eq!(asked.written, 0);

    let undone = s.service.undo_tags(|_| {}).unwrap();
    assert_eq!(undone.written, 4);
    for id in &ids[..4] {
        assert_eq!(stars_in_file(&s, *id), None);
    }
    let rows = s.service.tracks().unwrap();
    let kept: Vec<u8> = ids[..4]
        .iter()
        .map(|id| rows.iter().find(|r| r.0 == id.0).unwrap().22)
        .collect();
    assert_eq!(kept, [5, 5, 5, 1], "the index keeps its ratings");
}
