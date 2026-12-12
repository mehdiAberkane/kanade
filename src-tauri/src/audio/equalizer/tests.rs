use std::f32::consts::TAU;

use super::*;

const RATE: u32 = 44_100;

fn equalizer(gains: [f32; BANDS]) -> Equalizer {
    Equalizer {
        on: true,
        preset: Preset::Custom,
        gains,
    }
}

/// One band raised or lowered by `db`, the others flat.
fn band(index: usize, db: f32) -> [f32; BANDS] {
    let mut gains = [0.0; BANDS];
    gains[index] = db;
    gains
}

fn shaper(equalizer: &Equalizer) -> Shaper {
    let tone = Arc::new(Tone::default());
    tone.set(equalizer);
    Shaper::new(tone)
}

/// The loudest sample of a mono sine of `hz` at `amplitude`, once shaped
/// for half a second (the filters settled).
fn loudest(shaper: &mut Shaper, hz: f32, amplitude: f32) -> f32 {
    let samples = RATE as usize;
    (0..samples)
        .map(|i| {
            let x = amplitude * (TAU * hz * i as f32 / RATE as f32).sin();
            shaper.shape(x, || (1, RATE))
        })
        .skip(samples / 2)
        .fold(0.0, |loudest, y: f32| loudest.max(y.abs()))
}

#[test]
fn a_flat_or_turned_off_equalizer_leaves_the_sound_as_it_is() {
    let mut flat = shaper(&equalizer([0.0; BANDS]));
    for x in [0.5, -0.25, 1.0, 0.0] {
        assert_eq!(flat.shape(x, || (2, RATE)), x);
    }
    assert_eq!(equalizer([0.0; BANDS]).preamp(), 1.0);
    let mut off = shaper(&Equalizer {
        on: false,
        ..equalizer(band(5, 12.0))
    });
    for x in [0.5, -0.25, 1.0] {
        assert_eq!(off.shape(x, || (2, RATE)), x);
    }
}

#[test]
fn a_band_raised_is_heard_louder_never_past_full_scale() {
    // 1 kHz raised by 6 dB: the whole sound lowered by 6 dB first, so the
    // 1 kHz sine comes out as loud as it went in, and the rest quieter.
    let raised = equalizer(band(5, 6.0));
    let preamp = raised.preamp();
    assert!((preamp - 0.501).abs() < 0.01, "{preamp}");
    let at_1k = loudest(&mut shaper(&raised), 1_000.0, 0.9);
    assert!((at_1k - 0.9).abs() < 0.02, "{at_1k}");
    let at_31 = loudest(&mut shaper(&raised), 31.0, 0.9);
    assert!((at_31 - 0.9 * preamp).abs() < 0.02, "{at_31}");
    let at_16k = loudest(&mut shaper(&raised), 16_000.0, 0.9);
    assert!((at_16k - 0.9 * preamp).abs() < 0.02, "{at_16k}");
}

#[test]
fn a_band_lowered_is_heard_quieter_and_the_rest_as_it_was() {
    let lowered = equalizer(band(5, -12.0));
    assert_eq!(lowered.preamp(), 1.0);
    let at_1k = loudest(&mut shaper(&lowered), 1_000.0, 0.8);
    assert!((at_1k - 0.8 * 0.251).abs() < 0.01, "{at_1k}");
    let at_62 = loudest(&mut shaper(&lowered), 62.0, 0.8);
    assert!((at_62 - 0.8).abs() < 0.02, "{at_62}");
}

#[test]
fn bands_raised_together_are_lowered_by_what_they_raise_together() {
    // Two neighbours at +12 dB raise the frequencies between them more
    // than 12 dB: the sound is lowered by that.
    let mut gains = band(3, 12.0);
    gains[4] = 12.0;
    let preamp = equalizer(gains).preamp();
    assert!(preamp < 10f32.powf(-12.0 / 20.0), "{preamp}");
    let mut shaped = shaper(&equalizer(gains));
    for hz in [250.0, 350.0, 500.0] {
        let out = loudest(&mut shaped, hz, 1.0);
        assert!(out <= 1.01, "{hz} Hz: {out}");
    }
}

#[test]
fn a_change_is_heard_on_the_sound_playing() {
    let tone = Arc::new(Tone::default());
    let mut shaped = Shaper::new(Arc::clone(&tone));
    let as_it_is = loudest(&mut shaped, 1_000.0, 0.8);
    assert!((as_it_is - 0.8).abs() < 1e-3, "{as_it_is}");
    tone.set(&equalizer(band(5, -12.0)));
    let lowered = loudest(&mut shaped, 1_000.0, 0.8);
    assert!((lowered - 0.8 * 0.251).abs() < 0.01, "{lowered}");
    tone.set(&Equalizer::default());
    assert_eq!(loudest(&mut shaped, 1_000.0, 0.8), as_it_is);
}

