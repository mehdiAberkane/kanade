//! The queue of the built-in player (KAN-8): the tracks to play, by their
//! stable id, the one playing, and the order they play in. Shuffled, every
//! track plays once before any plays again. Pure logic: the engine asks it
//! what comes next.

use serde::{Deserialize, Serialize};

use crate::library::TrackId;

/// What happens at the end of a track.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Repeat {
    /// The queue plays once.
    #[default]
    Off,
    /// The queue starts again (shuffled anew).
    All,
    /// The track plays again; « suivant » still goes on.
    One,
}

/// A small random source (xorshift): shuffling a queue, or drawing a mix
/// (KAN-95), needs no more.
#[derive(Debug, Clone)]
pub struct Shuffler(u64);

impl Shuffler {
    pub fn new(seed: u64) -> Self {
        Self(seed | 1)
    }

    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        // n is a queue's length: far below u64::MAX.
        usize::try_from(self.0 % u64::try_from(n).unwrap_or(u64::MAX)).unwrap_or(0)
    }

    /// Fisher–Yates.
    pub fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            items.swap(i, self.below(i + 1));
        }
    }
}

/// Where the track playing is in a queue's play order (KAN-87): kept as
/// often as the position in the track, where the queue itself is kept only
/// when it changes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Place {
    pub at: Option<usize>,
}

/// Rows taken out of a queue (`Queue::take`), to be put back where they were
/// (KAN-175).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Taken {
    /// The tracks and their places in the queue, in its order.
    tracks: Vec<(usize, TrackId)>,
    /// Their places in the play order, in that order, each with which of
    /// `tracks` it is.
    order: Vec<(usize, usize)>,
    /// Which of them was playing.
    current: Option<usize>,
}

impl Taken {
    pub fn is_empty(&self) -> bool {
        self.tracks.is_empty()
    }

    /// Whether the track playing was one of them.
    pub fn had_current(&self) -> bool {
        self.current.is_some()
    }
}

