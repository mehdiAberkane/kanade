//! The sleep timer (KAN-92): the player stops after some minutes, or at the
//! end of the track, of the album or of the queue, its volume lowered over
//! the last minute so that the music does not stop at once.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

/// The longest timer, in minutes: twelve hours.
pub const LONGEST_MINUTES: u32 = 720;
/// The volume goes down over this last part of the time left.
pub const FADE: Duration = Duration::from_secs(60);

/// When the player stops.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Sleep {
    /// After this many minutes, wherever it is: paused there.
    Minutes { minutes: u32 },
    /// At the end of the track playing: the next one waits at its start.
    Track,
    /// At the end of the last track of the album playing, in the order
    /// played.
    Album,
    /// At the end of the queue, even when it repeats.
    Queue,
}

impl Sleep {
    /// None for a timer of no minutes, or of more than twelve hours.
    pub fn checked(self) -> Option<Self> {
        match self {
            Self::Minutes { minutes } if !(1..=LONGEST_MINUTES).contains(&minutes) => None,
            sleep => Some(sleep),
        }
    }
}

/// A sleep timer set: what the window shows of it, and when it ends.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sleeping {
    #[serde(flatten)]
    pub sleep: Sleep,
    /// When a timer of minutes ends, in milliseconds since 1970: the window
    /// counts down to it.
    pub ends_at_ms: Option<u64>,
    #[serde(skip)]
    pub ends: Option<Instant>,
}

impl Sleeping {
    /// `sleep` set at `now`, the clock on the wall saying `wall`.
    pub fn new(sleep: Sleep, now: Instant, wall: SystemTime) -> Self {
        let Sleep::Minutes { minutes } = sleep else {
            return Self {
                sleep,
                ends_at_ms: None,
                ends: None,
            };
        };
        let length = Duration::from_secs(u64::from(minutes) * 60);
        let since_1970 = wall.duration_since(UNIX_EPOCH).unwrap_or_default() + length;
        Self {
            sleep,
            ends_at_ms: Some(u64::try_from(since_1970.as_millis()).unwrap_or(u64::MAX)),
            ends: Some(now + length),
        }
    }

    /// The time left on a timer of minutes, at `now`.
    pub fn left(&self, now: Instant) -> Option<Duration> {
        self.ends.map(|ends| ends.saturating_duration_since(now))
    }
}

/// The volume with `left` before the player stops: full until the last
/// minute, then down to silence, evenly to the ear.
pub fn level(left: Duration) -> f32 {
    let share = (left.as_secs_f32() / FADE.as_secs_f32()).clamp(0.0, 1.0);
    share * share
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_timer_is_of_one_minute_to_twelve_hours() {
        let minutes = |minutes| Sleep::Minutes { minutes }.checked();
        assert_eq!(minutes(0), None);
        assert_eq!(minutes(1), Some(Sleep::Minutes { minutes: 1 }));
        assert_eq!(minutes(720), Some(Sleep::Minutes { minutes: 720 }));
        assert_eq!(minutes(721), None);
        assert_eq!(Sleep::Album.checked(), Some(Sleep::Album));
    }

    #[test]
    fn a_timer_of_minutes_ends_when_the_window_counts_it_to() {
        let now = Instant::now();
        let wall = UNIX_EPOCH + Duration::from_secs(1_000);
        let sleeping = Sleeping::new(Sleep::Minutes { minutes: 30 }, now, wall);
        assert_eq!(sleeping.ends_at_ms, Some(1_000_000 + 30 * 60_000));
        assert_eq!(sleeping.left(now), Some(Duration::from_secs(1_800)));
        assert_eq!(
            sleeping.left(now + Duration::from_secs(1_799)),
            Some(Duration::from_secs(1))
        );
        assert_eq!(
            sleeping.left(now + Duration::from_secs(4_000)),
            Some(Duration::ZERO)
        );
        // Seen by the window: its kind, and when it ends.
        let json = serde_json::to_value(&sleeping).unwrap();
        assert_eq!(json["kind"], "minutes");
        assert_eq!(json["minutes"], 30);
        assert_eq!(json["endsAtMs"], 2_800_000);
        // At the end of the album: no time.
        let album = Sleeping::new(Sleep::Album, now, wall);
        assert_eq!((album.ends_at_ms, album.left(now)), (None, None));
        assert_eq!(serde_json::to_value(&album).unwrap()["kind"], "album");
    }

    #[test]
    fn the_volume_goes_down_over_the_last_minute() {
        assert_eq!(level(Duration::from_secs(600)), 1.0);
        assert_eq!(level(FADE), 1.0);
        assert!((level(Duration::from_secs(30)) - 0.25).abs() < 1e-6);
        assert_eq!(level(Duration::ZERO), 0.0);
    }
}
