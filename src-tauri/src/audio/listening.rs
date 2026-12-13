//! What counts as a listen (KAN-48), as Ongaku counts it (its
//! `CrossfadeRules`, docs/ecoutes.md): a playback of a track counts once,
//! when 30 s of it were heard, or half of a shorter track; « Suivant »
//! pressed before that is a skip. Heard is what played: a seek is not, and
//! neither is a pause.

use std::time::{Duration, Instant};

use crate::library::TrackId;

/// A playback counts once this much of it was heard, or half of a shorter
/// track (Ongaku's `COUNT_PLAY_AFTER_MS`).
pub const COUNT_AFTER: Duration = Duration::from_secs(30);
/// A playback is one ListenBrainz asks for (KAN-95) once half of the track
/// was heard, or this much of a long one.
const SEND_AFTER: Duration = Duration::from_secs(4 * 60);
/// The position moved on more than this past the time between two looks (a
/// few times a second): a seek, not heard. A look that comes late (a PC
/// busy, a tick that waited) loses nothing of what played meanwhile
/// (KAN-87).
const MAX_STEP: Duration = Duration::from_secs(2);
/// The time listened is told at least this often while the player plays,
/// and at each pause: a Kanade closed loses at most this much of it.
pub const TELL_EVERY: Duration = Duration::from_secs(60);

/// What the player heard, for the counts and the history.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Heard {
    /// A playback of the track counted: heard long enough.
    Played(TrackId),
    /// The same playback, heard as far as ListenBrainz asks (KAN-95): half
    /// of the track, or 4 minutes. Never before it counted.
    Half(TrackId),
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

/// Whether a playback that heard `heard` of a track of `duration` is one
/// ListenBrainz asks for: 4 minutes when the duration is unknown.
fn worth_sending(heard: Duration, duration: Option<Duration>) -> bool {
    heard >= duration.map_or(SEND_AFTER, |whole| SEND_AFTER.min(whole / 2))
}

/// What played between two looks at the position, `elapsed` apart: nothing
/// when it went back, or jumped on further than the time that passed (a
/// seek).
pub fn played_between(before: Duration, after: Duration, elapsed: Duration) -> Duration {
    after
        .checked_sub(before)
        .filter(|step| *step <= elapsed + MAX_STEP)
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
    /// When that look was, while it plays: none after a pause.
    looked: Option<Instant>,
    counted: bool,
    half: bool,
}

impl Listening {
    /// A playback of `id` that starts at `at`.
    pub fn new(id: TrackId, duration: Option<Duration>, at: Duration) -> Self {
        Self {
            id,
            duration,
            heard: Duration::ZERO,
            at,
            looked: None,
            counted: false,
            half: false,
        }
    }

    /// The track is at `position`, looked at `now` while it plays: what
    /// played since the last look is heard. Returns what was, and whether
    /// the playback counts now, for the first time.
    pub fn hear(&mut self, position: Duration, now: Instant) -> (Duration, bool) {
        let elapsed = self.looked.map_or(Duration::ZERO, |looked| {
            now.saturating_duration_since(looked)
        });
        let played = played_between(self.at, position, elapsed);
        self.at = position;
        self.looked = Some(now);
        self.heard += played;
        (played, self.count())
    }

    /// The track ended, seen at `now`: what was left of it after the last
    /// look is heard, unless a seek took it there.
    pub fn end(&mut self, now: Instant) -> (Duration, bool) {
        match self.duration {
            Some(whole) => self.hear(whole.max(self.at), now),
            None => (Duration::ZERO, self.count()),
        }
    }

    /// The player is paused: the time until it plays again is not the
    /// track's.
    pub fn rest(&mut self) {
        self.looked = None;
    }

    /// A seek: the track is at `to`, nothing heard.
    pub fn moved(&mut self, to: Duration) {
        self.at = to;
    }

    pub fn counted(&self) -> bool {
        self.counted
    }

    /// Whether the playback was heard as far as ListenBrainz asks, for the
    /// first time: asked after each look.
    pub fn half(&mut self) -> bool {
        let now = !self.half && self.counted && worth_sending(self.heard, self.duration);
        self.half |= now;
        now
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
        let tick = ms(250);
        assert_eq!(played_between(ms(1_000), ms(1_250), tick), ms(250));
        assert_eq!(played_between(ms(1_000), ms(3_250), tick), ms(2_250));
        assert_eq!(played_between(ms(1_000), ms(3_251), tick), Duration::ZERO);
        assert_eq!(played_between(ms(5_000), ms(1_000), tick), Duration::ZERO);
        assert_eq!(played_between(ms(5_000), ms(5_000), tick), Duration::ZERO);
        // Looked at late: what played meanwhile still is.
        assert_eq!(played_between(ms(1_000), ms(9_000), secs(8)), secs(8));
        assert_eq!(
            played_between(ms(1_000), ms(60_000), secs(8)),
            Duration::ZERO
        );
    }

