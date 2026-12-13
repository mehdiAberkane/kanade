use std::f32::consts::TAU;
use std::fs;
use std::io::Write;
use std::panic::{AssertUnwindSafe, catch_unwind};

use opus::{Application, Encoder};

use super::*;
use crate::library::track::tests::{Rng, fixture};

/// The frames of a packet of 20 ms, as every music file has.
const PACKET: usize = 960;

/// An Ogg page: its CRC is what a reader looks at first.
fn page(flags: u8, granule: u64, number: u32, packets: &[Vec<u8>]) -> Vec<u8> {
    let mut sizes = Vec::new();
    for packet in packets {
        sizes.extend(std::iter::repeat_n(255, packet.len() / 255));
        sizes.push(u8::try_from(packet.len() % 255).unwrap());
    }
    let mut bytes = b"OggS\0".to_vec();
    bytes.push(flags);
    bytes.extend_from_slice(&granule.to_le_bytes());
    bytes.extend_from_slice(&7_u32.to_le_bytes());
    bytes.extend_from_slice(&number.to_le_bytes());
    bytes.extend_from_slice(&[0; 4]);
    bytes.push(u8::try_from(sizes.len()).unwrap());
    bytes.extend(sizes);
    bytes.extend(packets.concat());
    let mut crc = 0_u32;
    for byte in &bytes {
        crc ^= u32::from(*byte) << 24;
        for _ in 0..8 {
            crc = (crc << 1) ^ if crc >> 31 == 1 { 0x04c1_1db7 } else { 0 };
        }
    }
    bytes[22..26].copy_from_slice(&crc.to_le_bytes());
    bytes
}

/// What an `OpusHead` says: two channels unless `tail` says otherwise.
fn head(channels: u8, pre_skip: u16, gain: i16, tail: &[u8]) -> Vec<u8> {
    let mut bytes = b"OpusHead\x01".to_vec();
    bytes.push(channels);
    bytes.extend_from_slice(&pre_skip.to_le_bytes());
    bytes.extend_from_slice(&44_100_u32.to_le_bytes());
    bytes.extend_from_slice(&gain.to_le_bytes());
    bytes.extend_from_slice(tail);
    bytes
}

/// A sound in stereo, `frames` long, that is nowhere the same: its pitch
/// rises, its right channel is half as loud.
fn rising(frames: usize) -> Vec<f32> {
    let mut phase = 0.0_f32;
    (0..frames)
        .flat_map(|i| {
            #[allow(clippy::cast_precision_loss)] // small numbers
            let pitch = 200.0 + i as f32 / 100.0;
            phase = (phase + pitch / 48_000.0).fract();
            let sample = (phase * TAU).sin() * 0.5;
            [sample, sample / 2.0]
        })
        .collect()
}

/// `sound` (stereo) as an encoder writes it: its packets, and the frames it
/// asks to skip.
fn encoded(sound: &[f32]) -> (Vec<Vec<u8>>, u16) {
    let mut encoder = Encoder::new(RATE, Channels::Stereo, Application::Audio).unwrap();
    encoder.set_bitrate(opus::Bitrate::Bits(256_000)).unwrap();
    let pre_skip = u16::try_from(encoder.get_lookahead().unwrap()).unwrap();
    let mut whole = sound.to_vec();
    whole.resize(
        (sound.len() / 2 + usize::from(pre_skip)).next_multiple_of(PACKET) * 2,
        0.0,
    );
    let packets = whole
        .chunks(PACKET * 2)
        .map(|frames| {
            let mut packet = vec![0; 4000];
            let size = encoder.encode_float(frames, &mut packet).unwrap();
            packet.truncate(size);
            packet
        })
        .collect();
    (packets, pre_skip)
}

/// The Ogg file of `packets`, so many in a page, its sound `frames` long.
fn file(head: Vec<u8>, packets: &[Vec<u8>], in_page: usize, last: u64) -> Vec<u8> {
    let mut tags = b"OpusTags".to_vec();
    tags.extend_from_slice(&[0; 8]);
    let mut bytes = page(2, 0, 0, &[head]);
    bytes.extend(page(0, 0, 1, &[tags]));
    let pages = packets.len().div_ceil(in_page);
    for (i, some) in packets.chunks(in_page).enumerate() {
        let (flags, granule) = if i + 1 == pages {
            (4, last)
        } else {
            (0, ((i + 1) * in_page * PACKET) as u64)
        };
        bytes.extend(page(flags, granule, u32::try_from(i + 2).unwrap(), some));
    }
    bytes
}

