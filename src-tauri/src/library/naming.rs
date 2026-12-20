//! A track's new path from its tags (KAN-29): a template such as
//! `{artiste de l'album}\[{année} - ]{album}\[{piste} - ]{titre}`, its fields
//! filled, every folder and file name made a name Windows takes. Pure: the
//! moves are planned and made elsewhere.
//!
//! The template: `\` between folders; `{field}` the value of a field; text
//! between `[` and `]` is left out when a field in it is empty (« 1959 - »
//! goes with an unknown year). The fields are named in French, as the
//! user types them: artiste de l'album, artiste, album, année, disque,
//! piste, titre, genre, format, and the file's own name without its
//! extension (nom du fichier, KAN-61), to keep the name a file has.
//!
//! Tags come from anywhere: a title of `..\..\Windows` gives a name, never a
//! way out of the library (each name is cleaned, and the caller checks the
//! final path is under the library's folder).

use serde::Serialize;

use super::track::Track;

/// The template Kanade proposes first (chosen on 28/11/2026).
pub const DEFAULT_TEMPLATE: &str = r"{artiste de l'album}\[{année} - ]{album}\[{piste} - ]{titre}";

/// The other templates offered.
pub const TEMPLATES: &[&str] = &[
    DEFAULT_TEMPLATE,
    r"{artiste de l'album}\{album}\[{piste} - ]{titre}",
    r"{artiste de l'album} - {album}\[{piste} - ]{titre}",
];

pub const UNKNOWN_ARTIST: &str = "Artiste inconnu";
pub const UNKNOWN_ALBUM: &str = "Album inconnu";
pub const VARIOUS_ARTISTS: &str = "Artistes divers";

/// The longest folder or file name made, in units of UTF-16 as Windows
/// counts them, where an emoji counts two (Windows takes 255; a path of
/// several of them must stay usable by other programs).
pub const MAX_NAME_UNITS: usize = 120;

/// The longest path made under the library's folder, in units of UTF-16.
pub const MAX_RELATIVE_UNITS: usize = 200;

/// The names that mean « several artists », as the interface groups them
/// (src/lib/artists.ts): « Artistes divers ».
const VARIOUS: &[&str] = &[
    "artistes divers",
    "various artists",
    "various",
    "va",
    "v.a.",
    "v/a",
    "compilation",
    "compilations",
];

/// Names Windows keeps for devices, with or without an extension: the
/// ports from 0 to 9 and with a superscript ¹, ² or ³ too (KAN-109), and
/// the console's.
const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$", "COM0", "COM1", "COM2", "COM3", "COM4",
    "COM5", "COM6", "COM7", "COM8", "COM9", "COM¹", "COM²", "COM³", "LPT0", "LPT1", "LPT2", "LPT3",
    "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9", "LPT¹", "LPT²", "LPT³",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Field {
    AlbumArtist,
    Artist,
    Album,
    Year,
    Disc,
    Track,
    Title,
    Genre,
    Format,
    /// The file's own name, without its extension (KAN-61).
    FileName,
}

/// The fields, as the user types them between braces; the interface offers
/// them in this order (src/lib/tidy.ts).
const FIELDS: &[(&str, Field)] = &[
    ("artiste de l'album", Field::AlbumArtist),
    ("artiste", Field::Artist),
    ("album", Field::Album),
    ("année", Field::Year),
    ("disque", Field::Disc),
    ("piste", Field::Track),
    ("titre", Field::Title),
    ("genre", Field::Genre),
    ("format", Field::Format),
    ("nom du fichier", Field::FileName),
];

