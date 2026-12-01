//! The loudness evened out while playing (KAN-63): the gain the ReplayGain
//! tags give a track (written by Kanade, KAN-35, or another program), by
//! track or by album, raised or lowered by a pre-amplification, a gain of
//! its own for the tracks without one, and never past the peak recorded.
//! The rules are shared with Ongaku (ONG-27): `docs/volume.md`.

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use serde::{Deserialize, Serialize};

use crate::library::loudness::gain_of;

/// The pre-amplification and the gain of the tracks without ReplayGain stay
/// within ±12 dB.
pub const MAX_ADJUST_DB: f32 = 12.0;
/// No track is raised more than this, whatever its tags say: a gain written
/// wrong, without a peak, must not blow the speakers.
pub const MAX_BOOST_DB: f32 = 15.0;
/// A peak past this was written on another scale (32767 for 16 bits…):
/// read as no peak, rather than a track made silent.
const MAX_PEAK: f32 = 10.0;

/// Which gain a track gets.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// The sound as the file has it.
    Off,
    Track,
    Album,
    /// The album's when the track before or after it, as they play, is of
    /// its album (an album listened to in order); the track's otherwise (a
    /// mixed list, shuffle over the library).
    #[default]
    Auto,
}

/// Settings › Lecture › Volume égalisé.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Leveling {
    pub mode: Mode,
    /// Added to the gain of every track that has one.
    pub preamp_db: f32,
    /// The gain of a track without ReplayGain.
    pub fallback_db: f32,
}

impl Default for Leveling {
    fn default() -> Self {
        Self {
            mode: Mode::Auto,
            preamp_db: 0.0,
            // About the gain of a track of today: one not analysed yet does
            // not stand out much louder than the others.
            fallback_db: -6.0,
        }
    }
}

impl Leveling {
    /// Within its bounds; a value that is not a number is the default one.
    pub fn checked(self) -> Self {
        let within = |db: f32, default: f32| {
            if db.is_finite() {
                db.clamp(-MAX_ADJUST_DB, MAX_ADJUST_DB)
            } else {
                default
            }
        };
        let default = Self::default();
        Self {
            mode: self.mode,
            preamp_db: within(self.preamp_db, default.preamp_db),
            fallback_db: within(self.fallback_db, default.fallback_db),
        }
    }

    /// The gain of a track whose tags are `tags`; `in_album`, whether the
    /// track before or after it is of its album (for `Mode::Auto`).
    pub fn apply(&self, tags: &Tags, in_album: bool) -> Applied {
        let by_album = match self.mode {
            Mode::Off => {
                return Applied {
                    source: Source::Off,
                    db: 0.0,
                    limited: false,
                };
            }
            Mode::Track => false,
            Mode::Album => true,
            Mode::Auto => in_album,
        };
        // The peak that goes with the gain; else the other one (the album's
        // is never below the track's).
        let track = tags
            .track
            .map(|gain| (Source::Track, gain, tags.track_peak.or(tags.album_peak)));
        let album = tags
            .album
            .map(|gain| (Source::Album, gain, tags.album_peak.or(tags.track_peak)));
        let chosen = if by_album {
            album.or(track)
        } else {
            track.or(album)
        };
        let Some((source, gain, peak)) = chosen else {
            return Applied {
                source: Source::Fallback,
                db: self.fallback_db,
                limited: false,
            };
        };
        let wanted = (gain + self.preamp_db).min(MAX_BOOST_DB);
        // The loudest sample, raised by the gain, stays at full scale at most.
        let ceiling = peak.map_or(f32::INFINITY, |peak| -20.0 * peak.log10());
        Applied {
            source,
            db: wanted.min(ceiling),
            limited: ceiling < wanted,
        }
    }
}

/// What a track's ReplayGain tags say: gains in dB, peaks on a scale where
/// 1 is full scale. A value that does not read is missing.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Tags {
    pub track: Option<f32>,
    pub track_peak: Option<f32>,
    pub album: Option<f32>,
    pub album_peak: Option<f32>,
}

impl Tags {
    /// The four tags as text, as the index keeps them.
    pub fn read(
        track: Option<&str>,
        track_peak: Option<&str>,
        album: Option<&str>,
        album_peak: Option<&str>,
    ) -> Self {
        Self {
            track: track.and_then(gain_db),
            track_peak: track_peak.and_then(peak_of),
            album: album.and_then(gain_db),
            album_peak: album_peak.and_then(peak_of),
        }
    }
}

