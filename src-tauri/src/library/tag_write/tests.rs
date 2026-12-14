use super::*;
use crate::library::track::tests::{
    FIXTURES, PNG_1X1, fixture, mp3_with_id3, stamp_of, tagged_copy, tagged_copy_with,
};
use crate::library::track::{ReadError, read_track};
use lofty::TextEncoding;
use lofty::ape::ApeTag;
use lofty::id3::v1::Id3v1Tag;
use lofty::id3::v2::{Frame, Id3v2Tag, PopularimeterFrame, PrivateFrame, UnsynchronizedTextFrame};
use lofty::mp4::{Atom, AtomData, AtomIdent};
use std::io::{Read, SeekFrom};
use std::path::PathBuf;

use TagField::{Album, AlbumArtist, Artist, Disc, Genre, Title, Track as Number, Year};

fn edit(fields: &[(TagField, &str)]) -> TagEdit {
    TagEdit::from_input(
        fields
            .iter()
            .map(|(field, value)| (*field, (*value).to_owned()))
            .collect(),
    )
    .unwrap()
}

fn read(path: &Path) -> Result<Track, ReadError> {
    read_track(path, stamp_of(path))
}

/// Writes `change`, which must write the file.
fn written(path: &Path, change: &impl Change) -> Written {
    write(path, stamp_of(path), change)
        .unwrap()
        .expect("the file is written")
}

/// The lofty view of a file and its rating, as the check reads them.
fn tagged(path: &Path) -> Tagged {
    read_tagged(path, FileType::from_path(path).unwrap())
        .unwrap()
        .0
}

/// A copy of a fixture with its tags (see track's tests), in `dir`.
fn copy_in(dir: &Path, name: &str) -> PathBuf {
    let path = dir.join(name);
    tagged_copy(name, &path, "So What");
    path
}

/// Changes a file with lofty's generic view, saved as it would be.
fn with_tag(path: &Path, change: impl FnOnce(&mut Tag)) {
    let mut file = lofty::read_from_path(path).unwrap();
    let tag = file.primary_tag_mut().unwrap();
    change(tag);
    file.save_to_path(path, WriteOptions::default()).unwrap();
}

fn text(path: &Path, key: ItemKey) -> Option<String> {
    let file = lofty::read_from_path(path).unwrap();
    file.primary_tag()
        .and_then(|t| t.get_string(key))
        .map(str::to_owned)
}

#[test]
fn writes_every_format_and_reads_it_back() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = copy_in(dir.path(), name);
        let duration = read(&path).unwrap().duration_ms;
        let done = written(
            &path,
            &edit(&[
                (Title, "Blue in Green"),
                (Artist, "Miles Davis"),
                (AlbumArtist, ""),
                (Number, "7"),
                (Disc, "1"),
                (Year, "1959"),
                (Genre, "Jazz"),
            ]),
        );
        let track = read(&path).unwrap();
        assert_eq!(done.track, track, "{name}");
        assert_eq!(track.title.as_deref(), Some("Blue in Green"), "{name}");
        assert_eq!(track.artist.as_deref(), Some("Miles Davis"), "{name}");
        assert_eq!(track.album_artist, None, "{name}");
        assert_eq!(track.album.as_deref(), Some("Test Album"), "{name}");
        assert_eq!(track.track_number, Some(7), "{name}");
        assert_eq!(track.disc_number, Some(1), "{name}");
        assert_eq!(track.year, Some(1959), "{name}");
        assert_eq!(track.genre.as_deref(), Some("Jazz"), "{name}");
        assert!(track.has_cover, "{name}");
        assert_eq!(track.duration_ms, duration, "{name}");
        // What the file held, for the journal; the genre was already right.
        assert_eq!(done.before.0[&Key::Title], ["So What"], "{name}");
        assert_eq!(
            done.before.0[&Key::AlbumArtist],
            ["Various Artists"],
            "{name}"
        );
        assert_eq!(
            done.after.0[&Key::AlbumArtist],
            Vec::<String>::new(),
            "{name}"
        );
        assert!(!done.after.0.contains_key(&Key::Genre), "{name}");
        assert!(!dir.path().join(TEMP_NAME).exists(), "{name}");
    }
}

#[test]
fn writes_mp3_tags_as_id3v2_3() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.mp3");
    written(&path, &edit(&[(Title, "Été")]));
    let bytes = fs::read(&path).unwrap();
    assert_eq!(&bytes[..4], b"ID3\x03");
    assert_eq!(read(&path).unwrap().title.as_deref(), Some("Été"));
}

#[test]
fn leaves_the_audio_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let kept = dir.path().join(format!("kept-{name}"));
        tagged_copy(name, &kept, "So What");
        let path = dir.path().join(name);
        fs::copy(&kept, &path).unwrap();
        written(
            &path,
            &edit(&[(Title, "A much longer title than before"), (Year, "")]),
        );
        if name.ends_with(".m4a") {
            // lofty lays the atoms out anew: the audio is the same bytes.
            assert!(mdat(&kept) == mdat(&path), "{name}: the audio changed");
            continue;
        }
        // Without any tags, both files are the same bytes.
        for file in [&kept, &path] {
            for tag_type in [
                TagType::Id3v2,
                TagType::Id3v1,
                TagType::Ape,
                TagType::VorbisComments,
                TagType::Mp4Ilst,
                TagType::RiffInfo,
            ] {
                // A tag the format cannot hold: nothing to remove.
                let _ = tag_type.remove_from_path(file, WriteOptions::default());
            }
        }
        assert!(
            fs::read(&kept).unwrap() == fs::read(&path).unwrap(),
            "{name}: the audio changed"
        );
    }
}

