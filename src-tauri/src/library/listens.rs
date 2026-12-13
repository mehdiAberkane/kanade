//! The listens (KAN-48): how many times the built-in player played and
//! skipped each track, and when it last played it, on the track's row (a
//! moved or renamed file keeps them); a dated history of the playbacks,
//! each with the tags the track had then; and the time played per hour.
//! The player says what it heard (`audio::listening`); a thread of its own
//! writes it here (`ListenLog`), so that the player never waits for the
//! database. Each playback is one row added: nothing is written again.

use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::index::{Index, TrackId};
use super::listenbrainz::SHORT;
use super::passing::Passing;
use super::scan::LibraryError;
use super::service::LibraryService;
use crate::audio::{Heard, PlayerEvents, PlayerState};
use crate::store;

/// An hour, in milliseconds: the time played is kept per hour, which the
/// interface groups into the days of its own time zone.
const HOUR_MS: i64 = 3_600_000;

/// What the list shows of a track's listens, once one changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub id: TrackId,
    pub plays: u32,
    /// When it was last played, in ms since 1970; none if never.
    pub played_ms: Option<i64>,
    pub skips: u32,
}

/// A listen of the history, as the interface reads it: when (ms since
/// 1970), the track (none once it left the index), then its title,
/// artist, album artist and album when it played, each the place of its
/// text in `History::texts`.
pub type Listen = (i64, Option<TrackId>, u32, u32, u32, u32);

/// The history of the listens and the time played per hour, for the
/// listening statistics (KAN-50), which the interface works out in its own
/// time zone. Each text is given once: a year of listens names the same
/// few thousand titles and artists again and again.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    /// The texts the listens name; the first is the empty one, for a tag
    /// missing.
    pub texts: Vec<String>,
    /// Oldest first.
    pub listens: Vec<Listen>,
    /// The hour (since 1970, in UTC) and the ms played in it, in order.
    pub hours: Vec<(i64, i64)>,
}

/// The texts of a history, each kept once.
struct Texts {
    texts: Vec<String>,
    places: HashMap<String, u32>,
}

impl Texts {
    fn new() -> Self {
        Self {
            texts: vec![String::new()],
            places: HashMap::from([(String::new(), 0)]),
        }
    }

    /// The place of `text`, given a place the first time; 0 for none.
    fn place(&mut self, text: Option<&str>) -> u32 {
        let text = text.unwrap_or_default();
        if let Some(place) = self.places.get(text) {
            return *place;
        }
        let place = u32::try_from(self.texts.len()).unwrap_or(u32::MAX);
        self.texts.push(text.to_owned());
        self.places.insert(text.to_owned(), place);
        place
    }
}

/// The title the list shows: the tag, or else the file's name.
fn shown_title(path: &str, title: Option<String>) -> String {
    title.unwrap_or_else(|| {
        Path::new(path)
            .file_stem()
            .map_or_else(String::new, |s| s.to_string_lossy().into_owned())
    })
}

impl Index {
    /// A playback of `id` counted at `at_ms`: one more play, the last one
    /// then, and a row of history with the tags the track has now. None
    /// when the track left the index.
    pub fn record_play(&mut self, id: TrackId, at_ms: i64) -> rusqlite::Result<Option<Counts>> {
        let tx = self.conn.transaction()?;
        let tags = tx
            .query_row(
                "SELECT path, title, artist, album_artist, album FROM tracks WHERE id = ?1",
                [id.0],
                |r| {
                    Ok((
                        shown_title(&r.get::<_, String>(0)?, r.get(1)?),
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, Option<String>>(4)?,
                    ))
                },
            )
            .optional()?;
        let Some((title, artist, album_artist, album)) = tags else {
            return Ok(None);
        };
        tx.execute(
            "UPDATE tracks SET plays = plays + 1, \
             played_ms = max(coalesce(played_ms, ?2), ?2) WHERE id = ?1",
            params![id.0, at_ms],
        )?;
        // Not yet heard as far as ListenBrainz asks (KAN-95, `heard_half`).
        tx.execute(
            "INSERT INTO listens (at_ms, track_id, title, artist, album_artist, album, sending) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![at_ms, id.0, title, artist, album_artist, album, SHORT],
        )?;
        tx.commit()?;
        self.counts(id)
    }

