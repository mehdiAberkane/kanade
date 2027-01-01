//! The built-in player's engine (KAN-8): it plays the queue's tracks one
//! after the other on an output, the next one added a few seconds before
//! the end of the current one so that they follow without a gap. The
//! output (Windows' sound, or a fake in the tests) and the library (where a
//! track's file is, what to show of it) come from outside.
//!
//! Two tracks blend (KAN-92): the next one gets a sink of its own a few
//! seconds ahead, paused, then fades in as the current one fades out
//! (`Leaving`); a track left for another (« Suivant ») fades out instead
//! of being cut. A sleep timer stops the player, its volume lowered over
//! the last minute.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, TryRecvError};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};

use super::crossfade::Crossfade;
use super::equalizer::Equalizer;
use super::gain::{Applied, Level, Leveling, Tags};
use super::keeper::Keep;
use super::listening::{Heard, Listening, TELL_EVERY};
use super::origin::Origin;
use super::queue::{Place, Queue, Repeat, Shuffler, Taken};
use super::sleep::{self, Sleep, Sleeping};
use crate::library::TrackId;

/// The next track is added this long before the end of the current one.
pub const PRELOAD: Duration = Duration::from_secs(5);
/// « Précédent » past this point starts the track again.
pub const RESTART_AFTER: Duration = Duration::from_secs(3);
/// Tracks that cannot be played, one after the other, before the player stops
/// instead of going through the whole queue.
pub const MAX_FAILURES: usize = 3;
/// « Arrêt en fondu » (KAN-75): ticks (`super::TICK`) between the pause and
/// the stop, the fade of the pause (`super::fade::FADE`) over by then.
pub const FADE_TICKS: u8 = 2;
/// A sink faded out for good is kept this many ticks past its fade, at
/// most: its track should have ended by then (KAN-92).
const LEAVING_SPARE_TICKS: u32 = 4;

/// Why a sound did not come out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AudioError {
    /// No output to play on (no sound card, or Windows refused it).
    NoOutput { message: String },
    /// The file could not be decoded.
    Unreadable { message: String },
}

/// A track's sound being opened on a thread of its own (KAN-87).
pub type Opening<S> = Receiver<Result<S, AudioError>>;

/// Where the sound goes: Windows' default output, or a fake.
pub trait Output: Send {
    type Sink: Sink<Sound = Self::Sound>;
    /// A track's file, opened and decoded ahead, ready to be queued.
    type Sound: Send + 'static;
    /// A new sink on the output.
    fn sink(&mut self) -> Result<Self::Sink, AudioError>;
    /// Opens the file at `path` and starts decoding it. It reads the disk,
    /// which may take long: a disk asleep, a NAS.
    fn open(&self, path: &Path) -> Result<Self::Sound, AudioError>;
    /// As `open`, on a thread of its own: the next track is opened while
    /// the engine, and every command, goes on (KAN-87).
    fn open_apart(&self, path: PathBuf) -> Opening<Self::Sound>;
    /// What became of the output the sinks play on since the last call
    /// (KAN-55); once it changed, the next sink opens Windows' output anew.
    fn changed(&mut self) -> Change;
    /// The equalizer every sink's sound goes through from now on (KAN-92).
    fn equalize(&mut self, equalizer: &Equalizer);
}

/// What became of the output while a track was loaded (KAN-55).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    /// Nothing: it plays on.
    Same,
    /// Windows moved its output to another device, the one played on still
    /// there (headphones plugged in): the sound follows.
    Moved,
    /// The device played on went (headphones unplugged, Bluetooth cut): the
    /// player pauses.
    Gone,
}

/// A queue of decoded tracks that plays on the output; dropped, it stops at
/// once (emptying it in place would wait for the output).
pub trait Sink: Send {
    /// What `Output::open` gives.
    type Sound;
    /// Queues `sound` after the tracks already queued, its samples
    /// multiplied by `level` (its ReplayGain, KAN-63) as it plays.
    fn queue(&mut self, sound: Self::Sound, level: &Level);
    /// Plays: a track from its start at once, a sound that had stopped
    /// faded in (KAN-76).
    fn play(&self);
    /// Fades out, then waits where the sound ended (KAN-76).
    fn pause(&self);
    /// Plays, fading in from silence over `over`, as the track before it
    /// fades out (KAN-92).
    fn blend_in(&self, over: Duration);
    /// Fades out for good over `over`, as the next track fades in.
    fn blend_out(&self, over: Duration);
    /// Fades out for good as a pause does: another track plays instead.
    fn let_out(&self);
    /// Seeks in the track playing.
    fn seek(&self, to: Duration) -> Result<(), AudioError>;
    /// Where the track playing is.
    fn position(&self) -> Duration;
    /// How many tracks are queued, the one playing included.
    fn len(&self) -> usize;
    fn set_volume(&self, volume: f32);
}

/// A track as the player needs it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playable {
    #[serde(skip)]
    pub path: PathBuf,
    pub id: TrackId,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
    pub has_cover: bool,
    /// Why the player cannot play it, if it cannot: its file is gone, or its
    /// format is one the decoder does not read.
    pub skip: Option<Skip>,
    /// The last scan could not read its file: the player still tries it in
    /// its turn, but never draws it to start a list (KAN-123).
    #[serde(skip)]
    pub unreadable: bool,
    /// Its ReplayGain tags (KAN-63).
    #[serde(skip)]
    pub gain: Tags,
    /// Its album, as `gain::album_key` names it: whether the tracks played
    /// around it are of its album.
    #[serde(skip)]
    pub album_key: Option<String>,
    /// Its disc and track numbers: whether the next track follows it in its
    /// album, gapless (KAN-92).
    #[serde(skip)]
    pub disc: Option<u32>,
    #[serde(skip)]
    pub number: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Skip {
    Gone,
    Format,
}

/// What the player keeps between two launches: its queue, and the rest.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Memory {
    pub queue: Queue,
    pub moment: Moment,
}

impl Memory {
    /// The queue as last kept, the track playing where `moment` says: the
    /// place is kept with it, more often than the queue (KAN-87).
    pub fn of(queue: Queue, moment: Moment) -> Self {
        let queue = match moment.place {
            Some(place) => queue.at_place(place),
            None => queue,
        };
        Self { queue, moment }
    }
}

