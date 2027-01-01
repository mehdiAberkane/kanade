use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

use super::*;
use crate::audio::gain::{Mode, Source, album_key};

/// How a sink of the fake output fades (KAN-92).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Faded {
    /// Blended in over this long.
    In(Duration),
    /// Blended out for good over this long.
    Out(Duration),
    /// Let out for good, as a pause fades.
    LetOut,
}

/// A sink of the fake output, alive: the paths it queued, where the first is.
#[derive(Debug, Default)]
struct Queued {
    id: usize,
    queued: Vec<PathBuf>,
    /// The gain each track queued plays with.
    levels: Vec<Level>,
    position: Duration,
    faded: Option<Faded>,
}

impl Queued {
    fn leaving(&self) -> bool {
        matches!(self.faded, Some(Faded::Out(_) | Faded::LetOut))
    }
}

/// A file opened apart while the disk sleeps: where to answer, and what.
type Held = (
    std::sync::mpsc::Sender<Result<PathBuf, AudioError>>,
    Result<PathBuf, AudioError>,
);

/// What the fake output holds. Its sinks alive, oldest first: the current
/// one is the first not fading out for good (one opened after it is the
/// next track, ready to blend in).
#[derive(Debug, Default)]
struct Sound {
    alive: Vec<Queued>,
    /// As the current sink last left them.
    paused: bool,
    /// Times a sink was played.
    plays: usize,
    volume: f32,
    /// Paths that do not decode.
    broken: Vec<PathBuf>,
    /// Sinks opened.
    sinks: usize,
    no_output: bool,
    /// What becomes of the output at the next tick.
    change: Option<Change>,
    /// The equalizer last set.
    equalizer: Option<Equalizer>,
    /// A disk asleep: the files opened apart wait until `wake` (KAN-87).
    asleep: bool,
    /// The files opened apart while the disk was asleep, not answered yet.
    held: Vec<Held>,
    /// Files opened, apart or not.
    opened: Vec<PathBuf>,
}

impl Sound {
    fn current(&mut self) -> Option<&mut Queued> {
        self.alive.iter_mut().find(|queued| !queued.leaving())
    }

    fn current_id(&self) -> Option<usize> {
        self.alive
            .iter()
            .find(|queued| !queued.leaving())
            .map(|queued| queued.id)
    }

    fn of(&mut self, id: usize) -> &mut Queued {
        self.alive
            .iter_mut()
            .find(|queued| queued.id == id)
            .expect("a sink alive")
    }
}

#[derive(Clone, Default)]
pub(crate) struct Fake(Arc<Mutex<Sound>>);

/// A sink of the fake output: dropped, its queue goes.
pub(crate) struct FakeSink(Fake, usize);

impl Drop for FakeSink {
    fn drop(&mut self) {
        self.0.sound().alive.retain(|queued| queued.id != self.1);
    }
}

impl Fake {
    fn sound(&self) -> std::sync::MutexGuard<'_, Sound> {
        self.0.lock().unwrap()
    }

    /// The disk falls asleep: a file opened apart waits until `wake`.
    fn sleep(&self) {
        self.sound().asleep = true;
    }

    /// The disk wakes up: the files opened apart are answered.
    fn wake(&self) {
        let mut sound = self.sound();
        sound.asleep = false;
        for (sent, opened) in sound.held.drain(..) {
            let _ = sent.send(opened);
        }
    }

    /// The names of the files opened, in order.
    fn opened(&self) -> Vec<String> {
        names(&self.sound().opened)
    }

    /// The track playing ends.
    pub(crate) fn finish(&self) {
        let mut sound = self.sound();
        if let Some(current) = sound.current() {
            current.queued.remove(0);
            current.levels.remove(0);
            current.position = Duration::ZERO;
        }
    }

    /// The gain of each track queued, in dB.
    fn gains(&self) -> Vec<f32> {
        self.sound().current().map_or_else(Vec::new, |current| {
            current
                .levels
                .iter()
                .map(|level| (20.0 * level.get().log10() * 100.0).round() / 100.0)
                .collect()
        })
    }

    fn at(&self, ms: u64) {
        self.set_position(Duration::from_millis(ms));
    }

    fn set_position(&self, at: Duration) {
        if let Some(current) = self.sound().current() {
            current.position = at;
        }
    }

    fn len(&self) -> usize {
        self.sound()
            .current()
            .map_or(0, |current| current.queued.len())
    }

    fn position(&self) -> Duration {
        self.sound()
            .current()
            .map_or(Duration::ZERO, |current| current.position)
    }

    fn paused(&self) -> bool {
        self.sound().paused
    }

    fn plays(&self) -> usize {
        self.sound().plays
    }

    fn volume(&self) -> f32 {
        self.sound().volume
    }

    fn sinks(&self) -> usize {
        self.sound().sinks
    }

    /// The file names queued in the current sink.
    pub(crate) fn queued(&self) -> Vec<String> {
        self.sound()
            .current()
            .map_or_else(Vec::new, |current| names(&current.queued))
    }

    /// The sinks after the current one, not fading out: the next track
    /// ready to blend in, and how it fades.
    fn ready(&self) -> Vec<(Vec<String>, Option<Faded>)> {
        let sound = self.sound();
        let current = sound.current_id();
        sound
            .alive
            .iter()
            .filter(|queued| !queued.leaving() && Some(queued.id) != current)
            .map(|queued| (names(&queued.queued), queued.faded))
            .collect()
    }

    /// The sinks fading out for good: what they queued, and how they fade.
    fn leaving(&self) -> Vec<(Vec<String>, Faded)> {
        self.sound()
            .alive
            .iter()
            .filter_map(|queued| Some((names(&queued.queued), queued.faded?)))
            .filter(|(_, faded)| !matches!(faded, Faded::In(_)))
            .collect()
    }

    /// The tracks of the sinks fading out end.
    fn finish_leaving(&self) {
        for queued in &mut self.sound().alive {
            if queued.leaving() {
                queued.queued.clear();
            }
        }
    }

    /// How the current sink came in.
    fn faded(&self) -> Option<Faded> {
        self.sound().current().and_then(|current| current.faded)
    }

    fn equalizer(&self) -> Option<Equalizer> {
        self.sound().equalizer
    }
}

fn names(paths: &[PathBuf]) -> Vec<String> {
    paths
        .iter()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
        .collect()
}

impl Output for Fake {
    type Sink = FakeSink;
    type Sound = PathBuf;
    fn open(&self, path: &Path) -> Result<PathBuf, AudioError> {
        let mut sound = self.sound();
        sound.opened.push(path.to_path_buf());
        if sound.broken.iter().any(|b| b == path) {
            return Err(AudioError::Unreadable {
                message: "bad data".into(),
            });
        }
        Ok(path.to_path_buf())
    }
    fn open_apart(&self, path: PathBuf) -> Opening<PathBuf> {
        let (sent, opening) = std::sync::mpsc::channel();
        let opened = self.open(&path);
        let mut sound = self.sound();
        if sound.asleep {
            sound.held.push((sent, opened));
        } else {
            let _ = sent.send(opened);
        }
        opening
    }
    fn sink(&mut self) -> Result<FakeSink, AudioError> {
        let mut sound = self.sound();
        if sound.no_output {
            return Err(AudioError::NoOutput {
                message: "no device".into(),
            });
        }
        sound.sinks += 1;
        let id = sound.sinks;
        sound.alive.push(Queued {
            id,
            ..Queued::default()
        });
        drop(sound);
        Ok(FakeSink(self.clone(), id))
    }
    fn changed(&mut self) -> Change {
        self.sound().change.take().unwrap_or(Change::Same)
    }
    fn equalize(&mut self, equalizer: &Equalizer) {
        self.sound().equalizer = Some(*equalizer);
    }
}

impl FakeSink {
    /// `change` on the fake's state, if this sink is the current one.
    fn as_current(&self, change: impl FnOnce(&mut Sound)) {
        let mut sound = self.0.sound();
        if sound.current_id() == Some(self.1) {
            change(&mut sound);
        }
    }
}

impl Sink for FakeSink {
    type Sound = PathBuf;
    fn queue(&mut self, sound: PathBuf, level: &Level) {
        let mut fake = self.0.sound();
        let queued = fake.of(self.1);
        queued.queued.push(sound);
        queued.levels.push(level.clone());
    }
    fn play(&self) {
        self.as_current(|sound| {
            sound.paused = false;
            sound.plays += 1;
        });
    }
    fn pause(&self) {
        self.as_current(|sound| sound.paused = true);
    }
    fn blend_in(&self, over: Duration) {
        self.0.sound().of(self.1).faded = Some(Faded::In(over));
        self.play();
    }
    fn blend_out(&self, over: Duration) {
        self.0.sound().of(self.1).faded = Some(Faded::Out(over));
    }
    fn let_out(&self) {
        self.0.sound().of(self.1).faded = Some(Faded::LetOut);
    }
    fn seek(&self, to: Duration) -> Result<(), AudioError> {
        self.0.sound().of(self.1).position = to;
        Ok(())
    }
    fn position(&self) -> Duration {
        self.0.sound().of(self.1).position
    }
    fn len(&self) -> usize {
        self.0.sound().of(self.1).queued.len()
    }
    fn set_volume(&self, volume: f32) {
        self.as_current(|sound| sound.volume = volume);
    }
}

