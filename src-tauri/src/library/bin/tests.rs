use super::*;
use crate::library::playlists::PlaylistEdit;
use crate::library::scanner::Recorder;
use crate::library::track::tests::tagged_copy;
use crate::library::{KEEP_GONE_MS, TooBroad};

/// A folder for a bin: the tests never touch the user's recycle bin.
pub(crate) struct FolderBin {
    pub(crate) dir: PathBuf,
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
    events: Recorder,
    library: LibraryId,
    /// Last: Windows removes no folder whose files the service has open.
    _dir: tempfile::TempDir,
}

/// A library of four tracks, `a.mp3` to `d.mp3`, and an empty file,
/// `vide.mp3`.
fn setup() -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let opened = store::open(&data, store::now_ms()).unwrap();
    let events = Recorder::default();
    let service = LibraryService::new(
        store::connect(opened.index, &data).unwrap(),
        events.clone(),
        TooBroad::default(),
    );
    let root = dir.path().join("Musique");
    fs::create_dir(&root).unwrap();
    for name in ["a", "b", "c", "d"] {
        tagged_copy("tone.mp3", &root.join(format!("{name}.mp3")), name);
    }
    fs::write(root.join("vide.mp3"), b"").unwrap();
    let library = service.add(&root).unwrap().id;
    // What a scan does is asked by the tests, not by the watching.
    service.set_watch(library, false).unwrap();
    service.wait_idle();
    let bin = dir.path().join("Corbeille");
    fs::create_dir(&bin).unwrap();
    Setup {
        root,
        bin: FolderBin::at(bin),
        service,
        events,
        library,
        _dir: dir,
    }
}

impl Setup {
    fn id(&self, name: &str) -> TrackId {
        let path = paths::normalize_root(&self.root.join(name)).unwrap();
        let index = self.service.index();
        let track = index.track_by_path(path.to_str().unwrap()).unwrap();
        track.unwrap().id
    }

    fn playlist(&self, name: &str, tracks: &[TrackId]) -> PlaylistId {
        let outcome = self
            .service
            .edit_playlists(PlaylistEdit::Create {
                name: name.to_owned(),
                folder: None,
                tracks: tracks.to_vec(),
            })
            .unwrap();
        PlaylistId(outcome.created.unwrap())
    }

    /// A playlist's tracks; `None` once it is deleted.
    fn tracks_of(&self, id: PlaylistId) -> Option<Vec<TrackId>> {
        let lists = self.service.playlists().unwrap().playlists;
        lists.into_iter().find(|p| p.id == id).map(|p| p.tracks)
    }

    /// The tracks the lists show, in the order of the index.
    fn shown(&self) -> Vec<TrackId> {
        let rows = self.service.tracks().unwrap();
        rows.iter().map(|row| TrackId(row.0)).collect()
    }

    fn scan(&self) {
        self.service.scan(self.library, false).unwrap();
        self.service.wait_idle();
    }
}

/// KAN-94: the tracks picked leave the lists and their playlists, and the
/// undo puts them back where they were, same ids and same marks.
#[test]
fn the_tracks_picked_leave_the_lists_and_come_back_with_the_undo() {
    let s = setup();
    let [a, b, c, d] = ["a.mp3", "b.mp3", "c.mp3", "d.mp3"].map(|name| s.id(name));
    let empty = s.id("vide.mp3");
    let evening = s.playlist("Soir", &[d, c, b, a]);
    let alone = s.playlist("Seul", &[b]);
    s.service.mark(&[b], Some(true), Some(4)).unwrap();
    let size = fs::metadata(s.root.join("b.mp3")).unwrap().len()
        + fs::metadata(s.root.join("c.mp3")).unwrap().len();

    let told = s.events.changes.load(std::sync::atomic::Ordering::Relaxed);
    // One twice: once. The empty file goes too, asked by its line.
    let report = s.service.trash_tracks(&[c, b, b, empty], &s.bin).unwrap();
    assert_eq!(
        report,
        TrashReport {
            trashed: 3,
            freed: size,
            refused: Vec::new()
        }
    );
    assert!(s.bin.dir.join("b.mp3").exists() && !s.root.join("b.mp3").exists());
    assert_eq!(s.shown(), [a, d]);
    assert_eq!(s.service.favorite_count().unwrap(), 0);
    assert_eq!(s.service.list().unwrap()[0].tracks, 2);
    assert_eq!(s.tracks_of(evening), Some(vec![d, a]));
    assert_eq!(s.tracks_of(alone), Some(Vec::new()));
    assert_eq!(s.service.last_trash().unwrap().unwrap().files, 3);
    // The interface reads its lists again.
    assert!(s.events.changes.load(std::sync::atomic::Ordering::Relaxed) > told);

    // A scan finds them gone, as the index knows: still hidden.
    s.scan();
    assert_eq!(s.shown(), [a, d]);

    let restored = s.service.undo_trash(&s.bin).unwrap();
    assert_eq!((restored.restored, restored.missing), (3, 0));
    s.service.wait_idle();
    assert_eq!(s.shown(), [a, b, c, d, empty]);
    assert!(s.service.is_favorite(b).unwrap());
    assert_eq!(s.tracks_of(evening), Some(vec![d, c, b, a]));
    assert_eq!(s.tracks_of(alone), Some(vec![b]));
    assert_eq!(s.service.last_trash().unwrap(), None);
    assert_eq!(
        s.service.undo_trash(&s.bin),
        Err(LibraryError::NoTrashChange)
    );
}

