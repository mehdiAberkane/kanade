use std::f64::consts::TAU;
use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
use std::thread;

use rodio::Source;

use super::engine::tests::{Fake, Shelf};
use super::fade::FADE;
use super::*;
use crate::library::TrackId;
use crate::library::track::tests::{FIXTURES, fixture};

/// Samples in a millisecond of `output`'s sound.
fn per_ms(output: &impl Source) -> u64 {
    u64::from(output.sample_rate().get()) * u64::from(output.channels().get()) / 1000
}

/// Pulls `ms` of sound from the queue, as the sound card would: how loud it
/// was, the sum of its samples' sizes.
fn pull(output: &mut impl Source, ms: u64) -> f32 {
    let mut heard = 0.0;
    for _ in 0..per_ms(output) * ms {
        heard += output.next().unwrap_or(0.0).abs();
    }
    heard
}

/// Seeks `speaker` to `ms` while its sound is pulled, as the output would.
/// The sound is pulled once the seek is asked only: on a busy machine its
/// thread may start late, and the track would end before.
fn seek_while_pulled(speaker: &Speaker, output: &mut impl Source, ms: u64) {
    let asked = AtomicBool::new(false);
    thread::scope(|s| {
        let seeking = s.spawn(|| {
            asked.store(true, Ordering::SeqCst);
            speaker.seek(Duration::from_millis(ms))
        });
        while !seeking.is_finished() {
            if asked.load(Ordering::SeqCst) {
                pull(output, 5);
            } else {
                thread::yield_now();
            }
        }
        seeking.join().unwrap().unwrap();
    });
}

