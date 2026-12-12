//! The sound's bands, for the waves behind the player's bar (KAN-79).
//!
//! The sound on its way to the output (`Held`) is heard by a `Tap`, mixed
//! to mono a frame at a time, and given to the `Scope` a chunk at a time,
//! which keeps the last `WINDOW` samples: only while the window shows the
//! waves (`want`). A thread of its own (`paint`) reads them every `EVERY`,
//! finds their spectrum (a Hann window, then a Fourier transform written
//! here: no crate for it) and tells the window `BANDS` levels from 0 to 255,
//! spaced by octaves from `LOWEST` to `HIGHEST` Hz. Silence, a pause, or
//! nothing played for a while: one flat frame, then nothing until the sound
//! comes back.
//!
//! The output's thread never waits and allocates nothing: a chunk that
//! finds the scope being read is dropped.

use std::f32::consts::TAU;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError, TryLockError};
use std::time::{Duration, Instant};

/// How many levels the window receives.
pub const BANDS: usize = 48;
/// How often the window is told while it looks: 30 times a second.
const EVERY: Duration = Duration::from_millis(33);
/// How often the thread looks again while the window does not look.
const IDLE: Duration = Duration::from_millis(200);
/// The samples a spectrum is made of: 46 ms at 44.1 kHz, a power of two.
const WINDOW: usize = 2048;
/// The samples given to the scope at once by the output's thread.
const CHUNK: usize = 256;
/// Nothing heard for this long (nothing plays): the bands are flat.
const STALE: Duration = Duration::from_millis(250);
/// The bands' range, in Hz.
const LOWEST: f32 = 40.0;
const HIGHEST: f32 = 16_000.0;
/// A level this far below a full-scale sine (in dB) is 0.
const FLOOR_DB: f32 = 60.0;
/// Added per octave above 1 kHz (taken below): music is quieter up high,
/// and its waves would be flat there.
const TILT_DB: f32 = 3.0;

/// The last samples heard, and whether the window looks.
#[derive(Default)]
pub struct Scope {
    recent: Mutex<Recent>,
    wanted: AtomicBool,
}

/// The last `WINDOW` samples, in a ring, and when they came.
struct Recent {
    ring: Vec<f32>,
    /// Where the next sample goes: the oldest one.
    next: usize,
    /// How many samples came since the start, up to `WINDOW`.
    filled: usize,
    rate: u32,
    at: Option<Instant>,
}

impl Default for Recent {
    fn default() -> Self {
        Self {
            ring: vec![0.0; WINDOW],
            next: 0,
            filled: 0,
            rate: 0,
            at: None,
        }
    }
}

impl Scope {
    /// The window shows the waves, or no longer does.
    pub fn want(&self, on: bool) {
        self.wanted.store(on, Ordering::Relaxed);
    }

    pub fn wanted(&self) -> bool {
        self.wanted.load(Ordering::Relaxed)
    }

    /// Mono samples of a sound at `rate`, heard at `now`.
    pub(crate) fn take(&self, chunk: &[f32], rate: u32, now: Instant) {
        let mut recent = match self.recent.try_lock() {
            Ok(recent) => recent,
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            // Being read: this chunk is not seen, and the sound goes on.
            Err(TryLockError::WouldBlock) => return,
        };
        for &sample in chunk {
            let next = recent.next;
            recent.ring[next] = sample;
            recent.next = (next + 1) % WINDOW;
        }
        recent.filled = (recent.filled + chunk.len()).min(WINDOW);
        recent.rate = rate;
        recent.at = Some(now);
    }

    /// The bands of the last samples, at `now`: `None` while nothing was
    /// ever heard, flat when nothing was heard for a while.
    fn bands(&self, now: Instant) -> Option<[u8; BANDS]> {
        let recent = self.recent.lock().unwrap_or_else(PoisonError::into_inner);
        let at = recent.at?;
        if recent.filled < WINDOW || now.saturating_duration_since(at) > STALE {
            return Some([0; BANDS]);
        }
        let (newer, older) = recent.ring.split_at(recent.next);
        let samples: Vec<f32> = older.iter().chain(newer).copied().collect();
        let rate = recent.rate;
        drop(recent);
        Some(spectrum(&samples, rate))
    }
}

