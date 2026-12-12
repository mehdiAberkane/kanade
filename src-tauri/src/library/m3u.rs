//! M3U playlists (KAN-31), written and read as other players do, and as
//! Ongaku is to read and write them (docs/listes.md): UTF-8, `#EXTM3U`,
//! `#EXTINF:seconds,Artist - Title` before each path, the paths relative to
//! the playlist's folder or absolute, with `\` or `/`. A relative path that
//! starts with `#` is written after `.\`, or it would read as a comment.
//!
//! A file read is not trusted: its size and lines are bounded, and its
//! paths are only compared with the index's by the interface
//! (src/lib/playlists.ts), never opened. Web addresses and lines that are
//! no path are left out, and said.

use std::borrow::Cow;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::playlists::MAX_TRACKS;

/// Characters kept of a title or an artist read.
const MAX_TEXT_CHARS: usize = 1024;
/// Characters of a line kept to show it in the report.
const MAX_SHOWN_CHARS: usize = 300;
/// Lines left out that are listed; the others are counted.
pub const MAX_LISTED: usize = 200;
/// Windows' longest path, in UTF-16 units.
const MAX_PATH_UNITS: usize = 32_767;

/// A track as its playlist's file writes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportTrack {
    pub path: String,
    pub title: String,
    pub artist: Option<String>,
    pub duration_ms: Option<i64>,
}

/// How the paths are written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct ExportOptions {
    /// Relative to the playlist's folder (absolute on another drive).
    pub relative: bool,
    /// `/` between the folders, else `\`.
    pub slash: bool,
}

/// The playlist file of `tracks`, to be written in `folder`.
pub fn write(tracks: &[ExportTrack], folder: &Path, options: ExportOptions) -> String {
    let mut out = String::from("#EXTM3U\r\n");
    for track in tracks {
        let seconds = track.duration_ms.map_or(-1, |ms| (ms + 500) / 1000);
        let title = one_line(&track.title);
        let shown = match track.artist.as_deref().map(one_line) {
            Some(artist) if !artist.is_empty() => format!("{artist} - {title}"),
            _ => title,
        };
        let mut path = if options.relative {
            relative(&track.path, &folder.to_string_lossy()).unwrap_or_else(|| track.path.clone())
        } else {
            track.path.clone()
        };
        // A line in `#` is a comment for every player: `.\#1 Dads\…` is the
        // same path, read (KAN-88).
        if path.starts_with('#') {
            path = format!(".\\{path}");
        }
        if options.slash {
            path = path.replace('\\', "/");
        }
        out.push_str(&format!("#EXTINF:{seconds},{shown}\r\n{path}\r\n"));
    }
    out
}

/// A tag's text on one line: a line break in it would end the entry.
fn one_line(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .trim()
        .to_owned()
}

/// `path` relative to `folder`, as `..\Album\01.flac`; None when they are
/// on two drives or shares.
fn relative(path: &str, folder: &str) -> Option<String> {
    let (path_root, path_names) = split(path)?;
    let (folder_root, folder_names) = split(folder)?;
    if !same_name(&path_root, &folder_root) {
        return None;
    }
    let common = path_names
        .iter()
        .zip(&folder_names)
        .take_while(|(a, b)| same_name(a, b))
        .count();
    let mut names: Vec<String> = vec!["..".to_owned(); folder_names.len() - common];
    names.extend(path_names[common..].iter().cloned());
    Some(names.join("\\"))
}

