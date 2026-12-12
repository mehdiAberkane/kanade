//! Pause and play on without a jolt (KAN-76): the sound fades out over
//! `FADE_MS` before it stops, and fades in when it plays on, instead of
//! stopping and starting at full volume from one sample to the next.
//!
//! The fade is made on the sound on its way to the output (`Fading`, inside
//! `Held`), sample by sample. Faded out, the sound is held: nothing more is
//! taken from rodio's player, so the track waits exactly where the fade
//! ended and its position does not move. A seek waits for the player to be
//! pulled: asked while the sound is paused, it pauses rodio's player first,
//! whose silence is then taken, and the seek with it (`Switch::player_paused`).
//! A track played from its start starts at full volume at once: only a
//! sound that stopped somewhere fades in.
//!
//! The same fade blends two tracks (KAN-92): the one ending fades out for
//! good while the next fades in, each over the crossfade's length and along
//! a curve that keeps their sum as loud as one track (`Curve::Power`); a
//! track left for another (« Suivant ») fades out as a pause does
//! (`Switch::let_out`), instead of being cut.

use std::f32::consts::FRAC_PI_2;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, Ordering};
use std::time::Duration;

use rodio::{ChannelCount, Sample, SampleRate, Source};

/// How long the sound takes to fade out at a pause, and in when it plays on.
const FADE_MS: u32 = 250;
#[cfg(test)]
pub(super) const FADE: Duration = Duration::from_millis(FADE_MS as u64);

/// How the volume follows the fade's progress.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub(super) enum Curve {
    /// The square of the progress: a sound that fades to silence, or back,
    /// sounds even.
    Even = 0,
    /// The sine of a quarter turn: two tracks blending, one out and one in,
    /// keep the power of one (`sin² + cos² = 1`).
    Power = 1,
}

impl Curve {
    fn of(value: u8) -> Self {
        if value == Self::Power as u8 {
            Self::Power
        } else {
            Self::Even
        }
    }

    /// The volume at `share` (0 to 1) of the fade.
    fn gain(self, share: f32) -> f32 {
        if share <= 0.0 || share >= 1.0 {
            return share.clamp(0.0, 1.0);
        }
        match self {
            Self::Even => share * share,
            Self::Power => (share * FRAC_PI_2).sin(),
        }
    }

    /// The share of the fade where this curve gives `gain`: the fade goes
    /// on from the same volume when its curve changes.
    fn share(self, gain: f32) -> f32 {
        let gain = gain.clamp(0.0, 1.0);
        match self {
            Self::Even => gain.sqrt(),
            Self::Power => gain.asin() / FRAC_PI_2,
        }
    }
}

/// What the speaker asks of its sound, read by the output's thread.
#[derive(Debug)]
pub(super) struct Switch {
    /// The sound wanted: false fades it out, then holds it.
    playing: AtomicBool,
    /// rodio's player is paused: it gives silence, which is taken (not held)
    /// so that a seek goes through.
    player_paused: AtomicBool,
    /// The next start is at full volume at once: a track played from its
    /// beginning.
    at_once: AtomicBool,
    /// The speaker was dropped: its sound is let go, to end.
    gone: AtomicBool,
    /// How long the next fade takes, in milliseconds.
    fade_ms: AtomicU32,
    /// Its `Curve`.
    curve: AtomicU8,
    /// Faded out for good, another track's sound coming instead: the waves
    /// no longer hear it (KAN-92).
    leaving: AtomicBool,
}

impl Switch {
    /// A new speaker's: its player paused, nothing played yet.
    pub(super) fn new() -> Self {
        Self {
            playing: AtomicBool::new(false),
            player_paused: AtomicBool::new(true),
            at_once: AtomicBool::new(true),
            gone: AtomicBool::new(false),
            fade_ms: AtomicU32::new(FADE_MS),
            curve: AtomicU8::new(Curve::Even as u8),
            leaving: AtomicBool::new(false),
        }
    }

    /// The next fade: `ms` long, along `curve`.
    fn fade(&self, ms: u32, curve: Curve) {
        self.fade_ms.store(ms.max(1), Ordering::SeqCst);
        self.curve.store(curve as u8, Ordering::SeqCst);
    }

