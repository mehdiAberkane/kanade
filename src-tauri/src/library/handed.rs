//! Files Windows handed to Kanade (KAN-74): dropped on the window, or given
//! at launch by the Explorer's « Ouvrir ». Kanade finds their tracks: the
//! file of a library is its track of the index, whose favourite, rating
//! and listens go on; another is read in passing (passing.rs). A folder
//! gives its audio files, in the order of their names, links not followed,
//! as a scan walks.

use std::cmp::Ordering;
use std::path::{Path, PathBuf};

use walkdir::{DirEntry, WalkDir};

use super::index::{TrackId, TrackStatus};
use super::paths;
use super::service::LibraryService;
use super::track;

/// Audio files taken from what is handed at once: an album, a discography,
/// not a whole disk.
pub const MAX_FILES: usize = 10_000;

/// The tracks of the files handed, in their order.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Found {
    /// Each audio file, and its track: of the index, or played in passing.
    pub tracks: Vec<(PathBuf, TrackId)>,
    /// Audio files out of every library, when none is to be played in
    /// passing (a playlist holds tracks of the index only).
    pub outside: usize,
    /// What is neither an audio file nor a folder, or no longer there.
    pub ignored: usize,
}

impl Found {
    pub fn ids(&self) -> Vec<TrackId> {
        self.tracks.iter().map(|(_, id)| *id).collect()
    }
}

impl LibraryService {
    /// The tracks of `paths`, files and folders. Out of every library, a
    /// file is read in passing when `passing`, else counted `outside`.
    pub fn find_handed(&self, paths: &[PathBuf], passing: bool) -> Found {
        let mut found = Found::default();
        for file in audio_files(paths, &mut found.ignored) {
            match self.indexed(&file) {
                Some(id) => found.tracks.push((file, id)),
                None if !passing => found.outside += 1,
                None => match self.passing().add(&file) {
                    Some(id) => found.tracks.push((file, id)),
                    None => found.ignored += 1,
                },
            }
        }
        found
    }

    /// The track of the index at `file`. One the index thinks gone is not
    /// taken: its file came back since the last scan, which will find it.
    fn indexed(&self, file: &Path) -> Option<TrackId> {
        let found = self.index().track_by_path(file.to_str()?).ok()??;
        (!matches!(found.status, TrackStatus::Missing { .. })).then_some(found.id)
    }
}

/// The audio files of `paths`, as the index writes paths (`normalize_root`:
/// real case, no `\\?\`): a file as it is, a folder's in the order of
/// their names, `MAX_FILES` in all. What is neither is `ignored`.
fn audio_files(paths: &[PathBuf], ignored: &mut usize) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for path in paths {
        let Ok(real) = paths::normalize_root(path) else {
            *ignored += 1;
            continue;
        };
        if real.is_dir() {
            let walked = WalkDir::new(&real)
                .follow_links(false)
                .sort_by(by_name)
                .into_iter()
                .filter_map(Result::ok)
                .filter(|entry| entry.file_type().is_file() && track::is_audio_file(entry.path()))
                .map(DirEntry::into_path);
            files.extend(walked.take(MAX_FILES.saturating_sub(files.len())));
        } else if real.is_file() && track::is_audio_file(&real) {
            if files.len() < MAX_FILES {
                files.push(real);
            }
        } else {
            *ignored += 1;
        }
    }
    files
}

/// « 2 - Titre » before « 10 - Titre », whatever the case: the order of
/// the Explorer, near enough.
fn by_name(a: &DirEntry, b: &DirEntry) -> Ordering {
    let key = |entry: &DirEntry| entry.file_name().to_string_lossy().to_lowercase();
    natural(&key(a), &key(b))
}

/// Compares runs of digits as numbers, the rest as text.
fn natural(a: &str, b: &str) -> Ordering {
    let (mut a, mut b) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (a.peek().copied(), b.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let number = |chars: &mut std::iter::Peekable<std::str::Chars<'_>>| {
                    let mut digits = String::new();
                    while let Some(d) = chars.next_if(char::is_ascii_digit) {
                        digits.push(d);
                    }
                    digits
                };
                let (x, y) = (number(&mut a), number(&mut b));
                let (x, y) = (x.trim_start_matches('0'), y.trim_start_matches('0'));
                match x.len().cmp(&y.len()).then_with(|| x.cmp(y)) {
                    Ordering::Equal => {}
                    other => return other,
                }
            }
            (Some(x), Some(y)) => {
                if x != y {
                    return x.cmp(&y);
                }
                a.next();
                b.next();
            }
        }
    }
}

#[cfg(test)]
mod tests;
