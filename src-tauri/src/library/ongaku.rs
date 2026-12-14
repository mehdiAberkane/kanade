//! Ongaku's backup (PlaylistBackup.kt, BackupArchive.kt in Ongaku): a ZIP
//! archive holding `ongaku.json` and images, or, from its older versions,
//! that JSON alone. Each track is described by its title, artist and
//! album; Kanade reads its favourites (marks.rs) and its playlists, and the
//! interface finds the tracks again, as Ongaku does (src/lib/marks.ts). Its
//! playlists by rule (`ruleLists`) are rules already (KAN-57, rules.rs).
//!
//! The file is not trusted: only the JSON is read from the archive, bounded,
//! and an archive of too many entries is refused before any is read.

use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek};
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::marks::{MAX_ENTRIES, MAX_FILE_BYTES, Mark};
use super::playlists::{MAX_NAME_CHARS, MAX_TRACKS};
use super::rules::Rule;
use super::scan::LibraryError;

/// The backup's format, as its JSON says it.
pub const FORMAT: &str = "ongaku-backup";
/// Entries an archive may hold: Ongaku's own bound (BackupArchive.kt).
const MAX_ARCHIVE_ENTRIES: usize = 5_000;
const JSON_NAME: &str = "ongaku.json";
/// Playlists read from a backup, at most.
const MAX_PLAYLISTS: usize = 10_000;

/// Whether `head`, a file's first bytes, starts a ZIP archive.
pub fn is_archive(head: &[u8]) -> bool {
    head.starts_with(b"PK\x03\x04")
}

/// The JSON of a backup's archive, bounded; None when it holds none.
fn json_from_archive(reader: impl Read + Seek) -> Option<Vec<u8>> {
    let mut archive = zip::ZipArchive::new(reader).ok()?;
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return None;
    }
    let file = archive.by_name(JSON_NAME).ok()?;
    if file.size() > MAX_FILE_BYTES {
        return None;
    }
    let mut json = Vec::new();
    file.take(MAX_FILE_BYTES + 1).read_to_end(&mut json).ok()?;
    (json.len() as u64 <= MAX_FILE_BYTES).then_some(json)
}

/// The JSON of a backup held in memory: the archive's, or the bytes as
/// they are.
pub fn json_of(bytes: &[u8]) -> Option<Vec<u8>> {
    if is_archive(bytes) {
        json_from_archive(Cursor::new(bytes))
    } else {
        Some(bytes.to_vec())
    }
}

/// A file of exchange the user chose (Kanade's or Ongaku's): its JSON,
/// taken from the archive without reading the rest of it. `refused` is the
/// error for a file that is no such thing.
pub fn read_exchange_file(path: &Path, refused: &LibraryError) -> Result<Vec<u8>, LibraryError> {
    let io = |e: std::io::Error| LibraryError::Io {
        message: e.to_string(),
    };
    let mut file = File::open(path).map_err(io)?;
    let mut head = [0; 4];
    let read = file.read(&mut head).map_err(io)?;
    if is_archive(&head[..read]) {
        file.rewind().map_err(io)?;
        return json_from_archive(BufReader::new(file)).ok_or_else(|| refused.clone());
    }
    if file.metadata().map_err(io)?.len() > MAX_FILE_BYTES {
        return Err(refused.clone());
    }
    let mut bytes = head[..read].to_vec();
    file.take(MAX_FILE_BYTES)
        .read_to_end(&mut bytes)
        .map_err(io)?;
    Ok(bytes)
}

/// A playlist of Ongaku's: its tracks as the backup describes them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OngakuPlaylist {
    pub name: String,
    pub tracks: Vec<Mark>,
}

/// A playlist by rule of Ongaku's (its `RuleList`): its keys are those of
/// Kanade's rules, 0 or empty for no condition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OngakuRuleList {
    pub name: String,
    pub rule: Rule,
}