/// Tracks 1 to 9, three minutes each; some gone or in a format not read,
/// some of an album, some with ReplayGain.
#[derive(Clone, Default)]
pub(crate) struct Shelf {
    skip: HashMap<i64, Skip>,
    albums: HashMap<i64, &'static str>,
    /// Track and album gains, as the tags write them.
    gains: HashMap<i64, (&'static str, &'static str)>,
    /// Disc and track numbers (KAN-92).
    numbers: HashMap<i64, (Option<u32>, Option<u32>)>,
    /// Lengths other than three minutes, in ms; None for unknown.
    lengths: HashMap<i64, Option<u64>>,
    kept: Arc<Mutex<Option<Memory>>>,
    /// Times a queue was written (KAN-87).
    pub(crate) queues_kept: Arc<std::sync::atomic::AtomicUsize>,
}

impl Library for Shelf {
    fn playable(&self, id: TrackId) -> Option<Playable> {
        let album = self.albums.get(&id.0).copied();
        let gains = self.gains.get(&id.0);
        (1..=9).contains(&id.0).then(|| Playable {
            path: PathBuf::from(format!("{}.flac", id.0)),
            id,
            title: format!("Track {}", id.0),
            artist: Some("Artist".into()),
            album: album.map(String::from),
            duration_ms: self.lengths.get(&id.0).copied().unwrap_or(Some(180_000)),
            has_cover: false,
            skip: self.skip.get(&id.0).copied(),
            unreadable: false,
            gain: Tags::read(gains.map(|g| g.0), None, gains.map(|g| g.1), None),
            album_key: album_key(album, Some("Artist")),
            disc: self.numbers.get(&id.0).and_then(|n| n.0),
            number: self.numbers.get(&id.0).and_then(|n| n.1),
        })
    }
    fn remember(&self, moment: &Moment, queue: Option<&Queue>) {
        let mut kept = self.kept.lock().unwrap();
        let memory = kept.get_or_insert_with(Memory::default);
        memory.moment = moment.clone();
        if let Some(queue) = queue {
            memory.queue = queue.clone();
            self.queues_kept
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
    }
    fn recall(&self) -> Option<Memory> {
        let memory = self.kept.lock().unwrap().clone()?;
        Some(Memory::of(memory.queue, memory.moment))
    }
}

fn ids(list: &[i64]) -> Vec<TrackId> {
    list.iter().copied().map(TrackId).collect()
}

/// What `e` has kept in its library, as its keeper would.
fn remember(e: &mut Engine<Fake, Shelf>) {
    let keep = e.keep();
    e.library().remember(&keep.moment, keep.queue.as_ref());
}

/// An engine whose tracks follow each other gapless, as before the
/// crossfade (KAN-92): `blending` has it.
fn engine(shelf: Shelf) -> (Engine<Fake, Shelf>, Fake) {
    let (mut e, fake) = blending(shelf);
    e.set_crossfade(Crossfade {
        seconds: 0.0,
        albums_gapless: true,
    });
    (e, fake)
}

/// An engine with the crossfade of a new install: two seconds.
fn blending(shelf: Shelf) -> (Engine<Fake, Shelf>, Fake) {
    let fake = Fake::default();
    (Engine::new(fake.clone(), shelf, 1), fake)
}

fn current(e: &Engine<Fake, Shelf>) -> Option<i64> {
    e.state().current.map(|c| c.id.0)
}

#[test]
fn plays_a_track_then_the_next_without_a_gap() {
    let (mut e, out) = engine(Shelf::default());
    assert_eq!(e.state().current, None);
    e.play(ids(&[1, 2, 3]), 1);
    assert_eq!(current(&e), Some(2));
    assert!(e.playing());
    assert_eq!(out.queued(), ["2.flac"]);
    assert!(!out.paused());

    // Far from the end: nothing added. Near it: the next one follows.
    out.at(60_000);
    assert!(!e.tick());
    assert_eq!(out.queued(), ["2.flac"]);
    out.at(176_000);
    assert!(!e.tick());
    assert_eq!(out.queued(), ["2.flac", "3.flac"]);
    // Added once only.
    e.tick();
    assert_eq!(out.len(), 2);

    out.finish();
    assert!(e.tick());
    assert_eq!(current(&e), Some(3));
    assert_eq!(out.queued(), ["3.flac"]);
    assert_eq!(e.state().at, Some(2));

    // The end of the queue: paused at the start of the last track.
    out.finish();
    assert!(e.tick());
    assert!(!e.playing());
    assert_eq!(current(&e), Some(3));
    assert_eq!(e.position(), Duration::ZERO);
    // Play again: the last track from its start.
    e.toggle();
    assert!(e.playing());
    assert_eq!(out.queued(), ["3.flac"]);
}

/// The next track's file is opened on a thread of its own (KAN-87): a disk
/// asleep holds neither the tick nor a command. The track is queued once
/// its file is open, and not opened again when it plays.
#[test]
fn the_next_track_is_opened_apart_and_waits_for_no_one() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2, 3]), 0);
    out.sleep();
    out.at(176_000);
    assert!(!e.tick());
    assert_eq!(out.queued(), ["1.flac"], "not queued while the disk sleeps");
    // Meanwhile the commands answer, and the file is not asked twice.
    e.set_volume(0.5);
    assert_eq!(out.volume(), 0.5);
    out.at(177_000);
    e.tick();
    assert_eq!(out.opened(), ["1.flac", "2.flac"]);
    out.wake();
    e.tick();
    assert_eq!(out.queued(), ["1.flac", "2.flac"]);
    out.finish();
    assert!(e.tick());
    assert_eq!(current(&e), Some(2));
    assert_eq!(out.opened(), ["1.flac", "2.flac"]);

    // The track ends before its next one's file is open: that one is
    // waited for then, still not opened twice.
    out.sleep();
    out.at(176_000);
    e.tick();
    out.finish();
    let waking = out.clone();
    let woken = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(50));
        waking.wake();
    });
    assert!(e.tick());
    woken.join().unwrap();
    assert_eq!(current(&e), Some(3));
    assert_eq!(out.queued(), ["3.flac"]);
    assert_eq!(out.opened(), ["1.flac", "2.flac", "3.flac"]);
}

/// A next track whose file does not open is skipped when its turn comes,
/// as a track that does not decode.
#[test]
fn a_next_track_that_does_not_open_is_skipped_at_its_turn() {
    let (mut e, out) = engine(Shelf::default());
    out.sound().broken.push(PathBuf::from("2.flac"));
    e.play(ids(&[1, 2, 3]), 0);
    out.at(176_000);
    e.tick();
    e.tick();
    assert_eq!(out.queued(), ["1.flac"]);
    assert_eq!(out.opened(), ["1.flac", "2.flac"], "tried once");
    out.finish();
    assert!(e.tick());
    assert_eq!(current(&e), Some(3));
    assert!(matches!(
        e.state().notice,
        Some(Notice::Skipped {
            reason: SkipReason::Unreadable,
            ..
        })
    ));
}

#[test]
fn repeats_one_track_or_the_whole_queue() {
    let (mut e, out) = engine(Shelf::default());
    e.set_repeat(Repeat::One);
    e.play(ids(&[1, 2]), 0);
    out.at(178_000);
    e.tick();
    assert_eq!(out.queued(), ["1.flac", "1.flac"]);
    out.finish();
    e.tick();
    assert_eq!(current(&e), Some(1));

    e.set_repeat(Repeat::All);
    // The track added no longer comes next: dropped, the current one kept.
    e.next();
    assert_eq!(current(&e), Some(2));
    out.at(178_000);
    e.tick();
    assert_eq!(out.queued(), ["2.flac", "1.flac"]);
    out.finish();
    e.tick();
    assert_eq!(current(&e), Some(1));
}

#[test]
fn goes_back_to_the_start_or_to_the_track_before() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2, 3]), 1);
    out.at(10_000);
    e.previous();
    assert_eq!(current(&e), Some(2));
    assert_eq!(out.position(), Duration::ZERO);
    e.previous();
    assert_eq!(current(&e), Some(1));
    e.jump(2);
    assert_eq!(current(&e), Some(3));
    e.jump(9);
    assert_eq!(current(&e), Some(3));
    e.next();
    assert!(!e.playing(), "the end of the queue");
}