/// The audio of an MP4 file: its `mdat` atom.
fn mdat(path: &Path) -> Vec<u8> {
    let bytes = fs::read(path).unwrap();
    let mut at = 0;
    while at + 8 <= bytes.len() {
        let size = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        if &bytes[at + 4..at + 8] == b"mdat" {
            return bytes[at + 8..at + size].to_vec();
        }
        at += size;
    }
    panic!("no mdat in {}", path.display());
}

#[test]
fn keeps_every_item_it_does_not_edit() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = copy_in(dir.path(), name);
        with_tag(&path, |tag| {
            tag.insert_text(ItemKey::Comment, "Kind of Blue".to_owned());
            tag.insert_text(ItemKey::Composer, "Miles Davis".to_owned());
            tag.insert_text(ItemKey::ReplayGainTrackGain, "-6.20 dB".to_owned());
            tag.insert_text(ItemKey::TrackTotal, "5".to_owned());
        });
        written(
            &path,
            &edit(&[(Title, "Freddie Freeloader"), (Number, "2")]),
        );
        for (key, value) in [
            (ItemKey::Comment, "Kind of Blue"),
            (ItemKey::Composer, "Miles Davis"),
            (ItemKey::ReplayGainTrackGain, "-6.20 dB"),
            (ItemKey::TrackTotal, "5"),
            (ItemKey::AlbumTitle, "Test Album"),
        ] {
            assert_eq!(text(&path, key).as_deref(), Some(value), "{name}: {key:?}");
        }
        assert_eq!(read(&path).unwrap().track_number, Some(2), "{name}");
    }
}