/// What the player keeps of itself but its queue: where it is in the
/// track, its volume and its settings. A few hundred bytes, kept often,
/// where the queue (100,000 tracks played from a list) is kept only when it
/// changes (KAN-87).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Moment {
    /// Where the track playing is in the queue: none from a Kanade before
    /// KAN-87, whose queue kept it.
    pub place: Option<Place>,
    pub position_ms: u64,
    pub volume: f32,
    pub muted: bool,
    pub repeat: Repeat,
    /// The loudness evened out (KAN-63).
    pub leveling: Leveling,
    /// Where the queue was played from (KAN-96).
    pub origin: Option<Origin>,
    /// Settings › Lecture › Fondu enchaîné (KAN-92).
    pub crossfade: Crossfade,
    /// Settings › Lecture › Égaliseur (KAN-92).
    pub equalizer: Equalizer,
    /// Settings › Lecture › File sans fin (KAN-95): off by default, as in
    /// Ongaku.
    pub endless: bool,
    /// Settings › Lecture › Bouton « Précédent » (KAN-145): off by default,
    /// as in Ongaku (ONG-99).
    pub always_previous: bool,
}

/// Where the player finds the tracks, and keeps what it remembers.
pub trait Library: Send {
    /// The track `id`; None when it left the index.
    fn playable(&self, id: TrackId) -> Option<Playable>;
    /// Keeps `moment`, and `queue` when it changed since it was last kept:
    /// otherwise the queue kept stands. Called by the player's keeper, on
    /// its own thread, never with the engine held (KAN-87).
    fn remember(&self, moment: &Moment, queue: Option<&Queue>);
    fn recall(&self) -> Option<Memory>;
    /// Tracks close to `last`, none of `queued`, for an endless queue to go
    /// on with (KAN-95): none to add, the queue ends. Called on a thread of
    /// its own, never with the engine held.
    fn more_like(&self, _last: TrackId, _queued: &[TrackId]) -> Vec<TrackId> {
        Vec::new()
    }
}

/// What an endless queue that runs out asks its library for (KAN-95).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MoreWanted {
    /// The queue's version it is asked for: another by the time the tracks
    /// are found, they are not added.
    pub version: u64,
    /// The last track of the queue, the one to be close to.
    pub last: TrackId,
    pub queued: Vec<TrackId>,
}

/// An endless queue asks for more once this many tracks or fewer are left
/// after the one playing: Ongaku's.
const ENDLESS_WHEN_LEFT: usize = 2;

/// What the last problem was, for the player's bar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Notice {
    /// A track was skipped: gone, a format not read, or not decoded. By
    /// its id, the window offers one of a format not read to Windows' own
    /// player (KAN-101).
    Skipped {
        id: TrackId,
        title: String,
        reason: SkipReason,
    },
    /// Several tracks in a row could not be played: the player stopped.
    Stopped,
    NoOutput {
        message: String,
    },
    /// The output played on went (KAN-55): the player paused.
    OutputGone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SkipReason {
    Gone,
    Format,
    Unreadable,
}

/// The player as the interface shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerState {
    pub current: Option<Playable>,
    pub playing: bool,
    pub position_ms: u64,
    pub volume: f32,
    pub muted: bool,
    pub repeat: Repeat,
    pub shuffle: bool,
    /// The queue's length, and `at` where the one playing is in it. The
    /// queue itself (50,000 tracks played from a list) is asked for a window
    /// at a time, when `queue_version` changes.
    pub queue_length: usize,
    pub queue_version: u64,
    pub at: Option<usize>,
    pub notice: Option<Notice>,
    pub leveling: Leveling,
    /// The gain the track playing has; none until it is loaded.
    pub gain: Option<Applied>,
    /// « Arrêt après ce morceau » (KAN-75): the next track waits at its start.
    pub stop_after: bool,
    /// Where the queue was played from (KAN-96): none for files opened from
    /// the Explorer, or a queue emptied.
    pub origin: Option<Origin>,
    pub crossfade: Crossfade,
    pub equalizer: Equalizer,
    /// The sleep timer set (KAN-92).
    pub sleep: Option<Sleeping>,
    pub endless: bool,
    /// The queue played to its end, and waits there: « Continuer dans le
    /// même esprit » (KAN-95).
    pub ended: bool,
    pub always_previous: bool,
    /// Whether `refill` has rows to put back: « Annuler » is offered (KAN-175).
    pub can_refill: bool,
}

/// A track in the sink, and the gain it plays with.
struct Loaded {
    id: TrackId,
    tags: Tags,
    /// The track before or after it, as they play, is of its album.
    in_album: bool,
    applied: Applied,
    level: Level,
}

/// The next track in a sink of its own, paused, ready to blend in (KAN-92).
struct Upcoming<S> {
    sink: S,
    loaded: Loaded,
    /// How long the two tracks play together.
    length: Duration,
}

/// The next track's file, opened on a thread of its own while the current
/// one plays (KAN-87): the engine looks at each tick whether it is ready.
struct Preparing<S> {
    track: Playable,
    sound: Prepared<S>,
}

enum Prepared<S> {
    Opening(Opening<S>),
    Ready(S),
    Failed(AudioError),
}

impl<S> Prepared<S> {
    /// Ready, or failed, once the thread opening it answered.
    fn look(&mut self) {
        if let Self::Opening(opening) = self {
            *self = match opening.try_recv() {
                Ok(Ok(sound)) => Self::Ready(sound),
                Ok(Err(error)) => Self::Failed(error),
                Err(TryRecvError::Empty) => return,
                Err(TryRecvError::Disconnected) => Self::Failed(not_opened()),
            };
        }
    }

    /// The sound, waited for if it is still opening: the track plays now.
    fn wait(self) -> Result<S, AudioError> {
        match self {
            Self::Opening(opening) => opening.recv().unwrap_or_else(|_| Err(not_opened())),
            Self::Ready(sound) => Ok(sound),
            Self::Failed(error) => Err(error),
        }
    }
}

fn not_opened() -> AudioError {
    AudioError::Unreadable {
        message: "the file was not opened".to_owned(),
    }
}

/// A sink fading out for good (KAN-92): dropped once its track ended, or
/// after `ticks`.
struct Leaving<S> {
    sink: S,
    ticks: u32,
}

/// What was taken out of the queue: rows (KAN-175), or all of them by
/// « Vider » (KAN-176).
struct Removed {
    rows: Taken,
    origin: Option<Origin>,
    /// Where the track playing then was.
    at: Duration,
    playing: bool,
}