/// The Ogg file of `sound`, with `in_page` packets in a page.
fn written(sound: &[f32], in_page: usize, gain: i16) -> Vec<u8> {
    let (packets, pre_skip) = encoded(sound);
    let last = (sound.len() / 2) as u64 + u64::from(pre_skip);
    file(head(2, pre_skip, gain, &[0]), &packets, in_page, last)
}

fn opened(bytes: &[u8]) -> Option<Opus> {
    let mut file = tempfile::tempfile().unwrap();
    file.write_all(bytes).unwrap();
    Opus::open(Part::of(&file, 0..bytes.len() as u64).unwrap())
}

/// The largest difference between two sounds.
fn apart(a: &[f32], b: &[f32]) -> f32 {
    assert_eq!(a.len(), b.len());
    a.iter()
        .zip(b)
        .map(|(a, b)| (a - b).abs())
        .fold(0.0, f32::max)
}

/// KAN-101: exactly the sound that was encoded, from its first frame to its
/// last, however its pages are cut: neither the decoder's first frames nor
/// the silence that fills the last packet.
#[test]
fn the_sound_encoded_is_heard_whole() {
    for (frames, in_page) in [(5_000, 50), (100_000, 50), (100_000, 7), (48_000, 1)] {
        let sound = rising(frames);
        let opus = opened(&written(&sound, in_page, 0)).unwrap();
        assert_eq!(opus.channels().get(), 2);
        assert_eq!(opus.sample_rate().get(), RATE);
        assert_eq!(opus.current_span_len(), None);
        let says = opus.total_duration().unwrap().as_secs_f64();
        #[allow(clippy::cast_precision_loss)] // small numbers
        let lasts = frames as f64 / 48_000.0;
        assert!((says - lasts).abs() < 1e-5, "{says} for {lasts}");
        let heard: Vec<f32> = opus.collect();
        assert_eq!(heard.len(), sound.len(), "{frames}, {in_page} in a page");
        let apart = apart(&heard, &sound);
        assert!(apart < 0.05, "{frames}, {in_page} in a page: {apart}");
    }
}

/// A seek lands on the very frame asked, its sound right at once.
#[test]
fn a_seek_lands_on_the_frame_asked() {
    let frames = 200_000;
    let bytes = written(&rising(frames), 20, 0);
    let whole: Vec<f32> = opened(&bytes).unwrap().collect();
    let mut opus = opened(&bytes).unwrap();
    for at in [150_000, 3, 96_000, 199_000, 0, 1_000] {
        opus.try_seek(Duration::from_micros(at * 1_000_000 / 48_000 + 1))
            .unwrap();
        let at = usize::try_from(at).unwrap();
        let heard: Vec<f32> = opus.by_ref().take(2_000).collect();
        let expected = &whole[at * 2..(at * 2 + 2_000).min(whole.len())];
        let apart = apart(&heard, expected);
        assert!(apart < 0.001, "from {at}: {apart}");
    }
    // Past the end: nothing more, and one can still come back.
    opus.try_seek(Duration::from_secs(3_600)).unwrap();
    assert_eq!(opus.next(), None);
    opus.try_seek(Duration::ZERO).unwrap();
    assert_eq!(opus.count(), frames * 2);
}

/// The gain a file's header asks for is applied: here +6 dB, twice as loud.
#[test]
fn the_gain_of_the_header_is_applied() {
    let sound: Vec<f32> = rising(20_000).iter().map(|s| s / 2.0).collect();
    let plain: Vec<f32> = opened(&written(&sound, 50, 0)).unwrap().collect();
    let louder: Vec<f32> = opened(&written(&sound, 50, 1541)).unwrap().collect();
    let twice: Vec<f32> = plain.iter().map(|s| s * 2.0).collect();
    assert!(apart(&louder, &twice) < 0.001);
}

