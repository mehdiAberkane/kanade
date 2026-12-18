use std::io::Cursor;

use super::*;
use crate::library::fingerprint;
use crate::library::loudness;
use crate::library::track::read_track;
use crate::library::track::tests::{Rng, fixture, stamp_of};

/// A RIFF chunk: its name, the length it says, its bytes.
fn chunk(id: &[u8; 4], size: u32, body: &[u8]) -> Vec<u8> {
    let mut bytes = id.to_vec();
    bytes.extend_from_slice(&size.to_le_bytes());
    bytes.extend_from_slice(body);
    if body.len() % 2 == 1 {
        bytes.push(0);
    }
    bytes
}

/// `sound` in a WAV that says it is of `codec`, its `data` of the length
/// `says`; a chunk of an odd length comes before it.
fn riff(sound: &[u8], codec: u16, says: u32) -> Vec<u8> {
    wav(sound, codec, says, &chunk(b"junk", 3, &[1, 2, 3]))
}

/// `tone.mp3` in a WAV laid out as those of the library of KAN-125: its
/// samples counted (`fact`), without which lofty refuses it as a WAV. With
/// `own` chunks before its sound, such as tags.
pub(crate) fn mp3_in_wav(own: &[u8]) -> Vec<u8> {
    let mp3 = fs::read(fixture("tone.mp3")).unwrap();
    let len = u32::try_from(mp3.len()).unwrap();
    let fact = chunk(b"fact", 4, &40_000_u32.to_le_bytes());
    wav(&mp3, MPEG_LAYER_3, len, &[&fact, own].concat())
}

/// The title and the artist of a WAV, in its own `LIST` of tags.
pub(crate) fn riff_info(title: &str, artist: &str) -> Vec<u8> {
    let text = |id: &[u8; 4], value: &str| {
        let value = [value.as_bytes(), b"\0"].concat();
        chunk(id, u32::try_from(value.len()).unwrap(), &value)
    };
    let list = [
        b"INFO".to_vec(),
        text(b"INAM", title),
        text(b"IART", artist),
    ]
    .concat();
    chunk(b"LIST", u32::try_from(list.len()).unwrap(), &list)
}

/// An ID3v1 block: the last 128 bytes of a file.
pub(crate) fn id3v1(title: &str, artist: &str) -> Vec<u8> {
    let mut tag = vec![0; 128];
    tag[..3].copy_from_slice(b"TAG");
    tag[3..3 + title.len()].copy_from_slice(title.as_bytes());
    tag[33..33 + artist.len()].copy_from_slice(artist.as_bytes());
    tag[93..97].copy_from_slice(b"1999");
    // No genre.
    tag[127] = 0xff;
    tag
}

/// An ID3v1 block after the file at `path`, with `comment` in the 30 bytes
/// the first version of the format keeps for it (KAN-132); the block back.
pub(crate) fn add_id3v1_comment(path: &Path, comment: &[u8]) -> Vec<u8> {
    let mut block = id3v1("Old Song", "Old Band");
    block[97..97 + comment.len()].copy_from_slice(comment);
    let mut bytes = fs::read(path).unwrap();
    bytes.extend_from_slice(&block);
    fs::write(path, &bytes).unwrap();
    block
}

/// The 30 bytes of the comment of the ID3v1 block at the end of the file.
pub(crate) fn id3v1_comment(path: &Path) -> Vec<u8> {
    let bytes = fs::read(path).unwrap();
    bytes[bytes.len() - 128..][97..127].to_vec()
}

/// `sound` in a WAV of `codec`, after the chunks of `before`.
pub(crate) fn wav(sound: &[u8], codec: u16, says: u32, before: &[u8]) -> Vec<u8> {
    let mut fmt = Vec::new();
    fmt.extend_from_slice(&codec.to_le_bytes());
    fmt.extend_from_slice(&1_u16.to_le_bytes());
    fmt.extend_from_slice(&44_100_u32.to_le_bytes());
    fmt.extend_from_slice(&8_000_u32.to_le_bytes());
    fmt.extend_from_slice(&1_u16.to_le_bytes());
    fmt.extend_from_slice(&0_u16.to_le_bytes());
    // What `WAVE_FORMAT_MPEGLAYER3` adds: 12 bytes.
    fmt.extend_from_slice(&12_u16.to_le_bytes());
    fmt.extend_from_slice(&[0; 12]);
    let mut chunks = b"WAVE".to_vec();
    chunks.extend(chunk(b"fmt ", u32::try_from(fmt.len()).unwrap(), &fmt));
    chunks.extend_from_slice(before);
    chunks.extend(chunk(b"data", says, sound));
    chunk(b"RIFF", u32::try_from(chunks.len()).unwrap(), &chunks)
}