pub struct Engine<O: Output, L: Library> {
    output: O,
    library: L,
    sink: Option<O::Sink>,
    /// The tracks in the sink, in order: the current one, then the one
    /// added to follow it.
    loaded: Vec<Loaded>,
    /// The track playing or paused, as shown.
    current: Option<Playable>,
    queue: Queue,
    /// Moved on at each change of the queue (not of the track playing).
    queue_version: u64,
    /// The `queue_version` last handed to be kept: none at the start, so
    /// that the queue is written once, in its own key (KAN-87).
    kept_queue: Option<u64>,
    rng: Shuffler,
    playing: bool,
    volume: f32,
    muted: bool,
    repeat: Repeat,
    /// Where the current track starts once loaded (kept from the last
    /// launch, or a seek before it was loaded).
    start_at: Duration,
    failures: usize,
    notice: Option<Notice>,
    leveling: Leveling,
    /// While the current track is loaded again where it is: whether it was
    /// played as part of its album, kept so that its volume does not jump.
    kept_album: Option<(TrackId, bool)>,
    /// The playback of the current track (KAN-48): what was heard of it.
    listening: Option<Listening>,
    /// Time played not told yet.
    listened: Duration,
    /// What was heard since the last look (`take_heard`).
    heard: Vec<Heard>,
    /// « Arrêt en fondu » (KAN-75): ticks left before the track faded out
    /// stops; none at zero.
    fading_out: u8,
    /// « Arrêt après ce morceau » (KAN-75).
    stop_after: bool,
    /// Where the queue was played from (KAN-96); tracks added to it keep it.
    origin: Option<Origin>,
    /// The last rows taken out of the queue, for « Annuler »: until another
    /// queue plays.
    /// The newest at the end: Ctrl+Z puts them back one after the other (KAN-215).
    removed: Vec<Removed>,
    crossfade: Crossfade,
    equalizer: Equalizer,
    /// The next track, ready to blend in.
    upcoming: Option<Upcoming<O::Sink>>,
    /// The next track's file, opened apart before it is queued (KAN-87).
    preparing: Option<Preparing<O::Sound>>,
    /// Sinks fading out for good.
    leaving: Vec<Leaving<O::Sink>>,
    sleep: Option<Sleeping>,
    /// The volume as the sleep timer lowers it: 1 but in its last minute,
    /// and 0 once it paused the player, until it plays again.
    sleep_level: f32,
    /// Tracks close to the last ones are added as the queue runs out
    /// (KAN-95).
    endless: bool,
    /// The queue's version more tracks were last asked for: not asked again
    /// while the library had none to give.
    asked: Option<u64>,
    /// The queue ended by itself, or by « Suivant » on its last track.
    ended: bool,
    /// « Précédent » never starts the track again while one is before it
    /// (KAN-145).
    always_previous: bool,
}

impl<O: Output, L: Library> Engine<O, L> {
    /// The player as it was left, paused; `seed` shuffles.
    pub fn new(output: O, library: L, seed: u64) -> Self {
        let Memory { queue, moment } = library.recall().unwrap_or(Memory {
            queue: Queue::default(),
            moment: Moment {
                volume: 1.0,
                ..Moment::default()
            },
        });
        let equalizer = moment.equalizer.checked();
        let mut output = output;
        output.equalize(&equalizer);
        let mut engine = Self {
            output,
            library,
            sink: None,
            loaded: Vec::new(),
            current: None,
            queue: queue.checked(),
            queue_version: 0,
            kept_queue: None,
            rng: Shuffler::new(seed),
            playing: false,
            volume: moment.volume.clamp(0.0, 1.0),
            muted: moment.muted,
            repeat: moment.repeat,
            start_at: Duration::from_millis(moment.position_ms),
            failures: 0,
            notice: None,
            leveling: moment.leveling.checked(),
            kept_album: None,
            listening: None,
            listened: Duration::ZERO,
            heard: Vec::new(),
            fading_out: 0,
            stop_after: false,
            origin: moment.origin,
            removed: Vec::new(),
            crossfade: moment.crossfade.checked(),
            equalizer,
            upcoming: None,
            preparing: None,
            leaving: Vec::new(),
            sleep: None,
            sleep_level: 1.0,
            endless: moment.endless,
            asked: None,
            ended: false,
            always_previous: moment.always_previous,
        };
        engine.current = engine
            .queue
            .current()
            .and_then(|id| engine.library.playable(id));
        engine
    }

    pub fn state(&self) -> PlayerState {
        PlayerState {
            current: self.current.clone(),
            playing: self.playing,
            position_ms: duration_ms(self.position()),
            volume: self.volume,
            muted: self.muted,
            repeat: self.repeat,
            shuffle: self.queue.shuffled(),
            queue_length: self.queue.tracks().len(),
            queue_version: self.queue_version,
            at: self.queue.position(),
            notice: self.notice.clone(),
            leveling: self.leveling,
            gain: self.loaded.first().map(|loaded| loaded.applied),
            stop_after: self.stop_after,
            origin: self.origin.clone(),
            crossfade: self.crossfade,
            equalizer: self.equalizer,
            sleep: self.sleep.clone(),
            endless: self.endless,
            ended: self.ended(),
            always_previous: self.always_previous,
            can_refill: !self.removed.is_empty(),
        }
    }

    /// The queue, by id, in its order.
    pub fn queue(&self) -> &[TrackId] {
        self.queue.tracks()
    }

    /// The tracks that play after the current one, `count` at most, in the
    /// order they play.
    pub fn coming(&self, count: usize) -> Vec<(usize, TrackId)> {
        self.queue.coming(count, self.repeat)
    }

    /// Where the current track is.
    pub fn position(&self) -> Duration {
        match &self.sink {
            Some(sink) if !self.loaded.is_empty() => sink.position(),
            _ => self.start_at,
        }
    }

    pub fn playing(&self) -> bool {
        self.playing
    }

    /// The library the tracks come from: the player's keeper writes there.
    pub fn library(&self) -> &L {
        &self.library
    }

    /// What is kept for the next launch, but the queue.
    pub fn moment(&self) -> Moment {
        Moment {
            place: Some(self.queue.place()),
            position_ms: duration_ms(self.position()),
            volume: self.volume,
            muted: self.muted,
            repeat: self.repeat,
            leveling: self.leveling,
            origin: self.origin.clone(),
            crossfade: self.crossfade,
            equalizer: self.equalizer,
            endless: self.endless,
            always_previous: self.always_previous,
        }
    }

    /// Plays `ids`, from the one at `start`, instead of the queue: files
    /// opened from the Explorer, from no list.
    pub fn play(&mut self, ids: Vec<TrackId>, start: usize) {
        self.play_from(ids, start, None);
    }

    /// Plays `ids` of a list, from the one at `start`, instead of the queue;
    /// `origin` says which list (KAN-96).
    pub fn play_from(&mut self, ids: Vec<TrackId>, start: usize, origin: Option<Origin>) {
        self.origin = origin;
        self.removed.clear();
        self.queue.replace(ids, start, &mut self.rng);
        self.queue_version += 1;
        self.failures = 0;
        self.start_current(Duration::ZERO);
    }

