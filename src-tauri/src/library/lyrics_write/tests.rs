use super::*;
use crate::library::file_job::BEFORE_DISK;
use crate::library::libraries::TooBroad;
use crate::library::lyrics::tests::with_lyrics;
use crate::library::paths::junction;
use crate::library::scanner::Recorder;
use crate::library::track::tests::{FIXTURES, fixture, tagged_copy};

const SYNCED: &str = "[ti:So What]\n[00:12.00]Ça été\n\n[00:15.50]夜に駆ける\n";

struct Setup {
    root: PathBuf,
    service: LibraryService,
    /// Last: the fields go in their order, and Windows removes no folder
    /// whose files the service still has open.
    _dir: tempfile::TempDir,
}

/// A library whose files `fill` puts there, scanned.
fn setup(fill: impl FnOnce(&Path)) -> Setup {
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
    let root = paths::normalize_root(&root).unwrap();
    fill(&root);
    service.add(&root).unwrap();
    service.wait_idle();
    Setup {
        _dir: dir,
        root,
        service,
    }
}

impl Setup {
    fn track(&self, file: &str) -> IndexedTrack {
        self.service
            .index()
            .track_by_path(self.root.join(file).to_str().unwrap())
            .unwrap()
            .unwrap()
    }

    fn id(&self, file: &str) -> TrackId {
        self.track(file).id
    }

    fn ids(&self, files: &[&str]) -> Vec<TrackId> {
        files.iter().map(|file| self.id(file)).collect()
    }

    fn save(&self, file: &str, to: LyricsPlace, text: &str, seen: Option<&str>) -> LyricsSaved {
        self.service
            .save_lyrics(self.id(file), to, text, seen)
            .unwrap()
    }

    /// What the panel reads of `file`.
    fn lyrics(&self, file: &str) -> lyrics::TrackLyrics {
        lyrics::read(&self.root.join(file))
    }

    fn convert(&self, files: &[&str], to: LyricsPlace) -> LyricsReport {
        self.service
            .convert_lyrics(&self.ids(files), to, |_| {})
            .unwrap()
    }

    /// Whether the list says each file has a `.lrc`.
    fn lrc_known(&self, file: &str) -> bool {
        let path = self.root.join(file);
        let known = self.service.index().known_under(&self.root).unwrap();
        known
            .into_values()
            .any(|known| known.lrc && Path::new(&known.path) == path)
    }
}

fn words(text: &str) -> Found {
    Found::Text {
        text: text.to_owned(),
        encoding: None,
    }
}

fn refused(why: LyricsRefusal) -> LyricsSaved {
    LyricsSaved::Refused { why }
}

/// The tracks left, by name, and why.
fn left(aside: &Aside) -> Vec<(&str, &LyricsRefusal)> {
    aside
        .left
        .iter()
        .map(|left| (left.name.as_str(), &left.why))
        .collect()
}

fn read_only(path: &Path, yes: bool) {
    let mut permissions = fs::metadata(path).unwrap().permissions();
    #[allow(clippy::permissions_set_readonly_false)] // Windows: no world-writable mode
    permissions.set_readonly(yes);
    fs::set_permissions(path, permissions).unwrap();
}

#[test]
fn text_is_written_without_what_is_not_text() {
    assert_eq!(
        clean("\u{feff}Ça\r\nété\rlà\t!\0\u{7}\n"),
        "Ça\nété\nlà\t!\n"
    );
    assert_eq!(clean(""), "");
}

#[test]
fn lyrics_typed_go_into_a_lrc_read_back_the_same() {
    let s = setup(|root| tagged_copy("tone.mp3", &root.join("So What.mp3"), "So What"));
    assert!(!s.lrc_known("So What.mp3"));
    assert_eq!(
        s.save("So What.mp3", LyricsPlace::Lrc, SYNCED, None),
        LyricsSaved::Saved { change: None }
    );
    // In UTF-8, without a mark: what Ongaku reads.
    assert_eq!(
        fs::read(s.root.join("So What.lrc")).unwrap(),
        SYNCED.as_bytes()
    );
    let found = s.lyrics("So What.mp3");
    assert_eq!(found.lrc, words(SYNCED));
    assert!(s.lrc_known("So What.mp3"));
    // Nothing for the tags' undo.
    assert_eq!(s.service.last_tag_change().unwrap(), None);

    // Again, over the one read; pasted from Windows, its lines as ever.
    let seen = found.lrc_version.as_deref();
    assert_eq!(
        s.save("So What.mp3", LyricsPlace::Lrc, "So\r\nwhat", seen),
        LyricsSaved::Saved { change: None }
    );
    assert_eq!(s.lyrics("So What.mp3").lrc, words("So\nwhat"));
    assert_eq!(
        fs::read_dir(&s.root).unwrap().count(),
        2,
        "nothing is left beside"
    );
}