    /// « Suivant » pressed before a playback of `id` counted.
    pub fn record_skip(&mut self, id: TrackId) -> rusqlite::Result<Option<Counts>> {
        self.conn
            .execute("UPDATE tracks SET skips = skips + 1 WHERE id = ?1", [id.0])?;
        self.counts(id)
    }

    /// `played` more played in the hour of `at_ms`.
    pub fn add_listened(&self, at_ms: i64, played: Duration) -> rusqlite::Result<()> {
        let ms = i64::try_from(played.as_millis()).unwrap_or(i64::MAX);
        self.conn.execute(
            "INSERT INTO listening_hours (hour, ms) VALUES (?1, ?2) \
             ON CONFLICT (hour) DO UPDATE SET ms = ms + excluded.ms",
            params![at_ms.div_euclid(HOUR_MS), ms],
        )?;
        Ok(())
    }

    /// The whole history of the listens, and the time played per hour.
    pub fn listening_history(&self) -> rusqlite::Result<History> {
        let mut texts = Texts::new();
        let mut listens = Vec::new();
        let mut stmt = self.conn.prepare(
            "SELECT at_ms, track_id, title, artist, album_artist, album FROM listens \
             ORDER BY at_ms, rowid",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            listens.push((
                r.get(0)?,
                r.get::<_, Option<i64>>(1)?.map(TrackId),
                texts.place(Some(r.get_ref(2)?.as_str()?)),
                texts.place(r.get_ref(3)?.as_str_or_null()?),
                texts.place(r.get_ref(4)?.as_str_or_null()?),
                texts.place(r.get_ref(5)?.as_str_or_null()?),
            ));
        }
        let mut stmt = self
            .conn
            .prepare("SELECT hour, ms FROM listening_hours WHERE ms > 0 ORDER BY hour")?;
        let hours = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(History {
            texts: texts.texts,
            listens,
            hours,
        })
    }

    /// The listens of `id`; none when it left the index.
    pub fn counts(&self, id: TrackId) -> rusqlite::Result<Option<Counts>> {
        self.conn
            .query_row(
                "SELECT plays, played_ms, skips FROM tracks WHERE id = ?1",
                [id.0],
                |r| {
                    Ok(Counts {
                        id,
                        plays: r.get(0)?,
                        played_ms: r.get(1)?,
                        skips: r.get(2)?,
                    })
                },
            )
            .optional()
    }

    /// Listens read from an exchange file and found again by the interface
    /// (KAN-48): each count becomes the larger of the two, as Ongaku merges
    /// its play counts; nothing is taken away, and a last play is never
    /// after `now_ms`. An id no longer in the index is left out. Returns
    /// how many tracks changed.
    pub fn merge_counts(&mut self, counts: &[Counts], now_ms: i64) -> rusqlite::Result<usize> {
        let tx = self.conn.transaction()?;
        let mut changed = 0;
        {
            let mut stmt = tx.prepare(
                "UPDATE tracks SET plays = max(plays, ?2), skips = max(skips, ?4), \
                 played_ms = CASE WHEN ?3 IS NULL THEN played_ms \
                 ELSE max(coalesce(played_ms, ?3), ?3) END \
                 WHERE id = ?1 AND (plays < ?2 OR skips < ?4 \
                 OR (?3 IS NOT NULL AND (played_ms IS NULL OR played_ms < ?3)))",
            )?;
            for c in counts {
                let played = c.played_ms.filter(|ms| *ms > 0).map(|ms| ms.min(now_ms));
                changed += stmt.execute(params![c.id.0, c.plays, played, c.skips])?;
            }
        }
        tx.commit()?;
        Ok(changed)
    }
}

