use std::fs;
use std::io::Cursor;
use std::path::Path;

use super::*;
use crate::library::track::tests::{PNG_1X1, fixture};

// --- Writing ASF objects, for the tests: lofty cannot ------------------------

/// A value written into a field.
pub(crate) enum Put<'a> {
    Text(&'a str),
    Dword(u32),
    Bool(bool),
    Bytes(Vec<u8>),
}

impl Put<'_> {
    fn kind(&self) -> u16 {
        match self {
            Self::Text(_) => TEXT,
            Self::Dword(_) => DWORD,
            Self::Bool(_) => BOOL,
            Self::Bytes(_) => BYTES,
        }
    }

    /// Its bytes; a BOOL in `bool_bytes` bytes (4 in the Extended Content
    /// Description, 2 in the Metadata objects).
    fn bytes(&self, bool_bytes: usize) -> Vec<u8> {
        match self {
            Self::Text(text) => utf16z(text),
            Self::Dword(n) => n.to_le_bytes().to_vec(),
            Self::Bool(b) => {
                let mut bytes = vec![0; bool_bytes];
                bytes[0] = u8::from(*b);
                bytes
            }
            Self::Bytes(bytes) => bytes.clone(),
        }
    }
}

/// `text` in UTF-16, little-endian, with its NUL.
pub(crate) fn utf16z(text: &str) -> Vec<u8> {
    text.encode_utf16()
        .chain([0])
        .flat_map(u16::to_le_bytes)
        .collect()
}

fn u16_of(n: usize) -> [u8; 2] {
    u16::try_from(n).unwrap().to_le_bytes()
}

/// An object: its GUID, its size, then `body`.
pub(crate) fn object(guid: Guid, body: &[u8]) -> Vec<u8> {
    let mut bytes = guid.to_vec();
    bytes.extend_from_slice(&u64::try_from(body.len() + 24).unwrap().to_le_bytes());
    bytes.extend_from_slice(body);
    bytes
}

/// A Content Description object: title, author, copyright, description,
/// rating.
pub(crate) fn content_description(texts: [&str; 5]) -> Vec<u8> {
    let texts = texts.map(|t| if t.is_empty() { Vec::new() } else { utf16z(t) });
    let mut body = Vec::new();
    for text in &texts {
        body.extend_from_slice(&u16_of(text.len()));
    }
    for text in &texts {
        body.extend_from_slice(text);
    }
    object(CONTENT_DESCRIPTION, &body)
}

/// An Extended Content Description object.
pub(crate) fn extended(fields: &[(&str, Put)]) -> Vec<u8> {
    let mut body = u16_of(fields.len()).to_vec();
    for (name, value) in fields {
        let name = utf16z(name);
        let value_bytes = value.bytes(4);
        body.extend_from_slice(&u16_of(name.len()));
        body.extend_from_slice(&name);
        body.extend_from_slice(&value.kind().to_le_bytes());
        body.extend_from_slice(&u16_of(value_bytes.len()));
        body.extend_from_slice(&value_bytes);
    }
    object(EXTENDED_CONTENT_DESCRIPTION, &body)
}

/// A Metadata Library object (or a Metadata object, `guid`) of `fields`.
fn records(guid: Guid, fields: &[(&str, Put)]) -> Vec<u8> {
    let mut body = u16_of(fields.len()).to_vec();
    for (name, value) in fields {
        let name = utf16z(name);
        let value_bytes = value.bytes(2);
        body.extend_from_slice(&[0, 0, 0, 0]);
        body.extend_from_slice(&u16_of(name.len()));
        body.extend_from_slice(&value.kind().to_le_bytes());
        body.extend_from_slice(&u32::try_from(value_bytes.len()).unwrap().to_le_bytes());
        body.extend_from_slice(&name);
        body.extend_from_slice(&value_bytes);
    }
    object(guid, &body)
}

/// A Header Extension holding `objects`.
pub(crate) fn header_extension(objects: &[Vec<u8>]) -> Vec<u8> {
    let data = objects.concat();
    let mut body = vec![0; 16];
    body.extend_from_slice(&6_u16.to_le_bytes());
    body.extend_from_slice(&u32::try_from(data.len()).unwrap().to_le_bytes());
    body.extend_from_slice(&data);
    object(HEADER_EXTENSION, &body)
}

