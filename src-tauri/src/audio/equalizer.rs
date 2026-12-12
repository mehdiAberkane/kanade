//! The equalizer (KAN-92): ten bands an octave apart, from 31 Hz to 16 kHz,
//! each raised or lowered by up to 12 dB, with presets. It works on the
//! sound on its way to the output (`Held`), after the track's ReplayGain
//! (KAN-63) and the player's volume, before the waves (KAN-79) hear it.
//!
//! As the ReplayGain never raises a track past its peak, the equalizer
//! never raises the sound past full scale: the whole sound is lowered by
//! as much as the bands raise it at most (`Equalizer::preamp`).
//!
//! The output's thread neither waits nor allocates: the settings are kept
//! in atomics (`Tone`), and each sound (`Shaper`) works out its filters
//! from them at the start of a frame, when they changed.

use std::f32::consts::{PI, SQRT_2};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use serde::{Deserialize, Serialize};

/// The bands.
pub const BANDS: usize = 10;
/// Their centres, in Hz.
pub const FREQUENCIES: [f32; BANDS] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1_000.0, 2_000.0, 4_000.0, 8_000.0, 16_000.0,
];
/// A band is raised or lowered by this much at most, in dB.
pub const MAX_DB: f32 = 12.0;
/// Each band an octave wide.
const Q: f32 = SQRT_2;
/// A band at or above this share of the sound's rate is left out: the
/// filter could not be made.
const HIGHEST_SHARE: f32 = 0.45;
/// The channels shaped; past them, a sound plays as it is.
const CHANNELS: usize = 8;
/// The rate the loudest frequency is worked out at.
const CHECK_RATE: u32 = 48_000;
/// Frequencies looked at for the loudest one, from 20 Hz to 20 kHz.
const CHECKS: u16 = 240;
/// A filter's memory below this is silence: never left to dwindle through
/// the numbers too small for the processor to work fast with.
const TINY: f32 = 1e-25;

/// A setting of the bands, as the window names it; a list the window
/// keeps too (`src/lib/equalizer.ts`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Preset {
    #[default]
    Flat,
    Bass,
    Treble,
    Vocal,
    Rock,
    Pop,
    Jazz,
    Classical,
    Electronic,
    Acoustic,
    /// The bands set by hand; an unknown name too.
    #[serde(other)]
    Custom,
}

/// Settings › Lecture › Égaliseur.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Equalizer {
    pub on: bool,
    pub preset: Preset,
    /// Each band's gain, in dB, from the lowest.
    pub gains: [f32; BANDS],
}

impl Default for Equalizer {
    fn default() -> Self {
        Self {
            on: false,
            preset: Preset::Flat,
            gains: [0.0; BANDS],
        }
    }
}

impl Equalizer {
    /// Each band within its bounds, to the tenth of a dB; a value that is
    /// not a number is none.
    pub fn checked(self) -> Self {
        let gains = self.gains.map(|db| {
            if db.is_finite() {
                (db.clamp(-MAX_DB, MAX_DB) * 10.0).round() / 10.0
            } else {
                0.0
            }
        });
        Self { gains, ..self }
    }

    /// The factor the whole sound is lowered by, so that no frequency comes
    /// out louder than it went in: as much as the bands raise the loudest
    /// one, overlapping bands summed. 1 when no band raises any.
    pub fn preamp(&self) -> f32 {
        let filters = self
            .gains
            .iter()
            .zip(FREQUENCIES)
            .filter_map(|(&db, hz)| Biquad::peaking(hz, db, CHECK_RATE))
            .collect::<Vec<_>>();
        let highest = (0..=CHECKS)
            .map(|step| {
                // From 20 Hz to 20 kHz, evenly to the ear.
                let hz = 20.0 * 1_000f32.powf(f32::from(step) / f32::from(CHECKS));
                let w = 2.0 * PI * hz / CHECK_RATE as f32;
                filters.iter().map(|filter| filter.gain_db(w)).sum::<f32>()
            })
            .fold(0.0, f32::max);
        10f32.powf(-highest / 20.0)
    }
}

/// A filter that raises or lowers the sound around a frequency (Robert
/// Bristow-Johnson's « peaking EQ »), its coefficients over a0.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
}

