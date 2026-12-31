//! What an edit took from the playlists, kept a while for « Annuler »
//! (KAN-176): a playlist or a folder deleted, tracks taken out of a
//! playlist. Kept in memory only, under a number the edit's answer gives:
//! the interface undoes it by that number, and sends nothing back of what
//! the playlist held.

use std::collections::{HashMap, HashSet, VecDeque};

use super::{FolderId, PlaylistId, TrackId};

/// The edits that can be undone, the last ones.
pub(super) const KEPT: usize = 10;

/// What an edit took.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Taken {
    /// A playlist, as its row kept it, and the tracks it held by hand.
    Playlist {
        id: PlaylistId,
        name: String,
        folder: Option<FolderId>,
        rule: Option<String>,
        changed_ms: i64,
        tracks: Vec<TrackId>,
    },
    /// The tracks `gone` of a playlist that held `before`.
    Tracks {
        id: PlaylistId,
        before: Vec<TrackId>,
        gone: HashSet<TrackId>,
    },
    /// A folder, and the playlists that were in it.
    Folder {
        id: FolderId,
        name: String,
        playlists: Vec<PlaylistId>,
    },
}

/// The last edits that took something, the newest at the end.
#[derive(Debug, Default)]
pub struct Undos {
    last: u64,
    kept: VecDeque<(u64, Taken)>,
}

impl Undos {
    /// Keeps what an edit took; its number, for « Annuler ».
    pub(super) fn keep(&mut self, taken: Taken) -> u64 {
        self.last += 1;
        if self.kept.len() == KEPT {
            self.kept.pop_front();
        }
        self.kept.push_back((self.last, taken));
        self.last
    }

    pub(super) fn get(&self, undo: u64) -> Option<&Taken> {
        self.kept.iter().find(|(n, _)| *n == undo).map(|(_, t)| t)
    }

    /// Undone: not twice.
    pub(super) fn forget(&mut self, undo: u64) {
        self.kept.retain(|(n, _)| *n != undo);
    }
}

/// `list` with the tracks `gone` from `before` back, each after the track
/// it followed there that `list` still holds: a playlist reordered or added
/// to since keeps what was done to it.
pub(super) fn put_back(
    list: &[TrackId],
    before: &[TrackId],
    gone: &HashSet<TrackId>,
) -> Vec<TrackId> {
    let held: HashSet<TrackId> = list.iter().copied().collect();
    let mut following: HashMap<Option<TrackId>, Vec<TrackId>> = HashMap::new();
    let mut after = None;
    for track in before {
        if held.contains(track) {
            after = Some(*track);
        } else if gone.contains(track) {
            following.entry(after).or_default().push(*track);
        }
    }
    let mut whole = following.remove(&None).unwrap_or_default();
    for track in list {
        whole.push(*track);
        whole.extend(following.remove(&Some(*track)).unwrap_or_default());
    }
    whole
}