#[test]
fn keeps_frames_and_atoms_lofty_does_not_know() {
    let dir = tempfile::tempdir().unwrap();

    // MP3: a private frame and a rating from another player.
    let mp3 = copy_in(dir.path(), "tone.mp3");
    let mut file = MpegFile::read_from(
        &mut fs::File::open(&mp3).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    let id3v2 = file.id3v2_mut().unwrap();
    id3v2.insert(Frame::Private(PrivateFrame::new(
        "kanade.test",
        vec![1, 2, 3],
    )));
    id3v2.insert(Frame::Popularimeter(PopularimeterFrame::new(
        "kanade@test",
        196,
        12,
    )));
    id3v2.insert(Frame::UnsynchronizedText(UnsynchronizedTextFrame::new(
        TextEncoding::UTF16,
        *b"eng",
        String::new(),
        "So what, so what".to_owned(),
    )));
    file.save_to_path(&mp3, WriteOptions::default()).unwrap();
    written(&mp3, &edit(&[(Title, "All Blues")]));
    let file = MpegFile::read_from(
        &mut fs::File::open(&mp3).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    let frames: Vec<&Frame<'_>> = file.id3v2().unwrap().into_iter().collect();
    assert!(frames.iter().any(
        |f| matches!(f, Frame::Private(p) if p.owner == "kanade.test" && *p.private_data == [1, 2, 3])
    ));
    assert!(frames.iter().any(
        |f| matches!(f, Frame::Popularimeter(p) if p.email == "kanade@test" && p.rating == 196 && p.counter == 12)
    ));
    assert!(frames.iter().any(
        |f| matches!(f, Frame::UnsynchronizedText(l) if l.language == *b"eng" && l.content == "So what, so what")
    ));

    // FLAC: a field of its own.
    let flac = copy_in(dir.path(), "tone.flac");
    let mut file = FlacFile::read_from(
        &mut fs::File::open(&flac).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    file.vorbis_comments_mut()
        .unwrap()
        .push("KANADE_TEST".to_owned(), "kept".to_owned());
    file.save_to_path(&flac, WriteOptions::default()).unwrap();
    written(&flac, &edit(&[(Title, "All Blues")]));
    let file = FlacFile::read_from(
        &mut fs::File::open(&flac).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    assert_eq!(
        file.vorbis_comments().unwrap().get("KANADE_TEST"),
        Some("kept")
    );

    // M4A: a freeform atom.
    let m4a = copy_in(dir.path(), "tone.m4a");
    let ident = AtomIdent::Freeform {
        mean: "com.kanade".into(),
        name: "TEST".into(),
    };
    let mut file = Mp4File::read_from(
        &mut fs::File::open(&m4a).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    file.ilst_mut()
        .unwrap()
        .insert(Atom::new(ident.clone(), AtomData::UTF8("kept".to_owned())));
    file.save_to_path(&m4a, WriteOptions::default()).unwrap();
    written(&m4a, &edit(&[(Title, "All Blues")]));
    let file = Mp4File::read_from(
        &mut fs::File::open(&m4a).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    let atom = file.ilst().unwrap().get(&ident).unwrap();
    assert_eq!(atom.data().next(), Some(&AtomData::UTF8("kept".to_owned())));
}

#[test]
fn writes_every_block_of_an_mp3_and_removes_none() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.mp3");
    let mut id3v1 = Id3v1Tag::new();
    id3v1.set_title("So What".to_owned());
    id3v1.set_artist("Kanade Test Artist".to_owned());
    id3v1.save_to_path(&path, WriteOptions::default()).unwrap();
    let mut ape = ApeTag::new();
    ape.set_title("So What".to_owned());
    ape.set_album("Test Album".to_owned());
    ape.save_to_path(&path, WriteOptions::default()).unwrap();

    written(&path, &edit(&[(Title, "Blue in Green"), (Year, "1959")]));
    let file = MpegFile::read_from(
        &mut fs::File::open(&path).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    assert_eq!(
        file.id3v2().unwrap().title().as_deref(),
        Some("Blue in Green")
    );
    let id3v1 = file.id3v1().unwrap();
    assert_eq!(id3v1.title().as_deref(), Some("Blue in Green"));
    assert_eq!(id3v1.year, Some(1959));
    assert_eq!(id3v1.artist().as_deref(), Some("Kanade Test Artist"));
    let ape = file.ape().unwrap();
    assert_eq!(ape.title().as_deref(), Some("Blue in Green"));
    assert_eq!(ape.album().as_deref(), Some("Test Album"));
}

#[test]
fn makes_the_first_block_from_the_others() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("old.mp3");
    fs::copy(fixture("tone.mp3"), &path).unwrap();
    let mut id3v1 = Id3v1Tag::new();
    id3v1.set_title("Old Song".to_owned());
    id3v1.set_artist("Old Band".to_owned());
    id3v1.year = Some(1987);
    id3v1.save_to_path(&path, WriteOptions::default()).unwrap();

    written(
        &path,
        &edit(&[(AlbumArtist, "Old Band"), (Album, "Old Album")]),
    );
    let track = read(&path).unwrap();
    assert_eq!(track.title.as_deref(), Some("Old Song"));
    assert_eq!(track.artist.as_deref(), Some("Old Band"));
    assert_eq!(track.album_artist.as_deref(), Some("Old Band"));
    assert_eq!(track.album.as_deref(), Some("Old Album"));
    assert_eq!(track.year, Some(1987));
    let file = MpegFile::read_from(
        &mut fs::File::open(&path).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    assert!(file.id3v2().is_some());
    // ID3v1 has no album artist: its album only.
    assert_eq!(file.id3v1().unwrap().album().as_deref(), Some("Old Album"));
}

#[test]
fn leaves_a_file_that_already_has_the_values() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.flac");
    with_tag(&path, |tag| {
        tag.insert_text(ItemKey::RecordingDate, "2021-05-03".to_owned());
        tag.insert_text(ItemKey::TrackNumber, "03".to_owned());
    });
    let stamp = stamp_of(&path);
    let same = edit(&[
        (Title, "So What"),
        (Year, "2021"),
        (Number, "3"),
        (Disc, "2"),
        (Genre, "Jazz"),
    ]);
    assert_eq!(write(&path, stamp, &same), Ok(None));
    assert_eq!(stamp_of(&path), stamp);
    assert_eq!(
        text(&path, ItemKey::RecordingDate).as_deref(),
        Some("2021-05-03")
    );

    // A field removed that is not there.
    let none = dir.path().join("none.flac");
    fs::copy(fixture("tone.flac"), &none).unwrap();
    assert_eq!(
        write(&none, stamp_of(&none), &edit(&[(Genre, "")])),
        Ok(None)
    );
}

#[test]
fn puts_back_the_values_found_before() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = copy_in(dir.path(), name);
        with_tag(&path, |tag| {
            tag.insert_text(ItemKey::RecordingDate, "2021-05-03".to_owned());
        });
        let before = read(&path).unwrap();
        let done = written(
            &path,
            &edit(&[
                (Title, "Other"),
                (Year, "1959"),
                (AlbumArtist, ""),
                (Number, "9"),
            ]),
        );
        let undo = Undo {
            before: &done.before,
            after: &done.after,
        };
        let undone = written(&path, &undo);
        assert_eq!(undone.before, done.after, "{name}");
        // Undone twice: nothing more to do.
        assert_eq!(write(&path, stamp_of(&path), &undo), Ok(None), "{name}");
        let after = read(&path).unwrap();
        assert_eq!(
            (
                after.title,
                after.album_artist,
                after.track_number,
                after.year
            ),
            (
                before.title,
                before.album_artist,
                before.track_number,
                before.year
            ),
            "{name}"
        );
        assert_eq!(
            text(&path, ItemKey::RecordingDate).as_deref(),
            Some("2021-05-03"),
            "{name}"
        );
    }
}

#[test]
fn checks_the_values_of_the_editor() {
    let invalid =
        |field, value: &str| TagEdit::from_input([(field, value.to_owned())].into()).unwrap_err();
    for (field, value) in [
        (Number, "abc"),
        (Number, "0"),
        (Disc, "10000"),
        (Number, "-1"),
        (Year, "959"),
        (Year, "0959"),
        (Year, "19590"),
        (Year, "195a"),
        (Title, "a\u{0}b"),
        (Artist, "line\nbreak"),
    ] {
        assert_eq!(
            invalid(field, value),
            LibraryError::InvalidTag { field },
            "{value}"
        );
    }
    let long = "é".repeat(MAX_TAG_CHARS + 1);
    assert_eq!(
        invalid(Album, &long),
        LibraryError::InvalidTag { field: Album }
    );

    let ok = edit(&[
        (Title, "  So What "),
        (Number, "+03"),
        (Year, "1959"),
        (Genre, " "),
        (Album, &"é".repeat(MAX_TAG_CHARS)),
    ]);
    assert_eq!(ok.0[&Title].as_deref(), Some("So What"));
    assert_eq!(ok.0[&Number].as_deref(), Some("3"));
    assert_eq!(ok.0[&Genre], None);
    assert_eq!(
        ok.fields().collect::<Vec<_>>(),
        [Title, Album, Number, Year, Genre]
    );
}

#[test]
fn refuses_what_it_cannot_write_and_leaves_it_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let change = edit(&[(Title, "Never written")]);

    let gone = dir.path().join("gone.mp3");
    let stamp = FileStamp {
        size: 1,
        modified_ms: 1,
    };
    assert_eq!(write(&gone, stamp, &change), Err(Refusal::Gone));

    let path = copy_in(dir.path(), "tone.mp3");
    let bytes = fs::read(&path).unwrap();
    let mut stamp = stamp_of(&path);
    stamp.modified_ms -= 1;
    assert_eq!(write(&path, stamp, &change), Err(Refusal::Changed));

    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions.clone()).unwrap();
    assert_eq!(
        write(&path, stamp_of(&path), &change),
        Err(Refusal::ReadOnly)
    );
    #[allow(clippy::permissions_set_readonly_false)] // Windows only: no world-writable mode
    permissions.set_readonly(false);
    fs::set_permissions(&path, permissions).unwrap();
    assert_eq!(fs::read(&path).unwrap(), bytes);

    let wma = dir.path().join("song.wma");
    fs::copy(fixture("tone.mp3"), &wma).unwrap();
    assert_eq!(
        write(&wma, stamp_of(&wma), &change),
        Err(Refusal::Unsupported)
    );

    // A frame of the ID3v2 block that is not one: lofty would skip it.
    let bad = dir.path().join("bad.mp3");
    tagged_copy("tone.mp3", &bad, "So What");
    let mut bytes = fs::read(&bad).unwrap();
    let at = bytes.windows(4).position(|w| w == b"TALB").unwrap();
    bytes[at + 2] = b'!';
    fs::write(&bad, &bytes).unwrap();
    assert_eq!(write(&bad, stamp_of(&bad), &change), Err(Refusal::Damaged));
    assert_eq!(fs::read(&bad).unwrap(), bytes);

    assert!(!dir.path().join(TEMP_NAME).exists());
}

/// The file as the index keeps it is read from the copy checked, before
/// it takes the file's place (KAN-83): once renamed, nothing can fail. It
/// is the file as read again afterwards.
#[test]
fn the_track_given_back_is_the_file_written() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = copy_in(dir.path(), name);
        let done = written(&path, &edit(&[(Title, "Blue in Green"), (Year, "1959")]));
        assert_eq!(done.track, read(&path).unwrap(), "{name}");
    }
}

