//! Files played in passing (KAN-74): opened from Windows' Explorer, or
//! dropped on the player, out of every library. They never enter the
//! index: read on the fly (track.rs), kept in memory for this launch only.
//! The player names each by an identifier of its own, below zero, which no
//! track of the index ever has (SQLite gives them from 1): neither
//! favourite, rating nor listen, and gone from the queue at the next launch
//! (`audio::Library::recall`).

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use super::covers::CoverSource;
use super::index::TrackId;
use super::paths;
use super::track::{self, FileStamp, Track};
use crate::audio::{self, Playable, Skip};

/// Files played in passing during one launch, at most: far more than anyone
/// drops, and the span of identifiers a launch takes.
const PER_LAUNCH: i64 = 100_000;

/// The tracks played in passing since Kanade started.
pub struct Passing {
    /// The span of this launch's identifiers, from the clock: no two
    /// launches give the same identifier to two files, and the covers'
    /// cache names a track by it (covers.rs).
    base: i64,
    read: Mutex<Read>,
}

#[derive(Default)]
struct Read {
    tracks: Vec<Track>,
    /// Where each file is in `tracks`, by its path as Windows compares it.
    at: HashMap<String, usize>,
}

impl Passing {
    pub fn new(now_ms: i64) -> Self {
        Self {
            base: (now_ms / 1000).max(0).saturating_mul(PER_LAUNCH),
            read: Mutex::default(),
        }
    }

    /// Whether `id` names a track played in passing, not one of the index.
    pub const fn is_passing(id: TrackId) -> bool {
        id.0 < 0
    }

    fn lock(&self) -> MutexGuard<'_, Read> {
        self.read.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn id(&self, at: usize) -> TrackId {
        TrackId(-(self.base + i64::try_from(at).unwrap_or(PER_LAUNCH) + 1))
    }

    fn track(&self, id: TrackId) -> Option<Track> {
        // The interface's identifier: `i64::MIN` has no opposite (KAN-84).
        let at = id.0.checked_neg()?.checked_sub(self.base)?.checked_sub(1)?;
        let at = usize::try_from(at).ok()?;
        self.lock().tracks.get(at).cloned()
    }

    /// The audio file `path`, read now, as a track in passing: the same
    /// identifier as before when it already was one, its tags read again.
    /// None when it is not an audio file, or past what a launch holds.
    pub fn add(&self, path: &Path) -> Option<TrackId> {
        let track = read(path)?;
        let key = paths::compare_key(&track.path);
        let mut read = self.lock();
        if let Some(&at) = read.at.get(&key) {
            read.tracks[at] = track;
            return Some(self.id(at));
        }
        let at = read.tracks.len();
        if i64::try_from(at).unwrap_or(PER_LAUNCH) >= PER_LAUNCH {
            return None;
        }
        read.tracks.push(track);
        read.at.insert(key, at);
        Some(self.id(at))
    }

    /// The file of a track played in passing.
    pub fn path(&self, id: TrackId) -> Option<PathBuf> {
        self.track(id).map(|track| PathBuf::from(track.path))
    }

    /// A track played in passing, as the player needs it; none when no
    /// file of this launch has this identifier.
    pub fn playable(&self, id: TrackId) -> Option<Playable> {
        let track = self.track(id)?;
        let path = PathBuf::from(&track.path);
        let skip = if !fs::metadata(paths::for_io(&path)).is_ok_and(|m| m.is_file()) {
            Some(Skip::Gone)
        } else if audio::reads(&track.format) {
            None
        } else {
            Some(Skip::Format)
        };
        let details = &track.details;
        let gain = audio::gain::Tags::read(
            details.replay_gain_track.as_deref(),
            details.replay_gain_track_peak.as_deref(),
            details.replay_gain_album.as_deref(),
            details.replay_gain_album_peak.as_deref(),
        );
        let album_key = audio::gain::album_key(
            track.album.as_deref(),
            track.album_artist.as_deref().or(track.artist.as_deref()),
        );
        Some(Playable {
            title: track.display_title(),
            artist: track.artist_text(),
            path,
            id,
            album: track.album,
            duration_ms: track.duration_ms,
            has_cover: track.has_cover,
            skip,
            unreadable: false,
            gain,
            album_key,
            disc: track.disc_number,
            number: track.track_number,
        })
    }

    /// What the covers need of a track played in passing (covers.rs).
    pub fn cover_source(&self, id: TrackId) -> Option<CoverSource> {
        let track = self.track(id)?;
        Some(CoverSource {
            id: id.0,
            present: fs::metadata(paths::for_io(Path::new(&track.path))).is_ok_and(|m| m.is_file()),
            path: track.path,
            modified_ms: track.stamp.modified_ms,
            has_cover: track.has_cover,
            hash: track.details.cover.map(|c| c.hash),
        })
    }
}

/// The audio file `path`, read as a scan reads it. A file kept online only
/// (OneDrive) is not read, which would download it: its name and format
/// only. One whose tags do not read is still played: the decoder says.
fn read(path: &Path) -> Option<Track> {
    if !track::is_audio_file(path) {
        return None;
    }
    let metadata = fs::metadata(paths::for_io(path))
        .ok()
        .filter(fs::Metadata::is_file)?;
    let stamp = FileStamp::of(&metadata);
    let text = path.to_str()?.to_owned();
    if paths::is_online_only(&metadata) {
        return Some(bare(text, stamp));
    }
    Some(track::read_track(path, stamp).unwrap_or_else(|_| bare(text, stamp)))
}

/// A file not read: named after its extension as the player names formats
/// (the installer's associations, KAN-74, are checked with it).
pub(crate) fn bare(path: String, stamp: FileStamp) -> Track {
    let mut track = Track::bare(path, stamp);
    let format = match track.format.as_str() {
        "M4A" | "M4B" | "MP4" => "MP4",
        "OGG" | "OGA" => "Ogg Vorbis",
        "OPUS" => "Opus",
        "AIF" => "AIFF",
        other => other,
    };
    track.format = format.to_owned();
    track
}

#[cfg(test)]
mod tests;
