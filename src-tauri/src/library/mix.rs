//! A mix (KAN-95): tracks « in the same spirit » as a track, an album or an
//! artist, worked out on this PC from the tags and the listens, nothing
//! asked of the network. The rules are Ongaku's (ONG-57, its `Mix`), in
//! docs/mix.md: the same artist, the same genre, the same decade, often
//! played one after the other. The mix of a track starts from its menu; the
//! endless queue and « Continuer dans le même esprit » add tracks close to
//! the last one of the queue.
//!
//! `close_to` is pure: the tracks and the listens in, the ids out.

use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::hash::Hash;
use std::ops::ControlFlow;
use std::path::Path;

use rusqlite::Connection;

use super::index::{Index, TrackId};
use super::libraries::ScanOutcome;
use super::names::{self, MoreNames, NameField};
use super::paths;
use super::playback::PlayerChoice;
use super::rules::{fold, split_featuring};
use super::scan::LibraryError;
use super::service::LibraryService;
use crate::audio;
use crate::audio::queue::Shuffler;
use crate::store;

/// Tracks of a mix, after the one it starts with: Ongaku's.
pub const MIX_SIZE: usize = 50;
/// Tracks an endless queue that runs out gets at once: Ongaku's.
pub const ENDLESS_BATCH: usize = 10;

const SAME_ARTIST: u32 = 4;
const SAME_GENRE: u32 = 3;
const SAME_DECADE: u32 = 2;
/// For each time the two were played one after the other, at most
/// `MAX_FOLLOWED` in all.
const FOLLOWED: u32 = 2;
const MAX_FOLLOWED: u32 = 6;
/// Two listens this close follow each other.
const FOLLOW_WITHIN_MS: i64 = 30 * 60 * 1_000;
/// Started from several tracks, a genre or a decade is the mix's when one
/// in this many of those that have one has it: the lone Jazz track of a
/// Rock artist does not bring all the Jazz.
const ONE_IN: usize = 4;
/// Files looked at for one answer to the endless queue: a library kept
/// online only is not looked at whole.
const LOOKED_AT: usize = 200;

/// A track as a mix compares it: its texts folded once.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MixTrack {
    pub id: TrackId,
    pub path: String,
    /// Its artist, the first of several (KAN-59), the album's without one;
    /// none unknown.
    pub artist: Option<String>,
    pub genres: Vec<String>,
    pub decade: Option<u32>,
    /// The player chosen reads it, and its library is there.
    pub plays: bool,
}

/// When a track was played; none for one that left the index.
pub type Listened = (i64, Option<TrackId>);

/// What a mix is asked for.
pub struct Wanted<'a> {
    /// The tracks it is close to.
    pub seeds: &'a [&'a MixTrack],
    /// The one played before it: its artist does not come first.
    pub after: Option<&'a MixTrack>,
    /// Tracks it does not take: those of the queue.
    pub without: &'a HashSet<TrackId>,
    pub size: usize,
}

/// What the tracks of a mix may have in common with the ones it starts from.
struct Likeness<'a> {
    artists: HashSet<&'a str>,
    genres: HashSet<&'a str>,
    decades: HashSet<u32>,
    /// How many times each track was played just before or after them.
    followed: HashMap<TrackId, u32>,
}

