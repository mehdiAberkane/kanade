//! The journal of the tidyings (KAN-29): each file a tidying moved, in
//! order, to put them all back, even after Kanade was closed.
//!
//! A track moved goes into the index and the journal in one transaction:
//! the index has its new path at once, so the watcher, which sees the file
//! leave and arrive, finds nothing to read again.

use rusqlite::{OptionalExtension, params};
use serde::Serialize;

use super::index::{Index, TrackId};
use super::paths;

/// How many tidyings the journal keeps, the oldest forgotten first.
pub const KEEP_TIDYINGS: i64 = 100;

/// The settings' key of the template last used.
pub(super) const TEMPLATE: &str = "tidy_template";

/// A tidying that can be undone: the last one not undone yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TidyChange {
    pub id: i64,
    pub done_ms: i64,
    /// Files it moved, neighbours included.
    pub files: usize,
}

/// A file a tidying moved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Moved {
    /// Its track; none for a neighbour, or a track gone from the index.
    pub track: Option<TrackId>,
    pub from: String,
    pub to: String,
}

impl Index {
    /// A new tidying, made at `now_ms`: its id.
    pub fn start_tidy_change(&mut self, now_ms: i64) -> rusqlite::Result<i64> {
        self.conn
            .execute("INSERT INTO tidy_changes (done_ms) VALUES (?1)", [now_ms])?;
        Ok(self.conn.last_insert_rowid())
    }