/// `present` with each of `back` at the place it had, or after the others.
fn merged<T>(present: impl Iterator<Item = T>, back: impl Iterator<Item = (usize, T)>) -> Vec<T> {
    let mut back = back.peekable();
    let mut all = Vec::new();
    for item in present {
        while let Some((_, returned)) = back.next_if(|(place, _)| *place <= all.len()) {
            all.push(returned);
        }
        all.push(item);
    }
    all.extend(back.map(|(_, item)| item));
    all
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Queue {
    /// The tracks, in the order the queue shows them.
    tracks: Vec<TrackId>,
    /// The order they play in: positions in `tracks`.
    order: Vec<usize>,
    /// Where in `order` the track playing is.
    at: Option<usize>,
    shuffle: bool,
}

impl Queue {
    pub fn tracks(&self) -> &[TrackId] {
        &self.tracks
    }

    pub fn shuffled(&self) -> bool {
        self.shuffle
    }

    /// The track playing (or paused), if any.
    pub fn current(&self) -> Option<TrackId> {
        self.at.map(|at| self.tracks[self.order[at]])
    }

    /// Where the track playing is in `tracks()`.
    pub fn position(&self) -> Option<usize> {
        self.at.map(|at| self.order[at])
    }

    /// Where the track playing is in the play order.
    pub fn place(&self) -> Place {
        Place { at: self.at }
    }

    /// The queue with the track at `place` playing, if it has one there.
    #[must_use]
    pub fn at_place(mut self, place: Place) -> Self {
        if place.at.is_none_or(|at| at < self.order.len()) {
            self.at = place.at;
        }
        self
    }

    /// Whether the track playing is the last of the play order: once it
    /// ends, a queue shuffled and repeated is shuffled anew.
    pub fn at_last(&self) -> bool {
        self.at.is_some_and(|at| at + 1 == self.order.len())
    }

    /// How many tracks play after the one playing, until the queue ends.
    pub fn left(&self) -> usize {
        self.at.map_or(0, |at| self.order.len() - at - 1)
    }

    /// The track that plays last.
    pub fn last(&self) -> Option<TrackId> {
        self.order.last().map(|&p| self.tracks[p])
    }

    /// A queue read back from the settings that does not hold together
    /// (another version, a hand edit): empty instead.
    pub fn checked(self) -> Self {
        let n = self.tracks.len();
        let mut seen = vec![false; n];
        let whole = self.order.len() == n
            && self
                .order
                .iter()
                .all(|&p| p < n && !std::mem::replace(&mut seen[p], true))
            && self.at.is_none_or(|at| at < n);
        if whole { self } else { Self::default() }
    }

    /// `ids` instead of the queue, `start` the one to play. Shuffled, it
    /// plays first and the others follow in a random order.
    pub fn replace(&mut self, ids: Vec<TrackId>, start: usize, rng: &mut Shuffler) {
        self.tracks = ids;
        self.at = (start < self.tracks.len()).then_some(0);
        self.reorder(start, rng);
    }

    /// The play order anew: `first` first, the rest in order or shuffled.
    fn reorder(&mut self, first: usize, rng: &mut Shuffler) {
        let n = self.tracks.len();
        if self.shuffle && first < n {
            let mut rest: Vec<usize> = (0..n).filter(|&p| p != first).collect();
            rng.shuffle(&mut rest);
            self.order = std::iter::once(first).chain(rest).collect();
            self.at = self.at.map(|_| 0);
        } else {
            self.order = (0..n).collect();
            self.at = self.at.map(|_| first);
        }
    }

    /// Shuffles the queue from the track playing on, or puts it back in order.
    pub fn set_shuffle(&mut self, shuffle: bool, rng: &mut Shuffler) {
        self.shuffle = shuffle;
        let first = self.position().unwrap_or(0);
        self.reorder(first, rng);
    }

    /// `ids` right after the track playing: they play next, in this order.
    pub fn play_next(&mut self, ids: &[TrackId]) {
        let Some(at) = self.at else {
            self.append(ids);
            return;
        };
        let insert = self.order[at] + 1;
        let added = ids.len();
        self.tracks.splice(insert..insert, ids.iter().copied());
        for p in &mut self.order {
            if *p >= insert {
                *p += added;
            }
        }
        self.order.splice(at + 1..at + 1, insert..insert + added);
    }

    /// The first track becomes current when none is: a queue made by adding to
    /// it, or whose last track was taken out while it played. Whether it did.
    pub fn begin(&mut self) -> bool {
        let begins = self.at.is_none() && !self.order.is_empty();
        if begins {
            self.at = Some(0);
        }
        begins
    }

    /// `ids` at the end: they play last.
    pub fn append(&mut self, ids: &[TrackId]) {
        let start = self.tracks.len();
        self.tracks.extend_from_slice(ids);
        self.order.extend(start..self.tracks.len());
    }

    /// Takes out the rows `gone` says. When the track playing is one of them,
    /// the first one left after it, in the play order, becomes current: none
    /// at the end.
    pub fn take(&mut self, gone: impl Fn(usize) -> bool) -> Taken {
        let mut taken = Taken::default();
        let mut kept = Vec::new();
        // Where each row goes: among those kept, or those taken.
        let mut went = Vec::with_capacity(self.tracks.len());
        for (place, &id) in self.tracks.iter().enumerate() {
            went.push(if gone(place) {
                taken.tracks.push((place, id));
                Err(taken.tracks.len() - 1)
            } else {
                kept.push(id);
                Ok(kept.len() - 1)
            });
        }
        let mut order = Vec::with_capacity(kept.len());
        let mut at = None;
        for (index, &place) in self.order.iter().enumerate() {
            match went[place] {
                Ok(place) => {
                    if at.is_none() && self.at.is_some_and(|at| index >= at) {
                        at = Some(order.len());
                    }
                    order.push(place);
                }
                Err(which) => {
                    if self.at == Some(index) {
                        taken.current = Some(which);
                    }
                    taken.order.push((index, which));
                }
            }
        }
        self.tracks = kept;
        self.order = order;
        self.at = at;
        taken
    }

    /// Puts rows taken out back where they were, whatever the queue became
    /// since. The track playing stays; with none, the one of them that was
    /// playing becomes current again, and true.
    pub fn put_back(&mut self, taken: &Taken) -> bool {
        let rows = merged(
            (0..self.tracks.len()).map(Ok),
            taken
                .tracks
                .iter()
                .enumerate()
                .map(|(which, (place, _))| (*place, Err(which))),
        );
        // Where each row is now: those that were there, and those back.
        let mut here = vec![0; self.tracks.len()];
        let mut back = vec![0; taken.tracks.len()];
        for (place, row) in rows.iter().enumerate() {
            match *row {
                Ok(before) => here[before] = place,
                Err(which) => back[which] = place,
            }
        }
        let current = self.position().map(|place| here[place]);
        let returned = taken.current.filter(|_| current.is_none());
        self.tracks = rows
            .into_iter()
            .map(|row| match row {
                Ok(before) => self.tracks[before],
                Err(which) => taken.tracks[which].1,
            })
            .collect();
        self.order = if self.shuffle {
            merged(
                self.order.iter().map(|&place| here[place]),
                taken
                    .order
                    .iter()
                    .map(|&(index, which)| (index, back[which])),
            )
        } else {
            (0..self.tracks.len()).collect()
        };
        self.at = current
            .or(returned.map(|which| back[which]))
            .and_then(|current| self.order.iter().position(|&place| place == current));
        returned.is_some()
    }

    /// Moves `rows` together, in their order, before the row at `before`
    /// (past the last one: at the end). The play order follows when not
    /// shuffled.
    pub fn move_rows(&mut self, rows: &[usize], before: usize) {
        let n = self.tracks.len();
        let mut chosen = vec![false; n];
        for &row in rows.iter().filter(|&&row| row < n) {
            chosen[row] = true;
        }
        let moving = |place: &usize| chosen[*place];
        let stay = |place: &usize| !chosen[*place];
        // The place each row had, in the new order.
        let places: Vec<usize> = (0..before.min(n))
            .filter(stay)
            .chain((0..n).filter(moving))
            .chain((before.min(n)..n).filter(stay))
            .collect();
        let mut now = vec![0; n];
        for (place, &had) in places.iter().enumerate() {
            now[had] = place;
        }
        let current = self.position();
        self.tracks = places.iter().map(|&had| self.tracks[had]).collect();
        if self.shuffle {
            for place in &mut self.order {
                *place = now[*place];
            }
        } else {
            self.at = current.map(|had| now[had]);
        }
    }

    /// Keeps the tracks `keep` says, in their order; true when the one
    /// playing left (the one after it plays instead).
    pub fn retain(&mut self, keep: impl Fn(TrackId) -> bool) -> bool {
        let gone: Vec<bool> = self.tracks.iter().map(|&id| !keep(id)).collect();
        self.take(|place| gone[place]).had_current()
    }

    /// The track at `position` becomes the one playing.
    pub fn jump(&mut self, position: usize) -> Option<TrackId> {
        self.at = Some(self.order.iter().position(|&p| p == position)?);
        self.current()
    }

    /// What plays once the current track ends, without moving: for the
    /// next track to follow it without a gap. None when it is not known yet
    /// (the queue reshuffled at its end).
    pub fn upcoming(&self, repeat: Repeat) -> Option<TrackId> {
        let at = self.at?;
        match repeat {
            Repeat::One => self.current(),
            _ if at + 1 < self.order.len() => Some(self.tracks[self.order[at + 1]]),
            Repeat::All if !self.shuffle => self.tracks.first().copied(),
            _ => None,
        }
    }

    /// The tracks that play after the current one, `count` at most, in the
    /// order they play: shuffled, not the queue's (« Ensuite », KAN-71).
    /// Each with its place in the queue, to go to it (KAN-175). In order and
    /// repeated, the queue's start follows its end; shuffled, the next round
    /// is not known before it starts.
    pub fn coming(&self, count: usize, repeat: Repeat) -> Vec<(usize, TrackId)> {
        let Some(at) = self.at else {
            return Vec::new();
        };
        let again = if repeat == Repeat::All && !self.shuffle {
            at
        } else {
            0
        };
        self.order[at + 1..]
            .iter()
            .chain(&self.order[..again])
            .take(count)
            .map(|&p| (p, self.tracks[p]))
            .collect()
    }

    /// The tracks played just before and just after the current one, or the
    /// `upcoming` one, in the play order: whether an album plays in order
    /// (KAN-63).
    pub fn around(&self, upcoming: bool, repeat: Repeat) -> [Option<TrackId>; 2] {
        let Some(at) = self.at else {
            return [None, None];
        };
        let at = if !upcoming || repeat == Repeat::One {
            at
        } else if at + 1 < self.order.len() {
            at + 1
        } else if repeat == Repeat::All && !self.shuffle {
            0
        } else {
            return [None, None];
        };
        let get = |i: usize| self.order.get(i).map(|&p| self.tracks[p]);
        [at.checked_sub(1).and_then(get), get(at + 1)]
    }

    /// Goes on to the next track: at the end of one (`by_user` false), or on
    /// « suivant ». None at the end of the queue, which then stays on its
    /// last track.
    pub fn advance(
        &mut self,
        repeat: Repeat,
        by_user: bool,
        rng: &mut Shuffler,
    ) -> Option<TrackId> {
        let at = self.at?;
        if repeat == Repeat::One && !by_user {
            return self.current();
        }
        if at + 1 < self.order.len() {
            self.at = Some(at + 1);
        } else if repeat == Repeat::Off {
            return None;
        } else {
            // Round again: shuffled anew, without the last one first.
            if self.shuffle {
                let last = self.order[at];
                let mut rest: Vec<usize> = (0..self.tracks.len()).filter(|&p| p != last).collect();
                rng.shuffle(&mut rest);
                rest.push(last);
                self.order = rest;
            }
            self.at = Some(0);
        }
        self.current()
    }

    /// Whether `back` goes to another track.
    pub fn has_before(&self, repeat: Repeat) -> bool {
        self.at
            .is_some_and(|at| at > 0 || (repeat == Repeat::All && self.order.len() > 1))
    }

    /// Back one track; at the first, the last one when the queue repeats,
    /// else the first again.
    pub fn back(&mut self, repeat: Repeat) -> Option<TrackId> {
        let at = self.at?;
        self.at = Some(if at > 0 {
            at - 1
        } else if repeat == Repeat::All {
            self.order.len() - 1
        } else {
            0
        });
        self.current()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(n: i64) -> Vec<TrackId> {
        (1..=n).map(TrackId).collect()
    }

    fn queue(n: i64, start: usize) -> Queue {
        let mut q = Queue::default();
        q.replace(ids(n), start, &mut Shuffler::new(7));
        q
    }

    /// The tracks in the order they play, from the current one.
    fn plays(q: &mut Queue, repeat: Repeat, count: usize) -> Vec<i64> {
        let mut rng = Shuffler::new(3);
        let mut out = vec![q.current().unwrap().0];
        for _ in 1..count {
            match q.advance(repeat, false, &mut rng) {
                Some(id) => out.push(id.0),
                None => break,
            }
        }
        out
    }

    #[test]
    fn plays_from_the_track_chosen_to_the_end_or_round_again() {
        let mut q = queue(4, 1);
        assert_eq!(q.current(), Some(TrackId(2)));
        assert_eq!(q.upcoming(Repeat::Off), Some(TrackId(3)));
        assert_eq!(plays(&mut q, Repeat::Off, 10), [2, 3, 4]);
        // The end: it stays on the last one.
        assert_eq!(q.current(), Some(TrackId(4)));
        assert_eq!(q.upcoming(Repeat::Off), None);
        assert_eq!(q.upcoming(Repeat::All), Some(TrackId(1)));
        assert_eq!(plays(&mut q, Repeat::All, 3), [4, 1, 2]);
        // One track again, unless « suivant ».
        assert_eq!(plays(&mut q, Repeat::One, 3), [2, 2, 2]);
        assert_eq!(q.upcoming(Repeat::One), Some(TrackId(2)));
        let mut rng = Shuffler::new(1);
        assert_eq!(q.advance(Repeat::One, true, &mut rng), Some(TrackId(3)));
        assert_eq!(q.back(Repeat::Off), Some(TrackId(2)));
        q.jump(0);
        assert_eq!(q.back(Repeat::Off), Some(TrackId(1)));
        assert_eq!(q.back(Repeat::All), Some(TrackId(4)));
        assert_eq!(q.jump(9), None);
    }

    #[test]
    fn shuffled_every_track_plays_once_before_any_again() {
        let mut q = queue(10, 3);
        let mut rng = Shuffler::new(42);
        q.set_shuffle(true, &mut rng);
        assert!(q.shuffled());
        assert_eq!(q.current(), Some(TrackId(4)));
        let round = plays(&mut q, Repeat::All, 10);
        let mut sorted = round.clone();
        sorted.sort_unstable();
        assert_eq!(sorted, (1..=10).collect::<Vec<_>>());
        assert_ne!(round, [4, 5, 6, 7, 8, 9, 10, 1, 2, 3]);
        // Not known before the round ends, then a new round of all.
        assert_eq!(q.upcoming(Repeat::All), None);
        let last = q.current().unwrap();
        let next = plays(&mut q, Repeat::All, 11);
        assert_ne!(next[1], last.0, "the last one does not start the round");
        let mut again = next[1..].to_vec();
        again.sort_unstable();
        assert_eq!(again, (1..=10).collect::<Vec<_>>());
        // Back in order, from the track playing.
        let playing = q.position().unwrap();
        q.set_shuffle(false, &mut rng);
        assert_eq!(q.position(), Some(playing));
        assert_eq!(
            q.upcoming(Repeat::Off),
            q.tracks().get(playing + 1).copied()
        );
    }

    #[test]
    fn tells_what_plays_next_in_the_order_it_plays() {
        let ids = |coming: Vec<(usize, TrackId)>| {
            coming.into_iter().map(|(_, id)| id.0).collect::<Vec<_>>()
        };
        let q = queue(5, 1);
        assert_eq!(q.coming(1, Repeat::Off), [(2, TrackId(3))]);
        assert_eq!(ids(q.coming(2, Repeat::Off)), [3, 4]);
        assert_eq!(ids(q.coming(9, Repeat::Off)), [3, 4, 5]);
        // Repeated: the queue's start after its end, the current one aside.
        assert_eq!(ids(q.coming(9, Repeat::All)), [3, 4, 5, 1]);
        // One by one: « Suivant » still goes on to them.
        assert_eq!(ids(q.coming(9, Repeat::One)), [3, 4, 5]);
        assert_eq!(Queue::default().coming(3, Repeat::All), []);

        // Shuffled: the tracks « Suivant » brings, not the queue's.
        let mut q = queue(10, 3);
        q.set_shuffle(true, &mut Shuffler::new(42));
        let coming = ids(q.coming(20, Repeat::All));
        assert_ne!(coming, [5, 6, 7, 8, 9, 10, 1, 2, 3]);
        let round = plays(&mut q.clone(), Repeat::All, 10);
        assert_eq!(coming, round[1..]);
        // Further on, the rest of the round only.
        q.advance(Repeat::All, true, &mut Shuffler::new(1));
        assert_eq!(ids(q.coming(3, Repeat::All)), round[2..5]);
    }

    #[test]
    fn adds_tracks_to_play_next_or_last() {
        let mut q = queue(3, 0);
        q.play_next(&[TrackId(8), TrackId(9)]);
        q.append(&[TrackId(7)]);
        assert_eq!(q.tracks(), &[1, 8, 9, 2, 3, 7].map(TrackId));
        assert_eq!(plays(&mut q, Repeat::Off, 10), [1, 8, 9, 2, 3, 7]);

        // Shuffled: still next, then the rest of the round.
        let mut q = queue(4, 0);
        q.set_shuffle(true, &mut Shuffler::new(5));
        q.play_next(&[TrackId(9)]);
        assert_eq!(q.upcoming(Repeat::Off), Some(TrackId(9)));

        // Nothing playing: added at the end, nothing current.
        let mut empty = Queue::default();
        empty.play_next(&[TrackId(1)]);
        assert_eq!((empty.tracks(), empty.current()), (&[TrackId(1)][..], None));
        assert_eq!(
            empty.advance(Repeat::All, true, &mut Shuffler::new(1)),
            None
        );
        assert_eq!(empty.back(Repeat::All), None);
        assert_eq!(empty.upcoming(Repeat::All), None);
        // Until it begins, at its first one; once only.
        assert!(empty.begin());
        assert_eq!(empty.current(), Some(TrackId(1)));
        assert!(!empty.begin());
        empty.replace(vec![], 0, &mut Shuffler::new(1));
        assert!(!empty.begin());
        assert_eq!(empty.current(), None);
    }

    #[test]
    fn removes_and_moves_tracks_the_current_one_followed() {
        let mut q = queue(5, 2);
        // Before the current one: it stays current.
        assert!(!q.take(|place| place == 0).had_current());
        assert_eq!(q.current(), Some(TrackId(3)));
        // The current one: the next becomes current.
        assert!(q.take(|place| place == 1).had_current());
        assert_eq!(q.current(), Some(TrackId(4)));
        assert!(q.take(|place| place == 9).is_empty());
        // The last one, current: none left after it.
        q.jump(2);
        assert!(q.take(|place| place == 2).had_current());
        assert_eq!(q.current(), None);
        assert_eq!(q.tracks(), &[TrackId(2), TrackId(4)]);

        let mut q = queue(5, 1);
        q.move_rows(&[1], 5);
        assert_eq!(q.tracks(), &[1, 3, 4, 5, 2].map(TrackId));
        assert_eq!(q.current(), Some(TrackId(2)));
        assert_eq!(q.upcoming(Repeat::Off), None);
        q.move_rows(&[4], 0);
        assert_eq!(q.tracks(), &[2, 1, 3, 4, 5].map(TrackId));
        assert_eq!(q.upcoming(Repeat::Off), Some(TrackId(1)));
        // Where it is already, or a row the queue has not.
        q.move_rows(&[0], 1);
        q.move_rows(&[9], 0);
        assert_eq!(q.tracks(), &[2, 1, 3, 4, 5].map(TrackId));
        assert_eq!(q.position(), Some(0));
        // Several, together and in their order, the current one with them.
        q.move_rows(&[4, 0], 3);
        assert_eq!(q.tracks(), &[1, 3, 2, 5, 4].map(TrackId));
        assert_eq!(q.position(), Some(2));
        // Past the end: at the end.
        q.move_rows(&[0, 2], 99);
        assert_eq!(q.tracks(), &[3, 5, 4, 1, 2].map(TrackId));

        // Shuffled: the play order keeps the same tracks.
        let mut q = queue(5, 0);
        q.set_shuffle(true, &mut Shuffler::new(9));
        let before = plays(&mut q.clone(), Repeat::Off, 5);
        q.move_rows(&[4, 2], 1);
        assert_eq!(q.tracks(), &[1, 3, 5, 2, 4].map(TrackId));
        assert_eq!(plays(&mut q, Repeat::Off, 5), before);
    }

    /// KAN-175: rows taken out come back where they were, in the queue and
    /// in the order they play.
    #[test]
    fn rows_taken_out_come_back_where_they_were() {
        for shuffled in [false, true] {
            let mut q = queue(8, 2);
            q.set_shuffle(shuffled, &mut Shuffler::new(5));
            let whole = q.clone();
            // The current one, one before it, and the last one.
            let taken = q.take(|place| [0, 2, 7].contains(&place));
            assert_eq!(q.tracks(), &[2, 4, 5, 6, 7].map(TrackId));
            let next = q.current().unwrap();
            assert_eq!(
                Some(next),
                whole
                    .coming(9, Repeat::Off)
                    .iter()
                    .map(|&(_, id)| id)
                    .find(|id| ![1, 8].contains(&id.0))
            );
            // Another plays now: it goes on.
            assert!(!q.put_back(&taken));
            assert_eq!(q.tracks(), whole.tracks());
            assert_eq!(q.order, whole.order);
            assert_eq!(q.current(), Some(next));

            // All of them: the one that played is current again.
            let mut q = whole.clone();
            let taken = q.take(|_| true);
            assert_eq!((q.tracks().len(), q.current()), (0, None));
            assert!(q.put_back(&taken));
            assert_eq!(q, whole);

            // The queue changed since: still in it, each once.
            let mut q = whole;
            let taken = q.take(|place| place >= 6);
            q.append(&[TrackId(20)]);
            q.take(|place| place < 2);
            q.move_rows(&[0], 9);
            assert!(!q.put_back(&taken));
            assert_eq!(q.tracks(), &[4, 5, 6, 20, 3, 7, 8].map(TrackId));
            assert_eq!(q.current(), Some(TrackId(3)));
            assert_eq!(q.clone().checked(), q);
        }
    }

    /// Shuffled between the two: the rows are in the order it plays now.
    #[test]
    fn rows_come_back_to_a_queue_put_in_order_since() {
        let mut q = queue(6, 0);
        let mut rng = Shuffler::new(5);
        q.set_shuffle(true, &mut rng);
        let taken = q.take(|place| place == 3 || place == 4);
        q.set_shuffle(false, &mut rng);
        q.put_back(&taken);
        assert_eq!(plays(&mut q.clone(), Repeat::Off, 9), [1, 2, 3, 4, 5, 6]);
        // And the other way: none lost.
        let taken = q.take(|place| place == 3 || place == 4);
        q.set_shuffle(true, &mut rng);
        q.put_back(&taken);
        assert_eq!(q.tracks(), ids(6));
        assert_eq!(q.clone().checked(), q);
    }

    /// KAN-74: the files played in passing leave the queue at the next
    /// launch; the current one gone, the one after it plays.
    #[test]
    fn keeps_the_tracks_asked_in_their_order() {
        let mut q = Queue::default();
        let tracks = [1, -2, -3, 4, -5].map(TrackId).to_vec();
        q.replace(tracks, 1, &mut Shuffler::new(7));
        assert!(q.retain(|id| id.0 > 0));
        assert_eq!(q.tracks(), &[1, 4].map(TrackId));
        assert_eq!(q.current(), Some(TrackId(4)));
        // The current one kept: true only when it left.
        assert!(!q.retain(|id| id.0 != 1));
        assert_eq!(q.current(), Some(TrackId(4)));
        // Nothing left after it.
        assert!(q.retain(|_| false));
        assert_eq!((q.tracks().len(), q.current()), (0, None));
    }

    #[test]
    fn knows_the_tracks_played_around_the_current_and_the_upcoming_one() {
        let ids = |list: [Option<i64>; 2]| list.map(|id| id.map(TrackId));
        let mut q = queue(4, 1);
        assert_eq!(q.around(false, Repeat::Off), ids([Some(1), Some(3)]));
        assert_eq!(q.around(true, Repeat::Off), ids([Some(2), Some(4)]));
        // The same track again: around it, as it plays.
        assert_eq!(q.around(true, Repeat::One), ids([Some(1), Some(3)]));
        q.jump(3);
        assert_eq!(q.around(false, Repeat::Off), ids([Some(3), None]));
        assert_eq!(q.around(true, Repeat::Off), ids([None, None]));
        // Round again in order: the first one follows.
        assert_eq!(q.around(true, Repeat::All), ids([None, Some(2)]));
        // Shuffled, at the end of a round: the next round is not known yet.
        let mut rng = Shuffler::new(4);
        q.set_shuffle(true, &mut rng);
        while q.advance(Repeat::Off, true, &mut rng).is_some() {}
        assert_eq!(q.around(true, Repeat::All), ids([None, None]));
        assert_eq!(
            Queue::default().around(false, Repeat::Off),
            ids([None, None])
        );
    }

    #[test]
    fn a_queue_read_back_that_does_not_hold_together_is_dropped() {
        let q = queue(3, 1);
        assert_eq!(q.clone().checked(), q);
        let json = serde_json::to_value(&q).unwrap();
        assert_eq!(json["tracks"], serde_json::json!([1, 2, 3]));
        for broken in [
            serde_json::json!({ "tracks": [1, 2], "order": [0, 0], "at": 0, "shuffle": false }),
            serde_json::json!({ "tracks": [1, 2], "order": [0, 1], "at": 5, "shuffle": false }),
            serde_json::json!({ "tracks": [1], "order": [0, 1], "at": null, "shuffle": false }),
            serde_json::json!({ "tracks": [1], "order": [3], "at": null, "shuffle": false }),
        ] {
            let read: Queue = serde_json::from_value(broken).unwrap();
            assert_eq!(read.checked(), Queue::default());
        }
    }
}