/// A Header Extension holding a Metadata Library object of `fields`, where
/// Windows Media Player puts a picture over 64 KB.
pub(crate) fn library(fields: &[(&str, Put)]) -> Vec<u8> {
    header_extension(&[records(METADATA_LIBRARY, fields)])
}

/// The value of a `WM/Picture`.
pub(crate) fn picture_value(kind: u8, mime: &str, description: &str, data: &[u8]) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&u32::try_from(data.len()).unwrap().to_le_bytes());
    bytes.extend_from_slice(&utf16z(mime));
    bytes.extend_from_slice(&utf16z(description));
    bytes.extend_from_slice(data);
    bytes
}

/// `file`, an ASF file, with `objects` added at the end of its header.
pub(crate) fn with_objects(file: &[u8], objects: &[Vec<u8>]) -> Vec<u8> {
    let size = usize::try_from(u64::from_le_bytes(file[16..24].try_into().unwrap())).unwrap();
    let count = u32::from_le_bytes(file[24..28].try_into().unwrap());
    let added = objects.concat();
    let mut bytes = file[..size].to_vec();
    bytes.extend_from_slice(&added);
    bytes[16..24].copy_from_slice(&u64::try_from(size + added.len()).unwrap().to_le_bytes());
    let count = count + u32::try_from(objects.len()).unwrap();
    bytes[24..28].copy_from_slice(&count.to_le_bytes());
    bytes.extend_from_slice(&file[size..]);
    bytes
}

/// The WMA fixture with the tags `track::tests::tagged_copy` writes.
pub(crate) fn tagged_wma(dest: &Path, title: &str) {
    let file = fs::read(fixture("tone.wma")).unwrap();
    let tagged = with_objects(
        &file,
        &[
            content_description([title, "Kanade Test Artist", "", "", ""]),
            extended(&[
                ("WM/AlbumTitle", Put::Text("Test Album")),
                ("WM/AlbumArtist", Put::Text("Various Artists")),
                ("WM/Genre", Put::Text("Jazz")),
                ("WM/TrackNumber", Put::Dword(3)),
                ("WM/PartOfSet", Put::Text("2")),
                ("WM/Year", Put::Text("2021")),
                (
                    PICTURE,
                    Put::Bytes(picture_value(3, "image/png", "", PNG_1X1)),
                ),
            ]),
        ],
    );
    fs::write(dest, tagged).unwrap();
}

fn read_bytes(bytes: &[u8], pictures: bool) -> Result<Asf, Error> {
    read(Cursor::new(bytes), pictures)
}

fn fixture_bytes() -> Vec<u8> {
    fs::read(fixture("tone.wma")).unwrap()
}

// --- The tests ----------------------------------------------------------------

/// VLC's WMA: one second of WMA 2, mono, 44.1 kHz, 64 kbps; no tags.
#[test]
fn reads_the_header_of_the_fixture() {
    let file = fixture_bytes();
    assert!(is_asf(&file));
    let asf = read_bytes(&file, true).unwrap();
    // VLC's play duration leaves the preroll out: 0.93 s, taken as it is.
    assert_eq!(asf.duration_ms, Some(929));
    assert_eq!(
        asf.audio,
        Some(Audio {
            codec: 0x0161,
            channels: 1,
            sample_rate: 44_100,
            bytes_per_second: 8000,
            bits: 0,
        })
    );
    assert!(asf.fields.is_empty());
    assert!(asf.pictures.is_empty());
    assert!(!asf.pictures_left);
}

#[test]
fn not_an_asf_file() {
    assert!(!is_asf(b"ID3\x03"));
    assert!(!is_asf(&HEADER[..15]));
    let error = read_bytes(b"0123456789abcdef0123456789abcdef", true).unwrap_err();
    assert!(matches!(error, Error::Bad(_)), "{error}");
    assert_eq!(error.to_string(), "ASF header: not an ASF file");
}