    /// A file `change` moved, the `seq`-th: its track's new path in the
    /// index, and the move in the journal.
    pub fn record_tidy_move(
        &mut self,
        change: i64,
        seq: usize,
        moved: &Moved,
        replaces: Option<TrackId>,
    ) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        // The empty file a tidying cut short left, replaced (KAN-108).
        if let Some(old) = replaces {
            tx.execute("DELETE FROM tracks WHERE id = ?1", [old.0])?;
        }
        if let Some(id) = moved.track {
            tx.execute(
                "UPDATE tracks SET path = ?2 WHERE id = ?1",
                params![id.0, moved.to],
            )?;
        }
        tx.execute(
            "INSERT INTO tidy_moves (change_id, seq, track_id, from_path, to_path) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                change,
                i64::try_from(seq).unwrap_or(i64::MAX),
                moved.track.map(|t| t.0),
                moved.from,
                moved.to
            ],
        )?;
        tx.commit()
    }

    /// A file an undo put back: its track's path in the index again, if the
    /// track is still where the tidying put it.
    pub fn record_tidy_back(&mut self, moved: &Moved) -> rusqlite::Result<()> {
        let Some(id) = moved.track else { return Ok(()) };
        let Some(track) = self.track(id)? else {
            return Ok(());
        };
        if paths::same_path(&track.track.path, &moved.to) {
            self.conn.execute(
                "UPDATE tracks SET path = ?2 WHERE id = ?1",
                params![id.0, moved.from],
            )?;
        }
        Ok(())
    }

    /// The end of `change`: forgotten when it moved nothing, and the oldest
    /// tidyings past `KEEP_TIDYINGS` forgotten.
    pub fn end_tidy_change(&mut self, change: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "DELETE FROM tidy_changes WHERE id = ?1 \
             AND NOT EXISTS (SELECT 1 FROM tidy_moves WHERE change_id = ?1)",
            [change],
        )?;
        self.conn.execute(
            "DELETE FROM tidy_changes WHERE id <= \
             (SELECT id FROM tidy_changes ORDER BY id DESC LIMIT 1 OFFSET ?1)",
            [KEEP_TIDYINGS],
        )?;
        Ok(())
    }

    /// The last tidying not undone.
    pub fn last_tidy_change(&self) -> rusqlite::Result<Option<TidyChange>> {
        self.conn
            .query_row(
                "SELECT c.id, c.done_ms, COUNT(*) FROM tidy_changes c \
                 JOIN tidy_moves m ON m.change_id = c.id \
                 WHERE c.undone_ms IS NULL GROUP BY c.id ORDER BY c.id DESC LIMIT 1",
                [],
                |r| {
                    Ok(TidyChange {
                        id: r.get(0)?,
                        done_ms: r.get(1)?,
                        files: r.get::<_, i64>(2)?.try_into().unwrap_or(0),
                    })
                },
            )
            .optional()
    }

    /// The files `change` moved, in the order it moved them.
    pub fn tidy_moves(&self, change: i64) -> rusqlite::Result<Vec<Moved>> {
        let mut stmt = self.conn.prepare(
            "SELECT track_id, from_path, to_path FROM tidy_moves WHERE change_id = ?1 ORDER BY seq",
        )?;
        stmt.query_map([change], |r| {
            Ok(Moved {
                track: r.get::<_, Option<i64>>(0)?.map(TrackId),
                from: r.get(1)?,
                to: r.get(2)?,
            })
        })?
        .collect()
    }

    pub fn mark_tidy_change_undone(&mut self, change: i64, now_ms: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE tidy_changes SET undone_ms = ?2 WHERE id = ?1",
            params![change, now_ms],
        )?;
        Ok(())
    }

    /// The template last used to tidy; the one proposed first before.
    pub fn tidy_template(&self) -> rusqlite::Result<String> {
        Ok(self
            .json::<String>(TEMPLATE)?
            .unwrap_or_else(|| super::naming::DEFAULT_TEMPLATE.to_owned()))
    }

    /// The template of the last tidying; none before the first (KAN-47).
    pub fn chosen_tidy_template(&self) -> rusqlite::Result<Option<String>> {
        self.json::<String>(TEMPLATE)
    }

    pub fn save_tidy_template(&self, template: &str) -> rusqlite::Result<()> {
        self.save_json(TEMPLATE, &template)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::index::Changes;
    use crate::library::track::{FileStamp, Track};

    fn index_with(paths: &[&str]) -> (Index, Vec<TrackId>) {
        let mut index = Index::open_in_memory().unwrap();
        let tracks = paths
            .iter()
            .map(|p| {
                Track::bare(
                    (*p).to_owned(),
                    FileStamp {
                        size: 1,
                        modified_ms: 1,
                    },
                )
            })
            .collect();
        index
            .apply(&Changes {
                insert: tracks,
                ..Changes::default()
            })
            .unwrap();
        let ids = paths
            .iter()
            .map(|p| index.track_by_path(p).unwrap().unwrap().id)
            .collect();
        (index, ids)
    }

    #[test]
    fn keeps_the_moves_in_order_with_the_tracks_new_paths() {
        let (mut index, ids) = index_with(&[r"D:\M\a.flac"]);
        assert_eq!(index.last_tidy_change().unwrap(), None);
        let change = index.start_tidy_change(5).unwrap();
        let track = Moved {
            track: Some(ids[0]),
            from: r"D:\M\a.flac".into(),
            to: r"D:\M\X\01 - A.flac".into(),
        };
        let cover = Moved {
            track: None,
            from: r"D:\M\cover.jpg".into(),
            to: r"D:\M\X\cover.jpg".into(),
        };
        index.record_tidy_move(change, 0, &track, None).unwrap();
        index.record_tidy_move(change, 1, &cover, None).unwrap();
        index.end_tidy_change(change).unwrap();
        assert_eq!(index.track(ids[0]).unwrap().unwrap().track.path, track.to);
        assert_eq!(
            index.last_tidy_change().unwrap(),
            Some(TidyChange {
                id: change,
                done_ms: 5,
                files: 2
            })
        );
        assert_eq!(index.tidy_moves(change).unwrap(), [track.clone(), cover]);

        // Put back: the path again, unless the track moved since.
        index.record_tidy_back(&track).unwrap();
        assert_eq!(index.track(ids[0]).unwrap().unwrap().track.path, track.from);
        let elsewhere = Moved {
            to: r"D:\M\Y\a.flac".into(),
            ..track.clone()
        };
        index.record_tidy_back(&elsewhere).unwrap();
        assert_eq!(index.track(ids[0]).unwrap().unwrap().track.path, track.from);
        index
            .record_tidy_back(&Moved {
                track: None,
                ..track
            })
            .unwrap();
        index
            .record_tidy_back(&Moved {
                track: Some(TrackId(999)),
                from: String::new(),
                to: String::new(),
            })
            .unwrap();

        index.mark_tidy_change_undone(change, 9).unwrap();
        assert_eq!(index.last_tidy_change().unwrap(), None);
    }

    #[test]
    fn forgets_an_empty_tidying_and_the_oldest_ones() {
        let (mut index, _) = index_with(&[]);
        let empty = index.start_tidy_change(1).unwrap();
        index.end_tidy_change(empty).unwrap();
        assert!(index.tidy_moves(empty).unwrap().is_empty());
        let count = |index: &Index| -> i64 {
            index
                .conn
                .query_row("SELECT COUNT(*) FROM tidy_changes", [], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(count(&index), 0);
        for n in 0..KEEP_TIDYINGS + 5 {
            let change = index.start_tidy_change(n).unwrap();
            let moved = Moved {
                track: None,
                from: format!("a{n}"),
                to: format!("b{n}"),
            };
            index.record_tidy_move(change, 0, &moved, None).unwrap();
            index.end_tidy_change(change).unwrap();
        }
        assert_eq!(count(&index), KEEP_TIDYINGS);
        assert_eq!(
            index.last_tidy_change().unwrap().unwrap().done_ms,
            KEEP_TIDYINGS + 4
        );
    }

    #[test]
    fn keeps_the_template_last_used() {
        let (index, _) = index_with(&[]);
        assert_eq!(
            index.tidy_template().unwrap(),
            super::super::naming::DEFAULT_TEMPLATE
        );
        index.save_tidy_template(r"{artiste}\{titre}").unwrap();
        assert_eq!(index.tidy_template().unwrap(), r"{artiste}\{titre}");
    }
}