/// KAN-145: with the setting on, « Précédent » goes to the track before,
/// wherever the current one is; to the start of the first one, or to the
/// last when the queue repeats.
#[test]
fn always_goes_back_to_the_track_before_once_set() {
    let (mut e, out) = engine(Shelf::default());
    assert!(!e.state().always_previous, "off by default");
    e.set_always_previous(true);
    assert!(e.state().always_previous);
    e.play(ids(&[1, 2, 3]), 2);
    out.at(100_000);
    e.previous();
    assert_eq!(current(&e), Some(2));
    assert_eq!(out.position(), Duration::ZERO);
    assert!(e.playing());
    // Pressed at once: the one before again.
    e.previous();
    assert_eq!(current(&e), Some(1));

    // The first one: its start, still the same playback. It plays on, or
    // stays paused.
    play_on(&mut e, &out, 40_000);
    assert_eq!(counted(&mut e), [Heard::Played(TrackId(1))]);
    e.previous();
    assert_eq!((current(&e), out.position()), (Some(1), Duration::ZERO));
    assert!(e.playing());
    play_on(&mut e, &out, 40_000);
    assert_eq!(counted(&mut e), []);
    e.pause();
    e.previous();
    assert_eq!((current(&e), out.position()), (Some(1), Duration::ZERO));
    assert!(!e.playing());

    // A queue that repeats goes round to its last track; one track alone
    // starts again.
    e.set_repeat(Repeat::All);
    out.at(100_000);
    e.previous();
    assert_eq!(current(&e), Some(3));
    e.play(ids(&[4]), 0);
    out.at(100_000);
    e.previous();
    assert_eq!((current(&e), out.position()), (Some(4), Duration::ZERO));

    // Never a skip.
    assert_eq!(counted(&mut e), []);
    // Off again: the start of the track first.
    e.set_always_previous(false);
    e.play(ids(&[1, 2]), 1);
    out.at(10_000);
    e.previous();
    assert_eq!((current(&e), out.position()), (Some(2), Duration::ZERO));
}

/// KAN-145: the track before is the one that played before, shuffled too,
/// and a crossfade under way does not get in the way.
#[test]
fn always_goes_back_shuffled_and_while_two_tracks_blend() {
    let (mut e, out) = engine(Shelf::default());
    e.set_always_previous(true);
    e.play(ids(&[1, 2, 3, 4, 5, 6]), 0);
    e.set_shuffle(true);
    let mut played = vec![current(&e)];
    for _ in 0..3 {
        e.next();
        played.push(current(&e));
    }
    played.pop();
    while let Some(before) = played.pop() {
        out.at(100_000);
        e.previous();
        assert_eq!(current(&e), before);
    }

    let (mut e, out) = blending(Shelf::default());
    e.set_always_previous(true);
    e.play(ids(&[1, 2]), 0);
    out.at(176_000);
    e.tick();
    out.at(178_500);
    e.tick();
    assert_eq!(current(&e), Some(2), "the two play together");
    e.previous();
    assert_eq!(current(&e), Some(1));
    assert!(e.playing());
}

/// A shelf without the files of `gone`, those of `unread` in a format the
/// player does not read.
fn shelf_without(gone: &[i64], unread: &[i64]) -> Shelf {
    let gone = gone.iter().map(|&id| (id, Skip::Gone));
    let unread = unread.iter().map(|&id| (id, Skip::Format));
    Shelf {
        skip: gone.chain(unread).collect(),
        ..Shelf::default()
    }
}

fn passed(id: i64, reason: SkipReason) -> Notice {
    Notice::Skipped {
        id: TrackId(id),
        title: format!("Track {id}"),
        reason,
    }
}

/// KAN-146: a track before that cannot be played is passed going back, not
/// back to the one that was playing; whether it is gone, damaged or in a
/// format not read, and with the setting of KAN-145 on or off.
#[test]
fn goes_back_past_what_cannot_be_played() {
    for always in [false, true] {
        let (mut e, out) = engine(shelf_without(&[2], &[6, 7, 8]));
        out.sound().broken.push(PathBuf::from("3.flac"));
        e.set_always_previous(always);
        let at = if always { 100_000 } else { 1_000 };

        // One gone, then two that cannot be read.
        e.play(ids(&[1, 2, 4]), 2);
        out.at(at);
        e.previous();
        assert_eq!((current(&e), out.position()), (Some(1), Duration::ZERO));
        assert!(e.playing());
        assert_eq!(e.state().notice, Some(passed(2, SkipReason::Gone)));
        e.play(ids(&[1, 2, 3, 4]), 3);
        out.at(at);
        e.previous();
        assert_eq!(current(&e), Some(1));
        assert!(e.playing());
        assert_eq!(e.state().notice, Some(passed(2, SkipReason::Gone)));

        // Formats not read, as many as they are (KAN-101).
        e.play(ids(&[5, 6, 7, 8, 9]), 4);
        out.at(at);
        e.previous();
        assert_eq!(current(&e), Some(5));
        assert!(e.playing());
        assert_eq!(e.state().notice, Some(passed(6, SkipReason::Format)));

        // From there on, « Suivant » passes them again; none of them, nor
        // « Précédent », is a skip.
        assert_eq!(counted(&mut e), []);
        play_on(&mut e, &out, 40_000);
        e.next();
        assert_eq!(current(&e), Some(9));
        assert_eq!(counted(&mut e), [Heard::Played(TrackId(5))]);
    }
}

/// KAN-146: nothing before that can be played, the current track starts
/// again; the queue repeated, it goes round by its end first, once.
#[test]
fn going_back_ends_where_it_started() {
    let (mut e, out) = engine(shelf_without(&[1, 2], &[3]));
    e.set_always_previous(true);
    e.play(ids(&[1, 3, 4, 5]), 2);
    out.at(100_000);
    e.previous();
    assert_eq!((current(&e), out.position()), (Some(4), Duration::ZERO));
    assert_eq!(e.state().at, Some(2));
    assert!(e.playing());
    assert_eq!(e.state().notice, Some(passed(1, SkipReason::Gone)));
    // Each press counts its own: two gone each time never add up to three.
    for _ in 0..3 {
        e.play(ids(&[1, 2, 4]), 2);
        e.previous();
        e.previous();
        assert_eq!(current(&e), Some(4));
        assert!(e.playing());
    }
    // « Répéter un » does not go round, as before.
    e.set_repeat(Repeat::One);
    e.play(ids(&[1, 4, 5]), 1);
    e.previous();
    assert_eq!(current(&e), Some(4));

    e.set_repeat(Repeat::All);
    e.play(ids(&[1, 3, 4, 5, 2]), 2);
    e.previous();
    assert_eq!(current(&e), Some(5), "by the end, past the last one");
    assert_eq!(e.state().notice, Some(passed(2, SkipReason::Gone)));
    // Alone among what cannot be played: once around, then itself.
    e.play(ids(&[3, 1, 4, 3, 2, 3]), 2);
    out.at(100_000);
    e.previous();
    assert_eq!((current(&e), out.position()), (Some(4), Duration::ZERO));
    assert_eq!(e.state().at, Some(2));
    assert!(e.playing());
}

/// KAN-146: going back, three in a row that are gone or damaged stop the
/// player, as going on; the next press goes on back from there. A queue
/// where nothing plays stops too.
#[test]
fn going_back_stops_as_going_on_does() {
    let (mut e, out) = engine(shelf_without(&[2, 3, 4], &[6, 7, 8]));
    e.play(ids(&[1, 2, 3, 6, 4, 5]), 5);
    e.previous();
    assert!(!e.playing());
    assert_eq!(e.state().notice, Some(Notice::Stopped));
    assert_eq!(e.state().at, Some(1), "the third one");
    assert!(out.queued().is_empty());
    e.previous();
    assert_eq!(current(&e), Some(1));
    assert!(e.playing());
    assert_eq!(e.state().notice, None, "over once it plays (KAN-176)");

    for repeat in [Repeat::Off, Repeat::All, Repeat::One] {
        e.set_repeat(repeat);
        e.play(ids(&[6, 7, 8]), 2);
        assert!(!e.playing());
        e.previous();
        assert!(!e.playing());
        assert!(matches!(e.state().notice, Some(Notice::Skipped { .. })));
    }

    // The current one gone meanwhile, and nothing before it: the queue goes
    // on, as « Lecture » does, and does not turn back again.
    e.set_repeat(Repeat::Off);
    e.play(ids(&[7, 1, 2, 5]), 1);
    out.sound().broken.push(PathBuf::from("1.flac"));
    e.previous();
    assert_eq!(current(&e), Some(5));
    assert!(e.playing());
}