/// Two names the same for Windows, without case.
fn same_name(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// An absolute Windows path cut at its folders: its root (`C:`,
/// `\\server\share`) and the names under it, with `/` read as `\` and
/// `\\?\` taken away. None for a path that is not absolute.
fn split(path: &str) -> Option<(String, Vec<String>)> {
    let path = path.replace('/', "\\");
    let path = if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = path.strip_prefix(r"\\?\") {
        rest.to_owned()
    } else {
        path
    };
    let names = |rest: &str| -> Vec<String> {
        rest.split('\\')
            .filter(|n| !n.is_empty())
            .map(str::to_owned)
            .collect()
    };
    if let Some(rest) = path.strip_prefix(r"\\") {
        let mut share = rest.splitn(3, '\\');
        let (server, name) = (share.next()?, share.next()?);
        if server.is_empty() || name.is_empty() {
            return None;
        }
        return Some((
            format!(r"\\{server}\{name}"),
            names(share.next().unwrap_or("")),
        ));
    }
    let mut chars = path.chars();
    match (chars.next(), chars.next(), chars.next()) {
        (Some(drive), Some(':'), Some('\\')) if drive.is_ascii_alphabetic() => {
            Some((format!("{drive}:"), names(&path[3..])))
        }
        _ => None,
    }
}

/// One track of a playlist file: its path, made absolute, and what its
/// `#EXTINF` said.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct M3uEntry {
    /// Its line in the file, from 1.
    pub line: usize,
    /// The line as written, cut: to say which track is not found.
    pub text: String,
    /// Absolute, with `\`, its `.` and `..` resolved.
    pub path: String,
    pub artist: Option<String>,
    pub title: Option<String>,
    pub seconds: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LeftOutReason {
    /// An address on the web (`https://`…): not a file of the libraries.
    Web,
    /// Not a path Windows could have.
    NotPath,
}

/// A line left out, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LeftOut {
    pub line: usize,
    pub text: String,
    pub reason: LeftOutReason,
}

/// What a playlist file holds.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct M3uRead {
    pub entries: Vec<M3uEntry>,
    /// The first lines left out.
    pub left_out: Vec<LeftOut>,
    /// Lines left out beyond the first `MAX_LISTED`: only counted.
    pub more_left_out: usize,
    /// Lines after the first `MAX_TRACKS` tracks: not read.
    pub beyond: usize,
}

/// The text of a playlist file: UTF-8 (`.m3u8`, and most `.m3u` today),
/// else the code page of Windows in Western Europe, as older players wrote.
pub fn decode(bytes: &[u8]) -> Cow<'_, str> {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(text) => Cow::Borrowed(text),
        Err(_) => Cow::Owned(bytes.iter().map(|&b| windows_1252(b)).collect()),
    }
}

/// A byte of Windows-1252: Latin-1, but for 0x80 to 0x9F.
fn windows_1252(byte: u8) -> char {
    const HIGH: [u16; 32] = [
        0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160,
        0x2039, 0x0152, 0x8D, 0x017D, 0x8F, 0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013,
        0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178,
    ];
    match byte {
        0x80..=0x9F => char::from_u32(u32::from(HIGH[usize::from(byte - 0x80)])).unwrap_or('?'),
        _ => char::from(byte),
    }
}

/// What a playlist file in `folder` holds, read as text: its tracks, in
/// order, and the lines left out.
pub fn read(text: &str, folder: &Path) -> M3uRead {
    let text = text.strip_prefix('﻿').unwrap_or(text);
    let folder = folder.to_string_lossy();
    let mut read = M3uRead::default();
    let mut info: Option<(Option<i64>, Option<String>, Option<String>)> = None;
    for (n, raw) in text.lines().enumerate() {
        let line = raw.trim();
        let number = n + 1;
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = strip_prefix_ignore_case(line, "#EXTINF:") {
            info = Some(extinf(rest));
            continue;
        }
        if line.starts_with('#') {
            // #EXTM3U, and what other players add (#EXTGRP, #PLAYLIST…).
            continue;
        }
        let said = info.take();
        if read.entries.len() >= MAX_TRACKS {
            read.beyond += 1;
            continue;
        }
        match location(line, &folder) {
            Ok(path) => {
                let (seconds, artist, title) = said.unwrap_or_default();
                read.entries.push(M3uEntry {
                    line: number,
                    text: shown(line),
                    path,
                    artist,
                    title,
                    seconds,
                });
            }
            Err(reason) => {
                if read.left_out.len() < MAX_LISTED {
                    read.left_out.push(LeftOut {
                        line: number,
                        text: shown(line),
                        reason,
                    });
                } else {
                    read.more_left_out += 1;
                }
            }
        }
    }
    read
}

fn strip_prefix_ignore_case<'a>(line: &'a str, prefix: &str) -> Option<&'a str> {
    let head = line.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| &line[prefix.len()..])
}

/// A line cut to be shown.
fn shown(line: &str) -> String {
    line.chars().take(MAX_SHOWN_CHARS).collect()
}

/// A text of the file, bounded; None when empty.
fn bounded(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.chars().take(MAX_TEXT_CHARS).collect())
}