    /// Shuffled, `items` in a random order, and true; as they were, and
    /// false, when the queue plays in order.
    pub fn shuffle_as_played<T>(&mut self, items: &mut [T]) -> bool {
        let shuffled = self.queue.shuffled();
        if shuffled {
            self.rng.shuffle(items);
        }
        shuffled
    }

    /// As `play_from`, in the order given: a mix (KAN-95) goes from the
    /// closest on, so that shuffling is turned off, as in Ongaku.
    pub fn play_in_order(&mut self, ids: Vec<TrackId>, start: usize, origin: Option<Origin>) {
        self.queue.set_shuffle(false, &mut self.rng);
        self.play_from(ids, start, origin);
    }

    /// `ids` played after the current track, or at the end of the queue.
    pub fn enqueue(&mut self, ids: &[TrackId], next: bool) {
        if next {
            self.queue.play_next(ids);
        } else {
            self.queue.append(ids);
        }
        self.queue_version += 1;
        self.follow_queue();
    }

    pub fn toggle(&mut self) {
        if self.playing {
            self.pause();
        } else {
            self.resume();
        }
    }

    pub fn pause(&mut self) {
        if let Some(sink) = &self.sink {
            sink.pause();
        }
        // A track blending out goes with a pause's fade.
        for leaving in &mut self.leaving {
            leaving.sink.pause();
            leaving.ticks = leaving.ticks.min(u32::from(FADE_TICKS));
        }
        self.playing = false;
        self.tell_listened();
    }

    /// Plays on from where it is; the current track loaded if it is not.
    pub fn resume(&mut self) {
        self.fading_out = 0;
        if self.notice == Some(Notice::OutputGone) {
            self.notice = None;
        }
        if self.sleep.is_none() && self.sleep_level < 1.0 {
            // Paused by the sleep timer: at full volume again.
            self.sleep_level = 1.0;
            self.apply_volume();
        }
        if self.queue.begin() {
            // Tracks wait in the queue, none of them current: from the first
            // one (KAN-183).
            self.failures = 0;
            self.start_current(Duration::ZERO);
        } else if self.loaded.is_empty() {
            // The same playback, if the track was (an output lost, KAN-55).
            let at = self.start_at;
            self.load_current(at, true);
            self.follow_listening(false);
        } else if let Some(sink) = &self.sink {
            sink.play();
            self.playing = true;
        }
    }

    /// « Suivant »: a skip of the track, if its playback had not counted.
    pub fn next(&mut self) {
        if let Some(listening) = self.listening.take()
            && !listening.counted()
        {
            self.heard.push(Heard::Skipped(listening.id));
        }
        let next = self.advance_queue(true);
        self.failures = 0;
        self.go_to(next);
    }

    /// « Précédent »: the start of the track past a few seconds, else the
    /// track before; always the track before with the setting on, while
    /// there is one (KAN-145). One that cannot be played is passed going
    /// back (KAN-146).
    pub fn previous(&mut self) {
        let restart = self.position() > RESTART_AFTER
            && !(self.always_previous && self.queue.has_before(self.repeat));
        if restart || self.queue.current().is_none() {
            self.seek(Duration::ZERO);
            return;
        }
        let from = self.queue.position();
        self.queue.back(self.repeat);
        self.failures = 0;
        self.load_going(Duration::ZERO, true, from);
        self.follow_listening(true);
    }

    /// Plays the track at `position` in the queue.
    pub fn jump(&mut self, position: usize) {
        if let Some(id) = self.queue.jump(position) {
            self.failures = 0;
            self.go_to(Some(id));
        }
    }

    /// « Lecture » (X, KAN-75): the current track again from its start while
    /// it plays, else it plays on.
    pub fn play_current(&mut self) {
        if self.playing {
            self.seek(Duration::ZERO);
        } else {
            self.resume();
        }
    }

    /// « Stop » (V, KAN-75): silent at once, the current track waiting at its
    /// start. « Lecture » plays it again, a new playback.
    pub fn stop(&mut self) {
        self.stop_after = false;
        self.halt();
    }

    /// « Arrêt en fondu » (Shift+V, KAN-75): fades out as « Pause » does,
    /// then stops once the sound is gone (`tick`).
    pub fn fade_out(&mut self) {
        if self.playing {
            self.pause();
            self.fading_out = FADE_TICKS;
        } else {
            self.stop();
        }
    }

    /// « Arrêt après ce morceau » (Ctrl+V, KAN-75): at its end, the next
    /// track waits at its start instead of playing; none is added ahead.
    pub fn set_stop_after(&mut self, on: bool) {
        self.stop_after = on;
        if on {
            self.drop_preloaded();
        }
    }

    /// The sleep timer (KAN-92), or none. A timer at the end of a track
    /// lets the next one wait: none is added ahead.
    pub fn set_sleep(&mut self, sleep: Option<Sleep>) {
        self.sleep = sleep
            .and_then(Sleep::checked)
            .map(|sleep| Sleeping::new(sleep, Instant::now(), SystemTime::now()));
        if self.sleep.is_some() {
            self.drop_preloaded();
            self.follow_sleep();
        } else if self.playing {
            // Turned off in its last minute: at full volume again.
            self.set_sleep_level(1.0);
        }
    }

    /// Crossfade otherwise (KAN-92): from the next track on.
    pub fn set_crossfade(&mut self, crossfade: Crossfade) {
        self.crossfade = crossfade.checked();
        self.drop_preloaded();
    }

    /// The equalizer otherwise (KAN-92): heard at once.
    pub fn set_equalizer(&mut self, equalizer: Equalizer) {
        self.equalizer = equalizer.checked();
        self.output.equalize(&self.equalizer);
    }

    /// Settings › Lecture › File sans fin (KAN-95).
    pub fn set_endless(&mut self, on: bool) {
        self.endless = on;
        self.asked = None;
    }

    /// Settings › Lecture › Bouton « Précédent » (KAN-145).
    pub fn set_always_previous(&mut self, on: bool) {
        self.always_previous = on;
    }

    /// Whether an endless queue needs more tracks (KAN-95): it plays, few
    /// are left, and nothing stops the player before its end. Ongaku's
    /// `EndlessQueueRules`.
    fn runs_out(&self) -> bool {
        self.endless
            && self.playing
            && self.repeat == Repeat::Off
            && !self.stop_after
            && self
                .sleep
                .as_ref()
                .is_none_or(|sleeping| matches!(sleeping.sleep, Sleep::Minutes { .. }))
            && self.queue.left() <= ENDLESS_WHEN_LEFT
    }