/// KAN-146: shuffled, back is the order it played in.
#[test]
fn goes_back_past_what_cannot_be_played_shuffled() {
    for repeat in [Repeat::Off, Repeat::All] {
        let (mut e, out) = engine(shelf_without(&[3], &[5, 7]));
        e.set_always_previous(true);
        e.set_repeat(repeat);
        e.play(ids(&[1, 2, 3, 4, 5, 6, 7, 8]), 0);
        e.set_shuffle(true);
        let mut played = vec![current(&e)];
        for _ in 0..4 {
            e.next();
            assert!(e.playing());
            played.push(current(&e));
        }
        played.pop();
        while let Some(before) = played.pop() {
            out.at(100_000);
            e.previous();
            assert_eq!(current(&e), before);
            assert!(e.playing());
        }
    }
}

#[test]
fn pauses_seeks_and_sets_the_volume() {
    let (mut e, out) = engine(Shelf::default());
    e.set_volume(0.5);
    e.play(ids(&[1]), 0);
    assert_eq!(out.volume(), 0.5);
    e.toggle();
    assert!(out.paused());
    assert!(!e.playing());
    e.toggle();
    assert!(!out.paused());
    e.seek(Duration::from_secs(90));
    assert_eq!(e.state().position_ms, 90_000);
    e.set_muted(true);
    assert_eq!(out.volume(), 0.0);
    e.set_volume(3.0);
    assert_eq!(e.state().volume, 1.0);
    e.set_muted(false);
    assert_eq!(out.volume(), 1.0);
    // Paused, nothing changes when it ticks.
    e.pause();
    assert!(!e.tick());

    // A seek near the end drops the track added after it.
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    out.at(179_000);
    e.tick();
    assert_eq!(out.len(), 2);
    e.seek(Duration::from_secs(10));
    assert_eq!(out.queued(), ["1.flac"]);
    assert_eq!(e.position(), Duration::from_secs(10));
    assert!(e.playing());
    // Paused, the same: it stays paused, never played meanwhile (it would
    // fade out, KAN-76).
    out.at(179_000);
    e.tick();
    e.pause();
    let plays = out.plays();
    e.seek(Duration::from_secs(20));
    assert_eq!(out.queued(), ["1.flac"]);
    assert!(!e.playing() && out.paused());
    assert_eq!(out.plays(), plays);
    assert_eq!(e.position(), Duration::from_secs(20));
}

/// « Lecture », « Stop », « Arrêt en fondu » and « Arrêt après ce morceau »
/// (KAN-75).
#[test]
fn stops_at_once_in_a_fade_or_after_the_track() {
    // The fade of the pause is over when the faded stop comes.
    assert!(crate::audio::TICK * u32::from(FADE_TICKS - 1) >= crate::audio::fade::FADE);

    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2, 3]), 0);
    out.at(60_000);
    // « Stop »: silent at once, the same track waiting at its start.
    e.stop();
    assert!(!e.playing());
    assert_eq!(out.len(), 0);
    assert_eq!((current(&e), e.position()), (Some(1), Duration::ZERO));
    // « Lecture » plays it from its start; playing, from its start again.
    e.play_current();
    assert!(e.playing());
    assert_eq!(out.queued(), ["1.flac"]);
    out.at(42_000);
    e.play_current();
    assert!(e.playing());
    assert_eq!(e.position(), Duration::ZERO);
    // Paused, it plays on where it was.
    out.at(42_000);
    e.pause();
    e.play_current();
    assert!(e.playing() && !out.paused());
    assert_eq!(e.position(), Duration::from_secs(42));

    // « Arrêt en fondu »: the pause's fade, then the stop.
    e.fade_out();
    assert!(!e.playing() && out.paused());
    for _ in 1..FADE_TICKS {
        assert!(!e.tick());
        assert_eq!(out.len(), 1);
    }
    assert!(e.tick());
    assert_eq!(out.len(), 0);
    assert_eq!((current(&e), e.position()), (Some(1), Duration::ZERO));
    // Played again meanwhile, it does not stop; nor does a track played.
    e.play_current();
    e.fade_out();
    e.toggle();
    e.fade_out();
    e.play(ids(&[2]), 0);
    for _ in 0..FADE_TICKS {
        e.tick();
    }
    assert!(e.playing());
    assert_eq!(current(&e), Some(2));
    // Already silent: stopped at once.
    e.pause();
    e.fade_out();
    assert_eq!(out.len(), 0);

    // « Arrêt après ce morceau »: no track added ahead; at its end, the next
    // one waits at its start, once.
    e.play(ids(&[1, 2, 3]), 0);
    out.at(179_000);
    e.tick();
    assert_eq!(out.len(), 2);
    e.set_stop_after(true);
    assert!(e.state().stop_after);
    assert_eq!(out.queued(), ["1.flac"]);
    e.tick();
    assert_eq!(out.queued(), ["1.flac"]);
    out.finish();
    assert!(e.tick());
    assert!(!e.playing());
    assert_eq!(out.len(), 0);
    let state = e.state();
    assert_eq!(
        (current(&e), state.position_ms, state.at),
        (Some(2), 0, Some(1))
    );
    assert!(!state.stop_after);
    e.play_current();
    assert_eq!(out.queued(), ["2.flac"]);
    // Turned off, the next one is added ahead again; « Stop » turns it off.
    e.set_stop_after(true);
    e.set_stop_after(false);
    out.at(179_000);
    e.tick();
    assert_eq!(out.len(), 2);
    e.set_stop_after(true);
    e.stop();
    assert!(!e.state().stop_after);
}

#[test]
fn a_next_track_that_cannot_play_is_not_added_ahead() {
    let (mut e, out) = engine(Shelf {
        skip: [(2, Skip::Gone)].into(),
        ..Shelf::default()
    });
    e.play(ids(&[1, 2, 3]), 0);
    out.at(178_000);
    e.tick();
    assert_eq!(out.queued(), ["1.flac"]);
}

#[test]
fn skips_what_cannot_be_played_and_stops_after_several() {
    let shelf = Shelf {
        skip: [(2, Skip::Gone), (3, Skip::Format)].into(),
        ..Shelf::default()
    };
    let (mut e, out) = engine(shelf);
    out.sound().broken.push(PathBuf::from("4.flac"));
    e.play(ids(&[2, 5]), 0);
    assert_eq!(current(&e), Some(5));
    assert_eq!(
        e.state().notice,
        Some(Notice::Skipped {
            id: TrackId(2),
            title: "Track 2".into(),
            reason: SkipReason::Gone
        })
    );
    // Gone from the index: skipped too.
    e.play(ids(&[42, 1]), 0);
    assert_eq!(current(&e), Some(1));

    // Three that fail, whatever comes between them.
    e.play(ids(&[2, 3, 4, 42, 1]), 0);
    assert!(!e.playing());
    assert_eq!(e.state().notice, Some(Notice::Stopped));

    // A track not read added after the current one: not added, skipped at its turn.
    e.play(ids(&[1, 4, 5]), 0);
    out.at(178_000);
    e.tick();
    assert_eq!(out.queued(), ["1.flac"]);
    out.finish();
    e.tick();
    assert_eq!(current(&e), Some(5));
    assert_eq!(
        e.state().notice,
        Some(Notice::Skipped {
            id: TrackId(4),
            title: "Track 4".into(),
            reason: SkipReason::Unreadable
        })
    );
    // Nothing left to play in the queue after a skip at its end.
    e.play(ids(&[1, 3]), 1);
    assert!(!e.playing());
}

/// KAN-101: however many tracks of a format not read follow each other, the
/// queue goes on; nothing but those, it stops, once around.
#[test]
fn tracks_of_a_format_not_read_never_stop_the_queue() {
    let (mut e, _) = engine(Shelf {
        skip: (2..=9).map(|id| (id, Skip::Format)).collect(),
        ..Shelf::default()
    });
    let passed = |id: i64| {
        Some(Notice::Skipped {
            id: TrackId(id),
            title: format!("Track {id}"),
            reason: SkipReason::Format,
        })
    };
    let unread: Vec<i64> = (2..=9).collect();
    e.play(ids(&[&unread[..], &[1]].concat()), 0);
    assert!(e.playing());
    assert_eq!(current(&e), Some(1));
    assert_eq!(e.state().notice, passed(9));

    // To the end of the queue: the last one says why.
    e.play(ids(&[2, 3, 4]), 0);
    assert!(!e.playing());
    assert_eq!(e.state().notice, passed(4));
    // Repeated, it would go around for ever.
    e.set_repeat(Repeat::All);
    for shuffle in [false, true] {
        e.set_shuffle(shuffle);
        e.play(ids(&[2, 3, 4]), 0);
        assert!(!e.playing());
        assert!(matches!(e.state().notice, Some(Notice::Skipped { .. })));
    }
}