/// A packet that does not decode leaves its place empty: the rest is heard
/// where it was. A file cut short ends there, its length not known.
#[test]
fn a_damaged_file_is_heard_around_what_is_lost() {
    let sound = rising(48_000);
    let (mut packets, pre_skip) = encoded(&sound);
    let last = 48_000 + u64::from(pre_skip);
    let header = head(2, pre_skip, 0, &[0]);
    // Code 3 with no frame: refused by the decoder.
    packets[20] = vec![0xff, 0x00];
    let whole = file(header.clone(), &packets, 10, last);
    let heard: Vec<f32> = opened(&whole).unwrap().collect();
    let lost = sound.len() - heard.len();
    assert!((1..=PACKET * 2).contains(&lost), "{lost}");
    let end = 10_000;
    let apart = apart(&heard[heard.len() - end..], &sound[sound.len() - end..]);
    assert!(apart < 0.05, "{apart}");

    let cut = opened(&whole[..whole.len() / 2]).unwrap();
    assert_eq!(cut.total_duration(), None);
    let heard = cut.count();
    assert!((30_000..sound.len()).contains(&heard), "{heard}");
}

#[test]
fn a_header_says_the_channels_or_is_refused() {
    let read = |channels, tail: &[u8]| Head::read(&head(channels, 312, -5, tail));
    let mono = Head {
        channels: Channels::Mono,
        pre_skip: 312,
        gain: -5,
    };
    let stereo = Head {
        channels: Channels::Stereo,
        ..mono
    };
    assert_eq!(read(1, &[0]), Some(mono));
    assert_eq!(read(2, &[0]), Some(stereo));
    // The mapping of a surround file, for one stream.
    assert_eq!(read(1, &[1, 1, 0, 0]), Some(mono));
    assert_eq!(read(2, &[1, 1, 1, 0, 1]), Some(stereo));
    // Two streams of one channel; six channels; none.
    assert_eq!(read(2, &[1, 2, 0, 0, 1]), None);
    assert_eq!(read(6, &[1, 4, 2, 0, 4, 1, 2, 3, 5]), None);
    assert_eq!(read(0, &[0]), None);
    // Cut short, or another codec's.
    assert_eq!(read(2, &[]), None);
    assert_eq!(read(2, &[1]), None);
    assert_eq!(Head::read(b"\x01vorbis"), None);
}

#[test]
fn another_sound_is_not_opus() {
    for name in ["tone.ogg", "tone.mp3"] {
        assert!(
            opened(&fs::read(fixture(name)).unwrap()).is_none(),
            "{name}"
        );
    }
}

/// Hostile files: bytes changed in the packets, their pages right (what
/// libopus is given), then anywhere. Never more sound than a file can
/// hold, and no crash: libopus checks what it reads. 300 files per run;
/// `KANADE_FUZZ_ITERATIONS` asks for more (the weekly fuzz workflow),
/// `KANADE_FUZZ_SEED` replays a run.
#[test]
fn fuzzed_opus_never_takes_kanade_down() {
    let var = |name: &str| std::env::var(name).ok().and_then(|v| v.parse().ok());
    let iterations = var("KANADE_FUZZ_ITERATIONS").unwrap_or(300);
    let seed: u64 = var("KANADE_FUZZ_SEED").unwrap_or(0x4F70_7573);
    let sound = rising(9_600);
    let (packets, pre_skip) = encoded(&sound);
    let last = 9_600 + u64::from(pre_skip);
    let mut rng = Rng(seed);
    for i in 0..iterations {
        let mut packets = packets.clone();
        for _ in 0..1 + rng.below(6) {
            let packet = rng.below(packets.len());
            let packet = &mut packets[packet];
            if rng.below(8) == 0 {
                packet.truncate(rng.below(packet.len().max(1)));
            } else if !packet.is_empty() {
                let within = 8 + rng.below(400);
                let at = rng.below(packet.len().min(within));
                packet[at] = rng.byte();
            }
        }
        let gain = i16::from_le_bytes([rng.byte(), rng.byte()]);
        let mut bytes = file(head(2, pre_skip, gain, &[0]), &packets, 4, last);
        if i % 4 == 0 {
            for _ in 0..1 + rng.below(8) {
                let at = rng.below(bytes.len());
                bytes[at] = rng.byte();
            }
        }
        // 120 ms at most in a packet.
        let most = packets.len() * LONGEST * 2;
        let to = Duration::from_millis(u64::from(rng.byte()));
        // Symphonia may panic on a page: its callers catch it.
        let heard = catch_unwind(AssertUnwindSafe(|| {
            let mut opus = opened(&bytes)?;
            let first = opus.by_ref().count();
            let _ = opus.try_seek(to);
            Some(first.max(opus.count()))
        }));
        let heard = heard.ok().flatten().unwrap_or(0);
        assert!(heard <= most, "seed {seed} iteration {i}: {heard}");
    }
}