#[cfg(windows)]
#[test]
fn says_when_another_program_holds_the_file() {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 1;
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.mp3");
    let bytes = fs::read(&path).unwrap();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&path)
        .unwrap();
    assert_eq!(
        write(&path, stamp_of(&path), &edit(&[(Title, "Held")])),
        Err(Refusal::InUse)
    );
    drop(held);
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert!(!dir.path().join(TEMP_NAME).exists());
}

#[test]
fn a_copy_that_cannot_be_made_leaves_the_file_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.ogg");
    let bytes = fs::read(&path).unwrap();
    // Where the copy goes, a folder.
    fs::create_dir(dir.path().join(TEMP_NAME)).unwrap();
    let refused = write(&path, stamp_of(&path), &edit(&[(Title, "Not written")]));
    assert!(
        matches!(refused, Err(Refusal::Failed { .. })),
        "{refused:?}"
    );
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[cfg(windows)]
#[test]
fn keeps_the_creation_date() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.m4a");
    let created = fs::metadata(&path).unwrap().created().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    written(&path, &edit(&[(Title, "Later")]));
    assert_eq!(fs::metadata(&path).unwrap().created().unwrap(), created);
}

#[test]
fn the_check_finds_what_differs() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.mp3");
    let before = tagged(&path);
    let none = Values::default();
    let differs = |after: &Tagged, values: &Values| match check(&before, after, values) {
        Err(Refusal::Failed { message }) => message,
        other => panic!("{other:?}"),
    };
    assert_eq!(check(&before, &tagged(&path), &none), Ok(()));

    // Other audio.
    let flac = copy_in(dir.path(), "tone.flac");
    assert!(differs(&tagged(&flac), &none).ends_with("audio properties"));
    // No tags.
    assert!(differs(&tagged(&fixture("tone.mp3")), &none).ends_with("missing"));
    // Another title, not asked for.
    let other = dir.path().join("other.mp3");
    tagged_copy("tone.mp3", &other, "Another");
    assert!(differs(&tagged(&other), &none).ends_with("items not edited"));
    // Asked for, not there.
    let title = Values([(Key::Title, vec!["Wanted".to_owned()])].into());
    assert!(differs(&tagged(&other), &title).ends_with("the new values"));
    // Another cover.
    let cover = dir.path().join("cover.mp3");
    let mut png = PNG_1X1.to_vec();
    png.push(0);
    tagged_copy_with("tone.mp3", &cover, "So What", png);
    assert!(differs(&tagged(&cover), &none).ends_with("pictures"));
    // A block added.
    let more = dir.path().join("more.mp3");
    fs::copy(&path, &more).unwrap();
    let mut id3v1 = Id3v1Tag::new();
    id3v1.set_title("So What".to_owned());
    id3v1.save_to_path(&more, WriteOptions::default()).unwrap();
    assert!(differs(&tagged(&more), &none).ends_with("added"));
}

