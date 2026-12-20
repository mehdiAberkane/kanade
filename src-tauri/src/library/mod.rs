//! The music library: the folders the user follows (libraries), their scan
//! on a thread of their own, and the tags of their audio files kept in a
//! local SQLite index, so the app does not re-read every file at each launch.

pub mod album_covers;
pub mod appearance;
pub mod asf;
pub mod backup;
pub mod bin;
pub mod cover_changes;
pub mod cover_lighten;
pub mod cover_write;
pub mod coverart;
pub mod covers;
pub mod duplicates;
pub mod exclusions;
pub mod file_job;
pub mod fingerprint;
pub mod handed;
pub mod health;
mod id3v2_year;
pub mod index;
pub mod libraries;
pub mod listenbrainz;
pub mod listens;
pub mod listing;
pub mod lookup;
pub mod loudness;
pub mod m3u;
pub mod marks;
pub mod mix;
pub mod musicbrainz;
pub mod names;
pub mod naming;
pub mod ongaku;
pub mod passing;
pub mod paths;
pub mod phone;
pub mod playback;
pub mod playlist_folder;
pub mod playlists;
pub mod rating;
mod readers;
pub mod rules;
pub mod scan;
pub mod scanner;
pub mod send;
pub mod service;
pub mod sound;
pub mod tag_changes;
pub mod tag_journal;
pub mod tag_write;
pub mod tidy;
pub mod tidy_changes;
pub mod tidy_journal;
pub mod track;
pub mod unreadable;
mod updating;
pub mod watcher;
pub mod whole_file;

pub use appearance::{Appearance, Neon};
pub use covers::{CoverSize, CoverSource};
pub use exclusions::{Excluded, Exclusions};
pub use index::{Index, IndexedTrack, TrackId, TrackStatus};
pub use libraries::{LastScan, Library, LibraryId, ScanOutcome, Settings, TooBroad};
pub use listing::{AlbumView, RevealTarget, TrackRow, TrackView};
pub use marks::Mark;
pub use scan::{
    KEEP_GONE_MS, LibraryError, ScanControl, ScanError, ScanProgress, ScanReport, scan_folder,
};
pub use scanner::{ScanEvents, ScanQueue, ScanState, Scanner, WatchUpdate};
pub use service::{DropReport, LibraryService, LibraryView, ScanErrors};
pub use track::{FileStamp, Track, is_audio_file, read_track};
pub use watcher::{Timing, WatchSink, WatchState, Watcher};