/// The texts of the Content Description, fields of each type in the
/// Extended Content Description and the Metadata objects, in their order.
#[test]
fn reads_the_fields_of_every_object() {
    let file = with_objects(
        &fixture_bytes(),
        &[
            content_description(["Thème", "Auteur", "", "Un commentaire", ""]),
            extended(&[
                ("WM/AlbumTitle", Put::Text("Album")),
                ("WM/TrackNumber", Put::Dword(7)),
                ("WM/IsCompilation", Put::Bool(true)),
                ("Empty", Put::Text("")),
                ("Opaque", Put::Bytes(vec![1, 2, 3])),
            ]),
            header_extension(&[
                records(METADATA, &[("WM/SharedUserRating", Put::Dword(99))]),
                records(METADATA_LIBRARY, &[("WM/Composer", Put::Text("Ravel"))]),
            ]),
        ],
    );
    let asf = read_bytes(&file, true).unwrap();
    let fields: Vec<_> = asf.fields.iter().map(|(n, v)| (n.as_str(), v)).collect();
    let text = |t: &str| Value::Text(t.to_owned());
    assert_eq!(
        fields,
        [
            ("Title", &text("Thème")),
            ("Author", &text("Auteur")),
            ("Description", &text("Un commentaire")),
            ("WM/AlbumTitle", &text("Album")),
            ("WM/TrackNumber", &Value::Number(7)),
            ("WM/IsCompilation", &Value::Number(1)),
            ("WM/SharedUserRating", &Value::Number(99)),
            ("WM/Composer", &text("Ravel")),
        ]
    );
    // Duration and stream still read.
    assert_eq!(asf.duration_ms, Some(929));
    assert_eq!(asf.text("wm/albumtitle").as_deref(), Some("Album"));
    assert_eq!(asf.text("WM/TrackNumber").as_deref(), Some("7"));
    assert_eq!(asf.number("WM/TrackNumber"), Some(7));
    assert_eq!(asf.text("Copyright"), None);
    assert_eq!(asf.number("WM/AlbumTitle"), None);
}

/// A picture in the Extended Content Description (under 64 KB), another in
/// the Metadata Library (over it); the front cover is the one shown.
#[test]
fn reads_the_pictures_wherever_they_are() {
    let big: Vec<u8> = (0..100_000_u32).map(|i| i.to_le_bytes()[0]).collect();
    let file = with_objects(
        &fixture_bytes(),
        &[
            extended(&[(
                PICTURE,
                Put::Bytes(picture_value(4, "image/png", "Dos", PNG_1X1)),
            )]),
            library(&[(
                PICTURE,
                Put::Bytes(picture_value(3, "image/jpeg", "", &big)),
            )]),
        ],
    );
    let asf = read_bytes(&file, true).unwrap();
    assert_eq!(asf.pictures.len(), 2);
    assert_eq!(
        asf.pictures[0],
        Picture {
            kind: 4,
            mime: "image/png".to_owned(),
            description: "Dos".to_owned(),
            data: PNG_1X1.to_vec(),
        }
    );
    let cover = asf.cover().unwrap();
    assert_eq!((cover.kind, cover.mime.as_str()), (3, "image/jpeg"));
    assert_eq!(cover.data, big);
    assert!(!asf.pictures_left);
    assert_eq!(asf.clone().into_cover(), Some(big));

    // Without a front cover, the first picture.
    let back_only = with_objects(
        &fixture_bytes(),
        &[extended(&[(
            PICTURE,
            Put::Bytes(picture_value(4, "image/png", "", PNG_1X1)),
        )])],
    );
    let asf = read_bytes(&back_only, true).unwrap();
    assert_eq!(asf.cover().unwrap().kind, 4);
    assert_eq!(asf.into_cover(), Some(PNG_1X1.to_vec()));
    assert_eq!(Asf::default().into_cover(), None);

    // Not asked for: stepped over, but there.
    let asf = read_bytes(&file, false).unwrap();
    assert!(asf.pictures.is_empty());
    assert!(asf.pictures_left);
}