#[test]
fn a_lofty_panic_is_damaged_content() {
    assert_eq!(
        lofty_safely(|| panic!("lofty")),
        Err::<(), _>(Refusal::Damaged)
    );
}

#[test]
fn the_id3v2_tag_of_a_new_block_starts_empty() {
    // Nothing to seed from: an empty block of the right type.
    let tag = seed::<0>(TagType::Id3v2, []);
    assert_eq!(tag.tag_type(), TagType::Id3v2);
    assert_eq!(tag.item_count(), 0);
    let _: Id3v2Tag = tag.into();
}

#[test]
fn writes_an_mp3_whose_id3v1_has_no_year() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.mp3");
    // lofty writes an empty year as zeros, which its strict mode refuses.
    let mut id3v1 = Id3v1Tag::new();
    id3v1.set_title("So What".to_owned());
    id3v1.save_to_path(&path, WriteOptions::default()).unwrap();
    let bytes = fs::read(&path).unwrap();
    assert_eq!(bytes[bytes.len() - 35..][..4], [0; 4]);

    written(&path, &edit(&[(Title, "Blue in Green"), (Year, "")]));
    let file = MpegFile::read_from(
        &mut fs::File::open(&path).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    assert_eq!(
        file.id3v1().unwrap().title().as_deref(),
        Some("Blue in Green")
    );
    assert_eq!(read(&path).unwrap().year, None);

    // The rest of the file is still read strictly.
    let mut bytes = fs::read(&path).unwrap();
    let at = bytes.windows(4).position(|w| w == b"TALB").unwrap();
    bytes[at + 2] = b'!';
    fs::write(&path, &bytes).unwrap();
    assert_eq!(
        write(&path, stamp_of(&path), &edit(&[(Title, "Never")])),
        Err(Refusal::Damaged)
    );
}

#[test]
fn a_cut_file_ends_where_it_is_cut() {
    let mut cut = Cut {
        inner: io::Cursor::new(b"0123456789".to_vec()),
        len: 6,
        pos: 0,
    };
    let mut read = String::new();
    cut.read_to_string(&mut read).unwrap();
    assert_eq!(read, "012345");
    assert_eq!(cut.seek(SeekFrom::End(-2)).unwrap(), 4);
    assert_eq!(cut.seek(SeekFrom::Current(1)).unwrap(), 5);
    assert_eq!(cut.seek(SeekFrom::Start(1)).unwrap(), 1);
    assert!(cut.seek(SeekFrom::End(-7)).is_err());
}

/// A 50 MB cover, which lofty reads all the same: kept as it was.
#[test]
fn keeps_a_huge_cover() {
    let mut cover = b"\x00image/png\x00\x03\x00".to_vec();
    cover.extend_from_slice(PNG_1X1);
    cover.resize(50 * 1024 * 1024, 0x55);
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("big.mp3");
    fs::write(
        &path,
        mp3_with_id3(&[(b"TIT2", b"Big".to_vec()), (b"APIC", cover.clone())]),
    )
    .unwrap();
    written(&path, &edit(&[(Title, "Bigger")]));
    let file = lofty::read_from_path(&path).unwrap();
    let tag = file.primary_tag().unwrap();
    assert_eq!(tag.title().as_deref(), Some("Bigger"));
    assert_eq!(tag.pictures()[0].data(), &cover[13..]);
}

#[test]
fn says_why_lofty_could_not_read_a_file() {
    use crate::library::track::{ParseFailure, ReadErrorKind};
    let failure = |kind, allocation| ParseFailure {
        error: ReadError {
            kind,
            ..ReadError::content("why")
        },
        allocation,
    };
    assert_eq!(
        refusal_of(failure(ReadErrorKind::Content, true)),
        Refusal::TooBig
    );
    assert_eq!(
        refusal_of(failure(ReadErrorKind::Panic, false)),
        Refusal::Damaged
    );
    assert_eq!(
        refusal_of(failure(ReadErrorKind::Access, false)),
        Refusal::Failed {
            message: "why".to_owned()
        }
    );
}

/// A file without tags: its first title written, then undone. The block
/// left empty is not written at all, which loses nothing.
#[test]
fn undoes_the_first_tag_of_a_file_without_any() {
    let dir = tempfile::tempdir().unwrap();
    for (name, _) in FIXTURES {
        let path = dir.path().join(name);
        fs::copy(fixture(name), &path).unwrap();
        let done = written(&path, &edit(&[(Title, "Written by Kanade")]));
        assert_eq!(
            read(&path).unwrap().title.as_deref(),
            Some("Written by Kanade"),
            "{name}"
        );
        let undo = Undo {
            before: &done.before,
            after: &done.after,
        };
        written(&path, &undo);
        assert_eq!(read(&path).unwrap().title, None, "{name}");
    }
}

#[test]
fn does_not_undo_a_field_changed_since() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.flac");
    let done = written(&path, &edit(&[(Title, "Mine"), (Artist, "Me")]));
    // Another program changed the title meanwhile.
    with_tag(&path, |tag| tag.set_title("Theirs".to_owned()));
    let undo = Undo {
        before: &done.before,
        after: &done.after,
    };
    let stamp = stamp_of(&path);
    assert_eq!(write(&path, stamp, &undo), Err(Refusal::Changed));
    assert_eq!(read(&path).unwrap().title.as_deref(), Some("Theirs"));
    assert_eq!(stamp_of(&path), stamp);
}