impl LibraryService {
    /// The history of the listens, for the listening statistics (KAN-50).
    pub fn listening_history(&self) -> Result<History, LibraryError> {
        Ok(self.reads().listening_history()?)
    }

    /// Listens of an exchange file, merged (`Index::merge_counts`).
    pub fn merge_counts(&self, counts: &[Counts]) -> Result<usize, LibraryError> {
        Ok(self.index().merge_counts(counts, store::now_ms())?)
    }

    /// What the player heard at `at_ms`, written; the track's listens after,
    /// for the list, when they changed.
    /// A file played in passing (KAN-74) has no listens: only the time
    /// played counts.
    pub fn hear(&self, heard: Heard, at_ms: i64) -> Result<Option<Counts>, LibraryError> {
        let mut index = self.index();
        Ok(match heard {
            Heard::Played(id) | Heard::Skipped(id) | Heard::Half(id) if Passing::is_passing(id) => {
                None
            }
            Heard::Played(id) => index.record_play(id, at_ms)?,
            Heard::Half(id) => {
                index.heard_half(id)?;
                None
            }
            Heard::Skipped(id) => index.record_skip(id)?,
            Heard::Listened(played) => {
                index.add_listened(at_ms, played)?;
                None
            }
        })
    }
}

/// Hears the player, and hands what it heard, stamped with the time, to a
/// thread of its own that writes it: the player goes on at once.
pub struct ListenLog(mpsc::Sender<(Heard, i64)>);

impl ListenLog {
    /// `write` runs on the thread, once for each thing heard, in order.
    pub fn start(mut write: impl FnMut(Heard, i64) + Send + 'static) -> Self {
        let (sender, heard) = mpsc::channel::<(Heard, i64)>();
        std::thread::spawn(move || {
            for (heard, at_ms) in heard {
                write(heard, at_ms);
            }
        });
        Self(sender)
    }
}

impl PlayerEvents for ListenLog {
    fn state(&self, _state: &PlayerState) {}

    fn position(&self, _position_ms: u64) {}

    fn heard(&self, heard: Heard) {
        // The thread ends only with Kanade.
        let _ = self.0.send((heard, store::now_ms()));
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};
    use std::time::Instant;

    use super::*;
    use crate::library::index::Changes;
    use crate::library::track::{FileStamp, Track};

    const NOW: i64 = 1_764_000_000_000;

    /// An index with these tracks, their ids in this order.
    fn index_with(titles: &[Option<&str>]) -> (Index, Vec<TrackId>) {
        filled(Index::open_in_memory().unwrap(), titles)
    }

    /// `index` given these tracks, their ids in this order.
    fn filled(mut index: Index, titles: &[Option<&str>]) -> (Index, Vec<TrackId>) {
        let tracks = titles
            .iter()
            .enumerate()
            .map(|(i, title)| {
                let mut track = Track::bare(
                    format!(r"D:\Musique\{i} - Fichier.flac"),
                    FileStamp {
                        size: 1,
                        modified_ms: 1,
                    },
                );
                track.title = title.map(str::to_owned);
                track.artist = Some("Artiste".to_owned());
                track.album = Some("Album".to_owned());
                track
            })
            .collect();
        index
            .apply(&Changes {
                insert: tracks,
                ..Changes::default()
            })
            .unwrap();
        let mut ids: Vec<TrackId> = index
            .known_under(Path::new(r"D:\Musique"))
            .unwrap()
            .into_values()
            .map(|k| k.id)
            .collect();
        ids.sort();
        (index, ids)
    }

