use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
use std::thread;

use rodio::Source;
use rodio::queue::SourcesQueueOutput;

use super::engine::tests::{Fake, Shelf};
use super::*;
use crate::library::TrackId;
use crate::library::track::tests::{FIXTURES, fixture};

/// Pulls `ms` of sound from the queue, as the sound card would.
fn pull(output: &mut SourcesQueueOutput, ms: u64) {
    let per_ms = u64::from(output.sample_rate().get()) * u64::from(output.channels().get()) / 1000;
    for _ in 0..per_ms * ms {
        output.next();
    }
}

#[test]
fn reads_the_formats_symphonia_decodes() {
    for format in ["MP3", "FLAC", "MP4", "Ogg Vorbis", "WAV", "AIFF"] {
        assert!(reads(format), "{format}");
    }
    for format in ["Opus", "APE", "WavPack", "Musepack", "Speex", "WMA", "AAC"] {
        assert!(!reads(format), "{format}");
    }
}

#[test]
fn a_speaker_plays_each_format_it_reads_one_after_the_other() {
    let (mut speaker, mut output) = Speaker::detached();
    let mut queued = 0;
    let level = Level::new(1.0);
    for (name, format) in FIXTURES {
        let appended = speaker.append(&fixture(name), &level);
        assert_eq!(appended.is_ok(), reads(format), "{name}: {appended:?}");
        queued += usize::from(appended.is_ok());
    }
    assert!(matches!(
        speaker.append(&fixture("gone.mp3"), &level),
        Err(AudioError::Unreadable { .. })
    ));
    assert_eq!(speaker.len(), queued);
    speaker.set_volume(0.5);
    speaker.play();
    pull(&mut output, 300);
    let at = speaker.position();
    assert!(at >= Duration::from_millis(250), "{at:?}");
    // Paused, the position stays (the pause is taken within 5 ms of sound).
    speaker.pause();
    pull(&mut output, 200);
    assert!(speaker.position() - at <= Duration::from_millis(10));
    speaker.play();

    // A seek is taken by the output as it plays. The sound is pulled once
    // the seek is asked only: on a busy machine its thread may start late,
    // and the first track would end before, the seek landing in the next.
    let asked = AtomicBool::new(false);
    thread::scope(|s| {
        let seeking = s.spawn(|| {
            asked.store(true, Ordering::SeqCst);
            speaker.seek(Duration::from_millis(700))
        });
        while !seeking.is_finished() {
            if asked.load(Ordering::SeqCst) {
                pull(&mut output, 5);
            } else {
                thread::yield_now();
            }
        }
        seeking.join().unwrap().unwrap();
    });
    assert!(speaker.position() >= Duration::from_millis(700));
    // The first track ends: the next one plays, without a gap.
    pull(&mut output, 400);
    assert_eq!(speaker.len(), queued - 1);
    assert!(speaker.position() < Duration::from_millis(400));

    // The output lost: a seek no longer waits for it.
    speaker.lost.store(true, Ordering::SeqCst);
    assert!(matches!(
        speaker.seek(Duration::ZERO),
        Err(AudioError::NoOutput { .. })
    ));
}

/// How loud `b` is beside `a`, over the next `ms` of their sound.
fn loudness_ratio(a: &mut SourcesQueueOutput, b: &mut SourcesQueueOutput, ms: u64) -> f32 {
    let per_ms = u64::from(a.sample_rate().get()) * u64::from(a.channels().get()) / 1000;
    let (mut sum_a, mut sum_b) = (0.0, 0.0);
    for _ in 0..per_ms * ms {
        sum_a += a.next().unwrap_or(0.0).abs();
        sum_b += b.next().unwrap_or(0.0).abs();
    }
    sum_b / sum_a
}

#[test]
fn a_track_plays_at_its_gain_changed_as_it_plays() {
    let (wav, _) = FIXTURES
        .iter()
        .find(|(_, format)| *format == "WAV")
        .unwrap();
    let (mut full, mut heard_full) = Speaker::detached();
    let (mut lowered, mut heard_lowered) = Speaker::detached();
    let level = Level::new(0.5);
    full.append(&fixture(wav), &Level::new(1.0)).unwrap();
    lowered.append(&fixture(wav), &level).unwrap();
    full.play();
    lowered.play();
    let ratio = loudness_ratio(&mut heard_full, &mut heard_lowered, 200);
    assert!((ratio - 0.5).abs() < 0.01, "{ratio}");
    // Another setting: heard within a few milliseconds, the track going on.
    level.set(0.25);
    loudness_ratio(&mut heard_full, &mut heard_lowered, 30);
    let ratio = loudness_ratio(&mut heard_full, &mut heard_lowered, 200);
    assert!((ratio - 0.25).abs() < 0.01, "{ratio}");
}

#[test]
fn opens_windows_output_or_says_there_is_none() {
    // A runner of the CI has no sound card; a PC has one. Nothing is played.
    let mut speakers = Speakers::default();
    for _ in 0..2 {
        match speakers.sink() {
            Ok(sink) => assert_eq!(sink.len(), 0),
            Err(error) => assert!(matches!(error, AudioError::NoOutput { .. }), "{error:?}"),
        }
        assert_eq!(speakers.changed(), Change::Same);
        // Lost: opened again.
        if let Some(opened) = &speakers.device {
            opened.lost.store(true, Ordering::SeqCst);
        }
    }
    // Lost just after it was opened: not followed, whether its device is
    // still there or not.
    if let Some(opened) = &speakers.device {
        opened.lost.store(true, Ordering::SeqCst);
        assert_eq!(speakers.changed(), Change::Gone);
        assert!(speakers.device.is_none());
    }
    assert_eq!(speakers.changed(), Change::Same);
    assert_eq!(Speakers::silent().changed(), Change::Same);
}