/// `#EXTINF:123 attributes…,Artist - Title`: the seconds (-1 for
/// unknown), the artist and the title.
fn extinf(rest: &str) -> (Option<i64>, Option<String>, Option<String>) {
    let (head, shown) = rest.split_once(',').unwrap_or((rest, ""));
    // Whole seconds (some players write « 245.3 »); -1 is unknown.
    let seconds = head
        .split_whitespace()
        .next()
        .and_then(|s| s.split('.').next())
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|s| *s >= 0);
    match shown.split_once(" - ") {
        Some((artist, title)) => (seconds, bounded(artist), bounded(title)),
        None => (seconds, None, bounded(shown)),
    }
}

/// The path a line of the file names, absolute, with `\`; or why it was
/// left out.
fn location(line: &str, folder: &str) -> Result<String, LeftOutReason> {
    let path = if let Some(uri) = strip_prefix_ignore_case(line, "file:") {
        file_uri(uri).ok_or(LeftOutReason::NotPath)?
    } else if let Some(rest) = after_scheme(line) {
        // `https://…`; `spotify:track:…` is no path either.
        return Err(if rest.starts_with("//") {
            LeftOutReason::Web
        } else {
            LeftOutReason::NotPath
        });
    } else {
        line.to_owned()
    };
    if path.encode_utf16().count() > MAX_PATH_UNITS {
        return Err(LeftOutReason::NotPath);
    }
    let unprefixed = path
        .strip_prefix(r"\\?\")
        .or_else(|| path.strip_prefix("//?/"))
        .unwrap_or(&path);
    if unprefixed
        .chars()
        .any(|c| c.is_control() || "<>\"|?*".contains(c))
    {
        return Err(LeftOutReason::NotPath);
    }
    let absolute = if split(&path).is_some() {
        path
    } else if path.starts_with(r"\\") || path.starts_with("//") {
        // A share without its name.
        return Err(LeftOutReason::NotPath);
    } else if path.starts_with(['\\', '/']) {
        // From the root of the playlist's drive.
        let (root, _) = split(folder).ok_or(LeftOutReason::NotPath)?;
        format!("{root}{path}")
    } else if path.get(1..2) == Some(":") {
        // `C:Musique\a.mp3`: relative to a drive's current folder.
        return Err(LeftOutReason::NotPath);
    } else {
        format!("{folder}\\{path}")
    };
    resolved(&absolute).ok_or(LeftOutReason::NotPath)
}

/// What follows an address's scheme (`https:`, `rtsp:`), if the line starts
/// with one: two letters at least, so that `C:` stays a drive.
fn after_scheme(line: &str) -> Option<&str> {
    let (scheme, rest) = line.split_once(':')?;
    (scheme.len() > 1
        && scheme.starts_with(|c: char| c.is_ascii_alphabetic())
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)))
    .then_some(rest)
}

/// `file:///C:/Musique/a%20b.mp3` or `file://server/share/a.mp3`, as a
/// Windows path.
fn file_uri(uri: &str) -> Option<String> {
    let decoded = percent_decoded(uri)?;
    let path = decoded.trim_start_matches('/');
    let slashes = decoded.len() - path.len();
    let path = path.strip_prefix("localhost/").unwrap_or(path);
    let mut chars = path.chars();
    if let (Some(drive), Some(':')) = (chars.next(), chars.next())
        && drive.is_ascii_alphabetic()
    {
        return Some(path.replace('/', "\\"));
    }
    // file://server/share: a network share.
    (slashes == 2 && !path.is_empty()).then(|| format!(r"\\{}", path.replace('/', "\\")))
}

/// `%20` as a space, and so on; None when what it gives is no UTF-8.
fn percent_decoded(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && let Some(byte) = bytes
                .get(i + 1..i + 3)
                .and_then(|hex| std::str::from_utf8(hex).ok())
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
        {
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// An absolute path with its `.` and `..` resolved (never above its root),
/// `\` between its names, without `\\?\`.
fn resolved(path: &str) -> Option<String> {
    let (root, names) = split(path)?;
    let mut kept: Vec<String> = Vec::new();
    for name in names {
        match name.as_str() {
            "." => {}
            ".." => {
                kept.pop();
            }
            // A colon is only a drive's.
            _ if name.contains(':') => return None,
            _ => kept.push(name),
        }
    }
    if kept.is_empty() {
        return None;
    }
    Some(format!("{root}\\{}", kept.join("\\")))
}

#[cfg(test)]
mod tests;
