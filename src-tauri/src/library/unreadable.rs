//! Files Kanade cannot read (KAN-102): why, kept in the index as a word and
//! said to the user as a sentence, and the way to the recycle bin of the
//! ones that hold no music.
//!
//! lofty's message does not tell them apart: a file of zeros and a FLAC cut
//! short fail alike, and a WAV cut near its end « has no data ». The first
//! bytes of the file do, with the size it announces. The message stays in
//! the index too (`status_reason`), for whoever looks for a bug.

use std::collections::HashSet;
use std::fs;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::Instant;

use super::duplicates::{Bin, Refused, SAVE_EVERY, TrashReport, mark_gone};
use super::file_job::Work;
use super::index::{TrackId, TrackStatus};
use super::scan::LibraryError;
use super::service::LibraryService;
use super::{asf, paths};
use crate::store;

/// Why a file was not read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadCause {
    /// Another program holds it open, and lets no one read it.
    Locked,
    /// Windows refuses to read it: its permissions.
    Refused,
    /// The disk or the network failed.
    Unreachable,
    /// No byte.
    Empty,
    /// A page a site sent instead of the file.
    WebPage,
    /// Text, not a page: an error message, a playlist renamed.
    Text,
    /// It starts as music does, and its end is missing.
    CutShort,
    /// Bigger than `MAX_FILE_SIZE`: not looked at.
    TooLarge,
    /// Anything else: damaged, or no music.
    Damaged,
}

impl ReadCause {
    const ALL: [Self; 9] = [
        Self::Locked,
        Self::Refused,
        Self::Unreachable,
        Self::Empty,
        Self::WebPage,
        Self::Text,
        Self::CutShort,
        Self::TooLarge,
        Self::Damaged,
    ];

    /// As the index keeps it (`status_cause`).
    pub(super) fn code(self) -> &'static str {
        match self {
            Self::Locked => "locked",
            Self::Refused => "refused",
            Self::Unreachable => "unreachable",
            Self::Empty => "empty",
            Self::WebPage => "web_page",
            Self::Text => "text",
            Self::CutShort => "cut_short",
            Self::TooLarge => "too_large",
            Self::Damaged => "damaged",
        }
    }

    pub(super) fn from_code(code: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|cause| cause.code() == code)
    }

    /// For the user: the Santé page, the errors of a scan and their export.
    pub fn sentence(self) -> &'static str {
        match self {
            Self::Locked => "Ouvert par un autre programme, qui empêche de le lire",
            Self::Refused => "Windows refuse de le lire",
            Self::Unreachable => "Windows n'arrive pas à l'ouvrir",
            Self::Empty => "Fichier vide",
            Self::WebPage => "Pas du son : une page web",
            Self::Text => "Pas du son : du texte",
            Self::CutShort => "Fichier tronqué : la fin manque",
            Self::TooLarge => "Trop gros pour un morceau : plus de 4 Go",
            Self::Damaged => "Contenu abîmé, ou qui n'est pas du son",
        }
    }

    /// Whether the file itself is at fault: it may go to the bin. One locked
    /// or out of reach may be fine, and one too large was not looked at.
    pub fn disposable(self) -> bool {
        match self {
            Self::Locked | Self::Refused | Self::Unreachable | Self::TooLarge => false,
            Self::Empty | Self::WebPage | Self::Text | Self::CutShort | Self::Damaged => true,
        }
    }

    /// Why Windows did not let the file be read.
    pub(super) fn of_access(error: &io::Error) -> Self {
        /// Windows' ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION.
        const SHARING: i32 = 32;
        const LOCKED: i32 = 33;
        match error.raw_os_error() {
            Some(SHARING | LOCKED) => Self::Locked,
            _ if error.kind() == io::ErrorKind::PermissionDenied => Self::Refused,
            _ => Self::Unreachable,
        }
    }

    /// What the file at `path`, whose content did not read, looks like.
    /// `ended`: the reading met its end too soon.
    pub(super) fn of_content(path: &Path, ended: bool) -> Self {
        look(path, ended).unwrap_or(Self::Damaged)
    }
}

/// Enough of a file to tell a web page from text, and text from the rest.
const HEAD: u64 = 1024;

fn look(path: &Path, ended: bool) -> io::Result<ReadCause> {
    let mut file = fs::File::open(paths::for_io(path))?;
    let size = file.metadata()?.len();
    let mut head = Vec::new();
    (&mut file).take(HEAD).read_to_end(&mut head)?;
    if head.is_empty() {
        return Ok(ReadCause::Empty);
    }
    let cut = if head.starts_with(b"RIFF") {
        announces_more(&head, u32::from_le_bytes, size)
    } else if head.starts_with(b"FORM") {
        announces_more(&head, u32::from_be_bytes, size)
    } else if head.starts_with(b"ID3") {
        id3v2_end(&head).is_none_or(|end| end > size)
    } else if head.get(4..8) == Some(b"ftyp") {
        mp4_is_cut(&mut file, size)?
    } else if head.starts_with(b"fLaC") || head.starts_with(b"OggS") || asf::is_asf(&head) {
        ended
    } else {
        return Ok(of_text(&head));
    };
    Ok(if cut {
        ReadCause::CutShort
    } else {
        ReadCause::Damaged
    })
}

