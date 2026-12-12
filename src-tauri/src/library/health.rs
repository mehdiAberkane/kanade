//! The library's health (KAN-28): the checks run in the interface, on the
//! same rows as the list (src/lib/health.ts). This side keeps the reports
//! the user chose to ignore, tells which albums have no cover image in
//! their folder, which only the disk knows, and gives what the index keeps
//! beyond the list's rows for the checks of KAN-47, and why the files it
//! could not read do not read (KAN-102).

use rusqlite::OptionalExtension;
use serde::Serialize;

use super::index::{Index, TrackId, TrackStatus};
use super::scan::LibraryError;
use super::tidy;
use super::tidy_changes;
use super::unreadable::ReadCause;

/// `DetailRow` flags: the file's only block of tags is an ID3v1.
pub const ONLY_ID3V1: u8 = 1;
/// Two blocks of tags of the file say different things (`tags_disagree`).
pub const TAGS_DISAGREE: u8 = 2;
/// The content is not what the extension says.
pub const EXTENSION_MISMATCH: u8 = 4;
/// Its tags do not read, even leniently: the sound only (KAN-97).
pub const TAGS_UNREADABLE: u8 = 8;

/// What a check of KAN-47 needs of a present track, beyond the list's row,
/// as a JSON array: id, the cover in its tags (width, height, bytes, and
/// its FNV-1a in 16 hex digits: a JSON number would lose digits), the flags
/// above, and the album's track total its tags give.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DetailRow(
    pub i64,
    pub Option<u32>,
    pub Option<u32>,
    pub Option<u64>,
    pub Option<String>,
    pub u8,
    pub Option<u32>,
);

/// Why a track is unreadable (KAN-102), as a JSON array: id, the reason in a
/// sentence (null for one marked by an older Kanade, until the next scan),
/// and whether the file itself is at fault: it may go to the bin.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct UnreadableRow(pub TrackId, pub Option<&'static str>, pub bool);

/// What the checks of KAN-47 get from the index: nothing is read on the
/// disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthDetails {
    /// The present tracks with a cover, a flag or a track total.
    pub tracks: Vec<DetailRow>,
    /// The unreadable tracks.
    pub unreadable: Vec<UnreadableRow>,
    /// The template of the last tidying (KAN-29); none before the first:
    /// then no file is said misnamed.
    pub template: Option<String>,
    /// The present tracks not where that template puts them, with the path
    /// it gives, relative to their library's folder.
    pub misnamed: Vec<(TrackId, String)>,
}

pub(super) const IGNORED: &str = "health_ignored";
/// Reports ignored kept, at most.
pub const MAX_IGNORED: usize = 50_000;
/// Characters of one, at most: a check, then an album's or a track's key.
pub const MAX_IGNORED_CHARS: usize = 1_000;

/// What the interface sends, made safe to keep: no empty one, none too
/// long, none twice, not too many.
pub(super) fn sanitized(ignored: Vec<String>) -> Vec<String> {
    // A backup may bring many (KAN-42): each one is looked up once.
    let mut seen = std::collections::HashSet::new();
    let mut kept: Vec<String> = Vec::new();
    for one in ignored {
        if one.is_empty() || one.chars().count() > MAX_IGNORED_CHARS || !seen.insert(one.clone()) {
            continue;
        }
        kept.push(one);
        if kept.len() == MAX_IGNORED {
            break;
        }
    }
    kept
}