#[test]
fn a_lrc_is_never_written_over_one_not_read() {
    let s = setup(|root| tagged_copy("tone.mp3", &root.join("a.mp3"), "A"));
    let lrc = s.root.join("a.lrc");
    fs::write(&lrc, "Theirs").unwrap();
    let save = |text: &str, seen: Option<&str>| s.save("a.mp3", LyricsPlace::Lrc, text, seen);
    // There since the panel was opened.
    assert_eq!(save("Mine", None), refused(LyricsRefusal::HasLrc));
    // Changed since.
    let seen = s.lyrics("a.mp3").lrc_version;
    fs::write(&lrc, "Theirs, again").unwrap();
    assert_eq!(
        save("Mine", seen.as_deref()),
        refused(LyricsRefusal::LrcChanged)
    );
    // Gone since: not made again behind their back.
    let seen = s.lyrics("a.mp3").lrc_version;
    fs::remove_file(&lrc).unwrap();
    assert_eq!(
        save("Mine", seen.as_deref()),
        refused(LyricsRefusal::LrcChanged)
    );
    assert!(!lrc.exists());

    fs::write(&lrc, "Theirs").unwrap();
    let seen = s.lyrics("a.mp3").lrc_version;
    read_only(&lrc, true);
    let kept = save("Mine", seen.as_deref());
    read_only(&lrc, false);
    assert_eq!(kept, refused(LyricsRefusal::LrcReadOnly));
    // Held by another program, which lets it be read.
    let held = {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_SHARE_READ
        fs::OpenOptions::new().read(true).share_mode(1).open(&lrc)
    };
    assert!(matches!(
        save("Mine", seen.as_deref()),
        LyricsSaved::Refused {
            why: LyricsRefusal::LrcNotWritten { .. }
        }
    ));
    drop(held);
    assert_eq!(save(" \n ", None), refused(LyricsRefusal::Empty));
    let long = "a".repeat(600 * 1024);
    assert_eq!(save(&long, None), refused(LyricsRefusal::TooLarge));
    assert_eq!(fs::read(&lrc).unwrap(), b"Theirs");
    assert_eq!(fs::read_dir(&s.root).unwrap().count(), 2);
}

/// The one read when the writing began, changed while the new one was
/// written beside it.
#[test]
fn a_lrc_changed_at_the_last_moment_is_kept() {
    let dir = tempfile::tempdir().unwrap();
    let root = paths::normalize_root(dir.path()).unwrap();
    let song = root.join("a.mp3");
    let lrc = root.join("a.lrc");
    fs::write(&lrc, "Theirs").unwrap();
    let seen = lyrics::lrc_version(&lrc).unwrap();
    let roots = [root.to_string_lossy().into_owned()];
    let other = lrc.clone();
    BEFORE_DISK.set(Some(Box::new(move || {
        fs::write(&other, "Theirs, at the last moment").unwrap();
    })));
    let wrote = write_lrc(&song, &roots, "Mine", Some(&seen));
    BEFORE_DISK.set(None);
    assert_eq!(wrote, Err(LyricsRefusal::LrcChanged));
    assert_eq!(fs::read(&lrc).unwrap(), b"Theirs, at the last moment");
    assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
}

#[test]
fn a_track_gone_or_unknown_gets_no_lrc() {
    let s = setup(|root| tagged_copy("tone.mp3", &root.join("a.mp3"), "A"));
    for id in [TrackId(99), TrackId(-1)] {
        assert_eq!(
            s.service.save_lyrics(id, LyricsPlace::Lrc, "Mine", None),
            Err(LibraryError::TrackNotFound)
        );
    }
    let id = s.id("a.mp3");
    fs::remove_file(s.root.join("a.mp3")).unwrap();
    for place in [LyricsPlace::Lrc, LyricsPlace::Tags] {
        assert_eq!(
            s.service.save_lyrics(id, place, "Mine", None).unwrap(),
            refused(Refusal::Gone.into())
        );
    }
    assert!(!s.root.join("a.lrc").exists());
}