/// Files as an encoder leaves them (VLC here): an ENCODER field in the Ogg
/// ones, which lofty would turn into the vendor string. Both kept.
#[test]
fn keeps_the_encoder_and_the_vendor_of_vorbis_comments() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["tone.ogg", "tone.opus"] {
        let path = dir.path().join(name);
        fs::copy(fixture(name), &path).unwrap();
        let comments = |path: &Path| {
            let tagged = tagged(path);
            let file = lofty::ogg::VorbisFile::read_from(
                &mut fs::File::open(path).unwrap(),
                parse_options(ParsingMode::BestAttempt),
            );
            (
                tagged
                    .file
                    .primary_tag()
                    .unwrap()
                    .get_string(ItemKey::EncoderSoftware)
                    .map(str::to_owned),
                file.ok().map(|f| f.vorbis_comments().vendor().to_owned()),
            )
        };
        let before = comments(&path);
        written(&path, &edit(&[(Title, "Written by Kanade")]));
        assert_eq!(comments(&path), before, "{name}");
        assert_eq!(
            read(&path).unwrap().title.as_deref(),
            Some("Written by Kanade")
        );
    }
}

/// The rating asked, to write into a file (KAN-49).
struct Rate(Option<u8>);

impl Change for Rate {
    fn values(&self, current: &Tag) -> Result<Values, Refusal> {
        let list = self.0.map(|s| s.to_string()).into_iter().collect();
        Ok(Values(BTreeMap::from([(Key::Rating, list)])).differing(current))
    }
}

/// KAN-49: lofty rounds a POPM rating to its own steps, writes a play
/// counter's rating 0 as one star, and drops a foobar2000 `RATING=5`
/// (which made the check refuse the file). Kanade keeps them aside: the
/// tags written, every rating stays as it was, byte for byte.
#[test]
fn writing_the_tags_keeps_every_rating_as_it_was() {
    use crate::library::rating::tests::{Ratings, add_ratings, popm, ratings_of, txxx};
    let dir = tempfile::tempdir().unwrap();
    let cases = vec![
        (
            "tone.mp3",
            Ratings::Id3v2(vec![
                popm("no@email", 54, 7),
                popm("counter@only", 0, 3),
                txxx("FMPS_Rating", "0.3"),
            ]),
        ),
        ("tone.mp3", Ratings::Ape("90")),
        ("tone.flac", Ratings::Vorbis(vec![("RATING", "5")])),
        (
            "tone.ogg",
            Ratings::Vorbis(vec![("rating", "50"), ("FMPS_RATING", "0.5")]),
        ),
        ("tone.m4a", Ratings::Mp4(AtomData::UTF8("50".into()))),
        ("tone.wav", Ratings::Id3v2(vec![popm("MusicBee", 118, 0)])),
    ];
    for (i, (name, ratings)) in cases.into_iter().enumerate() {
        let path = dir.path().join(format!("{i}-{name}"));
        tagged_copy(name, &path, "So What");
        add_ratings(&path, ratings);
        let before = ratings_of(&path);
        let stars = read(&path).unwrap().details.rating;
        assert!(stars.is_some(), "{name}");
        let done = written(&path, &edit(&[(Title, "Blue in Green")]));
        assert_eq!(done.track.title.as_deref(), Some("Blue in Green"));
        assert_eq!(ratings_of(&path), before, "{i}: {name}");
        assert_eq!(done.track.details.rating, stars);
        assert!(!done.before.0.contains_key(&Key::Rating));
    }
}

