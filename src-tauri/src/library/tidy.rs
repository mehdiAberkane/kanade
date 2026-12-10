//! Tidying the files after their tags (KAN-29): each track's file moved to
//! where the template puts it under its library's folder (naming.rs), its
//! neighbours along (cover, booklet, lyrics), the folders it leaves emptied
//! removed. This plans it: what the preview shows, and what is then done
//! (tidy_changes.rs).
//!
//! The plan is made on this side from the tracks' ids and the template, at
//! the preview and again at the tidying: the interface never gives a path.
//! A file is never moved onto another, nor out of its library's folder,
//! whatever its tags hold, nor through a link or a junction (KAN-108).
//!
//! The index is held only to read what the plan needs: the tracks asked,
//! not the whole table, then the names they would take and the tracks of
//! the folders they leave. The disk is read with it let go (KAN-104): the
//! preview is made again at each key typed in the template.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::ops::Deref;
use std::path::{Path, PathBuf};

use serde::Serialize;
use walkdir::WalkDir;

use super::file_job::before_disk;
use super::index::{Index, IndexedTrack, TrackId, TrackStatus};
use super::libraries::{Library, LibraryId};
use super::naming::{self, Template, Values};
use super::paths;
use super::tag_write::TEMP_NAME;
use super::track::{FileStamp, extension, is_audio_file};

/// Why a file stays where it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub enum Left {
    /// Another file of the tidying goes to the same name.
    Collision,
    /// A file is already there, which the tidying does not move away.
    Exists,
    /// The track's file is gone.
    Gone,
    /// The file could not be read: its tags may not be its own.
    Damaged,
    /// Changed since Kanade read it: its tags may be other ones now.
    Changed,
    /// Open by another program, which keeps it from being renamed.
    InUse,
    /// Its new path would leave its library's folder.
    Outside,
    /// A folder on its way is a link or a junction: the file would leave
    /// its library's folder, whatever its path says (KAN-108).
    Link,
    /// A neighbour whose album's tracks did not all move: it stays with
    /// the ones left.
    AlbumLeft,
    /// Windows refused: the file is where it was.
    Failed { message: String },
}

/// A file to move.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Move {
    /// The track moved; none for a neighbour (a cover, lyrics…).
    pub track: Option<TrackId>,
    pub library: LibraryId,
    pub from: PathBuf,
    pub to: PathBuf,
    /// A track's size and date as Kanade read it: checked before it moves.
    pub stamp: Option<FileStamp>,
    /// A neighbour follows these tracks (indices in `Plan::moves`): it
    /// stays if one of them does.
    pub with: Vec<usize>,
    /// Why it stays, when known from the plan already.
    pub left: Option<Left>,
    /// The track of an empty file at `to`, left by a tidying cut short
    /// (KAN-108): it leaves the index as the file takes its place.
    pub replaces: Option<TrackId>,
}

/// What a tidying does.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Plan {
    /// The tracks, then their neighbours.
    pub moves: Vec<Move>,
    /// Tracks already where the template puts them.
    pub unchanged: usize,
    /// The libraries the moves are in.
    pub libraries: Vec<Library>,
}

/// A move as the preview shows it: paths under its library's folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewMove {
    pub id: Option<TrackId>,
    pub library: String,
    pub from: String,
    pub to: String,
    pub left: Option<Left>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TidyPreview {
    pub moves: Vec<PreviewMove>,
    pub unchanged: usize,
}

/// Folder names that hold one disc of an album: « CD2 », « Disc 1 »,
/// « Disque 3 ». The album's own folder is the one above.
fn is_disc_folder(name: &str) -> bool {
    let name = name.to_lowercase();
    ["cd", "disc", "disk", "disque"].iter().any(|word| {
        name.strip_prefix(word).is_some_and(|rest| {
            let rest = rest.trim_start_matches([' ', '-', '_', '.']);
            !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit())
        })
    })
}

/// An album's key, to know whether it has several discs: its artist, title
/// and year, without case.
pub(super) type AlbumKey = (String, String, Option<u32>);