/// Whether a RIFF or an AIFF announces more bytes than the file has: its
/// size follows its four letters. A recorder that never knew it writes
/// 0 or `u32::MAX`, which says nothing.
fn announces_more(head: &[u8], number: fn([u8; 4]) -> u32, size: u64) -> bool {
    match head.get(4..8).and_then(|bytes| bytes.try_into().ok()) {
        Some(bytes) => {
            let announced = number(bytes);
            announced != u32::MAX && u64::from(announced) + 8 > size
        }
        None => true,
    }
}

/// Where an ID3v2 tag ends: its size, 7 bits a byte, after its header.
fn id3v2_end(head: &[u8]) -> Option<u64> {
    let size = head
        .get(6..10)?
        .iter()
        .fold(0, |size, byte| size << 7 | u64::from(byte & 0x7f));
    Some(size + 10)
}

/// Whether an atom of the MP4 goes past the end of the file.
fn mp4_is_cut(file: &mut fs::File, size: u64) -> io::Result<bool> {
    /// Atoms looked at, at most: a file has a handful.
    const ATOMS: usize = 64;
    let mut at = 0_u64;
    for _ in 0..ATOMS {
        if at == size {
            return Ok(false);
        }
        if size - at < 8 {
            return Ok(true);
        }
        file.seek(SeekFrom::Start(at))?;
        let mut number = [0; 4];
        file.read_exact(&mut number)?;
        let length = match u32::from_be_bytes(number) {
            // To the end of the file.
            0 => return Ok(false),
            // Past 4 GB: the size follows the atom's name.
            1 => {
                if size - at < 16 {
                    return Ok(true);
                }
                let mut long = [0; 8];
                file.seek(SeekFrom::Current(4))?;
                file.read_exact(&mut long)?;
                u64::from_be_bytes(long)
            }
            length => u64::from(length),
        };
        // Smaller than its own header: no atom.
        if length < 8 {
            return Ok(false);
        }
        at = at.saturating_add(length);
        if at > size {
            return Ok(true);
        }
    }
    Ok(false)
}

/// A web page, text, or bytes that are neither.
fn of_text(head: &[u8]) -> ReadCause {
    let controls = |byte: &u8| *byte < b' ' && !matches!(byte, b'\t' | b'\n' | b'\r' | 0x0c);
    if head.iter().any(controls) {
        return ReadCause::Damaged;
    }
    let lower = head.to_ascii_lowercase();
    let holds = |tag: &[u8]| lower.windows(tag.len()).any(|bytes| bytes == tag);
    if holds(b"<!doctype html") || holds(b"<html") {
        ReadCause::WebPage
    } else {
        // The last character may be cut by the end of what was read.
        match std::str::from_utf8(head) {
            Err(error) if error.error_len().is_some() => ReadCause::Damaged,
            _ => ReadCause::Text,
        }
    }
}

impl LibraryService {
    /// Sends to the recycle bin the files of `ids` that Kanade could not
    /// read, each once it is still the file it tried to read, under a
    /// library, and at fault itself (`ReadCause::disposable`). The last
    /// sending to the bin, undone as the duplicates' (`undo_trash`).
    pub fn trash_unreadable(
        &self,
        ids: &[TrackId],
        bin: &impl Bin,
    ) -> Result<TrashReport, LibraryError> {
        let _running = self.files().start(Work::Trash)?;
        let now_ms = store::now_ms();
        let roots = self.roots()?;
        let mut report = TrashReport::default();
        let mut sent = Vec::new();
        let trashed = self.trash_each(ids, &roots, bin, now_ms, &mut report, &mut sent);
        // However it ended, the files sent can be put back (KAN-83).
        let kept = self.keep_trash(now_ms, &sent);
        trashed?;
        kept?;
        Ok(report)
    }

    /// The files of `ids` to the bin, one by one, the journal written every
    /// `SAVE_EVERY` at most.
    fn trash_each(
        &self,
        ids: &[TrackId],
        roots: &[String],
        bin: &impl Bin,
        now_ms: i64,
        report: &mut TrashReport,
        sent: &mut Vec<PathBuf>,
    ) -> Result<(), LibraryError> {
        let mut saved = Instant::now();
        let mut seen = HashSet::new();
        for id in ids.iter().copied().filter(|id| seen.insert(*id)) {
            let at_fault = |status: &TrackStatus| {
                matches!(status, TrackStatus::Unreadable { cause: Some(cause), .. }
                    if cause.disposable())
            };
            match self.send_to_bin(id, at_fault, roots, bin) {
                Ok((path, size)) => {
                    sent.push(path);
                    report.trashed += 1;
                    report.freed += size;
                    if saved.elapsed() >= SAVE_EVERY {
                        self.keep_trash(now_ms, sent)?;
                        saved = Instant::now();
                    }
                    // Missing from now on, with its marks and its playlists.
                    mark_gone(&self.index().conn, id, now_ms)?;
                }
                Err(refusal) => report.refused.push(Refused { id, refusal }),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