#[test]
fn lyrics_typed_go_into_the_tags_and_are_undone() {
    let s = setup(|root| {
        for (name, _) in FIXTURES {
            with_lyrics(name, &root.join(name), "Before");
        }
        fs::copy(fixture("tone.wma"), root.join("old.wma")).unwrap();
    });
    for (name, _) in FIXTURES {
        let LyricsSaved::Saved {
            change: Some(change),
        } = s.save(name, LyricsPlace::Tags, SYNCED, None)
        else {
            panic!("{name}");
        };
        assert_eq!(s.lyrics(name).tags, words(SYNCED), "{name}");
        assert_eq!(
            s.service.last_tag_change().unwrap().unwrap().id,
            change,
            "{name}"
        );
        // The same, whatever ends its lines: nothing to write.
        let pasted = SYNCED.replace('\n', "\r\n");
        assert_eq!(
            s.save(name, LyricsPlace::Tags, &pasted, None),
            LyricsSaved::Unchanged,
            "{name}"
        );
        let undone = s.service.undo_tag_change(Some(change), |_| {}).unwrap();
        assert_eq!(undone.written, 1, "{name}");
        assert_eq!(s.lyrics(name).tags, words("Before"), "{name}");
    }
    // Emptied: taken out, and the list hears of it.
    let name = "tone.flac";
    assert!(s.track(name).track.details.lyrics);
    assert!(matches!(
        s.save(name, LyricsPlace::Tags, " \n", None),
        LyricsSaved::Saved { change: Some(_) }
    ));
    assert_eq!(s.lyrics(name).tags, Found::None);
    assert!(!s.track(name).track.details.lyrics);
    assert_eq!(
        s.save(name, LyricsPlace::Tags, "", None),
        LyricsSaved::Unchanged
    );
    // Read only by Kanade.
    assert_eq!(
        s.save("old.wma", LyricsPlace::Tags, "Mine", None),
        refused(Refusal::Unsupported.into())
    );
}

#[test]
fn the_history_counts_the_lyrics_written() {
    let s = setup(|root| with_lyrics("tone.mp3", &root.join("a.mp3"), "Before"));
    let LyricsSaved::Saved {
        change: Some(change),
    } = s.save("a.mp3", LyricsPlace::Tags, "Été", None)
    else {
        panic!("not saved");
    };
    let files = s.service.tag_change_files(change, 0).unwrap();
    let json = serde_json::to_value(&files).unwrap();
    assert_eq!(json["files"][0]["before"]["lyrics"][0], "6");
    assert_eq!(json["files"][0]["after"]["lyrics"][0], "3");
}

#[test]
fn the_tags_of_many_go_into_their_lrc_and_nothing_is_written_over() {
    let s = setup(|root| {
        with_lyrics("tone.mp3", &root.join("a.mp3"), SYNCED);
        with_lyrics("tone.flac", &root.join("b.flac"), "B");
        // The same name as another: one `.lrc` for both.
        with_lyrics("tone.flac", &root.join("a.flac"), "A, again");
        with_lyrics("tone.mp3", &root.join("has.mp3"), "Tags");
        fs::write(root.join("has.lrc"), "Theirs").unwrap();
        tagged_copy("tone.mp3", &root.join("none.mp3"), "None");
        with_lyrics("tone.mp3", &root.join("long.mp3"), &"a".repeat(600 * 1024));
        with_lyrics("tone.mp3", &root.join("gone.mp3"), "Gone");
        with_lyrics("tone.mp3", &root.join("changed.mp3"), "Changed");
    });
    let files = [
        "a.mp3",
        "a.flac",
        "b.flac",
        "has.mp3",
        "none.mp3",
        "long.mp3",
        "gone.mp3",
        "changed.mp3",
        "a.mp3",
    ];
    let ids = s.ids(&files);
    fs::remove_file(s.root.join("gone.mp3")).unwrap();
    with_lyrics("tone.mp3", &s.root.join("changed.mp3"), "Changed since");

    let gone = Refusal::Gone.into();
    let changed = Refusal::Changed.into();
    let preview = s.service.lyrics_preview(&ids, LyricsPlace::Lrc).unwrap();
    assert_eq!(preview.files, 3);
    assert_eq!(preview.names, ["a.lrc", "b.lrc", "long.lrc"]);
    assert_eq!(preview.aside.without, 1);
    assert_eq!(
        left(&preview.aside),
        [
            ("a.flac", &LyricsRefusal::HasLrc),
            ("has.mp3", &LyricsRefusal::HasLrc),
            ("gone.mp3", &gone),
            ("changed.mp3", &changed),
        ]
    );
    assert!(!s.root.join("a.lrc").exists(), "a preview writes nothing");

    let mut heard = Vec::new();
    let report = s
        .service
        .convert_lyrics(&ids, LyricsPlace::Lrc, |p| heard.push(p))
        .unwrap();
    assert_eq!((report.written, report.change), (2, None));
    assert!(!report.cancelled);
    assert_eq!(report.aside.without, 1);
    // Told only once the file is read.
    assert_eq!(
        left(&report.aside).last(),
        Some(&("long.mp3", &LyricsRefusal::TooLarge))
    );
    assert_eq!(heard.first(), Some(&LyricsProgress { done: 0, total: 3 }));
    assert_eq!(heard.last(), Some(&LyricsProgress { done: 3, total: 3 }));
    assert_eq!(s.lyrics("a.mp3").lrc, words(SYNCED));
    assert_eq!(s.lyrics("b.flac").lrc, words("B"));
    assert_eq!(s.lyrics("has.mp3").lrc, words("Theirs"));
    assert!(s.lrc_known("a.mp3") && s.lrc_known("b.flac"));
    // The tags keep theirs.
    assert_eq!(s.lyrics("a.mp3").tags, words(SYNCED));

    // Again: all there.
    let again = s.convert(&["a.mp3", "b.flac"], LyricsPlace::Lrc);
    assert_eq!((again.written, again.aside.left.len()), (0, 2));
}

