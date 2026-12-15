//! The tags that hold several values (KAN-59): a track's artists, its
//! album's, its genres. A file gives them one by one (NUL between the
//! values of an ID3v2 frame, several ARTIST comments in a FLAC) or in one
//! text, « Rock; Pop ». The rules, shared with Ongaku, are in
//! docs/artistes-genres.md: keep them the same.
//!
//! The first value of each stays in `tracks`, where what names a track
//! reads it (the files moved, the marks exchanged, the folders tidied); the
//! ones after it are rows of `track_names`, in the file's order. Few tracks
//! have any. What is shown, searched and filtered has them all, joined by
//! « ; »: cutting the text there gives every name back, whichever way the
//! file holds them.

use std::collections::HashMap;

use rusqlite::{Connection, Transaction, params};
use serde::{Deserialize, Serialize};

use super::rules::fold;
use super::track::clean;

/// How many values of a tag are kept: past it, they name no artist nor
/// genre, and the list would carry them.
pub const MAX_NAMES: usize = 32;

/// A tag that may hold several values.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NameField {
    Artist,
    AlbumArtist,
    Genre,
}

impl NameField {
    const ALL: [Self; 3] = [Self::Artist, Self::AlbumArtist, Self::Genre];

    /// As `track_names` writes it.
    fn column(self) -> &'static str {
        match self {
            Self::Artist => "artist",
            Self::AlbumArtist => "album_artist",
            Self::Genre => "genre",
        }
    }

    fn from_column(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|field| field.column() == name)
    }
}

/// The values after the first of a track's tags, in the file's order.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MoreNames(Vec<(NameField, String)>);

impl MoreNames {
    /// Keeps the values of `field`, each once (case and accents aside: many
    /// MP3 files say « (24)Anime », the same genre twice) and
    /// `MAX_NAMES` at most: the first one, the others kept here.
    pub fn read<'a>(
        &mut self,
        field: NameField,
        values: impl Iterator<Item = &'a str>,
    ) -> Option<String> {
        let mut values = values
            .flat_map(|value| value.split('\0'))
            .filter_map(|value| clean(Some(value)));
        let first = values.next()?;
        // Folded only when there is a second one: most tags have none.
        let mut seen: Vec<String> = Vec::new();
        for value in values {
            if seen.is_empty() {
                seen.push(fold(&first));
            }
            let key = fold(&value);
            if seen.contains(&key) {
                continue;
            }
            if seen.len() == MAX_NAMES {
                break;
            }
            seen.push(key);
            self.0.push((field, value));
        }
        Some(first)
    }

    /// The values of `field` after its first.
    pub fn of(&self, field: NameField) -> impl Iterator<Item = &str> {
        self.0
            .iter()
            .filter(move |(of, _)| *of == field)
            .map(|(_, name)| name.as_str())
    }

    /// All the values of `field`, `first` before the others, as one text.
    pub fn joined(&self, field: NameField, first: Option<String>) -> Option<String> {
        let mut text = first?;
        for name in self.of(field) {
            text.push_str("; ");
            text.push_str(name);
        }
        Some(text)
    }
}

/// The names of a text, cut at « ; » (and at NUL, as a file may have kept
/// it), the empty ones aside.
pub fn cut(text: &str) -> impl Iterator<Item = &str> {
    text.split([';', '\0'])
        .map(str::trim)
        .filter(|name| !name.is_empty())
}

/// The first of them: the one a track or an album is filed under. The
/// whole text when it only holds « ; ».
pub fn first(text: &str) -> &str {
    cut(text).next().unwrap_or_else(|| text.trim())
}

/// The names after the first of the track `tracks.id` of a query, as a
/// JSON list that `from_json` reads.
pub(super) const MORE_NAMES_SQL: &str = "(SELECT json_group_array(json_array(field, name)) FROM \
     (SELECT field, name FROM track_names WHERE track_id = tracks.id ORDER BY field, place))";

/// What `MORE_NAMES_SQL` gave.
pub(super) fn from_json(json: &str) -> MoreNames {
    // Nothing to read for most tracks.
    if json == "[]" {
        return MoreNames::default();
    }
    MoreNames(serde_json::from_str(json).unwrap_or_default())
}

/// The names after the first of every track that has some: for what reads
/// the whole library, a list far shorter than it.
pub(super) fn of_all(conn: &Connection) -> rusqlite::Result<HashMap<i64, MoreNames>> {
    let mut all: HashMap<i64, MoreNames> = HashMap::new();
    let mut stmt = conn
        .prepare("SELECT track_id, field, name FROM track_names ORDER BY track_id, field, place")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        if let Some(field) = NameField::from_column(row.get_ref(1)?.as_str()?) {
            let names = all.entry(row.get(0)?).or_default();
            names.0.push((field, row.get(2)?));
        }
    }
    Ok(all)
}