/// An ID3v2.3 tag of `frames`, and some padding.
fn id3(frames: &[u8]) -> Vec<u8> {
    let size = u32::try_from(frames.len() + 64).unwrap();
    let mut tag = b"ID3\x03\x00\x00".to_vec();
    for shift in [21, 14, 7, 0] {
        tag.push(u8::try_from((size >> shift) & 0x7f).unwrap());
    }
    tag.extend_from_slice(frames);
    tag.extend_from_slice(&[0; 64]);
    tag
}

/// An ID3v2.3 frame that says it is `size` long.
fn frame(id: &[u8; 4], size: u32, body: &[u8]) -> Vec<u8> {
    let mut bytes = id.to_vec();
    bytes.extend_from_slice(&size.to_be_bytes());
    bytes.extend_from_slice(&[0, 0]);
    bytes.extend_from_slice(body);
    bytes
}

/// The MP3s found in the audit of 07/12/2026 that Symphonia stops at, made
/// from `tone.mp3`: their name, their bytes, and whether they are cut short.
pub(crate) fn hidden_mp3s() -> Vec<(&'static str, Vec<u8>, bool)> {
    let mp3 = fs::read(fixture("tone.mp3")).unwrap();
    let len = u32::try_from(mp3.len()).unwrap();
    let title = frame(b"TIT2", 7, b"\0So Wha");
    let cut = &mp3[..mp3.len() / 2];
    vec![
        ("riff.mp3", riff(&mp3, MPEG_LAYER_3, len), false),
        (
            "id3 then riff.mp3",
            [id3(&title), riff(&mp3, MPEG_LAYER_3, len)].concat(),
            false,
        ),
        // A RIFF of another form, which says no codec.
        (
            "rmp3.mp3",
            chunk(
                b"RIFF",
                len + 12,
                &[b"RMP3".to_vec(), chunk(b"data", len, &mp3)].concat(),
            ),
            false,
        ),
        // Its `data` says more than the file holds.
        ("riff cut.mp3", riff(cut, MPEG_LAYER_3, len), true),
        // Never finished: the length not written.
        ("riff open.mp3", riff(&mp3, MPEG_LAYER_3, 0), false),
        // A comment longer than the tag that holds it.
        (
            "comment too long.mp3",
            [
                id3(&[title, frame(b"COMM", 5_000, b"\0eng\0hello")].concat()),
                mp3,
            ]
            .concat(),
            false,
        ),
    ]
}

/// The samples `sound` gives, how many.
fn heard(sound: Sound) -> usize {
    sound.filter(|s| s.abs() > 0.01).count()
}

