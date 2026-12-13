use std::path::PathBuf;

use super::*;
use crate::library::bin::tests::FolderBin;
use crate::library::bin::{Refused, RestoreReport, TrashRefusal};
use crate::library::libraries::TooBroad;
use crate::library::scanner::Recorder;
use crate::library::track::read_track;
use crate::library::track::tests::{fixture, stamp_of, tagged_copy};
use crate::store;

const PAGE: &[u8] =
    b"\n<!-- proxy -->\n<!DOCTYPE HTML PUBLIC \"-//IETF//DTD HTML 2.0//EN\"><html><body>404</body></html>";

/// What Kanade says of a file holding `bytes`.
fn cause_of(dir: &Path, name: &str, bytes: &[u8]) -> ReadCause {
    let path = dir.join(name);
    fs::write(&path, bytes).unwrap();
    read_track(&path, stamp_of(&path)).unwrap_err().cause
}

/// The start of a fixture, then nothing.
fn start_of(name: &str, length: usize) -> Vec<u8> {
    fs::read(fixture(name)).unwrap()[..length].to_vec()
}

#[test]
fn says_what_a_file_that_does_not_read_looks_like() {
    let dir = tempfile::tempdir().unwrap();
    let cause = |name: &str, bytes: &[u8]| cause_of(dir.path(), name, bytes);
    assert_eq!(cause("vide.mp3", b""), ReadCause::Empty);
    assert_eq!(cause("page.mp3", PAGE), ReadCause::WebPage);
    assert_eq!(cause("page.flac", b"<HTML>\x0d\x0a"), ReadCause::WebPage);
    assert_eq!(
        cause("erreur.mp3", r#"{"error": "expiré"}"#.as_bytes()),
        ReadCause::Text
    );
    // A character cut by the end of what is looked at is text all the same;
    // one that no encoding in UTF-8 writes is not.
    let long = format!("a{}", "é".repeat(700));
    assert_eq!(cause("long.flac", long.as_bytes()), ReadCause::Text);
    assert_eq!(cause("latin.flac", b"caf\xe9 noir"), ReadCause::Damaged);
    // Zeros: lofty says the same of them as of a file cut short.
    assert_eq!(cause("zeros.mp3", &[0; 5000]), ReadCause::Damaged);
    assert_eq!(cause("zeros.flac", &[0; 5000]), ReadCause::Damaged);
}

#[test]
fn tells_music_cut_short_from_music_damaged() {
    let dir = tempfile::tempdir().unwrap();
    let cause = |name: &str, bytes: &[u8]| cause_of(dir.path(), name, bytes);
    for (name, length) in [
        ("tone.wav", 40),
        ("tone.wav", 6),
        // Its sound is nearly whole: lofty says it « has no data ».
        ("tone.wav", 80_000),
        ("tone.flac", 40),
        ("tone.ogg", 2_500),
        ("tone.opus", 400),
        ("tone.wma", 400),
        ("tone.m4a", 400),
        ("tone-moov-last.m4a", 4_000),
    ] {
        let bytes = start_of(name, length);
        assert_eq!(cause(name, &bytes), ReadCause::CutShort, "{name} {length}");
    }
    // A tag that announces more than the file has, and one cut in its header.
    let tag = |size: [u8; 4]| [b"ID3\x03\0\0".as_slice(), &size, &[0; 200]].concat();
    assert_eq!(
        cause("long.mp3", &tag([0, 0, 0x7f, 0x7f])),
        ReadCause::CutShort
    );
    assert_eq!(cause("tag.mp3", &tag([0, 0, 0, 100])), ReadCause::Damaged);
    assert_eq!(cause("tete.mp3", b"ID3\x03\0\0\0"), ReadCause::CutShort);

    // The whole size is there: what is inside is wrong.
    let mut wav = start_of("tone.wav", 40);
    wav[4..8].copy_from_slice(&32_u32.to_le_bytes());
    assert_eq!(cause("entier.wav", &wav), ReadCause::Damaged);
    // A recorder that never knew its size announces nothing.
    wav[4..8].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(cause("flux.wav", &wav), ReadCause::Damaged);
    // An AIFF counts the other way round.
    let aiff = |size: u32| [b"FORM".as_slice(), &size.to_be_bytes(), b"AIFF"].concat();
    assert_eq!(cause("coupe.aiff", &aiff(4_000)), ReadCause::CutShort);
    assert_eq!(cause("entier.aiff", &aiff(4)), ReadCause::Damaged);
    // A FLAC whose first block says nothing it should.
    let flac = [b"fLaC".as_slice(), &[0xff; 400]].concat();
    assert_eq!(cause("faux.flac", &flac), ReadCause::CutShort);
}

#[test]
fn follows_the_atoms_of_an_mp4_to_its_end() {
    let dir = tempfile::tempdir().unwrap();
    let cause = |name: &str, atoms: &[u8]| {
        let head = b"\0\0\0\x10ftypM4A \0\0\0\0";
        cause_of(dir.path(), name, &[head.as_slice(), atoms].concat())
    };
    let atom =
        |size: u32, body: usize| [&size.to_be_bytes(), b"mdat".as_slice(), &vec![1; body]].concat();
    // No index, but no atom cut either: to the byte, or to the end.
    assert_eq!(cause("entier.m4a", &atom(28, 20)), ReadCause::Damaged);
    assert_eq!(cause("fin.m4a", &atom(0, 20)), ReadCause::Damaged);
    assert_eq!(cause("petit.m4a", &atom(3, 20)), ReadCause::Damaged);
    assert_eq!(cause("coupe.m4a", &atom(4_000, 20)), ReadCause::CutShort);
    assert_eq!(cause("reste.m4a", b"\0\0\0"), ReadCause::CutShort);
    // Past 4 GB, the size is after the name.
    let long = |size: u64| [atom(1, 0).as_slice(), &size.to_be_bytes(), &[1; 20]].concat();
    assert_eq!(cause("gros.m4a", &long(36)), ReadCause::Damaged);
    assert_eq!(cause("enorme.m4a", &long(u64::MAX)), ReadCause::CutShort);
    assert_eq!(cause("sans.m4a", &atom(1, 4)), ReadCause::CutShort);
    // Atoms without end are not followed for ever.
    assert_eq!(
        cause("cent.m4a", &atom(8, 0).repeat(100)),
        ReadCause::Damaged
    );
}

#[test]
fn says_why_windows_does_not_let_a_file_be_read() {
    let of = |code| ReadCause::of_access(&io::Error::from_raw_os_error(code));
    assert_eq!((of(32), of(33)), (ReadCause::Locked, ReadCause::Locked));
    assert_eq!(of(5), ReadCause::Refused);
    // « Le périphérique n'est pas prêt ».
    assert_eq!(of(21), ReadCause::Unreachable);
    // A file gone since it was listed: not looked at.
    let gone = Path::new(r"C:\Kanade\nulle part\a.mp3");
    let error = read_track(
        gone,
        crate::library::FileStamp {
            size: 1,
            modified_ms: 0,
        },
    )
    .unwrap_err();
    assert_eq!(error.cause, ReadCause::Unreachable);
    assert_eq!(ReadCause::of_content(gone, true), ReadCause::Damaged);
}

#[test]
fn a_cause_is_kept_by_its_code_and_said_in_a_sentence() {
    for cause in ReadCause::ALL {
        assert_eq!(ReadCause::from_code(cause.code()), Some(cause));
        let alike = |c: &ReadCause| c.sentence() == cause.sentence();
        assert_eq!(ReadCause::ALL.iter().filter(|c| alike(c)).count(), 1);
    }
    assert_eq!(ReadCause::from_code("new"), None);
    let mut error = crate::library::track::ReadError::content("lofty said so");
    assert_eq!(
        error.for_user(),
        "Contenu abîmé, ou qui n'est pas du son (lofty said so)"
    );
    error.cause = ReadCause::Empty;
    assert_eq!(error.for_user(), "Fichier vide");
}

struct Setup {
    root: PathBuf,
    bin: FolderBin,
    service: LibraryService,
    events: Recorder,
    /// Last: Windows removes no folder whose files the service has open.
    _dir: tempfile::TempDir,
}

/// A library of a track that reads, an empty file and a web page.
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
    tagged_copy("tone.mp3", &root.join("bon.mp3"), "Bon");
    fs::write(root.join("vide.mp3"), b"").unwrap();
    fs::write(root.join("page.mp3"), PAGE).unwrap();
    let library = service.add(&root).unwrap();
    service.set_watch(library.id, false).unwrap();
    service.wait_idle();
    let bin = dir.path().join("Corbeille");
    fs::create_dir(&bin).unwrap();
    Setup {
        root,
        bin: FolderBin::at(bin),
        service,
        events,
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

    fn cause(&self, id: TrackId) -> Option<ReadCause> {
        match self.service.index().track(id).unwrap().unwrap().status {
            TrackStatus::Unreadable { cause, .. } => cause,
            _ => None,
        }
    }
}

/// KAN-102: an empty file and a web page go to the bin, and come back with
/// their marks, unreadable as before.
#[test]
fn sends_what_is_no_music_to_the_bin_and_puts_it_back() {
    let s = setup();
    let [empty, page] = [s.id("vide.mp3"), s.id("page.mp3")];
    assert_eq!(s.cause(empty), Some(ReadCause::Empty));
    assert_eq!(s.cause(page), Some(ReadCause::WebPage));
    s.service.mark(&[page], Some(true), Some(4)).unwrap();

    // Twice the same: once.
    let report = s
        .service
        .trash_unreadable(&[empty, page, page], &s.bin)
        .unwrap();
    assert_eq!(
        report,
        TrashReport {
            trashed: 2,
            freed: PAGE.len() as u64,
            refused: Vec::new(),
        }
    );
    assert!(!s.root.join("vide.mp3").exists() && !s.root.join("page.mp3").exists());
    let status = |id| s.service.index().track(id).unwrap().unwrap().status;
    assert!(matches!(status(empty), TrackStatus::Missing { .. }));
    assert!(matches!(status(page), TrackStatus::Missing { .. }));
    assert_eq!(s.service.last_trash().unwrap().unwrap().files, 2);

    s.events.updates.lock().unwrap().clear();
    let restored = s.service.undo_trash(&s.bin).unwrap();
    assert_eq!(
        restored,
        RestoreReport {
            restored: 2,
            missing: 0
        }
    );
    s.service.wait_idle();
    assert_eq!(s.cause(empty), Some(ReadCause::Empty));
    assert_eq!(s.cause(page), Some(ReadCause::WebPage));
    assert!(s.service.is_favorite(page).unwrap());
    // The interface is told: its list no longer says them missing.
    let updates = s.events.updates.lock().unwrap();
    assert_eq!(updates.iter().map(|(_, u)| u.updated).sum::<usize>(), 2);
}

#[test]
fn sends_no_file_that_reads_changed_or_may_be_fine() {
    let mut s = setup();
    let [good, empty, page] = [s.id("bon.mp3"), s.id("vide.mp3"), s.id("page.mp3")];
    s.bin.refuse = Some("vide.mp3");
    // Written since the scan: it may be music now.
    tagged_copy("tone.mp3", &s.root.join("page.mp3"), "Revenu");
    let refused = |ids: &[TrackId]| {
        let report = s.service.trash_unreadable(ids, &s.bin).unwrap();
        assert_eq!(report.trashed, 0);
        report.refused
    };
    let why = |id, refusal| Refused { id, refusal };
    assert_eq!(
        refused(&[good, TrackId(999), page, empty]),
        [
            why(good, TrashRefusal::Gone),
            why(TrackId(999), TrashRefusal::Gone),
            why(page, TrashRefusal::Changed),
            why(
                empty,
                TrashRefusal::Failed {
                    message: "refusé par Windows".to_owned()
                }
            ),
        ]
    );
    // Locked, the file may be fine; without a cause, nothing says it is not.
    for code in [Some("locked"), None] {
        let index = s.service.index();
        index
            .conn
            .execute("UPDATE tracks SET status_cause = ?1", [code])
            .unwrap();
        drop(index);
        assert_eq!(refused(&[empty]), [why(empty, TrashRefusal::Gone)]);
    }
    assert_eq!(s.service.last_trash().unwrap(), None);
}