/// KAN-49: the rating written into each block in its own scale, the main
/// block given one when the file had none, read back by Kanade; undone, the
/// file has its stars back.
#[test]
fn writes_the_rating_as_each_player_reads_it_and_undoes_it() {
    use crate::library::rating::tests::{Ratings, add_ratings, popm, ratings_of, txxx};
    use crate::library::rating::{PICARD_EMAIL, WMP_EMAIL};
    let dir = tempfile::tempdir().unwrap();

    // None before: the main block gets one (Windows' POPM, else a text
    // on 100), removed by the undo.
    let expected = [
        ("tone.mp3", None),
        ("tone.wav", None),
        ("tone.flac", Some("RATING")),
        ("tone.ogg", Some("RATING")),
        ("tone.opus", Some("RATING")),
        ("tone.m4a", Some("rate")),
    ];
    for (name, text) in expected {
        let path = copy_in(dir.path(), name);
        let done = written(&path, &Rate(Some(4)));
        assert_eq!(done.track.details.rating, Some(4), "{name}");
        assert_eq!(done.before.0[&Key::Rating], Vec::<String>::new());
        assert_eq!(done.after.0[&Key::Rating], ["4"]);
        let wanted = match text {
            None => (vec![(WMP_EMAIL.to_owned(), 196, 0)], vec![]),
            Some(key) => (vec![], vec![(key.to_owned(), "80".to_owned())]),
        };
        assert_eq!(ratings_of(&path), wanted, "{name}");
        assert_eq!(write(&path, stamp_of(&path), &Rate(Some(4))), Ok(None));

        let undo = Undo {
            before: &done.before,
            after: &done.after,
        };
        let undone = written(&path, &undo);
        assert_eq!(undone.track.details.rating, None, "{name}");
        assert_eq!(ratings_of(&path), (vec![], vec![]), "{name}");
        assert_eq!(undone.track.title.as_deref(), Some("So What"));
    }

    // Ratings of other players: each in its scale, no other block added.
    let path = dir.path().join("players.mp3");
    tagged_copy("tone.mp3", &path, "So What");
    add_ratings(
        &path,
        Ratings::Id3v2(vec![
            popm(PICARD_EMAIL, 51, 0),
            popm("no@email", 13, 4),
            txxx("FMPS_Rating", "0.2"),
            txxx("RATING", "1"),
        ]),
    );
    add_ratings(&path, Ratings::Ape("20"));
    let done = written(&path, &Rate(Some(3)));
    assert_eq!(done.before.0[&Key::Rating], ["1"]);
    assert_eq!(
        ratings_of(&path),
        (
            vec![(PICARD_EMAIL.into(), 153, 0), ("no@email".into(), 128, 4)],
            vec![
                ("FMPS_Rating".into(), "0.6".into()),
                ("RATING".into(), "3".into()),
                ("Rating".into(), "60".into())
            ]
        )
    );
    let flac = dir.path().join("foobar.flac");
    tagged_copy("tone.flac", &flac, "So What");
    add_ratings(
        &flac,
        Ratings::Vorbis(vec![("RATING", "5"), ("FMPS_RATING", "1.0")]),
    );
    let done = written(&flac, &Rate(Some(2)));
    let both = |r: &str, f: &str| {
        (
            vec![],
            vec![
                ("RATING".to_owned(), r.to_owned()),
                ("FMPS_RATING".to_owned(), f.to_owned()),
            ],
        )
    };
    assert_eq!(ratings_of(&flac), both("2", "0.4"));
    let undo = Undo {
        before: &done.before,
        after: &done.after,
    };
    written(&flac, &undo);
    assert_eq!(ratings_of(&flac), both("5", "1.0"));

    // Changed since (by another player): the undo leaves it.
    let done = written(&flac, &Rate(Some(1)));
    written(&flac, &Rate(Some(3)));
    let undo = Undo {
        before: &done.before,
        after: &done.after,
    };
    assert_eq!(write(&flac, stamp_of(&flac), &undo), Err(Refusal::Changed));
}

/// The check refuses a copy whose rating changed when none was asked.
#[test]
fn the_check_finds_a_rating_changed() {
    use crate::library::rating::tests::{Ratings, add_ratings};
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.flac");
    let before = tagged(&path);
    add_ratings(&path, Ratings::Vorbis(vec![("RATING", "3")]));
    assert_eq!(
        check(&before, &tagged(&path), &Values::default()),
        Err(Refusal::Failed {
            message: "the copy written differs: the rating".to_owned()
        })
    );
}

#[test]
fn a_file_whose_tags_read_only_leniently_is_not_written() {
    // KAN-97: Kanade reads it leniently, its date left out (the year taken
    // back); written again, what lofty left out would be lost.
    use crate::library::id3v2_year::tests::{latin1, tag};
    use crate::library::track::tests::damaged_mp3;
    let dir = tempfile::tempdir().unwrap();
    let path = damaged_mp3(
        dir.path(),
        "date.mp3",
        &tag(
            3,
            &[
                (b"TIT2", latin1("So What")),
                (b"TYER", latin1("12/22/2011")),
            ],
        ),
    );
    assert_eq!(read_track(&path, stamp_of(&path)).unwrap().year, Some(2011));
    let bytes = fs::read(&path).unwrap();
    assert_eq!(
        write(&path, stamp_of(&path), &edit(&[(Title, "Blue in Green")])),
        Err(Refusal::Damaged)
    );
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

/// Lyrics as the panel writes them (KAN-64).
struct Lyrics<'a>(Option<&'a str>);

impl Change for Lyrics<'_> {
    fn values(&self, _: &Tag) -> Result<Values, Refusal> {
        let text = self.0.iter().map(|t| (*t).to_owned()).collect();
        Ok(Values([(Key::Lyrics, text)].into()))
    }
}

/// Lyrics far past `MAX_TAG_CHARS`, with their times, accents and a line
/// left blank.
fn long_lyrics() -> String {
    let lines: Vec<String> = (0..120)
        .map(|n| {
            format!(
                "[{:02}:{:02}.50]Ça été là où l'été dérive, 夜に駆ける",
                n / 60,
                n % 60
            )
        })
        .collect();
    format!("{}\n\n[03:00.00]Fin\n", lines.join("\n"))
}

#[test]
fn writes_long_lyrics_in_every_format_and_undoes_them() {
    let dir = tempfile::tempdir().unwrap();
    let lyrics = long_lyrics();
    assert!(lyrics.chars().count() > 3 * MAX_TAG_CHARS);
    for (name, _) in FIXTURES {
        let path = copy_in(dir.path(), name);
        let kept = read(&path).unwrap();
        let done = written(&path, &Lyrics(Some(&lyrics)));
        assert_eq!(done.track, read(&path).unwrap(), "{name}");
        assert!(done.track.details.lyrics, "{name}");
        assert_eq!(done.track.title, kept.title, "{name}");
        assert_eq!(
            track::read_lyrics(&path).unwrap().as_ref(),
            Some(&lyrics),
            "{name}"
        );

        // Others in their place, then each undone, as the journal keeps it.
        let other = written(&path, &Lyrics(Some("So what\n")));
        for (undone, back) in [(other, Some(&lyrics)), (done, None)] {
            let undo = Undo {
                before: &undone.before,
                after: &undone.after.marked(),
            };
            written(&path, &undo);
            assert_eq!(track::read_lyrics(&path).unwrap().as_ref(), back, "{name}");
            assert_eq!(write(&path, stamp_of(&path), &undo), Ok(None), "{name}");
        }
        assert!(!read(&path).unwrap().details.lyrics, "{name}");
    }
}

