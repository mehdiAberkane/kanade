//! « Chercher les tags en ligne » (KAN-30): the editions MusicBrainz knows
//! of an album, each compared with the files, what writing one would
//! change, then the writing, a change of tags undone like the others.
//!
//! The interface names an edition by its identifier, never sends a value
//! to write: the editions found stay on this side between the search and
//! the writing (`Lookup`), and the plan is made again from them and from
//! the index at each step.

use std::collections::HashSet;

use lofty::prelude::*;
use lofty::tag::Tag;
use serde::Serialize;

use super::index::{IndexedTrack, TrackId};
use super::musicbrainz::{self, Edition, EditionTrack, Terms};
use super::names::{self, NameField};
use super::scan::LibraryError;
use super::service::LibraryService;
use super::tag_changes::{TagProgress, TagReport};
use super::tag_write::{Change, Key, Refusal, TagField, Values};
use super::track::Track;
use crate::online::Fetch;

/// The tracks one search takes: an album or a box set, not a library.
pub const MAX_TRACKS: usize = 1000;
/// A file and a track whose durations are this close may be the same
/// recording; farther apart, they are not paired.
const SAME_LENGTH_MS: u64 = 15_000;

/// A search's result, kept until the next one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lookup {
    pub tracks: Vec<TrackId>,
    pub editions: Vec<Edition>,
}

impl Lookup {
    fn edition(&self, release: &str) -> Result<&Edition, LibraryError> {
        self.editions
            .iter()
            .find(|e| e.id == release)
            .ok_or(LibraryError::UnknownEdition)
    }
}

/// An edition, as the interface lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditionSummary {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub date: Option<String>,
    pub country: Option<String>,
    pub status: Option<String>,
    pub formats: Vec<String>,
    pub discs: usize,
    pub tracks: usize,
    /// The files it has a track for, out of `files`.
    pub matched: usize,
    pub files: usize,
    /// How far the durations of its tracks are from the files', on average.
    pub length_gap_ms: Option<u64>,
    /// The release the files already name.
    pub known: bool,
    /// The images Cover Art Archive has of it (KAN-69).
    pub covers: u32,
}

/// A file's fields, as Kanade read them or as an edition would write them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<u32>,
    pub track: Option<u32>,
    pub track_total: Option<u32>,
    pub disc: Option<u32>,
    pub disc_total: Option<u32>,
}

/// A file of the preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRow {
    pub id: TrackId,
    pub before: Shown,
    /// None: the edition has no track for this file, which stays as it is.
    pub after: Option<Shown>,
}

/// What to search: the album most of the files name, its artist (the
/// album's, else the tracks'), and the release most of them name.
fn terms(tracks: &[IndexedTrack]) -> Option<Terms> {
    let album = most_common(tracks.iter().map(|t| t.track.album.as_deref()))?;
    // The first name of a tag that lists several (KAN-59).
    let artist = most_common(
        tracks
            .iter()
            .map(|t| t.track.album_artist.as_deref().map(names::first)),
    )
    .or_else(|| {
        most_common(
            tracks
                .iter()
                .map(|t| t.track.artist.as_deref().map(names::first)),
        )
    });
    let release = most_common(
        tracks
            .iter()
            .map(|t| t.track.details.musicbrainz_release.as_deref()),
    );
    Some(Terms {
        album,
        artist,
        release,
    })
}

/// The value given most often, blanks aside: the first met among equals.
fn most_common<'a>(values: impl Iterator<Item = Option<&'a str>>) -> Option<String> {
    let mut counts: Vec<(&str, usize)> = Vec::new();
    for value in values.flatten().map(str::trim).filter(|v| !v.is_empty()) {
        match counts.iter_mut().find(|(v, _)| *v == value) {
            Some((_, n)) => *n += 1,
            None => counts.push((value, 1)),
        }
    }
    counts
        .iter()
        .rev()
        .max_by_key(|(_, n)| *n)
        .map(|(v, _)| (*v).to_owned())
}

/// The edition's track of each file, each track given to one file at most:
/// by disc and number, else by title, and only at a duration close to the
/// file's (or unknown).
fn pair<'e>(tracks: &[IndexedTrack], edition: &'e Edition) -> Vec<Option<&'e EditionTrack>> {
    let all: Vec<&EditionTrack> = edition.tracks().collect();
    let mut used = vec![false; all.len()];
    let mut pairs = vec![None; tracks.len()];
    // Files without disc numbers, for an album of several discs: numbered
    // through, from the first disc's first track.
    let through = edition.discs.len() > 1 && tracks.iter().all(|t| t.track.disc_number.is_none());
    for (i, file) in tracks.iter().enumerate() {
        let Some(number) = file.track.track_number else {
            continue;
        };
        let at = if through {
            number
                .checked_sub(1)
                .and_then(|at| usize::try_from(at).ok())
                .filter(|at| *at < all.len())
        } else {
            let disc = file.track.disc_number.unwrap_or(1);
            all.iter()
                .position(|t| t.disc == disc && t.number == number)
        };
        if let Some(at) = at.filter(|at| !used[*at] && close(file, all[*at])) {
            used[at] = true;
            pairs[i] = Some(all[at]);
        }
    }
    for (i, file) in tracks.iter().enumerate() {
        let title = file.track.title.as_deref().map(normalized);
        let Some(title) = title.filter(|t| pairs[i].is_none() && !t.is_empty()) else {
            continue;
        };
        let at = (0..all.len())
            .find(|at| !used[*at] && normalized(&all[*at].title) == title && close(file, all[*at]));
        if let Some(at) = at {
            used[at] = true;
            pairs[i] = Some(all[at]);
        }
    }
    pairs
}

