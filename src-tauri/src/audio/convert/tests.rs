use std::f64::consts::TAU;

use super::*;

/// Pieces of sound, each with its channels and its rate, one after the
/// other: as the player's queue gives its tracks.
struct Pieces {
    pieces: Vec<(u16, u32, Vec<f32>)>,
    piece: usize,
    at: usize,
    /// The piece the last sample was from.
    heard: usize,
}

impl Pieces {
    fn new(pieces: Vec<(u16, u32, Vec<f32>)>) -> Self {
        Self {
            pieces,
            piece: 0,
            at: 0,
            heard: 0,
        }
    }
}

impl Iterator for Pieces {
    type Item = f32;

    fn next(&mut self) -> Option<f32> {
        loop {
            let (_, _, samples) = self.pieces.get(self.piece)?;
            if let Some(&sample) = samples.get(self.at) {
                self.at += 1;
                self.heard = self.piece;
                return Some(sample);
            }
            self.piece += 1;
            self.at = 0;
        }
    }
}

impl Source for Pieces {
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        self.pieces[self.heard].0.try_into().unwrap()
    }

    fn sample_rate(&self) -> SampleRate {
        self.pieces[self.heard].1.try_into().unwrap()
    }

    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

fn converted(pieces: Vec<(u16, u32, Vec<f32>)>, channels: u16, rate: u32) -> Converted<Pieces> {
    Converted::new(
        Pieces::new(pieces),
        channels.try_into().unwrap(),
        rate.try_into().unwrap(),
    )
}

/// `frames` of a sine of `hz`, half of full scale, from the frame `first`.
#[allow(clippy::cast_possible_truncation, reason = "half at most")]
fn sine(hz: f64, rate: u32, first: u32, frames: u32) -> Vec<f32> {
    (first..first + frames)
        .map(|n| ((TAU * hz * f64::from(n) / f64::from(rate)).sin() * 0.5) as f32)
        .collect()
}

/// How far `heard` is from `expected`, in dB below full scale, at its worst.
fn farthest(heard: &[f32], expected: &[f32]) -> f32 {
    assert_eq!(heard.len(), expected.len());
    let worst = heard
        .iter()
        .zip(expected)
        .map(|(a, b)| (a - b).abs())
        .fold(0.0, f32::max);
    20.0 * worst.max(1e-9).log10()
}

#[test]
fn a_sound_at_the_rate_of_the_output_goes_through_untouched() {
    let sound: Vec<f32> = sine(440.0, 48_000, 0, 2_000);
    let mut output = converted(vec![(2, 48_000, sound.clone())], 2, 48_000);
    assert_eq!(output.by_ref().collect::<Vec<_>>(), sound);
    assert_eq!(output.next(), None);
}

/// What rodio relies on to leave the sound as it is.
#[test]
fn it_is_one_piece_at_the_rate_and_channels_of_the_output() {
    let output = converted(vec![(1, 44_100, vec![0.0; 10])], 2, 48_000);
    assert_eq!(output.current_span_len(), None);
    assert_eq!(output.channels().get(), 2);
    assert_eq!(output.sample_rate().get(), 48_000);
    assert_eq!(output.total_duration(), None);
}

#[test]
fn a_sine_is_the_same_sine_at_every_rate() {
    for (from, to, hz) in [
        (44_100, 48_000, 1_000.0),
        (44_100, 48_000, 15_000.0),
        (48_000, 44_100, 15_000.0),
        (96_000, 48_000, 15_000.0),
        (192_000, 44_100, 1_000.0),
        (22_050, 48_000, 7_000.0),
        (44_100, 96_000, 15_000.0),
        (8_000, 48_000, 1_000.0),
        (44_056, 48_000, 1_000.0),
    ] {
        let heard: Vec<f32> =
            converted(vec![(1, from, sine(hz, from, 0, from / 4))], 1, to).collect();
        let frames = (from / 4 * to).div_ceil(from);
        assert_eq!(heard.len(), frames as usize, "{from} to {to}");
        // But its ends, where silence is in the filter's reach.
        let away = farthest(
            &heard[500..heard.len() - 500],
            &sine(hz, to, 500, frames - 1_000),
        );
        assert!(away < -80.0, "{hz} Hz from {from} to {to}: {away} dB");
    }
}

#[test]
fn what_the_output_cannot_carry_is_left_out() {
    // 30 kHz, which would come back at 18 kHz.
    let sound = sine(30_000.0, 96_000, 0, 24_000);
    let heard: Vec<f32> = converted(vec![(1, 96_000, sound)], 1, 48_000).collect();
    let silence = vec![0.0; heard.len() - 1_000];
    let left = farthest(&heard[500..heard.len() - 500], &silence);
    assert!(left < -80.0, "{left} dB");
}

