//! The built-in player (KAN-8): the sound decoded by Symphonia and played on
//! Windows' default output by rodio, on threads of their own. The window
//! sends commands by track id and hears the state as events; the playing
//! goes on with the window minimised.
//!
//! - `queue`: what plays and in which order (shuffle, repeat);
//! - `engine`: the queue played on an output, the next track added before
//!   the end of the current one so that they follow without a gap;
//! - `gain`: the loudness evened out by ReplayGain (KAN-63);
//! - `ahead`: each track decoded ahead on a thread of its own, so that the
//!   sound card never waits for the disk (KAN-65);
//! - `convert`: the sound at the rate of the output (KAN-134);
//! - `listening`: what counts as a listen, and a skip (KAN-48);
//! - `fade`: a pause and a play that fade, instead of a jolt (KAN-76);
//! - `scope`: the sound's bands, for the waves behind the player's bar
//!   (KAN-79);
//! - `origin`: where the queue was played from, for the window (KAN-96);
//! - `crossfade`, `sleep`, `equalizer`: two tracks blended, the sleep timer,
//!   the sound's bands raised or lowered (KAN-92);
//! - `keeper`: what the player keeps between two launches, written by a
//!   thread of its own (KAN-87);
//! - here: the real output, and the thread that moves the engine on.

mod ahead;
mod convert;
pub mod crossfade;
pub mod engine;
pub mod equalizer;
mod fade;
pub mod gain;
pub mod keeper;
pub mod listening;
pub mod origin;
pub mod queue;
pub mod scope;
pub mod sleep;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, mpsc};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait};
use rodio::{DeviceSinkBuilder, MixerDeviceSink, Player, Source};

use ahead::Ahead;
use convert::Converted;
use equalizer::{Equalizer, Shaper, Tone};
use fade::{Fading, Switch};
use keeper::Keeper;
use scope::{Scope, Tap};

use crate::library::paths;
use crate::library::sound::{self, Seeking, Sound};

pub use engine::{
    AudioError, Change, Engine, Library, Memory, Moment, MoreWanted, Opening, Output, Playable,
    PlayerState, Sink, Skip,
};
pub use gain::{Level, Leveling};
pub use listening::{COUNT_AFTER, Heard};
pub use origin::Origin;
pub use queue::{Queue, Repeat};

/// How often the engine moves on, and the position is sent while it plays.
pub const TICK: Duration = Duration::from_millis(250);
/// How often a track's gain is read again while it plays: a setting changed
/// is heard this soon.
const LEVEL_EVERY: Duration = Duration::from_millis(20);
/// How often where the track is is kept while it plays (and at each change).
const REMEMBER_EVERY: Duration = Duration::from_secs(10);

/// Formats the player reads, as the index names them (track.rs).
pub(crate) const READ: &[&str] = &["MP3", "FLAC", "MP4", "Ogg Vorbis", "Opus", "WAV", "AIFF"];

/// Whether the player reads a track of this format: not APE, WavPack,
/// Musepack, Speex nor WMA, which neither Symphonia nor libopus decodes.
pub fn reads(format: &str) -> bool {
    READ.contains(&format)
}

/// Windows' default output, opened at the first track played. When Windows
/// says it changed (KAN-55), the sound is held at once, and the engine asks
/// what became of it: the device played on went, or Windows moved to another.
#[derive(Default)]
pub struct Speakers {
    device: Option<Opened>,
    /// For the tests of the commands: the tracks are queued, never played.
    silent: bool,
    /// What the window sees of the sound played (KAN-79).
    scope: Arc<Scope>,
    /// The equalizer each sound goes through (KAN-92).
    tone: Arc<Tone>,
}

/// The output opened, and what Windows said of it since.
struct Opened {
    sink: MixerDeviceSink,
    /// The device it plays on: whether it is still there once lost.
    id: Option<cpal::DeviceId>,
    lost: Arc<AtomicBool>,
    at: Instant,
}

impl Speakers {
    /// An output where nothing comes out of the PC, and nothing moves on.
    #[cfg(test)]
    pub fn silent() -> Self {
        Self {
            silent: true,
            ..Self::default()
        }
    }