/// KAN-99: each of them plays, and has the print and the loudness of the
/// MP3 in it.
#[test]
fn an_mp3_behind_a_damaged_tag_or_in_a_wav_is_read() {
    let dir = tempfile::tempdir().unwrap();
    let go_on = || false;
    let tone = fixture("tone.mp3");
    let print = fingerprint::print(&tone).unwrap();
    let loudness = loudness::measure(&tone, &go_on).unwrap().unwrap();
    let whole = heard(open(&tone, fs::File::open(&tone).unwrap(), Seeking::Always).unwrap());
    for (name, bytes, cut) in hidden_mp3s() {
        let path = dir.path().join(name);
        fs::write(&path, &bytes).unwrap();
        let file = || fs::File::open(&path).unwrap();
        // Symphonia alone does not read it: the day it does, this is not
        // needed any more.
        let alone = decoder(&file(), 0..bytes.len() as u64, None, Seeking::Always);
        assert!(alone.is_err(), "{name}");

        for seeking in [Seeking::Always, Seeking::IfNeeded] {
            let sound = open(&path, file(), seeking)
                .unwrap_or_else(|why| panic!("{name}, {seeking:?}: {why}"));
            let heard = heard(sound);
            assert!(heard >= whole * if cut { 4 } else { 9 } / 10, "{name}");
        }
        let its_print = fingerprint::print(&path);
        let its_loudness = loudness::measure(&path, &go_on).unwrap();
        if cut {
            assert!(its_print.is_some_and(|p| p != print), "{name}");
            assert!(its_loudness.is_ok(), "{name}");
        } else {
            assert_eq!(its_print, Some(print), "{name}");
            let its_loudness = its_loudness.unwrap_or_else(|why| panic!("{name}: {why:?}"));
            assert!((its_loudness.loudness - loudness.loudness).abs() < 1e-9);
        }
        // The index names them by a format the player says it reads.
        let track = read_track(&path, stamp_of(&path)).unwrap();
        assert!(
            crate::audio::reads(&track.format),
            "{name}: {}",
            track.format
        );
    }
}

/// KAN-101: an Opus plays, and has a print and a loudness, those of the same
/// tone in another format but for what the encoder changed.
#[test]
fn an_opus_is_read_by_libopus() {
    let path = fixture("tone.opus");
    let file = || fs::File::open(&path).unwrap();
    let len = file().metadata().unwrap().len();
    let alone = decoder(&file(), 0..len, Some("opus"), Seeking::Always);
    assert!(alone.is_err(), "Symphonia reads it: libopus is not needed");
    let mut heard_by = Vec::new();
    for seeking in [Seeking::Always, Seeking::IfNeeded] {
        let sound = open(&path, file(), seeking).unwrap();
        assert_eq!(sound.channels().get(), 1);
        let lasts = sound.total_duration().unwrap();
        assert!((900..=1_000).contains(&lasts.as_millis()), "{lasts:?}");
        heard_by.push(heard(sound));
    }
    assert!(heard_by[0] > 40_000 && heard_by[0] == heard_by[1]);

    assert!(fingerprint::print(&path).is_some());
    let measure = |name| {
        let measured = loudness::measure(&fixture(name), &|| false).unwrap();
        measured.unwrap_or_else(|why| panic!("{name}: {why:?}"))
    };
    let (opus, wav) = (measure("tone.opus"), measure("tone.wav"));
    let apart = (opus.loudness - wav.loudness).abs();
    assert!(apart < 0.5, "{} and {}", opus.loudness, wav.loudness);
}

#[test]
fn what_holds_no_mp3_is_still_refused_with_why() {
    let dir = tempfile::tempdir().unwrap();
    let mp3 = fs::read(fixture("tone.mp3")).unwrap();
    let len = u32::try_from(mp3.len()).unwrap();
    let refused = |name: &str, bytes: &[u8]| {
        let path = dir.path().join(name);
        fs::write(&path, bytes).unwrap();
        let why = open(&path, fs::File::open(&path).unwrap(), Seeking::IfNeeded).err();
        assert!(why.is_some_and(|why| !why.is_empty()), "{name}");
    };
    refused("nothing.mp3", b"");
    refused("text.mp3", b"not a sound at all");
    refused("tag alone.mp3", &id3(&[]));
    // GSM 6.10: a codec of a WAV that nothing here decodes.
    refused("gsm.wav", &riff(&[0x55; 4_000], 0x31, 4_000));
    refused("noise.wav", &riff(&[0; 4_000], MPEG_LAYER_3, 4_000));
    // Nothing decodes WMA.
    refused("tone.wma", &fs::read(fixture("tone.wma")).unwrap());

    // The header of a WAV, and of nothing else.
    assert!(is_wav(&mp3_in_wav(&[])));
    assert!(!is_wav(b"RIFF\0\0\0\0RMP3"));
    assert!(!is_wav(b"RIFF"));
    assert!(!is_wav(&mp3));

    // Where the sound is, by itself.
    let at = |bytes: &[u8]| mpeg_sound(&mut Cursor::new(bytes), bytes.len() as u64);
    assert_eq!(at(&mp3), None, "nothing before it");
    assert_eq!(at(&riff(&mp3, 1, len)), None, "PCM");
    let tag = id3(&[]);
    let two = [tag.clone(), tag.clone(), mp3.clone()].concat();
    assert_eq!(at(&two), Some(2 * tag.len() as u64..two.len() as u64));
    // A tag with its footer (ID3v2.4), ten bytes more.
    let mut footed = [tag.clone(), vec![0; 10], mp3.clone()].concat();
    footed[5] = 0x10;
    assert_eq!(
        at(&footed),
        Some(tag.len() as u64 + 10..footed.len() as u64)
    );
    // `data` before `fmt `: no codec said.
    let unsaid = chunk(
        b"RIFF",
        0,
        &[b"WAVE".to_vec(), chunk(b"data", len, &mp3)].concat(),
    );
    assert_eq!(at(&unsaid), None);
    // No `data` in all the chunks looked at.
    let mut chunks = b"WAVE".to_vec();
    for _ in 0..2 * MAX_CHUNKS {
        chunks.extend(chunk(b"junk", 0, &[]));
    }
    assert_eq!(at(&chunk(b"RIFF", 0, &chunks)), None);
}