#[test]
fn says_when_there_is_no_output() {
    let (mut e, out) = engine(Shelf::default());
    out.sound().no_output = true;
    e.play(ids(&[1, 2]), 0);
    assert!(!e.playing());
    assert_eq!(
        e.state().notice,
        Some(Notice::NoOutput {
            message: "no device".into()
        })
    );
    // Nothing loaded: a tick does nothing.
    assert!(!e.tick());
}

#[test]
fn follows_a_new_output_where_the_track_is() {
    let (mut e, out) = engine(Shelf {
        albums: [(1, "Album"), (2, "Album")].into(),
        gains: [(1, ("-3.00 dB", "-5.00 dB"))].into(),
        ..Shelf::default()
    });
    e.play(ids(&[1, 2, 3]), 0);
    out.at(178_000);
    e.tick();
    assert_eq!(out.queued(), ["1.flac", "2.flac"]);
    let gain = e.state().gain;
    // Headphones plugged in: the track goes on there, where it was, at its
    // gain; the next one is added again later.
    out.sound().change = Some(Change::Moved);
    assert!(e.tick());
    assert_eq!(out.sinks(), 2);
    assert_eq!(out.queued(), ["1.flac"]);
    assert_eq!(e.position(), Duration::from_secs(178));
    assert!(e.playing() && !out.paused());
    assert_eq!(e.state().gain, gain);
    assert_eq!(e.state().notice, None);
    // Once only.
    assert!(!e.tick());
    assert_eq!(out.queued(), ["1.flac", "2.flac"]);

    // Paused, the track is set aside where it is, and loaded on « Lecture ».
    e.pause();
    out.sound().change = Some(Change::Moved);
    assert!(e.tick());
    assert_eq!((out.len(), e.position()), (0, Duration::from_secs(178)));
    assert_eq!(e.state().notice, None);
    e.resume();
    assert_eq!(out.sinks(), 3);
    assert_eq!(out.queued(), ["1.flac"]);
    assert_eq!(out.position(), Duration::from_secs(178));
    assert!(e.playing());
}

#[test]
fn pauses_when_its_output_goes() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    out.at(42_000);
    // Headphones unplugged: paused where it was, and said.
    out.sound().change = Some(Change::Gone);
    assert!(e.tick());
    assert!(!e.playing());
    assert_eq!(out.len(), 0);
    let state = e.state();
    assert_eq!(
        (state.position_ms, state.current.map(|c| c.id.0)),
        (42_000, Some(1))
    );
    assert_eq!(state.notice, Some(Notice::OutputGone));
    // Nothing loaded: nothing more to follow.
    out.sound().change = Some(Change::Gone);
    assert!(!e.tick());
    out.sound().change = None;

    // « Lecture »: on Windows' output now, from there; the notice goes.
    e.resume();
    assert!(e.playing());
    assert_eq!(out.queued(), ["1.flac"]);
    assert_eq!(out.position(), Duration::from_millis(42_000));
    assert_eq!(e.state().notice, None);

    // No output left at all: said when it plays again.
    out.sound().change = Some(Change::Gone);
    e.tick();
    out.sound().no_output = true;
    e.resume();
    assert!(!e.playing());
    assert!(matches!(e.state().notice, Some(Notice::NoOutput { .. })));

    // Gone while paused: nothing to say.
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1]), 0);
    e.pause();
    out.sound().change = Some(Change::Gone);
    assert!(e.tick());
    assert_eq!(e.state().notice, None);
}

#[test]
fn the_queue_changes_while_it_plays() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2, 3]), 0);
    e.enqueue(&ids(&[7]), true);
    e.enqueue(&ids(&[8]), false);
    assert_eq!(e.queue(), ids(&[1, 7, 2, 3, 8]));
    assert_eq!(e.state().queue_version, 3);
    out.at(178_000);
    e.tick();
    assert_eq!(out.queued(), ["1.flac", "7.flac"]);
    // Moved away from next: the track added is dropped, the current one goes on.
    e.move_rows(&[1], 5);
    assert_eq!(out.queued(), ["1.flac"]);
    assert_eq!(out.position(), Duration::from_millis(178_000));
    assert!(e.playing());

    // The current track removed while it plays: the next one plays.
    e.remove(&[0]);
    assert_eq!(current(&e), Some(2));
    assert!(e.playing());
    e.remove(&[3]);
    assert_eq!(e.queue(), ids(&[2, 3, 8]));

    // Paused, it stays paused on the next one.
    e.pause();
    e.remove(&[0]);
    assert_eq!(current(&e), Some(3));
    assert!(!e.playing());
    e.toggle();
    assert_eq!(out.queued(), ["3.flac"]);

    e.set_shuffle(true);
    assert!(e.state().shuffle);
    assert_eq!(current(&e), Some(3));
    // The last one removed: nothing current.
    e.set_shuffle(false);
    e.jump(1);
    e.remove(&[1]);
    assert_eq!(e.state().current, None);
    assert!(!e.playing());

    e.play(ids(&[1, 2]), 0);
    e.clear();
    assert_eq!((e.state().queue_length, e.state().current), (0, None));
    assert!(out.queued().is_empty());
}

/// KAN-176: « Annuler » after « Vider ».
#[test]
fn an_emptied_queue_comes_back_as_it_was() {
    let (mut e, out) = engine(Shelf::default());
    // Nothing emptied yet: nothing comes back.
    e.refill();
    assert_eq!(e.state().queue_length, 0);

    e.play_from(ids(&[4, 5, 6]), 1, Some(Origin::Favorites));
    out.at(42_000);
    e.clear();
    // Emptied twice: still the queue that was there.
    e.clear();
    let version = e.state().queue_version;
    e.refill();
    let state = e.state();
    assert_eq!(e.queue(), ids(&[4, 5, 6]));
    assert_eq!(state.current.map(|c| c.id), Some(TrackId(5)));
    assert_eq!((state.at, state.playing), (Some(1), true));
    assert_eq!(state.origin, Some(Origin::Favorites));
    assert_eq!(state.position_ms, 42_000);
    assert!(state.queue_version > version);

    // Paused, it comes back paused where it was, and plays on from there.
    e.pause();
    e.clear();
    out.at(0);
    e.refill();
    assert_eq!((current(&e), e.playing()), (Some(5), false));
    assert_eq!(e.state().position_ms, 42_000);
    e.resume();
    assert_eq!(out.queued(), ["5.flac"]);
    assert_eq!(e.state().position_ms, 42_000);

    // Another queue played since: it stays.
    e.clear();
    assert!(e.state().can_refill);
    e.play(ids(&[1, 2]), 0);
    assert!(!e.state().can_refill);
    e.refill();
    assert_eq!(e.queue(), ids(&[1, 2]));

    // Tracks added to the empty queue: kept, after what comes back.
    e.clear();
    e.enqueue(&ids(&[9]), false);
    e.refill();
    assert_eq!(e.queue(), ids(&[1, 2, 9]));
    assert_eq!((current(&e), e.playing()), (Some(1), true));
}

/// KAN-183: tracks added with nothing playing wait for « Lecture ».
#[test]
fn a_queue_with_nothing_current_plays_from_its_first_track() {
    let (mut e, out) = engine(Shelf::default());
    // Nothing to play yet.
    e.toggle();
    assert_eq!((current(&e), e.playing()), (None, false));
    e.enqueue(&ids(&[4]), false);
    e.enqueue(&ids(&[5]), true);
    assert_eq!((current(&e), e.playing()), (None, false));
    e.toggle();
    assert_eq!((current(&e), e.playing()), (Some(4), true));
    assert_eq!(out.queued(), ["4.flac"]);

    // The last one taken out while it plays: those before it are left.
    e.next();
    e.remove(&[1]);
    assert_eq!((current(&e), e.playing()), (None, false));
    e.resume();
    assert_eq!((current(&e), e.playing()), (Some(4), true));
    assert_eq!(e.state().position_ms, 0);
}

