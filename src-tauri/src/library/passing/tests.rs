use super::*;
use crate::library::asf::tests::tagged_wma;
use crate::library::track::tests::{fixture, stamp_of, tagged_copy};

const NOW: i64 = 1_800_000_000_000;

#[test]
fn a_file_gets_an_identifier_below_zero_kept_for_the_launch() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("Chanson.flac");
    tagged_copy("tone.flac", &file, "Avant");
    let other = dir.path().join("Autre.mp3");
    tagged_copy("tone.mp3", &other, "Autre");
    let passing = Passing::new(NOW);

    let id = passing.add(&file).unwrap();
    assert!(Passing::is_passing(id));
    assert!(!Passing::is_passing(TrackId(1)));
    let second = passing.add(&other).unwrap();
    assert_ne!(id, second);
    assert_eq!(passing.path(id).unwrap(), file);

    // The same file again, its tags changed meanwhile: the same track, read
    // again. Windows does not mind the case of a path.
    tagged_copy("tone.flac", &file, "Après");
    let upper = PathBuf::from(file.to_str().unwrap().to_uppercase());
    assert_eq!(passing.add(&upper), Some(id));
    assert_eq!(passing.playable(id).unwrap().title, "Après");

    // Another launch: other identifiers, so the covers' cache never mixes
    // two files.
    let later = Passing::new(NOW + 1000);
    assert_ne!(later.add(&file), Some(id));
    // An identifier of no file of this launch.
    assert_eq!(passing.playable(TrackId(-1)), None);
    assert_eq!(passing.playable(TrackId(5)), None);
    assert_eq!(passing.path(TrackId(5)), None);
    assert_eq!(passing.cover_source(TrackId(5)), None);
    // The ends of an identifier, from the interface (KAN-84).
    for end in [
        TrackId(i64::MIN),
        TrackId(i64::MIN + 1),
        TrackId(-passing.base),
    ] {
        assert_eq!(passing.playable(end), None, "{end:?}");
        assert_eq!(passing.path(end), None, "{end:?}");
    }
    let first = Passing::new(0);
    assert_eq!(first.playable(TrackId(i64::MIN)), None);
}

#[test]
fn what_is_not_an_audio_file_is_not_taken() {
    let dir = tempfile::tempdir().unwrap();
    let text = dir.path().join("notes.txt");
    fs::write(&text, "la").unwrap();
    let folder = dir.path().join("Album.mp3");
    fs::create_dir(&folder).unwrap();
    let passing = Passing::new(NOW);
    assert_eq!(passing.add(&text), None);
    assert_eq!(passing.add(&folder), None);
    assert_eq!(passing.add(&dir.path().join("absent.mp3")), None);
}

#[test]
fn the_player_reads_it_as_a_track_of_the_index() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tone.m4a");
    tagged_copy("tone.m4a", &file, "Titre");
    let wma = dir.path().join("tone.wma");
    tagged_wma(&wma, "WMA");
    let passing = Passing::new(NOW);

    let id = passing.add(&file).unwrap();
    let track = passing.playable(id).unwrap();
    assert_eq!(track.id, id);
    assert_eq!(track.path, file);
    assert_eq!(track.title, "Titre");
    assert_eq!(track.artist.as_deref(), Some("Kanade Test Artist"));
    assert_eq!(track.album.as_deref(), Some("Test Album"));
    assert!(track.has_cover);
    assert!(track.duration_ms.is_some());
    assert!(track.album_key.is_some());
    assert_eq!(track.skip, None);

    // A format the player does not decode: said, for Windows' player.
    let wma = passing.add(&wma).unwrap();
    assert_eq!(passing.playable(wma).unwrap().skip, Some(Skip::Format));

    // Its cover, from its tags; the file gone, the player passes it.
    let cover = passing.cover_source(id).unwrap();
    assert_eq!(cover.id, id.0);
    assert!(cover.present && cover.has_cover);
    assert_eq!(cover.path, file.to_str().unwrap());
    fs::remove_file(&file).unwrap();
    assert_eq!(passing.playable(id).unwrap().skip, Some(Skip::Gone));
    assert!(!passing.cover_source(id).unwrap().present);
}

#[test]
fn a_file_whose_tags_do_not_read_is_played_by_its_name() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("Abîmé.mp3");
    fs::write(&file, b"not really an mp3").unwrap();
    let passing = Passing::new(NOW);
    let id = passing.add(&file).unwrap();
    let track = passing.playable(id).unwrap();
    assert_eq!(track.title, "Abîmé");
    assert_eq!(track.artist, None);
    // MP3, which the player reads: its decoder says what it makes of it.
    assert_eq!(track.skip, None);
}

#[test]
fn a_file_not_read_is_named_as_the_player_names_formats() {
    let stamp = stamp_of(&fixture("tone.mp3"));
    for (name, format) in [
        ("a.m4a", "MP4"),
        ("a.M4B", "MP4"),
        ("a.mp4", "MP4"),
        ("a.ogg", "Ogg Vorbis"),
        ("a.oga", "Ogg Vorbis"),
        ("a.opus", "Opus"),
        ("a.aif", "AIFF"),
        ("a.aiff", "AIFF"),
        ("a.flac", "FLAC"),
        ("a.mp3", "MP3"),
        ("a.wav", "WAV"),
    ] {
        assert_eq!(bare(name.to_owned(), stamp).format, format, "{name}");
    }
    // The player reads each of these as such.
    for format in ["MP4", "Ogg Vorbis", "Opus", "AIFF", "FLAC", "MP3", "WAV"] {
        assert!(audio::reads(format), "{format}");
    }
}

#[test]
fn a_launch_holds_a_bounded_number_of_files() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tone.mp3");
    tagged_copy("tone.mp3", &file, "Un de trop");
    let passing = Passing::new(NOW);
    {
        let mut read = passing.lock();
        let filler = Track::bare("C:\\x.mp3".to_owned(), stamp_of(&file));
        read.tracks = vec![filler; usize::try_from(PER_LAUNCH).unwrap()];
    }
    assert_eq!(passing.add(&file), None);
}