impl Field {
    fn named(name: &str) -> Option<Self> {
        FIELDS.iter().find(|(n, _)| *n == name).map(|(_, f)| *f)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Part {
    Text(String),
    Field(Field),
    /// Left out when a field in it is empty.
    Optional(Vec<Part>),
}

/// Why a template cannot be used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "problem", rename_all = "snake_case")]
pub enum TemplateError {
    /// `{something}` that is no field.
    UnknownField { name: String },
    /// A `{`, `[` or `]` not closed or not opened.
    Unbalanced,
    /// No file name: the template ends with `\`, or is empty.
    NoFileName,
    /// A file name without the title, the track nor the file's own name:
    /// every track of an album would get the same name.
    NoTitle,
}

/// A template, read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Template {
    /// One list of parts per folder, the last for the file's name.
    names: Vec<Vec<Part>>,
}

impl Template {
    pub fn parse(text: &str) -> Result<Self, TemplateError> {
        let names = text
            .split('\\')
            .map(|name| {
                let mut chars = name.chars().peekable();
                let parts = parse_parts(&mut chars, false)?;
                Ok(parts)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let Some(file) = names.last().filter(|parts| !parts.is_empty()) else {
            return Err(TemplateError::NoFileName);
        };
        if ![Field::Title, Field::Track, Field::FileName]
            .into_iter()
            .any(|field| mentions(file, field))
        {
            return Err(TemplateError::NoTitle);
        }
        Ok(Self { names })
    }
}

fn mentions(parts: &[Part], field: Field) -> bool {
    parts.iter().any(|part| match part {
        Part::Field(f) => *f == field,
        Part::Optional(inner) => mentions(inner, field),
        Part::Text(_) => false,
    })
}

fn parse_parts(
    chars: &mut std::iter::Peekable<std::str::Chars<'_>>,
    inside: bool,
) -> Result<Vec<Part>, TemplateError> {
    let mut parts = Vec::new();
    let mut text = String::new();
    let flush = |text: &mut String, parts: &mut Vec<Part>| {
        if !text.is_empty() {
            parts.push(Part::Text(std::mem::take(text)));
        }
    };
    while let Some(c) = chars.next() {
        match c {
            '{' => {
                flush(&mut text, &mut parts);
                let mut name = String::new();
                loop {
                    match chars.next() {
                        Some('}') => break,
                        Some(c) => name.push(c),
                        None => return Err(TemplateError::Unbalanced),
                    }
                }
                let field = Field::named(&name).ok_or(TemplateError::UnknownField { name })?;
                parts.push(Part::Field(field));
            }
            '}' => return Err(TemplateError::Unbalanced),
            '[' => {
                flush(&mut text, &mut parts);
                parts.push(Part::Optional(parse_parts(chars, true)?));
            }
            ']' if inside => {
                flush(&mut text, &mut parts);
                return Ok(parts);
            }
            ']' => return Err(TemplateError::Unbalanced),
            c => text.push(c),
        }
    }
    if inside {
        return Err(TemplateError::Unbalanced);
    }
    flush(&mut text, &mut parts);
    Ok(parts)
}

/// What the template is filled with, for one track.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Values<'a> {
    pub track: &'a Track,
    /// Its album has more than one disc: the track is numbered `1-01`.
    pub several_discs: bool,
}

impl Values<'_> {
    /// A field's value; empty when the track has none and no stand-in.
    fn field(&self, field: Field) -> String {
        let t = self.track;
        let text = |v: &Option<String>| {
            v.as_deref()
                .map_or_else(String::new, |v| v.trim().to_owned())
        };
        match field {
            Field::AlbumArtist => {
                let artist = [&t.album_artist, &t.artist]
                    .into_iter()
                    .map(text)
                    .find(|a| !a.is_empty());
                match artist {
                    Some(a) if is_various(&a) => VARIOUS_ARTISTS.to_owned(),
                    Some(a) => a,
                    None => UNKNOWN_ARTIST.to_owned(),
                }
            }
            Field::Artist => {
                let artist = text(&t.artist);
                if artist.is_empty() {
                    UNKNOWN_ARTIST.to_owned()
                } else {
                    artist
                }
            }
            Field::Album => {
                let album = text(&t.album);
                if album.is_empty() {
                    UNKNOWN_ALBUM.to_owned()
                } else {
                    album
                }
            }
            Field::Year => t.year.map_or_else(String::new, |y| format!("{y:04}")),
            Field::Disc => t.disc_number.map_or_else(String::new, |d| d.to_string()),
            Field::Track => match (t.track_number, t.disc_number) {
                (None, _) => String::new(),
                (Some(n), Some(d)) if self.several_discs => format!("{d}-{n:02}"),
                (Some(n), _) => format!("{n:02}"),
            },
            Field::Title => {
                let title = text(&t.title);
                if title.is_empty() {
                    // No title tag: the file's own name, as the list shows it.
                    t.display_title()
                } else {
                    title
                }
            }
            Field::Genre => text(&t.genre),
            Field::Format => t.format.clone(),
            Field::FileName => std::path::Path::new(&t.path)
                .file_stem()
                .map_or_else(String::new, |stem| stem.to_string_lossy().into_owned()),
        }
    }
}

fn is_various(name: &str) -> bool {
    VARIOUS.contains(&name.to_lowercase().as_str())
}

/// Fills `parts`; None when a field is empty (an optional part then goes).
fn fill(parts: &[Part], values: &Values<'_>) -> Option<String> {
    let mut out = String::new();
    for part in parts {
        match part {
            Part::Text(text) => out.push_str(text),
            Part::Field(field) => {
                let value = values.field(*field);
                if value.is_empty() {
                    return None;
                }
                out.push_str(&value);
            }
            Part::Optional(inner) => {
                if let Some(text) = fill(inner, values) {
                    out.push_str(&text);
                }
            }
        }
    }
    Some(out)
}

/// The path of a track under its library's folder: its folders, then its
/// file's name with `extension` (lower case, as the file had it).
pub fn relative_path(template: &Template, values: &Values<'_>, extension: &str) -> Vec<String> {
    let last = template.names.len() - 1;
    let mut names: Vec<String> = template
        .names
        .iter()
        .enumerate()
        .map(|(i, parts)| {
            // A field empty outside brackets: an empty name, cleaned below.
            let filled = fill(parts, values).unwrap_or_default();
            if i == last {
                file_name(&filled, extension)
            } else {
                clean_name(&filled, MAX_NAME_UNITS)
            }
        })
        .collect();
    shorten(&mut names, extension);
    names
}

/// A file's name: its stem cleaned and bounded, its extension kept.
fn file_name(stem: &str, extension: &str) -> String {
    let room = MAX_NAME_UNITS.saturating_sub(units(extension) + 1);
    let stem = clean_name(stem, room);
    if extension.is_empty() {
        stem
    } else {
        format!("{stem}.{extension}")
    }
}

/// A text's length as Windows counts it: in units of UTF-16, where an emoji
/// counts two.
fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The start of `text` that holds in `max` units of UTF-16, cut where a
/// character ends.
fn take_units(text: &str, max: usize) -> String {
    let mut used = 0;
    text.chars()
        .take_while(|c| {
            used += c.len_utf16();
            used <= max
        })
        .collect()
}

/// A name Windows takes: its forbidden characters replaced, no dot nor
/// space at its end, not a device's name, at most `max` units of UTF-16,
/// never empty (nor `.` or `..`).
pub fn clean_name(text: &str, max: usize) -> String {
    let replaced: String = text
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let mut name = take_units(replaced.trim(), max);
    while name.ends_with(['.', ' ']) {
        name.pop();
    }
    let name = name.trim_start().to_owned();
    if name.is_empty() {
        return "_".to_owned();
    }
    let stem = name.split('.').next().unwrap_or_default().trim_end();
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(stem)) {
        return format!("_{name}");
    }
    name
}