pub(super) fn album_key(t: &IndexedTrack) -> AlbumKey {
    let fold = |v: &Option<String>| v.as_deref().unwrap_or("").trim().to_lowercase();
    let artist = match fold(&t.track.album_artist) {
        a if a.is_empty() => fold(&t.track.artist),
        a => a,
    };
    (artist, fold(&t.track.album), t.track.year)
}

fn key(path: &Path) -> String {
    paths::compare_key(&path.to_string_lossy())
}

/// Whether something is at `path`: a file, a folder, or what Windows does
/// not let Kanade see (taken, to be safe).
pub(super) fn taken(path: &Path) -> bool {
    match fs::symlink_metadata(paths::for_io(path)) {
        Ok(_) => true,
        Err(e) => e.kind() != std::io::ErrorKind::NotFound,
    }
}

/// Whether `path` is an empty file: the name a tidying cut short took
/// before its file came (KAN-108). Nothing is lost in its place.
pub(super) fn left_empty(path: &Path) -> bool {
    fs::symlink_metadata(paths::for_io(path)).is_ok_and(|m| m.is_file() && m.len() == 0)
}

/// What is at a target, as the disk says.
#[derive(Clone, Copy)]
enum There {
    Nothing,
    Empty,
    File,
}

/// The copy of a file whose tags are written (tag_write.rs), left there by
/// a Kanade stopped meanwhile: it is no neighbour of the album.
fn tags_copy(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case(TEMP_NAME))
}

/// The libraries the tracks `ids` are in.
pub fn libraries_of(index: &Index, ids: &[TrackId]) -> rusqlite::Result<Vec<LibraryId>> {
    let libraries = index.libraries()?;
    let mut found = Vec::new();
    for t in index.tracks_by_id(ids)? {
        if let Some(l) = libraries
            .iter()
            .find(|l| paths::is_under(&t.track.path, &l.root))
            && !found.contains(&l.id)
        {
            found.push(l.id);
        }
    }
    Ok(found)
}

/// Where `template` puts the tracks under their library's folder: the
/// tidying's plan, and the files the health checks find misnamed (KAN-47).
struct Targets<'a> {
    libraries: &'a [Library],
    template: &'a Template,
    /// The albums of more than one disc, by library: their numbers say the
    /// disc too (`2-03`).
    several_discs: HashSet<(LibraryId, AlbumKey)>,
}

impl<'a> Targets<'a> {
    /// `tracks` holds at least those of a disc past the first.
    fn new(libraries: &'a [Library], tracks: &[IndexedTrack], template: &'a Template) -> Self {
        let mut targets = Self {
            libraries,
            template,
            several_discs: HashSet::new(),
        };
        targets.several_discs = tracks
            .iter()
            .filter(|t| t.track.disc_number.is_some_and(|d| d > 1))
            .filter_map(|t| Some((targets.library_of(t)?.id, album_key(t))))
            .collect();
        targets
    }

    fn library_of(&self, t: &IndexedTrack) -> Option<&'a Library> {
        self.libraries
            .iter()
            .find(|l| paths::is_under(&t.track.path, &l.root))
    }

    /// The track's library, and the names of the folders and the file the
    /// template gives it under its folder; none for a track of no library.
    fn of(&self, t: &IndexedTrack) -> Option<(&'a Library, Vec<String>)> {
        let library = self.library_of(t)?;
        let ext = extension(Path::new(&t.track.path)).unwrap_or_default();
        let values = Values {
            track: &t.track,
            several_discs: self.several_discs.contains(&(library.id, album_key(t))),
        };
        Some((library, naming::relative_path(self.template, &values, &ext)))
    }
}

/// The present tracks whose file is not where `template` puts it (KAN-47),
/// each with the path it would take, relative to its library's folder: the
/// files « Ranger » would move. Nothing is read on the disk.
pub fn misnamed(
    tracks: &[IndexedTrack],
    libraries: &[Library],
    template: &Template,
) -> Vec<(TrackId, String)> {
    let targets = Targets::new(libraries, tracks, template);
    tracks
        .iter()
        .filter(|t| t.status == TrackStatus::Present)
        .filter_map(|t| {
            let (library, names) = targets.of(t)?;
            let mut to = PathBuf::from(&library.root);
            to.extend(&names);
            (to != Path::new(&t.track.path)).then(|| (t.id, names.join("\\")))
        })
        .collect()
}