#[test]
fn the_lrc_of_many_go_into_their_tags_as_one_change() {
    let s = setup(|root| {
        for name in ["a.mp3", "b.mp3", "locked.mp3", "blank.mp3", "long.mp3"] {
            tagged_copy("tone.mp3", &root.join(name), name);
        }
        tagged_copy("tone.flac", &root.join("c.flac"), "C");
        with_lyrics("tone.flac", &root.join("has.flac"), "Theirs");
        tagged_copy("tone.flac", &root.join("none.flac"), "None");
        fs::copy(fixture("tone.wma"), root.join("old.wma")).unwrap();
        for name in ["a", "has", "locked", "old"] {
            fs::write(root.join(format!("{name}.lrc")), SYNCED).unwrap();
        }
        // An old encoding, with Windows' line endings.
        fs::write(root.join("c.lrc"), b"[00:01.00]\xC7a \xE9t\xE9 l\xE0\r\n").unwrap();
        fs::write(root.join("b.lrc"), "B").unwrap();
        fs::write(root.join("blank.lrc"), " \r\n").unwrap();
        fs::write(root.join("long.lrc"), "a".repeat(600 * 1024)).unwrap();
    });
    let files = [
        "a.mp3",
        "b.mp3",
        "c.flac",
        "has.flac",
        "none.flac",
        "old.wma",
        "blank.mp3",
        "long.mp3",
        "locked.mp3",
    ];
    let locked = s.root.join("locked.mp3");
    read_only(&locked, true);
    let preview = s
        .service
        .lyrics_preview(&s.ids(&files), LyricsPlace::Tags)
        .unwrap();
    assert_eq!(preview.names, ["a.mp3", "b.mp3", "c.flac"]);
    let report = s.convert(&files, LyricsPlace::Tags);
    read_only(&locked, false);
    assert_eq!(report.aside, preview.aside);
    assert_eq!(report.aside.without, 2);
    let (unsupported, locked) = (Refusal::Unsupported.into(), Refusal::ReadOnly.into());
    assert_eq!(
        left(&report.aside),
        [
            ("has.flac", &LyricsRefusal::HasTags),
            ("old.wma", &unsupported),
            ("long.mp3", &LyricsRefusal::TooLarge),
            ("locked.mp3", &locked),
        ]
    );
    assert_eq!(report.written, 3);
    assert_eq!(s.lyrics("a.mp3").tags, words(SYNCED));
    assert_eq!(s.lyrics("c.flac").tags, words("[00:01.00]Ça été là\n"));
    assert_eq!(s.lyrics("has.flac").tags, words("Theirs"));
    assert!(s.track("a.mp3").track.details.lyrics);

    // One change, undone at once; the `.lrc` stay.
    let change = report.change.unwrap();
    let last = s.service.last_tag_change().unwrap().unwrap();
    assert_eq!((last.id, last.files), (change, 3));
    s.service.undo_tag_change(Some(change), |_| {}).unwrap();
    assert_eq!(s.lyrics("a.mp3").tags, Found::None);
    assert_eq!(s.lyrics("a.mp3").lrc, words(SYNCED));
    // Nothing written: no change to undo.
    let none = s.convert(&["none.flac"], LyricsPlace::Tags);
    assert_eq!((none.written, none.change), (0, None));
}