/// The playlists of Ongaku's backup, by hand and by rule.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OngakuLists {
    pub playlists: Vec<OngakuPlaylist>,
    pub rule_lists: Vec<OngakuRuleList>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Backup {
    format: String,
    #[serde(default)]
    playlists: Vec<BackupPlaylist>,
    /// Each read on its own: one Kanade cannot read is left out.
    #[serde(default)]
    rule_lists: Vec<serde_json::Value>,
}

#[derive(Deserialize)]
struct BackupPlaylist {
    #[serde(default)]
    name: String,
    #[serde(default)]
    tracks: Vec<Mark>,
}

/// The playlists of a backup's JSON, bounded; refused when it is no
/// backup of Ongaku's.
pub fn playlists(json: &[u8]) -> Result<OngakuLists, LibraryError> {
    if json.len() as u64 > MAX_FILE_BYTES {
        return Err(LibraryError::NotPlaylistFile);
    }
    let backup: Backup = serde_json::from_slice(json).map_err(|_| LibraryError::NotPlaylistFile)?;
    if backup.format != FORMAT {
        return Err(LibraryError::NotPlaylistFile);
    }
    let mut left = MAX_ENTRIES;
    let rule_lists = backup
        .rule_lists
        .into_iter()
        .take(MAX_PLAYLISTS)
        .filter_map(|list| {
            let name = list
                .get("name")?
                .as_str()?
                .chars()
                .take(MAX_NAME_CHARS)
                .collect();
            let rule = serde_json::from_value(list).ok()?;
            Some(OngakuRuleList { name, rule })
        })
        .collect();
    let playlists = backup
        .playlists
        .into_iter()
        .take(MAX_PLAYLISTS)
        .map(|p| {
            let take = left.min(MAX_TRACKS);
            let tracks: Vec<Mark> = p
                .tracks
                .into_iter()
                .take(take)
                .map(|mark| Mark {
                    favorite: false,
                    rating: 0,
                    ..mark.sanitized()
                })
                .collect();
            left -= tracks.len();
            OngakuPlaylist {
                name: p.name.chars().take(MAX_NAME_CHARS).collect(),
                tracks,
            }
        })
        .collect();
    Ok(OngakuLists {
        playlists,
        rule_lists,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use std::io::Write;

    use super::*;
    use crate::library::rules::RuleFolder;

    /// A backup as Ongaku writes it: its JSON in a ZIP archive, with an
    /// image beside it.
    pub(crate) fn archive(json: &str) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file(JSON_NAME, options).unwrap();
        zip.write_all(json.as_bytes()).unwrap();
        zip.start_file("images/app.jpg", options).unwrap();
        zip.write_all(&[0xFF, 0xD8, 0xFF]).unwrap();
        zip.finish().unwrap().into_inner()
    }

    fn backup() -> String {
        serde_json::json!({
            "format": "ongaku-backup",
            "version": 2,
            "favorites": [{ "title": "Yesterday", "artist": "The Beatles", "album": "Help!" }],
            "playlists": [
                { "name": "Voiture", "tracks": [
                    { "title": "So What", "artist": "Miles Davis", "album": "Kind of Blue" },
                    { "title": "Été", "artist": "Vivaldi", "album": "" }
                ]},
                { "name": "Vide", "tracks": [] }
            ],
            "ruleLists": [
                { "name": "Rock 90", "genre": "Rock", "yearFrom": 1990, "yearTo": 1999,
                  "minSeconds": 0, "maxSeconds": 0, "folder": "" },
                { "name": "Courts", "maxSeconds": 120, "folder": "Music/Rock" },
                { "genre": "Sans nom" },
                { "name": "Abîmée", "yearFrom": -3 }
            ]
        })
        .to_string()
    }

    #[test]
    fn reads_the_playlists_of_an_archive_and_of_its_json() {
        for bytes in [archive(&backup()), backup().into_bytes()] {
            assert_eq!(is_archive(&bytes), bytes.starts_with(b"PK"));
            let json = json_of(&bytes).unwrap();
            let OngakuLists {
                playlists: lists,
                rule_lists,
            } = playlists(&json).unwrap();
            assert_eq!(lists.len(), 2);
            assert_eq!(lists[0].name, "Voiture");
            assert_eq!(lists[0].tracks[1].title, "Été");
            assert_eq!(lists[0].tracks[0].album, "Kind of Blue");
            assert!(lists[1].tracks.is_empty());
            // Its rules are Kanade's; one without a name or of a negative
            // year is left out.
            assert_eq!(
                rule_lists,
                [
                    OngakuRuleList {
                        name: "Rock 90".into(),
                        rule: Rule {
                            genre: "Rock".into(),
                            year_from: 1990,
                            year_to: 1999,
                            ..Rule::default()
                        },
                    },
                    OngakuRuleList {
                        name: "Courts".into(),
                        rule: Rule {
                            max_seconds: 120,
                            folders: vec![RuleFolder {
                                library: None,
                                folder: "Music/Rock".into(),
                            }],
                            ..Rule::default()
                        },
                    },
                ]
            );
        }
        // An older backup has none.
        let older = br#"{"format":"ongaku-backup","playlists":[]}"#;
        assert_eq!(playlists(older).unwrap(), OngakuLists::default());
    }

    #[test]
    fn refuses_what_is_no_backup_and_bounds_what_one_says() {
        for odd in [
            &br#"{"format":"kanade-marks","tracks":[]}"#[..],
            b"#EXTM3U",
            br#"{"format":"ongaku-backup","playlists":3}"#,
        ] {
            assert_eq!(playlists(odd), Err(LibraryError::NotPlaylistFile));
        }
        // An archive without the backup's JSON.
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file("autre.txt", zip::write::SimpleFileOptions::default())
            .unwrap();
        let other = zip.finish().unwrap().into_inner();
        assert_eq!(json_of(&other), None);
        assert_eq!(json_of(b"PK\x03\x04 broken"), None);

        let long = "x".repeat(MAX_NAME_CHARS + 10);
        let many: Vec<serde_json::Value> = (0..MAX_TRACKS + 5)
            .map(|i| serde_json::json!({ "title": i.to_string() }))
            .collect();
        let json = serde_json::json!({
            "format": "ongaku-backup",
            "playlists": [{ "name": long, "tracks": many }, { "name": "B", "tracks": many }]
        });
        let lists = playlists(json.to_string().as_bytes()).unwrap().playlists;
        assert_eq!(lists[0].name.chars().count(), MAX_NAME_CHARS);
        assert_eq!(lists[0].tracks.len(), MAX_TRACKS);
        // No more than MAX_ENTRIES in all.
        assert_eq!(lists[1].tracks.len(), MAX_ENTRIES - MAX_TRACKS);
    }

    #[test]
    fn reads_a_file_from_the_disk_archive_or_not() {
        let dir = tempfile::tempdir().unwrap();
        let refused = LibraryError::NotPlaylistFile;
        let zipped = dir.path().join("ongaku.zip");
        std::fs::write(&zipped, archive(&backup())).unwrap();
        let json = read_exchange_file(&zipped, &refused).unwrap();
        assert_eq!(playlists(&json).unwrap().playlists.len(), 2);

        let plain = dir.path().join("ongaku.json");
        std::fs::write(&plain, backup()).unwrap();
        assert_eq!(
            read_exchange_file(&plain, &refused).unwrap(),
            backup().into_bytes()
        );

        let tiny = dir.path().join("a.m3u");
        std::fs::write(&tiny, "a").unwrap();
        assert_eq!(read_exchange_file(&tiny, &refused).unwrap(), b"a");

        let broken = dir.path().join("broken.zip");
        std::fs::write(&broken, b"PK\x03\x04 nothing").unwrap();
        assert_eq!(read_exchange_file(&broken, &refused), Err(refused.clone()));
        assert!(matches!(
            read_exchange_file(&dir.path().join("absent.zip"), &refused),
            Err(LibraryError::Io { .. })
        ));
    }
}