    /// Where the sound played is heard for the waves behind the player's
    /// bar (KAN-79).
    pub fn scope(&self) -> Arc<Scope> {
        Arc::clone(&self.scope)
    }
}

fn no_output(error: impl std::fmt::Display) -> AudioError {
    AudioError::NoOutput {
        message: error.to_string(),
    }
}

/// How cpal's message starts when its thread is refused the audio priority
/// (KAN-149). When Windows refuses both ways cpal asks for it, the kind says
/// no more than `BackendError`, as for a stream that stopped.
const PRIORITY_REFUSED: &str = "Failed to promote audio thread";

/// cpal's error on the output's stream: `lost` is raised when the sound no
/// longer reaches the device it was opened on, after anything but a late
/// buffer or a priority refused, after which the stream plays on.
fn raise(lost: &AtomicBool, error: &cpal::Error) {
    let plays_on = matches!(
        error.kind(),
        cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied
    ) || error
        .message()
        .is_some_and(|message| message.starts_with(PRIORITY_REFUSED));
    if !plays_on {
        lost.store(true, Ordering::SeqCst);
    }
}

/// An output lost this soon after it was opened is not followed again: the
/// player pauses rather than open it in a loop.
const FOLLOW_AFTER: Duration = Duration::from_secs(2);

/// What became of an output lost after `opened_for`: Windows moved to
/// another while its device is still `there`, or its device went.
fn change(there: bool, opened_for: Duration) -> Change {
    if there && opened_for >= FOLLOW_AFTER {
        Change::Moved
    } else {
        Change::Gone
    }
}

/// Opens Windows' default output, and the flag its errors raise. Its thread
/// has Windows' audio priority (cpal's `realtime`, KAN-149): it is woken on
/// time however busy the processor is, before the 50 ms of sound the card
/// has in hand run out.
fn open() -> Result<Opened, AudioError> {
    let device = cpal::default_host()
        .default_output_device()
        .ok_or_else(|| no_output("no output device"))?;
    // The device behind Windows' default now: it is followed no further.
    let id = device.id().ok();
    let lost = Arc::new(AtomicBool::new(false));
    let raised = Arc::clone(&lost);
    let mut sink = DeviceSinkBuilder::from_device(device)
        .map_err(no_output)?
        .with_error_callback(move |error: cpal::Error| raise(&raised, &error))
        .open_stream()
        .map_err(no_output)?;
    sink.log_on_drop(false);
    Ok(Opened {
        sink,
        id,
        lost,
        at: Instant::now(),
    })
}

/// Whether the device `id` is still one of Windows' outputs.
fn still_there(id: &cpal::DeviceId) -> bool {
    cpal::default_host()
        .output_devices()
        .is_ok_and(|mut devices| devices.any(|device| device.id().is_ok_and(|other| &other == id)))
}

impl Output for Speakers {
    type Sink = Speaker;
    type Sound = Ahead;

    fn open(&self, path: &Path) -> Result<Ahead, AudioError> {
        open_sound(path)
    }

    fn open_apart(&self, path: PathBuf) -> Opening<Ahead> {
        let (sent, opening) = std::sync::mpsc::channel();
        // A thread that does not start drops its sender: not opened.
        let _ = std::thread::Builder::new()
            .name("kanade-open".into())
            .spawn(move || {
                let _ = sent.send(open_sound(&path));
            });
        opening
    }

    fn sink(&mut self) -> Result<Speaker, AudioError> {
        if self.silent {
            // Seen as lost: a seek does not wait for an output that never plays.
            let (speaker, _) = Speaker::new(
                Arc::new(AtomicBool::new(true)),
                self.scope(),
                Arc::clone(&self.tone),
            );
            return Ok(speaker);
        }
        if self
            .device
            .as_ref()
            .is_some_and(|opened| opened.lost.load(Ordering::SeqCst))
        {
            self.device = None;
        }
        let opened = match &mut self.device {
            Some(opened) => opened,
            none => none.insert(open()?),
        };
        let (speaker, held) = Speaker::new(
            Arc::clone(&opened.lost),
            Arc::clone(&self.scope),
            Arc::clone(&self.tone),
        );
        let config = opened.sink.config();
        let (channels, rate) = (config.channel_count(), config.sample_rate());
        plug(opened.sink.mixer(), held, channels, rate);
        Ok(speaker)
    }