    /// What an endless queue that runs out asks for, once for each queue.
    pub fn wants_more(&mut self) -> Option<MoreWanted> {
        if self.asked == Some(self.queue_version) || !self.runs_out() {
            return None;
        }
        let last = self.queue.last()?;
        self.asked = Some(self.queue_version);
        Some(MoreWanted {
            version: self.queue_version,
            last,
            queued: self.queue.tracks().to_vec(),
        })
    }

    /// The tracks found for `version` of the queue, added at its end if it
    /// still needs them; true then.
    pub fn extend(&mut self, version: u64, ids: &[TrackId]) -> bool {
        if !self.runs_out() {
            // Paused, or repeated, meanwhile: asked again once it needs more.
            self.asked = None;
            return false;
        }
        if version != self.queue_version || ids.is_empty() {
            return false;
        }
        self.enqueue(ids, false);
        true
    }

    /// Whether the queue ended, and waits on its last track (KAN-95).
    fn ended(&self) -> bool {
        self.ended && !self.playing && self.queue.current().is_some() && self.queue.left() == 0
    }

    /// The last track of a queue that ended, its version and its tracks:
    /// what « Continuer dans le même esprit » looks for tracks with.
    pub fn after_the_end(&self) -> Option<MoreWanted> {
        Some(MoreWanted {
            version: self.queue_version,
            last: self.queue.last().filter(|_| self.ended())?,
            queued: self.queue.tracks().to_vec(),
        })
    }

    /// « Continuer dans le même esprit »: `ids` added to the queue that
    /// ended, and played. Nothing when it changed or plays again meanwhile.
    pub fn go_on(&mut self, version: u64, ids: &[TrackId]) {
        if version == self.queue_version && self.ended() && !ids.is_empty() {
            self.enqueue(ids, false);
            self.next();
        }
    }

    /// Moves `by` in the current track, back or `forward`, never past its
    /// last second: « Suivant » goes to the next one.
    pub fn seek_by(&mut self, forward: bool, by: Duration) {
        let at = self.position();
        let to = if forward {
            at + by
        } else {
            at.saturating_sub(by)
        };
        let end = self
            .current
            .as_ref()
            .and_then(|track| track.duration_ms)
            .map(|ms| Duration::from_millis(ms).saturating_sub(Duration::from_secs(1)));
        self.seek(end.map_or(to, |end| to.min(end)));
    }

    pub fn seek(&mut self, to: Duration) {
        let seeked = match &self.sink {
            Some(sink) if !self.loaded.is_empty() => sink.seek(to).is_ok(),
            _ => false,
        };
        if !seeked {
            self.start_at = to;
        }
        if let Some(listening) = &mut self.listening {
            listening.moved(to);
        }
        // Past the preload point, the track added is dropped: it is added again.
        self.drop_preloaded();
    }

    /// Takes the rows at `positions` out of the queue; `refill` puts them
    /// back. The one playing with them, the next one plays.
    pub fn remove(&mut self, positions: &[usize]) {
        let rows: BTreeSet<usize> = positions.iter().copied().collect();
        self.take_out(|place| rows.contains(&place));
    }

    /// « Retirer la suite » (KAN-175): the rows under the one at `position`,
    /// but the one playing, which goes on.
    pub fn remove_after(&mut self, position: usize) {
        let current = self.queue.position();
        self.take_out(|place| place > position && Some(place) != current);
    }

    /// Empties the queue and stops; `refill` puts it back.
    pub fn clear(&mut self) {
        self.take_out(|_| true);
    }

    fn take_out(&mut self, gone: impl Fn(usize) -> bool) {
        let (at, playing) = (self.position(), self.playing);
        let rows = self.queue.take(gone);
        if rows.is_empty() {
            return;
        }
        let had_current = rows.had_current();
        self.removed.push(Removed {
            rows,
            origin: self.origin.clone(),
            at,
            playing,
        });
        self.queue_version += 1;
        if self.queue.tracks().is_empty() {
            self.origin = None;
            self.unload();
            self.end_listening();
            self.playing = false;
            self.current = None;
            self.start_at = Duration::ZERO;
        } else if !had_current {
            self.follow_queue();
        } else if self.playing {
            self.go_to(self.queue.current());
        } else {
            self.unload();
            self.end_listening();
            self.current = self
                .queue
                .current()
                .and_then(|id| self.library.playable(id));
            self.start_at = Duration::ZERO;
        }
    }

    /// « Annuler »: the rows last taken out, back where they were (KAN-175,
    /// KAN-176); again, those taken out before (KAN-215). What plays goes on; with nothing left to play since, the
    /// track that played is where it was, playing if it played. Nothing once
    /// another queue took its place.
    pub fn refill(&mut self) {
        let Some(removed) = self.removed.pop() else {
            return;
        };
        self.origin = self.origin.take().or(removed.origin);
        self.queue_version += 1;
        if !self.queue.put_back(&removed.rows) {
            self.follow_queue();
            return;
        }
        self.failures = 0;
        if removed.playing {
            self.start_current(removed.at);
        } else {
            self.start_at = removed.at;
            self.current = self
                .queue
                .current()
                .and_then(|id| self.library.playable(id));
        }
    }

    /// Moves the rows at `positions` together before the one at `before`
    /// (the queue's length: at its end).
    pub fn move_rows(&mut self, positions: &[usize], before: usize) {
        self.queue.move_rows(positions, before);
        self.queue_version += 1;
        self.follow_queue();
    }

    pub fn set_volume(&mut self, volume: f32) {
        self.volume = volume.clamp(0.0, 1.0);
        self.apply_volume();
    }

    pub fn set_muted(&mut self, muted: bool) {
        self.muted = muted;
        self.apply_volume();
    }

    pub fn set_repeat(&mut self, repeat: Repeat) {
        self.repeat = repeat;
        self.follow_queue();
    }

    pub fn set_shuffle(&mut self, shuffle: bool) {
        self.queue.set_shuffle(shuffle, &mut self.rng);
        self.queue_version += 1;
        self.follow_queue();
    }

    /// Evens out the loudness otherwise (KAN-63): heard at once, on the
    /// track playing and on the one added to follow it.
    pub fn set_leveling(&mut self, leveling: Leveling) {
        self.leveling = leveling.checked();
        for loaded in &mut self.loaded {
            loaded.applied = self.leveling.apply(&loaded.tags, loaded.in_album);
            loaded.level.set(loaded.applied.factor());
        }
    }

