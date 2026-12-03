//! The listens (KAN-48): how many times the built-in player played and
//! skipped each track, and when it last played it, on the track's row (a
//! moved or renamed file keeps them); a dated history of the playbacks,
//! each with the tags the track had then; and the time played per hour.
//! The player says what it heard (`audio::listening`); a thread of its own
//! writes it here (`ListenLog`), so that the player never waits for the
//! database. Each playback is one row added: nothing is written again.

use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::index::{Index, TrackId};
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
        tx.execute(
            "INSERT INTO listens (at_ms, track_id, title, artist, album_artist, album) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![at_ms, id.0, title, artist, album_artist, album],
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
            Heard::Played(id) | Heard::Skipped(id) if Passing::is_passing(id) => None,
            Heard::Played(id) => index.record_play(id, at_ms)?,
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
            opened.index,
            store::open_writer(&data).unwrap(),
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
    }
}