    /// The sound comes back (rodio's player playing): at once the first
    /// time from a track's start, else faded in.
    pub(super) fn play(&self) {
        self.fade(FADE_MS, Curve::Even);
        self.player_paused.store(false, Ordering::SeqCst);
        self.playing.store(true, Ordering::SeqCst);
    }

    /// The sound fades out, then is held where it ended.
    pub(super) fn pause(&self) {
        self.fade(FADE_MS, Curve::Even);
        self.at_once.store(false, Ordering::SeqCst);
        self.playing.store(false, Ordering::SeqCst);
    }

    /// The sound plays, rising from silence over `over` as the track
    /// before it fades out (KAN-92).
    pub(super) fn blend_in(&self, over: Duration) {
        self.fade(millis(over), Curve::Power);
        self.at_once.store(false, Ordering::SeqCst);
        self.player_paused.store(false, Ordering::SeqCst);
        self.playing.store(true, Ordering::SeqCst);
    }

    /// The sound fades out for good over `over`, as the next track fades in.
    pub(super) fn blend_out(&self, over: Duration) {
        self.fade(millis(over), Curve::Power);
        self.leave();
    }

    /// The sound fades out for good, as a pause does: another track plays
    /// instead.
    pub(super) fn let_out(&self) {
        self.fade(FADE_MS, Curve::Even);
        self.leave();
    }

    fn leave(&self) {
        self.leaving.store(true, Ordering::SeqCst);
        self.at_once.store(false, Ordering::SeqCst);
        self.playing.store(false, Ordering::SeqCst);
    }

    pub(super) fn playing(&self) -> bool {
        self.playing.load(Ordering::SeqCst)
    }

    /// Whether its sound is on its way out for good: not the one heard.
    pub(super) fn leaving(&self) -> bool {
        self.leaving.load(Ordering::Relaxed)
    }

    /// rodio's player was paused: its silence is taken again.
    pub(super) fn player_paused(&self) {
        self.player_paused.store(true, Ordering::SeqCst);
    }

    /// The track was moved to `to`: played from there, it fades in.
    pub(super) fn seeked(&self, to: Duration) {
        if !to.is_zero() {
            self.at_once.store(false, Ordering::SeqCst);
        }
    }

    /// The speaker is gone: its sound is taken to its end.
    pub(super) fn let_go(&self) {
        self.gone.store(true, Ordering::SeqCst);
    }
}

fn millis(duration: Duration) -> u32 {
    u32::try_from(duration.as_millis()).unwrap_or(u32::MAX)
}

/// `inner`'s sound, faded in and out as its switch asks.
pub(super) struct Fading<S> {
    inner: S,
    switch: Arc<Switch>,
    /// Where the fade is, in frames: from 0 (silent) to `whole` (full).
    progress: u32,
    /// The frames of a whole fade, at the sound's rate.
    whole: u32,
    curve: Curve,
    /// The volume of the current frame.
    gain: f32,
    /// Nothing taken from `inner`: the sound faded out.
    holding: bool,
    /// The sample's place in its frame. The fade moves, and the hold starts
    /// or ends, between two frames only: the channels never swap.
    slot: u16,
    channels: u16,
}

impl<S: Source> Fading<S> {
    pub(super) fn new(inner: S, switch: Arc<Switch>) -> Self {
        Self {
            inner,
            switch,
            progress: 0,
            whole: 1,
            curve: Curve::Even,
            gain: 0.0,
            holding: false,
            slot: 0,
            channels: 1,
        }
    }

    /// At the start of a frame: the fade one frame further, and whether the
    /// sound is held.
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a share between 0 and 1 of a whole that fits in a u32"
    )]
    fn frame(&mut self) {
        self.channels = self.inner.channels().get();
        let switch = &self.switch;
        let ms = u64::from(switch.fade_ms.load(Ordering::Relaxed));
        let whole = u64::from(self.inner.sample_rate().get()) * ms / 1000;
        let whole = u32::try_from(whole).unwrap_or(u32::MAX).max(1);
        let curve = Curve::of(switch.curve.load(Ordering::Relaxed));
        if whole != self.whole || curve != self.curve {
            // Another length or curve: on from the same volume.
            let share = curve.share(self.gain);
            self.progress = (share * whole as f32).round() as u32;
            self.whole = whole;
            self.curve = curve;
        }
        let playing = switch.playing.load(Ordering::Relaxed);
        self.progress = if !playing {
            self.progress.saturating_sub(1)
        } else if switch.at_once.load(Ordering::Relaxed) {
            whole
        } else {
            self.progress.saturating_add(1)
        }
        .min(whole);
        self.gain = self.curve.gain(self.progress as f32 / whole as f32);
        self.holding = !playing
            && self.progress == 0
            && !switch.player_paused.load(Ordering::Relaxed)
            && !switch.gone.load(Ordering::Relaxed);
    }
}