/// What the output's thread hears for the scope, kept until a chunk is
/// full.
pub(super) struct Tap {
    scope: Arc<Scope>,
    /// The sum of the current frame's samples, and how many there were.
    frame: f32,
    in_frame: u16,
    /// The current frame's sound: its channels and rate.
    channels: u16,
    rate: u32,
    chunk: [f32; CHUNK],
    filled: usize,
}

impl Tap {
    pub(super) fn new(scope: Arc<Scope>) -> Self {
        Self {
            scope,
            frame: 0.0,
            in_frame: 0,
            channels: 1,
            rate: 0,
            chunk: [0.0; CHUNK],
            filled: 0,
        }
    }

    /// A sample on its way out, while the window looks; `format` says the
    /// channels and rate of its sound, asked at the start of each frame.
    /// The window turned away mid-frame, the next frames mix the end of one
    /// and the start of another: their mean, which the eye cannot tell.
    pub(super) fn hear(&mut self, sample: f32, format: impl FnOnce() -> (u16, u32)) {
        if !self.scope.wanted() {
            return;
        }
        if self.in_frame == 0 {
            (self.channels, self.rate) = format();
        }
        self.frame += sample;
        self.in_frame += 1;
        if self.in_frame < self.channels {
            return;
        }
        self.chunk[self.filled] = self.frame / f32::from(self.channels);
        self.frame = 0.0;
        self.in_frame = 0;
        self.filled += 1;
        if self.filled == CHUNK {
            self.scope.take(&self.chunk, self.rate, Instant::now());
            self.filled = 0;
        }
    }
}

/// The levels of `samples` (`WINDOW` of them) of a sound at `rate`, from 0
/// (`FLOOR_DB` below a full-scale sine, or silence) to 255 (a full-scale
/// sine), band by band: the loudest frequency of each. A band narrower than
/// the transform's bins (the low ones) reads between the bins, at its
/// centre: each has its own level.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "bins are positive and below half the window, levels clamped"
)]
fn spectrum(samples: &[f32], rate: u32) -> [u8; BANDS] {
    let mut bands = [0; BANDS];
    if samples.iter().all(|sample| sample.abs() < 1e-6) {
        return bands;
    }
    let n = samples.len();
    let size = n as f32;
    let mut re: Vec<f32> = samples
        .iter()
        .enumerate()
        .map(|(i, sample)| sample * (0.5 - 0.5 * (TAU * i as f32 / size).cos()))
        .collect();
    let mut im = vec![0.0; n];
    fft(&mut re, &mut im);
    let power = |k: usize| re[k].mul_add(re[k], im[k] * im[k]);
    // A full-scale sine through a Hann window: n / 4 in its bin.
    let full = (size / 4.0).powi(2);
    let hz = rate as f32 / size;
    let half = n / 2;
    let ratio = (HIGHEST / LOWEST).powf(1.0 / BANDS as f32);
    for (band, level) in bands.iter_mut().enumerate() {
        let low = LOWEST * ratio.powf(band as f32);
        let high = low * ratio;
        let centre = (low * high).sqrt();
        let at = centre / hz;
        // Above half the rate, there is nothing: the band stays at 0.
        if at >= half as f32 {
            continue;
        }
        let below = at as usize;
        let past = at - below as f32;
        let between = power(below).mul_add(1.0 - past, power(below + 1) * past);
        let within = ((low / hz).ceil() as usize)..((high / hz).ceil() as usize).min(half);
        let loudest = within.map(power).fold(between, f32::max);
        let db = 10.0 * (loudest / full).log10() + TILT_DB * (centre / 1000.0).log2();
        *level = ((db + FLOOR_DB) / FLOOR_DB * 255.0)
            .clamp(0.0, 255.0)
            .round() as u8;
    }
    bands
}