/// « -6.20 dB » as -6.2, read as the analysis reads it (`gain_of`).
fn gain_db(text: &str) -> Option<f32> {
    // gain_of stays within ±9,900 hundredths: an i16.
    let hundredths = i16::try_from(gain_of(text)?).ok()?;
    Some(f32::from(hundredths) / 100.0)
}

/// « 0.988525 », a comma for the point too.
fn peak_of(text: &str) -> Option<f32> {
    let peak: f32 = text.trim().replace(',', ".").parse().ok()?;
    (peak.is_finite() && peak > 0.0 && peak <= MAX_PEAK).then_some(peak)
}

/// Where the gain of a track came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// Evening out is off.
    Off,
    Track,
    Album,
    /// No ReplayGain: the gain of the tracks without one.
    Fallback,
}

/// The gain a track plays with.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub source: Source,
    pub db: f32,
    /// Lowered below what was asked, to stay under the peak.
    pub limited: bool,
}

impl Applied {
    /// The gain as a factor of the samples.
    pub fn factor(&self) -> f32 {
        10f32.powf(self.db / 20.0)
    }
}

/// A gain the sound reads while it plays: set anew (another setting), it
/// is heard within a few milliseconds, the track going on.
#[derive(Debug, Clone)]
pub struct Level(Arc<AtomicU32>);

impl Level {
    pub fn new(factor: f32) -> Self {
        Self(Arc::new(AtomicU32::new(factor.to_bits())))
    }

    pub fn set(&self, factor: f32) {
        self.0.store(factor.to_bits(), Ordering::Relaxed);
    }

    pub fn get(&self) -> f32 {
        f32::from_bits(self.0.load(Ordering::Relaxed))
    }
}