impl<S: Source> Iterator for Fading<S> {
    type Item = Sample;

    fn next(&mut self) -> Option<Sample> {
        if self.slot == 0 {
            self.frame();
        }
        let sample = if self.holding {
            0.0
        } else {
            self.inner.next()? * self.gain
        };
        self.slot += 1;
        if self.slot >= self.channels {
            self.slot = 0;
        }
        Some(sample)
    }
}

impl<S: Source> Source for Fading<S> {
    fn current_span_len(&self) -> Option<usize> {
        self.inner.current_span_len()
    }

    fn channels(&self) -> ChannelCount {
        self.inner.channels()
    }

    fn sample_rate(&self) -> SampleRate {
        self.inner.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }
}

#[cfg(test)]
mod tests {
    use std::num::NonZero;

    use std::f32::consts::FRAC_PI_2;

    use rodio::buffer::SamplesBuffer;

    use super::*;

    const RATE: u32 = 1_000;
    /// Frames in a fade, at `RATE`.
    const FADE_FRAMES: usize = 250;

    /// A stereo sound whose frame `k` is (k, -k): what was taken, and in
    /// which channel, shows in each sample.
    fn counting(frames: usize) -> SamplesBuffer {
        let samples: Vec<Sample> = (1..=frames)
            .flat_map(|k| {
                let k = k as f32;
                [k, -k]
            })
            .collect();
        SamplesBuffer::new(
            NonZero::new(2).unwrap(),
            NonZero::new(RATE).unwrap(),
            samples,
        )
    }

    /// The next `frames` frames, as (left, right).
    fn take(fading: &mut Fading<SamplesBuffer>, frames: usize) -> Vec<(f32, f32)> {
        (0..frames)
            .map(|_| (fading.next().unwrap(), fading.next().unwrap()))
            .collect()
    }

    /// The volume a frame played at: its left sample over the frame's number.
    fn volume((left, _): (f32, f32), number: f32) -> f32 {
        left / number
    }

    #[test]
    fn a_track_from_its_start_plays_at_full_volume_at_once() {
        let switch = Arc::new(Switch::new());
        let mut fading = Fading::new(counting(10), Arc::clone(&switch));
        switch.play();
        let frames = take(&mut fading, 3);
        assert_eq!(frames, [(1.0, -1.0), (2.0, -2.0), (3.0, -3.0)]);
        // The sound as it is: its channels, rate and length.
        assert_eq!(fading.channels().get(), 2);
        assert_eq!(fading.sample_rate().get(), RATE);
        assert_eq!(fading.current_span_len(), counting(10).current_span_len());
        assert_eq!(fading.total_duration(), counting(10).total_duration());
    }