/// KAN-175: rows taken out of the queue, « Annuler » after them.
#[test]
fn rows_removed_come_back_without_stopping_the_music() {
    let (mut e, out) = engine(Shelf::default());
    e.play_from(ids(&[1, 2, 3, 4, 5]), 1, Some(Origin::Favorites));
    out.at(42_000);
    let version = e.state().queue_version;
    // Rows the queue has not: nothing changes.
    e.remove(&[]);
    e.remove(&[12]);
    assert_eq!(e.state().queue_version, version);
    assert!(!e.state().can_refill);

    // Under the first one: all but the one playing, which goes on.
    e.remove_after(0);
    assert_eq!(e.queue(), ids(&[1, 2]));
    assert_eq!((current(&e), e.playing()), (Some(2), true));
    assert_eq!(e.state().position_ms, 42_000);
    assert!(e.state().can_refill);
    e.refill();
    assert_eq!(e.queue(), ids(&[1, 2, 3, 4, 5]));
    assert_eq!(e.state().position_ms, 42_000);
    assert!(!e.state().can_refill);
    // Once only.
    e.refill();
    assert_eq!(e.queue().len(), 5);

    // The one playing among them: the next one plays, and goes on once the
    // rows are back.
    e.remove(&[1, 0]);
    assert_eq!((current(&e), e.playing()), (Some(3), true));
    out.at(5_000);
    e.refill();
    assert_eq!(e.queue(), ids(&[1, 2, 3, 4, 5]));
    assert_eq!((current(&e), e.state().at), (Some(3), Some(2)));
    assert_eq!(e.state().position_ms, 5_000);

    // Nothing left after it: it comes back where it was.
    e.jump(4);
    out.at(7_000);
    e.remove(&[3, 4]);
    assert_eq!((e.state().current, e.playing()), (None, false));
    e.refill();
    assert_eq!((current(&e), e.playing()), (Some(5), true));
    assert_eq!(e.state().position_ms, 7_000);

    // Every row: an emptied queue, from nowhere until it comes back.
    e.remove(&[0, 1, 2, 3, 4]);
    assert_eq!((e.state().queue_length, e.state().origin), (0, None));
    e.refill();
    assert_eq!(e.state().origin, Some(Origin::Favorites));
    assert_eq!(e.queue().len(), 5);
}

/// KAN-215: Ctrl+Z again and again, the last removal first.
#[test]
fn each_removal_comes_back_in_turn() {
    let (mut e, _out) = engine(Shelf::default());
    e.play_from(ids(&[1, 2, 3, 4, 5]), 0, Some(Origin::Favorites));
    e.remove(&[4]);
    e.remove(&[2]);
    e.clear();
    for left in [&[1, 2, 4][..], &[1, 2, 3, 4], &[1, 2, 3, 4, 5]] {
        assert!(e.state().can_refill);
        e.refill();
        assert_eq!(e.queue(), ids(left));
    }
    assert!(!e.state().can_refill);
    assert_eq!((current(&e), e.playing()), (Some(1), true));
}

#[test]
fn starts_again_where_it_was_left_paused() {
    let shelf = Shelf::default();
    let (mut e, out) = engine(shelf.clone());
    e.set_volume(0.3);
    e.set_repeat(Repeat::All);
    e.set_always_previous(true);
    e.play(ids(&[4, 5, 6]), 1);
    out.at(42_000);
    remember(&mut e);

    let (mut again, out) = engine(shelf);
    let state = again.state();
    assert_eq!(state.current.map(|c| c.id), Some(TrackId(5)));
    assert!(!state.playing);
    assert_eq!(state.position_ms, 42_000);
    assert_eq!((state.volume, state.repeat), (0.3, Repeat::All));
    assert!(state.always_previous);
    // Nothing opened until it plays; then from where it was.
    assert_eq!(out.sinks(), 0);
    again.toggle();
    assert_eq!(out.queued(), ["5.flac"]);
    assert_eq!(out.position(), Duration::from_millis(42_000));
    // A seek before it plays: kept for when it does.
    let (mut paused, _) = engine(Shelf::default());
    paused.seek(Duration::from_secs(5));
    assert_eq!(paused.position(), Duration::from_secs(5));
    // Nothing in the queue: playing does nothing.
    paused.toggle();
    assert!(!paused.playing());
    paused.previous();
    assert_eq!(paused.position(), Duration::ZERO);
}

/// The queue (100,000 tracks played from a list) is handed to be kept only
/// when it changed: a new queue, a track added, the order shuffled anew at
/// the end of a round. Not for the volume, nor for the next track, whose
/// place is kept with the rest (KAN-87).
#[test]
fn hands_the_queue_to_keep_only_when_it_changed() {
    let (mut e, _) = engine(Shelf::default());
    assert!(e.keep().queue.is_some(), "once at the start");
    assert!(e.keep().queue.is_none());
    e.play(ids(&[1, 2, 3]), 0);
    assert!(e.keep().queue.is_some());
    e.set_volume(0.5);
    e.next();
    let keep = e.keep();
    assert!(keep.queue.is_none());
    assert_eq!(keep.moment.place, Some(Place { at: Some(1) }));
    assert_eq!(keep.moment.volume, 0.5);
    e.enqueue(&ids(&[4]), false);
    assert!(e.keep().queue.is_some());
    // Shuffled and repeated: another order once a round is over.
    e.set_repeat(Repeat::All);
    e.set_shuffle(true);
    assert!(e.keep().queue.is_some());
    for _ in 0..3 {
        e.next();
        assert!(e.keep().queue.is_none());
    }
    e.next();
    assert!(e.keep().queue.is_some(), "shuffled anew");
}

/// The last tracks of a shuffled round that cannot play move the queue on
/// to a new round, shuffled anew: another order, so a queue to keep again
/// (KAN-87).
#[test]
fn a_round_shuffled_anew_past_tracks_that_cannot_play_is_kept() {
    let (mut e, out) = engine(Shelf::default());
    e.set_repeat(Repeat::All);
    e.set_shuffle(true);
    e.play(ids(&[1, 2, 3, 4]), 0);
    let round: Vec<TrackId> = e.coming(3).into_iter().map(|(_, id)| id).collect();
    let last = round[2];
    out.sound()
        .broken
        .push(PathBuf::from(format!("{}.flac", last.0)));
    e.next();
    e.next();
    assert_eq!(current(&e), Some(round[1].0));
    let _ = e.keep();
    e.next();
    assert_ne!(current(&e), Some(last.0));
    assert!(e.playing());
    assert!(e.keep().queue.is_some(), "shuffled anew");
}

#[test]
fn keeps_where_the_queue_was_played_from() {
    use crate::library::playlists::PlaylistId;

    let shelf = Shelf::default();
    let (mut e, _) = engine(shelf.clone());
    assert_eq!(e.state().origin, None);
    let list = Origin::Playlist { id: PlaylistId(4) };
    e.play_from(ids(&[1, 2, 3]), 0, Some(list.clone()));
    assert_eq!(e.state().origin.as_ref(), Some(&list));
    // Tracks added, moved or removed: still that list's queue.
    e.enqueue(&ids(&[7]), true);
    e.enqueue(&ids(&[8]), false);
    e.move_rows(&[1], 4);
    e.remove(&[2]);
    e.next();
    assert_eq!(e.state().origin.as_ref(), Some(&list));
    // Kept for the next launch.
    remember(&mut e);
    let (again, _) = engine(shelf);
    assert_eq!(again.state().origin.as_ref(), Some(&list));

    // Files opened from the Explorer: from no list.
    e.play(ids(&[4]), 0);
    assert_eq!(e.state().origin, None);
    e.play_from(ids(&[5]), 0, Some(Origin::Favorites));
    e.clear();
    assert_eq!(e.state().origin, None);
    assert_eq!(e.moment().origin, None);
}

/// Tracks 1 to 3 an album, 4 alone on another one, 5 without ReplayGain.
fn album_shelf() -> Shelf {
    Shelf {
        albums: [(1, "A"), (2, "A"), (3, "A"), (4, "B")].into(),
        gains: [
            (1, ("-8.00 dB", "-6.00 dB")),
            (2, ("-7.00 dB", "-6.00 dB")),
            (3, ("-5.00 dB", "-6.00 dB")),
            (4, ("-9.00 dB", "-4.00 dB")),
        ]
        .into(),
        ..Shelf::default()
    }
}