#[test]
fn reads_the_formats_symphonia_decodes() {
    for format in ["MP3", "FLAC", "MP4", "Ogg Vorbis", "WAV", "AIFF"] {
        assert!(reads(format), "{format}");
    }
    for format in ["APE", "WavPack", "Musepack", "Speex", "WMA", "AAC"] {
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
    // Paused, the position stays once the sound faded out (KAN-76).
    speaker.pause();
    pull(&mut output, ms(FADE) + 10);
    let faded = speaker.position();
    pull(&mut output, 200);
    assert_eq!(speaker.position(), faded);
    speaker.play();

    // A seek is taken by the output as it plays, and the first track would
    // end before it if it waited, the seek landing in the next.
    seek_while_pulled(&speaker, &mut output, 700);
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

/// KAN-99: an MP3 in a WAV, or behind a damaged tag, plays as another, and
/// goes where it is asked to.
#[test]
fn a_speaker_plays_an_mp3_symphonia_does_not_find() {
    let dir = tempfile::tempdir().unwrap();
    for (name, bytes, cut) in crate::library::sound::tests::hidden_mp3s() {
        let path = dir.path().join(name);
        std::fs::write(&path, bytes).unwrap();
        let (mut speaker, mut output) = Speaker::detached();
        speaker
            .append(&path, &Level::new(1.0))
            .unwrap_or_else(|why| panic!("{name}: {why:?}"));
        speaker.play();
        assert!(pull(&mut output, 200) > 100.0, "{name}");
        let to = if cut { 300 } else { 600 };
        seek_while_pulled(&speaker, &mut output, to);
        assert!(speaker.position() >= Duration::from_millis(to), "{name}");
        assert!(pull(&mut output, 100) > 50.0, "{name}");
    }
}

/// KAN-101: an Opus, which Symphonia does not decode, plays as another, and
/// goes where it is asked to.
#[test]
fn a_speaker_plays_an_opus() {
    let (mut speaker, mut output) = Speaker::detached();
    let path = fixture("tone.opus");
    speaker.append(&path, &Level::new(1.0)).unwrap();
    speaker.play();
    assert!(pull(&mut output, 200) > 100.0);
    seek_while_pulled(&speaker, &mut output, 600);
    assert!(speaker.position() >= Duration::from_millis(600));
    assert!(pull(&mut output, 100) > 50.0);
}

/// How loud `b` is beside `a`, over the next `ms` of their sound.
fn loudness_ratio(a: &mut impl Source, b: &mut impl Source, ms: u64) -> f32 {
    let (mut sum_a, mut sum_b) = (0.0, 0.0);
    for _ in 0..per_ms(a) * ms {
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
    let lost = Arc::new(AtomicBool::new(false));
    let (mut speaker, mut held) = Speaker::new(Arc::clone(&lost), Arc::default(), Arc::default());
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
    assert_eq!(held.current_span_len(), held.sound.current_span_len());
}

/// The duration in whole milliseconds.
fn ms(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap()
}

#[test]
fn a_pause_fades_out_and_play_fades_in_where_it_stopped() {
    let (wav, _) = FIXTURES
        .iter()
        .find(|(_, format)| *format == "WAV")
        .unwrap();
    let (mut speaker, mut held) = Speaker::detached();
    // Two tracks: the second one is still queued when the first one ends.
    for _ in 0..2 {
        speaker.append(&fixture(wav), &Level::new(1.0)).unwrap();
    }
    speaker.play();
    // From its start, at full volume at once.
    let full = pull(&mut held, 50);
    assert!(full > 0.0);
    pull(&mut held, 50);

    speaker.pause();
    let start = pull(&mut held, 50);
    pull(&mut held, ms(FADE) - 100);
    let end = pull(&mut held, 50);
    assert!(start > end * 4.0, "{start} then {end}");
    assert!(end > 0.0);
    // Faded out (a few more milliseconds: `pull` rounds a rate of 44.1 kHz
    // down), then silence, the track waiting where the fade ended.
    pull(&mut held, 10);
    let at = speaker.position();
    assert!(
        at >= Duration::from_millis(100) + FADE - Duration::from_millis(10),
        "{at:?}"
    );
    assert!(pull(&mut held, 300) == 0.0);
    assert_eq!(speaker.position(), at);

    // Played on: faded in, from there.
    speaker.play();
    let soft = pull(&mut held, 50);
    pull(&mut held, ms(FADE) - 50);
    let loud = pull(&mut held, 50);
    assert!(soft > 0.0 && loud > soft * 4.0, "{soft} then {loud}");
    let on = speaker.position();
    assert!(
        on - at >= FADE + Duration::from_millis(40),
        "{at:?} then {on:?}"
    );

    // A seek while it is held goes through: rodio's player paused for it.
    speaker.pause();
    pull(&mut held, ms(FADE) + 10);
    seek_while_pulled(&speaker, &mut held, 100);
    assert!(speaker.position() >= Duration::from_millis(100));
    assert!(pull(&mut held, 50) == 0.0);
    speaker.play();
    assert!(pull(&mut held, ms(FADE)) > 0.0);

    // A speaker dropped while held: its sound ends, and leaves the output.
    speaker.pause();
    pull(&mut held, ms(FADE) + 10);
    drop(speaker);
    let most = usize::try_from(per_ms(&held) * 100).unwrap();
    let left = held.by_ref().take(most).count();
    assert!(left < most, "{left}");
    assert_eq!(held.next(), None);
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

/// A slider dragged, ↑ held: dozens of states a second, of a queue of
/// 100,000 tracks played from a list. The queue is written once, the rest
/// once a second at most, and what was last is what is kept (KAN-87).
#[test]
fn a_queue_is_written_once_however_often_the_volume_changes() {
    let shelf = Shelf::default();
    let engine = Engine::new(Fake::default(), shelf.clone(), 1);
    // No tick in the test's time; what is kept, once a minute at most.
    let playback = Playback::keeping(
        engine,
        Arc::new(Heard::default()),
        Duration::from_secs(3_600),
        Duration::from_secs(60),
    );
    let ids: Vec<TrackId> = (1..=100_000).map(TrackId).collect();
    playback.with(|e| e.play(ids, 0));
    for step in 1..=50u8 {
        playback.with(|e| e.set_volume(f32::from(step) / 50.0));
    }
    // Kanade closes: what was last is written then.
    drop(playback);
    assert_eq!(shelf.queues_kept.load(Ordering::SeqCst), 1);
    let kept = shelf.recall().unwrap();
    assert_eq!(kept.queue.tracks().len(), 100_000);
    assert_eq!(kept.queue.current(), Some(TrackId(1)));
    assert_eq!(kept.moment.volume, 1.0);
}

/// The interface has the same list, for the check of the Santé page that
/// counts the tracks the player passes over (KAN-102).
#[test]
fn the_interface_knows_the_formats_the_player_reads() {
    let interface = include_str!("../../../src/lib/search.ts");
    let name = "PLAYED_FORMATS = [";
    let start = interface.find(name).unwrap() + name.len();
    let list = &interface[start..start + interface[start..].find(']').unwrap()];
    let theirs: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
    assert_eq!(theirs, READ);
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

/// The fake library, with more tracks for an endless queue.
#[derive(Clone)]
struct Endless(Shelf, Arc<Mutex<Vec<(TrackId, usize)>>>);

impl Library for Endless {
    fn playable(&self, id: TrackId) -> Option<Playable> {
        self.0.playable(id)
    }
    fn remember(&self, moment: &Moment, queue: Option<&Queue>) {
        self.0.remember(moment, queue);
    }
    fn recall(&self) -> Option<Memory> {
        self.0.recall()
    }
    fn more_like(&self, last: TrackId, queued: &[TrackId]) -> Vec<TrackId> {
        self.1.lock().unwrap().push((last, queued.len()));
        vec![TrackId(8), TrackId(9)]
    }
}

/// KAN-95: an endless queue that runs out goes on by itself, the window
/// told, what it added kept.
#[test]
fn an_endless_queue_is_filled_while_it_plays() {
    // A library that has none to give: the queue ends as before.
    assert!(Shelf::default().more_like(TrackId(1), &[]).is_empty());

    let heard = Arc::new(Heard::default());
    let library = Endless(Shelf::default(), Arc::default());
    let engine = Engine::new(Fake::default(), library.clone(), 1);
    let playback = Playback::start(engine, Arc::clone(&heard), Duration::from_millis(5));
    playback.with(|e| {
        e.set_endless(true);
        e.play(vec![TrackId(1), TrackId(2), TrackId(3)], 0);
    });
    let filled = [1, 2, 3, 8, 9].map(TrackId);
    let done = || {
        let last = heard.states.lock().unwrap().last().cloned();
        last.is_some_and(|state| state.queue_length == filled.len())
    };
    for _ in 0..400 {
        if done() {
            break;
        }
        thread::sleep(Duration::from_millis(5));
    }
    assert!(done());
    assert_eq!(playback.read(|e| e.queue().to_vec()), filled);
    assert_eq!(*library.1.lock().unwrap(), [(TrackId(3), 3)]);
    drop(playback);
    let kept = library.recall().unwrap();
    assert_eq!(kept.queue.tracks(), filled);
    assert!(kept.moment.endless);
}

/// KAN-134: a CD's sound on an output at 48 kHz, as most are. rodio
/// converted it piece by piece, and each joint was a click.
#[test]
#[allow(clippy::cast_possible_truncation, reason = "sines, within their range")]
fn a_track_at_another_rate_than_the_output_has_no_crackle() {
    let sine = |n: u16| ((TAU * 440.0 * f64::from(n) / 44_100.0).sin() * 16_000.0) as i16;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("sine.wav");
    let sound: Vec<i16> = (0..44_100).map(sine).collect();
    crate::library::loudness::tests::wav(&path, 1, 44_100, &sound);

    let (mut speaker, held) = Speaker::detached();
    speaker.append(&path, &Level::new(1.0)).unwrap();
    speaker.play();
    let (channels, rate) = (2.try_into().unwrap(), 48_000.try_into().unwrap());
    let (mixer, output) = rodio::mixer::mixer(channels, rate);
    plug(&mixer, held, channels, rate);

    // The left of each frame, from the first that is not silent.
    let heard: Vec<f32> = output
        .step_by(2)
        .skip_while(|s| *s == 0.0)
        .take(47_000)
        .collect();
    // A sine goes on as its last two samples say: what does not is a click.
    let turn = (2.0 * (TAU * 440.0 / 48_000.0).cos()) as f32;
    let click = heard[500..]
        .windows(3)
        .map(|s| (turn * s[1] - s[0] - s[2]).abs())
        .fold(0.0, f32::max);
    assert!(click < 0.000_1, "{click}");
}