    fn changed(&mut self) -> Change {
        let Some(opened) = self
            .device
            .take_if(|opened| opened.lost.load(Ordering::SeqCst))
        else {
            return Change::Same;
        };
        let there = opened.id.as_ref().is_some_and(still_there);
        change(there, opened.at.elapsed())
    }

    fn equalize(&mut self, equalizer: &Equalizer) {
        self.tone.set(equalizer);
    }
}

/// A sink's sound on its way to the device, faded at each pause and each
/// play (KAN-76), and through the equalizer (KAN-92). Once the output is
/// lost, it gives silence and takes nothing more: no note reaches another
/// device before the player follows it or pauses, and the position does not
/// move. What goes out is heard for the waves behind the player's bar
/// (KAN-79), but for a sound fading out for good: the next track's is.
struct Held {
    sound: Fading<rodio::queue::SourcesQueueOutput>,
    lost: Arc<AtomicBool>,
    shaper: Shaper,
    tap: Tap,
    switch: Arc<Switch>,
}

impl Iterator for Held {
    type Item = rodio::Sample;

    fn next(&mut self) -> Option<rodio::Sample> {
        if self.lost.load(Ordering::Relaxed) {
            return Some(0.0);
        }
        let sample = self.sound.next()?;
        let sound = &self.sound;
        let format = || (sound.channels().get(), sound.sample_rate().get());
        let sample = self.shaper.shape(sample, format);
        if !self.switch.leaving() {
            self.tap.hear(sample, format);
        }
        Some(sample)
    }
}

impl Source for Held {
    fn current_span_len(&self) -> Option<usize> {
        self.sound.current_span_len()
    }

    fn channels(&self) -> rodio::ChannelCount {
        self.sound.channels()
    }