/// Letters and digits only, in lower case: « Don't Stop » is « dontstop ».
fn normalized(title: &str) -> String {
    title
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn close(file: &IndexedTrack, track: &EditionTrack) -> bool {
    match (file.track.duration_ms, track.length_ms) {
        (Some(a), Some(b)) => a.abs_diff(b) <= SAME_LENGTH_MS,
        _ => true,
    }
}

fn summary(tracks: &[IndexedTrack], edition: &Edition, known: Option<&str>) -> EditionSummary {
    let pairs = pair(tracks, edition);
    let gaps: Vec<u64> = tracks
        .iter()
        .zip(&pairs)
        .filter_map(|(file, at)| Some(file.track.duration_ms?.abs_diff((*at)?.length_ms?)))
        .collect();
    let length_gap_ms = u64::try_from(gaps.len())
        .ok()
        .filter(|n| *n > 0)
        .map(|n| gaps.iter().sum::<u64>() / n);
    EditionSummary {
        id: edition.id.clone(),
        title: edition.title.clone(),
        artist: edition.artist.clone(),
        date: edition.date.clone(),
        country: edition.country.clone(),
        status: edition.status.clone(),
        formats: edition.formats.clone(),
        discs: edition.discs.len(),
        tracks: edition.track_count(),
        matched: pairs.iter().flatten().count(),
        files: tracks.len(),
        length_gap_ms,
        known: known == Some(edition.id.as_str()),
        covers: edition.covers,
    }
}

/// The editions, best first: the one the files name, then the one with a
/// track for the most files, as many tracks as files, the closest
/// durations, an official one; else in MusicBrainz's order.
fn rank(tracks: &[IndexedTrack], editions: &[Edition], known: Option<&str>) -> Vec<EditionSummary> {
    let mut summaries: Vec<EditionSummary> =
        editions.iter().map(|e| summary(tracks, e, known)).collect();
    let official = |s: &EditionSummary| s.status.as_deref() == Some("Official");
    summaries.sort_by(|a, b| {
        b.known
            .cmp(&a.known)
            .then(b.matched.cmp(&a.matched))
            .then(a.tracks.abs_diff(a.files).cmp(&b.tracks.abs_diff(b.files)))
            .then(
                a.length_gap_ms
                    .unwrap_or(u64::MAX)
                    .cmp(&b.length_gap_ms.unwrap_or(u64::MAX)),
            )
            .then(official(b).cmp(&official(a)))
    });
    summaries
}

fn before(track: &Track) -> Shown {
    Shown {
        title: track.title.clone(),
        artist: track.artist_text(),
        album: track.album.clone(),
        album_artist: track
            .more
            .joined(NameField::AlbumArtist, track.album_artist.clone()),
        year: track.year,
        track: track.track_number,
        track_total: track.details.track_total,
        disc: track.disc_number,
        disc_total: track.details.disc_total,
    }
}

fn filled(text: &str) -> Option<String> {
    (!text.is_empty()).then(|| text.to_owned())
}

fn count(n: usize) -> Option<u32> {
    u32::try_from(n).ok()
}

fn after(edition: &Edition, at: &EditionTrack) -> Shown {
    let disc = edition.discs.iter().find(|d| d.number == at.disc);
    Shown {
        title: filled(&at.title),
        artist: filled(&at.artist),
        album: filled(&edition.title),
        album_artist: filled(&edition.artist),
        year: edition.year(),
        track: Some(at.number),
        track_total: disc.and_then(|d| count(d.tracks.len())),
        disc: Some(at.disc),
        disc_total: count(edition.discs.len()),
    }
}

/// What an edition writes into one file: the fields chosen, and always
/// MusicBrainz's identifiers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    texts: Vec<(Key, String)>,
    year: Option<u32>,
    /// The number and the total.
    track: Option<(u32, u32)>,
    disc: Option<(u32, u32)>,
}

