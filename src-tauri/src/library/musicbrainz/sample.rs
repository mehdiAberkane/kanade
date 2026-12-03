//! MusicBrainz's answers for the tests, in its JSON as the web service
//! gives it (fmt=json), cut to what Kanade reads and a little more.

use serde_json::{Value, json};

/// An identifier as MusicBrainz writes them, made of `n`.
pub fn mbid(n: u32) -> String {
    format!("{n:08x}-0000-4000-8000-00000000000{}", n % 10)
}

pub fn credit(name: &str, artist: u32) -> Value {
    json!([{
        "name": name,
        "joinphrase": "",
        "artist": { "id": mbid(artist), "name": name, "sort-name": name }
    }])
}

/// A release of `discs`, each a list of (title, length in ms).
pub fn release(id: u32, title: &str, artist: &str, discs: &[&[(&str, u64)]]) -> Value {
    let media: Vec<Value> = discs
        .iter()
        .enumerate()
        .map(|(d, tracks)| {
            let tracks: Vec<Value> = tracks
                .iter()
                .enumerate()
                .map(|(t, (title, length))| {
                    let n = id * 1000 + u32::try_from(d * 100 + t).unwrap();
                    json!({
                        "id": mbid(n),
                        "number": (t + 1).to_string(),
                        "position": t + 1,
                        "title": title,
                        "length": length,
                        "artist-credit": credit(artist, 1),
                        "recording": { "id": mbid(n + 500), "title": title, "length": length }
                    })
                })
                .collect();
            json!({
                "position": d + 1,
                "format": "CD",
                "track-count": tracks.len(),
                "tracks": tracks
            })
        })
        .collect();
    json!({
        "id": mbid(id),
        "title": title,
        "status": "Official",
        "date": "1969-09-26",
        "country": "GB",
        "artist-credit": credit(artist, 1),
        "media": media,
        "cover-art-archive": { "artwork": true, "count": 2, "front": true, "back": true, "darkened": false }
    })
}

/// What a search lists: releases and their groups.
pub fn search(found: &[(u32, u32)]) -> Value {
    let releases: Vec<Value> = found
        .iter()
        .map(|(release, group)| {
            json!({
                "id": mbid(*release),
                "score": 100,
                "title": "Abbey Road",
                "release-group": { "id": mbid(*group), "primary-type": "Album" }
            })
        })
        .collect();
    json!({ "created": "2026-12-02T10:00:00.000Z", "count": releases.len(), "offset": 0, "releases": releases })
}

/// The releases of a group.
pub fn browse(releases: Vec<Value>) -> Value {
    let count = releases.len();
    json!({ "release-count": count, "release-offset": 0, "releases": Value::Array(releases) })
}

/// A lookup of a release, with its group.
pub fn lookup(release: u32, group: u32) -> Value {
    json!({ "id": mbid(release), "title": "Abbey Road", "release-group": { "id": mbid(group) } })
}
