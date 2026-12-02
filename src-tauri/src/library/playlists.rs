//! Playlists (KAN-31): lists of tracks the user makes, in folders or not.
//!
//! A playlist holds its tracks by their id, in order, each once: it follows
//! a file renamed, moved or tidied, and keeps a track whose file is gone
//! (scan.rs keeps it in the index), shown with its last tags. They are the
//! user's data, in `kanade.db`, saved with it. A track that leaves the
//! index with its library leaves its playlists.
//!
//! The interface reads them all at once (`Playlists`) and changes them one
//! `PlaylistEdit` at a time, all or nothing; each edit answers with them all
//! again. Their files (M3U, Ongaku's backup) are in m3u.rs and ongaku.rs.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::{OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

use super::index::{Index, TrackId};
use super::m3u::{self, ExportTrack, M3uRead};
use super::ongaku::{self, OngakuPlaylist};
use super::paths;
use super::scan::LibraryError;

/// Characters kept of a name.
pub const MAX_NAME_CHARS: usize = 120;
/// Tracks a playlist holds at most.
pub const MAX_TRACKS: usize = 100_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct PlaylistId(pub i64);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct FolderId(pub i64);

/// A folder of playlists, to file them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Folder {
    pub id: FolderId,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: PlaylistId,
    pub name: String,
    pub folder: Option<FolderId>,
    /// In the playlist's order.
    pub tracks: Vec<TrackId>,
    /// When it last changed.
    pub changed_ms: i64,
}

/// Every folder and playlist, as the interface shows them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Playlists {
    pub folders: Vec<Folder>,
    pub playlists: Vec<Playlist>,
}

/// One change of the playlists, as the interface asks for it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PlaylistEdit {
    /// A new playlist, with these tracks (none for an empty one).
    Create {
        name: String,
        folder: Option<FolderId>,
        tracks: Vec<TrackId>,
    },
    /// A playlist read from a file: named after it, made unique.
    Import {
        name: String,
        tracks: Vec<TrackId>,
    },
    Rename {
        id: PlaylistId,
        name: String,
    },
    /// A copy, named « … (copie) », in the same folder.
    Duplicate {
        id: PlaylistId,
    },
    Delete {
        id: PlaylistId,
    },
    /// Into a folder, or out of any.
    MoveTo {
        id: PlaylistId,
        folder: Option<FolderId>,
    },
    /// At the end; those already in it stay where they are.
    Add {
        id: PlaylistId,
        tracks: Vec<TrackId>,
    },
    Remove {
        id: PlaylistId,
        tracks: Vec<TrackId>,
    },
    /// `tracks` taken out, then put back in the playlist's order before
    /// `before`, or at the end without it.
    Reorder {
        id: PlaylistId,
        tracks: Vec<TrackId>,
        before: Option<TrackId>,
    },
    CreateFolder {
        name: String,
    },
    RenameFolder {
        id: FolderId,
        name: String,
    },
    /// The folder goes; its playlists stay, out of any folder.
    DeleteFolder {
        id: FolderId,
    },
}

/// What an edit did, with the playlists as they now are.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditOutcome {
    pub playlists: Playlists,
    /// The playlist or folder made, by `Create`, `Import`, `Duplicate` or
    /// `CreateFolder`.
    pub created: Option<i64>,
    /// Tracks added, by `Create`, `Import` or `Add`.
    pub added: usize,
    /// Tracks not added because the playlist holds them already, or they
    /// were given twice. One no longer in the index is left out unsaid.
    pub already: usize,
}

/// A name as it is kept: without control characters, trimmed, at most
/// `MAX_NAME_CHARS`.
pub fn clean_name(name: &str) -> Result<String, LibraryError> {
    let kept: String = name
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(MAX_NAME_CHARS)
        .collect();
    let kept = kept.trim_end();
    if kept.is_empty() {
        Err(LibraryError::PlaylistNameEmpty)
    } else {
        Ok(kept.to_owned())
    }
}