#[test]
fn lyrics_changed_since_are_not_undone() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.flac");
    let done = written(&path, &Lyrics(Some("Mine")));
    written(&path, &Lyrics(Some("Yours")));
    let undo = Undo {
        before: &done.before,
        after: &done.after.marked(),
    };
    assert_eq!(write(&path, stamp_of(&path), &undo), Err(Refusal::Changed));
    assert_eq!(track::read_lyrics(&path).unwrap().as_deref(), Some("Yours"));
}

#[test]
fn the_other_lyrics_of_a_file_stay() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.mp3");
    let frames = |path: &Path| -> Vec<(String, String, String)> {
        let mut file = fs::File::open(path).unwrap();
        let read = MpegFile::read_from(&mut file, parse_options(ParsingMode::BestAttempt));
        read.unwrap()
            .id3v2()
            .unwrap()
            .unsync_text()
            .map(|f| {
                let lang = String::from_utf8(f.language.to_vec()).unwrap();
                (lang, f.description.to_string(), f.content.to_string())
            })
            .collect()
    };
    let mut file = MpegFile::read_from(
        &mut fs::File::open(&path).unwrap(),
        parse_options(ParsingMode::BestAttempt),
    )
    .unwrap();
    for (lang, description, content) in [
        (*b"eng", "Original", "So what"),
        (*b"fra", "Traduction", "Et alors"),
    ] {
        file.id3v2_mut()
            .unwrap()
            .insert(Frame::UnsynchronizedText(UnsynchronizedTextFrame::new(
                TextEncoding::UTF8,
                lang,
                description,
                content,
            )));
    }
    file.save_to_path(&path, WriteOptions::default()).unwrap();
    assert_eq!(
        track::read_lyrics(&path).unwrap().as_deref(),
        Some("So what")
    );

    let kept = |lang: &str, description: &str, content: &str| {
        (lang.to_owned(), description.to_owned(), content.to_owned())
    };
    let translation = kept("fra", "Traduction", "Et alors");
    written(&path, &Lyrics(Some("So what\nSo what")));
    let now = frames(&path);
    assert!(
        now.contains(&kept("eng", "Original", "So what\nSo what")),
        "{now:?}"
    );
    assert!(now.contains(&translation), "{now:?}");
    assert_eq!(now.len(), 2);

    // Taken out: the translation is what is left, and read.
    written(&path, &Lyrics(None));
    assert_eq!(frames(&path), [translation]);
    assert_eq!(
        track::read_lyrics(&path).unwrap().as_deref(),
        Some("Et alors")
    );
}

#[test]
fn a_block_that_holds_no_lyrics_stays_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.mp3");
    let mut id3v1 = Id3v1Tag::new();
    id3v1.set_title("So What".to_owned());
    id3v1.save_to_path(&path, WriteOptions::default()).unwrap();
    written(&path, &Lyrics(Some("So what")));
    assert_eq!(
        track::read_lyrics(&path).unwrap().as_deref(),
        Some("So what")
    );
    let file = lofty::read_from_path(&path).unwrap();
    let id3v1 = file.tag(TagType::Id3v1).unwrap();
    assert_eq!(id3v1.title().as_deref(), Some("So What"));
    assert_eq!(id3v1.item_count(), 1);
}

#[test]
fn the_check_finds_other_lyrics_lost() {
    let dir = tempfile::tempdir().unwrap();
    let path = copy_in(dir.path(), "tone.flac");
    with_tag(&path, |tag| {
        for text in ["So what", "Et alors"] {
            tag.push(TagItem::new(
                ItemKey::Lyrics,
                ItemValue::Text(text.to_owned()),
            ));
        }
    });
    let before = tagged(&path);
    with_tag(&path, |tag| {
        tag.insert_text(ItemKey::Lyrics, "New".to_owned());
    });
    let new = Values([(Key::Lyrics, vec!["New".to_owned()])].into());
    match check(&before, &tagged(&path), &new) {
        Err(Refusal::Failed { message }) => assert!(message.ends_with("the lyrics"), "{message}"),
        other => panic!("{other:?}"),
    }
}

/// What the history says of lyrics is their length, not the whole of them.
#[test]
fn the_journal_marks_lyrics_and_the_history_counts_them() {
    let values = Values(
        [
            (Key::Title, vec!["12:30".to_owned()]),
            (Key::Lyrics, vec!["Été".to_owned()]),
        ]
        .into(),
    );
    let marked = values.marked();
    assert_eq!(marked.0[&Key::Title], ["12:30"]);
    assert!(marked.0[&Key::Lyrics][0].starts_with("3:"), "{marked:?}");
    assert_eq!(marked.0[&Key::Lyrics][0].len(), 18);
    let counted = marked.counted();
    assert_eq!(counted.0[&Key::Title], ["12:30"]);
    assert_eq!(counted.0[&Key::Lyrics], ["3"]);
}