#[test]
fn each_track_plays_at_its_gain_even_the_one_added_to_follow() {
    let (mut e, out) = engine(album_shelf());
    let source = |e: &Engine<Fake, Shelf>| e.state().gain.map(|g| g.source);
    // Automatic: an album in order plays at the album's gain.
    e.play(ids(&[1, 2, 3, 4, 5]), 0);
    assert_eq!(out.gains(), [-6.0]);
    assert_eq!(source(&e), Some(Source::Album));
    out.at(176_000);
    e.tick();
    assert_eq!(out.gains(), [-6.0, -6.0]);
    out.finish();
    e.tick();
    assert_eq!(source(&e), Some(Source::Album));
    // The last of the album: the track before it is of its album.
    e.jump(2);
    assert_eq!(out.gains(), [-6.0]);
    // Then a track alone between others: its own gain, added to follow.
    out.at(176_000);
    e.tick();
    assert_eq!(out.gains(), [-6.0, -9.0]);
    out.finish();
    e.tick();
    assert_eq!(current(&e), Some(4));
    assert_eq!(source(&e), Some(Source::Track));
    // No ReplayGain: the gain of the tracks without one.
    out.at(176_000);
    e.tick();
    assert_eq!(out.gains(), [-9.0, -6.0]);

    // Another setting while it plays: heard on both tracks at once.
    e.set_leveling(Leveling {
        mode: Mode::Track,
        preamp_db: 2.0,
        fallback_db: -3.0,
    });
    assert_eq!(out.gains(), [-7.0, -3.0]);
    e.set_leveling(Leveling {
        mode: Mode::Off,
        ..Leveling::default()
    });
    assert_eq!(out.gains(), [0.0, 0.0]);
    assert_eq!(source(&e), Some(Source::Off));
    // Kept for the next launch, out-of-bounds values brought back.
    e.set_leveling(Leveling {
        mode: Mode::Album,
        preamp_db: 99.0,
        fallback_db: -6.0,
    });
    assert_eq!(e.moment().leveling.preamp_db, 12.0);
    assert_eq!(e.state().leveling.mode, Mode::Album);
}

#[test]
fn shuffled_over_the_library_each_track_plays_at_its_own_gain() {
    let (mut e, out) = engine(album_shelf());
    // Tracks of an album that do not play side by side.
    e.play(ids(&[1, 4, 3]), 0);
    assert_eq!(out.gains(), [-8.0]);
    e.next();
    e.next();
    assert_eq!(current(&e), Some(3));
    assert_eq!(out.gains(), [-5.0]);
    // By album, whatever plays around it.
    e.set_leveling(Leveling {
        mode: Mode::Album,
        ..Leveling::default()
    });
    assert_eq!(out.gains(), [-6.0]);
    // The queue changed as it plays: the track playing keeps its gain, even
    // loaded again because the one added after it no longer comes next.
    let (mut e, out) = engine(album_shelf());
    e.play(ids(&[1, 2, 4]), 0);
    out.at(176_000);
    e.tick();
    assert_eq!(out.gains(), [-6.0, -6.0]);
    e.move_rows(&[1], 3);
    assert_eq!(out.queued(), ["1.flac"]);
    assert_eq!(out.gains(), [-6.0]);
    // Added after it now: a track of another album, at its own gain.
    e.tick();
    assert_eq!(out.gains(), [-6.0, -9.0]);

    // The same track again does not make an album.
    let (mut e, out) = engine(album_shelf());
    e.set_repeat(Repeat::One);
    e.play(ids(&[2]), 0);
    assert_eq!(out.gains(), [-7.0]);
    // Nothing loaded: no gain to tell.
    e.clear();
    assert_eq!(e.state().gain, None);
}

/// The track plays `ms` on, looked at every 250 ms as the player's thread
/// does.
fn play_on(e: &mut Engine<Fake, Shelf>, out: &Fake, ms: u64) {
    for _ in 0..ms / 250 {
        let at = out.position() + Duration::from_millis(250);
        out.set_position(at);
        e.tick();
    }
}

/// What the engine heard since the last look, without the time played nor
/// what ListenBrainz asks for (KAN-95).
fn counted(e: &mut Engine<Fake, Shelf>) -> Vec<Heard> {
    e.take_heard()
        .into_iter()
        .filter(|heard| !matches!(heard, Heard::Listened(_) | Heard::Half(_)))
        .collect()
}

/// The time played the engine told since the last look.
fn listened(e: &mut Engine<Fake, Shelf>) -> Duration {
    e.take_heard()
        .into_iter()
        .map(|heard| match heard {
            Heard::Listened(played) => played,
            _ => Duration::ZERO,
        })
        .sum()
}

#[test]
fn a_playback_counts_once_heard_30_s() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    play_on(&mut e, &out, 29_750);
    assert_eq!(counted(&mut e), []);
    play_on(&mut e, &out, 250);
    assert_eq!(counted(&mut e), [Heard::Played(TrackId(1))]);
    // Heard on, even back to the start: the same playback, counted once.
    play_on(&mut e, &out, 60_000);
    e.seek(Duration::ZERO);
    play_on(&mut e, &out, 60_000);
    assert_eq!(counted(&mut e), []);
    // Paused, nothing is heard.
    e.pause();
    for _ in 0..200 {
        out.set_position(out.position() + Duration::from_millis(250));
        e.tick();
    }
    assert_eq!(counted(&mut e), []);
}

#[test]
fn half_of_the_track_heard_is_said_once_for_listenbrainz() {
    let half = |e: &mut Engine<Fake, Shelf>| {
        let heard = e.take_heard();
        heard.contains(&Heard::Half(TrackId(1)))
    };
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    // Of 3 minutes: counted at 30 s, said at 1 min 30.
    play_on(&mut e, &out, 89_750);
    assert!(!half(&mut e));
    play_on(&mut e, &out, 250);
    assert!(half(&mut e));
    play_on(&mut e, &out, 60_000);
    assert!(!half(&mut e));
}

#[test]
fn a_seek_is_not_heard() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    play_on(&mut e, &out, 10_000);
    e.seek(Duration::from_secs(150));
    play_on(&mut e, &out, 19_750);
    assert_eq!(counted(&mut e), []);
    // Moved on without a seek the engine was told of: not heard either.
    out.at(160_000);
    e.tick();
    play_on(&mut e, &out, 250);
    assert_eq!(counted(&mut e), [Heard::Played(TrackId(1))]);
}

#[test]
fn next_before_the_playback_counts_is_a_skip() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2, 3, 4]), 0);
    play_on(&mut e, &out, 10_000);
    e.next();
    assert_eq!(counted(&mut e), [Heard::Skipped(TrackId(1))]);
    // Pressed again at once: a skip too.
    e.next();
    assert_eq!(counted(&mut e), [Heard::Skipped(TrackId(2))]);
    // Counted, then « Suivant »: no skip.
    play_on(&mut e, &out, 30_000);
    e.next();
    assert_eq!(counted(&mut e), [Heard::Played(TrackId(3))]);
    // A track chosen, « Précédent », another list: not skips.
    e.jump(0);
    e.previous();
    e.play(ids(&[5, 6]), 0);
    e.clear();
    assert_eq!(counted(&mut e), []);
}

#[test]
fn each_time_a_track_repeats_is_a_playback() {
    let (mut e, out) = engine(Shelf::default());
    e.set_repeat(Repeat::One);
    e.play(ids(&[1, 2]), 0);
    play_on(&mut e, &out, 180_000);
    // Added again to follow itself; the first playback ends.
    assert_eq!(out.queued(), ["1.flac", "1.flac"]);
    out.finish();
    assert!(e.tick());
    play_on(&mut e, &out, 30_000);
    assert_eq!(
        counted(&mut e),
        [Heard::Played(TrackId(1)), Heard::Played(TrackId(1))]
    );
}

#[test]
fn the_end_of_a_track_that_ends_is_heard() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    play_on(&mut e, &out, 179_000);
    out.finish();
    assert!(e.tick());
    // The second's left after the last look played: three minutes heard.
    e.pause();
    assert_eq!(listened(&mut e), Duration::from_secs(180));
    // The last track of the queue ends: the player stops, nothing more.
    e.resume();
    play_on(&mut e, &out, 179_750);
    out.finish();
    assert!(e.tick());
    assert!(!e.playing());
    assert_eq!(
        e.take_heard(),
        [
            Heard::Played(TrackId(2)),
            Heard::Listened(Duration::from_secs(60)),
            Heard::Half(TrackId(2)),
            Heard::Listened(Duration::from_secs(60)),
            Heard::Listened(Duration::from_secs(60)),
        ]
    );
}

#[test]
fn the_time_played_is_told_every_minute_and_at_each_pause() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    play_on(&mut e, &out, 59_750);
    assert_eq!(listened(&mut e), Duration::ZERO);
    play_on(&mut e, &out, 250);
    assert_eq!(listened(&mut e), Duration::from_secs(60));
    play_on(&mut e, &out, 10_000);
    e.pause();
    assert_eq!(listened(&mut e), Duration::from_secs(10));
    // Told once: a pause with nothing played says nothing.
    e.pause();
    assert_eq!(e.take_heard(), []);
    // Kanade closes: what is left is told.
    e.resume();
    play_on(&mut e, &out, 5_000);
    e.tell_listened();
    assert_eq!(listened(&mut e), Duration::from_secs(5));
}