/// Two names are the same without case: « Jazz » and « JAZZ ».
pub(super) fn name_key(name: &str) -> String {
    name.to_lowercase()
}

/// `base`, numbered « (2) », « (3) »… until no name of `taken` is the same,
/// cut so that the number fits in `MAX_NAME_CHARS`.
fn free_name(
    base: &str,
    taken: &dyn Fn(&str) -> rusqlite::Result<bool>,
) -> rusqlite::Result<String> {
    if !taken(base)? {
        return Ok(base.to_owned());
    }
    let mut n = 2usize;
    loop {
        let suffix = format!(" ({n})");
        let room = MAX_NAME_CHARS - suffix.chars().count();
        let name = format!(
            "{}{suffix}",
            base.chars().take(room).collect::<String>().trim_end()
        );
        if !taken(&name)? {
            return Ok(name);
        }
        n += 1;
    }
}

/// `list` with the tracks of `moved` it holds taken out, then put back, in
/// its order, before `before`, or at the end without it. Dropped onto one
/// of themselves, they stay where they are.
pub fn reordered(list: &[TrackId], moved: &[TrackId], before: Option<TrackId>) -> Vec<TrackId> {
    let moving: HashSet<TrackId> = moved.iter().copied().collect();
    if before.is_some_and(|b| moving.contains(&b)) {
        return list.to_vec();
    }
    let taken: Vec<TrackId> = list
        .iter()
        .copied()
        .filter(|t| moving.contains(t))
        .collect();
    let mut rest: Vec<TrackId> = list
        .iter()
        .copied()
        .filter(|t| !moving.contains(t))
        .collect();
    let at = before
        .and_then(|b| rest.iter().position(|t| *t == b))
        .unwrap_or(rest.len());
    rest.splice(at..at, taken);
    rest
}

/// A playlist's name, as a file's: without what Windows refuses there.
pub fn file_name(name: &str) -> String {
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let safe = safe.trim_end_matches(['.', ' ']);
    if safe.is_empty() {
        "Liste".to_owned()
    } else {
        safe.to_owned()
    }
}

/// A file read to import playlists from: a M3U playlist, or Ongaku's
/// backup. The interface finds their tracks, then makes the playlists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Imported {
    M3u {
        /// The file's name, for the playlist's.
        name: String,
        #[serde(flatten)]
        read: M3uRead,
    },
    Ongaku {
        playlists: Vec<OngakuPlaylist>,
    },
}

/// Reads a file the user chose to import: Ongaku's backup (its archive or
/// its JSON), else a M3U playlist, its relative paths from its folder.
pub fn read_import(path: &Path) -> Result<Imported, LibraryError> {
    let bytes = ongaku::read_exchange_file(path, &LibraryError::NotPlaylistFile)?;
    if bytes.trim_ascii_start().starts_with(b"{") {
        return Ok(Imported::Ongaku {
            playlists: ongaku::playlists(&bytes)?,
        });
    }
    // Some other file, not text.
    if bytes.contains(&0) {
        return Err(LibraryError::NotPlaylistFile);
    }
    let name = path
        .file_stem()
        .map_or_else(String::new, |s| s.to_string_lossy().into_owned());
    // Its relative paths made as the index writes its own.
    let folder = path.parent().unwrap_or_else(|| Path::new(""));
    let folder = paths::normalize_root(folder).unwrap_or_else(|_| folder.to_path_buf());
    Ok(Imported::M3u {
        name,
        read: m3u::read(&m3u::decode(&bytes), &folder),
    })
}

