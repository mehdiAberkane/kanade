//! The sound brought to the rate of the output (KAN-134): Windows plays at
//! 48 kHz on most PCs, and most music is at 44.1 kHz.
//!
//! rodio would do it, by drawing a straight line between two samples, and
//! from scratch at each piece of sound it is given: their joints were heard,
//! a faint crackle 21 times a second under a quiet start. Here one filter
//! follows the sound from end to end, from one track to the next: each
//! sample of the output is worked out from the ones around it (`REACH` on
//! each side), by a windowed sine cardinal. What the output cannot carry is
//! left out, instead of coming back as another note.
//!
//! A sound already at the output's rate goes through untouched. What comes
//! out is at the rate and the channels of the output, so that rodio has
//! nothing left to convert.
//!
//! It runs on the sound card's thread. It allocates when the rate of the
//! sound changes, never from one sample to the next.

use std::f64::consts::PI;
use std::sync::LazyLock;
use std::time::Duration;

use rodio::{ChannelCount, Sample, SampleRate, Source};

/// How far the filter looks on each side, in frames of the slower of the two
/// rates: 0.7 ms at 44.1 kHz.
const REACH: u16 = 32;
/// The places between two frames the weights are worked out for, once: in
/// between, they are on a straight line, 100 dB close to the true ones.
const STEPS: u16 = 512;
/// The shape of its window (Kaiser's): what the filter takes out is 90 dB
/// lower, and up to 20 kHz, a CD's sound is as it was.
const BETA: f64 = 9.0;
/// The most a filter is widened, for a sound that much faster than the
/// output (768 kHz at 48 kHz). A file may say any rate: past this, it is
/// played, without all the care.
const WIDEST: f64 = 16.0;

/// Half of the filter, from its middle to its edge: the other is the same.
/// `STEPS` points from one frame to the next.
#[allow(clippy::cast_possible_truncation, reason = "a weight is 1 at most")]
static CURVE: LazyLock<Vec<f32>> = LazyLock::new(|| {
    let reach = f64::from(REACH);
    let middle = bessel(BETA);
    (0..=u32::from(REACH) * u32::from(STEPS) + 1)
        .map(|point| {
            let at = f64::from(point) / f64::from(STEPS);
            let sine = if point == 0 {
                1.0
            } else {
                (PI * at).sin() / (PI * at)
            };
            let window = bessel(BETA * (1.0 - (at / reach).powi(2)).max(0.0).sqrt()) / middle;
            (sine * window) as f32
        })
        .collect()
});

/// The modified Bessel function of order 0, which Kaiser's window is made of.
fn bessel(x: f64) -> f64 {
    let mut term = 1.0;
    let mut sum = 1.0;
    for n in 1..40 {
        term *= (x / 2.0 / f64::from(n)).powi(2);
        sum += term;
    }
    sum
}

/// The filter `at` frames from its middle, on a straight line between two
/// points of `CURVE`.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "positive, and within the curve"
)]
fn weight(curve: &[f32], at: f64) -> f32 {
    let at = at * f64::from(STEPS);
    let point = at as usize;
    let (Some(&before), Some(&after)) = (curve.get(point), curve.get(point + 1)) else {
        return 0.0;
    };
    before + (after - before) * (at - point as f64) as f32
}

/// A sound at the rate and the channels of the output.
pub(super) struct Converted<S> {
    sound: Frames<S>,
    /// None while the sound is at the rate of the output.
    filter: Option<Filter>,
    rate: SampleRate,
    channels: ChannelCount,
    /// The frame being given, and how much of it was.
    frame: Vec<Sample>,
    given: usize,
}

impl<S: Source> Converted<S> {
    pub(super) fn new(sound: S, channels: ChannelCount, rate: SampleRate) -> Self {
        // Worked out here, not on the sound card's thread.
        LazyLock::force(&CURVE);
        let sound = Frames::new(sound, channels);
        Self {
            filter: Filter::between(sound.rate, rate, channels),
            sound,
            rate,
            channels,
            frame: vec![0.0; usize::from(channels.get())],
            given: usize::from(channels.get()),
        }
    }

    /// Works out the next frame: false when there is none left.
    fn advance(&mut self) -> bool {
        loop {
            match &mut self.filter {
                None => {
                    if let Some(frame) = self.sound.next() {
                        self.frame.copy_from_slice(frame);
                        return true;
                    }
                }
                Some(filter) => {
                    if filter.fill(&mut self.sound) {
                        filter.give(&mut self.frame);
                        return true;
                    }
                }
            }
            // Over, or going on at another rate.
            if !self.sound.turn() {
                return false;
            }
            self.filter = Filter::between(self.sound.rate, self.rate, self.channels);
        }
    }
}

impl<S: Source> Iterator for Converted<S> {
    type Item = Sample;

    fn next(&mut self) -> Option<Sample> {
        if self.given == self.frame.len() {
            if !self.advance() {
                return None;
            }
            self.given = 0;
        }
        self.given += 1;
        self.frame.get(self.given - 1).copied()
    }
}

impl<S: Source> Source for Converted<S> {
    /// One piece from end to end: its rate and channels never change.
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        self.channels
    }

    fn sample_rate(&self) -> SampleRate {
        self.rate
    }

    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

/// A sound read a frame at a time, each on the channels of the output.
struct Frames<S> {
    sound: S,
    /// The rate of the frames given by `next`.
    rate: SampleRate,
    frame: Vec<Sample>,
    /// The rate of `frame`, when it is another one: not given yet.
    waiting: Option<SampleRate>,
    over: bool,
}

impl<S: Source> Frames<S> {
    fn new(sound: S, channels: ChannelCount) -> Self {
        Self {
            rate: sound.sample_rate(),
            sound,
            frame: vec![0.0; usize::from(channels.get())],
            waiting: None,
            over: false,
        }
    }