    fn sample_rate(&self) -> rodio::SampleRate {
        self.sound.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

/// Puts a speaker's sound on an output, of these channels and this rate: at
/// its rate already, rodio leaves it as it is (KAN-134).
fn plug(
    output: &rodio::mixer::Mixer,
    held: Held,
    channels: rodio::ChannelCount,
    rate: rodio::SampleRate,
) {
    output.add(Converted::new(held, channels, rate));
}

/// rodio's queue of tracks on the output. A seek waits for the output to
/// take it: not once the output is lost, or it would wait for ever.
pub struct Speaker {
    player: Player,
    lost: Arc<AtomicBool>,
    /// What its sound on the output is asked: to play, or to fade and stop.
    switch: Arc<Switch>,
}

impl Speaker {
    /// A queue of tracks, paused, and its sound for the output, `lost` with
    /// it, shaped by `tone`, heard by `scope`.
    fn new(lost: Arc<AtomicBool>, scope: Arc<Scope>, tone: Arc<Tone>) -> (Self, Held) {
        let (player, queue) = Player::new();
        // Paused until it plays: its silence is taken, and with it a seek
        // asked before.
        player.pause();
        let switch = Arc::new(Switch::new());
        let held = Held {
            sound: Fading::new(queue, Arc::clone(&switch)),
            lost: Arc::clone(&lost),
            shaper: Shaper::new(tone),
            tap: Tap::new(scope),
            switch: Arc::clone(&switch),
        };
        (
            Self {
                player,
                lost,
                switch,
            },
            held,
        )
    }

    /// Opens `path` and queues it, as the engine does with a track it plays,
    /// but for its sound, waited for however late: the tests read it.
    #[cfg(test)]
    fn append(&mut self, path: &Path, level: &Level) -> Result<(), AudioError> {
        let sound = Ahead::patient(open_decoder(path)?).map_err(unreadable)?;
        self.queue(sound, level);
        Ok(())
    }

    /// A queue not connected to any output: the tests pull its sound.
    #[cfg(test)]
    fn detached() -> (Self, Held) {
        Self::new(
            Arc::new(AtomicBool::new(false)),
            Arc::default(),
            Arc::default(),
        )
    }
}

impl Drop for Speaker {
    /// A sound held at a pause is let go: rodio's player, dropped, ends it.
    fn drop(&mut self) {
        self.switch.let_go();
    }
}

fn unreadable(error: impl std::fmt::Display) -> AudioError {
    AudioError::Unreadable {
        message: error.to_string(),
    }
}

/// Opens the file at `path`, and decodes it ahead on a thread of its own,
/// its first sound waited for a moment (`Ahead::new`).
fn open_sound(path: &Path) -> Result<Ahead, AudioError> {
    Ahead::new(open_decoder(path)?).map_err(unreadable)
}

fn open_decoder(path: &Path) -> Result<Sound, AudioError> {
    let file = fs::File::open(paths::for_io(path)).map_err(unreadable)?;
    sound::open(path, file, Seeking::Always).map_err(unreadable)
}

impl Sink for Speaker {
    type Sound = Ahead;

    fn queue(&mut self, sound: Ahead, level: &Level) {
        // The track's own gain, before the volume of the whole player.
        let level = level.clone();
        let leveled = sound
            .amplify(level.get())
            .periodic_access(LEVEL_EVERY, move |source| {
                source.set_factor(level.get());
            });
        self.player.append(leveled);
    }

    /// The sound plays, faded in when it had stopped (KAN-76).
    fn play(&self) {
        self.player.play();
        self.switch.play();
    }

    /// The sound fades out, then waits where it ended: rodio's player is
    /// not paused, its sound is held on its way to the output.
    fn pause(&self) {
        self.switch.pause();
    }

    fn blend_in(&self, over: Duration) {
        self.player.play();
        self.switch.blend_in(over);
    }

    fn blend_out(&self, over: Duration) {
        self.switch.blend_out(over);
    }

    fn let_out(&self) {
        self.switch.let_out();
    }

    fn seek(&self, to: Duration) -> Result<(), AudioError> {
        if self.lost.load(Ordering::SeqCst) {
            return Err(no_output("the output was lost"));
        }
        if !self.switch.playing() {
            // A held sound takes nothing, and a seek waits to be taken:
            // rodio's player paused, its silence is taken instead.
            self.player.pause();
            self.switch.player_paused();
        }
        self.switch.seeked(to);
        self.player.try_seek(to).map_err(unreadable)
    }

    fn position(&self) -> Duration {
        self.player.get_pos()
    }

    fn len(&self) -> usize {
        self.player.len()
    }

    fn set_volume(&self, volume: f32) {
        self.player.set_volume(volume);
    }
}

/// What the window hears of the player.
pub trait PlayerEvents: Send + Sync + 'static {
    /// The track, the queue or a setting changed.
    fn state(&self, state: &PlayerState);
    /// Where the track playing is, a few times a second while it plays.
    fn position(&self, position_ms: u64);
    /// A playback counted, a skip, time played (KAN-48).
    fn heard(&self, _heard: Heard) {}
}

/// Both hear the player: the window and Windows' media controls (KAN-55),
/// and the counts of listens (KAN-48).
impl<A: PlayerEvents, B: PlayerEvents> PlayerEvents for (A, B) {
    fn state(&self, state: &PlayerState) {
        self.0.state(state);
        self.1.state(state);
    }

    fn position(&self, position_ms: u64) {
        self.0.position(position_ms);
        self.1.position(position_ms);
    }