    /// A tick that comes 3 s late (a PC busy) loses nothing of what played
    /// meanwhile (KAN-87); a jump further than the time passed is a seek.
    #[test]
    fn a_late_look_hears_what_played_meanwhile() {
        let start = Instant::now();
        let mut listening = Listening::new(TrackId(4), Some(secs(240)), Duration::ZERO);
        assert_eq!(
            listening.hear(Duration::from_millis(250), start),
            (Duration::from_millis(250), false)
        );
        let late = start + Duration::from_millis(3_250);
        assert_eq!(
            listening.hear(Duration::from_millis(3_250), late),
            (secs(3), false)
        );
        assert_eq!(
            listening.hear(secs(100), late + secs(1)),
            (Duration::ZERO, false)
        );
        // After a pause, its length is not the track's.
        listening.rest();
        assert_eq!(
            listening.hear(secs(110), late + secs(600)),
            (Duration::ZERO, false)
        );
    }

    #[test]
    fn a_playback_counts_once() {
        let start = Instant::now();
        let at = |step: u64| start + Duration::from_millis(step * 250);
        let mut listening = Listening::new(TrackId(4), Some(secs(240)), Duration::ZERO);
        let mut counted = 0;
        for step in 1..=200 {
            let (played, now) = listening.hear(Duration::from_millis(step * 250), at(step));
            assert_eq!(played, Duration::from_millis(250));
            counted += usize::from(now);
            assert_eq!(listening.counted(), step >= 120);
        }
        assert_eq!(counted, 1);
        // Back to the start and heard again: the same playback.
        listening.moved(Duration::ZERO);
        for step in 1..=200 {
            assert!(
                !listening
                    .hear(Duration::from_millis(step * 250), at(200 + step))
                    .1
            );
        }
    }

    #[test]
    fn a_seek_to_the_end_is_not_heard() {
        let now = Instant::now();
        let mut listening = Listening::new(TrackId(4), Some(secs(240)), Duration::ZERO);
        listening.hear(secs(1), now);
        listening.moved(secs(239));
        assert_eq!(listening.end(now), (secs(1), false));
        assert!(!listening.counted());
        // Jumped on without a seek the engine saw: not heard either.
        let mut listening = Listening::new(TrackId(4), Some(secs(240)), Duration::ZERO);
        assert_eq!(listening.hear(secs(200), now), (Duration::ZERO, false));
    }

    #[test]
    fn listenbrainz_asks_for_half_a_track_or_four_minutes() {
        let heard_of = |heard: u64, duration: Option<u64>| {
            let start = Instant::now();
            let mut listening = Listening::new(TrackId(1), duration.map(secs), Duration::ZERO);
            listening.hear(Duration::ZERO, start);
            let (_, counted) = listening.hear(secs(heard), start + secs(heard));
            (counted, listening.half(), listening.half())
        };
        // Counted at 30 s, asked for at half: said once.
        assert_eq!(heard_of(30, Some(200)), (true, false, false));
        assert_eq!(heard_of(99, Some(200)), (true, false, false));
        assert_eq!(heard_of(100, Some(200)), (true, true, false));
        // A long one: 4 minutes. Its duration unknown: the same.
        assert_eq!(heard_of(239, Some(3_600)), (true, false, false));
        assert_eq!(heard_of(240, Some(3_600)), (true, true, false));
        assert_eq!(heard_of(239, None), (true, false, false));
        assert_eq!(heard_of(240, None), (true, true, false));
        // A short one counts at half: both at once.
        assert_eq!(heard_of(9, Some(20)), (false, false, false));
        assert_eq!(heard_of(10, Some(20)), (true, true, false));
    }

    #[test]
    fn the_end_of_a_short_track_is_heard() {
        let now = Instant::now();
        // A 1.5 s jingle, looked at 0.25 s in: what is left played.
        let mut listening = Listening::new(
            TrackId(2),
            Some(Duration::from_millis(1_500)),
            Duration::ZERO,
        );
        listening.hear(Duration::from_millis(250), now);
        assert_eq!(
            listening.end(now + Duration::from_millis(1_250)),
            (Duration::from_millis(1_250), true)
        );
        // Past its end (a duration the tags got wrong): nothing more.
        let mut listening = Listening::new(TrackId(2), Some(secs(1)), Duration::ZERO);
        listening.hear(Duration::from_millis(1_500), now);
        assert_eq!(listening.end(now), (Duration::ZERO, false));
        assert!(listening.counted());
        // A duration unknown: only what was seen.
        let mut listening = Listening::new(TrackId(2), None, Duration::ZERO);
        listening.hear(secs(1), now);
        assert_eq!(listening.end(now), (Duration::ZERO, false));
    }
}