impl Biquad {
    /// `db` around `hz` at `rate`; none when it changes nothing or cannot
    /// be made at that rate.
    #[allow(
        clippy::cast_precision_loss,
        reason = "a sound's rate is far below 2^24"
    )]
    fn peaking(hz: f32, db: f32, rate: u32) -> Option<Self> {
        let rate = rate as f32;
        if db.abs() < 0.05 || rate <= 0.0 || hz >= rate * HIGHEST_SHARE {
            return None;
        }
        let a = 10f32.powf(db / 40.0);
        let w0 = 2.0 * PI * hz / rate;
        let alpha = w0.sin() / (2.0 * Q);
        let cos = w0.cos();
        let a0 = 1.0 + alpha / a;
        Some(Self {
            b0: alpha.mul_add(a, 1.0) / a0,
            b1: -2.0 * cos / a0,
            b2: (-alpha).mul_add(a, 1.0) / a0,
            a1: -2.0 * cos / a0,
            a2: (1.0 - alpha / a) / a0,
        })
    }

    /// Its gain, in dB, at the angular frequency `w` (radians a sample).
    fn gain_db(&self, w: f32) -> f32 {
        let (sin, cos) = w.sin_cos();
        let (sin2, cos2) = (2.0 * w).sin_cos();
        let power = |c0: f32, c1: f32, c2: f32| {
            let re = c2.mul_add(cos2, c1.mul_add(cos, c0));
            let im = c2.mul_add(sin2, c1 * sin);
            re.mul_add(re, im * im)
        };
        let top = power(self.b0, self.b1, self.b2);
        let bottom = power(1.0, self.a1, self.a2);
        10.0 * (top / bottom).log10()
    }

    /// `x` through the filter whose memory is `memory`.
    fn run(&self, x: f32, memory: &mut [f32; 2]) -> f32 {
        let y = self.b0.mul_add(x, memory[0]);
        memory[0] = self.a1.mul_add(-y, self.b1.mul_add(x, memory[1]));
        memory[1] = self.a2.mul_add(-y, self.b2 * x);
        for value in memory.iter_mut() {
            if value.abs() < TINY {
                *value = 0.0;
            }
        }
        y
    }
}

/// The equalizer as the output's threads read it: set by the player, read
/// by each sound at the start of a frame.
#[derive(Debug, Default)]
pub struct Tone {
    on: AtomicBool,
    gains: [AtomicU32; BANDS],
    preamp: AtomicU32,
    /// Moved on once the rest is written: a sound that sees it move reads
    /// the rest again.
    version: AtomicU32,
}

impl Tone {
    pub fn set(&self, equalizer: &Equalizer) {
        for (gain, db) in self.gains.iter().zip(equalizer.gains) {
            gain.store(db.to_bits(), Ordering::Relaxed);
        }
        self.preamp
            .store(equalizer.preamp().to_bits(), Ordering::Relaxed);
        self.on.store(equalizer.on, Ordering::Relaxed);
        self.version.fetch_add(1, Ordering::Release);
    }
}

/// A sound shaped by the equalizer, on the output's thread.
pub(super) struct Shaper {
    tone: Arc<Tone>,
    /// The version of the tone the filters were made from.
    seen: Option<u32>,
    rate: u32,
    channels: u16,
    on: bool,
    preamp: f32,
    /// The filter of each band, none for a band that changes nothing.
    filters: [Option<Biquad>; BANDS],
    /// Each band's memory, channel by channel.
    memory: [[[f32; 2]; CHANNELS]; BANDS],
    /// The sample's place in its frame.
    slot: u16,
}

impl Shaper {
    pub(super) fn new(tone: Arc<Tone>) -> Self {
        Self {
            tone,
            seen: None,
            rate: 0,
            channels: 1,
            on: false,
            preamp: 1.0,
            filters: [None; BANDS],
            memory: [[[0.0; 2]; CHANNELS]; BANDS],
            slot: 0,
        }
    }

    /// `sample` on its way out, shaped; `format` says the channels and rate
    /// of its sound, asked at the start of each frame.
    pub(super) fn shape(&mut self, sample: f32, format: impl FnOnce() -> (u16, u32)) -> f32 {
        if self.slot == 0 {
            let (channels, rate) = format();
            self.follow(channels.max(1), rate);
        }
        let channel = usize::from(self.slot);
        self.slot += 1;
        if self.slot >= self.channels {
            self.slot = 0;
        }
        if !self.on {
            return sample;
        }
        let mut x = sample * self.preamp;
        if channel < CHANNELS {
            for (filter, memory) in self.filters.iter().zip(&mut self.memory) {
                if let Some(filter) = filter {
                    x = filter.run(x, &mut memory[channel]);
                }
            }
        }
        x
    }

    /// The filters made again when the tone or the sound's format changed.
    fn follow(&mut self, channels: u16, rate: u32) {
        let version = self.tone.version.load(Ordering::Acquire);
        if self.seen == Some(version) && rate == self.rate && channels == self.channels {
            return;
        }
        let on = self.tone.on.load(Ordering::Relaxed);
        if !self.on || rate != self.rate || channels != self.channels {
            // Another sound, or shaped anew: nothing of the last one heard.
            self.memory = [[[0.0; 2]; CHANNELS]; BANDS];
        }
        self.seen = Some(version);
        self.rate = rate;
        self.channels = channels;
        self.on = on;
        self.preamp = f32::from_bits(self.tone.preamp.load(Ordering::Relaxed));
        for ((filter, gain), hz) in self
            .filters
            .iter_mut()
            .zip(&self.tone.gains)
            .zip(FREQUENCIES)
        {
            let db = f32::from_bits(gain.load(Ordering::Relaxed));
            *filter = Biquad::peaking(hz, db, rate);
        }
    }
}

#[cfg(test)]
mod tests;