#[test]
fn the_channels_are_shaped_apart() {
    let mut shaped = shaper(&equalizer(band(0, 12.0)));
    // A sine on the left, silence on the right: the right stays silent.
    for i in 0..10_000 {
        let left = 0.5 * (TAU * 31.0 * i as f32 / RATE as f32).sin();
        shaped.shape(left, || (2, RATE));
        assert_eq!(shaped.shape(0.0, || (2, RATE)), 0.0);
    }
}

#[test]
fn a_band_the_rate_cannot_hold_is_left_out() {
    // At 22,050 Hz, nothing above 11 kHz: the 16 kHz band is not made.
    assert!(Biquad::peaking(16_000.0, 6.0, 22_050).is_none());
    assert!(Biquad::peaking(8_000.0, 6.0, 22_050).is_some());
    assert!(Biquad::peaking(8_000.0, 0.0, 22_050).is_none());
    assert!(Biquad::peaking(8_000.0, 6.0, 0).is_none());
    // Shaped at that rate, the sound still plays.
    let mut shaped = shaper(&equalizer(band(9, 12.0)));
    assert!(shaped.shape(0.5, || (1, 22_050)).is_finite());
}

#[test]
fn a_sound_of_another_format_starts_from_silence() {
    let mut shaped = shaper(&equalizer(band(0, 12.0)));
    loudest(&mut shaped, 31.0, 1.0);
    assert!(shaped.memory[0][0].iter().any(|value| *value != 0.0));
    // The next track, at another rate: the filters' memory emptied.
    shaped.shape(0.0, || (1, 48_000));
    assert_eq!(shaped.rate, 48_000);
    assert!(shaped.memory[0][0].iter().all(|value| value.abs() < 1e-3));
}

#[test]
fn silence_leaves_nothing_to_dwindle() {
    let mut shaped = shaper(&equalizer(band(0, 12.0)));
    loudest(&mut shaped, 31.0, 1.0);
    for _ in 0..RATE * 20 {
        shaped.shape(0.0, || (1, RATE));
    }
    for memory in shaped.memory.iter().flatten().flatten() {
        assert!(
            *memory == 0.0 || memory.abs() >= f32::MIN_POSITIVE,
            "{memory}"
        );
    }
}

#[test]
fn channels_past_the_eighth_play_as_they_are_lowered() {
    let raised = equalizer(band(5, 6.0));
    let preamp = raised.preamp();
    let mut shaped = shaper(&raised);
    for _ in 0..9 {
        shaped.shape(0.5, || (10, RATE));
    }
    assert_eq!(shaped.shape(0.5, || (10, RATE)), 0.5 * preamp);
}

#[test]
fn a_setting_out_of_bounds_is_brought_back() {
    let mut gains = [0.0; BANDS];
    gains[0] = 40.0;
    gains[1] = -40.0;
    gains[2] = f32::NAN;
    gains[3] = 2.66;
    let checked = equalizer(gains).checked();
    assert_eq!(&checked.gains[..4], [MAX_DB, -MAX_DB, 0.0, 2.7]);
}

#[test]
fn a_preset_reads_by_its_name() {
    let read: Equalizer = serde_json::from_str(r#"{"preset":"rock"}"#).unwrap();
    assert_eq!(read.preset, Preset::Rock);
    assert!(!read.on);
    let unknown: Equalizer = serde_json::from_str(r#"{"preset":"disco"}"#).unwrap();
    assert_eq!(unknown.preset, Preset::Custom);
    assert_eq!(
        serde_json::from_str::<Equalizer>("{}").unwrap(),
        Equalizer::default()
    );
    assert_eq!(
        serde_json::to_value(Preset::Classical).unwrap(),
        "classical"
    );
}

/// The interface offers the same presets and bands (src/lib/equalizer.ts).
#[test]
fn the_interface_offers_the_same_presets_and_bands() {
    let interface = include_str!("../../../../src/lib/equalizer.ts");
    let list = |name: &str| {
        let start = interface.find(name).unwrap();
        let end = start + interface[start..].find(']').unwrap();
        interface[start + name.len()..end].to_owned()
    };
    let presets: Vec<String> = list("PRESET_IDS = [")
        .split('"')
        .skip(1)
        .step_by(2)
        .map(String::from)
        .collect();
    let ours: Vec<String> = [
        Preset::Flat,
        Preset::Bass,
        Preset::Treble,
        Preset::Vocal,
        Preset::Rock,
        Preset::Pop,
        Preset::Jazz,
        Preset::Classical,
        Preset::Electronic,
        Preset::Acoustic,
        Preset::Custom,
    ]
    .iter()
    .map(|preset| {
        serde_json::to_value(preset)
            .unwrap()
            .as_str()
            .unwrap()
            .to_owned()
    })
    .collect();
    assert_eq!(presets, ours);
    let bands: Vec<f32> = list("EQ_FREQUENCIES = [")
        .split(',')
        .map(|hz| hz.trim().replace('_', "").parse().unwrap())
        .collect();
    assert_eq!(bands, FREQUENCIES);
}