/// The tidying of the tracks `ids` with `template`, as things are now.
/// `index` is taken for each read, and let go before the disk is.
pub fn plan<G: Deref<Target = Index>>(
    index: impl Fn() -> G,
    ids: &[TrackId],
    template: &Template,
) -> rusqlite::Result<Plan> {
    let mut seen = HashSet::new();
    let ids: Vec<TrackId> = ids.iter().copied().filter(|id| seen.insert(*id)).collect();
    let (libraries, asked, past_disc_one) = {
        let index = index();
        (
            index.libraries()?,
            index.tracks_by_id(&ids)?,
            index.tracks_past_disc_one()?,
        )
    };
    let targets = Targets::new(&libraries, &past_disc_one, template);
    let by_id: HashMap<TrackId, &IndexedTrack> = asked.iter().map(|t| (t.id, t)).collect();

    let mut plan = Plan::default();
    for id in &ids {
        let Some(t) = by_id.get(id) else { continue };
        let Some((library, names)) = targets.of(t) else {
            continue;
        };
        let from = PathBuf::from(&t.track.path);
        let mut to = PathBuf::from(&library.root);
        to.extend(&names);
        if to == from {
            plan.unchanged += 1;
            continue;
        }
        let to_text = to.to_string_lossy();
        let left = if !paths::is_under(&to_text, &library.root)
            || paths::same_path(&to_text, &library.root)
            || names.iter().any(|n| n == "." || n == "..")
        {
            Some(Left::Outside)
        } else if to.parent().is_none_or(|folder| {
            before_disk();
            paths::through_link(&library.root, folder)
        }) {
            Some(Left::Link)
        } else {
            match t.status {
                TrackStatus::Present => None,
                TrackStatus::Missing { .. } => Some(Left::Gone),
                TrackStatus::Unreadable { .. } => Some(Left::Damaged),
            }
        };
        plan.moves.push(Move {
            track: Some(t.id),
            library: library.id,
            from,
            to,
            stamp: Some(t.track.stamp),
            with: Vec::new(),
            left,
            replaces: None,
        });
    }
    let track_count = plan.moves.len();
    leave_collisions(&mut plan.moves, 0);
    leave_taken(&mut plan.moves, &index)?;
    add_neighbours(&mut plan, &index, &libraries)?;
    leave_collisions(&mut plan.moves, track_count);
    leave_taken(&mut plan.moves, &index)?;

    let used: HashSet<LibraryId> = plan.moves.iter().map(|m| m.library).collect();
    plan.libraries = libraries
        .into_iter()
        .filter(|l| used.contains(&l.id))
        .collect();
    Ok(plan)
}

/// Moves from `first` on that go to the name of another move: they stay,
/// all of them. A neighbour going where a track goes stays too.
fn leave_collisions(moves: &mut [Move], first: usize) {
    let mut targets: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, m) in moves.iter().enumerate() {
        if m.left.is_none() {
            targets.entry(key(&m.to)).or_default().push(i);
        }
    }
    for at in targets.values().filter(|at| at.len() > 1) {
        for &i in at.iter().filter(|&&i| i >= first) {
            if moves[i].left.is_none() {
                moves[i].left = Some(Left::Collision);
            }
        }
    }
}