    #[test]
    fn a_pause_fades_out_then_holds_and_play_fades_in_from_there() {
        let switch = Arc::new(Switch::new());
        let mut fading = Fading::new(counting(2_000), Arc::clone(&switch));
        switch.play();
        take(&mut fading, 100);

        switch.pause();
        let out = take(&mut fading, FADE_FRAMES);
        // Down evenly, frame after frame, to silence; the channels in place.
        let volumes: Vec<f32> = out
            .iter()
            .zip(101..)
            .map(|(frame, k)| volume(*frame, k as f32))
            .collect();
        assert!(volumes[0] > 0.99, "{}", volumes[0]);
        assert!(volumes.windows(2).all(|pair| pair[1] < pair[0]));
        let half = volumes[FADE_FRAMES / 2 - 1];
        assert!((half - 0.25).abs() < 0.01, "{half}");
        assert!(out.iter().all(|&(left, right)| left >= 0.0 && right <= 0.0));
        assert_eq!(out.last(), Some(&(0.0, 0.0)));

        // Held: silence, and nothing is taken from the track meanwhile.
        assert!(
            take(&mut fading, 500)
                .iter()
                .all(|&frame| frame == (0.0, 0.0))
        );
        switch.play();
        let back = take(&mut fading, FADE_FRAMES + 10);
        // On from the first frame not taken (350, held as the fade ended),
        // rising evenly.
        assert!(volume(back[0], 350.0) < 0.001);
        assert!(back.windows(2).all(|pair| pair[1].0 > pair[0].0));
        assert!(back.iter().all(|&(left, right)| right == -left));
        assert_eq!(back[FADE_FRAMES + 5], (605.0, -605.0));
    }

    #[test]
    fn the_channels_stay_in_place_whenever_the_pause_comes() {
        let switch = Arc::new(Switch::new());
        let mut fading = Fading::new(counting(2_000), Arc::clone(&switch));
        switch.play();
        // Paused in the middle of a frame: it ends before the fade starts.
        fading.next();
        switch.pause();
        assert_eq!(fading.next(), Some(-1.0));
        for _ in 0..(FADE_FRAMES + 50) * 2 + 1 {
            fading.next();
        }
        // Played on in the middle of a frame of silence: the same.
        switch.play();
        assert_eq!(fading.next(), Some(0.0));
        let back = take(&mut fading, FADE_FRAMES + 10);
        assert!(
            back.iter()
                .all(|&(left, right)| left >= 0.0 && right == -left)
        );
    }

    #[test]
    fn played_from_elsewhere_it_fades_in() {
        let switch = Arc::new(Switch::new());
        let mut fading = Fading::new(counting(1_000), Arc::clone(&switch));
        switch.seeked(Duration::ZERO);
        switch.seeked(Duration::from_secs(1));
        switch.play();
        let frames = take(&mut fading, FADE_FRAMES + 1);
        assert!(volume(frames[0], 1.0) < 0.001);
        let half = volume(frames[FADE_FRAMES / 2 - 1], FADE_FRAMES as f32 / 2.0);
        assert!((half - 0.25).abs() < 0.01, "{half}");
        assert_eq!(frames[FADE_FRAMES], (251.0, -251.0));
    }

    #[test]
    fn the_player_paused_or_the_speaker_gone_its_sound_is_taken() {
        let switch = Arc::new(Switch::new());
        let mut fading = Fading::new(counting(1_000), Arc::clone(&switch));
        // Never played: rodio's player is paused, its sound is taken (silent).
        assert!(!switch.playing());
        assert_eq!(take(&mut fading, 2), [(0.0, -0.0), (0.0, -0.0)]);
        switch.play();
        take(&mut fading, 10);
        switch.pause();
        take(&mut fading, FADE_FRAMES + 10);
        // Held; then rodio's player paused for a seek: taken again.
        switch.player_paused();
        assert_eq!(take(&mut fading, 1), [(0.0, -0.0)]);
        let left = fading.inner.len();
        take(&mut fading, 10);
        assert_eq!(fading.inner.len(), left - 20);

        // Held, then the speaker gone: taken to its end.
        switch.play();
        switch.pause();
        take(&mut fading, FADE_FRAMES + 10);
        let held = fading.inner.len();
        take(&mut fading, 10);
        assert_eq!(fading.inner.len(), held);
        switch.let_go();
        assert_eq!(fading.by_ref().count(), held);
        assert_eq!(fading.next(), None);
    }

    /// Two tracks blending over `ms` milliseconds at `RATE`: the volume of
    /// the one fading in and of the one fading out, frame by frame.
    fn blend(ms: u64) -> (Vec<f32>, Vec<f32>) {
        let over = Duration::from_millis(ms);
        let frames = usize::try_from(ms).unwrap();
        let out_switch = Arc::new(Switch::new());
        let mut out = Fading::new(counting(5_000), Arc::clone(&out_switch));
        out_switch.play();
        take(&mut out, 100);
        let in_switch = Arc::new(Switch::new());
        let mut inn = Fading::new(counting(5_000), Arc::clone(&in_switch));
        in_switch.blend_in(over);
        out_switch.blend_out(over);
        let rising = take(&mut inn, frames)
            .iter()
            .zip(1..)
            .map(|(frame, k)| volume(*frame, k as f32))
            .collect();
        let falling = take(&mut out, frames)
            .iter()
            .zip(101..)
            .map(|(frame, k)| volume(*frame, k as f32))
            .collect();
        (rising, falling)
    }

