//! The schema of `kanade.db`, as numbered steps. A database at version N gets
//! the steps after N, each in its own transaction; a new one gets them all.
//! To change the schema, add a step: never edit one that has shipped, and
//! give it a test that starts from a database of the previous version.
//!
//! Tables: `tracks` is the registry of the tracks, with their stable ids
//! (precious: the user's data will point at them), and their tags as the
//! last scan read them; `track_names` holds the artists and the genres after
//! the first of each. `libraries` are the folders the user follows, with
//! the errors of their last scan in `scan_errors`; `settings` holds the
//! user's choices; `playlists` hold tracks by their id, in
//! `playlist_folders`; `listens` is the history of what the built-in player
//! played, and `listening_hours` the time it played.

use rusqlite::Connection;

use super::{StoreError, user_version};

/// The version the steps below lead to.
pub const LATEST_VERSION: i32 = 27;

struct Migration {
    version: i32,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[
    // KAN-1: the tracks, named by their path.
    Migration {
        version: 1,
        sql: "
CREATE TABLE tracks (
    path          TEXT PRIMARY KEY NOT NULL,
    size          INTEGER NOT NULL,
    modified_ms   INTEGER NOT NULL,
    format        TEXT NOT NULL,
    title         TEXT,
    artist        TEXT,
    album_artist  TEXT,
    album         TEXT,
    track_number  INTEGER,
    disc_number   INTEGER,
    year          INTEGER,
    genre         TEXT,
    duration_ms   INTEGER,
    bitrate_kbps  INTEGER,
    has_cover     INTEGER NOT NULL
);",
    },
    // KAN-21: a stable id per track (AUTOINCREMENT: never given again), the
    // path unique, and a status for files gone or unreadable. Existing
    // tracks are kept, in path order, all present.
    Migration {
        version: 2,
        sql: "
ALTER TABLE tracks RENAME TO tracks_v1;
CREATE TABLE tracks (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    path            TEXT NOT NULL UNIQUE,
    size            INTEGER NOT NULL,
    modified_ms     INTEGER NOT NULL,
    format          TEXT NOT NULL,
    title           TEXT,
    artist          TEXT,
    album_artist    TEXT,
    album           TEXT,
    track_number    INTEGER,
    disc_number     INTEGER,
    year            INTEGER,
    genre           TEXT,
    duration_ms     INTEGER,
    bitrate_kbps    INTEGER,
    has_cover       INTEGER NOT NULL,
    status          TEXT NOT NULL DEFAULT 'present'
                    CHECK (status IN ('present', 'unreadable', 'missing')),
    status_since_ms INTEGER,
    status_reason   TEXT
);
INSERT INTO tracks (path, size, modified_ms, format, title, artist, album_artist, album,
                    track_number, disc_number, year, genre, duration_ms, bitrate_kbps, has_cover)
SELECT path, size, modified_ms, format, title, artist, album_artist, album,
       track_number, disc_number, year, genre, duration_ms, bitrate_kbps, has_cover
FROM tracks_v1 ORDER BY path;
DROP TABLE tracks_v1;
CREATE INDEX tracks_by_size ON tracks (size);",
    },
    // KAN-24: why an unreadable file could not be read. 'access' (locked):
    // tried again at each scan; 'content' or 'panic' (damaged): only once
    // the file changes. The unreadable tracks of before were all retried.
    Migration {
        version: 3,
        sql: "
ALTER TABLE tracks ADD COLUMN status_kind TEXT
    CHECK (status_kind IN ('access', 'content', 'panic'));
UPDATE tracks SET status_kind = 'access' WHERE status = 'unreadable';",
    },
    // KAN-2: the libraries. A track belongs to the library whose root holds
    // its path; `root_key` (paths::compare_key) makes one folder written
    // two ways a single library. `last_scan` is the JSON of LastScan.
    Migration {
        version: 4,
        sql: "
CREATE TABLE libraries (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    name      TEXT NOT NULL,
    root      TEXT NOT NULL,
    root_key  TEXT NOT NULL UNIQUE,
    added_ms  INTEGER NOT NULL,
    last_scan TEXT
);
CREATE TABLE scan_errors (
    library_id INTEGER NOT NULL REFERENCES libraries (id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    message    TEXT NOT NULL
);
CREATE INDEX scan_errors_by_library ON scan_errors (library_id);
CREATE TABLE settings (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
);",
    },
    // KAN-3: when each track was first indexed, for the list's « Ajouté le »
    // column. Unknown for the tracks indexed before: left empty.
    Migration {
        version: 5,
        sql: "ALTER TABLE tracks ADD COLUMN added_ms INTEGER;",
    },
    // KAN-27: whether each library's folder is watched while Kanade is open;
    // on for every library, those added before included.
    Migration {
        version: 6,
        sql: "ALTER TABLE libraries ADD COLUMN watch INTEGER NOT NULL DEFAULT 1;",
    },
    // KAN-32: each track's favourite and rating (0 to 5 stars, 0 for none),
    // on its row: a moved or renamed file keeps its row, so they follow it.
    Migration {
        version: 7,
        sql: "
ALTER TABLE tracks ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tracks ADD COLUMN rating INTEGER NOT NULL DEFAULT 0;",
    },
    // KAN-43: what each library leaves out (the JSON of Exclusions), and
    // since when a track is left out: hidden, then gone after KEEP_GONE_MS.
    Migration {
        version: 8,
        sql: "
ALTER TABLE libraries ADD COLUMN exclusions TEXT;
ALTER TABLE tracks ADD COLUMN excluded_ms INTEGER;",
    },
    // KAN-7: the changes of tags written into the files, and for each file
    // the values it held and the ones written (JSON of tag_write::Values),
    // to undo a change. A track that leaves the index leaves the journal.
    Migration {
        version: 9,
        sql: "
CREATE TABLE tag_changes (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    done_ms   INTEGER NOT NULL,
    undone_ms INTEGER
);
CREATE TABLE tag_edits (
    change_id INTEGER NOT NULL REFERENCES tag_changes (id) ON DELETE CASCADE,
    track_id  INTEGER NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
    before    TEXT NOT NULL,
    after     TEXT NOT NULL,
    PRIMARY KEY (change_id, track_id)
);
CREATE INDEX tag_edits_track ON tag_edits (track_id);",
    },
    // KAN-41: the print of each track's sound (library/fingerprint.rs), to
    // find a file moved and retagged: none yet for every track (NULL, made
    // in the background), 0 for a file without one. The index serves the
    // search of a gone track by format and duration: only printed ones.
    Migration {
        version: 10,
        sql: "
ALTER TABLE tracks ADD COLUMN print INTEGER;
CREATE INDEX tracks_sound ON tracks (format, duration_ms) WHERE print IS NOT NULL AND print != 0;",
    },
    // KAN-29: the tidyings of the files after their tags, and each file
    // they moved, in order, to put them back. A track that leaves the
    // index keeps its moves, as a plain file's: they can still be undone.
    Migration {
        version: 11,
        sql: "
CREATE TABLE tidy_changes (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    done_ms   INTEGER NOT NULL,
    undone_ms INTEGER
);
CREATE TABLE tidy_moves (
    change_id INTEGER NOT NULL REFERENCES tidy_changes (id) ON DELETE CASCADE,
    seq       INTEGER NOT NULL,
    track_id  INTEGER REFERENCES tracks (id) ON DELETE SET NULL,
    from_path TEXT NOT NULL,
    to_path   TEXT NOT NULL,
    PRIMARY KEY (change_id, seq)
);",
    },
    // KAN-31: the playlists, in folders or not, and their tracks by id, in
    // order, each once. Names are unique without case (`name_key`). A track
    // in a playlist stays in the index (scan.rs); one that leaves it, with
    // its library, leaves its playlists.
    Migration {
        version: 12,
        sql: "
CREATE TABLE playlist_folders (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    name     TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE
);
CREATE TABLE playlists (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    name_key   TEXT NOT NULL UNIQUE,
    folder_id  INTEGER REFERENCES playlist_folders (id) ON DELETE SET NULL,
    changed_ms INTEGER NOT NULL
);
CREATE TABLE playlist_tracks (
    playlist_id INTEGER NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
    position    INTEGER NOT NULL,
    track_id    INTEGER NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
    PRIMARY KEY (playlist_id, track_id)
);
CREATE INDEX playlist_tracks_track ON playlist_tracks (track_id);",
    },
    // KAN-26: what the list shows of the sound (quality columns) and the
    // composer; the rest of what is read, as JSON (track.rs, TrackDetails);
    // and the version of the reading. The rows of before have version 0:
    // the next scan reads their files again, keeping their prints.
    Migration {
        version: 13,
        sql: "
ALTER TABLE tracks ADD COLUMN composer TEXT;
ALTER TABLE tracks ADD COLUMN sample_rate INTEGER;
ALTER TABLE tracks ADD COLUMN bit_depth INTEGER;
ALTER TABLE tracks ADD COLUMN codec TEXT;
ALTER TABLE tracks ADD COLUMN lossless INTEGER;
ALTER TABLE tracks ADD COLUMN details TEXT;
ALTER TABLE tracks ADD COLUMN read_version INTEGER NOT NULL DEFAULT 0;",
    },
    // KAN-37: a `.lrc` file beside the track, named like it. The rows of
    // before have none: the next scan of their folder finds theirs.
    Migration {
        version: 14,
        sql: "ALTER TABLE tracks ADD COLUMN lrc INTEGER NOT NULL DEFAULT 0;",
    },
    // KAN-48: how many times the built-in player played and skipped each
    // track, and when it last played it; the history of the playbacks, each
    // with the tags the track had, kept when the track leaves the index;
    // the time played per hour (ms since 1970 / 3,600,000), which the
    // interface groups into its own days.
    Migration {
        version: 15,
        sql: "
ALTER TABLE tracks ADD COLUMN plays INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tracks ADD COLUMN played_ms INTEGER;
ALTER TABLE tracks ADD COLUMN skips INTEGER NOT NULL DEFAULT 0;
CREATE TABLE listens (
    at_ms        INTEGER NOT NULL,
    track_id     INTEGER REFERENCES tracks (id) ON DELETE SET NULL,
    title        TEXT NOT NULL,
    artist       TEXT,
    album_artist TEXT,
    album        TEXT
);
CREATE INDEX listens_at ON listens (at_ms);
CREATE INDEX listens_track ON listens (track_id);
CREATE TABLE listening_hours (
    hour INTEGER PRIMARY KEY,
    ms   INTEGER NOT NULL
);",
    },
    // KAN-54: the tag items each change of tags wrote, for its history: a
    // JSON list of tag_write::Key names, written at the change's end, and
    // here for the changes before.
    Migration {
        version: 16,
        sql: "
ALTER TABLE tag_changes ADD COLUMN keys TEXT;
UPDATE tag_changes SET keys = (
    SELECT json_group_array(DISTINCT j.key) FROM tag_edits e, json_each(e.after) j
    WHERE e.change_id = tag_changes.id
);",
    },
    // KAN-57: a playlist by rule holds no tracks but its rule (JSON, the
    // `rules::Rule` of the interface), worked out each time it is read.
    // The playlists of before are by hand: no rule.
    Migration {
        version: 17,
        sql: "ALTER TABLE playlists ADD COLUMN rule TEXT;",
    },
    // KAN-98: an MP4 whose index comes after its sound was opened without
    // seeking, and got no print (0). Printed again in the background.
    Migration {
        version: 18,
        sql: "UPDATE tracks SET print = NULL WHERE print = 0 AND format = 'MP4';",
    },
    // KAN-85: the tracks under a folder read through an index on
    // `lower(path)` (paths::lower_range_under), where LIKE read the whole
    // table; and an index on each foreign key that had none, so that a
    // track or a folder of playlists removed reads no whole table.
    Migration {
        version: 19,
        sql: "
CREATE INDEX tracks_path_lower ON tracks (lower(path));
CREATE INDEX tidy_moves_track ON tidy_moves (track_id);
CREATE INDEX playlists_folder ON playlists (folder_id);",
    },
    // KAN-105: the FNV-1a of the whole file the duplicates compare, with
    // the size and date of the file hashed: read again only once they
    // change. NULL: not hashed yet.
    Migration {
        version: 20,
        sql: "
ALTER TABLE tracks ADD COLUMN whole_hash INTEGER;
ALTER TABLE tracks ADD COLUMN whole_size INTEGER;
ALTER TABLE tracks ADD COLUMN whole_ms INTEGER;",
    },
    // KAN-106: the prints' round reads the tracks without a print
    // (fingerprint::to_print) through an index of their own, where it
    // went through the whole table.
    Migration {
        version: 21,
        sql: "CREATE INDEX tracks_unprinted ON tracks (id) WHERE print IS NULL;",
    },
    // KAN-102: why a file does not read, in a word (unreadable::ReadCause).
    // The tracks marked before have none: the next scan reads their files
    // once more, and only theirs.
    Migration {
        version: 22,
        sql: "ALTER TABLE tracks ADD COLUMN status_cause TEXT;",
    },
    // KAN-95: where each listen is on its way to ListenBrainz
    // (library/listenbrainz.rs, `sending`). NULL, as the listens of before:
    // kept here, sent only if the user asks for the history to be. An index
    // of those that wait, read before each request.
    Migration {
        version: 23,
        sql: "
ALTER TABLE listens ADD COLUMN sending INTEGER;
CREATE INDEX listens_waiting ON listens (at_ms) WHERE sending = 1;",
    },
    // KAN-99: an MP3 in a WAV, and a sound behind a damaged ID3 tag, were
    // not decoded, and got no print (0). Printed again in the background,
    // with the few files of these formats that still have none.
    Migration {
        version: 24,
        sql: "UPDATE tracks SET print = NULL \
              WHERE print = 0 AND format IN ('MP3', 'WAV', 'FLAC');",
    },
    // KAN-101: Opus files are decoded now. Printed in the background; read
    // again by the next scan too, for their own gains (R128), which nothing
    // looked at before.
    Migration {
        version: 25,
        sql: "UPDATE tracks SET print = NULL WHERE print = 0 AND format = 'Opus'; \
              UPDATE tracks SET read_version = 0 WHERE format = 'Opus';",
    },
    // KAN-125: an MP3 in a WAV header that does not count its samples was
    // marked unreadable, though it plays. Without a cause, the next scan
    // reads the file once more (as step 22).
    Migration {
        version: 26,
        sql: "UPDATE tracks SET status_cause = NULL \
              WHERE status = 'unreadable' AND lower(path) LIKE '%.wav';",
    },
    // KAN-59: the artists, the album's artists and the genres after the
    // first of each, for the files whose tags hold several (names.rs). The
    // next scan reads every file again and fills it (`READ_VERSION`).
    Migration {
        version: 27,
        sql: "
CREATE TABLE track_names (
    track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    field    TEXT NOT NULL,
    place    INTEGER NOT NULL,
    name     TEXT NOT NULL,
    PRIMARY KEY (track_id, field, place)
) WITHOUT ROWID;",
    },
];

/// Brings the database to `LATEST_VERSION`, refusing one from a newer
/// Kanade.
pub fn migrate(conn: &mut Connection) -> Result<(), StoreError> {
    migrate_to(conn, LATEST_VERSION)
}

/// Brings the database to `target`: the tests use it to build a database of
/// an older version.
pub fn migrate_to(conn: &mut Connection, target: i32) -> Result<(), StoreError> {
    let version = user_version(conn)?;
    if version > LATEST_VERSION {
        return Err(StoreError::NewerVersion {
            found: version,
            supported: LATEST_VERSION,
        });
    }
    for step in MIGRATIONS
        .iter()
        .filter(|m| m.version > version && m.version <= target)
    {
        let tx = conn.transaction()?;
        tx.execute_batch(step.sql)?;
        tx.pragma_update(None, "user_version", step.version)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_steps_are_numbered_one_by_one_up_to_the_latest() {
        let versions: Vec<i32> = MIGRATIONS.iter().map(|m| m.version).collect();
        let expected: Vec<i32> = (1..=LATEST_VERSION).collect();
        assert_eq!(versions, expected);
    }

    #[test]
    fn a_new_database_gets_every_step() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn).unwrap();
        assert_eq!(user_version(&conn).unwrap(), LATEST_VERSION);
    }

    #[test]
    fn step_2_keeps_the_tracks_of_version_1() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 1).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, title, has_cover)
             VALUES ('C:\\Music\\b.flac', 2, 20, 'FLAC', 'B', 0),
                    ('C:\\Music\\a.mp3', 1, 10, 'MP3', 'A', 1);",
        )
        .unwrap();

        migrate(&mut conn).unwrap();
        let rows: Vec<(i64, String, String, String)> = conn
            .prepare("SELECT id, path, title, status FROM tracks ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            rows,
            [
                (1, r"C:\Music\a.mp3".into(), "A".into(), "present".into()),
                (2, r"C:\Music\b.flac".into(), "B".into(), "present".into()),
            ]
        );
    }

    #[test]
    fn step_3_keeps_retrying_the_tracks_unreadable_before_it() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 2).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover, status, \
                                 status_since_ms, status_reason)
             VALUES ('a.flac', 1, 1, 'FLAC', 0, 'unreadable', 5, 'locked'),
                    ('b.flac', 1, 1, 'FLAC', 0, 'present', NULL, NULL);",
        )
        .unwrap();

        migrate(&mut conn).unwrap();
        let kinds: Vec<(String, Option<String>)> = conn
            .prepare("SELECT path, status_kind FROM tracks ORDER BY path")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            kinds,
            [
                ("a.flac".into(), Some("access".into())),
                ("b.flac".into(), None)
            ]
        );
    }

    #[test]
    fn step_4_adds_the_libraries_and_keeps_the_tracks() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 3).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover)
              VALUES ('D:\Musique\a.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();

        migrate(&mut conn).unwrap();
        let tracks: i64 = conn
            .query_row("SELECT COUNT(*) FROM tracks", [], |r| r.get(0))
            .unwrap();
        assert_eq!(tracks, 1);
        conn.execute_batch(
            r"INSERT INTO libraries (name, root, root_key, added_ms)
              VALUES ('Musique', 'D:\Musique', 'd:\musique', 1);
              INSERT INTO settings (key, value) VALUES ('scan_on_startup', 'false');",
        )
        .unwrap();
        // One folder, one library.
        assert!(
            conn.execute(
                r"INSERT INTO libraries (name, root, root_key, added_ms)
                  VALUES ('Bis', 'd:\musique', 'd:\musique', 2)",
                [],
            )
            .is_err()
        );
    }

    #[test]
    fn step_5_leaves_the_date_added_of_older_tracks_unknown() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 4).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover)
             VALUES ('a.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let added: Option<i64> = conn
            .query_row("SELECT added_ms FROM tracks", [], |r| r.get(0))
            .unwrap();
        assert_eq!(added, None);
    }

    #[test]
    fn step_6_watches_the_libraries_added_before() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 5).unwrap();
        conn.execute_batch(
            r"INSERT INTO libraries (name, root, root_key, added_ms)
              VALUES ('Musique', 'D:\Musique', 'd:\musique', 1);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let watch: bool = conn
            .query_row("SELECT watch FROM libraries", [], |r| r.get(0))
            .unwrap();
        assert!(watch);
    }

    #[test]
    fn step_7_gives_the_tracks_before_no_favourite_nor_rating() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 6).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover)
             VALUES ('a.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let (favorite, rating): (bool, i64) = conn
            .query_row("SELECT favorite, rating FROM tracks", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!((favorite, rating), (false, 0));
    }

    #[test]
    fn step_8_leaves_nothing_out_of_the_libraries_before() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 7).unwrap();
        conn.execute_batch(
            "INSERT INTO libraries (name, root, root_key, added_ms)
             VALUES ('Musique', 'D:\\Musique', 'd:\\musique', 1);
             INSERT INTO tracks (path, size, modified_ms, format, has_cover)
             VALUES ('D:\\Musique\\a.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let exclusions: Option<String> = conn
            .query_row("SELECT exclusions FROM libraries", [], |r| r.get(0))
            .unwrap();
        let excluded: Option<i64> = conn
            .query_row("SELECT excluded_ms FROM tracks", [], |r| r.get(0))
            .unwrap();
        assert_eq!((exclusions, excluded), (None, None));
    }

    #[test]
    fn step_9_starts_an_empty_journal_of_tag_changes() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", true).unwrap();
        migrate_to(&mut conn, 8).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover)
             VALUES ('D:\\Musique\\a.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let changes: i64 = conn
            .query_row("SELECT COUNT(*) FROM tag_changes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(changes, 0);
        conn.execute_batch(
            "INSERT INTO tag_changes (done_ms) VALUES (1);
             INSERT INTO tag_edits (change_id, track_id, before, after)
             SELECT 1, id, '{}', '{}' FROM tracks;
             DELETE FROM tracks;",
        )
        .unwrap();
        let edits: i64 = conn
            .query_row("SELECT COUNT(*) FROM tag_edits", [], |r| r.get(0))
            .unwrap();
        assert_eq!(edits, 0, "the track's journal goes with it");
    }

    #[test]
    fn step_10_leaves_every_track_to_print() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 9).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover)
             VALUES ('D:\\Musique\\a.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let print: Option<i64> = conn
            .query_row("SELECT print FROM tracks", [], |r| r.get(0))
            .unwrap();
        assert_eq!(print, None);
    }

    #[test]
    fn step_11_starts_an_empty_journal_of_tidyings() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", true).unwrap();
        migrate_to(&mut conn, 10).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover)
             VALUES ('D:\\Musique\\a.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let changes: i64 = conn
            .query_row("SELECT COUNT(*) FROM tidy_changes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(changes, 0);
        conn.execute_batch(
            "INSERT INTO tidy_changes (done_ms) VALUES (1);
             INSERT INTO tidy_moves (change_id, seq, track_id, from_path, to_path)
             SELECT 1, 0, id, path, 'D:\\Musique\\b.flac' FROM tracks;
             DELETE FROM tracks;",
        )
        .unwrap();
        let moves: Vec<Option<i64>> = conn
            .prepare("SELECT track_id FROM tidy_moves")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(moves, [None], "the move stays, as a plain file's");
    }

    #[test]
    fn step_12_starts_without_playlists_and_follows_the_tracks() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", true).unwrap();
        migrate_to(&mut conn, 11).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover)
             VALUES ('D:\\Musique\\a.flac', 1, 1, 'FLAC', 0),
                    ('D:\\Musique\\b.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let count = |conn: &Connection, table: &str| -> i64 {
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(count(&conn, "playlists"), 0);
        conn.execute_batch(
            "INSERT INTO playlist_folders (name, name_key) VALUES ('Soirées', 'soirées');
             INSERT INTO playlists (name, name_key, folder_id, changed_ms)
             VALUES ('Jazz', 'jazz', 1, 1);
             INSERT INTO playlist_tracks (playlist_id, position, track_id)
             SELECT 1, id, id FROM tracks;",
        )
        .unwrap();
        // Each name once, without case; each track once in a playlist.
        assert!(
            conn.execute_batch(
                "INSERT INTO playlists (name, name_key, changed_ms) VALUES ('JAZZ', 'jazz', 1);"
            )
            .is_err()
        );
        assert!(
            conn.execute_batch(
                "INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (1, 9, 1);"
            )
            .is_err()
        );
        conn.execute_batch("DELETE FROM tracks WHERE id = 1; DELETE FROM playlist_folders;")
            .unwrap();
        assert_eq!(
            count(&conn, "playlist_tracks"),
            1,
            "the track's entry goes with it"
        );
        let folder: Option<i64> = conn
            .query_row("SELECT folder_id FROM playlists", [], |r| r.get(0))
            .unwrap();
        assert_eq!(folder, None, "a folder removed leaves its playlists");
        conn.execute_batch("DELETE FROM playlists;").unwrap();
        assert_eq!(count(&conn, "playlist_tracks"), 0);
    }

    #[test]
    fn step_13_leaves_every_track_to_read_again_with_its_print_and_marks() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 12).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover, favorite, rating, print)
             VALUES ('D:\\Musique\\a.flac', 1, 1, 'FLAC', 0, 1, 4, 77);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let row: (i64, i64, i64, i64, Option<String>, Option<i64>) = conn
            .query_row(
                "SELECT id, read_version, rating, print, details, lossless FROM tracks",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(row, (1, 0, 4, 77, None, None));
    }

    #[test]
    fn step_14_gives_the_tracks_before_no_lyrics_file_until_scanned() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 13).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover, details)
             VALUES ('D:\\Musique\\a.flac', 1, 1, 'FLAC', 0, '{\"lyrics\":true}');",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let row: (i64, i64, String) = conn
            .query_row("SELECT id, lrc, details FROM tracks", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .unwrap();
        assert_eq!(row, (1, 0, r#"{"lyrics":true}"#.to_owned()));
    }

    #[test]
    fn step_15_gives_the_tracks_before_no_listen() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 14).unwrap();
        conn.execute_batch(
            "INSERT INTO tracks (path, size, modified_ms, format, has_cover, favorite, rating)
             VALUES ('D:\\Musique\\a.flac', 1, 1, 'FLAC', 0, 1, 4);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let row: (i64, i64, Option<i64>, i64, i64, i64) = conn
            .query_row(
                "SELECT id, plays, played_ms, skips, favorite, rating FROM tracks",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(row, (1, 0, None, 0, 1, 4));
        let empty: (i64, i64) = conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM listens), (SELECT COUNT(*) FROM listening_hours)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(empty, (0, 0));
    }

    #[test]
    fn step_16_names_the_items_of_the_changes_of_tags_before() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 15).unwrap();
        conn.execute_batch(
            r#"INSERT INTO tracks (path, size, modified_ms, format, has_cover)
               VALUES ('D:\Musique\a.flac', 1, 1, 'FLAC', 0),
                      ('D:\Musique\b.flac', 1, 1, 'FLAC', 0);
               INSERT INTO tag_changes (done_ms) VALUES (1);
               INSERT INTO tag_edits (change_id, track_id, before, after) VALUES
                   (1, 1, '{"title":["A"]}', '{"title":["B"]}'),
                   (1, 2, '{"title":["A"],"genre":[]}', '{"title":["B"],"genre":["Jazz"]}');"#,
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let keys: String = conn
            .query_row("SELECT keys FROM tag_changes", [], |r| r.get(0))
            .unwrap();
        let mut keys: Vec<String> = serde_json::from_str(&keys).unwrap();
        keys.sort();
        assert_eq!(keys, ["genre", "title"]);
    }

    #[test]
    fn step_17_keeps_the_playlists_of_before_by_hand() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 16).unwrap();
        conn.execute_batch(
            "INSERT INTO playlists (name, name_key, changed_ms) VALUES ('Jazz', 'jazz', 1);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let rule: Option<String> = conn
            .query_row("SELECT rule FROM playlists", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rule, None);
        conn.execute("UPDATE playlists SET rule = '{}'", [])
            .unwrap();
    }

    #[test]
    fn step_18_prints_again_the_mp4_files_left_without_a_print() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 17).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover, print) VALUES
                 ('D:\Musique\a.m4a', 1, 1, 'MP4', 0, 0),
                 ('D:\Musique\b.m4a', 1, 1, 'MP4', 0, 77),
                 ('D:\Musique\c.opus', 1, 1, 'Opus', 0, 0),
                 ('D:\Musique\d.m4a', 1, 1, 'MP4', 0, NULL);",
        )
        .unwrap();
        migrate_to(&mut conn, 18).unwrap();
        let prints: Vec<Option<i64>> = conn
            .prepare("SELECT print FROM tracks ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(prints, [None, Some(77), Some(0), None]);
    }

    #[test]
    fn step_21_reads_the_tracks_without_a_print_through_an_index() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 20).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover, print) VALUES
                 ('D:\Musique\a.flac', 1, 1, 'FLAC', 0, NULL),
                 ('D:\Musique\b.flac', 1, 1, 'FLAC', 0, 5);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let sql = "SELECT id, path, size, modified_ms FROM tracks \
             WHERE print IS NULL AND status = 'present' AND excluded_ms IS NULL AND id > 0 \
             ORDER BY id LIMIT 50";
        let plan: Vec<String> = conn
            .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .unwrap()
            .query_map([], |r| r.get::<_, String>(3))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(
            plan.join(" ; ").contains("INDEX tracks_unprinted"),
            "{plan:?}"
        );
        let ids: Vec<i64> = conn
            .prepare(sql)
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(ids, [1]);
    }

    #[test]
    fn step_20_has_the_tracks_of_before_not_hashed() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 19).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover)
                 VALUES ('D:\Musique\a.flac', 1, 1, 'FLAC', 0);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let whole: (Option<i64>, Option<i64>, Option<i64>) = conn
            .query_row(
                "SELECT whole_hash, whole_size, whole_ms FROM tracks",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(whole, (None, None, None));
        conn.execute(
            "UPDATE tracks SET whole_hash = -5, whole_size = 1, whole_ms = 1",
            [],
        )
        .unwrap();
    }

    #[test]
    fn step_19_reads_a_folder_and_removes_a_track_through_indexes() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 18).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover) VALUES
                 ('D:\Musique\a.flac', 1, 1, 'FLAC', 0);
              INSERT INTO tidy_changes (id, done_ms) VALUES (1, 1);
              INSERT INTO tidy_moves (change_id, seq, track_id, from_path, to_path)
                  VALUES (1, 1, 1, 'D:\a.flac', 'D:\Musique\a.flac');",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let plan = |sql: &str| -> String {
            conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
                .unwrap()
                .query_map([], |r| r.get::<_, String>(3))
                .unwrap()
                .collect::<Result<Vec<_>, _>>()
                .unwrap()
                .join(" ; ")
        };
        let folder = plan(
            r"SELECT id FROM tracks WHERE lower(path) >= 'd:\musique\' AND lower(path) < 'd:\musique]'",
        );
        assert!(folder.contains("INDEX tracks_path_lower"), "{folder}");
        let moves = plan("SELECT seq FROM tidy_moves WHERE track_id = 1");
        assert!(moves.contains("INDEX tidy_moves_track"), "{moves}");
        let playlists = plan("SELECT id FROM playlists WHERE folder_id = 1");
        assert!(playlists.contains("INDEX playlists_folder"), "{playlists}");
        // A track removed leaves its move without it, as before.
        conn.execute("PRAGMA foreign_keys = ON", []).unwrap();
        conn.execute("DELETE FROM tracks WHERE id = 1", []).unwrap();
        let track: Option<i64> = conn
            .query_row("SELECT track_id FROM tidy_moves", [], |r| r.get(0))
            .unwrap();
        assert_eq!(track, None);
    }

    #[test]
    fn step_22_keeps_why_a_track_is_unreadable_for_the_next_scan_to_say_in_a_word() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 21).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover, status,
                                  status_since_ms, status_reason, status_kind) VALUES
                 ('D:\Musique\vide.mp3', 0, 1, 'MP3', 0, 'unreadable', 5, 'failed', 'content');",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let kept: (String, String, Option<String>) = conn
            .query_row(
                "SELECT status_reason, status_kind, status_cause FROM tracks",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(kept, ("failed".to_owned(), "content".to_owned(), None));
    }

    #[test]
    fn step_23_leaves_the_listens_of_before_unsent_and_reads_the_waiting_through_an_index() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 22).unwrap();
        conn.execute_batch(
            "INSERT INTO listens (at_ms, title, artist) VALUES (1000, 'Un', 'Artiste');",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let kept: (i64, String, Option<i64>) = conn
            .query_row("SELECT at_ms, title, sending FROM listens", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .unwrap();
        assert_eq!(kept, (1000, "Un".to_owned(), None));
        let plan: String = conn
            .query_row(
                "EXPLAIN QUERY PLAN SELECT title FROM listens WHERE sending = 1 ORDER BY at_ms",
                [],
                |r| r.get(3),
            )
            .unwrap();
        assert!(plan.contains("INDEX listens_waiting"), "{plan}");
    }

    #[test]
    fn step_24_prints_again_what_was_behind_a_tag_or_in_a_wav() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 23).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover, print) VALUES
                 ('D:\Musique\a.mp3', 1, 1, 'WAV', 0, 0),
                 ('D:\Musique\b.mp3', 1, 1, 'MP3', 0, 0),
                 ('D:\Musique\c.mp3', 1, 1, 'MP3', 0, 77),
                 ('D:\Musique\d.opus', 1, 1, 'Opus', 0, 0);",
        )
        .unwrap();
        migrate_to(&mut conn, 24).unwrap();
        let prints: Vec<Option<i64>> = conn
            .prepare("SELECT print FROM tracks ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(prints, [None, None, Some(77), Some(0)]);
    }

    #[test]
    fn step_25_prints_and_reads_again_the_opus_files() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 24).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks
                 (path, size, modified_ms, format, has_cover, print, read_version) VALUES
                 ('D:\Musique\a.opus', 1, 1, 'Opus', 0, 0, 4),
                 ('D:\Musique\b.ogg', 1, 1, 'Opus', 0, NULL, 4),
                 ('D:\Musique\c.wma', 1, 1, 'WMA', 0, 0, 4),
                 ('D:\Musique\d.mp3', 1, 1, 'MP3', 0, 77, 4);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let tracks: Vec<(Option<i64>, i64)> = conn
            .prepare("SELECT print, read_version FROM tracks ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(tracks, [(None, 0), (None, 0), (Some(0), 4), (Some(77), 4)]);
    }

    #[test]
    fn step_26_looks_again_at_the_unreadable_wav_files() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 25).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover, status,
                                  status_since_ms, status_reason, status_kind, status_cause) VALUES
                 ('D:\Musique\a.WAV', 1, 1, 'WAV', 0, 'unreadable', 5, 'no fact', 'content', 'damaged'),
                 ('D:\Musique\b.mp3', 1, 1, 'MP3', 0, 'unreadable', 5, 'empty', 'content', 'empty'),
                 ('D:\Musique\c.wav', 1, 1, 'WAV', 0, 'present', NULL, NULL, NULL, NULL);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let tracks: Vec<(String, Option<String>)> = conn
            .prepare("SELECT status, status_cause FROM tracks ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let kept =
            |status: &str, cause: Option<&str>| (status.to_owned(), cause.map(str::to_owned));
        assert_eq!(
            tracks,
            [
                kept("unreadable", None),
                kept("unreadable", Some("empty")),
                kept("present", None)
            ]
        );
    }

    #[test]
    fn step_27_keeps_the_names_of_a_track_as_long_as_it() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::store::configure(&conn).unwrap();
        migrate_to(&mut conn, 26).unwrap();
        conn.execute_batch(
            r"INSERT INTO tracks (path, size, modified_ms, format, has_cover, artist) VALUES
                 ('D:\Musique\a.flac', 1, 1, 'FLAC', 0, 'A'),
                 ('D:\Musique\b.flac', 1, 1, 'FLAC', 0, 'B');",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        // The artist of before stays the first.
        let artists: i64 = conn
            .query_row("SELECT COUNT(artist) FROM tracks", [], |r| r.get(0))
            .unwrap();
        assert_eq!(artists, 2);
        conn.execute_batch(
            "INSERT INTO track_names VALUES (1, 'artist', 0, 'C'), (2, 'artist', 0, 'D');
             DELETE FROM tracks WHERE id = 1;",
        )
        .unwrap();
        let left: Vec<String> = conn
            .prepare("SELECT name FROM track_names")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(left, ["D"]);
    }

    #[test]
    fn a_failing_step_leaves_the_database_as_it_was() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 1).unwrap();
        // A table in the way of step 2: its transaction is rolled back.
        conn.execute_batch("CREATE TABLE tracks_v1 (x);").unwrap();
        assert!(migrate(&mut conn).is_err());
        assert_eq!(user_version(&conn).unwrap(), 1);
        let has_status: bool = conn.prepare("SELECT status FROM tracks").is_ok();
        assert!(!has_status, "step 2 half-applied");
    }

    #[test]
    fn refuses_a_database_from_a_newer_kanade() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", LATEST_VERSION + 1)
            .unwrap();
        assert_eq!(
            migrate(&mut conn).unwrap_err(),
            StoreError::NewerVersion {
                found: LATEST_VERSION + 1,
                supported: LATEST_VERSION
            }
        );
    }
}