impl Index {
    /// Every folder and playlist, each playlist with its tracks in order.
    pub fn playlists(&self) -> rusqlite::Result<Playlists> {
        let folders = self
            .conn
            .prepare("SELECT id, name FROM playlist_folders ORDER BY id")?
            .query_map([], |r| {
                Ok(Folder {
                    id: FolderId(r.get(0)?),
                    name: r.get(1)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut playlists = self
            .conn
            .prepare("SELECT id, name, folder_id, changed_ms FROM playlists ORDER BY id")?
            .query_map([], |r| {
                Ok(Playlist {
                    id: PlaylistId(r.get(0)?),
                    name: r.get(1)?,
                    folder: r.get::<_, Option<i64>>(2)?.map(FolderId),
                    tracks: Vec::new(),
                    changed_ms: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut stmt = self.conn.prepare(
            "SELECT playlist_id, track_id FROM playlist_tracks ORDER BY playlist_id, position",
        )?;
        let at: HashMap<PlaylistId, usize> = playlists
            .iter()
            .enumerate()
            .map(|(i, p)| (p.id, i))
            .collect();
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            if let Some(&i) = at.get(&PlaylistId(r.get(0)?)) {
                playlists[i].tracks.push(TrackId(r.get(1)?));
            }
        }
        Ok(Playlists { folders, playlists })
    }

    /// Makes `edit`, all or nothing, at `now_ms`.
    pub fn edit_playlists(
        &mut self,
        edit: PlaylistEdit,
        now_ms: i64,
    ) -> Result<EditOutcome, LibraryError> {
        let tx = self.conn.transaction()?;
        let mut outcome = EditOutcome {
            playlists: Playlists::default(),
            created: None,
            added: 0,
            already: 0,
        };
        match edit {
            PlaylistEdit::Create {
                name,
                folder,
                tracks,
            } => {
                let name = clean_name(&name)?;
                ensure_free(&tx, "playlists", &name, None)?;
                if let Some(folder) = folder {
                    folder_exists(&tx, folder)?;
                }
                let id = insert_playlist(&tx, &name, folder, now_ms)?;
                (outcome.added, outcome.already) = append(&tx, id, &tracks)?;
                outcome.created = Some(id.0);
            }
            PlaylistEdit::Import { name, tracks } => {
                let base = clean_name(&name).unwrap_or_else(|_| "Liste importée".to_owned());
                let name = free_name(&base, &|n| is_taken(&tx, "playlists", n))?;
                let id = insert_playlist(&tx, &name, None, now_ms)?;
                (outcome.added, outcome.already) = append(&tx, id, &tracks)?;
                outcome.created = Some(id.0);
            }
            PlaylistEdit::Rename { id, name } => {
                let name = clean_name(&name)?;
                playlist_exists(&tx, id)?;
                ensure_free(&tx, "playlists", &name, Some(id.0))?;
                tx.execute(
                    "UPDATE playlists SET name = ?2, name_key = ?3, changed_ms = ?4 WHERE id = ?1",
                    params![id.0, name, name_key(&name), now_ms],
                )?;
            }
            PlaylistEdit::Duplicate { id } => {
                let (name, folder) = tx
                    .query_row(
                        "SELECT name, folder_id FROM playlists WHERE id = ?1",
                        [id.0],
                        |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?)),
                    )
                    .optional()?
                    .ok_or(LibraryError::PlaylistNotFound)?;
                let base = clean_name(&format!("{name} (copie)"))?;
                let copy_name = free_name(&base, &|n| is_taken(&tx, "playlists", n))?;
                let copy = insert_playlist(&tx, &copy_name, folder.map(FolderId), now_ms)?;
                tx.execute(
                    "INSERT INTO playlist_tracks (playlist_id, position, track_id) \
                     SELECT ?2, position, track_id FROM playlist_tracks WHERE playlist_id = ?1",
                    params![id.0, copy.0],
                )?;
                outcome.created = Some(copy.0);
            }
            PlaylistEdit::Delete { id } => {
                playlist_exists(&tx, id)?;
                tx.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?1", [id.0])?;
                tx.execute("DELETE FROM playlists WHERE id = ?1", [id.0])?;
            }
            PlaylistEdit::MoveTo { id, folder } => {
                playlist_exists(&tx, id)?;
                if let Some(folder) = folder {
                    folder_exists(&tx, folder)?;
                }
                tx.execute(
                    "UPDATE playlists SET folder_id = ?2 WHERE id = ?1",
                    params![id.0, folder.map(|f| f.0)],
                )?;
            }
            PlaylistEdit::Add { id, tracks } => {
                playlist_exists(&tx, id)?;
                (outcome.added, outcome.already) = append(&tx, id, &tracks)?;
                touch(&tx, id, now_ms)?;
            }
            PlaylistEdit::Remove { id, tracks } => {
                playlist_exists(&tx, id)?;
                {
                    let mut remove = tx.prepare(
                        "DELETE FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = ?2",
                    )?;
                    for track in &tracks {
                        remove.execute(params![id.0, track.0])?;
                    }
                }
                touch(&tx, id, now_ms)?;
            }
            PlaylistEdit::Reorder { id, tracks, before } => {
                playlist_exists(&tx, id)?;
                let list = tracks_of(&tx, id)?;
                let order = reordered(&list, &tracks, before);
                if order != list {
                    tx.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?1", [id.0])?;
                    let mut insert = tx.prepare(
                        "INSERT INTO playlist_tracks (playlist_id, position, track_id) \
                         VALUES (?1, ?2, ?3)",
                    )?;
                    for (position, track) in (0_i64..).zip(&order) {
                        insert.execute(params![id.0, position, track.0])?;
                    }
                    drop(insert);
                    touch(&tx, id, now_ms)?;
                }
            }
            PlaylistEdit::CreateFolder { name } => {
                let name = clean_name(&name)?;
                ensure_free(&tx, "playlist_folders", &name, None)?;
                tx.execute(
                    "INSERT INTO playlist_folders (name, name_key) VALUES (?1, ?2)",
                    params![name, name_key(&name)],
                )?;
                outcome.created = Some(tx.last_insert_rowid());
            }
            PlaylistEdit::RenameFolder { id, name } => {
                let name = clean_name(&name)?;
                folder_exists(&tx, id)?;
                ensure_free(&tx, "playlist_folders", &name, Some(id.0))?;
                tx.execute(
                    "UPDATE playlist_folders SET name = ?2, name_key = ?3 WHERE id = ?1",
                    params![id.0, name, name_key(&name)],
                )?;
            }
            PlaylistEdit::DeleteFolder { id } => {
                folder_exists(&tx, id)?;
                tx.execute(
                    "UPDATE playlists SET folder_id = NULL WHERE folder_id = ?1",
                    [id.0],
                )?;
                tx.execute("DELETE FROM playlist_folders WHERE id = ?1", [id.0])?;
            }
        }
        tx.commit()?;
        outcome.playlists = self.playlists()?;
        Ok(outcome)
    }

    pub fn playlist_name(&self, id: PlaylistId) -> Result<String, LibraryError> {
        self.conn
            .query_row("SELECT name FROM playlists WHERE id = ?1", [id.0], |r| {
                r.get(0)
            })
            .optional()?
            .ok_or(LibraryError::PlaylistNotFound)
    }

    /// A playlist's tracks, in order, as its file writes them: the title
    /// shown (the file's name without a tag), the artist or else the
    /// album's.
    pub fn playlist_export(&self, id: PlaylistId) -> Result<Vec<ExportTrack>, LibraryError> {
        self.playlist_name(id)?;
        let mut stmt = self.conn.prepare(
            "SELECT t.path, t.title, COALESCE(t.artist, t.album_artist), t.duration_ms \
             FROM playlist_tracks p JOIN tracks t ON t.id = p.track_id \
             WHERE p.playlist_id = ?1 ORDER BY p.position",
        )?;
        let tracks = stmt
            .query_map([id.0], |r| {
                let path: String = r.get(0)?;
                let title = r.get::<_, Option<String>>(1)?.unwrap_or_else(|| {
                    std::path::Path::new(&path)
                        .file_stem()
                        .map_or_else(String::new, |s| s.to_string_lossy().into_owned())
                });
                Ok(ExportTrack {
                    path,
                    title,
                    artist: r.get(2)?,
                    duration_ms: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(tracks)
    }
}

fn insert_playlist(
    tx: &Transaction<'_>,
    name: &str,
    folder: Option<FolderId>,
    now_ms: i64,
) -> rusqlite::Result<PlaylistId> {
    tx.execute(
        "INSERT INTO playlists (name, name_key, folder_id, changed_ms) VALUES (?1, ?2, ?3, ?4)",
        params![name, name_key(name), folder.map(|f| f.0), now_ms],
    )?;
    Ok(PlaylistId(tx.last_insert_rowid()))
}

/// Adds `tracks` at the end of the playlist, each once; returns how many
/// went in, and how many it held already (or were given twice).
fn append(
    tx: &Transaction<'_>,
    id: PlaylistId,
    tracks: &[TrackId],
) -> Result<(usize, usize), LibraryError> {
    let (held, mut next): (i64, i64) = tx.query_row(
        "SELECT COUNT(*), COALESCE(MAX(position) + 1, 0) FROM playlist_tracks \
         WHERE playlist_id = ?1",
        [id.0],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut held = usize::try_from(held).unwrap_or(usize::MAX);
    let mut insert = tx.prepare(
        "INSERT OR IGNORE INTO playlist_tracks (playlist_id, position, track_id) \
         SELECT ?1, ?2, id FROM tracks WHERE id = ?3",
    )?;
    let mut indexed = tx.prepare("SELECT 1 FROM tracks WHERE id = ?1")?;
    let (mut added, mut already) = (0, 0);
    for track in tracks {
        if insert.execute(params![id.0, next, track.0])? == 1 {
            held += 1;
            if held > MAX_TRACKS {
                return Err(LibraryError::PlaylistFull { max: MAX_TRACKS });
            }
            added += 1;
            next += 1;
        } else if indexed.exists([track.0])? {
            already += 1;
        }
    }
    Ok((added, already))
}

fn tracks_of(tx: &Transaction<'_>, id: PlaylistId) -> rusqlite::Result<Vec<TrackId>> {
    tx.prepare("SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position")?
        .query_map([id.0], |r| Ok(TrackId(r.get(0)?)))?
        .collect()
}

fn touch(tx: &Transaction<'_>, id: PlaylistId, now_ms: i64) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE playlists SET changed_ms = ?2 WHERE id = ?1",
        params![id.0, now_ms],
    )?;
    Ok(())
}

fn playlist_exists(tx: &Transaction<'_>, id: PlaylistId) -> Result<(), LibraryError> {
    if tx
        .prepare("SELECT 1 FROM playlists WHERE id = ?1")?
        .exists([id.0])?
    {
        Ok(())
    } else {
        Err(LibraryError::PlaylistNotFound)
    }
}

fn folder_exists(tx: &Transaction<'_>, id: FolderId) -> Result<(), LibraryError> {
    if tx
        .prepare("SELECT 1 FROM playlist_folders WHERE id = ?1")?
        .exists([id.0])?
    {
        Ok(())
    } else {
        Err(LibraryError::PlaylistNotFound)
    }
}

/// Whether a row of `table` (playlists or their folders) has this name.
fn is_taken(tx: &Transaction<'_>, table: &str, name: &str) -> rusqlite::Result<bool> {
    tx.prepare(&format!("SELECT 1 FROM {table} WHERE name_key = ?1"))?
        .exists([name_key(name)])
}

/// Refuses `name` when another row of `table` than `own` has it.
fn ensure_free(
    tx: &Transaction<'_>,
    table: &str,
    name: &str,
    own: Option<i64>,
) -> Result<(), LibraryError> {
    let other: Option<i64> = tx
        .query_row(
            &format!("SELECT id FROM {table} WHERE name_key = ?1"),
            [name_key(name)],
            |r| r.get(0),
        )
        .optional()?;
    match other {
        Some(other) if Some(other) != own => Err(LibraryError::PlaylistNameTaken {
            name: name.to_owned(),
        }),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests;