    fn history(index: &Index) -> Vec<(i64, Option<i64>, String, Option<String>)> {
        let mut stmt = index
            .conn
            .prepare("SELECT at_ms, track_id, title, artist FROM listens ORDER BY rowid")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    #[test]
    fn a_play_is_counted_and_kept_with_the_tags_of_then() {
        let (mut index, ids) = index_with(&[Some("Un"), None]);
        assert_eq!(
            index.counts(ids[0]).unwrap(),
            Some(Counts {
                id: ids[0],
                plays: 0,
                played_ms: None,
                skips: 0
            })
        );
        let counts = index.record_play(ids[0], NOW).unwrap().unwrap();
        assert_eq!((counts.plays, counts.played_ms), (1, Some(NOW)));
        // The clock went back: the last play stays the latest.
        let counts = index.record_play(ids[0], NOW - 1_000).unwrap().unwrap();
        assert_eq!((counts.plays, counts.played_ms), (2, Some(NOW)));
        // No title tag: the file's name, as the list shows it.
        index.record_play(ids[1], NOW + 5).unwrap();
        // Retagged since: the history keeps the tags of then.
        index
            .conn
            .execute(
                "UPDATE tracks SET title = 'Autre' WHERE id = ?1",
                [ids[0].0],
            )
            .unwrap();
        let artist = Some("Artiste".to_owned());
        assert_eq!(
            history(&index),
            [
                (NOW, Some(ids[0].0), "Un".to_owned(), artist.clone()),
                (NOW - 1_000, Some(ids[0].0), "Un".to_owned(), artist.clone()),
                (NOW + 5, Some(ids[1].0), "1 - Fichier".to_owned(), artist),
            ]
        );
    }

    #[test]
    fn a_skip_is_counted_apart() {
        let (mut index, ids) = index_with(&[Some("Un")]);
        let counts = index.record_skip(ids[0]).unwrap().unwrap();
        assert_eq!((counts.plays, counts.played_ms, counts.skips), (0, None, 1));
        assert_eq!(index.record_skip(ids[0]).unwrap().unwrap().skips, 2);
        assert!(history(&index).is_empty());
    }

    #[test]
    fn the_counts_of_a_file_add_only_what_is_larger() {
        let (mut index, ids) = index_with(&[Some("Un"), Some("Deux"), Some("Trois")]);
        index.record_play(ids[0], NOW).unwrap();
        index.record_play(ids[0], NOW).unwrap();
        index.record_skip(ids[0]).unwrap();
        let counts = |id, plays, played_ms, skips| Counts {
            id,
            plays,
            played_ms,
            skips,
        };
        let changed = index
            .merge_counts(
                &[
                    // Fewer plays, an older last play, more skips.
                    counts(ids[0], 1, Some(NOW - 5), 4),
                    // Never played here; its last play is set to now at most.
                    counts(ids[1], 3, Some(NOW + 60_000), 0),
                    // Nothing larger: left as it is.
                    counts(ids[2], 0, None, 0),
                    counts(TrackId(999), 5, Some(NOW), 0),
                ],
                NOW,
            )
            .unwrap();
        assert_eq!(changed, 2);
        assert_eq!(
            index.counts(ids[0]).unwrap(),
            Some(counts(ids[0], 2, Some(NOW), 4))
        );
        assert_eq!(
            index.counts(ids[1]).unwrap(),
            Some(counts(ids[1], 3, Some(NOW), 0))
        );
        assert_eq!(
            index.counts(ids[2]).unwrap(),
            Some(counts(ids[2], 0, None, 0))
        );
        // A later play wins; a last play of 0 is none. Twice: nothing more.
        let later = [
            counts(ids[0], 0, Some(NOW + 1), 0),
            counts(ids[2], 1, Some(0), 0),
        ];
        assert_eq!(index.merge_counts(&later, NOW + 10).unwrap(), 2);
        assert_eq!(
            index.counts(ids[0]).unwrap().unwrap().played_ms,
            Some(NOW + 1)
        );
        assert_eq!(
            index.counts(ids[2]).unwrap(),
            Some(counts(ids[2], 1, None, 0))
        );
        assert_eq!(index.merge_counts(&later, NOW + 10).unwrap(), 0);
        // The history is the player's own: an import adds nothing to it.
        assert_eq!(history(&index).len(), 2);
    }

    #[test]
    fn a_track_that_left_the_index_keeps_its_history_by_its_tags() {
        let (mut index, ids) = index_with(&[Some("Un")]);
        index.record_play(ids[0], NOW).unwrap();
        index
            .conn
            .execute("DELETE FROM tracks WHERE id = ?1", [ids[0].0])
            .unwrap();
        assert_eq!(
            history(&index),
            [(NOW, None, "Un".to_owned(), Some("Artiste".to_owned()))]
        );
        // Heard while it left: nothing written.
        assert_eq!(index.record_play(ids[0], NOW).unwrap(), None);
        assert_eq!(index.record_skip(ids[0]).unwrap(), None);
        assert_eq!(history(&index).len(), 1);
    }

    #[test]
    fn the_time_played_adds_up_per_hour() {
        let (index, _) = index_with(&[]);
        let hour = NOW - NOW.rem_euclid(HOUR_MS);
        index.add_listened(hour, Duration::from_secs(60)).unwrap();
        index
            .add_listened(hour + HOUR_MS - 1, Duration::from_secs(30))
            .unwrap();
        index
            .add_listened(hour + HOUR_MS, Duration::from_millis(1_500))
            .unwrap();
        let mut stmt = index
            .conn
            .prepare("SELECT hour, ms FROM listening_hours ORDER BY hour")
            .unwrap();
        let hours: Vec<(i64, i64)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        let first = hour / HOUR_MS;
        assert_eq!(hours, [(first, 90_000), (first + 1, 1_500)]);
    }

    #[test]
    fn the_history_names_each_text_once_oldest_first() {
        let (mut index, ids) = index_with(&[Some("Un"), Some("Deux")]);
        assert_eq!(
            index.listening_history().unwrap(),
            History {
                texts: vec![String::new()],
                ..History::default()
            }
        );
        index.record_play(ids[1], NOW + 10).unwrap();
        index.record_play(ids[0], NOW).unwrap();
        index.record_play(ids[0], NOW + 20).unwrap();
        // Gone from the index since: kept, by its tags.
        index
            .conn
            .execute("DELETE FROM tracks WHERE id = ?1", [ids[1].0])
            .unwrap();
        // No album artist, no album for the last one.
        index
            .conn
            .execute(
                "INSERT INTO listens (at_ms, track_id, title, artist, album_artist, album) \
                 VALUES (?1, NULL, 'Trois', 'Album', NULL, '')",
                [NOW + 30],
            )
            .unwrap();
        index.add_listened(NOW, Duration::from_secs(90)).unwrap();
        index.add_listened(NOW - HOUR_MS, Duration::ZERO).unwrap();
        let history = index.listening_history().unwrap();
        assert_eq!(
            history.texts,
            ["", "Un", "Artiste", "Album", "Deux", "Trois"]
        );
        assert_eq!(
            history.listens,
            [
                (NOW, Some(ids[0]), 1, 2, 0, 3),
                (NOW + 10, None, 4, 2, 0, 3),
                (NOW + 20, Some(ids[0]), 1, 2, 0, 3),
                (NOW + 30, None, 5, 3, 0, 0),
            ]
        );
        // An hour without time played is left out.
        assert_eq!(history.hours, [(NOW.div_euclid(HOUR_MS), 90_000)]);
        // As the interface reads it: arrays, ids as numbers.
        let json = serde_json::to_value(&history).unwrap();
        assert_eq!(
            json["listens"][0],
            serde_json::json!([NOW, ids[0].0, 1, 2, 0, 3])
        );
        assert_eq!(json["listens"][1][1], serde_json::Value::Null);
        assert_eq!(
            json["hours"][0],
            serde_json::json!([NOW.div_euclid(HOUR_MS), 90_000])
        );
    }

    #[test]
    fn what_the_player_heard_is_written_on_a_thread_of_its_own() {
        let written = Arc::new(Mutex::new(Vec::new()));
        let kept = Arc::clone(&written);
        let (done, finished) = mpsc::channel();
        let log = ListenLog::start(move |heard, at_ms| {
            kept.lock().unwrap().push((heard, at_ms));
            if heard == Heard::Skipped(TrackId(2)) {
                done.send(()).unwrap();
            }
        });
        let before = store::now_ms();
        log.state(
            &crate::audio::Engine::new(
                crate::audio::engine::tests::Fake::default(),
                crate::audio::engine::tests::Shelf::default(),
                1,
            )
            .state(),
        );
        log.position(1_000);
        log.heard(Heard::Played(TrackId(1)));
        log.heard(Heard::Skipped(TrackId(2)));
        finished
            .recv_timeout(Duration::from_secs(5))
            .expect("written");
        let written = written.lock().unwrap();
        assert_eq!(
            written.iter().map(|(heard, _)| *heard).collect::<Vec<_>>(),
            [Heard::Played(TrackId(1)), Heard::Skipped(TrackId(2))]
        );
        assert!(written.iter().all(|(_, at)| *at >= before));
    }

    #[test]
    fn the_service_writes_what_was_heard() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        let service = LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            crate::library::scanner::Recorder::default(),
            crate::library::TooBroad::default(),
        );
        assert_eq!(service.hear(Heard::Played(TrackId(1)), NOW).unwrap(), None);
        assert_eq!(
            service
                .hear(Heard::Listened(Duration::from_secs(3)), NOW)
                .unwrap(),
            None
        );
        let ms: i64 = service
            .index()
            .conn
            .query_row("SELECT ms FROM listening_hours", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ms, 3_000);
    }

    /// Writing a play with a long history behind: 2,000 listens in the
    /// tests, 100,000 to measure, in release:
    /// `$env:KANADE_LISTENS=100000; cargo test --release --lib listens_cost -- --nocapture`.
    #[test]
    fn listens_cost() {
        let count: i64 = std::env::var("KANADE_LISTENS").map_or(2_000, |n| n.parse().unwrap());
        // On the disk, as Kanade writes it: each play a transaction of its own.
        let dir = tempfile::tempdir().unwrap();
        let opened = store::open(&dir.path().join("data"), store::now_ms()).unwrap();
        let (mut index, ids) = filled(opened.index, &[Some("Un"), Some("Deux")]);
        index
            .conn
            .execute(
                "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?1) \
                 INSERT INTO listens (at_ms, track_id, title, artist, album_artist, album) \
                 SELECT ?2 + i * 180000, ?3, 'Titre ' || (i % 5000), 'Artiste ' || (i % 300), \
                 NULL, 'Album ' || (i % 800) FROM n",
                params![count, NOW, ids[1].0],
            )
            .unwrap();
        let started = Instant::now();
        let plays = 100;
        for i in 0..plays {
            index.record_play(ids[0], NOW + i).unwrap();
        }
        let each = started.elapsed() / u32::try_from(plays).unwrap();
        let bytes: i64 = index
            .conn
            .query_row(
                "SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()",
                [],
                |r| r.get(0),
            )
            .unwrap();
        println!(
            "{count} listens: a play written in {each:?}, the database {} KB",
            bytes / 1024
        );
        assert_eq!(index.counts(ids[0]).unwrap().unwrap().plays, 100);
        // Instant: well under a frame, even on a busy machine.
        assert!(each < Duration::from_millis(50), "{each:?}");

        // Read for the statistics (KAN-50), with a year of hours.
        index
            .conn
            .execute(
                "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < 8760) \
                 INSERT INTO listening_hours (hour, ms) SELECT ?1 + i, 600000 FROM n",
                [NOW / HOUR_MS],
            )
            .unwrap();
        let started = Instant::now();
        let history = index.listening_history().unwrap();
        let read = started.elapsed();
        let json = serde_json::to_vec(&history).unwrap();
        println!(
            "the history read in {read:?}: {} listens, {} texts, {} KB of JSON",
            history.listens.len(),
            history.texts.len(),
            json.len() / 1024
        );
        assert_eq!(
            history.listens.len(),
            usize::try_from(count + plays).unwrap()
        );
        assert_eq!(history.hours.len(), 8760);
    }
}
