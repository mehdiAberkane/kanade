//! The journal of the tag changes (KAN-7): for each file a change wrote,
//! the values it held and the ones written, to undo a change. Its history
//! is shown change by change, with the items each wrote (KAN-54).
//!
//! A file written goes into the index and the journal in one transaction:
//! the index has its new tags and stamp at once, so the watcher, which sees
//! the file change, finds nothing to read again.

use std::path::Path;

use rusqlite::{OptionalExtension, params};
use serde::Serialize;

use super::index::{Index, Print, TrackId, update_tracks};
use super::tag_write::{Key, Values, Written};

/// How many changes the journal keeps, the oldest forgotten first.
pub const KEEP_CHANGES: i64 = 100;

/// The files of a change the history sends at once (KAN-54).
pub const FILES_PAGE: usize = 100;

/// The items the files of change `c.id` wrote, as a JSON list of `Key`
/// names: kept with the change at its end (`keys`), so the history reads
/// no file's values.
const KEYS_OF_CHANGE: &str = "SELECT json_group_array(DISTINCT j.key) \
     FROM tag_edits e, json_each(e.after) j WHERE e.change_id = c.id";

/// A change of tags as its history shows it (KAN-54).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PastChange {
    pub id: i64,
    pub done_ms: i64,
    /// When it was undone; none while it can be.
    pub undone_ms: Option<i64>,
    /// Files it wrote, still in the index.
    pub files: usize,
    /// The items it wrote, in `Key`'s order.
    pub keys: Vec<Key>,
}

/// A file a change wrote, as its history shows it: the path is only shown,
/// never sent back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PastEdit {
    pub id: TrackId,
    /// The file's name, without its folder…
    pub name: String,
    /// …and the whole path.
    pub path: String,
    pub before: Values,
    pub after: Values,
}

/// A page of the files of a change, and how many it wrote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PastFiles {
    pub files: Vec<PastEdit>,
    pub total: usize,
}

/// A change of tags that can be undone: the last one not undone yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagChange {
    pub id: i64,
    pub done_ms: i64,
    /// Files it wrote.
    pub files: usize,
}

/// A file a change wrote: the values it held, and the ones written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Edit {
    pub track: TrackId,
    pub before: Values,
    pub after: Values,
}

fn json(values: &Values) -> rusqlite::Result<String> {
    serde_json::to_string(values).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))
}

fn from_json<T: serde::de::DeserializeOwned>(json: &str) -> rusqlite::Result<T> {
    serde_json::from_str(json).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })
}

fn values(json: &str) -> rusqlite::Result<Values> {
    from_json(json)
}

impl Index {
    /// A new change of tags, made at `now_ms`: its id.
    pub fn start_tag_change(&mut self, now_ms: i64) -> rusqlite::Result<i64> {
        self.conn
            .execute("INSERT INTO tag_changes (done_ms) VALUES (?1)", [now_ms])?;
        Ok(self.conn.last_insert_rowid())
    }