impl Index {
    /// The reports the user chose to ignore.
    pub fn health_ignored(&self) -> rusqlite::Result<Vec<String>> {
        let json: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                [IGNORED],
                |r| r.get(0),
            )
            .optional()?;
        // A list that no longer reads gives way to an empty one.
        Ok(json
            .and_then(|json| serde_json::from_str::<Vec<String>>(&json).ok())
            .map_or_else(Vec::new, sanitized))
    }

    pub fn save_health_ignored(&mut self, ignored: Vec<String>) -> rusqlite::Result<Vec<String>> {
        let ignored = sanitized(ignored);
        self.save_json(IGNORED, &ignored)?;
        Ok(ignored)
    }

    /// What the checks of KAN-47 need: the tracks' details, and the files
    /// the last tidying's template would move.
    pub fn health_details(&self) -> Result<HealthDetails, LibraryError> {
        // Read once, for the details and the names.
        let all = self.tracks()?;
        let tracks = all
            .iter()
            .filter(|t| t.status == TrackStatus::Present)
            .filter_map(|t| {
                let d = &t.track.details;
                let mut flags = 0;
                if d.tag_types == ["ID3v1"] {
                    flags |= ONLY_ID3V1;
                }
                if d.tags_disagree {
                    flags |= TAGS_DISAGREE;
                }
                if d.extension_mismatch {
                    flags |= EXTENSION_MISMATCH;
                }
                if d.tags_unreadable {
                    flags |= TAGS_UNREADABLE;
                }
                (d.cover.is_some() || flags != 0 || d.track_total.is_some()).then(|| {
                    DetailRow(
                        t.id.0,
                        d.cover.and_then(|c| c.width),
                        d.cover.and_then(|c| c.height),
                        d.cover.map(|c| c.bytes),
                        d.cover.map(|c| format!("{:016x}", c.hash)),
                        flags,
                        d.track_total,
                    )
                })
            })
            .collect();
        let unreadable = all
            .iter()
            .filter_map(|t| match &t.status {
                TrackStatus::Unreadable { cause, .. } => Some(UnreadableRow(
                    t.id,
                    cause.map(ReadCause::sentence),
                    cause.is_some_and(ReadCause::disposable),
                )),
                _ => None,
            })
            .collect();
        let template = self.chosen_tidy_template()?;
        // A template kept that no longer reads checks nothing.
        let misnamed = match template.as_deref().map(tidy_changes::template) {
            Some(Ok(parsed)) => tidy::misnamed(&all, &self.libraries()?, &parsed),
            _ => Vec::new(),
        };
        Ok(HealthDetails {
            tracks,
            unreadable,
            template,
            misnamed,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::library::index::Changes;
    use crate::library::libraries::TooBroad;
    use crate::library::scan::scan_folder_at;
    use crate::library::track::tests::tagged_copy;

    const NOW: i64 = 1_800_000_000_000;

    /// A library of an MP3 named like its title, a FLAC, and a WAV gone.
    fn library() -> (tempfile::TempDir, Index) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Musique");
        fs::create_dir(&root).unwrap();
        tagged_copy("tone.mp3", &root.join("tone.mp3"), "tone");
        tagged_copy("tone.flac", &root.join("tone.flac"), "So What");
        tagged_copy("tone.wav", &root.join("gone.wav"), "Gone");
        let mut index = Index::open_in_memory().unwrap();
        index.add_library(&root, &TooBroad::default(), NOW).unwrap();
        scan_folder_at(&mut index, &root, NOW).unwrap();
        fs::remove_file(root.join("gone.wav")).unwrap();
        scan_folder_at(&mut index, &root, NOW).unwrap();
        // What readings of their tags would say (track.rs reads them).
        let mut refresh = Vec::new();
        for indexed in index.tracks().unwrap() {
            let mut track = indexed.track;
            let d = &mut track.details;
            if track.path.ends_with("tone.mp3") {
                d.tag_types = vec!["ID3v1".to_owned()];
                d.extension_mismatch = true;
                d.tags_unreadable = true;
            } else if track.path.ends_with("tone.flac") {
                d.tag_types = vec!["Vorbis".to_owned(), "ID3v2.4".to_owned()];
                d.tags_disagree = true;
                d.track_total = Some(12);
            } else {
                // Written again, the gone one would be present again.
                continue;
            }
            refresh.push((indexed.id, track));
        }
        index
            .apply(&Changes {
                refresh,
                ..Changes::default()
            })
            .unwrap();
        (dir, index)
    }

    fn id_ending(index: &Index, name: &str) -> i64 {
        index
            .tracks()
            .unwrap()
            .into_iter()
            .find(|t| t.track.path.ends_with(name))
            .unwrap()
            .id
            .0
    }

    #[test]
    fn the_details_tell_covers_blocks_of_tags_and_totals_of_present_tracks() {
        let (_dir, index) = library();
        let details = index.health_details().unwrap();
        let mp3 = id_ending(&index, "tone.mp3");
        let flac = id_ending(&index, "tone.flac");
        let row = |id: i64| details.tracks.iter().find(|r| r.0 == id).unwrap();
        // tagged_copy writes a cover of 1 × 1 px.
        assert_eq!(
            (row(mp3).1, row(mp3).2, row(mp3).5, row(mp3).6),
            (
                Some(1),
                Some(1),
                ONLY_ID3V1 | EXTENSION_MISMATCH | TAGS_UNREADABLE,
                None
            )
        );
        assert!(row(mp3).3.is_some_and(|bytes| bytes > 0));
        assert_eq!(row(mp3).4.as_ref().map(String::len), Some(16));
        assert_eq!((row(flac).5, row(flac).6), (TAGS_DISAGREE, Some(12)));
        // The same picture in both: the same hash.
        assert_eq!(row(mp3).4, row(flac).4);
        // The WAV gone is not checked.
        assert_eq!(details.tracks.len(), 2);
        // No tidying yet: no template, no file said misnamed.
        assert_eq!((details.template, details.misnamed.len()), (None, 0));

        let json = serde_json::to_value(index.health_details().unwrap()).unwrap();
        assert_eq!(json["tracks"][0].as_array().unwrap().len(), 7);
        assert!(json.get("misnamed").is_some() && json.get("template").is_some());
    }

    /// The cost of `health_details`, every track with a cover and a total,
    /// and a template that moves them all: 1,000 tracks in the tests,
    /// 50,000 to measure, in release:
    /// `$env:KANADE_HEALTH_ROWS=50000; cargo test --release --lib health_cost -- --nocapture`.
    #[test]
    fn health_cost() {
        let count: usize =
            std::env::var("KANADE_HEALTH_ROWS").map_or(1_000, |n| n.parse().unwrap());
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Musique");
        fs::create_dir(&root).unwrap();
        let mut index = Index::open_in_memory().unwrap();
        index.add_library(&root, &TooBroad::default(), NOW).unwrap();
        let root = crate::library::paths::normalize_root(&root).unwrap();
        let tracks = (0..count)
            .map(|i| {
                let path = root.join(format!("Artiste {}\\Album {}\\{i}.flac", i / 500, i / 12));
                let mut t = crate::library::Track::bare(
                    path.to_string_lossy().into_owned(),
                    crate::library::FileStamp {
                        size: 30_000_000,
                        modified_ms: NOW,
                    },
                );
                t.title = Some(format!("Titre {i}"));
                t.artist = Some(format!("Artiste {}", i / 500));
                t.album = Some(format!("Album {}", i / 12));
                t.track_number = u32::try_from(i % 12 + 1).ok();
                t.details.track_total = Some(12);
                t.details.tag_types = vec!["Vorbis".to_owned()];
                t.details.cover = Some(crate::library::track::CoverInfo {
                    width: Some(600),
                    height: Some(600),
                    bytes: 80_000,
                    hash: u64::try_from(i / 12).unwrap(),
                });
                t
            })
            .collect();
        index
            .apply(&Changes {
                insert: tracks,
                added_ms: NOW,
                ..Changes::default()
            })
            .unwrap();
        index.save_tidy_template("{artiste}\\{titre}").unwrap();
        let start = std::time::Instant::now();
        let details = index.health_details().unwrap();
        let json = serde_json::to_vec(&details).unwrap();
        eprintln!(
            "HEALTH {count} tracks: {:?}, {:.1} MB",
            start.elapsed(),
            f64::from(u32::try_from(json.len()).unwrap()) / 1e6
        );
        assert_eq!(
            (details.tracks.len(), details.misnamed.len()),
            (count, count)
        );
    }

    /// KAN-102: each unreadable track with its reason, and whether its file
    /// may go to the bin.
    #[test]
    fn the_unreadable_tracks_come_with_their_reason() {
        let (dir, mut index) = library();
        let root = dir.path().join("Musique");
        fs::write(root.join("vide.mp3"), b"").unwrap();
        fs::write(root.join("ouvert.mp3"), b"").unwrap();
        fs::write(root.join("ancien.mp3"), b"").unwrap();
        scan_folder_at(&mut index, &root, NOW).unwrap();
        for (name, cause) in [("ouvert.mp3", Some("locked")), ("ancien.mp3", None)] {
            index
                .conn
                .execute(
                    "UPDATE tracks SET status_cause = ?2 WHERE path LIKE '%' || ?1",
                    rusqlite::params![name, cause],
                )
                .unwrap();
        }
        let id = |name| TrackId(id_ending(&index, name));
        let mut unreadable = index.health_details().unwrap().unreadable;
        unreadable.sort_by_key(|row| row.0);
        let mut expected = [
            UnreadableRow(id("vide.mp3"), Some("Fichier vide"), true),
            UnreadableRow(
                id("ouvert.mp3"),
                Some("Ouvert par un autre programme, qui empêche de le lire"),
                false,
            ),
            UnreadableRow(id("ancien.mp3"), None, false),
        ];
        expected.sort_by_key(|row| row.0);
        assert_eq!(unreadable, expected);
    }

    #[test]
    fn the_files_the_last_template_would_move_are_misnamed() {
        let (_dir, index) = library();
        index.save_tidy_template("{titre}").unwrap();
        let details = index.health_details().unwrap();
        assert_eq!(details.template.as_deref(), Some("{titre}"));
        // The MP3 is already named after its title; the FLAC is not.
        assert_eq!(
            details.misnamed,
            [(
                TrackId(id_ending(&index, "tone.flac")),
                "So What.flac".to_owned()
            )]
        );

        // A template kept that no longer reads: nothing said misnamed.
        index.save_tidy_template("{nope}").unwrap();
        let details = index.health_details().unwrap();
        assert_eq!(
            (details.template.as_deref(), details.misnamed.len()),
            (Some("{nope}"), 0)
        );
    }

    #[test]
    fn the_ignored_reports_are_kept_made_safe() {
        let mut index = Index::open_in_memory().unwrap();
        assert!(index.health_ignored().unwrap().is_empty());
        let kept = index
            .save_health_ignored(vec![
                "track-gaps|album:a".to_owned(),
                String::new(),
                "track-gaps|album:a".to_owned(),
                "x".repeat(MAX_IGNORED_CHARS + 1),
                "no-genre|track:7".to_owned(),
            ])
            .unwrap();
        assert_eq!(kept, ["track-gaps|album:a", "no-genre|track:7"]);
        assert_eq!(index.health_ignored().unwrap(), kept);

        let many: Vec<String> = (0..=MAX_IGNORED).map(|i| format!("c|{i}")).collect();
        assert_eq!(index.save_health_ignored(many).unwrap().len(), MAX_IGNORED);

        index
            .save_json(IGNORED, &serde_json::json!({ "not": "a list" }))
            .unwrap();
        assert!(index.health_ignored().unwrap().is_empty());
    }
}
