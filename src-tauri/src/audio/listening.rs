//! What counts as a listen (KAN-48), as Ongaku counts it (its
//! `CrossfadeRules`, docs/ecoutes.md): a playback of a track counts once,
//! when 30 s of it were heard, or half of a shorter track; « Suivant »
//! pressed before that is a skip. Heard is what played: a seek is not, and
//! neither is a pause.

use std::time::Duration;

use crate::library::TrackId;

/// A playback counts once this much of it was heard, or half of a shorter
/// track (Ongaku's `COUNT_PLAY_AFTER_MS`).
pub const COUNT_AFTER: Duration = Duration::from_secs(30);
/// The position moved on more than this between two looks (a few times a
/// second): a seek, not heard.
const MAX_STEP: Duration = Duration::from_secs(2);
/// The time listened is told at least this often while the player plays,
/// and at each pause: a Kanade closed loses at most this much of it.
pub const TELL_EVERY: Duration = Duration::from_secs(60);

/// What the player heard, for the counts and the history.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Heard {
    /// A playback of the track counted: heard long enough.
    Played(TrackId),
    /// « Suivant » before it counted.
    Skipped(TrackId),
    /// Time the player played, for the time listened per hour.
    Listened(Duration),
}

/// How much of a track of `duration` a playback must hear to count.
fn needed(duration: Option<Duration>) -> Duration {
    duration.map_or(COUNT_AFTER, |whole| COUNT_AFTER.min(whole / 2))
}

/// Whether a playback that heard `heard` of a track of `duration` counts.
pub fn counts(heard: Duration, duration: Option<Duration>) -> bool {
    heard >= needed(duration)
}

/// What played between two looks at the position: nothing when it went
/// back or jumped on (a seek).
pub fn played_between(before: Duration, after: Duration) -> Duration {
    after
        .checked_sub(before)
        .filter(|step| *step <= MAX_STEP)
        .unwrap_or_default()
}

/// One playback of a track: what was heard of it, and whether it counted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listening {
    pub id: TrackId,
    duration: Option<Duration>,
    heard: Duration,
    /// Where the track was at the last look.
    at: Duration,
    counted: bool,
}

impl Listening {
    /// A playback of `id` that starts at `at`.
    pub fn new(id: TrackId, duration: Option<Duration>, at: Duration) -> Self {
        Self {
            id,
            duration,
            heard: Duration::ZERO,
            at,
            counted: false,
        }
    }

    /// The track is at `position`: what played since the last look is
    /// heard. Returns what was, and whether the playback counts now, for
    /// the first time.
    pub fn hear(&mut self, position: Duration) -> (Duration, bool) {
        let played = played_between(self.at, position);
        self.at = position;
        self.heard += played;
        (played, self.count())
    }

    /// The track ended: what was left of it after the last look is heard,
    /// unless a seek took it there.
    pub fn end(&mut self) -> (Duration, bool) {
        match self.duration {
            Some(whole) => self.hear(whole.max(self.at)),
            None => (Duration::ZERO, self.count()),
        }
    }

    /// A seek: the track is at `to`, nothing heard.
    pub fn moved(&mut self, to: Duration) {
        self.at = to;
    }

    pub fn counted(&self) -> bool {
        self.counted
    }

    fn count(&mut self) -> bool {
        let now = !self.counted && counts(self.heard, self.duration);
        self.counted |= now;
        now
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn secs(s: u64) -> Duration {
        Duration::from_secs(s)
    }

    #[test]
    fn a_play_counts_after_30_s_or_half_a_shorter_track() {
        assert!(!counts(secs(29), Some(secs(240))));
        assert!(counts(secs(30), Some(secs(240))));
        assert!(!counts(secs(9), Some(secs(20))));
        assert!(counts(secs(10), Some(secs(20))));
        // A duration unknown: 30 s.
        assert!(!counts(secs(29), None));
        assert!(counts(secs(30), None));
        // An empty track counts at once: there was nothing more to hear.
        assert!(counts(Duration::ZERO, Some(Duration::ZERO)));
    }

    #[test]
    fn only_what_played_is_heard_not_a_seek() {
        let ms = Duration::from_millis;
        assert_eq!(played_between(ms(1_000), ms(1_250)), ms(250));
        assert_eq!(played_between(ms(1_000), ms(3_000)), ms(2_000));
        assert_eq!(played_between(ms(1_000), ms(3_001)), Duration::ZERO);
        assert_eq!(played_between(ms(5_000), ms(1_000)), Duration::ZERO);
        assert_eq!(played_between(ms(5_000), ms(5_000)), Duration::ZERO);
    }

    #[test]
    fn a_playback_counts_once() {
        let mut listening = Listening::new(TrackId(4), Some(secs(240)), Duration::ZERO);
        let mut counted = 0;
        for step in 1..=200 {
            let (played, now) = listening.hear(Duration::from_millis(step * 250));
            assert_eq!(played, Duration::from_millis(250));
            counted += usize::from(now);
            assert_eq!(listening.counted(), step >= 120);
        }
        assert_eq!(counted, 1);
        // Back to the start and heard again: the same playback.
        listening.moved(Duration::ZERO);
        for step in 1..=200 {
            assert!(!listening.hear(Duration::from_millis(step * 250)).1);
        }
    }

    #[test]
    fn a_seek_to_the_end_is_not_heard() {
        let mut listening = Listening::new(TrackId(4), Some(secs(240)), Duration::ZERO);
        listening.hear(secs(1));
        listening.moved(secs(239));
        assert_eq!(listening.end(), (secs(1), false));
        assert!(!listening.counted());
        // Jumped on without a seek the engine saw: not heard either.
        let mut listening = Listening::new(TrackId(4), Some(secs(240)), Duration::ZERO);
        assert_eq!(listening.hear(secs(200)), (Duration::ZERO, false));
    }

    #[test]
    fn the_end_of_a_short_track_is_heard() {
        // A 1.5 s jingle, looked at 0.25 s in: what is left played.
        let mut listening = Listening::new(
            TrackId(2),
            Some(Duration::from_millis(1_500)),
            Duration::ZERO,
        );
        listening.hear(Duration::from_millis(250));
        assert_eq!(listening.end(), (Duration::from_millis(1_250), true));
        // Past its end (a duration the tags got wrong): nothing more.
        let mut listening = Listening::new(TrackId(2), Some(secs(1)), Duration::ZERO);
        listening.hear(Duration::from_millis(1_500));
        assert_eq!(listening.end(), (Duration::ZERO, false));
        assert!(listening.counted());
        // A duration unknown: only what was seen.
        let mut listening = Listening::new(TrackId(2), None, Duration::ZERO);
        listening.hear(secs(1));
        assert_eq!(listening.end(), (Duration::ZERO, false));
    }
}