#[test]
fn tells_a_device_gone_from_windows_moving_to_another() {
    use rodio::cpal::ErrorKind;
    // Errors after which the stream plays on are not a lost output.
    let lost = AtomicBool::new(false);
    for kind in [ErrorKind::Xrun, ErrorKind::RealtimeDenied] {
        raise(&lost, kind);
        assert!(!lost.load(Ordering::SeqCst), "{kind:?}");
    }
    for kind in [
        ErrorKind::StreamInvalidated,
        ErrorKind::DeviceNotAvailable,
        ErrorKind::DeviceChanged,
        ErrorKind::BackendError,
    ] {
        let lost = AtomicBool::new(false);
        raise(&lost, kind);
        assert!(lost.load(Ordering::SeqCst), "{kind:?}");
    }
    assert_eq!(change(true, Duration::from_secs(60)), Change::Moved);
    assert_eq!(change(false, Duration::from_secs(60)), Change::Gone);
    // Lost again just after it was opened: paused, not opened in a loop.
    assert_eq!(change(true, Duration::from_secs(1)), Change::Gone);
    // A device Windows does not know is not there.
    let unknown: rodio::cpal::DeviceId = "wasapi:{none}".parse().unwrap();
    assert!(!still_there(&unknown));
}

#[test]
fn the_sound_is_held_once_the_output_is_lost() {
    let (wav, _) = FIXTURES
        .iter()
        .find(|(_, format)| *format == "WAV")
        .unwrap();
    let (player, queue) = Player::new();
    let lost = Arc::new(AtomicBool::new(false));
    let mut held = Held {
        queue,
        lost: Arc::clone(&lost),
    };
    let mut speaker = Speaker {
        player,
        lost: Arc::clone(&lost),
    };
    speaker.append(&fixture(wav), &Level::new(1.0)).unwrap();
    speaker.play();
    let (channels, rate) = (held.channels(), held.sample_rate());
    assert_eq!(held.total_duration(), None);
    let per_ms = usize::try_from(u64::from(rate.get()) * u64::from(channels.get()) / 1000).unwrap();
    let heard: f32 = held.by_ref().take(per_ms * 100).map(f32::abs).sum();
    assert!(heard > 0.0);
    let at = speaker.position();
    assert!(at >= Duration::from_millis(90), "{at:?}");
    // Lost: silence, and the track waits where it was.
    lost.store(true, Ordering::SeqCst);
    assert!(held.by_ref().take(per_ms * 100).all(|sample| sample == 0.0));
    assert_eq!(speaker.position(), at);
    assert_eq!(held.current_span_len(), held.queue.current_span_len());
}

/// The events heard, for the tests to read.
#[derive(Default)]
struct Heard {
    states: Mutex<Vec<PlayerState>>,
    positions: Mutex<Vec<u64>>,
}

impl PlayerEvents for Arc<Heard> {
    fn state(&self, state: &PlayerState) {
        self.states.lock().unwrap().push(state.clone());
    }
    fn position(&self, position_ms: u64) {
        self.positions.lock().unwrap().push(position_ms);
    }
}

#[test]
fn the_player_moves_on_by_itself_and_tells_the_window() {
    let heard = Arc::new(Heard::default());
    let shelf = Shelf::default();
    let out = Fake::default();
    let engine = Engine::new(out.clone(), shelf.clone(), 1);
    let playback = Playback::start(engine, Arc::clone(&heard), Duration::from_millis(5));
    let state = playback.with(|e| e.play(vec![TrackId(1), TrackId(2)], 0));
    assert!(state.playing);
    assert_eq!(heard.states.lock().unwrap().last(), Some(&state));
    assert_eq!(playback.state(), state);

    // Positions while it plays.
    let wait = |what: &str, done: &dyn Fn() -> bool| {
        for _ in 0..400 {
            if done() {
                return;
            }
            thread::sleep(Duration::from_millis(5));
        }
        panic!("still waiting: {what}");
    };
    wait("a position", &|| {
        !heard.positions.lock().unwrap().is_empty()
    });
    // The track ends: the next one, told.
    out.finish();
    wait("the next track", &|| {
        heard
            .states
            .lock()
            .unwrap()
            .last()
            .and_then(|s| s.current.as_ref())
            .map(|c| c.id)
            == Some(TrackId(2))
    });
    drop(playback);
    let kept = shelf.recall().unwrap();
    assert_eq!(kept.queue.current(), Some(TrackId(2)));
}

#[test]
fn the_window_and_windows_both_hear_the_player() {
    let (window, windows) = (Arc::new(Heard::default()), Arc::new(Heard::default()));
    let both = (Arc::clone(&window), Arc::clone(&windows));
    let state = Engine::new(Fake::default(), Shelf::default(), 1).state();
    both.state(&state);
    both.position(42);
    for heard in [&window, &windows] {
        assert_eq!(*heard.states.lock().unwrap(), std::slice::from_ref(&state));
        assert_eq!(*heard.positions.lock().unwrap(), [42]);
    }
}