#[test]
fn a_playback_goes_on_through_a_change_of_output() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2]), 0);
    play_on(&mut e, &out, 10_000);
    // Headphones plugged in: reloaded where it was, the same playback.
    out.sound().change = Some(Change::Moved);
    assert!(e.tick());
    play_on(&mut e, &out, 10_000);
    // Unplugged: paused, then played on.
    out.sound().change = Some(Change::Gone);
    assert!(e.tick());
    e.resume();
    play_on(&mut e, &out, 9_750);
    assert_eq!(counted(&mut e), []);
    play_on(&mut e, &out, 250);
    assert_eq!(counted(&mut e), [Heard::Played(TrackId(1))]);
}

#[test]
fn the_track_left_at_the_last_launch_is_a_playback_once_played() {
    let shelf = Shelf::default();
    let (mut e, out) = engine(shelf.clone());
    e.play(ids(&[1, 2]), 0);
    play_on(&mut e, &out, 20_000);
    e.pause();
    remember(&mut e);
    let out = Fake::default();
    let mut e = Engine::new(out.clone(), shelf, 1);
    e.resume();
    assert_eq!(out.position(), Duration::from_secs(20));
    play_on(&mut e, &out, 29_750);
    assert_eq!(counted(&mut e), []);
    play_on(&mut e, &out, 250);
    assert_eq!(counted(&mut e), [Heard::Played(TrackId(1))]);
}

#[test]
fn a_track_removed_or_cleared_ends_its_playback() {
    let (mut e, out) = engine(Shelf::default());
    e.play(ids(&[1, 2, 3]), 0);
    play_on(&mut e, &out, 10_000);
    e.pause();
    // The paused track taken out of the queue: its playback ends there.
    e.remove(&[0]);
    assert_eq!(current(&e), Some(2));
    e.resume();
    play_on(&mut e, &out, 30_000);
    assert_eq!(counted(&mut e), [Heard::Played(TrackId(2))]);
    // The queue emptied: no playback goes on.
    e.clear();
    assert_eq!(e.state().current, None);
    play_on(&mut e, &out, 30_000);
    assert_eq!(counted(&mut e), []);
}

mod blend;

/// KAN-95: an endless queue asks for more once two tracks or fewer are
/// left, for the last one of the play order, once for each queue; what is
/// found is added at its end, and plays on.
#[test]
fn an_endless_queue_asks_for_more_before_it_ends() {
    let (mut e, _) = engine(Shelf::default());
    e.play(ids(&[1, 2, 3, 4]), 0);
    assert_eq!(e.wants_more(), None, "off by default");
    e.set_endless(true);
    assert!(e.state().endless);
    assert_eq!(e.wants_more(), None, "three are left");
    e.next();
    let wanted = e.wants_more().unwrap();
    assert_eq!(
        (wanted.last, wanted.queued),
        (TrackId(4), ids(&[1, 2, 3, 4]))
    );
    assert_eq!(e.wants_more(), None, "asked once");
    assert!(!e.extend(wanted.version, &[]), "none found");
    assert_eq!(e.wants_more(), None, "not asked again for the same queue");

    // Found for a queue changed since: left, and asked for this one.
    e.enqueue(&ids(&[5]), true);
    assert!(!e.extend(wanted.version, &ids(&[9])));
    assert_eq!(e.state().queue_length, 5);
    e.next();
    let wanted = e.wants_more().unwrap();
    assert!(e.extend(wanted.version, &ids(&[6, 7, 8])));
    assert_eq!(e.queue(), ids(&[1, 2, 5, 3, 4, 6, 7, 8]));
    assert_eq!(current(&e), Some(5), "it plays on");
    assert!(e.playing());
    assert_eq!(e.wants_more(), None, "enough again");
    // Kept with the player's settings.
    assert!(e.moment().endless);
    e.set_endless(false);
    assert!(!e.state().endless);
}

#[test]
fn shuffled_an_endless_queue_goes_on_from_the_last_played() {
    let (mut e, _) = engine(Shelf::default());
    e.set_endless(true);
    e.set_shuffle(true);
    e.play(ids(&[1, 2, 3]), 1);
    let last = e.coming(9).last().unwrap().1;
    let wanted = e.wants_more().unwrap();
    assert_eq!(wanted.last, last);
    assert!(e.extend(wanted.version, &ids(&[7])));
    // Last in the play order too, however the queue is shuffled.
    assert_eq!(e.coming(9).last(), Some(&(3, TrackId(7))));
}

/// Nothing is added to a queue that will not play to its end: paused,
/// repeated, stopped after this track, or by the sleep timer.
#[test]
fn an_endless_queue_that_stops_anyway_asks_for_nothing() {
    let (mut e, _) = engine(Shelf::default());
    e.set_endless(true);
    assert_eq!(e.wants_more(), None, "nothing plays");
    e.play(ids(&[1, 2]), 0);
    for (stop, go) in [
        (
            (|e| e.pause()) as fn(&mut Engine<Fake, Shelf>),
            (|e| e.resume()) as fn(&mut Engine<Fake, Shelf>),
        ),
        (|e| e.set_repeat(Repeat::All), |e| e.set_repeat(Repeat::Off)),
        (|e| e.set_stop_after(true), |e| e.set_stop_after(false)),
        (|e| e.set_sleep(Some(Sleep::Track)), |e| e.set_sleep(None)),
        (|e| e.set_sleep(Some(Sleep::Album)), |e| e.set_sleep(None)),
        (|e| e.set_sleep(Some(Sleep::Queue)), |e| e.set_sleep(None)),
    ] {
        stop(&mut e);
        assert_eq!(e.wants_more(), None);
        go(&mut e);
        // It plays on: asked for, then stopped before the answer, which is
        // left, and asked for again.
        let wanted = e.wants_more().unwrap();
        stop(&mut e);
        assert!(!e.extend(wanted.version, &ids(&[7])));
        go(&mut e);
        assert_eq!(e.wants_more(), Some(wanted.clone()));
        assert!(!e.extend(wanted.version + 1, &ids(&[7])));
        // For the next round: as if never asked.
        e.set_endless(true);
    }
    // A timer of minutes pauses wherever it is: the queue goes on till then.
    e.set_sleep(Some(Sleep::Minutes { minutes: 30 }));
    assert!(e.wants_more().is_some());
}

/// KAN-95: at the end of the queue, « Continuer dans le même esprit » adds
/// what was found close to its last track, and plays it.
#[test]
fn a_queue_that_ended_goes_on_with_what_is_close() {
    let (mut e, out) = engine(Shelf::default());
    assert!(!e.state().ended);
    assert_eq!(e.after_the_end(), None);
    e.play(ids(&[1, 2]), 1);
    assert_eq!(e.after_the_end(), None, "it plays");
    out.at(180_000);
    out.finish();
    assert!(e.tick());
    assert!(e.state().ended && !e.state().playing);
    let wanted = e.after_the_end().unwrap();
    assert_eq!((wanted.last, &wanted.queued), (TrackId(2), &ids(&[1, 2])));

    // Nothing found, or another queue: it waits.
    e.go_on(wanted.version, &[]);
    e.go_on(wanted.version + 1, &ids(&[3]));
    assert!(e.state().ended);
    e.take_heard();
    e.go_on(wanted.version, &ids(&[3, 4]));
    assert_eq!(current(&e), Some(3));
    assert!(e.playing() && !e.state().ended);
    assert_eq!(e.queue(), ids(&[1, 2, 3, 4]));
    // The last track had ended: going on skips nothing.
    assert!(!e.take_heard().contains(&Heard::Skipped(TrackId(2))));

    // « Suivant » on the last track ends the queue too.
    e.next();
    e.next();
    assert!(e.state().ended);
    // Played again, paused: it no longer waits at its end.
    e.toggle();
    assert!(!e.state().ended);
    e.pause();
    assert!(!e.state().ended);
    assert_eq!(e.after_the_end(), None);
    // Ended, then a track added: there is one to play.
    e.resume();
    e.next();
    assert!(e.state().ended);
    e.enqueue(&ids(&[5]), false);
    assert!(!e.state().ended);
    // Stopped, or emptied: it did not end.
    e.play(ids(&[1]), 0);
    e.stop();
    assert!(!e.state().ended);
    e.resume();
    e.next();
    e.clear();
    assert!(!e.state().ended);
}

/// A mix goes from the closest track on: shuffling is turned off.
#[test]
fn a_mix_plays_in_its_order() {
    let (mut e, _) = engine(Shelf::default());
    e.set_shuffle(true);
    let origin = Origin::Mix {
        name: "Track 4".into(),
    };
    e.play_in_order(ids(&[4, 2, 7, 1, 9]), 0, Some(origin.clone()));
    let coming: Vec<TrackId> = e.coming(9).into_iter().map(|(_, id)| id).collect();
    assert_eq!(coming, ids(&[2, 7, 1, 9]));
    let state = e.state();
    assert!(!state.shuffle && state.playing);
    assert_eq!(state.origin, Some(origin));
}