    fn heard(&self, heard: Heard) {
        self.0.heard(heard);
        self.1.heard(heard);
    }
}

/// What the engine heard since the last look, told.
fn tell<O: Output, L: Library>(events: &dyn PlayerEvents, engine: &mut Engine<O, L>) {
    for heard in engine.take_heard() {
        events.heard(heard);
    }
}

/// The engine, shared by the commands and the thread that moves it on.
pub struct Playback<O: Output + 'static, L: Library + 'static> {
    engine: Arc<Mutex<Engine<O, L>>>,
    events: Arc<dyn PlayerEvents>,
    stop: Arc<AtomicBool>,
    /// What the engine hands to be kept, written off its lock (KAN-87).
    keeper: Arc<Keeper>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // A command that panicked left the engine as it was: it goes on.
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl<O: Output + 'static, L: Library + Clone + 'static> Playback<O, L> {
    /// Starts the thread that moves `engine` on every `tick`, the one that
    /// writes what it keeps in its library, and the one that looks there for
    /// the tracks an endless queue goes on with (KAN-95).
    pub fn start(engine: Engine<O, L>, events: impl PlayerEvents, tick: Duration) -> Self {
        Self::keeping(engine, events, tick, keeper::EVERY)
    }

    /// As `start`, what is kept written `every` at most.
    fn keeping(
        engine: Engine<O, L>,
        events: impl PlayerEvents,
        tick: Duration,
        every: Duration,
    ) -> Self {
        let library = engine.library().clone();
        let playback = Self {
            engine: Arc::new(Mutex::new(engine)),
            events: Arc::new(events),
            stop: Arc::new(AtomicBool::new(false)),
            keeper: Arc::new(Keeper::start(every, {
                let library = library.clone();
                move |keep| library.remember(&keep.moment, keep.queue.as_ref())
            })),
        };
        let (more, wanted) = mpsc::channel::<MoreWanted>();
        {
            let engine = Arc::clone(&playback.engine);
            let events = Arc::clone(&playback.events);
            let keeper = Arc::clone(&playback.keeper);
            std::thread::spawn(move || {
                for wanted in wanted {
                    // The whole library is read: off the engine's lock.
                    let close = library.more_like(wanted.last, &wanted.queued);
                    let mut engine = lock(&engine);
                    if engine.extend(wanted.version, &close) {
                        events.state(&engine.state());
                        keeper.keep(engine.keep());
                    }
                }
            });
        }
        let engine = Arc::clone(&playback.engine);
        let events = Arc::clone(&playback.events);
        let stop = Arc::clone(&playback.stop);
        let keeper = Arc::clone(&playback.keeper);
        std::thread::spawn(move || {
            let mut kept = Instant::now();
            while !stop.load(Ordering::SeqCst) {
                std::thread::sleep(tick);
                let mut engine = lock(&engine);
                if engine.tick() {
                    events.state(&engine.state());
                    keeper.keep(engine.keep());
                }
                if engine.playing() {
                    events.position(engine.state().position_ms);
                    if kept.elapsed() >= REMEMBER_EVERY {
                        keeper.keep(engine.keep());
                        kept = Instant::now();
                    }
                }
                tell(&*events, &mut engine);
                if let Some(wanted) = engine.wants_more() {
                    // Its thread ends only with this one.
                    let _ = more.send(wanted);
                }
            }
        });
        playback
    }

    /// Runs `command` on the engine, then tells the window and keeps the
    /// state. It is handed to the keeper with the engine held, so that a
    /// state handed later is always newer; the keeper writes it later.
    pub fn with(&self, command: impl FnOnce(&mut Engine<O, L>)) -> PlayerState {
        let mut engine = lock(&self.engine);
        command(&mut engine);
        let state = engine.state();
        self.events.state(&state);
        tell(&*self.events, &mut engine);
        self.keeper.keep(engine.keep());
        state
    }

    pub fn state(&self) -> PlayerState {
        lock(&self.engine).state()
    }

    /// `Engine::shuffle_as_played`: nothing of the player changes, so that
    /// nothing is told.
    pub fn shuffle_as_played<T>(&self, items: &mut [T]) -> bool {
        lock(&self.engine).shuffle_as_played(items)
    }

    /// Reads the engine, as it is.
    pub fn read<T>(&self, read: impl FnOnce(&Engine<O, L>) -> T) -> T {
        read(&lock(&self.engine))
    }
}

impl<O: Output + 'static, L: Library + 'static> Drop for Playback<O, L> {
    /// Kanade closes: what the player has is written before it goes.
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        {
            let mut engine = lock(&self.engine);
            self.keeper.keep(engine.keep());
            engine.tell_listened();
            tell(&*self.events, &mut engine);
        }
        self.keeper.flush();
    }
}

#[cfg(test)]
mod tests;
