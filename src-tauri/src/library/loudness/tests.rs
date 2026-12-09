use std::num::NonZero;
use std::path::PathBuf;

use lofty::prelude::*;
use rodio::buffer::SamplesBuffer;

use super::*;
use crate::library::file_job::Work;
use crate::library::fingerprint;
use crate::library::libraries::TooBroad;
use crate::library::scanner::Recorder;
use crate::library::track::tests::{FIXTURES, fixture, tagged_copy};

/// `seconds` of a sine at `hz`, its peak at `amplitude`, the same in each
/// of `channels`.
#[allow(clippy::cast_possible_truncation)] // samples within ±1
fn sine(channels: u16, rate: u32, hz: f64, amplitude: f64, seconds: u32) -> SamplesBuffer {
    let samples: Vec<f32> = (0..rate * seconds)
        .flat_map(|i| {
            let value =
                amplitude * (std::f64::consts::TAU * hz * f64::from(i) / f64::from(rate)).sin();
            std::iter::repeat_n(value as f32, usize::from(channels))
        })
        .collect();
    SamplesBuffer::new(
        NonZero::new(channels).unwrap(),
        NonZero::new(rate).unwrap(),
        samples,
    )
}

/// The tone of the fixtures: 440 Hz, mono, its peak at 8000 of 32768.
fn fixtures_tone() -> SamplesBuffer {
    sine(1, 44_100, 440.0, 8000.0 / 32768.0, 1)
}

fn go_on() -> bool {
    false
}

fn measured(source: SamplesBuffer) -> Measured {
    match loudness_of(source, &go_on) {
        Some(Ok(m)) => m,
        Some(Err(why)) => panic!("not measured: {why:?}"),
        None => panic!("stopped"),
    }
}