/// A picture bigger than `ALLOCATION_LIMIT` is stepped over, as lofty
/// does, and the fields after it are read; a picture that does not hold
/// together is left.
#[test]
fn a_picture_too_big_or_broken_is_left() {
    let huge = vec![0xAB; ALLOCATION_LIMIT + 1];
    let file = with_objects(
        &fixture_bytes(),
        &[library(&[
            (
                PICTURE,
                Put::Bytes(picture_value(3, "image/jpeg", "", &huge)),
            ),
            ("WM/Genre", Put::Text("Jazz")),
        ])],
    );
    let asf = read_bytes(&file, true).unwrap();
    assert!(asf.pictures.is_empty());
    assert!(asf.pictures_left);
    assert_eq!(asf.text("WM/Genre").as_deref(), Some("Jazz"));

    let mut broken = picture_value(3, "image/png", "", PNG_1X1);
    // Says more bytes than it holds.
    broken[1] = 0xFF;
    let no_nul = vec![3, 1, 0, 0, 0, b'a', 0];
    let file = with_objects(
        &fixture_bytes(),
        &[extended(&[
            (PICTURE, Put::Bytes(broken)),
            (PICTURE, Put::Bytes(no_nul)),
            (PICTURE, Put::Text("not a picture")),
        ])],
    );
    let asf = read_bytes(&file, true).unwrap();
    assert!(asf.pictures.is_empty());
    assert!(!asf.pictures_left);
}

/// The duration as the format says it, VLC's, a broadcast's, none.
#[test]
fn the_duration_is_the_play_duration_less_the_preroll() {
    // 3 min 5 s with a preroll of 3.1 s, as Windows Media Player writes it.
    assert_eq!(
        duration((185_000 + 3_100) * 10_000, 3_100, 2),
        Some(185_000)
    );
    // VLC: the preroll left out.
    assert_eq!(duration(929 * 10_000, 2_000, 2), Some(929));
    // A broadcast's durations mean nothing.
    assert_eq!(duration(185_000 * 10_000, 0, 1), None);
    assert_eq!(duration(0, 0, 0), None);
    assert_eq!(duration(u64::MAX, u64::MAX, 0), Some(u64::MAX / 10_000));
}

#[test]
fn texts_end_at_their_nul_and_never_fail() {
    assert_eq!(utf16(&utf16z("Café")), "Café");
    assert_eq!(utf16(&[b'a', 0, 0, 0, b'b', 0]), "a");
    // An odd byte is left; a lone surrogate becomes U+FFFD.
    assert_eq!(utf16(&[b'a', 0, b'b']), "a");
    assert_eq!(utf16(&[0x00, 0xD8, b'x', 0]), "\u{FFFD}x");
    assert_eq!(little_endian(&[1, 2]), 0x0201);
    assert_eq!(little_endian(&[]), 0);
}

/// An object that goes past the header is a damaged file; a field that goes
/// past its object ends that object, and the next objects are read.
#[test]
fn a_damaged_header_is_an_error_a_damaged_field_is_left() {
    let file = fixture_bytes();
    // The file ends within its header.
    let error = read_bytes(&file[..100], true).unwrap_err();
    assert!(matches!(error, Error::Truncated), "{error}");
    assert_eq!(error.to_string(), "ASF header: the file ends within it");

    // The first object says it is bigger than the header.
    let mut overflowing = file.clone();
    overflowing[30 + 16..30 + 24].copy_from_slice(&u64::MAX.to_le_bytes());
    let error = read_bytes(&overflowing, true).unwrap_err();
    assert!(matches!(error, Error::Bad(OVERFLOW)), "{error}");

    // A header smaller than itself.
    let mut tiny = file.clone();
    tiny[16..24].copy_from_slice(&10_u64.to_le_bytes());
    assert!(matches!(
        read_bytes(&tiny, true).unwrap_err(),
        Error::Bad(OVERFLOW)
    ));

    // The second field's value says more than its object holds.
    let mut fields = extended(&[
        ("WM/Genre", Put::Text("Jazz")),
        ("WM/Composer", Put::Text("Ravel")),
    ]);
    let at = fields.len() - utf16z("Ravel").len() - 2;
    fields[at..at + 2].copy_from_slice(&u16::MAX.to_le_bytes());
    let file = with_objects(
        &file,
        &[fields, content_description(["Titre", "", "", "", ""])],
    );
    let asf = read_bytes(&file, true).unwrap();
    assert_eq!(asf.text("WM/Genre").as_deref(), Some("Jazz"));
    assert_eq!(asf.text("WM/Composer"), None);
    assert_eq!(asf.text("Title").as_deref(), Some("Titre"));
}