/// What the plan read may have changed when its turn comes.
#[test]
fn a_file_changed_since_the_plan_is_left() {
    let s = setup(|root| {
        for name in ["a.mp3", "b.mp3", "c.mp3"] {
            tagged_copy("tone.mp3", &root.join(name), name);
            fs::write(root.join(name).with_extension("lrc"), "So what").unwrap();
        }
        for name in ["d.mp3", "e.mp3"] {
            with_lyrics("tone.mp3", &root.join(name), "So what");
        }
        with_lyrics("tone.flac", &root.join("f.flac"), "So what");
    });
    let first = |p: LyricsProgress| p.done == 0;
    let report = s
        .service
        .convert_lyrics(
            &s.ids(&["a.mp3", "b.mp3", "c.mp3"]),
            LyricsPlace::Tags,
            |p| {
                if first(p) {
                    fs::remove_file(s.root.join("a.lrc")).unwrap();
                    fs::write(s.root.join("b.lrc"), "a".repeat(600 * 1024)).unwrap();
                    tagged_copy("tone.mp3", &s.root.join("c.mp3"), "Another title");
                }
            },
        )
        .unwrap();
    let changed = Refusal::Changed.into();
    assert_eq!((report.written, report.aside.without), (0, 1));
    assert_eq!(
        left(&report.aside),
        [("b.mp3", &LyricsRefusal::TooLarge), ("c.mp3", &changed)]
    );

    let report = s
        .service
        .convert_lyrics(
            &s.ids(&["d.mp3", "e.mp3", "f.flac"]),
            LyricsPlace::Lrc,
            |p| {
                if first(p) {
                    tagged_copy("tone.mp3", &s.root.join("d.mp3"), "No more lyrics");
                    fs::write(s.root.join("e.lrc"), "Theirs").unwrap();
                    fs::write(s.root.join("f.flac"), b"fLaC not really").unwrap();
                }
            },
        )
        .unwrap();
    assert_eq!((report.written, report.aside.without), (0, 1));
    let why = left(&report.aside);
    assert_eq!(why[0], ("e.mp3", &LyricsRefusal::HasLrc));
    assert!(matches!(
        why[1],
        (
            "f.flac",
            LyricsRefusal::Refused {
                refusal: Refusal::Failed { .. }
            }
        )
    ));
    assert_eq!(fs::read(s.root.join("e.lrc")).unwrap(), b"Theirs");
}

/// What is written stays in the library (KAN-108): not through a junction
/// put in the place of one of its folders.
#[test]
fn nothing_is_written_through_a_junction() {
    let outside = tempfile::tempdir().unwrap();
    let s = setup(|root| {
        fs::create_dir(root.join("Album")).unwrap();
        with_lyrics("tone.mp3", &root.join(r"Album\a.mp3"), "So what");
        with_lyrics("tone.mp3", &root.join(r"Album\b.mp3"), "So what");
    });
    fs::rename(s.root.join("Album"), outside.path().join("Album")).unwrap();
    junction(&s.root.join("Album"), &outside.path().join("Album"));
    assert_eq!(
        s.save(r"Album\a.mp3", LyricsPlace::Lrc, "Mine", None),
        refused(LyricsRefusal::Link)
    );
    let report = s.convert(&[r"Album\a.mp3", r"Album\b.mp3"], LyricsPlace::Lrc);
    assert_eq!(
        left(&report.aside),
        [
            ("a.mp3", &LyricsRefusal::Link),
            ("b.mp3", &LyricsRefusal::Link)
        ]
    );
    assert_eq!(
        fs::read_dir(outside.path().join("Album")).unwrap().count(),
        2
    );
    // In no library at all.
    assert!(linked(&[], Path::new(r"C:\Musique\a.mp3")));
}

