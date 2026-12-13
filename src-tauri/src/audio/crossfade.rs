//! Crossfade (KAN-92): the end of a track and the start of the next one
//! played together, the first fading out as the second fades in, instead of
//! one after the other. Two tracks that follow each other in their album
//! (a live album, an album whose tracks run into each other) are left
//! gapless, as they were recorded: a setting that can be turned off.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::engine::Playable;

/// The longest crossfade, in seconds.
pub const MAX_SECONDS: f32 = 12.0;
/// A crossfade shorter than this is none: the tracks follow without a gap.
const SHORTEST: Duration = Duration::from_millis(100);
/// A crossfade takes this share of a track at most: a jingle is not lost in
/// the tracks around it.
const SHARE: u32 = 3;

/// Settings › Lecture › Fondu enchaîné.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Crossfade {
    /// How long the two tracks play together; 0 for none.
    pub seconds: f32,
    /// Two tracks of an album that follow each other in it are played
    /// gapless, without a crossfade.
    pub albums_gapless: bool,
}

impl Default for Crossfade {
    fn default() -> Self {
        Self {
            seconds: 2.0,
            albums_gapless: true,
        }
    }
}

impl Crossfade {
    /// Within its bounds, to the tenth of a second; a value that is not a
    /// number is the default one.
    pub fn checked(self) -> Self {
        let seconds = if self.seconds.is_finite() {
            (self.seconds.clamp(0.0, MAX_SECONDS) * 10.0).round() / 10.0
        } else {
            Self::default().seconds
        };
        Self { seconds, ..self }
    }

    /// The crossfade at its longest.
    pub fn longest(&self) -> Duration {
        Duration::from_secs_f32(self.seconds.clamp(0.0, MAX_SECONDS))
    }

    /// How long `current` and `next` play together, `next` following
    /// `current`; none when they follow each other gapless: no crossfade,
    /// the same track again (« Répéter : un »), or two tracks of an album in
    /// its order.
    pub fn between(&self, current: &Playable, next: &Playable) -> Option<Duration> {
        if current.id == next.id || (self.albums_gapless && in_album_order(current, next)) {
            return None;
        }
        let share = |track: &Playable| {
            track
                .duration_ms
                .map_or(Duration::MAX, |ms| Duration::from_millis(ms) / SHARE)
        };
        let length = self.longest().min(share(current)).min(share(next));
        (length >= SHORTEST).then_some(length)
    }
}

/// Whether `next` follows `current` in their album: the same album, and the
/// next track of its disc or the first of the next disc. Tracks without
/// numbers follow each other when they are of the same album.
pub fn in_album_order(current: &Playable, next: &Playable) -> bool {
    if current.album_key.is_none() || current.album_key != next.album_key {
        return false;
    }
    let (Some(number), Some(next_number)) = (current.number, next.number) else {
        return true;
    };
    match (current.disc, next.disc) {
        (Some(disc), Some(next_disc)) if disc != next_disc => {
            next_disc == disc + 1 && next_number == 1
        }
        _ => next_number == number + 1,
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::audio::gain::Tags;
    use crate::library::TrackId;

    fn track(id: i64, album: Option<&str>, disc: Option<u32>, number: Option<u32>) -> Playable {
        Playable {
            path: PathBuf::new(),
            id: TrackId(id),
            title: format!("Track {id}"),
            artist: None,
            album: album.map(String::from),
            duration_ms: Some(180_000),
            has_cover: false,
            skip: None,
            unreadable: false,
            gain: Tags::default(),
            album_key: album.map(str::to_lowercase),
            disc,
            number,
        }
    }

    #[test]
    fn the_default_is_two_seconds_with_albums_gapless() {
        let crossfade = Crossfade::default();
        assert_eq!(crossfade.longest(), Duration::from_secs(2));
        assert!(crossfade.albums_gapless);
        // An old setting without it reads as the default.
        let read: Crossfade = serde_json::from_str("{}").unwrap();
        assert_eq!(read, crossfade);
    }

    #[test]
    fn a_setting_out_of_bounds_is_brought_back() {
        let checked = |seconds| {
            Crossfade {
                seconds,
                albums_gapless: false,
            }
            .checked()
        };
        assert_eq!(checked(30.0).seconds, MAX_SECONDS);
        assert_eq!(checked(-1.0).seconds, 0.0);
        assert_eq!(checked(2.345).seconds, 2.3);
        assert_eq!(checked(f32::NAN).seconds, 2.0);
        assert!(!checked(f32::INFINITY).albums_gapless);
    }

    #[test]
    fn tracks_of_an_album_in_its_order_stay_gapless() {
        let crossfade = Crossfade::default();
        let blend = |a: &Playable, b: &Playable| crossfade.between(a, b);
        let two = Some(Duration::from_secs(2));
        let a3 = track(1, Some("Live"), Some(1), Some(3));
        // The next track of the album, or the first of its next disc.
        assert_eq!(blend(&a3, &track(2, Some("Live"), Some(1), Some(4))), None);
        assert_eq!(
            blend(
                &track(1, Some("Live"), Some(1), Some(12)),
                &track(2, Some("Live"), Some(2), Some(1))
            ),
            None
        );
        // Without disc numbers, or without track numbers: by the album.
        assert_eq!(blend(&a3, &track(2, Some("Live"), None, Some(4))), None);
        assert_eq!(
            blend(
                &track(1, Some("Live"), None, None),
                &track(2, Some("Live"), None, None)
            ),
            None
        );
        // Another track of the album (shuffled), another disc not at its
        // start, another album, or no album: a crossfade.
        assert_eq!(blend(&a3, &track(2, Some("Live"), Some(1), Some(7))), two);
        assert_eq!(blend(&a3, &track(2, Some("Live"), Some(2), Some(4))), two);
        assert_eq!(blend(&a3, &track(2, Some("Studio"), Some(1), Some(4))), two);
        assert_eq!(
            blend(&track(1, None, None, None), &track(2, None, None, None)),
            two
        );
        // The setting off: the album blends too.
        let off = Crossfade {
            albums_gapless: false,
            ..crossfade
        };
        assert_eq!(
            off.between(&a3, &track(2, Some("Live"), Some(1), Some(4))),
            two
        );
    }

    #[test]
    fn the_same_track_again_or_no_crossfade_is_gapless() {
        let a = track(1, None, None, None);
        assert_eq!(Crossfade::default().between(&a, &a), None);
        let none = Crossfade {
            seconds: 0.0,
            albums_gapless: true,
        };
        assert_eq!(none.between(&a, &track(2, None, None, None)), None);
    }

    #[test]
    fn a_short_track_is_not_lost_in_the_crossfade() {
        let long = Crossfade {
            seconds: 12.0,
            albums_gapless: true,
        };
        let mut jingle = track(2, None, None, None);
        jingle.duration_ms = Some(9_000);
        let song = track(1, None, None, None);
        assert_eq!(long.between(&song, &jingle), Some(Duration::from_secs(3)));
        assert_eq!(long.between(&jingle, &song), Some(Duration::from_secs(3)));
        jingle.duration_ms = Some(200);
        assert_eq!(long.between(&song, &jingle), None);
        // A duration unknown does not shorten it.
        jingle.duration_ms = None;
        assert_eq!(long.between(&song, &jingle), Some(Duration::from_secs(12)));
    }
}