    #[test]
    fn a_blend_keeps_the_power_of_one_track() {
        // Two seconds at RATE: 2,000 frames.
        let (rising, falling) = blend(2_000);
        assert!(rising[0] < 0.001, "{}", rising[0]);
        assert!(falling[0] > 0.999, "{}", falling[0]);
        assert!(rising.windows(2).all(|pair| pair[1] >= pair[0]));
        assert!(falling.windows(2).all(|pair| pair[1] <= pair[0]));
        // Half way, each at -3 dB: together as loud as one.
        assert!((rising[999] - (FRAC_PI_2 * 0.5).sin()).abs() < 0.01);
        // At each frame, the two together as loud as one.
        for (up, down) in rising.iter().zip(&falling) {
            let power = up.mul_add(*up, down * down);
            assert!((power - 1.0).abs() < 0.01, "{power}");
        }
        assert_eq!(rising.last(), Some(&1.0));
        assert_eq!(falling.last(), Some(&0.0));
    }

    #[test]
    fn a_track_let_out_fades_as_a_pause_then_holds_for_good() {
        let switch = Arc::new(Switch::new());
        let mut fading = Fading::new(counting(2_000), Arc::clone(&switch));
        switch.play();
        take(&mut fading, 10);
        assert!(!switch.leaving());
        switch.let_out();
        assert!(switch.leaving());
        let out = take(&mut fading, FADE_FRAMES);
        let half = volume(out[FADE_FRAMES / 2 - 1], (10 + FADE_FRAMES / 2) as f32);
        assert!((half - 0.25).abs() < 0.01, "{half}");
        assert_eq!(out.last(), Some(&(0.0, 0.0)));
        let held = fading.inner.len();
        take(&mut fading, 10);
        assert_eq!(fading.inner.len(), held);
    }

    #[test]
    fn a_fade_changed_half_way_goes_on_from_the_same_volume() {
        let switch = Arc::new(Switch::new());
        let mut fading = Fading::new(counting(10_000), Arc::clone(&switch));
        // Blending in over 4 s, then paused half way: down from where it
        // was, over a pause's fade, never louder.
        switch.blend_in(Duration::from_secs(4));
        let up = take(&mut fading, 2_000);
        let reached = volume(up[1_999], 2_000.0);
        switch.pause();
        let down: Vec<f32> = take(&mut fading, FADE_FRAMES)
            .iter()
            .zip(2_001..)
            .map(|(frame, k)| volume(*frame, k as f32))
            .collect();
        assert!((down[0] - reached).abs() < 0.01, "{} {reached}", down[0]);
        assert!(down.windows(2).all(|pair| pair[1] <= pair[0]));
        // Its fade lasts a pause's, from a share of the way.
        assert!(down.iter().position(|v| *v == 0.0).unwrap() < FADE_FRAMES);
        // Played on: back up along a pause's curve, not at once.
        switch.play();
        assert!(volume(take(&mut fading, 1)[0], 2_000.0) < 0.01);
    }

    #[test]
    fn the_curves_meet_at_their_ends() {
        for curve in [Curve::Even, Curve::Power] {
            assert_eq!(curve.gain(0.0), 0.0);
            assert_eq!(curve.gain(1.0), 1.0);
            assert_eq!(curve.gain(-1.0), 0.0);
            assert_eq!(curve.gain(2.0), 1.0);
            for share in [0.1, 0.5, 0.9] {
                assert!((curve.share(curve.gain(share)) - share).abs() < 1e-5);
            }
        }
        assert_eq!(Curve::of(1), Curve::Power);
        assert_eq!(Curve::of(7), Curve::Even);
        assert_eq!(millis(Duration::from_secs(u64::MAX)), u32::MAX);
    }
}