/// A header that counts more objects than it holds is read to its end.
#[test]
fn a_count_that_lies_stops_at_the_header_end() {
    let mut file = with_objects(
        &fixture_bytes(),
        &[extended(&[("WM/Genre", Put::Text("Jazz"))])],
    );
    file[24..28].copy_from_slice(&u32::MAX.to_le_bytes());
    let asf = read_bytes(&file, true).unwrap();
    assert_eq!(asf.text("WM/Genre").as_deref(), Some("Jazz"));
}

/// The values kept stay within the budget, and the fields within
/// `MAX_FIELDS`: past them, values are stepped over.
#[test]
fn what_is_kept_is_bounded() {
    let file = with_objects(
        &fixture_bytes(),
        &[extended(&[
            ("A", Put::Text("12345")),
            ("B", Put::Text("678")),
            ("C", Put::Dword(4)),
        ])],
    );
    // Of the 27 bytes, « A » takes 4 + 12 (its name, its value), « B » its
    // name: its value, 8 bytes, is stepped over. « C » is a number.
    let asf = read_keeping(Cursor::new(&file), true, 27).unwrap();
    let names: Vec<_> = asf.fields.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(names, ["A", "C"]);

    let names: Vec<String> = (0..MAX_FIELDS + 10).map(|i| format!("F{i}")).collect();
    let many: Vec<(&str, Put)> = names
        .iter()
        .map(|name| (name.as_str(), Put::Dword(1)))
        .collect();
    let file = with_objects(&fixture_bytes(), &[library(&many)]);
    let asf = read_bytes(&file, true).unwrap();
    assert_eq!(asf.fields.len(), MAX_FIELDS);
}

/// A whole header of `objects`, without sound after it.
fn header(objects: &[Vec<u8>]) -> Vec<u8> {
    let data = objects.concat();
    let mut bytes = HEADER.to_vec();
    bytes.extend_from_slice(&u64::try_from(30 + data.len()).unwrap().to_le_bytes());
    bytes.extend_from_slice(&u32::try_from(objects.len()).unwrap().to_le_bytes());
    bytes.extend_from_slice(&[1, 2]);
    bytes.extend_from_slice(&data);
    bytes
}

/// The Stream Properties of a stream of `kind`, whose WAVEFORMATEX says
/// `codec`.
fn stream(kind: Guid, codec: u16) -> Vec<u8> {
    let mut wave = codec.to_le_bytes().to_vec();
    wave.extend_from_slice(&2_u16.to_le_bytes());
    wave.extend_from_slice(&48_000_u32.to_le_bytes());
    wave.extend_from_slice(&0_u32.to_le_bytes());
    wave.extend_from_slice(&[0; 2]);
    wave.extend_from_slice(&24_u16.to_le_bytes());
    let mut body = kind.to_vec();
    body.extend_from_slice(&[0; 16 + 8]);
    body.extend_from_slice(&u32::try_from(wave.len()).unwrap().to_le_bytes());
    body.extend_from_slice(&[0; 4 + 2 + 4]);
    body.extend_from_slice(&wave);
    object(STREAM_PROPERTIES, &body)
}

/// A stream that is not audio is left, and the first audio stream read;
/// an object longer than `SHORT_STEP` is sought over.
#[test]
fn the_first_audio_stream_is_read() {
    let video = [0x22; 16];
    let file = header(&[
        stream(video, 0x0163),
        object([0x11; 16], &vec![0; 100_000]),
        stream(AUDIO_MEDIA, 0x0163),
        stream(AUDIO_MEDIA, 0x0161),
        extended(&[("WM/Genre", Put::Text("Jazz"))]),
    ]);
    let asf = read_bytes(&file, true).unwrap();
    assert_eq!(
        asf.audio,
        Some(Audio {
            codec: 0x0163,
            channels: 2,
            sample_rate: 48_000,
            bytes_per_second: 0,
            bits: 24,
        })
    );
    assert_eq!(asf.text("WM/Genre").as_deref(), Some("Jazz"));
    // No File Properties: no duration.
    assert_eq!(asf.duration_ms, None);
}

/// What Kanade keeps of each codec.
#[test]
fn the_codec_says_whether_the_sound_is_kept_whole() {
    assert_eq!(codec(0x0161), (None, Some(false)));
    assert_eq!(codec(0x0160), (None, Some(false)));
    assert_eq!(codec(0x0162), (Some("WMA Pro"), Some(false)));
    assert_eq!(codec(0x0163), (Some("WMA Lossless"), Some(true)));
    assert_eq!(codec(0x000A), (Some("WMA Voice"), Some(false)));
    assert_eq!(codec(0x0055), (None, None));
}

