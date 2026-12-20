use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime};

use super::*;
use crate::library::file_job::BEFORE_DISK;
use crate::library::libraries::TooBroad;
use crate::library::naming::DEFAULT_TEMPLATE;
use crate::library::playlists::PlaylistEdit;
use crate::library::rules::{Limit, LimitUnit, Rule};
use crate::library::scanner::Recorder;
use crate::library::track::tests::{FIXTURES, tagged_copy};
use crate::store;

struct Setup {
    root: PathBuf,
    /// The folder music is sent to: a USB key.
    key: PathBuf,
    service: LibraryService,
    /// Last: Windows removes no folder whose files the service has open.
    _dir: tempfile::TempDir,
}

/// A library of the fixtures, each a track of « Test Album », scanned.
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
        tagged_copy(file, &root.join(file), &format!("Titre {file}"));
    }
    service.add(&root).unwrap();
    service.wait_idle();
    let key = dir.path().join("Clé");
    fs::create_dir(&key).unwrap();
    Setup {
        root,
        key,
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

    fn request(&self, ids: Vec<TrackId>) -> SendRequest {
        SendRequest {
            ids,
            playlists: Vec::new(),
            template: DEFAULT_TEMPLATE.to_owned(),
        }
    }

    /// Every file under the key, relative to it.
    fn on_key(&self) -> Vec<String> {
        let mut found: Vec<String> = walkdir::WalkDir::new(&self.key)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_file())
            .map(|e| {
                e.path()
                    .strip_prefix(&self.key)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        found.sort();
        found
    }
}

#[test]
fn sends_the_files_named_by_the_template_then_skips_them_the_next_time() {
    let s = setup();
    let ids = s.ids();
    let preview = s
        .service
        .send_preview(&s.request(ids.clone()), &s.key)
        .unwrap();
    assert_eq!(preview.copy_files, FIXTURES.len());
    assert_eq!((preview.there, preview.playlists.len()), (0, 0));
    assert!(preview.free.is_some_and(|f| f > 0));
    // « Various Artists » as the album artist (tagged_copy), track 3 of
    // disc 2.
    assert_eq!(
        preview.items[0].to,
        r"Artistes divers\2021 - Test Album\2-03 - Titre tone.mp3.mp3"
    );
    assert_eq!(
        preview.copy_bytes,
        preview.items.iter().map(|i| i.size).sum::<u64>()
    );

    let mut heard = Vec::new();
    let report = s
        .service
        .send(&s.request(ids.clone()), &s.key, |p| heard.push(p))
        .unwrap();
    assert_eq!((report.copied, report.there), (FIXTURES.len(), 0));
    assert!(report.left.is_empty() && !report.cancelled && report.stopped.is_none());
    assert_eq!(
        heard.last(),
        Some(&SendProgress {
            done: FIXTURES.len(),
            total: FIXTURES.len()
        })
    );
    // The same bytes and the same date as the originals; nothing of
    // Kanade's left beside them.
    for item in &preview.items {
        let copy = s.key.join(&item.to);
        let original = s
            .service
            .index()
            .track(item.id)
            .unwrap()
            .unwrap()
            .track
            .path;
        assert_eq!(fs::read(&copy).unwrap(), fs::read(&original).unwrap());
        assert_eq!(
            FileStamp::of(&fs::metadata(&copy).unwrap()),
            FileStamp::of(&fs::metadata(&original).unwrap())
        );
    }
    assert!(s.on_key().iter().all(|f| !f.ends_with(".kanade-send")));
    assert_eq!(s.service.send_template().unwrap(), DEFAULT_TEMPLATE);

    // Sent again: everything is there already.
    let again = s.service.send(&s.request(ids), &s.key, |_| {}).unwrap();
    assert_eq!((again.copied, again.there), (0, FIXTURES.len()));
}

#[test]
fn a_tracks_lrc_goes_along_named_like_it_and_never_over_another_file() {
    let s = setup();
    let ids = s.ids();
    // Beside every `tone.*`: each takes it along under its own name.
    fs::write(s.root.join("tone.lrc"), "[00:01.00]So what").unwrap();
    let album = s.key.join(r"Artistes divers\2021 - Test Album");
    fs::create_dir_all(&album).unwrap();
    // Another `.lrc` where the FLAC's goes: kept, the FLAC sent all the same.
    fs::write(album.join("2-03 - Titre tone.flac.lrc"), "mine").unwrap();
    // Another file where the M4A goes: the track left, so its `.lrc` too.
    fs::write(album.join("2-03 - Titre tone.m4a.m4a"), "mine").unwrap();
    let request = s.request(ids[..3].to_vec());

    let preview = s.service.send_preview(&request, &s.key).unwrap();
    assert_eq!((preview.copy_files, preview.lyrics), (2, 2));
    let report = s.service.send(&request, &s.key, |_| {}).unwrap();
    assert_eq!(
        (
            report.copied,
            report.left.len(),
            report.lyrics,
            report.lyrics_left
        ),
        (2, 1, 1, 1)
    );
    let read = |name: &str| fs::read_to_string(album.join(name)).unwrap();
    assert_eq!(read("2-03 - Titre tone.mp3.lrc"), "[00:01.00]So what");
    assert_eq!(read("2-03 - Titre tone.flac.lrc"), "mine");
    assert!(!album.join("2-03 - Titre tone.m4a.lrc").exists());
    assert!(s.on_key().iter().all(|f| !f.ends_with(".kanade-send")));

    // Sent again: the MP3's is there already; the FLAC's still left.
    let again = s.service.send(&request, &s.key, |_| {}).unwrap();
    assert_eq!((again.there, again.lyrics, again.lyrics_left), (2, 0, 1));
}

#[test]
fn writes_the_playlists_at_the_root_with_relative_paths() {
    let s = setup();
    let ids = s.ids();
    let made = s
        .service
        .edit_playlists(PlaylistEdit::Create {
            name: "Soir: calme".to_owned(),
            folder: None,
            tracks: vec![ids[1], ids[0]],
        })
        .unwrap();
    let list = made.playlists.playlists[0].id;
    let request = SendRequest {
        ids: Vec::new(),
        playlists: vec![list],
        template: DEFAULT_TEMPLATE.to_owned(),
    };
    let preview = s.service.send_preview(&request, &s.key).unwrap();
    assert_eq!(preview.playlists, ["Soir_ calme.m3u8"]);
    assert_eq!(preview.copy_files, 2);

    let report = s.service.send(&request, &s.key, |_| {}).unwrap();
    assert_eq!(report.playlists, ["Soir_ calme.m3u8"]);
    let text = fs::read_to_string(s.key.join("Soir_ calme.m3u8")).unwrap();
    let read = m3u::read(&text, &s.key);
    let paths: Vec<PathBuf> = read
        .entries
        .iter()
        .map(|e| PathBuf::from(&e.path))
        .collect();
    assert_eq!(
        paths,
        [
            s.key.join(&preview.items[0].to),
            s.key.join(&preview.items[1].to)
        ]
    );
    assert!(text.contains(r"Artistes divers\2021 - Test Album\"));
    assert!(!text.contains(&*s.key.to_string_lossy()));

    // The same again: the file stays. Another file of that name: left.
    let again = s.service.send(&request, &s.key, |_| {}).unwrap();
    assert_eq!(again.playlists, ["Soir_ calme.m3u8"]);
    fs::write(s.key.join("Soir_ calme.m3u8"), "#EXTM3U\r\nautre.mp3\r\n").unwrap();
    let taken = s.service.send(&request, &s.key, |_| {}).unwrap();
    assert_eq!(taken.playlists_taken, ["Soir_ calme.m3u8"]);
    // A folder in its place: the sending says it could not write.
    fs::remove_file(s.key.join("Soir_ calme.m3u8")).unwrap();
    fs::create_dir(s.key.join("Soir_ calme.m3u8")).unwrap();
    assert!(matches!(
        s.service.send(&request, &s.key, |_| {}),
        Err(LibraryError::Io { .. })
    ));
}

#[test]
fn leaves_another_file_two_tracks_to_one_name_and_a_track_gone() {
    let s = setup();
    let ids = s.ids();
    // The MP3's place taken by another file.
    let first = s
        .service
        .send_preview(&s.request(ids.clone()), &s.key)
        .unwrap();
    let taken = s.key.join(&first.items[0].to);
    fs::create_dir_all(taken.parent().unwrap()).unwrap();
    fs::write(&taken, b"un autre fichier").unwrap();
    // A second MP3 tagged as the first: the same name.
    tagged_copy("tone.mp3", &s.root.join("copie.mp3"), "Titre tone.mp3");
    // The WAV gone.
    fs::remove_file(s.root.join("tone.wav")).unwrap();
    let library = s.service.list().unwrap()[0].library.id;
    s.service.scan(library, false).unwrap();
    s.service.wait_idle();
    let copy = {
        let path = paths::normalize_root(&s.root.join("copie.mp3")).unwrap();
        s.service
            .index()
            .track_by_path(path.to_str().unwrap())
            .unwrap()
            .unwrap()
            .id
    };
    let mut asked = ids.clone();
    asked.push(copy);
    // An unknown id is no track: left out.
    asked.push(TrackId(999));

    let report = s.service.send(&s.request(asked), &s.key, |_| {}).unwrap();
    let wav = ids[FIXTURES.iter().position(|(f, _)| *f == "tone.wav").unwrap()];
    let left: Vec<(TrackId, SendFailure)> = report
        .left
        .iter()
        .map(|l| (l.id, l.failure.clone()))
        .collect();
    assert_eq!(
        left,
        [
            (ids[0], SendFailure::Taken),
            (wav, SendFailure::Gone),
            (copy, SendFailure::Twice),
        ]
    );
    assert_eq!(report.copied, FIXTURES.len() - 2);
    assert_eq!(fs::read(&taken).unwrap(), b"un autre fichier");
}

#[test]
fn stops_when_asked_or_when_the_key_is_gone() {
    let s = setup();
    let ids = s.ids();
    let stopped = s
        .service
        .send(&s.request(ids.clone()), &s.key, |p| {
            if p.done == 0 {
                assert_eq!(
                    s.service.send(&s.request(Vec::new()), &s.key, |_| {}),
                    Err(LibraryError::SendBusy)
                );
                s.service.cancel_send();
            }
        })
        .unwrap();
    assert!(stopped.cancelled);
    assert_eq!(stopped.copied, 0);
    assert!(s.on_key().is_empty());

    // The key unplugged: the sending stops at once, and says it.
    fs::remove_dir(&s.key).unwrap();
    let unplugged = s.service.send(&s.request(ids), &s.key, |_| {}).unwrap();
    assert_eq!(unplugged.stopped, Some(SendStop::Unplugged));
    assert_eq!(unplugged.copied, 0);
}

#[test]
fn tells_a_full_or_protected_key_from_a_file_too_big() {
    let dir = tempfile::tempdir().unwrap();
    let error = |kind: io::ErrorKind| CopyError::Folder(io::Error::from(kind));
    let raw = |code: i32| CopyError::Folder(io::Error::from_raw_os_error(code));
    let other = || CopyError::Folder(io::Error::other("bruit"));
    assert_eq!(
        classify(&error(io::ErrorKind::StorageFull), dir.path()),
        Err(SendStop::Full)
    );
    assert_eq!(classify(&raw(19), dir.path()), Err(SendStop::Protected));
    assert_eq!(
        classify(&error(io::ErrorKind::PermissionDenied), dir.path()),
        Err(SendStop::Protected)
    );
    assert_eq!(classify(&raw(223), dir.path()), Ok(SendFailure::TooBig));
    assert_eq!(
        classify(&error(io::ErrorKind::AlreadyExists), dir.path()),
        Ok(SendFailure::Taken)
    );
    assert!(matches!(
        classify(&other(), dir.path()),
        Ok(SendFailure::Failed { .. })
    ));
    assert_eq!(
        classify(&other(), &dir.path().join("absent")),
        Err(SendStop::Unplugged)
    );
    // The file sent refused or held elsewhere: that file only is left,
    // whatever the folder (KAN-88).
    for folder in [dir.path().to_path_buf(), dir.path().join("absent")] {
        assert!(matches!(
            classify(
                &CopyError::Source(io::Error::from(io::ErrorKind::PermissionDenied)),
                &folder
            ),
            Ok(SendFailure::Unreadable { .. })
        ));
    }
    assert_eq!(failure_of(ItemState::Online), SendFailure::Online);
}

#[test]
fn a_copy_that_fails_leaves_nothing_behind() {
    let dir = tempfile::tempdir().unwrap();
    // The source is gone: no file, no temporary one, no empty one.
    let to = dir.path().join("a").join("b.mp3");
    assert!(matches!(
        copy_one(&dir.path().join("absent.mp3"), &to),
        Err(CopyError::Source(_))
    ));
    assert!(!to.exists());
    assert_eq!(fs::read_dir(dir.path().join("a")).unwrap().count(), 0);
}

/// A file there with the same bytes but another date is the same file; the
/// same size with other bytes is another; a source another program holds
/// is left, the others sent.
#[test]
fn compares_the_bytes_when_the_dates_differ_and_leaves_a_file_held_elsewhere() {
    use std::os::windows::fs::OpenOptionsExt;

    let s = setup();
    let ids = s.ids();
    let sent = s
        .service
        .send_preview(&s.request(ids.clone()), &s.key)
        .unwrap();
    s.service
        .send(&s.request(ids.clone()), &s.key, |_| {})
        .unwrap();
    let old = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(946_684_800);
    // The first copy: same bytes, another date.
    let same = s.key.join(&sent.items[0].to);
    fs::File::options()
        .write(true)
        .open(&same)
        .unwrap()
        .set_modified(old)
        .unwrap();
    // The second: same size, other bytes, another date.
    let other = s.key.join(&sent.items[1].to);
    let mut bytes = fs::read(&other).unwrap();
    bytes[0] ^= 0xFF;
    fs::write(&other, &bytes).unwrap();
    fs::File::options()
        .write(true)
        .open(&other)
        .unwrap()
        .set_modified(old)
        .unwrap();
    let again = s
        .service
        .send_preview(&s.request(ids.clone()), &s.key)
        .unwrap();
    assert_eq!(
        [again.items[0].state, again.items[1].state],
        [ItemState::There, ItemState::Taken]
    );

    // A third copy gone from the key, its source held by another program.
    fs::remove_file(s.key.join(&sent.items[2].to)).unwrap();
    let source = s.service.index().track(ids[2]).unwrap().unwrap().track.path;
    let _held = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&source)
        .unwrap();
    let report = s
        .service
        .send(&s.request(ids.clone()), &s.key, |_| {})
        .unwrap();
    assert!(matches!(
        report
            .left
            .iter()
            .find(|l| l.id == ids[2])
            .map(|l| &l.failure),
        Some(SendFailure::Unreadable { .. })
    ));
    assert!(!s.key.join(&sent.items[2].to).exists());
}

/// KAN-61: in a phone's folder, a file of the same name and size is the
/// same file, never read (Windows would download it from the phone);
/// another size is another file. The files copied are said, to be
/// followed; the phone's template is not kept as the folder's.
#[test]
fn a_phones_folder_is_compared_by_name_and_size_only() {
    let s = setup();
    let ids = s.ids();
    let request = SendRequest {
        template: "{nom du fichier}".to_owned(),
        ..s.request(ids.clone())
    };
    let source = |id| PathBuf::from(s.service.index().track(id).unwrap().unwrap().track.path);
    // Sent before by Bluetooth: the same name and size, other bytes.
    let first = source(ids[0]);
    let mut bytes = fs::read(&first).unwrap();
    bytes[0] ^= 0xFF;
    let there = s.key.join(first.file_name().unwrap());
    fs::write(&there, &bytes).unwrap();
    // Another file of the same name as the second, of another size.
    fs::write(s.key.join(source(ids[1]).file_name().unwrap()), b"other").unwrap();

    let phone = Destination {
        folder: &s.key,
        phone: true,
    };
    let report = s.service.send_to(&request, phone, |_| {}).unwrap();
    assert_eq!(report.there, 1);
    assert_eq!(
        report.left,
        [Left {
            id: ids[1],
            failure: SendFailure::Taken
        }]
    );
    assert_eq!(report.copied, FIXTURES.len() - 2);
    assert_eq!(fs::read(&there).unwrap(), bytes);
    let mut written = report.written;
    written.sort();
    let mut expected: Vec<PathBuf> = ids[2..]
        .iter()
        .map(|id| s.key.join(source(*id).file_name().unwrap()))
        .collect();
    expected.sort();
    assert_eq!(written, expected);
    assert_eq!(s.service.send_template().unwrap(), DEFAULT_TEMPLATE);

    // The same sending again: everything there, nothing written.
    let again = s.service.send_to(&request, phone, |_| {}).unwrap();
    assert_eq!((again.copied, again.there), (0, FIXTURES.len() - 1));
    assert!(again.written.is_empty());
}

/// A sending cut short (a key pulled out, Kanade closed) leaves the empty
/// file that held a name, a copy half written beside it, a playlist begun:
/// the next sending takes them back, where they were « taken » for ever.
/// Another file of the same name is still never written over (KAN-88).
#[test]
fn a_sending_cut_short_is_taken_back_by_the_next() {
    let s = setup();
    let ids = s.ids();
    let made = s
        .service
        .edit_playlists(PlaylistEdit::Create {
            name: "Soir".to_owned(),
            folder: None,
            tracks: ids.clone(),
        })
        .unwrap();
    let request = SendRequest {
        playlists: vec![made.playlists.playlists[0].id],
        ..s.request(ids.clone())
    };
    let sent = s.service.send_preview(&request, &s.key).unwrap();
    let at = |i: usize| s.key.join(&sent.items[i].to);
    let beside = |path: &Path| temp_of(path);
    for i in 0..4 {
        fs::create_dir_all(at(i).parent().unwrap()).unwrap();
    }
    // The name held, the copy half written beside it.
    fs::write(at(0), b"").unwrap();
    fs::write(beside(&at(0)), b"half").unwrap();
    // The name held, nothing written yet.
    fs::write(at(1), b"").unwrap();
    // Another file: the user's.
    fs::write(at(2), b"mine").unwrap();
    // A file beside its copy being written: Kanade's too.
    fs::write(at(3), b"half").unwrap();
    fs::write(beside(&at(3)), b"half").unwrap();
    // A playlist cut short.
    fs::write(s.key.join("Soir.m3u8"), b"").unwrap();
    fs::write(beside(&s.key.join("Soir.m3u8")), b"#EXTM3U\r\n").unwrap();

    let again = s.service.send_preview(&request, &s.key).unwrap();
    let states: Vec<ItemState> = again.items.iter().map(|i| i.state).collect();
    assert_eq!(
        &states[..4],
        [
            ItemState::Copy,
            ItemState::Copy,
            ItemState::Taken,
            ItemState::Copy
        ]
    );
    let report = s.service.send(&request, &s.key, |_| {}).unwrap();
    assert_eq!(report.copied, FIXTURES.len() - 1);
    assert_eq!(
        report.left,
        [Left {
            id: ids[2],
            failure: SendFailure::Taken
        }]
    );
    assert_eq!(report.playlists, ["Soir.m3u8"]);
    assert_eq!(fs::read(at(2)).unwrap(), b"mine");
    for i in [0, 1, 3] {
        let source = s.service.index().track(ids[i]).unwrap().unwrap().track.path;
        assert_eq!(fs::read(at(i)).unwrap(), fs::read(source).unwrap());
    }
    let list = fs::read_to_string(s.key.join("Soir.m3u8")).unwrap();
    assert_eq!(list.matches("#EXTINF").count(), FIXTURES.len() - 1);
    assert!(s.on_key().iter().all(|f| !f.ends_with(".kanade-send")));

    // A playlist of another text there, not Kanade's: left as it is.
    fs::write(s.key.join("Soir.m3u8"), b"#EXTM3U\r\nmine.mp3\r\n").unwrap();
    let report = s.service.send(&request, &s.key, |_| {}).unwrap();
    assert_eq!(report.playlists_taken, ["Soir.m3u8"]);
}

/// A file Windows refuses to open (here a folder in its place) is left and
/// said; the sending goes on, where it stopped as a protected key (KAN-88).
#[test]
fn a_file_refused_is_left_and_the_sending_goes_on() {
    let s = setup();
    let ids = s.ids();
    // No scan finds the folder meanwhile: the index still has the track.
    let _hold = s
        .service
        .scanner()
        .hold(s.service.list().unwrap()[0].library.id);
    let source = s.service.index().track(ids[1]).unwrap().unwrap().track.path;
    fs::remove_file(&source).unwrap();
    fs::create_dir(&source).unwrap();
    let report = s
        .service
        .send(&s.request(ids.clone()), &s.key, |_| {})
        .unwrap();
    assert_eq!(report.stopped, None);
    assert_eq!(report.copied, FIXTURES.len() - 1);
    assert!(matches!(
        report.left.as_slice(),
        [Left {
            id,
            failure: SendFailure::Unreadable { .. }
        }] if *id == ids[1]
    ));
    // Nothing of it on the key.
    assert_eq!(s.on_key().len(), FIXTURES.len() - 1);
}

/// Comparing or copying the files of a key takes minutes: the index is let
/// go before the disk is touched, or every command and the player wait
/// (KAN-90).
#[test]
fn the_index_is_free_while_the_disk_is_read_or_written() {
    let s = setup();
    let ids = s.ids();
    let made = s
        .service
        .edit_playlists(PlaylistEdit::Create {
            name: "Soir".to_owned(),
            folder: None,
            tracks: vec![ids[1], ids[0]],
        })
        .unwrap();
    let request = SendRequest {
        ids,
        playlists: vec![made.playlists.playlists[0].id],
        template: DEFAULT_TEMPLATE.to_owned(),
    };
    let Setup {
        service, key, _dir, ..
    } = s;
    let service = Arc::new(service);
    let looks = Arc::new(AtomicUsize::new(0));
    {
        let service = Arc::clone(&service);
        let looks = Arc::clone(&looks);
        BEFORE_DISK.set(Some(Box::new(move || {
            assert!(service.index_is_free(), "the disk is read, the index held");
            looks.fetch_add(1, Ordering::Relaxed);
        })));
    }
    let preview = service.send_preview(&request, &key);
    let report = service.send(&request, &key, |_| {});
    BEFORE_DISK.set(None);
    assert_eq!(preview.unwrap().copy_files, FIXTURES.len());
    let report = report.unwrap();
    assert_eq!(report.copied, FIXTURES.len());
    assert_eq!(report.playlists, ["Soir.m3u8"]);
    // Each track looked at by the preview, then by the sending, each copied,
    // and the playlist written.
    assert_eq!(looks.load(Ordering::Relaxed), 3 * FIXTURES.len() + 1);
}

/// A FAT key shows its dates an hour off once summer time starts or ends:
/// a file of the same size an hour apart is the same, not read again; a
/// date apart otherwise is still compared byte for byte.
#[test]
fn a_key_an_hour_off_after_a_change_of_time_is_not_read_again() {
    let s = setup();
    let ids = s.ids();
    let sent = s
        .service
        .send_preview(&s.request(ids.clone()), &s.key)
        .unwrap();
    s.service
        .send(&s.request(ids.clone()), &s.key, |_| {})
        .unwrap();
    let original = |i: usize| -> SystemTime {
        let path = s
            .service
            .index()
            .track(sent.items[i].id)
            .unwrap()
            .unwrap()
            .track
            .path;
        fs::metadata(path).unwrap().modified().unwrap()
    };
    let set = |i: usize, at: SystemTime, other_bytes: bool| {
        let copy = s.key.join(&sent.items[i].to);
        if other_bytes {
            let mut bytes = fs::read(&copy).unwrap();
            bytes[0] ^= 0xFF;
            fs::write(&copy, &bytes).unwrap();
        }
        fs::File::options()
            .write(true)
            .open(&copy)
            .unwrap()
            .set_modified(at)
            .unwrap();
    };
    let hour = Duration::from_secs(3_600);
    // An hour later, or earlier, to the FAT's 2 seconds: the bytes are not
    // read, even other ones (the risk taken: a file changed with the same
    // size an hour after its sending, to the 2 seconds, is not sent again).
    set(0, original(0) + hour, true);
    set(1, original(1) - hour + Duration::from_secs(1), true);
    // Ten seconds past the hour: compared by bytes.
    set(2, original(2) + hour + Duration::from_secs(10), true);
    set(3, original(3) + hour + Duration::from_secs(10), false);
    let again = s.service.send_preview(&s.request(ids), &s.key).unwrap();
    let states: Vec<ItemState> = again.items[..4].iter().map(|i| i.state).collect();
    assert_eq!(
        states,
        [
            ItemState::There,
            ItemState::There,
            ItemState::Taken,
            ItemState::There
        ]
    );
}

/// A playlist by rule goes with the tracks its rule holds now; an unknown
/// playlist is left out.
#[test]
fn sends_a_playlist_by_rule_with_the_tracks_its_rule_holds() {
    let s = setup();
    let made = s
        .service
        .edit_playlists(PlaylistEdit::CreateRule {
            name: "Deux".to_owned(),
            folder: None,
            rule: Rule {
                limit: Some(Limit {
                    unit: LimitUnit::Tracks,
                    value: 2,
                }),
                ..Rule::default()
            },
        })
        .unwrap();
    let request = SendRequest {
        ids: Vec::new(),
        playlists: vec![PlaylistId(made.created.unwrap()), PlaylistId(999)],
        template: DEFAULT_TEMPLATE.to_owned(),
    };
    let preview = s.service.send_preview(&request, &s.key).unwrap();
    assert_eq!(
        (preview.playlists.as_slice(), preview.copy_files),
        (["Deux.m3u8".to_owned()].as_slice(), 2)
    );
    let report = s.service.send(&request, &s.key, |_| {}).unwrap();
    assert_eq!((report.copied, report.playlists.len()), (2, 1));
    let text = fs::read_to_string(s.key.join("Deux.m3u8")).unwrap();
    assert_eq!(m3u::read(&text, &s.key).entries.len(), 2);
}

/// The tracks of a sending are read by id, `IDS_AT_ONCE` at a time; an id
/// the index does not have is left out.
#[test]
fn reads_the_tracks_by_id_however_many() {
    let s = setup();
    let mut ids = s.ids();
    ids.sort();
    // More than two queries' worth, most of them no track.
    let asked: Vec<TrackId> = (1..=1_200).map(TrackId).collect();
    let mut found: Vec<TrackId> = s
        .service
        .index()
        .tracks_by_id(&asked)
        .unwrap()
        .iter()
        .map(|t| t.id)
        .collect();
    found.sort();
    assert_eq!(found, ids);
    assert!(s.service.index().tracks_by_id(&[]).unwrap().is_empty());
}