#[test]
fn each_channel_goes_to_its_own() {
    let stereo = vec![0.1, 0.2, 0.3, 0.4];
    let one = |channels, sound: &[f32], to| {
        converted(vec![(channels, 48_000, sound.to_vec())], to, 48_000).collect::<Vec<_>>()
    };
    // One channel is heard on both sides, and nowhere else.
    assert_eq!(one(1, &[0.1, 0.2], 2), [0.1, 0.1, 0.2, 0.2]);
    assert_eq!(one(1, &[0.1], 4), [0.1, 0.1, 0.0, 0.0]);
    // Those the output has not are left out, those it has more are silent.
    assert_eq!(one(2, &stereo, 1), [0.1, 0.3]);
    assert_eq!(one(2, &stereo, 3), [0.1, 0.2, 0.0, 0.3, 0.4, 0.0]);
    // A frame cut short is completed with silence.
    assert_eq!(one(2, &stereo[..3], 2), [0.1, 0.2, 0.3, 0.0]);
    // Converted too: a loud left, a silent right.
    let left: Vec<f32> = sine(1_000.0, 44_100, 0, 4_410)
        .into_iter()
        .flat_map(|sample| [sample, 0.0])
        .collect();
    let heard: Vec<f32> = converted(vec![(2, 44_100, left)], 2, 48_000).collect();
    assert!(heard.iter().step_by(2).any(|sample| *sample > 0.4));
    assert!(heard.iter().skip(1).step_by(2).all(|sample| *sample == 0.0));
}

/// An album without gaps: the second track is the rest of the first, and
/// the filter goes from one to the other, whatever their channels.
#[test]
fn a_track_goes_on_into_the_next() {
    let whole = sine(1_000.0, 44_100, 0, 20_000);
    let (first, second) = whole.split_at(9_999);
    let second: Vec<f32> = second
        .iter()
        .flat_map(|sample| [*sample, *sample])
        .collect();
    let cut = converted(
        vec![(1, 44_100, first.to_vec()), (2, 44_100, second)],
        2,
        48_000,
    );
    let uncut = converted(vec![(1, 44_100, whole.clone())], 2, 48_000);
    assert_eq!(cut.collect::<Vec<_>>(), uncut.collect::<Vec<_>>());
}

#[test]
fn a_track_at_another_rate_follows_whole() {
    let tracks = vec![
        (1, 44_100, sine(1_000.0, 44_100, 0, 44_100)),
        (1, 48_000, sine(500.0, 48_000, 0, 4_800)),
        (1, 96_000, sine(1_000.0, 96_000, 0, 9_600)),
    ];
    let heard: Vec<f32> = converted(tracks, 1, 48_000).collect();
    // A second, then two tenths: nothing lost, nothing added.
    assert_eq!(heard.len(), 48_000 + 4_800 + 4_800);
    let part = |at: u32, frames: u32| &heard[at as usize..(at + frames) as usize];
    assert!(farthest(part(500, 47_000), &sine(1_000.0, 48_000, 500, 47_000)) < -80.0);
    assert_eq!(part(48_000, 4_800), sine(500.0, 48_000, 0, 4_800));
    assert!(farthest(part(53_300, 3_800), &sine(1_000.0, 48_000, 500, 3_800)) < -80.0);
}

#[test]
fn a_sound_without_samples_is_over_at_once() {
    assert_eq!(converted(vec![(2, 44_100, vec![])], 2, 48_000).next(), None);
    // One sample is heard: a frame and what rounds up to it.
    assert_eq!(
        converted(vec![(1, 44_100, vec![0.5])], 1, 48_000).count(),
        2
    );
}

/// A file says the rate it wants: the filter stays small, and nothing runs
/// for ever.
#[test]
fn a_rate_no_music_has_is_played_all_the_same() {
    let mut slow = converted(vec![(1, 1, vec![0.5; 4])], 1, 48_000);
    assert!(slow.by_ref().take(48_000).all(|sample| sample.abs() < 1.0));
    let fast = converted(vec![(1, u32::MAX, vec![0.5; 200_000])], 2, 8_000);
    assert_eq!(fast.filter.as_ref().unwrap().weights.len(), 1_024);
    assert_eq!(fast.count(), 2);
    // Another rate at each frame.
    let restless = (0..50)
        .map(|n| (1, if n % 2 == 0 { 44_100 } else { 96_000 }, vec![0.5]))
        .collect();
    assert!(converted(restless, 1, 48_000).count() >= 50);
}

/// `cargo test --release -- --ignored conversion_cost --nocapture`
#[test]
#[ignore = "a measure"]
fn conversion_cost() {
    let sound: Vec<f32> = sine(1_000.0, 44_100, 0, 44_100 * 60)
        .into_iter()
        .flat_map(|sample| [sample, sample])
        .collect();
    let output = converted(vec![(2, 44_100, sound)], 2, 48_000);
    let from = std::time::Instant::now();
    let sum: f32 = output.sum();
    println!("a minute of sound in {:?} ({sum})", from.elapsed());
}