    /// The next frame at `rate`. None when there is none left, or when the
    /// sound goes on at another rate (`turn`).
    fn next(&mut self) -> Option<&[Sample]> {
        let rate = match self.waiting {
            Some(rate) => rate,
            None => self.read()?,
        };
        self.waiting = (rate != self.rate).then_some(rate);
        self.waiting.is_none().then_some(self.frame.as_slice())
    }

    /// Goes on at the rate of the frame that waits: false when none does.
    fn turn(&mut self) -> bool {
        let Some(rate) = self.waiting else {
            return false;
        };
        self.rate = rate;
        true
    }

    /// Reads a frame, and says its rate. As rodio does: one channel is heard
    /// on the first two, those the output has not are left out, and those
    /// the sound has not are silent.
    fn read(&mut self) -> Option<SampleRate> {
        if self.over {
            return None;
        }
        let Some(first) = self.sound.next() else {
            self.over = true;
            return None;
        };
        // A sound says the channels and the rate of the sample it gave last.
        let channels = self.sound.channels().get();
        let rate = self.sound.sample_rate();
        self.frame.fill(0.0);
        self.frame[0] = first;
        for channel in 1..usize::from(channels) {
            let sample = self.sound.next().unwrap_or(0.0);
            if let Some(kept) = self.frame.get_mut(channel) {
                *kept = sample;
            }
        }
        if channels == 1
            && let Some(second) = self.frame.get_mut(1)
        {
            *second = first;
        }
        Some(rate)
    }
}

/// The filter from one rate to another, and the frames it looks at.
struct Filter {
    from: u64,
    to: u64,
    channels: usize,
    /// The frames on each side of the one given.
    half: usize,
    /// What each frame looked at weighs, for each of the `STEPS` places the
    /// one given may be at, and the next frame.
    rows: Vec<f32>,
    /// The same, for the frame being given.
    weights: Vec<f32>,
    /// The last frames read, `weights.len()` of them up to `end`, and before
    /// them older ones: moved to the start once the end is reached.
    frames: Vec<Sample>,
    end: usize,
    /// How many frames to read before the next one is given.
    wanted: u64,
    /// Where the next frame given is, past the frame in the middle: in parts
    /// of `to`.
    past: u64,
    /// The silent frames read after the last of the sound.
    after: usize,
}

impl Filter {
    /// None when there is nothing to convert.
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the width is 16 at most, and the half 512"
    )]
    fn between(from: SampleRate, to: SampleRate, channels: ChannelCount) -> Option<Self> {
        if from == to {
            return None;
        }
        let channels = usize::from(channels.get());
        // Wider when the sound is faster than the output.
        let width = (f64::from(from.get()) / f64::from(to.get())).clamp(1.0, WIDEST);
        let half = (f64::from(REACH) * width).ceil() as usize;
        let looked_at = 2 * half * channels;
        let curve = CURVE.as_slice();
        let rows = (0..=STEPS)
            .flat_map(|step| {
                // The frame in the middle is the last of the first half.
                let middle = (half - 1) as f64 + f64::from(step) / f64::from(STEPS);
                (0..2 * half).map(move |place| {
                    let away = (place as f64 - middle).abs() / width;
                    weight(curve, away) / width as f32
                })
            })
            .collect();
        Some(Self {
            from: u64::from(from.get()),
            to: u64::from(to.get()),
            channels,
            half,
            rows,
            weights: vec![0.0; 2 * half],
            // Silence before the first frame.
            frames: vec![0.0; 8 * looked_at],
            end: looked_at,
            wanted: half as u64 + 1,
            past: 0,
            after: 0,
        })
    }

    /// Reads what the next frame is made of; after the sound, silence. False
    /// when the next frame would be after the end of the sound.
    fn fill<S: Source>(&mut self, sound: &mut Frames<S>) -> bool {
        while self.wanted > 0 {
            if let Some(frame) = sound.next() {
                self.push(frame);
            } else if self.after < self.half {
                self.after += 1;
                self.push(&[]);
            } else {
                return false;
            }
            self.wanted -= 1;
        }
        true
    }

    /// Adds a frame after the others: a silent one when it is empty.
    fn push(&mut self, frame: &[Sample]) {
        if self.end == self.frames.len() {
            let kept = self.weights.len() * self.channels;
            self.frames.copy_within(self.end - kept.., 0);
            self.end = kept;
        }
        let place = &mut self.frames[self.end..self.end + self.channels];
        if frame.is_empty() {
            place.fill(0.0);
        } else {
            place.copy_from_slice(frame);
        }
        self.end += self.channels;
    }

    /// The next frame, and how far the one after it is.
    fn give(&mut self, frame: &mut [Sample]) {
        let looked = self.weights.len();
        // Between two of the places worked out: which, and how far.
        let place = self.past * u64::from(STEPS);
        let row = usize::try_from(place / self.to).unwrap_or(0) * looked;
        let share = (place % self.to) as f32 / self.to as f32;
        let (before, after) = self.rows[row..row + 2 * looked].split_at(looked);
        for ((weight, before), after) in self.weights.iter_mut().zip(before).zip(after) {
            *weight = before + (after - before) * share;
        }
        let looked_at = &self.frames[self.end - looked * self.channels..self.end];
        frame.fill(0.0);
        for (weight, heard) in self
            .weights
            .iter()
            .zip(looked_at.chunks_exact(self.channels))
        {
            for (sum, sample) in frame.iter_mut().zip(heard) {
                *sum += weight * sample;
            }
        }
        self.past += self.from;
        self.wanted = self.past / self.to;
        self.past %= self.to;
    }
}

#[cfg(test)]
mod tests;