/// Moves whose target is taken, by a file on the disk or a track Kanade
/// knows, that the tidying does not move away first: they stay. Again
/// until none is left, as a file staying keeps its name taken. An empty
/// file, the name a tidying cut short kept (KAN-108), is no file: its
/// track, unreadable, is replaced.
fn leave_taken<G: Deref<Target = Index>>(
    moves: &mut [Move],
    index: impl Fn() -> G,
) -> rusqlite::Result<()> {
    let targets: Vec<String> = moves
        .iter()
        .filter(|m| m.left.is_none())
        .map(|m| m.to.to_string_lossy().into_owned())
        .collect();
    let (indexed, unreadable) = {
        let index = index();
        let indexed = index.tracks_at(&targets)?;
        let ids: Vec<TrackId> = indexed.values().copied().collect();
        let unreadable: HashSet<TrackId> = index
            .tracks_by_id(&ids)?
            .into_iter()
            .filter(|t| matches!(t.status, TrackStatus::Unreadable { .. }))
            .map(|t| t.id)
            .collect();
        (indexed, unreadable)
    };
    // Whether something is at each target, the disk looked at once.
    let mut there: HashMap<usize, There> = HashMap::new();
    loop {
        let leaving: HashSet<String> = moves
            .iter()
            .filter(|m| m.left.is_none())
            .map(|m| key(&m.from))
            .collect();
        let mut changed = false;
        for (i, m) in moves.iter_mut().enumerate() {
            if m.left.is_some() {
                continue;
            }
            let to = key(&m.to);
            // The same file under another case: renamed, not taken. A name
            // that only `compare_key` takes for its own is another name.
            let own = to == key(&m.from);
            if paths::same_name(&m.to.to_string_lossy(), &m.from.to_string_lossy())
                || (!own && leaving.contains(&to))
            {
                continue;
            }
            let known = indexed.get(&to).filter(|id| Some(**id) != m.track);
            let at = *there.entry(i).or_insert_with(|| {
                before_disk();
                if left_empty(&m.to) {
                    There::Empty
                } else if taken(&m.to) {
                    There::File
                } else {
                    There::Nothing
                }
            });
            match (known, at) {
                (Some(id), There::Empty) if unreadable.contains(id) => m.replaces = Some(*id),
                (None, There::Empty | There::Nothing) => {}
                _ => {
                    m.left = Some(Left::Exists);
                    changed = true;
                }
            }
        }
        if !changed {
            return Ok(());
        }
    }
}

/// The neighbours of the tracks moving: a lyrics file named like its track
/// follows it, renamed; and when every track of an album's folder (or of
/// the folder above its « CD1 », « CD2 ») goes to one same folder, the
/// files that are not music in it follow, with its sub-folders that hold
/// none (« Scans »).
fn add_neighbours<G: Deref<Target = Index>>(
    plan: &mut Plan,
    index: impl Fn() -> G,
    libraries: &[Library],
) -> rusqlite::Result<()> {
    let moving: Vec<usize> = (0..plan.moves.len())
        .filter(|&i| plan.moves[i].left.is_none())
        .collect();
    let mut planned: HashSet<String> = plan.moves.iter().map(|m| key(&m.from)).collect();
    let mut neighbours = Vec::new();

    for &i in &moving {
        let m = &plan.moves[i];
        let lyrics = m.from.with_extension("lrc");
        if planned.contains(&key(&lyrics)) {
            continue;
        }
        before_disk();
        if fs::metadata(paths::for_io(&lyrics)).is_ok_and(|f| f.is_file()) {
            planned.insert(key(&lyrics));
            neighbours.push(Move {
                track: None,
                library: m.library,
                to: m.to.with_extension("lrc"),
                from: lyrics,
                stamp: None,
                with: vec![i],
                left: None,
                replaces: None,
            });
        }
    }

    // Each album folder: the moves of its tracks, and their one target.
    let root_of = |id: LibraryId| {
        libraries
            .iter()
            .find(|l| l.id == id)
            .map(|l| l.root.as_str())
    };
    let mut folders: Vec<(PathBuf, LibraryId)> = Vec::new();
    let mut seen = HashSet::new();
    for &i in &moving {
        let m = &plan.moves[i];
        let Some(root) = root_of(m.library) else {
            continue;
        };
        let mut folder = m.from.parent().map(Path::to_path_buf);
        while let Some(f) = folder {
            let text = f.to_string_lossy().into_owned();
            if !paths::is_under(&text, root) || paths::same_path(&text, root) {
                break;
            }
            if seen.insert(key(&f)) {
                folders.push((f.clone(), m.library));
            }
            let disc = f
                .file_name()
                .is_some_and(|n| is_disc_folder(&n.to_string_lossy()));
            folder = if disc {
                f.parent().map(Path::to_path_buf)
            } else {
                None
            };
        }
    }
    // The tracks Kanade knows under each of these folders.
    let texts: Vec<String> = folders
        .iter()
        .map(|(f, _)| f.to_string_lossy().into_owned())
        .collect();
    let under = index().tracks_under(&texts)?;
    let target_of: HashMap<TrackId, (usize, String)> = moving
        .iter()
        .filter_map(|&i| {
            let m = &plan.moves[i];
            Some((m.track?, (i, key(m.to.parent()?))))
        })
        .collect();
    for (folder, library) in folders {
        let folder_text = folder.to_string_lossy().into_owned();
        // Every track Kanade knows under it moves, to one same folder.
        let mut with = Vec::new();
        let mut target: Option<&str> = None;
        let all_go =
            under
                .get(&key(&folder))
                .into_iter()
                .flatten()
                .all(|id| match target_of.get(id) {
                    Some((i, to)) if target.is_none_or(|t| t == to) => {
                        target = Some(to);
                        with.push(*i);
                        true
                    }
                    _ => false,
                });
        let Some(&first) = with.first() else { continue };
        let Some(to_folder) = plan.moves[first].to.parent().map(Path::to_path_buf) else {
            continue;
        };
        let to_text = to_folder.to_string_lossy();
        if !all_go
            || paths::is_under(&to_text, &folder_text)
            || paths::is_under(&folder_text, &to_text)
        {
            continue;
        }
        before_disk();
        let Some(files) = folder_neighbours(&folder, &planned) else {
            continue;
        };
        for from in files {
            let Ok(relative) = from.strip_prefix(&folder) else {
                continue;
            };
            planned.insert(key(&from));
            neighbours.push(Move {
                track: None,
                library,
                to: to_folder.join(relative),
                from,
                stamp: None,
                with: with.clone(),
                left: None,
                replaces: None,
            });
        }
    }
    plan.moves.extend(neighbours);
    Ok(())
}