/// A 16-bit PCM WAV file of `samples`.
fn wav(path: &Path, channels: u16, rate: u32, samples: &[i16]) {
    let data = u32::try_from(samples.len() * 2).unwrap();
    let mut bytes = Vec::new();
    bytes.extend(b"RIFF");
    bytes.extend((36 + data).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16_u32.to_le_bytes());
    bytes.extend(1_u16.to_le_bytes());
    bytes.extend(channels.to_le_bytes());
    bytes.extend(rate.to_le_bytes());
    bytes.extend((rate * u32::from(channels) * 2).to_le_bytes());
    bytes.extend((channels * 2).to_le_bytes());
    bytes.extend(16_u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend(data.to_le_bytes());
    for sample in samples {
        bytes.extend(sample.to_le_bytes());
    }
    fs::write(path, bytes).unwrap();
}

#[test]
fn measures_as_the_ebu_says() {
    // EBU Tech 3341, case 1: a stereo sine at 1 kHz, its peak at -23 dBFS,
    // reads -23.0 LUFS, within 0.1.
    let m = measured(sine(2, 48_000, 1000.0, 10_f64.powf(-23.0 / 20.0), 20));
    assert!((m.loudness - -23.0).abs() < 0.1, "{}", m.loudness);
    assert!(
        (m.peak - 10_f64.powf(-23.0 / 20.0)).abs() < 0.001,
        "{}",
        m.peak
    );
    // ReplayGain 2.0 brings it up to -18 LUFS: 5 dB.
    let gain = gain_of(&gain_text(m.loudness)).unwrap();
    assert!((gain - 500).abs() <= 10, "{gain}");
    // At 44.1 kHz too.
    let m = measured(sine(2, 44_100, 1000.0, 10_f64.powf(-23.0 / 20.0), 20));
    assert!((m.loudness - -23.0).abs() < 0.1, "{}", m.loudness);
}

#[test]
fn every_format_decoded_measures_the_same_tone() {
    let reference = measured(fixtures_tone());
    for (name, format) in FIXTURES {
        let found = measure(&fixture(name), &go_on).unwrap();
        if !audio::reads(format) {
            // Opus: Symphonia does not decode it, nor is it asked to.
            assert!(found.is_err(), "{name}");
            continue;
        }
        let m = found.unwrap_or_else(|why| panic!("{name}: {why:?}"));
        // The WAV holds the samples themselves. The others lose a little,
        // and the MP3 more: it lasts 0.89 s and starts with its encoder's
        // silence, which weighs on so few blocks of 0.4 s.
        let within = if *format == "WAV" { 0.05 } else { 1.0 };
        assert!(
            (m.loudness - reference.loudness).abs() < within,
            "{name}: {} for {}",
            m.loudness,
            reference.loudness
        );
        // Lossless, the same highest sample; lossy, an encoder overshoots
        // (AAC at its start).
        if matches!(*format, "WAV" | "FLAC") {
            assert!(
                (m.peak - reference.peak).abs() < 0.001,
                "{name}: {}",
                m.peak
            );
        } else {
            assert!((0.2..1.0).contains(&m.peak), "{name}: {}", m.peak);
        }
    }
    // The WAV, sample for sample.
    let wav = measure(&fixture("tone.wav"), &go_on).unwrap().unwrap();
    assert!((wav.peak - 8000.0 / 32768.0).abs() < 0.0001, "{}", wav.peak);
}

#[test]
fn measures_an_mp4_whose_index_comes_last() {
    // ffmpeg's default layout, decoded only by seeking (KAN-98): the same
    // sound as tone.m4a, the same loudness.
    let first = measure(&fixture("tone.m4a"), &go_on).unwrap().unwrap();
    let last = measure(&fixture("tone-moov-last.m4a"), &go_on)
        .unwrap()
        .unwrap_or_else(|why| panic!("{why:?}"));
    assert!((first.loudness - last.loudness).abs() < 1e-9);
    assert!((first.peak - last.peak).abs() < 1e-9);
}

#[test]
fn a_silent_short_damaged_or_missing_file_is_left_with_why() {
    let dir = tempfile::tempdir().unwrap();
    let silent = dir.path().join("silence.wav");
    wav(&silent, 2, 44_100, &vec![0; 2 * 44_100 * 2]);
    let short = dir.path().join("short.wav");
    wav(&short, 1, 44_100, &vec![8000; 4410]);
    let broken = dir.path().join("broken.mp3");
    fs::write(&broken, b"not a sound at all").unwrap();
    let why = |path: &Path| measure(path, &go_on).unwrap().err();
    assert_eq!(why(&silent), Some(Unmeasured::Silent));
    // A tenth of a second: no block of 0.4 s to measure.
    assert_eq!(why(&short), Some(Unmeasured::Silent));
    assert_eq!(why(&broken), Some(Unmeasured::Undecodable));
    assert_eq!(why(&dir.path().join("gone.flac")), Some(Unmeasured::Gone));
}

#[test]
fn stops_between_two_blocks_when_asked() {
    assert!(loudness_of(fixtures_tone(), &|| true).is_none());
}

#[test]
fn reads_the_gains_as_any_program_writes_them() {
    assert_eq!(gain_of("-6.20 dB"), Some(-620));
    assert_eq!(gain_of(" +2.1 dB "), Some(210));
    assert_eq!(gain_of("3,5 db"), Some(350));
    assert_eq!(gain_of("-6.2"), Some(-620));
    assert_eq!(gain_of("0.00 DB"), Some(0));
    for not_a_gain in ["", "dB", "loud", "NaN", "inf", "-120 dB", "-6.20 dé"] {
        assert_eq!(gain_of(not_a_gain), None, "{not_a_gain}");
    }

    // The gains as SQLite cuts them out of the details (JSON) the index keeps.
    let gains = |details: &str| -> (Option<i32>, Option<i32>) {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.query_row(
            &format!("SELECT {TRACK_GAIN_SQL}, {ALBUM_GAIN_SQL} FROM (SELECT ?1 AS details)"),
            [details],
            |r| {
                Ok((
                    gain_after(r.get_ref(0)?.as_str_or_null()?),
                    gain_after(r.get_ref(1)?.as_str_or_null()?),
                ))
            },
        )
        .unwrap()
    };
    assert_eq!(
        gains(r#"{"channels":2,"replayGainTrack":"-6.20 dB","replayGainAlbum":"-5.10 dB"}"#),
        (Some(-620), Some(-510))
    );
    assert_eq!(
        gains(r#"{"replayGainTrack":"+1.00 dB","replayGainTrackPeak":"0.5"}"#),
        (Some(100), None)
    );
    assert_eq!(gains(r#"{"replayGainTrackPeak":"0.5"}"#), (None, None));
    assert_eq!(gains(r#"{"replayGainTrack":"loud"}"#), (None, None));
    assert_eq!(gains("not json"), (None, None));
    // A value too long for the 20 characters cut: no closing quote, no gain.
    assert_eq!(
        gains(r#"{"replayGainTrack":"-6.200000000000000000 dB"}"#),
        (None, None)
    );
    assert_eq!(gain_after(None), None);

    // As the index writes them, a comment of the tags taking the shape of a
    // gain: its quotes escaped, it is no gain.
    let trap = r#""replayGainTrack":"-9.00 dB","replayGainAlbum":"-9.00 dB""#;
    let mut details = crate::library::track::TrackDetails {
        comment: Some(trap.to_owned()),
        ..Default::default()
    };
    assert_eq!(
        gains(&serde_json::to_string(&details).unwrap()),
        (None, None)
    );
    details.replay_gain_track = Some("-6.20 dB".to_owned());
    details.replay_gain_track_peak = Some("0.988525".to_owned());
    details.replay_gain_album = Some("+1.10 dB".to_owned());
    // Accents before it: SQLite counts characters, not bytes.
    details.grouping = Some("Été, à l'aube".to_owned());
    assert_eq!(
        gains(&serde_json::to_string(&details).unwrap()),
        (Some(-620), Some(110))
    );
    // A value holding a quote is cut there: no gain.
    details.replay_gain_track = Some("-6.20\" dB".to_owned());
    assert_eq!(gains(&serde_json::to_string(&details).unwrap()).0, None);
}

#[test]
fn writes_the_gains_as_replay_gain_does() {
    assert_eq!(gain_text(-18.0), "0.00 dB");
    assert_eq!(gain_text(-17.999), "0.00 dB");
    assert_eq!(gain_text(-23.0), "5.00 dB");
    assert_eq!(gain_text(-9.874), "-8.13 dB");
    assert_eq!(peak_text(0.988_525_4), "0.988525");
    assert_eq!(peak_text(1.0), "1.000000");
    // What is written reads back as the same gain.
    assert_eq!(gain_of(&gain_text(-9.874)), Some(-813));
}

#[test]
fn decodes_on_half_the_threads_never_more_than_the_files() {
    assert_eq!(threads(0), 1);
    assert_eq!(threads(1), 1);
    assert!((1..=MAX_THREADS).contains(&threads(10_000)));
}

struct Setup {
    root: PathBuf,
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
        opened.index,
        store::open_writer(&data).unwrap(),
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
    Setup {
        root,
        service,
        _dir: dir,
    }
}

impl Setup {
    fn path(&self, file: &str) -> PathBuf {
        paths::normalize_root(&self.root.join(file)).unwrap()
    }

    fn id(&self, file: &str) -> TrackId {
        self.service
            .index()
            .track_by_path(self.path(file).to_str().unwrap())
            .unwrap()
            .unwrap()
            .id
    }

    /// The fixtures Kanade decodes, as an album; Opus left out.
    fn decoded(&self) -> Vec<TrackId> {
        FIXTURES
            .iter()
            .filter(|(_, format)| audio::reads(format))
            .map(|(file, _)| self.id(file))
            .collect()
    }

    fn album(&self, ids: Vec<TrackId>, redo: bool) -> LoudnessRequest {
        LoudnessRequest {
            groups: vec![LoudnessGroup { ids, album: true }],
            redo,
        }
    }

    fn analyse(&self, request: &LoudnessRequest) -> LoudnessReport {
        self.service.analyse_loudness(request, |_| {}).unwrap()
    }

    /// The ReplayGain items of a file's tags, as lofty reads them.
    fn tags_of(&self, file: &str) -> [Option<String>; 4] {
        let tagged = lofty::read_from_path(self.path(file)).unwrap();
        let tag = tagged.primary_tag().unwrap();
        [
            ItemKey::ReplayGainTrackGain,
            ItemKey::ReplayGainTrackPeak,
            ItemKey::ReplayGainAlbumGain,
            ItemKey::ReplayGainAlbumPeak,
        ]
        .map(|key| tag.get_string(key).map(str::to_owned))
    }
}

/// The files Kanade decodes.
fn decoded_files() -> impl Iterator<Item = &'static str> {
    FIXTURES
        .iter()
        .filter(|(_, format)| audio::reads(format))
        .map(|(file, _)| *file)
}

#[test]
fn writes_the_gains_of_an_album_measured_whole() {
    let s = setup();
    let prints: Vec<_> = decoded_files()
        .map(|f| fingerprint::print(&s.path(f)))
        .collect();
    let mut ids = s.decoded();
    ids.push(s.id("tone.opus"));
    let request = LoudnessRequest {
        groups: vec![
            LoudnessGroup {
                ids: ids.clone(),
                album: true,
            },
            // Not in the index, and the same track twice: once is enough.
            LoudnessGroup {
                ids: vec![TrackId(999_999), ids[0]],
                album: false,
            },
        ],
        redo: false,
    };
    let preview = s.service.loudness_preview(&request).unwrap();
    assert_eq!(
        (preview.albums, preview.singles, preview.files, preview.done),
        (1, 0, 5, 0)
    );
    assert!(preview.duration_ms > 4_000, "{}", preview.duration_ms);
    let left: Vec<_> = preview
        .left
        .left
        .iter()
        .map(|l| (l.name.as_str(), l.why.clone()))
        .collect();
    assert_eq!(
        left,
        vec![
            ("tone.opus", Unmeasured::Unsupported),
            ("", Unmeasured::Gone)
        ]
    );

    let mut heard = Vec::new();
    let report = s
        .service
        .analyse_loudness(&request, |p| heard.push(p))
        .unwrap();
    assert_eq!(
        (
            report.written,
            report.unchanged,
            report.done,
            report.cancelled
        ),
        (5, 0, 0, false)
    );
    assert_eq!(report.left.left.len(), 2);
    assert_eq!(heard.first(), Some(&LoudnessProgress { done: 0, total: 5 }));
    assert_eq!(heard.last(), Some(&LoudnessProgress { done: 5, total: 5 }));

    // Each file has its own gain and the album's, the same for all.
    let album = s.tags_of("tone.flac")[2].clone().unwrap();
    for (file, print) in decoded_files().zip(&prints) {
        let [gain, peak, album_gain, album_peak] = s.tags_of(file);
        let gain = gain.unwrap_or_else(|| panic!("{file}: no gain"));
        assert!(gain_of(&gain).is_some(), "{file}: {gain}");
        assert!(peak.unwrap().parse::<f64>().unwrap() > 0.2, "{file}");
        assert_eq!(album_gain.as_ref(), Some(&album), "{file}");
        assert!(album_peak.is_some(), "{file}");
        // The sound itself is untouched.
        assert_eq!(fingerprint::print(&s.path(file)), *print, "{file}");
        // The index has them, and the list shows them.
        // The id first: the index is not locked twice at once.
        let id = s.id(file);
        let indexed = s.service.index().track(id).unwrap().unwrap();
        assert_eq!(
            indexed.track.details.replay_gain_album.as_ref(),
            Some(&album)
        );
        assert_eq!(
            indexed.track.details.replay_gain_track.as_ref(),
            Some(&gain)
        );
        // The built-in player plays it at its gain (KAN-63).
        let playable = s.service.playable(id).unwrap().unwrap();
        let in_db =
            |text: &str| gain_of(text).map(|h| f32::from(i16::try_from(h).unwrap()) / 100.0);
        assert_eq!(playable.gain.track, in_db(&gain), "{file}");
        assert_eq!(playable.gain.album, in_db(&album), "{file}");
        assert!(playable.gain.track_peak.is_some() && playable.gain.album_peak.is_some());
        assert!(playable.album_key.is_some(), "{file}");
    }
    let rows = s.service.index().track_rows().unwrap();
    let flac = s.id("tone.flac").0;
    let row = rows.iter().find(|r| r.0 == flac).unwrap();
    assert_eq!(
        (row.28, row.29),
        (
            gain_of(&s.tags_of("tone.flac")[0].clone().unwrap()),
            gain_of(&album)
        )
    );
    let opus = s.id("tone.opus").0;
    let row = rows.iter().find(|r| r.0 == opus).unwrap();
    assert_eq!((row.28, row.29), (None, None));

    // Again: the album has its gains, nothing is measured.
    let again = s.service.loudness_preview(&request).unwrap();
    assert_eq!((again.files, again.done), (0, 5));
    let report = s.analyse(&request);
    assert_eq!((report.written, report.done), (0, 5));
    // Measured again on demand: the same values, the files left as they are.
    let report = s.analyse(&s.album(s.decoded(), true));
    assert_eq!((report.written, report.unchanged, report.done), (0, 5, 0));

    // « Annuler la dernière modification des tags » takes them back out.
    let undone = s.service.undo_tags(|_| {}).unwrap();
    assert_eq!(undone.written, 5);
    for file in decoded_files() {
        assert_eq!(s.tags_of(file), [None, None, None, None], "{file}");
    }
    let mp3 = s.id("tone.mp3");
    let indexed = s.service.index().track(mp3).unwrap().unwrap();
    assert_eq!(indexed.track.details.replay_gain_track, None);
}

#[test]
fn a_track_without_an_album_gets_its_own_gain_only() {
    let s = setup();
    let request = LoudnessRequest {
        groups: vec![LoudnessGroup {
            ids: vec![s.id("tone.ogg")],
            album: false,
        }],
        redo: false,
    };
    let preview = s.service.loudness_preview(&request).unwrap();
    assert_eq!((preview.albums, preview.singles, preview.files), (0, 1, 1));
    assert_eq!(s.analyse(&request).written, 1);
    let [gain, peak, album_gain, album_peak] = s.tags_of("tone.ogg");
    assert!(gain.is_some() && peak.is_some());
    assert_eq!((album_gain, album_peak), (None, None));
    // As a track alone, it is done; in an album, the album's gain lacks.
    assert_eq!(s.service.loudness_preview(&request).unwrap().done, 1);
    let album = s.album(vec![s.id("tone.ogg")], false);
    assert_eq!(s.service.loudness_preview(&album).unwrap().files, 1);
}

#[test]
fn stopped_it_writes_nothing_more() {
    let s = setup();
    let report = s
        .service
        .analyse_loudness(&s.album(s.decoded(), false), |_| {
            s.service.cancel_loudness();
        })
        .unwrap();
    assert!(report.cancelled);
    assert_eq!(report.written, 0);
    for file in decoded_files() {
        assert_eq!(s.tags_of(file)[0], None, "{file}");
    }
    // Nothing written: nothing to undo.
    assert!(s.service.last_tag_change().unwrap().is_none());
}

#[test]
fn a_file_it_cannot_write_is_left_and_the_others_written() {
    let s = setup();
    let locked = s.path("tone.flac");
    let mut permissions = fs::metadata(&locked).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&locked, permissions.clone()).unwrap();
    let report = s.analyse(&s.album(s.decoded(), false));
    // Set back, so the folder can be removed.
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    fs::set_permissions(&locked, permissions).unwrap();
    assert_eq!(report.written, 4);
    assert_eq!(
        report.left.left,
        vec![LoudnessLeft {
            id: s.id("tone.flac"),
            name: "tone.flac".to_owned(),
            why: Unmeasured::Refused {
                refusal: Refusal::ReadOnly
            },
        }]
    );
}

#[test]
fn one_change_of_the_files_at_a_time() {
    let s = setup();
    let _tags = s.service.files().start(Work::Tags).unwrap();
    assert_eq!(
        s.service
            .analyse_loudness(&s.album(s.decoded(), false), |_| {})
            .err(),
        Some(LibraryError::TagsBusy)
    );
}
