//! MusicBrainz (KAN-30): the editions of an album, found by its title and
//! its artist, or by the release its files already name, and how many images
//! Cover Art Archive has of each (KAN-69, library/coverart.rs).
//!
//! What MusicBrainz receives: that title and that artist, or that release's
//! identifier, with Kanade's name (online.rs). It also sees the computer's
//! IP address, as any website does. Nothing else: the files' durations and
//! titles are compared here, on this side.
//!
//! What comes back is read as a file's tags are: texts cut to
//! `MAX_TAG_CHARS` without control characters, identifiers checked as
//! MusicBrainz writes them, numbers within the editor's, and so many
//! editions, discs and tracks at most.

use serde::Deserialize;

use super::tag_write::MAX_NUMBER;
use super::track::MAX_TAG_CHARS;
use crate::online::{Fetch, NetError, Url};

const API: &str = "https://musicbrainz.org/ws/2/";
/// The release groups whose editions are read: the album, and one more
/// for a title shared by two (a reissue, another artist's album).
const MAX_GROUPS: usize = 2;
/// The releases a search lists, and those read in a group.
const SEARCH_LIMIT: usize = 25;
const BROWSE_LIMIT: usize = 25;
const MAX_EDITIONS: usize = 40;
const MAX_DISCS: usize = 30;
const MAX_TRACKS: usize = 300;

/// What a search asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Terms {
    pub album: String,
    pub artist: Option<String>,
    /// The release the files name, if they do.
    pub release: Option<String>,
}