#[test]
fn numbers_totals_and_years() {
    let asf = Asf {
        fields: vec![
            (
                "WM/TrackNumber".to_owned(),
                Value::Text(" 3/12 ".to_owned()),
            ),
            ("WM/PartOfSet".to_owned(), Value::Text("1/0".to_owned())),
            ("Odd".to_owned(), Value::Text("x/2".to_owned())),
        ],
        ..Asf::default()
    };
    assert_eq!(with_total(&asf, "WM/TrackNumber"), (Some(3), Some(12)));
    assert_eq!(with_total(&asf, "WM/PartOfSet"), (Some(1), None));
    assert_eq!(with_total(&asf, "Odd"), (None, Some(2)));
    assert_eq!(with_total(&asf, "Missing"), (None, None));
    assert_eq!(year("2021"), Some(2021));
    assert_eq!(year(" 1959-08-17"), Some(1959));
    assert_eq!(year("0"), None);
    // Past the editor's numbers, a damaged or hostile tag (KAN-84).
    let huge = Asf {
        fields: vec![
            (
                "WM/TrackNumber".to_owned(),
                Value::Text("4000000000/10000".to_owned()),
            ),
            (
                "WM/PartOfSet".to_owned(),
                Value::Text("9999/9999".to_owned()),
            ),
        ],
        ..Asf::default()
    };
    assert_eq!(with_total(&huge, "WM/TrackNumber"), (None, None));
    assert_eq!(with_total(&huge, "WM/PartOfSet"), (Some(9999), Some(9999)));
    assert_eq!(year("10000"), None);
    assert_eq!(year("autrefois"), None);
    assert_eq!(kbps(64_000), Some(64));
    assert_eq!(kbps(1), None);
    assert_eq!(kbps(u64::MAX), None);
}

/// A tiny random number generator: the same seed, the same files.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        // xorshift64*
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % u64::try_from(n.max(1)).unwrap()).unwrap()
    }
}

/// Short fuzzing of the header alone, in memory: bytes changed, inserted or
/// cut in a tagged WMA, never a panic. 3 000 headers per run;
/// `KANADE_FUZZ_ITERATIONS` asks for more, `KANADE_FUZZ_SEED` replays a
/// run. `track::tests` fuzzes the whole reading of the file too.
#[test]
fn fuzzed_headers_are_errors_never_panics() {
    let iterations: usize = std::env::var("KANADE_FUZZ_ITERATIONS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3000);
    let seed: u64 = std::env::var("KANADE_FUZZ_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0x5741_4D41);
    let source = with_objects(
        &fixture_bytes(),
        &[
            content_description(["Titre", "Artiste", "©", "Note", "Tous"]),
            extended(&[
                ("WM/AlbumTitle", Put::Text("Album")),
                ("WM/TrackNumber", Put::Dword(3)),
                ("WM/IsCompilation", Put::Bool(false)),
                (
                    PICTURE,
                    Put::Bytes(picture_value(3, "image/png", "", PNG_1X1)),
                ),
            ]),
            library(&[
                ("WM/Composer", Put::Text("Ravel")),
                (
                    PICTURE,
                    Put::Bytes(picture_value(4, "image/png", "Dos", PNG_1X1)),
                ),
            ]),
        ],
    );
    // Only the header is read: fuzz it, not the sound after it.
    let header_end =
        usize::try_from(u64::from_le_bytes(source[16..24].try_into().unwrap())).unwrap() + 64;
    let mut rng = Rng(seed);
    for i in 0..iterations {
        let mut bytes = source.clone();
        for _ in 0..=rng.below(8) {
            let at = rng.below(header_end.min(bytes.len()));
            let byte = rng.next().to_le_bytes()[0];
            match rng.below(4) {
                0 => bytes.truncate(at),
                1 => bytes.insert(at, byte),
                _ => {
                    if let Some(b) = bytes.get_mut(at) {
                        *b = byte;
                    }
                }
            }
        }
        let read = std::panic::catch_unwind(|| read_bytes(&bytes, true));
        assert!(
            read.is_ok(),
            "seed {seed} iteration {i}: the ASF reader panicked"
        );
    }
}