    /// Called a few times a second while it plays: the next track added
    /// before the end of the current one, and the queue moved on when it
    /// ends. True when the track changed (or the player stopped).
    pub fn tick(&mut self) -> bool {
        if self.fading_out > 0 {
            self.fading_out -= 1;
            if self.fading_out == 0 {
                self.stop();
                return true;
            }
        }
        self.leaving.retain_mut(|leaving| {
            leaving.ticks = leaving.ticks.saturating_sub(1);
            leaving.ticks > 0 && leaving.sink.len() > 0
        });
        if self.follow_sleep() {
            return true;
        }
        let Some(queued) = self.sink.as_ref().map(Sink::len) else {
            return false;
        };
        let ended = self.loaded.len().saturating_sub(queued);
        if ended == 0 {
            self.listen();
        }
        if self.follow_output() {
            return true;
        }
        if ended > 0 {
            // The current track ended: the one added after it plays, or nothing.
            let sleeps = self.sleep_stops_here();
            self.end_listening();
            self.loaded.drain(..ended);
            let next = self.advance_queue(false);
            self.failures = 0;
            if std::mem::take(&mut self.stop_after) || sleeps {
                if sleeps {
                    self.sleep = None;
                }
                self.halt();
            } else if next.is_some() && next == self.loaded.first().map(|loaded| loaded.id) {
                self.current = next.and_then(|id| self.library.playable(id));
                self.follow_listening(true);
            } else {
                self.go_to(next);
            }
            return true;
        }
        if self.blend() {
            return true;
        }
        self.preload();
        false
    }

    /// The time left in the current track, if its length is known.
    fn left(&self) -> Option<Duration> {
        let whole = Duration::from_millis(self.current.as_ref()?.duration_ms?);
        Some(whole.saturating_sub(self.position()))
    }

    /// The sleep timer followed (KAN-92): the volume lowered over its last
    /// minute, and the player paused once a timer of minutes ended. True
    /// when it paused it.
    fn follow_sleep(&mut self) -> bool {
        let Some(sleeping) = &self.sleep else {
            return false;
        };
        let left = match sleeping.left(Instant::now()) {
            Some(left) => Some(left),
            None => self
                .left()
                .filter(|left| *left <= sleep::FADE && self.sleep_stops_here()),
        };
        let level = left.map_or(1.0, sleep::level);
        if left.is_some_and(|left| left.is_zero()) && sleeping.ends.is_some() {
            // Silent already: paused there, at full volume again once played.
            self.sleep = None;
            self.set_sleep_level(0.0);
            if self.playing {
                self.pause();
            }
            return true;
        }
        self.set_sleep_level(level);
        false
    }

    fn set_sleep_level(&mut self, level: f32) {
        if (level - self.sleep_level).abs() > f32::EPSILON {
            self.sleep_level = level;
            self.apply_volume();
        }
    }

    /// Whether the sleep timer stops the player at the end of the current
    /// track: at the end of the track, of its album, or of the queue.
    fn sleep_stops_here(&self) -> bool {
        let Some(sleeping) = &self.sleep else {
            return false;
        };
        let next = self.queue.coming(1, Repeat::Off).first().map(|&(_, id)| id);
        match sleeping.sleep {
            Sleep::Minutes { .. } => false,
            Sleep::Track => true,
            Sleep::Queue => next.is_none(),
            Sleep::Album => {
                let album = self.current.as_ref().and_then(|c| c.album_key.as_ref());
                album.is_none()
                    || next
                        .and_then(|id| self.library.playable(id))
                        .and_then(|t| t.album_key)
                        .as_ref()
                        != album
            }
        }
    }

    /// The next track ready, and the current one near its end: the two
    /// blend (KAN-92), the next one current from now on. True when it did.
    fn blend(&mut self) -> bool {
        let starts = self
            .upcoming
            .as_ref()
            .zip(self.left())
            .is_some_and(|(upcoming, left)| self.playing && left <= upcoming.length);
        if !starts {
            return false;
        }
        let Some(upcoming) = self.upcoming.take() else {
            return false;
        };
        if let Some(sink) = self.sink.take() {
            sink.blend_out(upcoming.length);
            let ticks = upcoming.length.as_millis() / super::TICK.as_millis().max(1);
            self.leaving.push(Leaving {
                sink,
                ticks: u32::try_from(ticks).unwrap_or(u32::MAX) + LEAVING_SPARE_TICKS,
            });
        }
        // The track ending was heard up to here: what it plays on as it
        // fades is not counted again, the next one's time is.
        self.listening = None;
        upcoming.sink.blend_in(upcoming.length);
        self.sink = Some(upcoming.sink);
        self.loaded = vec![upcoming.loaded];
        let next = self.advance_queue(false);
        self.failures = 0;
        self.current = next.and_then(|id| self.library.playable(id));
        self.follow_listening(true);
        true
    }

    /// What was heard since the last call (KAN-48): playbacks counted,
    /// skips, time played.
    pub fn take_heard(&mut self) -> Vec<Heard> {
        std::mem::take(&mut self.heard)
    }

    /// The time played not told yet is told: Kanade closes.
    pub fn tell_listened(&mut self) {
        if !self.listened.is_zero() {
            self.heard.push(Heard::Listened(self.listened));
            self.listened = Duration::ZERO;
        }
    }

    /// While it plays: what played since the last look is heard, and the
    /// playback counted once heard long enough.
    fn listen(&mut self) {
        if !self.playing {
            if let Some(listening) = &mut self.listening {
                listening.rest();
            }
            return;
        }
        let position = self.position();
        let Some(listening) = &mut self.listening else {
            return;
        };
        let (played, counted) = listening.hear(position, Instant::now());
        let (id, half) = (listening.id, listening.half());
        self.note(played, counted.then_some(id), half.then_some(id));
    }

    /// `played` was heard, the playback of `counted` counted, and that of
    /// `half` was heard as far as ListenBrainz asks (KAN-95).
    fn note(&mut self, played: Duration, counted: Option<TrackId>, half: Option<TrackId>) {
        self.heard.extend(counted.map(Heard::Played));
        self.heard.extend(half.map(Heard::Half));
        self.listened += played;
        if self.listened >= TELL_EVERY {
            self.tell_listened();
        }
    }

    /// The playback of the current track ends: what was left of a track
    /// that ended is heard.
    fn end_listening(&mut self) {
        if let Some(mut listening) = self.listening.take() {
            let ended = self.loaded.len() > self.sink.as_ref().map_or(0, Sink::len);
            if ended && self.loaded.first().is_some_and(|l| l.id == listening.id) {
                let (played, counted) = listening.end(Instant::now());
                let (id, half) = (listening.id, listening.half());
                self.note(played, counted.then_some(id), half.then_some(id));
            }
        }
        self.tell_listened();
    }