#[test]
fn a_part_reads_as_a_whole_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("digits");
    fs::write(&path, b"abc0123456789xyz").unwrap();
    let file = fs::File::open(&path).unwrap();
    let mut part = Part::of(&file, 3..13).unwrap();
    let mut read = String::new();
    part.read_to_string(&mut read).unwrap();
    assert_eq!(read, "0123456789");
    let mut rest = |to: SeekFrom| {
        let at = part.seek(to).unwrap();
        let mut read = String::new();
        part.read_to_string(&mut read).unwrap();
        (at, read)
    };
    assert_eq!(rest(SeekFrom::Start(7)), (7, "789".into()));
    assert_eq!(rest(SeekFrom::End(-2)), (8, "89".into()));
    assert_eq!(rest(SeekFrom::Current(-1)), (9, "9".into()));
    // Past the end, as in a file: nothing to read.
    assert_eq!(rest(SeekFrom::End(2)), (12, String::new()));
    // Before the part: not a place in it.
    assert!(part.seek(SeekFrom::End(-11)).is_err());
    assert!(part.seek(SeekFrom::Start(u64::MAX)).is_err());
}

/// Short fuzzing of the headers before the sound, in memory: bytes changed,
/// inserted or cut, never a panic, and never a place outside the file.
/// 3 000 files per run; `KANADE_FUZZ_ITERATIONS` asks for more (the weekly
/// fuzz workflow), `KANADE_FUZZ_SEED` replays a run.
#[test]
fn fuzzed_headers_never_lead_outside_the_file() {
    let var = |name: &str| std::env::var(name).ok().and_then(|v| v.parse().ok());
    let iterations = var("KANADE_FUZZ_ITERATIONS").unwrap_or(3_000);
    let seed: u64 = var("KANADE_FUZZ_SEED").unwrap_or(0x5249_4646);
    let sources = hidden_mp3s();
    let mut rng = Rng(seed);
    let mut found = 0;
    for i in 0..iterations {
        let (name, source, _) = &sources[rng.below(sources.len())];
        // The headers, and little of the sound.
        let mut bytes = source[..source.len().min(400)].to_vec();
        for _ in 0..=rng.below(6) {
            let at = rng.below(bytes.len().min(200));
            match rng.below(6) {
                0 => bytes.truncate(at),
                1 => bytes.insert(at, rng.byte()),
                2 => bytes.splice(at..at, [0xff; 4]).for_each(drop),
                _ => {
                    if let Some(b) = bytes.get_mut(at) {
                        *b = rng.byte();
                    }
                }
            }
        }
        let len = bytes.len() as u64;
        if let Some(sound) = mpeg_sound(&mut Cursor::new(&bytes), len) {
            found += 1;
            assert!(
                0 < sound.start && sound.start < sound.end && sound.end <= len,
                "seed {seed} iteration {i} ({name}): {sound:?} of {len}"
            );
        }
    }
    assert!(found > 0);
}
