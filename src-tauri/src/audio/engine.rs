//! The built-in player's engine (KAN-8): it plays the queue's tracks one
//! after the other on an output, the next one added a few seconds before
//! the end of the current one so that they follow without a gap. The
//! output (Windows' sound, or a fake in the tests) and the library (where a
//! track's file is, what to show of it) come from outside.

use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::gain::{Applied, Level, Leveling, Tags};
use super::listening::{Heard, Listening, TELL_EVERY};
use super::origin::Origin;
use super::queue::{Queue, Repeat, Shuffler};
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

/// Why a sound did not come out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AudioError {
    /// No output to play on (no sound card, or Windows refused it).
    NoOutput { message: String },
    /// The file could not be decoded.
    Unreadable { message: String },
}

/// Where the sound goes: Windows' default output, or a fake.
pub trait Output: Send {
    type Sink: Sink;
    /// A new sink on the output.
    fn sink(&mut self) -> Result<Self::Sink, AudioError>;
    /// What became of the output the sinks play on since the last call
    /// (KAN-55); once it changed, the next sink opens Windows' output anew.
    fn changed(&mut self) -> Change;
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
    /// Decodes `path` and queues it after the tracks already queued, its
    /// samples multiplied by `level` (its ReplayGain, KAN-63) as it plays.
    fn append(&mut self, path: &std::path::Path, level: &Level) -> Result<(), AudioError>;
    /// Plays: a track from its start at once, a sound that had stopped
    /// faded in (KAN-76).
    fn play(&self);
    /// Fades out, then waits where the sound ended (KAN-76).
    fn pause(&self);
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
    /// Its ReplayGain tags (KAN-63).
    #[serde(skip)]
    pub gain: Tags,
    /// Its album, as `gain::album_key` names it: whether the tracks played
    /// around it are of its album.
    #[serde(skip)]
    pub album_key: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Skip {
    Gone,
    Format,
}

/// What the player keeps between two launches, in the settings.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Memory {
    pub queue: Queue,
    pub position_ms: u64,
    pub volume: f32,
    pub muted: bool,
    pub repeat: Repeat,
    /// The loudness evened out (KAN-63).
    pub leveling: Leveling,
    /// Where the queue was played from (KAN-96).
    pub origin: Option<Origin>,
}

/// Where the player finds the tracks, and keeps what it remembers.
pub trait Library: Send {
    /// The track `id`; None when it left the index.
    fn playable(&self, id: TrackId) -> Option<Playable>;
    fn remember(&self, memory: &Memory);
    fn recall(&self) -> Option<Memory>;
}

/// What the last problem was, for the player's bar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Notice {
    /// A track was skipped: gone, a format not read, or not decoded.
    Skipped {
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
}

impl<O: Output, L: Library> Engine<O, L> {
    /// The player as it was left, paused; `seed` shuffles.
    pub fn new(output: O, library: L, seed: u64) -> Self {
        let memory = library.recall().unwrap_or(Memory {
            volume: 1.0,
            ..Memory::default()
        });
        let mut engine = Self {
            output,
            library,
            sink: None,
            loaded: Vec::new(),
            current: None,
            queue: memory.queue.checked(),
            queue_version: 0,
            rng: Shuffler::new(seed),
            playing: false,
            volume: memory.volume.clamp(0.0, 1.0),
            muted: memory.muted,
            repeat: memory.repeat,
            start_at: Duration::from_millis(memory.position_ms),
            failures: 0,
            notice: None,
            leveling: memory.leveling.checked(),
            kept_album: None,
            listening: None,
            listened: Duration::ZERO,
            heard: Vec::new(),
            fading_out: 0,
            stop_after: false,
            origin: memory.origin,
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
        }
    }

    /// The queue, by id, in its order.
    pub fn queue(&self) -> &[TrackId] {
        self.queue.tracks()
    }