/// The files of `folder` that follow its album: the ones that are not
/// music, and those of its sub-folders without music. None when a music
/// file in it is not part of the tidying: the folder stays, and they with
/// it. Links are not followed, and the copy a writing of tags left behind
/// stays (KAN-108).
fn folder_neighbours(folder: &Path, planned: &HashSet<String>) -> Option<Vec<PathBuf>> {
    let mut files = Vec::new();
    for entry in fs::read_dir(paths::for_io(folder)).ok()?.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = folder.join(entry.file_name());
        if kind.is_symlink() || tags_copy(&path) {
            continue;
        }
        if kind.is_file() {
            if is_audio_file(&path) {
                if !planned.contains(&key(&path)) {
                    return None;
                }
            } else if !planned.contains(&key(&path)) {
                files.push(path);
            }
        } else if kind.is_dir() {
            let inside: Vec<walkdir::DirEntry> = WalkDir::new(paths::for_io(&path))
                .follow_links(false)
                .into_iter()
                .filter_map(Result::ok)
                .filter(|e| e.file_type().is_file() && !tags_copy(e.path()))
                .collect();
            if inside.iter().any(|e| is_audio_file(e.path())) {
                continue;
            }
            for e in inside {
                let Ok(relative) = e.path().strip_prefix(paths::for_io(&path)) else {
                    continue;
                };
                files.push(path.join(relative));
            }
        }
    }
    files.sort_by_key(|f| key(f));
    Some(files)
}

impl Plan {
    /// The preview: the moves, paths under their library's folder.
    pub fn preview(&self) -> TidyPreview {
        let relative = |path: &Path, root: &str| {
            let text = path.to_string_lossy();
            match text.get(..root.len()) {
                Some(head) if !root.is_empty() && paths::same_path(head, root) => {
                    text[root.len()..].trim_start_matches('\\').to_owned()
                }
                _ => text.into_owned(),
            }
        };
        let moves = self
            .moves
            .iter()
            .map(|m| {
                let library = self.libraries.iter().find(|l| l.id == m.library);
                let (name, root) = library.map_or(("", ""), |l| (l.name.as_str(), l.root.as_str()));
                PreviewMove {
                    id: m.track,
                    library: name.to_owned(),
                    from: relative(&m.from, root),
                    to: relative(&m.to, root),
                    left: m.left.clone(),
                }
            })
            .collect();
        TidyPreview {
            moves,
            unchanged: self.unchanged,
        }
    }
}

#[cfg(test)]
pub(crate) mod tests;