/// What makes two tracks of one album, for `Mode::Auto`: its title and its
/// artist (the album's, else the track's), without case. None without an
/// album.
pub fn album_key(album: Option<&str>, artist: Option<&str>) -> Option<String> {
    let album = album.map(str::trim).filter(|a| !a.is_empty())?;
    let artist = artist.map_or("", str::trim);
    Some(format!(
        "{}\u{1f}{}",
        album.to_lowercase(),
        artist.to_lowercase()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(track: Option<&str>, tp: Option<&str>, album: Option<&str>, ap: Option<&str>) -> Tags {
        Tags::read(track, tp, album, ap)
    }

    fn close(a: f32, b: f32) -> bool {
        (a - b).abs() < 0.01
    }

    #[test]
    fn reads_the_tags_as_programs_write_them() {
        let read = tags(
            Some("-6.20 dB"),
            Some("0.988525"),
            Some(" +1,5 db "),
            Some("1,2"),
        );
        assert_eq!(read.track, Some(-6.2));
        assert_eq!(read.track_peak, Some(0.988_525));
        assert_eq!(read.album, Some(1.5));
        assert_eq!(read.album_peak, Some(1.2));
        // Written wrong: missing, never a guess.
        for bad in ["", "loud", "NaN", "inf", "-120 dB", "1e40"] {
            assert_eq!(gain_db(bad), None, "{bad}");
        }
        for bad in ["", "0", "-0.5", "NaN", "32767", "abc"] {
            assert_eq!(peak_of(bad), None, "{bad}");
        }
        assert_eq!(tags(None, None, None, None), Tags::default());
    }

    #[test]
    fn each_mode_chooses_its_gain_and_falls_back_on_the_other() {
        let both = tags(Some("-8.00 dB"), Some("0.5"), Some("-6.00 dB"), Some("0.6"));
        let at = |mode, in_album| {
            Leveling {
                mode,
                ..Leveling::default()
            }
            .apply(&both, in_album)
        };
        assert_eq!(at(Mode::Off, true).source, Source::Off);
        assert_eq!(at(Mode::Off, true).factor(), 1.0);
        assert_eq!(at(Mode::Track, true).source, Source::Track);
        assert!(close(at(Mode::Track, true).db, -8.0));
        assert_eq!(at(Mode::Album, false).source, Source::Album);
        assert!(close(at(Mode::Album, false).db, -6.0));
        // Automatic: the album's beside a track of its album, else the track's.
        assert_eq!(at(Mode::Auto, true).source, Source::Album);
        assert_eq!(at(Mode::Auto, false).source, Source::Track);

        // One gain only: whichever the mode, that one.
        let track_only = tags(Some("-3.00 dB"), None, None, None);
        let album_only = tags(None, None, Some("-4.00 dB"), None);
        let album_mode = Leveling {
            mode: Mode::Album,
            ..Leveling::default()
        };
        let track_mode = Leveling {
            mode: Mode::Track,
            ..Leveling::default()
        };
        assert_eq!(album_mode.apply(&track_only, true).source, Source::Track);
        assert_eq!(track_mode.apply(&album_only, false).source, Source::Album);
    }

    #[test]
    fn the_preamp_raises_every_gain_and_the_fallback_is_for_tracks_without() {
        let leveling = Leveling {
            mode: Mode::Track,
            preamp_db: 3.0,
            fallback_db: -7.5,
        };
        let applied = leveling.apply(&tags(Some("-9.00 dB"), None, None, None), false);
        assert!(close(applied.db, -6.0));
        assert!(!applied.limited);
        let none = leveling.apply(&Tags::default(), false);
        assert_eq!(none.source, Source::Fallback);
        assert!(close(none.db, -7.5), "no preamp on the fallback");
        assert!(close(none.factor(), 0.4217));
    }

    #[test]
    fn never_past_the_peak_nor_a_boost_too_loud() {
        let leveling = Leveling {
            mode: Mode::Track,
            preamp_db: 6.0,
            ..Leveling::default()
        };
        // +2 dB + 6 dB asked; a peak of 0.5 leaves room for 6.02 dB only.
        let applied = leveling.apply(&tags(Some("+2.00 dB"), Some("0.5"), None, None), false);
        assert!(applied.limited);
        assert!(close(applied.db, 6.02));
        assert!(close(applied.factor() * 0.5, 1.0));
        // The album's peak when the track has none: never below.
        let applied = leveling.apply(&tags(Some("+2.00 dB"), None, None, Some("0.8")), false);
        assert!(close(applied.db, 1.94));
        // Below the ceiling: nothing changes.
        let quiet = leveling.apply(&tags(Some("-9.00 dB"), Some("1.0"), None, None), false);
        assert!(!quiet.limited);
        assert!(close(quiet.db, -3.0));
        // A gain written wrong, without a peak: no more than 15 dB.
        let wrong = leveling.apply(&tags(Some("+60 dB"), None, None, None), false);
        assert!(close(wrong.db, MAX_BOOST_DB));
        // A peak above full scale (a file in floating point): lowered more.
        let over = leveling.apply(&tags(Some("0 dB"), Some("2.0"), None, None), false);
        assert!(close(over.db, -6.02));
        assert!(over.limited);
    }

    #[test]
    fn settings_out_of_bounds_are_brought_back() {
        let wild = Leveling {
            mode: Mode::Album,
            preamp_db: 40.0,
            fallback_db: f32::NAN,
        }
        .checked();
        assert_eq!(wild.mode, Mode::Album);
        assert_eq!(wild.preamp_db, MAX_ADJUST_DB);
        assert_eq!(wild.fallback_db, -6.0);
        assert_eq!(
            Leveling {
                preamp_db: -20.0,
                ..Leveling::default()
            }
            .checked()
            .preamp_db,
            -MAX_ADJUST_DB
        );
        // Read back with a field missing, or of another version: its default.
        let read: Leveling = serde_json::from_str(r#"{"mode":"track"}"#).unwrap();
        assert_eq!((read.mode, read.fallback_db), (Mode::Track, -6.0));
        assert!(serde_json::from_str::<Leveling>(r#"{"mode":"loud"}"#).is_err());
        assert_eq!(
            serde_json::to_value(Leveling::default()).unwrap(),
            serde_json::json!({ "mode": "auto", "preampDb": 0.0, "fallbackDb": -6.0 })
        );
    }

    #[test]
    fn a_level_changed_is_read_at_once() {
        let level = Level::new(0.5);
        let heard = level.clone();
        assert_eq!(heard.get(), 0.5);
        level.set(0.25);
        assert_eq!(heard.get(), 0.25);
    }

    #[test]
    fn an_album_is_its_title_and_artist_without_case() {
        assert_eq!(
            album_key(Some(" Abbey Road "), Some("The Beatles")),
            album_key(Some("abbey road"), Some("THE BEATLES "))
        );
        assert_ne!(
            album_key(Some("Greatest Hits"), Some("Queen")),
            album_key(Some("Greatest Hits"), Some("ABBA"))
        );
        assert!(album_key(Some("Live"), None).is_some());
        assert_eq!(album_key(Some("  "), Some("X")), None);
        assert_eq!(album_key(None, Some("X")), None);
    }
}