/// Folders shortened, deepest first, until the whole path fits
/// `MAX_RELATIVE_UNITS`; the file's name is kept as long as it can be.
fn shorten(names: &mut [String], extension: &str) {
    let total = |names: &[String]| {
        names.iter().map(|n| units(n)).sum::<usize>() + names.len().saturating_sub(1)
    };
    let file = names.len() - 1;
    // Folders first, then the file's name, down to a few characters each.
    let order: Vec<usize> = (0..file).rev().chain(std::iter::once(file)).collect();
    for i in order {
        let over = total(names).saturating_sub(MAX_RELATIVE_UNITS);
        if over == 0 {
            return;
        }
        let keep = units(&names[i]).saturating_sub(over).max(8);
        if i == file {
            let stem_len = keep.saturating_sub(units(extension) + 1).max(2);
            let stem = names[i]
                .strip_suffix(&format!(".{extension}"))
                .unwrap_or(&names[i]);
            names[i] = file_name(&take_units(stem, stem_len), extension);
        } else {
            names[i] = clean_name(&names[i], keep);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::track::FileStamp;

    fn track(fields: &[(&str, &str)]) -> Track {
        let mut t = Track::bare(
            r"D:\Musique\Nouveau dossier (3)\track01.flac".to_owned(),
            FileStamp {
                size: 1,
                modified_ms: 1,
            },
        );
        t.format = "FLAC".into();
        for (key, value) in fields {
            let text = Some((*value).to_owned());
            let number = value.parse().ok();
            match *key {
                "title" => t.title = text,
                "artist" => t.artist = text,
                "albumArtist" => t.album_artist = text,
                "album" => t.album = text,
                "track" => t.track_number = number,
                "disc" => t.disc_number = number,
                "year" => t.year = number,
                "genre" => t.genre = text,
                _ => unreachable!("{key}"),
            }
        }
        t
    }

    fn path_of(template: &str, t: &Track, several_discs: bool) -> String {
        let template = Template::parse(template).unwrap();
        relative_path(
            &template,
            &Values {
                track: t,
                several_discs,
            },
            "flac",
        )
        .join(r"\")
    }

    fn kind_of_blue() -> Track {
        track(&[
            ("title", "So What"),
            ("artist", "Miles Davis"),
            ("albumArtist", "Miles Davis"),
            ("album", "Kind of Blue"),
            ("track", "1"),
            ("disc", "1"),
            ("year", "1959"),
            ("genre", "Jazz"),
        ])
    }

    #[test]
    fn fills_the_templates_offered() {
        let t = kind_of_blue();
        let paths: Vec<String> = TEMPLATES.iter().map(|tp| path_of(tp, &t, false)).collect();
        assert_eq!(
            paths,
            [
                r"Miles Davis\1959 - Kind of Blue\01 - So What.flac",
                r"Miles Davis\Kind of Blue\01 - So What.flac",
                r"Miles Davis - Kind of Blue\01 - So What.flac",
            ]
        );
        assert_eq!(
            path_of(r"{genre}\{artiste} - {titre} [({format})]", &t, false),
            r"Jazz\Miles Davis - So What (FLAC).flac"
        );
    }

    /// KAN-61: the name the file has, whatever its tags, as a phone's
    /// folder already holds the files sent before.
    #[test]
    fn keeps_the_name_of_the_file() {
        let t = kind_of_blue();
        assert_eq!(path_of("{nom du fichier}", &t, false), "track01.flac");
        assert_eq!(
            path_of(r"{artiste}\{nom du fichier}", &t, false),
            r"Miles Davis\track01.flac"
        );
        let mut odd = t;
        odd.path = r"D:\Musique\CON .flac".into();
        assert_eq!(path_of("{nom du fichier}", &odd, false), "_CON.flac");
    }

    #[test]
    fn leaves_out_what_is_unknown_or_names_it() {
        // No year, no track: the brackets go.
        let t = track(&[("title", "Blue in Green"), ("artist", "Bill Evans")]);
        assert_eq!(
            path_of(DEFAULT_TEMPLATE, &t, false),
            r"Bill Evans\Album inconnu\Blue in Green.flac"
        );
        // No artist at all, no title: unknown, and the file's own name.
        let bare = track(&[]);
        assert_eq!(
            path_of(DEFAULT_TEMPLATE, &bare, false),
            r"Artiste inconnu\Album inconnu\track01.flac"
        );
        assert_eq!(
            path_of(r"{artiste}\{titre}", &bare, false),
            r"Artiste inconnu\track01.flac"
        );
        // A compilation: one folder for all of them.
        for various in ["Various Artists", "VA", "compilation", " V/A "] {
            let t = track(&[("title", "A"), ("artist", "X"), ("albumArtist", various)]);
            assert_eq!(
                path_of(DEFAULT_TEMPLATE, &t, false),
                r"Artistes divers\Album inconnu\A.flac"
            );
        }
        // An empty genre outside brackets: a name all the same.
        assert_eq!(path_of(r"{genre}\{titre}", &bare, false), r"_\track01.flac");
        assert_eq!(
            path_of(r"[{disque}-]{titre}", &bare, false),
            r"track01.flac"
        );
    }

    #[test]
    fn numbers_the_tracks_of_an_album_of_several_discs() {
        let mut t = kind_of_blue();
        t.disc_number = Some(2);
        t.track_number = Some(7);
        assert_eq!(
            path_of(DEFAULT_TEMPLATE, &t, true),
            r"Miles Davis\1959 - Kind of Blue\2-07 - So What.flac"
        );
        assert_eq!(
            path_of(DEFAULT_TEMPLATE, &t, false),
            r"Miles Davis\1959 - Kind of Blue\07 - So What.flac"
        );
        // Several discs but no disc number: the track alone.
        t.disc_number = None;
        assert_eq!(
            path_of(DEFAULT_TEMPLATE, &t, true),
            r"Miles Davis\1959 - Kind of Blue\07 - So What.flac"
        );
        t.track_number = Some(123);
        assert!(path_of(DEFAULT_TEMPLATE, &t, false).ends_with(r"\123 - So What.flac"));
    }

    #[test]
    fn makes_names_windows_takes_whatever_the_tags() {
        let hostile = track(&[
            ("title", r"..\..\Windows\System32"),
            ("artist", "AC/DC"),
            ("album", r#"What? "Why" <Not> *Now*: a|b"#),
        ]);
        let path = path_of(DEFAULT_TEMPLATE, &hostile, false);
        assert_eq!(
            path,
            r"AC_DC\What_ _Why_ _Not_ _Now__ a_b\.._.._Windows_System32.flac"
        );
        let names: Vec<&str> = path.split('\\').collect();
        assert_eq!(names.len(), 3, "no folder comes from a tag");
        assert!(names.iter().all(|n| *n != ".." && *n != "."));

        assert_eq!(clean_name("..", 50), "_");
        assert_eq!(clean_name(" . ", 50), "_");
        assert_eq!(clean_name("Name. . ", 50), "Name");
        assert_eq!(clean_name("  spaced  ", 50), "spaced");
        assert_eq!(clean_name("tab\there", 50), "tab_here");
        assert_eq!(clean_name("CON", 50), "_CON");
        assert_eq!(clean_name("nul.txt", 50), "_nul.txt");
        assert_eq!(clean_name("Com1 ", 50), "_Com1");
        assert_eq!(clean_name("Console", 50), "Console");
        // KAN-109: the ports 0, and ¹, ² and ³, and the console's.
        assert_eq!(clean_name("COM0", 50), "_COM0");
        assert_eq!(clean_name("lpt0.mp3", 50), "_lpt0.mp3");
        assert_eq!(clean_name("COM¹", 50), "_COM¹");
        assert_eq!(clean_name("lpt³.flac", 50), "_lpt³.flac");
        assert_eq!(clean_name("CONIN$", 50), "_CONIN$");
        assert_eq!(clean_name("conout$.txt", 50), "_conout$.txt");
        assert_eq!(clean_name("COM10", 50), "COM10");
        assert_eq!(clean_name("COM⁴", 50), "COM⁴");
        assert_eq!(clean_name("Été 🎷 東京", 50), "Été 🎷 東京");
        // Bounded by characters, never cutting one in two.
        assert_eq!(clean_name(&"é".repeat(300), 120).chars().count(), 120);
    }

    #[test]
    fn counts_emojis_as_windows_does() {
        // One character for Rust, two units of UTF-16 for Windows.
        let sax = "🎷".repeat(300);
        let t = track(&[
            ("title", &sax),
            ("artist", &sax),
            ("album", &sax),
            ("track", "3"),
        ]);
        let template = Template::parse(DEFAULT_TEMPLATE).unwrap();
        let names = relative_path(
            &template,
            &Values {
                track: &t,
                several_discs: false,
            },
            "flac",
        );
        assert!(units(&names.join(r"\")) <= MAX_RELATIVE_UNITS);
        assert!(names.iter().all(|n| units(n) <= MAX_NAME_UNITS));
        assert!(names[2].starts_with("03 - 🎷"), "{}", names[2]);
        assert!(names[2].ends_with("🎷.flac"), "{}", names[2]);

        // Emojis of several characters, joined or paired, kept whole.
        assert_eq!(clean_name("👨‍👩‍👧 🇫🇷 Été ☕", 50), "👨‍👩‍👧 🇫🇷 Été ☕");
        // Cut where a character ends: 9 units hold four saxophones.
        assert_eq!(clean_name(&sax, 9), "🎷".repeat(4));
        assert_eq!(clean_name(&format!("ab{sax}"), 3), "ab");
    }

    #[test]
    fn keeps_long_paths_short_enough() {
        let long = "Très long titre ".repeat(30);
        let t = track(&[
            ("title", &long),
            ("artist", &long),
            ("album", &long),
            ("track", "3"),
        ]);
        let template = Template::parse(DEFAULT_TEMPLATE).unwrap();
        let names = relative_path(
            &template,
            &Values {
                track: &t,
                several_discs: false,
            },
            "flac",
        );
        let path = names.join(r"\");
        assert!(
            path.encode_utf16().count() <= MAX_RELATIVE_UNITS,
            "{}",
            path.encode_utf16().count()
        );
        assert!(
            names
                .iter()
                .all(|n| n.encode_utf16().count() <= MAX_NAME_UNITS)
        );
        assert!(names[2].starts_with("03 - Très long titre"), "{}", names[2]);
        assert!(names[2].ends_with(".flac"));
        assert!(names.iter().all(|n| !n.ends_with(' ') && !n.ends_with('.')));
        // Even with no room left, every name keeps a few characters.
        let deep = Template::parse(&format!("{}{{titre}}", r"{album}\".repeat(30))).unwrap();
        let names = relative_path(
            &deep,
            &Values {
                track: &t,
                several_discs: false,
            },
            "mp3",
        );
        assert!(names.iter().all(|n| !n.is_empty()));
        assert!(names.last().unwrap().ends_with(".mp3"));
    }

    /// The interface offers a button per field (src/lib/tidy.ts): the two
    /// lists stay the same.
    #[test]
    fn the_interface_offers_every_field() {
        let interface = include_str!("../../../src/lib/tidy.ts");
        let offered: Vec<&str> = interface
            .split("token: \"{")
            .skip(1)
            .map(|rest| rest.split('}').next().unwrap())
            .collect();
        let fields: Vec<&str> = FIELDS.iter().map(|(name, _)| *name).collect();
        assert_eq!(offered, fields);
    }

    #[test]
    fn refuses_a_template_that_cannot_be_used() {
        assert_eq!(
            Template::parse(r"{artiste}\{nope}"),
            Err(TemplateError::UnknownField {
                name: "nope".into()
            })
        );
        for broken in [r"[{titre}", r"{titre}]", r"{titre}}", r"{title"] {
            assert!(Template::parse(broken).is_err(), "{broken}");
        }
        assert_eq!(Template::parse(r"{title"), Err(TemplateError::Unbalanced));
        assert_eq!(Template::parse(""), Err(TemplateError::NoFileName));
        assert_eq!(
            Template::parse(r"{artiste}\"),
            Err(TemplateError::NoFileName)
        );
        assert_eq!(
            Template::parse(r"{artiste}\{album}"),
            Err(TemplateError::NoTitle)
        );
        assert!(Template::parse(r"{artiste}\[{piste}]").is_ok());
        assert!(Template::parse(r"{artiste}\{nom du fichier}").is_ok());
        let json = serde_json::to_value(TemplateError::UnknownField { name: "x".into() }).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "problem": "unknown_field", "name": "x" })
        );
    }
}