fn target(edition: &Edition, at: &EditionTrack, fields: &[TagField]) -> Target {
    let shown = after(edition, at);
    let chosen = |field| fields.contains(&field);
    let fields = [
        (TagField::Title, Key::Title, shown.title),
        (TagField::Artist, Key::Artist, shown.artist),
        (TagField::Album, Key::Album, shown.album),
        (TagField::AlbumArtist, Key::AlbumArtist, shown.album_artist),
    ];
    let ids = [
        (Key::MusicBrainzRecording, at.recording.clone()),
        (Key::MusicBrainzTrack, at.id.clone()),
        (Key::MusicBrainzRelease, Some(edition.id.clone())),
        (Key::MusicBrainzReleaseGroup, Some(edition.group.clone())),
        (Key::MusicBrainzArtist, at.artist_id.clone()),
        (Key::MusicBrainzReleaseArtist, edition.artist_id.clone()),
    ];
    let texts = fields
        .into_iter()
        .filter(|(field, ..)| chosen(*field))
        .map(|(_, key, value)| (key, value))
        .chain(ids)
        .filter_map(|(key, value)| Some((key, value?)))
        .collect();
    let numbers =
        |field, number: Option<u32>, total: Option<u32>| chosen(field).then_some((number?, total?));
    Target {
        texts,
        year: shown.year.filter(|_| chosen(TagField::Year)),
        track: numbers(TagField::Track, shown.track, shown.track_total),
        disc: numbers(TagField::Disc, shown.disc, shown.disc_total),
    }
}

impl Change for Target {
    fn values(&self, current: &Tag) -> Result<Values, Refusal> {
        let mut values = Values::default();
        for (key, text) in &self.texts {
            values.0.insert(*key, vec![text.clone()]);
        }
        // As the editor: the same year keeps the full date (2021-05-03), and
        // « 03 » already is track 3.
        if let Some(year) = self.year
            && current.date().map(|d| u32::from(d.year)) != Some(year)
        {
            values.0.insert(Key::Date, vec![year.to_string()]);
            values.0.insert(Key::Year, Vec::new());
        }
        let numbers = [
            (self.track, Key::Track, Key::TrackTotal, current.track()),
            (self.disc, Key::Disc, Key::DiscTotal, current.disk()),
        ];
        for (wanted, number_key, total_key, now) in numbers {
            if let Some((number, total)) = wanted {
                if now != Some(number) {
                    values.0.insert(number_key, vec![number.to_string()]);
                }
                values.0.insert(total_key, vec![total.to_string()]);
            }
        }
        Ok(values.differing(current))
    }
}

impl LibraryService {
    /// The tracks of a search, as the index has them.
    fn lookup_tracks(&self, ids: &[TrackId]) -> Result<Vec<IndexedTrack>, LibraryError> {
        let mut seen = HashSet::new();
        let index = self.index();
        let mut tracks = Vec::new();
        for id in ids.iter().filter(|id| seen.insert(**id)).take(MAX_TRACKS) {
            tracks.extend(index.track(*id)?);
        }
        Ok(tracks)
    }

    /// The editions MusicBrainz knows of the album of `ids`, best first,
    /// once the user turned the search on (Réglages).
    pub async fn search_online<F: Fetch>(
        &self,
        fetch: &F,
        ids: &[TrackId],
    ) -> Result<(Lookup, Vec<EditionSummary>), LibraryError> {
        self.online_allowed()?;
        let tracks = self.lookup_tracks(ids)?;
        let terms = terms(&tracks).ok_or(LibraryError::NothingToSearch)?;
        let editions = musicbrainz::editions(fetch, &terms)
            .await
            .map_err(|error| LibraryError::Online { error })?;
        let summaries = rank(&tracks, &editions, terms.release.as_deref());
        let lookup = Lookup {
            tracks: tracks.iter().map(|t| t.id).collect(),
            editions,
        };
        Ok((lookup, summaries))
    }

    /// « Chercher en ligne… » of the cover window (KAN-69): the editions of
    /// the album of `ids` that Cover Art Archive has images of, best first.
    pub async fn search_covers<F: Fetch>(
        &self,
        fetch: &F,
        ids: &[TrackId],
    ) -> Result<Vec<EditionSummary>, LibraryError> {
        let (_, editions) = self.search_online(fetch, ids).await?;
        Ok(editions.into_iter().filter(|e| e.covers > 0).collect())
    }

    /// Each file of the search, as it is and as `release` would leave it.
    pub fn preview_online(
        &self,
        lookup: &Lookup,
        release: &str,
    ) -> Result<Vec<PreviewRow>, LibraryError> {
        let edition = lookup.edition(release)?;
        let tracks = self.lookup_tracks(&lookup.tracks)?;
        Ok(pair(&tracks, edition)
            .into_iter()
            .zip(&tracks)
            .map(|(at, file)| PreviewRow {
                id: file.id,
                before: before(&file.track),
                after: at.map(|at| after(edition, at)),
            })
            .collect())
    }

    /// Writes `release`'s `fields` and MusicBrainz's identifiers into the
    /// files it has a track for; the others stay as they are.
    pub fn write_online(
        &self,
        lookup: &Lookup,
        release: &str,
        fields: &[TagField],
        progress: impl FnMut(TagProgress),
    ) -> Result<TagReport, LibraryError> {
        let edition = lookup.edition(release)?;
        let tracks = self.lookup_tracks(&lookup.tracks)?;
        let files: Vec<(TrackId, Target)> = pair(&tracks, edition)
            .into_iter()
            .zip(&tracks)
            .filter_map(|(at, file)| Some((file.id, target(edition, at?, fields))))
            .collect();
        self.write_each(&files, progress)
    }
}

#[cfg(test)]
mod tests;