    /// A file `change` wrote: its new tags and stamp in the index, and what
    /// it held in the journal.
    pub fn record_tag_edit(
        &mut self,
        change: i64,
        id: TrackId,
        written: &Written,
    ) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        update_tracks(&tx, &[(id, written.track.clone())], Print::Reset)?;
        tx.execute(
            "INSERT INTO tag_edits (change_id, track_id, before, after) VALUES (?1, ?2, ?3, ?4)",
            params![change, id.0, json(&written.before)?, json(&written.after)?],
        )?;
        tx.commit()
    }

    /// A file an undo wrote: its new tags and stamp in the index.
    pub fn record_tag_undo(&mut self, id: TrackId, written: &Written) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        update_tracks(&tx, &[(id, written.track.clone())], Print::Reset)?;
        tx.commit()
    }

    /// The end of `change`: forgotten when it wrote nothing, else the items
    /// it wrote kept with it; and the oldest changes past `KEEP_CHANGES`
    /// forgotten.
    pub fn end_tag_change(&mut self, change: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "DELETE FROM tag_changes WHERE id = ?1 \
             AND NOT EXISTS (SELECT 1 FROM tag_edits WHERE change_id = ?1)",
            [change],
        )?;
        self.conn.execute(
            &format!("UPDATE tag_changes AS c SET keys = ({KEYS_OF_CHANGE}) WHERE c.id = ?1"),
            [change],
        )?;
        self.conn.execute(
            "DELETE FROM tag_changes WHERE id <= \
             (SELECT id FROM tag_changes ORDER BY id DESC LIMIT 1 OFFSET ?1)",
            [KEEP_CHANGES],
        )?;
        Ok(())
    }

    /// The last change not undone that still has files (their tracks may
    /// have left the index since).
    pub fn last_tag_change(&self) -> rusqlite::Result<Option<TagChange>> {
        self.conn
            .query_row(
                "SELECT c.id, c.done_ms, COUNT(*) FROM tag_changes c \
                 JOIN tag_edits e ON e.change_id = c.id \
                 WHERE c.undone_ms IS NULL GROUP BY c.id ORDER BY c.id DESC LIMIT 1",
                [],
                |r| {
                    Ok(TagChange {
                        id: r.get(0)?,
                        done_ms: r.get(1)?,
                        files: r.get::<_, i64>(2)?.try_into().unwrap_or(0),
                    })
                },
            )
            .optional()
    }

    /// The files `change` wrote.
    pub fn tag_edits(&self, change: i64) -> rusqlite::Result<Vec<Edit>> {
        let mut stmt = self.conn.prepare(
            "SELECT track_id, before, after FROM tag_edits WHERE change_id = ?1 ORDER BY track_id",
        )?;
        stmt.query_map([change], |r| {
            Ok(Edit {
                track: TrackId(r.get(0)?),
                before: values(&r.get::<_, String>(1)?)?,
                after: values(&r.get::<_, String>(2)?)?,
            })
        })?
        .collect()
    }

    /// `change` undone at `now_ms`: the next undo goes to the one before.
    pub fn mark_tag_change_undone(&mut self, change: i64, now_ms: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE tag_changes SET undone_ms = ?2 WHERE id = ?1",
            params![change, now_ms],
        )?;
        Ok(())
    }

    /// `change`, when it can still be undone: not undone yet, with files
    /// (KAN-54: an older change than the last one).
    pub fn undoable_tag_change(&self, change: i64) -> rusqlite::Result<Option<i64>> {
        self.conn
            .query_row(
                "SELECT c.id FROM tag_changes c WHERE c.id = ?1 AND c.undone_ms IS NULL \
                 AND EXISTS (SELECT 1 FROM tag_edits e WHERE e.change_id = c.id)",
                [change],
                |r| r.get(0),
            )
            .optional()
    }

    /// The changes kept that still have files, the last one first. One that
    /// never ended (Kanade closed while writing) has its items read from
    /// its files.
    pub fn tag_history(&self) -> rusqlite::Result<Vec<PastChange>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT c.id, c.done_ms, c.undone_ms, \
             (SELECT COUNT(*) FROM tag_edits e WHERE e.change_id = c.id), \
             COALESCE(c.keys, ({KEYS_OF_CHANGE})) \
             FROM tag_changes c \
             WHERE EXISTS (SELECT 1 FROM tag_edits e WHERE e.change_id = c.id) \
             ORDER BY c.id DESC"
        ))?;
        stmt.query_map([], |r| {
            // A key Kanade no longer writes is left aside (`Key::named`).
            let names: Vec<String> = from_json(&r.get::<_, String>(4)?)?;
            let mut keys: Vec<Key> = names.iter().filter_map(|name| Key::named(name)).collect();
            keys.sort_unstable();
            keys.dedup();
            Ok(PastChange {
                id: r.get(0)?,
                done_ms: r.get(1)?,
                undone_ms: r.get(2)?,
                files: r.get::<_, i64>(3)?.try_into().unwrap_or(0),
                keys,
            })
        })?
        .collect()
    }

    /// The files `change` wrote, `FILES_PAGE` from the `from`th, in the
    /// order it wrote them.
    pub fn tag_change_files(&self, change: i64, from: usize) -> rusqlite::Result<PastFiles> {
        let total: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM tag_edits WHERE change_id = ?1",
            [change],
            |r| r.get(0),
        )?;
        let mut stmt = self.conn.prepare(
            "SELECT e.track_id, t.path, e.before, e.after FROM tag_edits e \
             JOIN tracks t ON t.id = e.track_id WHERE e.change_id = ?1 \
             ORDER BY e.rowid LIMIT ?2 OFFSET ?3",
        )?;
        let page = i64::try_from(FILES_PAGE).unwrap_or(i64::MAX);
        let from = i64::try_from(from).unwrap_or(i64::MAX);
        let files = stmt
            .query_map(params![change, page, from], |r| {
                let path: String = r.get(1)?;
                Ok(PastEdit {
                    id: TrackId(r.get(0)?),
                    name: Path::new(&path)
                        .file_name()
                        .map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
                    path,
                    before: values(&r.get::<_, String>(2)?)?,
                    after: values(&r.get::<_, String>(3)?)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(PastFiles {
            files,
            total: total.try_into().unwrap_or(0),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::index::Changes;
    use crate::library::track::{FileStamp, Track};

    fn track(path: &str, title: &str) -> Track {
        let mut track = Track::bare(
            path.to_owned(),
            FileStamp {
                size: 1,
                modified_ms: 1,
            },
        );
        track.title = Some(title.to_owned());
        track
    }

    fn title(value: &str) -> Values {
        Values([(Key::Title, vec![value.to_owned()])].into())
    }

    fn index_with(paths: &[&str]) -> (Index, Vec<TrackId>) {
        let mut index = Index::open_in_memory().unwrap();
        index
            .apply(&Changes {
                insert: paths.iter().map(|p| track(p, "Old")).collect(),
                ..Changes::default()
            })
            .unwrap();
        let ids = paths
            .iter()
            .map(|p| index.track_by_path(p).unwrap().unwrap().id)
            .collect();
        (index, ids)
    }

    fn written(path: &str, new: &str) -> Written {
        Written {
            before: title("Old"),
            after: title(new),
            track: track(path, new),
        }
    }

    #[test]
    fn keeps_what_each_file_held_and_undoes_the_last_change_first() {
        let (mut index, ids) = index_with(&[r"C:\a.mp3", r"C:\b.mp3"]);
        assert_eq!(index.last_tag_change().unwrap(), None);

        let first = index.start_tag_change(10).unwrap();
        index
            .record_tag_edit(first, ids[0], &written(r"C:\a.mp3", "New"))
            .unwrap();
        index.end_tag_change(first).unwrap();
        // The index has the file as written.
        let a = index.track(ids[0]).unwrap().unwrap();
        assert_eq!(a.track.title.as_deref(), Some("New"));

        let second = index.start_tag_change(20).unwrap();
        for (id, path) in ids.iter().zip([r"C:\a.mp3", r"C:\b.mp3"]) {
            index
                .record_tag_edit(second, *id, &written(path, "Newer"))
                .unwrap();
        }
        index.end_tag_change(second).unwrap();
        assert_eq!(
            index.last_tag_change().unwrap(),
            Some(TagChange {
                id: second,
                done_ms: 20,
                files: 2
            })
        );
        let edits = index.tag_edits(second).unwrap();
        assert_eq!(edits.len(), 2);
        assert_eq!(edits[0].track, ids[0]);
        assert_eq!(edits[0].before, title("Old"));
        assert_eq!(edits[0].after, title("Newer"));

        index.mark_tag_change_undone(second, 30).unwrap();
        index
            .record_tag_undo(ids[1], &written(r"C:\b.mp3", "Old"))
            .unwrap();
        assert_eq!(index.last_tag_change().unwrap().unwrap().id, first);
        let b = index.track(ids[1]).unwrap().unwrap();
        assert_eq!(b.track.title.as_deref(), Some("Old"));
    }

    /// KAN-130: lyrics written while Kanade wrote them (KAN-64) are left
    /// aside, the rest of their change shown and undone as before.
    #[test]
    fn leaves_aside_the_items_kanade_no_longer_writes() {
        let paths = [r"C:\Musique\a.mp3"];
        let (mut index, ids) = index_with(&paths);
        let change = index.start_tag_change(10).unwrap();
        index
            .record_tag_edit(change, ids[0], &written(paths[0], "New"))
            .unwrap();
        index.end_tag_change(change).unwrap();
        index
            .conn
            .execute_batch(
                r#"UPDATE tag_edits SET
                     before = '{"lyrics":[],"title":["Old"]}',
                     after = '{"lyrics":["So what"],"title":["New"]}';
                   UPDATE tag_changes SET keys = '["lyrics","title"]';"#,
            )
            .unwrap();
        assert_eq!(index.tag_history().unwrap()[0].keys, [Key::Title]);
        let edits = index.tag_edits(change).unwrap();
        assert_eq!(
            (&edits[0].before, &edits[0].after),
            (&title("Old"), &title("New"))
        );
        let files = index.tag_change_files(change, 0).unwrap();
        assert_eq!(files.files[0].after, title("New"));
        assert_eq!(Key::named("genre"), Some(Key::Genre));
        assert_eq!(Key::named("lyrics"), None);
    }

    /// KAN-54: the history, the last change first, with the items each
    /// wrote, and its files in the order they were written.
    #[test]
    fn shows_each_change_the_last_first_with_its_items_and_files() {
        let paths = [r"C:\Musique\b.mp3", r"C:\Musique\a.mp3"];
        let (mut index, ids) = index_with(&paths);
        assert!(index.tag_history().unwrap().is_empty());
        let first = index.start_tag_change(10).unwrap();
        for (id, path) in ids.iter().zip(paths) {
            index
                .record_tag_edit(first, *id, &written(path, "New"))
                .unwrap();
        }
        index.end_tag_change(first).unwrap();
        let second = index.start_tag_change(20).unwrap();
        let genre = Written {
            before: Values([(Key::Genre, vec![]), (Key::Title, vec!["New".to_owned()])].into()),
            after: Values(
                [
                    (Key::Genre, vec!["Jazz".to_owned()]),
                    (Key::Title, vec!["Newer".to_owned()]),
                ]
                .into(),
            ),
            track: track(paths[1], "Newer"),
        };
        index.record_tag_edit(second, ids[1], &genre).unwrap();
        index.end_tag_change(second).unwrap();
        index.mark_tag_change_undone(second, 30).unwrap();
        // One that never ended (Kanade closed meanwhile): its items read
        // from its files.
        let third = index.start_tag_change(40).unwrap();
        index
            .record_tag_edit(third, ids[0], &written(paths[0], "Last"))
            .unwrap();

        let change = |id, done_ms, undone_ms, files, keys| PastChange {
            id,
            done_ms,
            undone_ms,
            files,
            keys,
        };
        assert_eq!(
            index.tag_history().unwrap(),
            [
                change(third, 40, None, 1, vec![Key::Title]),
                change(second, 20, Some(30), 1, vec![Key::Title, Key::Genre]),
                change(first, 10, None, 2, vec![Key::Title]),
            ]
        );

        let files = index.tag_change_files(first, 0).unwrap();
        assert_eq!(files.total, 2);
        let names: Vec<&str> = files.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["b.mp3", "a.mp3"]);
        assert_eq!(files.files[0].id, ids[0]);
        assert_eq!(files.files[0].path, paths[0]);
        assert_eq!(files.files[0].before, title("Old"));
        assert_eq!(files.files[0].after, title("New"));
        assert_eq!(index.tag_change_files(first, 1).unwrap().files.len(), 1);
        assert!(index.tag_change_files(first, 2).unwrap().files.is_empty());

        // Undone already, or unknown: nothing to undo.
        assert_eq!(index.undoable_tag_change(first).unwrap(), Some(first));
        assert_eq!(index.undoable_tag_change(second).unwrap(), None);
        assert_eq!(index.undoable_tag_change(third + 1).unwrap(), None);
    }

    #[test]
    fn forgets_a_change_that_wrote_nothing_and_the_oldest_ones() {
        let (mut index, ids) = index_with(&[r"C:\a.mp3"]);
        let empty = index.start_tag_change(1).unwrap();
        index.end_tag_change(empty).unwrap();
        let count = |index: &Index| -> i64 {
            index
                .conn
                .query_row("SELECT COUNT(*) FROM tag_changes", [], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(count(&index), 0);

        for n in 0..=KEEP_CHANGES {
            let change = index.start_tag_change(n).unwrap();
            index
                .record_tag_edit(change, ids[0], &written(r"C:\a.mp3", "New"))
                .unwrap();
            index.end_tag_change(change).unwrap();
        }
        assert_eq!(count(&index), KEEP_CHANGES);
        let edits: i64 = index
            .conn
            .query_row("SELECT COUNT(*) FROM tag_edits", [], |r| r.get(0))
            .unwrap();
        assert_eq!(edits, KEEP_CHANGES);
    }

    #[test]
    fn a_track_that_leaves_the_index_leaves_the_journal() {
        let (mut index, ids) = index_with(&[r"C:\a.mp3"]);
        let change = index.start_tag_change(1).unwrap();
        index
            .record_tag_edit(change, ids[0], &written(r"C:\a.mp3", "New"))
            .unwrap();
        index.end_tag_change(change).unwrap();
        index
            .apply(&Changes {
                remove: vec![ids[0]],
                ..Changes::default()
            })
            .unwrap();
        assert_eq!(index.last_tag_change().unwrap(), None);
        assert!(index.tag_edits(change).unwrap().is_empty());
    }

    #[test]
    fn a_damaged_journal_row_is_an_error() {
        let (mut index, ids) = index_with(&[r"C:\a.mp3"]);
        let change = index.start_tag_change(1).unwrap();
        index
            .conn
            .execute(
                "INSERT INTO tag_edits (change_id, track_id, before, after) \
                 VALUES (?1, ?2, 'not json', '{}')",
                params![change, ids[0].0],
            )
            .unwrap();
        assert!(index.tag_edits(change).is_err());
    }
}