    /// The tracks that play after the current one, `count` at most, in the
    /// order they play.
    pub fn coming(&self, count: usize) -> Vec<TrackId> {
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

    /// What is kept for the next launch.
    pub fn memory(&self) -> Memory {
        Memory {
            queue: self.queue.clone(),
            position_ms: duration_ms(self.position()),
            volume: self.volume,
            muted: self.muted,
            repeat: self.repeat,
            leveling: self.leveling,
            origin: self.origin.clone(),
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
        self.queue.replace(ids, start, &mut self.rng);
        self.queue_version += 1;
        self.failures = 0;
        self.start_current(Duration::ZERO);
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
        self.playing = false;
        self.tell_listened();
    }

    /// Plays on from where it is; the current track loaded if it is not.
    pub fn resume(&mut self) {
        self.fading_out = 0;
        if self.notice == Some(Notice::OutputGone) {
            self.notice = None;
        }
        if self.loaded.is_empty() {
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
        let next = self.queue.advance(self.repeat, true, &mut self.rng);
        self.failures = 0;
        self.go_to(next);
    }

    /// « Précédent »: the start of the track past a few seconds, else the
    /// track before.
    pub fn previous(&mut self) {
        if self.position() > RESTART_AFTER || self.queue.current().is_none() {
            self.seek(Duration::ZERO);
            return;
        }
        let back = self.queue.back(self.repeat);
        self.go_to(back);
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

    pub fn remove(&mut self, position: usize) {
        self.queue_version += 1;
        if self.queue.remove(position) {
            let current = self.queue.current();
            if self.playing {
                self.go_to(current);
            } else {
                self.unload();
                self.end_listening();
                self.current = current.and_then(|id| self.library.playable(id));
                self.start_at = Duration::ZERO;
            }
        } else {
            self.follow_queue();
        }
    }

    pub fn move_track(&mut self, from: usize, to: usize) {
        self.queue.move_track(from, to);
        self.queue_version += 1;
        self.follow_queue();
    }

    /// Empties the queue and stops.
    pub fn clear(&mut self) {
        self.queue.clear();
        self.origin = None;
        self.queue_version += 1;
        self.unload();
        self.end_listening();
        self.playing = false;
        self.current = None;
        self.start_at = Duration::ZERO;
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
            self.end_listening();
            self.loaded.drain(..ended);
            let next = self.queue.advance(self.repeat, false, &mut self.rng);
            self.failures = 0;
            if std::mem::take(&mut self.stop_after) {
                self.halt();
            } else if next.is_some() && next == self.loaded.first().map(|loaded| loaded.id) {
                self.current = next.and_then(|id| self.library.playable(id));
                self.follow_listening(true);
            } else {
                self.go_to(next);
            }
            return true;
        }
        self.preload();
        false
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
            return;
        }
        let position = self.position();
        let Some(listening) = &mut self.listening else {
            return;
        };
        let (played, counted) = listening.hear(position);
        let id = listening.id;
        self.note(played, counted.then_some(id));
    }

    /// `played` was heard, and the playback of `counted` counted.
    fn note(&mut self, played: Duration, counted: Option<TrackId>) {
        if let Some(id) = counted {
            self.heard.push(Heard::Played(id));
        }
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
                let (played, counted) = listening.end();
                self.note(played, counted.then_some(listening.id));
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
        self.unload();
        if play {
            self.fading_out = 0;
        }
        self.start_at = at;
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
                Err(Some(notice)) => {
                    // No output: nothing will play, whatever the track.
                    self.notice = Some(notice);
                    self.playing = false;
                    return;
                }
                Err(None) => {
                    self.failures += 1;
                    if self.failures >= MAX_FAILURES {
                        self.notice = Some(Notice::Stopped);
                        self.playing = false;
                        return;
                    }
                    if self
                        .queue
                        .advance(self.repeat, true, &mut self.rng)
                        .is_none()
                    {
                        break;
                    }
                }
            }
        }
        self.playing = false;
    }

    /// Plays `id` (the queue's current track), or stops at the end.
    fn go_to(&mut self, id: Option<TrackId>) {
        if id.is_some() {
            self.start_current(Duration::ZERO);
        } else {
            // The end of the queue: back to the start of its last track, paused.
            self.halt();
        }
    }

    /// Silent, the queue's current track waiting at its start.
    fn halt(&mut self) {
        self.unload();
        self.end_listening();
        self.playing = false;
        self.fading_out = 0;
        self.start_at = Duration::ZERO;
        self.current = self
            .queue
            .current()
            .and_then(|id| self.library.playable(id));
    }

    /// Puts `id` in the sink, alone. Err(None) when the track cannot be
    /// played (the notice says why), Err(Some) when nothing can.
    fn load(&mut self, id: TrackId) -> Result<(), Option<Notice>> {
        let track = self.library.playable(id);
        self.current.clone_from(&track);
        let Some(track) = track else {
            return Err(None);
        };
        if let Some(skip) = track.skip {
            self.skipped(&track, skip_reason(skip));
            return Err(None);
        }
        if self.sink.is_none() {
            match self.output.sink() {
                Ok(sink) => self.sink = Some(sink),
                Err(AudioError::NoOutput { message } | AudioError::Unreadable { message }) => {
                    return Err(Some(Notice::NoOutput { message }));
                }
            }
        }
        self.apply_volume();
        let loaded = self.leveled(&track, false);
        let sink = self.sink.as_mut().ok_or(None)?;
        if sink.append(&track.path, &loaded.level).is_err() {
            self.skipped(&track, SkipReason::Unreadable);
            return Err(None);
        }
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
            title: track.title.clone(),
            reason,
        });
    }

    /// Adds the next track to the sink, near the end of the current one.
    fn preload(&mut self) {
        if !self.playing || self.loaded.len() != 1 || self.stop_after {
            return;
        }
        let Some(next) = self.queue.upcoming(self.repeat) else {
            return;
        };
        let near_end = self
            .current
            .as_ref()
            .and_then(|c| c.duration_ms)
            .is_some_and(|ms| Duration::from_millis(ms).saturating_sub(self.position()) <= PRELOAD);
        if !near_end {
            return;
        }
        let Some(track) = self.library.playable(next).filter(|t| t.skip.is_none()) else {
            return;
        };
        let loaded = self.leveled(&track, true);
        if let Some(sink) = &mut self.sink
            && sink.append(&track.path, &loaded.level).is_ok()
        {
            self.loaded.push(loaded);
        }
    }

    /// The queue changed: a track added to follow the current one that no
    /// longer comes next is dropped (the current one reloaded where it is).
    fn follow_queue(&mut self) {
        if self.loaded.len() > 1
            && self.loaded.get(1).map(|loaded| loaded.id) != self.queue.upcoming(self.repeat)
        {
            self.drop_preloaded();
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

    fn unload(&mut self) {
        self.sink = None;
        self.loaded.clear();
    }

    fn apply_volume(&self) {
        if let Some(sink) = &self.sink {
            sink.set_volume(if self.muted { 0.0 } else { self.volume });
        }
    }

    /// Keeps what the player has now for the next launch.
    pub fn remember(&self) {
        self.library.remember(&self.memory());
    }
}

fn skip_reason(skip: Skip) -> SkipReason {
    match skip {
        Skip::Gone => SkipReason::Gone,
        Skip::Format => SkipReason::Format,
    }
}

fn duration_ms(d: Duration) -> u64 {
    u64::try_from(d.as_millis()).unwrap_or(u64::MAX)
}

#[cfg(test)]
pub(crate) mod tests;