    /// A playback for the track loaded: a new one when `fresh`, else the
    /// one before goes on if it was of this track.
    fn follow_listening(&mut self, fresh: bool) {
        let loaded = self.loaded.first().map(|loaded| loaded.id);
        if !fresh && self.listening.as_ref().map(|l| l.id) == loaded {
            return;
        }
        self.end_listening();
        let duration = self
            .current
            .as_ref()
            .and_then(|current| current.duration_ms)
            .map(Duration::from_millis);
        let at = self.position();
        self.listening = loaded.map(|id| Listening::new(id, duration, at));
    }

    /// The track the queue now has as current, played from `at`: a new
    /// playback.
    fn start_current(&mut self, at: Duration) {
        self.load_current(at, true);
        self.follow_listening(true);
    }

    /// The track the queue now has as current, loaded at `at`, and played
    /// if `play`. Never played then paused: the pause would fade out a sound
    /// that had just started (KAN-76).
    fn load_current(&mut self, at: Duration, play: bool) {
        self.load_going(at, play, None);
    }

    /// As `load_current`. A track that cannot be played is passed: the queue
    /// goes on, or back when it went back from the track at `back_from`
    /// (KAN-146).
    fn load_going(&mut self, at: Duration, play: bool, mut back_from: Option<usize>) {
        self.let_out();
        if play {
            // What was said of the track before is over (KAN-176).
            self.notice = None;
            self.ended = false;
            self.fading_out = 0;
            if self.sleep.is_none() {
                // Paused by the sleep timer, then played: at full volume.
                self.sleep_level = 1.0;
            }
        }
        self.start_at = at;
        let mut unread = 0;
        while let Some(id) = self.queue.current() {
            match self.load(id) {
                Ok(()) => {
                    let sink = self.sink.as_ref().map(|sink| {
                        if !at.is_zero() {
                            // A position that cannot be reached: from the start.
                            let _ = sink.seek(at);
                        }
                        if play {
                            sink.play();
                        }
                    });
                    self.playing = sink.is_some() && play;
                    self.start_at = Duration::ZERO;
                    return;
                }
                Err(NotLoaded::NoOutput(notice)) => {
                    self.notice = Some(notice);
                    self.playing = false;
                    return;
                }
                // Nothing is wrong with it: the queue goes on, however many
                // follow each other (KAN-101), but once around it.
                Err(NotLoaded::Format) => {
                    unread += 1;
                    if unread >= self.queue.tracks().len() || self.pass(&mut back_from).is_none() {
                        break;
                    }
                }
                Err(NotLoaded::Failed) => {
                    self.failures += 1;
                    if self.failures >= MAX_FAILURES {
                        self.notice = Some(Notice::Stopped);
                        self.playing = false;
                        return;
                    }
                    if self.pass(&mut back_from).is_none() {
                        break;
                    }
                }
            }
        }
        self.playing = false;
    }

    /// The queue moves off its current track, which cannot be played: on to
    /// the next one, or back once more until it is where it went back from
    /// (nothing before it plays, or once around), and on from there.
    fn pass(&mut self, back_from: &mut Option<usize>) -> Option<TrackId> {
        if self.queue.position() == *back_from {
            *back_from = None;
        }
        let Some(from) = *back_from else {
            return self.advance_queue(true);
        };
        if self.queue.has_before(self.repeat) {
            self.queue.back(self.repeat)
        } else {
            self.queue.jump(from)
        }
    }

    /// Plays `id` (the queue's current track), or stops at the end.
    fn go_to(&mut self, id: Option<TrackId>) {
        if id.is_some() {
            self.start_current(Duration::ZERO);
        } else {
            // The end of the queue: back to the start of its last track, paused.
            self.halt();
            self.ended = true;
        }
    }

    /// Silent, the queue's current track waiting at its start.
    fn halt(&mut self) {
        self.unload();
        self.end_listening();
        self.sleep_level = 1.0;
        self.playing = false;
        self.fading_out = 0;
        self.start_at = Duration::ZERO;
        self.current = self
            .queue
            .current()
            .and_then(|id| self.library.playable(id));
    }

    /// Puts `id` in the sink, alone. When the track cannot be played, the
    /// notice says why.
    fn load(&mut self, id: TrackId) -> Result<(), NotLoaded> {
        let track = self.library.playable(id);
        self.current.clone_from(&track);
        let Some(track) = track else {
            return Err(NotLoaded::Failed);
        };
        if let Some(skip) = track.skip {
            let (reason, why) = match skip {
                Skip::Gone => (SkipReason::Gone, NotLoaded::Failed),
                Skip::Format => (SkipReason::Format, NotLoaded::Format),
            };
            self.skipped(&track, reason);
            return Err(why);
        }
        if self.sink.is_none() {
            match self.output.sink() {
                Ok(sink) => self.sink = Some(sink),
                Err(AudioError::NoOutput { message } | AudioError::Unreadable { message }) => {
                    return Err(NotLoaded::NoOutput(Notice::NoOutput { message }));
                }
            }
        }
        self.apply_volume();
        let loaded = self.leveled(&track, false);
        // Opened already, or opening, as the next track: not opened twice.
        let sound = match self.preparing.take() {
            Some(preparing) if preparing.track.id == id => preparing.sound.wait(),
            _ => self.output.open(&track.path),
        };
        let Ok(sound) = sound else {
            self.skipped(&track, SkipReason::Unreadable);
            return Err(NotLoaded::Failed);
        };
        let sink = self.sink.as_mut().ok_or(NotLoaded::Failed)?;
        sink.queue(sound, &loaded.level);
        self.loaded = vec![loaded];
        Ok(())
    }

    /// `track`, the current one or the one to follow it (`upcoming`), with
    /// the gain it plays with.
    fn leveled(&self, track: &Playable, upcoming: bool) -> Loaded {
        let kept = self
            .kept_album
            .filter(|(id, _)| !upcoming && *id == track.id)
            .map(|(_, in_album)| in_album);
        let in_album = kept.unwrap_or_else(|| {
            track.album_key.is_some()
                && self
                    .queue
                    .around(upcoming, self.repeat)
                    .into_iter()
                    .flatten()
                    .filter(|&id| id != track.id)
                    .any(|id| {
                        self.library
                            .playable(id)
                            .is_some_and(|other| other.album_key == track.album_key)
                    })
        });
        let applied = self.leveling.apply(&track.gain, in_album);
        Loaded {
            id: track.id,
            tags: track.gain,
            in_album,
            applied,
            level: Level::new(applied.factor()),
        }
    }

    fn skipped(&mut self, track: &Playable, reason: SkipReason) {
        self.notice = Some(Notice::Skipped {
            id: track.id,
            title: track.title.clone(),
            reason,
        });
    }