#[test]
fn stops_when_asked_and_runs_alone() {
    let s = setup(|root| {
        for name in ["a.mp3", "b.mp3"] {
            with_lyrics("tone.mp3", &root.join(name), "So what");
        }
    });
    let ids = s.ids(&["a.mp3", "b.mp3"]);
    let report = s
        .service
        .convert_lyrics(&ids, LyricsPlace::Lrc, |p| {
            if p.done == 0 {
                for place in [LyricsPlace::Lrc, LyricsPlace::Tags] {
                    assert_eq!(
                        s.service.save_lyrics(ids[0], place, "Mine", None),
                        Err(LibraryError::LyricsBusy)
                    );
                }
                s.service.cancel_lyrics();
            }
        })
        .unwrap();
    assert!(report.cancelled);
    assert_eq!(report.written, 0);
    assert!(!s.root.join("a.lrc").exists());
    // Asked to stop once only.
    assert_eq!(s.convert(&["a.mp3", "b.mp3"], LyricsPlace::Lrc).written, 2);
}

/// A preview and a conversion read the disk for long: no command waits for
/// them (KAN-90).
#[test]
fn the_index_is_let_go_while_the_disk_is_read() {
    let s = setup(|root| with_lyrics("tone.mp3", &root.join("a.mp3"), "So what"));
    let service: &'static LibraryService = Box::leak(Box::new(s.service));
    let path = s.root.join("a.mp3");
    let id = service
        .index()
        .track_by_path(path.to_str().unwrap())
        .unwrap()
        .unwrap()
        .id;
    let looked = std::rc::Rc::new(std::cell::Cell::new(0));
    let count = std::rc::Rc::clone(&looked);
    BEFORE_DISK.set(Some(Box::new(move || {
        assert!(service.index_is_free() && service.reads_is_free());
        count.set(count.get() + 1);
    })));
    let report = service.convert_lyrics(&[id], LyricsPlace::Lrc, |_| {});
    BEFORE_DISK.set(None);
    assert_eq!(report.unwrap().written, 1);
    assert_eq!(looked.get(), 2);
}

#[test]
fn the_first_tracks_left_are_named_and_the_others_counted() {
    let mut aside = Aside::default();
    for id in 0..=i64::try_from(MAX_REFUSED).unwrap() {
        aside.leave(TrackId(id), Path::new(r"C:\M\a.mp3"), LyricsRefusal::HasLrc);
    }
    assert_eq!((aside.left.len(), aside.more_left), (MAX_REFUSED, 1));
    let json = serde_json::to_value(LyricsReport {
        aside: Aside {
            left: vec![LyricsLeft {
                id: TrackId(1),
                name: "a.mp3".to_owned(),
                why: Refusal::InUse.into(),
            }],
            ..Aside::default()
        },
        ..LyricsReport::default()
    })
    .unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "written": 0, "change": null, "cancelled": false,
            "without": 0, "moreLeft": 0,
            "left": [{
                "id": 1, "name": "a.mp3", "kind": "refused",
                "refusal": { "kind": "in_use" },
            }],
        })
    );
}

/// What keeps lyrics from being taken, said of the place they are in.
#[test]
fn lyrics_that_cannot_be_read_say_where_they_are() {
    use LyricsPlace::{Lrc, Tags};
    let message = || "denied".to_owned();
    let unreadable = || Found::Unreadable { message: message() };
    assert_eq!(taken_from(Found::None, Lrc), Ok(None));
    assert_eq!(
        taken_from(Found::OnlineOnly, Lrc),
        Err(LyricsRefusal::LrcOnline)
    );
    assert_eq!(
        taken_from(Found::OnlineOnly, Tags),
        Err(Refusal::OnlineOnly.into())
    );
    assert_eq!(
        taken_from(unreadable(), Lrc),
        Err(LyricsRefusal::LrcUnreadable { message: message() })
    );
    assert_eq!(
        taken_from(unreadable(), Tags),
        Err(Refusal::Failed { message: message() }.into())
    );
}

#[test]
fn only_a_file_as_the_index_read_it_is_taken() {
    let s = setup(|root| with_lyrics("tone.mp3", &root.join("a.mp3"), "So what"));
    let mut track = s.track("a.mp3");
    assert_eq!(as_indexed(&track), Ok(()));
    track.status = TrackStatus::Missing { since_ms: 0 };
    assert_eq!(as_indexed(&track), Err(Refusal::Gone));
    track.status = TrackStatus::Unreadable {
        since_ms: 0,
        reason: String::new(),
        kind: crate::library::track::ReadErrorKind::Content,
        cause: None,
    };
    assert_eq!(as_indexed(&track), Err(Refusal::Damaged));
}