/// A playlist changed since keeps what was done to it; a file the bin lost
/// puts nothing back.
#[test]
fn an_undo_respects_the_playlists_changed_since() {
    let s = setup();
    let [a, b, c, d] = ["a.mp3", "b.mp3", "c.mp3", "d.mp3"].map(|name| s.id(name));
    let grown = s.playlist("Agrandie", &[a, b]);
    let deleted = s.playlist("Supprimée", &[b]);
    let ruled = s.playlist("Par règle", &[b, c]);
    s.service.trash_tracks(&[b, c], &s.bin).unwrap();
    s.service
        .edit_playlists(PlaylistEdit::Add {
            id: grown,
            tracks: vec![d],
        })
        .unwrap();
    s.service
        .edit_playlists(PlaylistEdit::Delete { id: deleted })
        .unwrap();
    s.service
        .index()
        .conn
        .execute(
            "UPDATE playlists SET rule = '{\"order\":\"library\"}' WHERE id = ?1",
            [ruled.0],
        )
        .unwrap();
    fs::remove_file(s.bin.dir.join("c.mp3")).unwrap();

    let restored = s.service.undo_trash(&s.bin).unwrap();
    assert_eq!((restored.restored, restored.missing), (1, 1));
    s.service.wait_idle();
    // Its place was taken by the one added: beside it.
    assert_eq!(s.tracks_of(grown), Some(vec![a, b, d]));
    assert_eq!(s.tracks_of(deleted), None);
    let by_hand: i64 = s
        .service
        .index()
        .conn
        .query_row(
            "SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id = ?1",
            [ruled.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(by_hand, 0);
    assert_eq!(s.shown(), [a, b, d, s.id("vide.mp3")]);
}

/// A file on OneDrive only would not go through this PC's bin; one gone, or
/// refused by Windows, keeps its track as it is.
#[cfg(windows)]
#[test]
fn sends_no_file_an_undo_would_not_find() {
    let mut s = setup();
    let [a, b, c] = ["a.mp3", "b.mp3", "c.mp3"].map(|name| s.id(name));
    let list = s.playlist("Soir", &[a, b, c]);
    let status = std::process::Command::new("attrib")
        .arg("+O")
        .arg(s.root.join("a.mp3"))
        .status()
        .unwrap();
    assert!(status.success());
    fs::remove_file(s.root.join("b.mp3")).unwrap();
    s.scan();
    s.bin.refuse = Some("c.mp3");
    let report = s.service.trash_tracks(&[a, b, c], &s.bin).unwrap();
    assert_eq!(report.trashed, 0);
    let refusals: Vec<_> = report.refused.into_iter().map(|r| r.refusal).collect();
    assert_eq!(
        refusals,
        [
            TrashRefusal::OnlineOnly,
            TrashRefusal::Gone,
            TrashRefusal::Failed {
                message: "refusé par Windows".to_owned()
            }
        ]
    );
    assert_eq!(s.tracks_of(list), Some(vec![a, b, c]));
    // Gone on its own, it stays in the list, marked.
    assert!(s.shown().contains(&b));
    assert_eq!(s.service.last_trash().unwrap(), None);
}

/// A scan under way as the file went does not show its track again; past
/// `KEEP_GONE_MS`, no playlist holds it any more: it leaves the index.
#[test]
fn a_track_sent_stays_hidden_then_leaves() {
    let s = setup();
    let b = s.id("b.mp3");
    s.playlist("Soir", &[b]);
    s.service.trash_tracks(&[b], &s.bin).unwrap();
    s.service
        .index()
        .apply(&crate::library::index::Changes {
            mark: vec![(b, TrackStatus::Missing { since_ms: 1 })],
            ..Default::default()
        })
        .unwrap();
    assert!(!s.shown().contains(&b));
    s.service
        .index()
        .conn
        .execute(
            "UPDATE tracks SET status_since_ms = ?2 WHERE id = ?1",
            params![b.0, store::now_ms() - KEEP_GONE_MS - 1],
        )
        .unwrap();
    s.scan();
    assert!(s.service.index().track(b).unwrap().is_none());
    // Undone even so: the file comes back, a track anew, in no playlist.
    assert_eq!(s.service.undo_trash(&s.bin).unwrap().restored, 1);
    s.service.wait_idle();
    assert_ne!(s.id("b.mp3"), b);
}

/// A journal written before KAN-94 says no playlist: undone as it was.
#[test]
fn undoes_a_sending_of_before_the_playlists() {
    let s = setup();
    let b = s.id("b.mp3");
    s.service.trash_tracks(&[b], &s.bin).unwrap();
    s.service
        .index()
        .conn
        .execute(
            "UPDATE settings SET value = json_remove(value, '$.places') WHERE key = ?1",
            [JOURNAL],
        )
        .unwrap();
    assert_eq!(s.service.undo_trash(&s.bin).unwrap().restored, 1);
    s.service.wait_idle();
    assert!(s.shown().contains(&b));
}