    /// Near the end of the current track, the next one: added to the sink
    /// to follow it gapless, or ready in a sink of its own to blend in
    /// (KAN-92). Its file is opened on a thread of its own, and queued at a
    /// later tick once it is (KAN-87): a disk asleep holds no command. One
    /// that fails is left to the end of the current track, where it is
    /// skipped.
    fn preload(&mut self) {
        if !self.playing || self.loaded.len() != 1 || self.upcoming.is_some() || self.stop_after {
            return;
        }
        let Some(left) = self.left() else {
            return;
        };
        if left > PRELOAD + self.crossfade.longest() {
            return;
        }
        let Some(next) = self.queue.upcoming(self.repeat) else {
            return;
        };
        if self.sleep_stops_here() {
            return;
        }
        if self.preparing.as_ref().is_none_or(|p| p.track.id != next) {
            self.preparing = self
                .library
                .playable(next)
                .filter(|track| track.skip.is_none())
                .map(|track| Preparing {
                    sound: Prepared::Opening(self.output.open_apart(track.path.clone())),
                    track,
                });
        }
        let Some(preparing) = &mut self.preparing else {
            return;
        };
        preparing.sound.look();
        let blend = self
            .current
            .as_ref()
            .and_then(|current| self.crossfade.between(current, &preparing.track));
        if blend.is_none() && left > PRELOAD {
            return;
        }
        let Some(Preparing {
            track,
            sound: Prepared::Ready(sound),
        }) = self
            .preparing
            .take_if(|p| matches!(p.sound, Prepared::Ready(_)))
        else {
            return;
        };
        let loaded = self.leveled(&track, true);
        match blend {
            Some(length) => {
                // A sink of its own, paused: its track decoded ahead.
                let Ok(mut sink) = self.output.sink() else {
                    return;
                };
                sink.set_volume(self.volume_heard());
                sink.queue(sound, &loaded.level);
                self.upcoming = Some(Upcoming {
                    sink,
                    loaded,
                    length,
                });
            }
            None => {
                if let Some(sink) = &mut self.sink {
                    sink.queue(sound, &loaded.level);
                    self.loaded.push(loaded);
                }
            }
        }
    }

    /// The queue changed: a track added to follow the current one that no
    /// longer comes next is dropped (the current one reloaded where it is).
    fn follow_queue(&mut self) {
        let upcoming = self.queue.upcoming(self.repeat);
        if self
            .preparing
            .as_ref()
            .is_some_and(|p| Some(p.track.id) != upcoming)
        {
            self.preparing = None;
        }
        if self.loaded.len() > 1 && self.loaded.get(1).map(|loaded| loaded.id) != upcoming {
            self.drop_preloaded();
        }
        if self
            .upcoming
            .as_ref()
            .is_some_and(|ready| Some(ready.loaded.id) != upcoming)
        {
            self.upcoming = None;
        }
        if self.queue.current().is_none() && self.current.is_some() {
            self.clear_current();
        }
    }

    /// Windows' output changed under the track loaded (KAN-55): playing, it
    /// follows a new output where it is; it pauses when the one it played on
    /// went. True when it did either.
    fn follow_output(&mut self) -> bool {
        match self.output.changed() {
            Change::Same => false,
            Change::Moved if self.playing => {
                self.reload();
                true
            }
            change => {
                if change == Change::Gone && self.playing {
                    self.notice = Some(Notice::OutputGone);
                }
                // Unloaded where it is: « Lecture » opens Windows' output then.
                self.start_at = self.position();
                self.unload();
                self.playing = false;
                true
            }
        }
    }

    fn drop_preloaded(&mut self) {
        self.upcoming = None;
        if self.loaded.len() < 2 {
            return;
        }
        self.reload();
    }

    /// The current track loaded again where it is, playing or paused as it
    /// was, with the gain it had.
    fn reload(&mut self) {
        let at = self.position();
        let playing = self.playing;
        self.kept_album = self
            .loaded
            .first()
            .map(|loaded| (loaded.id, loaded.in_album));
        // The same playback, unless another track came instead.
        self.load_current(at, playing);
        self.follow_listening(false);
        self.kept_album = None;
        if !playing {
            self.pause();
        }
    }

    fn clear_current(&mut self) {
        self.unload();
        self.end_listening();
        self.current = None;
        self.playing = false;
    }

    /// Every sink goes, silent at once.
    fn unload(&mut self) {
        self.sink = None;
        self.loaded.clear();
        self.upcoming = None;
        self.preparing = None;
        self.leaving.clear();
    }

    /// The sink playing is let out, fading as a pause does (KAN-92), rather
    /// than cut: another track plays instead. One not heard goes at once.
    fn let_out(&mut self) {
        self.upcoming = None;
        if let Some(sink) = self.sink.take()
            && self.playing
            && !self.loaded.is_empty()
        {
            sink.let_out();
            self.leaving.push(Leaving {
                sink,
                ticks: u32::from(FADE_TICKS),
            });
        }
        self.loaded.clear();
    }

    /// The volume the sinks play at: the player's, muted, lowered by the
    /// sleep timer.
    fn volume_heard(&self) -> f32 {
        if self.muted {
            0.0
        } else {
            self.volume * self.sleep_level
        }
    }

    fn apply_volume(&self) {
        let volume = self.volume_heard();
        let sinks = self
            .sink
            .iter()
            .chain(self.upcoming.iter().map(|ready| &ready.sink))
            .chain(self.leaving.iter().map(|leaving| &leaving.sink));
        for sink in sinks {
            sink.set_volume(volume);
        }
    }

    /// The queue goes on to its next track (`Queue::advance`). Shuffled and
    /// repeated, it is shuffled anew at the end of a round: another order,
    /// a queue to keep again (KAN-87).
    fn advance_queue(&mut self, by_user: bool) -> Option<TrackId> {
        let round = self.queue.shuffled() && self.repeat == Repeat::All && self.queue.at_last();
        let next = self.queue.advance(self.repeat, by_user, &mut self.rng);
        if round {
            self.queue_version += 1;
        }
        next
    }

    /// What the player has now, to be kept for the next launch: the queue
    /// only when it changed since it was last handed (KAN-87).
    pub fn keep(&mut self) -> Keep {
        let changed = self.kept_queue != Some(self.queue_version);
        self.kept_queue = Some(self.queue_version);
        Keep {
            moment: self.moment(),
            queue: changed.then(|| self.queue.clone()),
        }
    }
}

/// Why a track was not put in the sink (`load`).
enum NotLoaded {
    /// Nothing will play, whatever the track.
    NoOutput(Notice),
    /// In a format the player does not read.
    Format,
    /// Gone, or damaged: several in a row, and the player stops.
    Failed,
}

fn duration_ms(d: Duration) -> u64 {
    u64::try_from(d.as_millis()).unwrap_or(u64::MAX)
}

#[cfg(test)]
pub(crate) mod tests;