/// Keeps `names` as those of track `id`, in place of the ones it had.
pub(super) fn keep(tx: &Transaction<'_>, id: i64, names: &MoreNames) -> rusqlite::Result<()> {
    tx.prepare_cached("DELETE FROM track_names WHERE track_id = ?1")?
        .execute([id])?;
    if names.0.is_empty() {
        return Ok(());
    }
    let mut insert = tx.prepare_cached(
        "INSERT INTO track_names (track_id, field, place, name) VALUES (?1, ?2, ?3, ?4)",
    )?;
    for (place, (field, name)) in (0_i64..).zip(&names.0) {
        insert.execute(params![id, field.column(), place, name])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::index::{Changes, Index, TrackId};
    use crate::library::rules;
    use crate::library::track::{FileStamp, Track};

    fn read(values: &[&str]) -> (Option<String>, Vec<String>) {
        let mut more = MoreNames::default();
        let first = more.read(NameField::Genre, values.iter().copied());
        let others = more.of(NameField::Genre).map(str::to_owned).collect();
        (first, others)
    }

    #[test]
    fn keeps_each_value_once_in_order() {
        assert_eq!(read(&[]), (None, vec![]));
        assert_eq!(read(&["", "  ", "\0"]), (None, vec![]));
        assert_eq!(read(&["Rock"]), (Some("Rock".into()), vec![]));
        // « (24)Anime », as lofty reads it, and an accent or a case apart.
        assert_eq!(
            read(&["Anime", "Anime", "ANIME "]),
            (Some("Anime".into()), vec![])
        );
        assert_eq!(
            read(&[" Électro", "electro", "", "Rock\0Pop", "Jazz; Soul"]),
            (
                Some("Électro".into()),
                vec!["Rock".into(), "Pop".into(), "Jazz; Soul".into()]
            )
        );
    }

    #[test]
    fn stops_at_the_most_it_keeps() {
        let many: Vec<String> = (0..1000).map(|i| format!("Genre {i}")).collect();
        let (first, others) = read(&many.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(first.as_deref(), Some("Genre 0"));
        assert_eq!(others.len(), MAX_NAMES - 1);
    }

    #[test]
    fn joins_the_values_so_that_cutting_gives_them_back() {
        let mut more = MoreNames::default();
        let artist = more.read(
            NameField::Artist,
            ["Simon & Garfunkel", "AC/DC"].into_iter(),
        );
        let genre = more.read(NameField::Genre, ["Folk"].into_iter());
        let text = more.joined(NameField::Artist, artist).unwrap();
        assert_eq!(text, "Simon & Garfunkel; AC/DC");
        assert_eq!(
            cut(&text).collect::<Vec<_>>(),
            ["Simon & Garfunkel", "AC/DC"]
        );
        assert_eq!(
            more.joined(NameField::Genre, genre).as_deref(),
            Some("Folk")
        );
        assert_eq!(more.joined(NameField::AlbumArtist, None), None);
    }

    /// The list, the rules, the player and a track read alone have all the
    /// names, whatever changed them last.
    #[test]
    fn what_reads_the_index_has_every_name() {
        let mut index = Index::open_in_memory().unwrap();
        index
            .conn
            .execute_batch(
                r"INSERT INTO libraries (name, root, root_key, added_ms)
                  VALUES ('Musique', 'D:\Musique', 'd:\musique', 1);",
            )
            .unwrap();
        let track = |file: &str, artists: &[&str], genres: &[&str]| {
            let stamp = FileStamp {
                size: 1,
                modified_ms: 1,
            };
            let mut track = Track::bare(format!(r"D:\Musique\{file}.flac"), stamp);
            let mut more = MoreNames::default();
            track.artist = more.read(NameField::Artist, artists.iter().copied());
            track.album_artist = more.read(NameField::AlbumArtist, artists.iter().copied());
            track.genre = more.read(NameField::Genre, genres.iter().copied());
            track.more = more;
            track
        };
        index
            .apply(&Changes {
                insert: vec![
                    track("a", &["Camille", "Zoé", "Léo"], &["Rock"]),
                    track("b", &["Camille"], &["Jazz", "Soul"]),
                    track("c", &[], &[]),
                ],
                ..Changes::default()
            })
            .unwrap();
        let shown = |index: &Index| -> Vec<(Option<String>, Option<String>, Option<String>)> {
            let rows = index.track_rows().unwrap();
            let rules = rules::rule_tracks(&index.conn).unwrap();
            for (row, rule) in rows.iter().zip(&rules) {
                assert_eq!(
                    (&row.6, &row.7, &row.12),
                    (&rule.artist, &rule.album_artist, &rule.genre)
                );
                let alone = index.track(TrackId(row.0)).unwrap().unwrap().track;
                assert_eq!(alone.artist_text(), row.6);
            }
            rows.into_iter().map(|r| (r.6, r.7, r.12)).collect()
        };
        let text = |text: &str| Some(text.to_owned());
        let trio = text("Camille; Zoé; Léo");
        assert_eq!(
            shown(&index),
            [
                (trio.clone(), trio, text("Rock")),
                (text("Camille"), text("Camille"), text("Jazz; Soul")),
                (None, None, None),
            ]
        );

        // Read again: the names of before do not stay.
        let ids: Vec<TrackId> = (1..=3).map(TrackId).collect();
        index
            .apply(&Changes {
                update: vec![(ids[0], track("a", &["Zoé", "Camille"], &[]))],
                remove: vec![ids[1]],
                ..Changes::default()
            })
            .unwrap();
        let duo = text("Zoé; Camille");
        assert_eq!(
            shown(&index),
            [(duo.clone(), duo, None), (None, None, None)]
        );
        let left: i64 = index
            .conn
            .query_row("SELECT COUNT(*) FROM track_names", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 2, "the names of a track gone go with it");
    }

    #[test]
    fn cuts_at_semicolons_only() {
        assert_eq!(
            cut("Sum 41; Nelly ;; Ja Rule;").collect::<Vec<_>>(),
            ["Sum 41", "Nelly", "Ja Rule"]
        );
        assert_eq!(cut(" ; ").count(), 0);
        assert_eq!(first("Persona 4 Animation;"), "Persona 4 Animation");
        assert_eq!(first("Earth, Wind & Fire"), "Earth, Wind & Fire");
        assert_eq!(first(" ; "), ";");
    }
}