/// The Fourier transform of `re` + i·`im`, in place (radix 2: their length
/// a power of two).
fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let half = len / 2;
        let angle = -TAU / len as f32;
        for k in 0..half {
            let (sin, cos) = (angle * k as f32).sin_cos();
            for start in (0..n).step_by(len) {
                let (a, b) = (start + k, start + k + half);
                let turned_re = re[b] * cos - im[b] * sin;
                let turned_im = re[b] * sin + im[b] * cos;
                re[b] = re[a] - turned_re;
                im[b] = im[a] - turned_im;
                re[a] += turned_re;
                im[a] += turned_im;
            }
        }
        len *= 2;
    }
}

/// What the window is told of the bands: flat once, then nothing until the
/// sound comes back.
#[derive(Default)]
struct Painter {
    flat: bool,
}

impl Painter {
    fn frame(&mut self, scope: &Scope, now: Instant) -> Option<[u8; BANDS]> {
        let bands = scope.bands(now)?;
        let flat = bands.iter().all(|&level| level == 0);
        if flat && self.flat {
            return None;
        }
        self.flat = flat;
        Some(bands)
    }
}

/// Starts the thread that tells the window the bands of `scope` while it
/// looks; it ends with the scope.
pub fn paint(scope: &Arc<Scope>, tell: impl Fn(Vec<u8>) + Send + 'static) {
    let scope = Arc::downgrade(scope);
    std::thread::spawn(move || {
        let mut painter = Painter::default();
        while let Some(scope) = scope.upgrade() {
            let wanted = scope.wanted();
            if wanted {
                if let Some(bands) = painter.frame(&scope, Instant::now()) {
                    tell(bands.to_vec());
                }
            } else {
                // Looked at again, the window hears where the sound is.
                painter = Painter::default();
            }
            drop(scope);
            std::thread::sleep(if wanted { EVERY } else { IDLE });
        }
    });
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use super::*;

    const RATE: u32 = 44_100;

    /// `count` samples of a sine at `hz`, of amplitude `size`.
    fn sine(hz: f32, size: f32, count: usize) -> Vec<f32> {
        (0..count)
            .map(|i| size * (TAU * hz * i as f32 / RATE as f32).sin())
            .collect()
    }

    /// The band whose range holds `hz`.
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a band's number"
    )]
    fn band_of(hz: f32) -> usize {
        ((hz / LOWEST).ln() / (HIGHEST / LOWEST).ln() * BANDS as f32) as usize
    }

    fn loudest(bands: &[u8]) -> usize {
        (0..bands.len()).max_by_key(|&band| bands[band]).unwrap()
    }

    #[test]
    fn the_transform_matches_the_textbook_sum() {
        let n = 16;
        let signal: Vec<f32> = (0..n).map(|i| ((i * 7 + 3) % 11) as f32 - 5.0).collect();
        let mut re = signal.clone();
        let mut im = vec![0.0; n];
        fft(&mut re, &mut im);
        for k in 0..n {
            let (mut sum_re, mut sum_im) = (0.0, 0.0);
            for (i, value) in signal.iter().enumerate() {
                let angle = -TAU * (k * i) as f32 / n as f32;
                sum_re += value * angle.cos();
                sum_im += value * angle.sin();
            }
            assert!((re[k] - sum_re).abs() < 1e-3, "{k}: {} {sum_re}", re[k]);
            assert!((im[k] - sum_im).abs() < 1e-3, "{k}: {} {sum_im}", im[k]);
        }
    }

    #[test]
    fn a_sine_lights_its_own_band() {
        for hz in [100.0, 1000.0, 5000.0] {
            let bands = spectrum(&sine(hz, 1.0, WINDOW), RATE);
            assert_eq!(loudest(&bands), band_of(hz), "{hz} Hz: {bands:?}");
        }
        // Full scale at 1 kHz, where nothing is added: the top.
        let full = spectrum(&sine(1000.0, 1.0, WINDOW), RATE);
        assert!(full[band_of(1000.0)] >= 240, "{full:?}");
        // Far from it: nothing.
        assert!(full[..band_of(200.0)].iter().all(|&level| level == 0));
        // 20 dB lower: a third of the scale lower.
        let lower = spectrum(&sine(1000.0, 0.1, WINDOW), RATE);
        let fall = full[band_of(1000.0)] - lower[band_of(1000.0)];
        assert!((80..=90).contains(&fall), "{fall}");
    }

    #[test]
    fn silence_and_what_is_above_half_the_rate_stay_flat() {
        assert_eq!(spectrum(&[0.0; WINDOW], RATE), [0; BANDS]);
        // At 8 kHz, nothing above 4 kHz.
        let bands = spectrum(&sine(1000.0, 1.0, WINDOW), 8000);
        assert!(bands[band_of(4100.0)..].iter().all(|&level| level == 0));
    }

    #[test]
    fn the_scope_keeps_the_last_samples_while_they_are_fresh() {
        let scope = Scope::default();
        let now = Instant::now();
        assert_eq!(scope.bands(now), None, "nothing heard yet");
        let sound = sine(1000.0, 0.5, WINDOW * 2);
        scope.take(&sound[..CHUNK], RATE, now);
        assert_eq!(scope.bands(now), Some([0; BANDS]), "too few yet");
        for chunk in sound.chunks(CHUNK) {
            scope.take(chunk, RATE, now);
        }
        let bands = scope.bands(now).unwrap();
        assert_eq!(loudest(&bands), band_of(1000.0));
        assert_eq!(bands, spectrum(&sound[WINDOW..], RATE), "the last ones");
        // Nothing heard since: flat.
        assert_eq!(scope.bands(now + STALE * 2), Some([0; BANDS]));
    }

    #[test]
    fn a_chunk_that_finds_the_scope_busy_is_dropped() {
        let scope = Scope::default();
        let reading = scope.recent.lock().unwrap();
        scope.take(&[0.5; CHUNK], RATE, Instant::now());
        drop(reading);
        assert_eq!(scope.bands(Instant::now()), None);
        // Poisoned: it goes on.
        let scope = Arc::new(scope);
        let poisoner = Arc::clone(&scope);
        let _ = std::thread::spawn(move || {
            let _held = poisoner.recent.lock().unwrap();
            panic!("poisoned");
        })
        .join();
        for _ in 0..WINDOW / CHUNK {
            scope.take(&[0.5; CHUNK], RATE, Instant::now());
        }
        assert!(scope.bands(Instant::now()).is_some());
    }

    #[test]
    fn the_tap_mixes_the_frames_only_while_the_window_looks() {
        let scope = Arc::new(Scope::default());
        let mut tap = Tap::new(Arc::clone(&scope));
        let stereo = |sample: f32| [sample, -sample * 0.5];
        for sample in sine(1000.0, 0.8, WINDOW) {
            for heard in stereo(sample) {
                tap.hear(heard, || panic!("not asked while no one looks"));
            }
        }
        assert_eq!(scope.bands(Instant::now()), None);
        scope.want(true);
        let mut asked = 0;
        let sound = sine(1000.0, 0.8, WINDOW + CHUNK / 2);
        for &sample in &sound {
            for heard in stereo(sample) {
                tap.hear(heard, || {
                    asked += 1;
                    (2, RATE)
                });
            }
        }
        assert_eq!(asked, sound.len(), "once a frame");
        let recent = scope.recent.lock().unwrap();
        assert_eq!(recent.filled, WINDOW);
        assert_eq!(recent.rate, RATE);
        // Each frame mixed: (s - s / 2) / 2, the last chunk not full yet.
        let newest = recent.ring[(recent.next + WINDOW - 1) % WINDOW];
        assert!((newest - sound[WINDOW - 1] * 0.25).abs() < 1e-6);
        assert_eq!(tap.filled, CHUNK / 2);
    }

    #[test]
    fn the_window_hears_a_flat_frame_once() {
        let scope = Scope::default();
        let mut painter = Painter::default();
        let now = Instant::now();
        assert_eq!(painter.frame(&scope, now), None, "nothing ever heard");
        for chunk in sine(440.0, 0.5, WINDOW).chunks(CHUNK) {
            scope.take(chunk, RATE, now);
        }
        assert!(painter.frame(&scope, now).is_some());
        assert!(
            painter.frame(&scope, now).is_some(),
            "each frame while it plays"
        );
        let later = now + STALE * 2;
        assert_eq!(painter.frame(&scope, later), Some([0; BANDS]));
        assert_eq!(painter.frame(&scope, later), None);
        for chunk in sine(440.0, 0.5, WINDOW).chunks(CHUNK) {
            scope.take(chunk, RATE, later);
        }
        assert!(painter.frame(&scope, later).is_some(), "back");
    }

    #[test]
    fn the_painter_tells_the_window_while_it_looks_and_ends_with_the_scope() {
        let scope = Arc::new(Scope::default());
        let (told, heard) = mpsc::channel();
        paint(&scope, move |bands| {
            let _ = told.send(bands);
        });
        let sound = sine(440.0, 0.5, WINDOW);
        let play = || {
            for chunk in sound.chunks(CHUNK) {
                scope.take(chunk, RATE, Instant::now());
            }
        };
        play();
        // Not looked at: nothing.
        assert!(heard.recv_timeout(IDLE + EVERY).is_err());
        scope.want(true);
        let deadline = Instant::now() + Duration::from_secs(10);
        let bands = loop {
            play();
            match heard.recv_timeout(EVERY) {
                Ok(bands) if bands != [0; BANDS] => break bands,
                _ => assert!(Instant::now() < deadline, "never told"),
            }
        };
        assert_eq!(bands.len(), BANDS);
        assert_eq!(loudest(&bands), band_of(440.0));
        // Nothing heard since: one flat frame, then nothing.
        while heard.recv_timeout(Duration::from_secs(10)).unwrap() != [0; BANDS] {}
        assert!(heard.recv_timeout(EVERY * 4).is_err());
        // Turned away, then back: the window hears where the sound is.
        scope.want(false);
        std::thread::sleep(IDLE * 2);
        scope.want(true);
        assert_eq!(
            heard.recv_timeout(Duration::from_secs(5)).unwrap(),
            [0; BANDS]
        );
        drop(scope);
        assert_eq!(
            heard.recv_timeout(Duration::from_secs(5)),
            Err(mpsc::RecvTimeoutError::Disconnected)
        );
    }

    /// What a frame costs: 10 in the tests, 1,000 to measure, in release:
    /// `$env:KANADE_SCOPE_FRAMES=1000; cargo test --release --lib scope_cost -- --nocapture`.
    #[test]
    fn scope_cost() {
        let frames: u32 = std::env::var("KANADE_SCOPE_FRAMES")
            .ok()
            .and_then(|frames| frames.parse().ok())
            .unwrap_or(10);
        let scope = Scope::default();
        let sound = sine(440.0, 0.5, WINDOW);
        let started = Instant::now();
        for _ in 0..frames {
            for chunk in sound.chunks(CHUNK) {
                scope.take(chunk, RATE, Instant::now());
            }
            assert!(scope.bands(Instant::now()).is_some());
        }
        println!("{frames} frames: {:?} each", started.elapsed() / frames);
    }

    /// The sound on its way out is heard once the window looks: the
    /// fixtures' 440 Hz tone lights its band.
    #[test]
    fn the_sound_played_lights_its_band() {
        use rodio::Source;

        use crate::audio::{Level, Sink, Speaker};
        use crate::library::track::tests::{FIXTURES, fixture};

        let (wav, _) = FIXTURES
            .iter()
            .find(|(_, format)| *format == "WAV")
            .unwrap();
        let scope = Arc::new(Scope::default());
        scope.want(true);
        let lost = Arc::new(AtomicBool::new(false));
        let (mut speaker, mut held) = Speaker::new(lost, Arc::clone(&scope), Arc::default());
        speaker.append(&fixture(wav), &Level::new(1.0)).unwrap();
        speaker.play();
        let samples = usize::from(held.channels().get()) * WINDOW * 2;
        assert_eq!(held.by_ref().take(samples).count(), samples);
        let bands = scope.bands(Instant::now()).unwrap();
        assert_eq!(loudest(&bands), band_of(440.0), "{bands:?}");
    }
}