impl<'a> Likeness<'a> {
    fn of(seeds: &[&'a MixTrack], listens: &[Listened]) -> Self {
        Self {
            artists: seeds.iter().filter_map(|t| t.artist.as_deref()).collect(),
            genres: shared(seeds, |t| t.genres.iter().map(String::as_str).collect()),
            decades: shared(seeds, |t| t.decade.into_iter().collect()),
            followed: followed(&seeds.iter().map(|t| t.id).collect(), listens),
        }
    }

    fn score(&self, t: &MixTrack) -> u32 {
        let mut score = 0;
        if t.artist
            .as_deref()
            .is_some_and(|a| self.artists.contains(a))
        {
            score += SAME_ARTIST;
        }
        if t.genres.iter().any(|g| self.genres.contains(g.as_str())) {
            score += SAME_GENRE;
        }
        if t.decade.is_some_and(|d| self.decades.contains(&d)) {
            score += SAME_DECADE;
        }
        let times = self.followed.get(&t.id).copied().unwrap_or(0);
        score + times.saturating_mul(FOLLOWED).min(MAX_FOLLOWED)
    }
}

/// The values at least one in `ONE_IN` of the seeds that have any has.
fn shared<'a, T: Eq + Hash>(
    seeds: &[&'a MixTrack],
    values: impl Fn(&'a MixTrack) -> HashSet<T>,
) -> HashSet<T> {
    let mut having = 0;
    let mut counted: HashMap<T, usize> = HashMap::new();
    for seed in seeds {
        let values = values(seed);
        having += usize::from(!values.is_empty());
        for value in values {
            *counted.entry(value).or_default() += 1;
        }
    }
    counted
        .into_iter()
        .filter(|(_, n)| n * ONE_IN >= having)
        .map(|(value, _)| value)
        .collect()
}

/// How many times each track was played just before or just after one of
/// `seeds`, within half an hour. A track that left the index comes between
/// the two it was played between. `listens`, oldest first.
fn followed(seeds: &HashSet<TrackId>, listens: &[Listened]) -> HashMap<TrackId, u32> {
    let mut times = HashMap::new();
    for pair in listens.windows(2) {
        let [(first_ms, Some(first)), (then_ms, Some(then))] = *pair else {
            continue;
        };
        if first == then || then_ms - first_ms > FOLLOW_WITHIN_MS {
            continue;
        }
        if seeds.contains(&first) {
            *times.entry(then).or_default() += 1;
        }
        if seeds.contains(&then) {
            *times.entry(first).or_default() += 1;
        }
    }
    times
}

/// The tracks that play, the closest first, drawn at random when as close;
/// never the same artist twice in a row while another is left (those of no
/// known artist are one). Tracks with nothing in common fill the mix when
/// the close ones run out. Only those `keep` takes, asked as their turn
/// comes, until it breaks.
pub fn close_to(
    wanted: &Wanted<'_>,
    tracks: &[MixTrack],
    listens: &[Listened],
    rng: &mut Shuffler,
    mut keep: impl FnMut(&MixTrack) -> ControlFlow<(), bool>,
) -> Vec<TrackId> {
    let like = Likeness::of(wanted.seeds, listens);
    let mut left: Vec<(u32, &MixTrack)> = tracks
        .iter()
        .filter(|t| t.plays && !wanted.without.contains(&t.id))
        .map(|t| (like.score(t), t))
        .collect();
    rng.shuffle(&mut left);
    // A stable sort: the shuffle decides between those as close.
    left.sort_by_key(|(score, _)| Reverse(*score));
    let mut mix = Vec::new();
    let mut last = wanted.after.map(|t| t.artist.as_deref());
    while mix.len() < wanted.size && !left.is_empty() {
        let at = left
            .iter()
            .position(|(_, t)| Some(t.artist.as_deref()) != last)
            .unwrap_or(0);
        let (_, track) = left.remove(at);
        match keep(track) {
            ControlFlow::Continue(true) => {
                last = Some(track.artist.as_deref());
                mix.push(track.id);
            }
            ControlFlow::Continue(false) => {}
            ControlFlow::Break(()) => break,
        }
    }
    mix
}

/// The genres of a tag, each of its values cut at « ; » as Ongaku cuts
/// them, without case.
fn genres(tag: Option<&str>, more: &MoreNames) -> Vec<String> {
    tag.into_iter()
        .chain(more.of(NameField::Genre))
        .flat_map(names::cut)
        .map(str::to_lowercase)
        .collect()
}

/// The tracks present of every library, as a mix compares them: those in a
/// format `reads` takes and of a library that is there play.
fn mix_tracks(
    conn: &Connection,
    group_featuring: bool,
    reads: impl Fn(&str) -> bool,
    offline: &[String],
) -> rusqlite::Result<Vec<MixTrack>> {
    let mut stmt = conn.prepare(
        "SELECT id, path, artist, album_artist, genre, year, format FROM tracks \
         WHERE status = 'present' AND excluded_ms IS NULL",
    )?;
    let none = MoreNames::default();
    let more = names::of_all(conn)?;
    let mut rows = stmt.query([])?;
    let mut tracks = Vec::new();
    while let Some(r) = rows.next()? {
        let id: i64 = r.get(0)?;
        let path: String = r.get(1)?;
        let artist: Option<String> = r.get::<_, Option<String>>(2)?.or(r.get(3)?);
        let artist = artist.map(|artist| {
            let first = names::first(&artist);
            let (main, _) = split_featuring(first);
            fold(if group_featuring { main } else { first })
        });
        let year: Option<u32> = r.get(5)?;
        let format = r.get_ref(6)?.as_str()?;
        tracks.push(MixTrack {
            id: TrackId(id),
            plays: reads(format) && !offline.iter().any(|root| paths::is_under(&path, root)),
            path,
            artist: artist.filter(|artist| !artist.is_empty()),
            genres: genres(
                r.get_ref(4)?.as_str_or_null()?,
                more.get(&id).unwrap_or(&none),
            ),
            decade: year.filter(|year| *year > 0).map(|year| year / 10),
        });
    }
    Ok(tracks)
}

/// Every playback, oldest first.
fn listened(conn: &Connection) -> rusqlite::Result<Vec<Listened>> {
    conn.prepare("SELECT at_ms, track_id FROM listens ORDER BY at_ms, rowid")?
        .query_map([], |r| {
            Ok((r.get(0)?, r.get::<_, Option<i64>>(1)?.map(TrackId)))
        })?
        .collect()
}

impl Index {
    /// What a mix is made from: the tracks and the listens.
    fn mixable(&self) -> rusqlite::Result<(Vec<MixTrack>, Vec<Listened>)> {
        let offline: Vec<String> = self
            .libraries()?
            .into_iter()
            .filter(|library| {
                library
                    .last_scan
                    .as_ref()
                    .is_some_and(|scan| matches!(scan.outcome, ScanOutcome::Unavailable { .. }))
            })
            .map(|library| library.root)
            .collect();
        // Another player reads what it reads: Kanade does not know.
        let builtin = self.player_choice()? == PlayerChoice::Builtin;
        let tracks = mix_tracks(
            &self.conn,
            self.settings()?.group_featuring,
            |format| !builtin || audio::reads(format),
            &offline,
        )?;
        Ok((tracks, listened(&self.conn)?))
    }
}

/// A random source of its own for each mix: another mix each time.
fn shuffler() -> Shuffler {
    Shuffler::new(u64::try_from(store::now_ms()).unwrap_or(1))
}

impl LibraryService {
    /// « Lancer un mix » from `seeds` (a track, an album, an artist): one
    /// of them, drawn at random, then the tracks close to them. Empty when
    /// none of them is in the index.
    pub fn mix(&self, seeds: &[TrackId]) -> Result<Vec<TrackId>, LibraryError> {
        let (tracks, listens) = self.reads().mixable()?;
        let asked: HashSet<TrackId> = seeds.iter().copied().collect();
        let seeds: Vec<&MixTrack> = tracks.iter().filter(|t| asked.contains(&t.id)).collect();
        if seeds.is_empty() {
            return Ok(Vec::new());
        }
        let mut rng = shuffler();
        let mut playable: Vec<&MixTrack> = seeds.iter().copied().filter(|t| t.plays).collect();
        rng.shuffle(&mut playable);
        let first = playable.first().copied();
        let without = first.map(|t| t.id).into_iter().collect();
        let wanted = Wanted {
            seeds: &seeds,
            after: first,
            without: &without,
            size: MIX_SIZE,
        };
        // As in any list played: a file kept online only comes down as its
        // turn comes.
        let close = close_to(&wanted, &tracks, &listens, &mut rng, |_| {
            ControlFlow::Continue(true)
        });
        Ok(first.map(|t| t.id).into_iter().chain(close).collect())
    }

    /// `size` tracks close to `last`, the last of the queue, none of
    /// `queued`. Added without being asked for (`on_its_own`), they are
    /// files on the disk: none is fetched from the cloud.
    pub fn more_like(
        &self,
        last: TrackId,
        queued: &[TrackId],
        size: usize,
        on_its_own: bool,
    ) -> Result<Vec<TrackId>, LibraryError> {
        let (tracks, listens) = self.reads().mixable()?;
        let Some(last) = tracks.iter().find(|t| t.id == last) else {
            // Gone since, or a file played in passing (KAN-74).
            return Ok(Vec::new());
        };
        let wanted = Wanted {
            seeds: &[last],
            after: Some(last),
            without: &queued.iter().copied().collect(),
            size,
        };
        let mut looked = 0;
        Ok(close_to(
            &wanted,
            &tracks,
            &listens,
            &mut shuffler(),
            |track| {
                if !on_its_own {
                    return ControlFlow::Continue(true);
                }
                looked += 1;
                if looked > LOOKED_AT {
                    return ControlFlow::Break(());
                }
                let metadata = fs::metadata(paths::for_io(Path::new(&track.path)));
                ControlFlow::Continue(metadata.is_ok_and(|m| !paths::is_online_only(&m)))
            },
        ))
    }
}

#[cfg(test)]
mod tests;