/// An edition of an album: one release of its release group.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Edition {
    pub id: String,
    pub group: String,
    pub title: String,
    pub artist: String,
    pub artist_id: Option<String>,
    /// « 2003 », « 2003-05 » or « 2003-05-12 ».
    pub date: Option<String>,
    pub country: Option<String>,
    /// « Official », « Promotion », « Bootleg »…
    pub status: Option<String>,
    /// Each format once, in the order of the discs: « CD », « Digital Media ».
    pub formats: Vec<String>,
    pub discs: Vec<Disc>,
    /// The images Cover Art Archive has of it: none when it has none, or
    /// when they are hidden (`darkened`, at a rights holder's request).
    pub covers: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Disc {
    pub number: u32,
    pub tracks: Vec<EditionTrack>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditionTrack {
    pub disc: u32,
    pub number: u32,
    pub title: String,
    pub artist: String,
    pub artist_id: Option<String>,
    pub length_ms: Option<u64>,
    pub recording: Option<String>,
    /// The track itself, in this release.
    pub id: Option<String>,
}

impl Edition {
    /// The year of its date.
    pub fn year(&self) -> Option<u32> {
        let date = self.date.as_deref()?;
        let year = date.get(..4)?;
        (year.bytes().all(|b| b.is_ascii_digit()) && !year.starts_with('0'))
            .then(|| year.parse().ok())
            .flatten()
    }

    pub fn tracks(&self) -> impl Iterator<Item = &EditionTrack> {
        self.discs.iter().flat_map(|d| d.tracks.iter())
    }

    pub fn track_count(&self) -> usize {
        self.discs.iter().map(|d| d.tracks.len()).sum()
    }
}

/// The editions of the album `terms` describe: those of the release the
/// files name, else those of the first release groups a search finds.
pub async fn editions<F: Fetch>(fetch: &F, terms: &Terms) -> Result<Vec<Edition>, NetError> {
    let mut groups = Vec::new();
    if let Some(release) = terms.release.as_deref().filter(|r| is_mbid(r)) {
        match fetch.get(lookup_url(release)).await {
            Ok(body) => groups.extend(parse::<Lookup>(&body)?.group()),
            // Merged or removed since the files were tagged: by name.
            Err(NetError::Status { code: 404 }) => {}
            Err(error) => return Err(error),
        }
    }
    if groups.is_empty() {
        let found: SearchPage = parse(&fetch.get(search_url(terms)).await?)?;
        for group in found.releases.iter().filter_map(Lookup::group) {
            if !groups.contains(&group) {
                groups.push(group);
            }
        }
        groups.truncate(MAX_GROUPS);
    }
    let mut editions = Vec::new();
    for group in &groups {
        let page: BrowsePage = parse(&fetch.get(browse_url(group)).await?)?;
        editions.extend(page.releases.into_iter().filter_map(|r| r.edition(group)));
        if editions.len() >= MAX_EDITIONS {
            break;
        }
    }
    editions.truncate(MAX_EDITIONS);
    Ok(editions)
}

fn api(path: &str) -> Url {
    // `path` is made here, of an identifier checked by `is_mbid`.
    Url::parse(&format!("{API}{path}")).expect("a MusicBrainz address")
}

fn search_url(terms: &Terms) -> Url {
    let mut query = format!("release:{}", quoted(&terms.album));
    if let Some(artist) = &terms.artist {
        query.push_str(" AND artist:");
        query.push_str(&quoted(artist));
    }
    let mut url = api("release");
    url.query_pairs_mut()
        .append_pair("query", &query)
        .append_pair("limit", &SEARCH_LIMIT.to_string())
        .append_pair("fmt", "json");
    url
}

fn lookup_url(release: &str) -> Url {
    let mut url = api(&format!("release/{release}"));
    url.query_pairs_mut()
        .append_pair("inc", "release-groups")
        .append_pair("fmt", "json");
    url
}

fn browse_url(group: &str) -> Url {
    let mut url = api("release");
    url.query_pairs_mut()
        .append_pair("release-group", group)
        .append_pair("inc", "artist-credits recordings")
        .append_pair("limit", &BROWSE_LIMIT.to_string())
        .append_pair("fmt", "json");
    url
}

/// `text` as one phrase of the search's query language: whatever it holds,
/// a title stays a title.
fn quoted(text: &str) -> String {
    let mut phrase = String::from("\"");
    for c in text.chars().filter(|c| !c.is_control()) {
        if c == '"' || c == '\\' {
            phrase.push('\\');
        }
        phrase.push(c);
    }
    phrase.push('"');
    phrase
}

/// An identifier as MusicBrainz writes them: 8-4-4-4-12 hexadecimal digits.
pub fn is_mbid(text: &str) -> bool {
    let groups: Vec<&str> = text.split('-').collect();
    groups.iter().map(|g| g.len()).eq([8, 4, 4, 4, 12])
        && groups.iter().all(|g| {
            g.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
}

fn mbid(text: Option<String>) -> Option<String> {
    text.filter(|t| is_mbid(t))
}

/// A text read: without control characters, cut to `MAX_TAG_CHARS`, none
/// when blank.
pub(super) fn text(raw: Option<String>) -> Option<String> {
    let clean: String = raw?
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_TAG_CHARS)
        .collect();
    let clean = clean.trim();
    (!clean.is_empty()).then(|| clean.to_owned())
}

fn number(raw: Option<u32>) -> Option<u32> {
    raw.filter(|n| (1..=MAX_NUMBER).contains(n))
}

fn parse<'a, T: Deserialize<'a>>(body: &'a [u8]) -> Result<T, NetError> {
    serde_json::from_slice(body).map_err(|_| NetError::BadResponse)
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SearchPage {
    releases: Vec<Lookup>,
}

/// A release, for its group: what a search lists, and what a lookup gives.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Lookup {
    #[serde(rename = "release-group")]
    release_group: Option<Id>,
}

impl Lookup {
    fn group(&self) -> Option<String> {
        mbid(self.release_group.as_ref()?.id.clone())
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Id {
    id: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct BrowsePage {
    releases: Vec<Release>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Release {
    id: Option<String>,
    title: Option<String>,
    status: Option<String>,
    date: Option<String>,
    country: Option<String>,
    #[serde(rename = "artist-credit")]
    artist_credit: Vec<Credit>,
    media: Vec<Medium>,
    #[serde(rename = "cover-art-archive")]
    cover_art: Option<CoverArt>,
}

/// What Cover Art Archive has of a release, as MusicBrainz says it.
#[derive(Deserialize, Default)]
#[serde(default)]
struct CoverArt {
    artwork: bool,
    count: u32,
    darkened: bool,
}

impl CoverArt {
    fn count(&self) -> u32 {
        if self.artwork && !self.darkened {
            self.count
        } else {
            0
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Credit {
    name: Option<String>,
    joinphrase: Option<String>,
    artist: Option<Id>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Medium {
    position: Option<u32>,
    format: Option<String>,
    tracks: Vec<MediumTrack>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct MediumTrack {
    id: Option<String>,
    position: Option<u32>,
    title: Option<String>,
    length: Option<u64>,
    #[serde(rename = "artist-credit")]
    artist_credit: Vec<Credit>,
    recording: Option<Id>,
}

/// « Artist A feat. Artist B », as the credit reads, and the first artist.
fn credit(credits: Vec<Credit>) -> (Option<String>, Option<String>) {
    let first = credits
        .first()
        .and_then(|c| mbid(c.artist.as_ref()?.id.clone()));
    let mut name = String::new();
    for credit in credits {
        name.push_str(credit.name.as_deref().unwrap_or_default());
        name.push_str(credit.joinphrase.as_deref().unwrap_or_default());
    }
    (text(Some(name)), first)
}

impl Release {
    fn edition(self, group: &str) -> Option<Edition> {
        let id = mbid(self.id)?;
        let (artist, artist_id) = credit(self.artist_credit);
        let artist = artist.unwrap_or_default();
        let mut formats: Vec<String> = Vec::new();
        let mut discs = Vec::new();
        for (i, medium) in self.media.into_iter().take(MAX_DISCS).enumerate() {
            let disc = number(medium.position).unwrap_or_else(|| ordinal(i));
            if let Some(format) = text(medium.format)
                && !formats.contains(&format)
            {
                formats.push(format);
            }
            let tracks = medium
                .tracks
                .into_iter()
                .take(MAX_TRACKS)
                .enumerate()
                .map(|(j, t)| t.read(disc, ordinal(j), &artist))
                .collect();
            discs.push(Disc {
                number: disc,
                tracks,
            });
        }
        Some(Edition {
            id,
            group: group.to_owned(),
            title: text(self.title).unwrap_or_default(),
            artist,
            artist_id,
            date: text(self.date),
            country: text(self.country),
            status: text(self.status),
            formats,
            discs,
            covers: self.cover_art.as_ref().map_or(0, CoverArt::count),
        })
    }
}

/// The `i`th, counted from 1.
fn ordinal(i: usize) -> u32 {
    u32::try_from(i + 1).unwrap_or(u32::MAX)
}

impl MediumTrack {
    fn read(self, disc: u32, ordinal: u32, album_artist: &str) -> EditionTrack {
        let (artist, artist_id) = credit(self.artist_credit);
        EditionTrack {
            disc,
            number: number(self.position).unwrap_or(ordinal),
            title: text(self.title).unwrap_or_default(),
            artist: artist.unwrap_or_else(|| album_artist.to_owned()),
            artist_id,
            length_ms: self.length.filter(|l| *l > 0),
            recording: self.recording.and_then(|r| mbid(r.id)),
            id: mbid(self.id),
        }
    }
}

#[cfg(test)]
pub(crate) mod sample;
#[cfg(test)]
mod tests;
