//! Where the queue was played from (KAN-96): a library, the favourites, a
//! playlist, an album… Said by the interface with the tracks it plays
//! (`audio_add`), kept with the queue and told with the player's state, so
//! that the window marks the list that plays and says it in the « En cours »
//! column. The player itself never reads it: a name in it is only shown.

use serde::{Deserialize, Serialize};

use crate::library::LibraryId;
use crate::library::playlists::{FolderId, PlaylistId};
use crate::library::rules::AutoKind;
use crate::library::track::MAX_TAG_CHARS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Origin {
    /// The music's page: a library, or all of them (none).
    Library {
        id: Option<LibraryId>,
    },
    /// The favourites' page (KAN-52).
    Favorites,
    Playlist {
        id: PlaylistId,
    },
    /// A folder of playlists, all of them played.
    Folder {
        id: FolderId,
    },
    /// An automatic playlist (KAN-57).
    Auto {
        id: AutoKind,
    },
    /// An album's page: its title and artist, as the interface groups them.
    Album {
        title: String,
        artist: Option<String>,
    },
    /// An artist's page.
    Artist {
        name: String,
    },
    /// A genre's page (KAN-111): its name as the tags spell it.
    Genre {
        name: String,
    },
    /// A folder of a library (KAN-112): its own name only, said back to the
    /// window. Never a path: nothing is opened by it (KAN-23).
    Directory {
        name: String,
    },
    /// A mix (KAN-95), by what it started from: a track's title, an
    /// album's, an artist's name.
    Mix {
        name: String,
    },
}

impl Origin {
    /// Its names cut as a tag's value is: the interface sends what it read
    /// in the tags.
    #[must_use]
    pub fn bounded(self) -> Self {
        match self {
            Self::Album { title, artist } => Self::Album {
                title: cut(title),
                artist: artist.map(cut),
            },
            Self::Artist { name } => Self::Artist { name: cut(name) },
            Self::Genre { name } => Self::Genre { name: cut(name) },
            Self::Directory { name } => Self::Directory { name: cut(name) },
            Self::Mix { name } => Self::Mix { name: cut(name) },
            other => other,
        }
    }
}

fn cut(text: String) -> String {
    if text.chars().count() <= MAX_TAG_CHARS {
        text
    } else {
        text.chars().take(MAX_TAG_CHARS).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_the_interface_says() {
        let read = |json: &str| serde_json::from_str::<Origin>(json).unwrap();
        assert_eq!(
            read(r#"{"kind":"library","id":null}"#),
            Origin::Library { id: None }
        );
        assert_eq!(
            read(r#"{"kind":"library","id":3}"#),
            Origin::Library {
                id: Some(LibraryId(3))
            }
        );
        assert_eq!(read(r#"{"kind":"favorites"}"#), Origin::Favorites);
        assert_eq!(
            read(r#"{"kind":"playlist","id":7}"#),
            Origin::Playlist { id: PlaylistId(7) }
        );
        assert_eq!(
            read(r#"{"kind":"folder","id":2}"#),
            Origin::Folder { id: FolderId(2) }
        );
        assert_eq!(
            read(r#"{"kind":"auto","id":"neverPlayed"}"#),
            Origin::Auto {
                id: AutoKind::NeverPlayed
            }
        );
        assert_eq!(
            read(r#"{"kind":"album","title":"Kind of Blue","artist":null}"#),
            Origin::Album {
                title: "Kind of Blue".to_owned(),
                artist: None
            }
        );
        assert_eq!(
            read(r#"{"kind":"genre","name":"Jazz"}"#),
            Origin::Genre {
                name: "Jazz".to_owned()
            }
        );
        assert_eq!(
            read(r#"{"kind":"directory","name":"1969 - Abbey Road"}"#),
            Origin::Directory {
                name: "1969 - Abbey Road".to_owned()
            }
        );
        // Told back as it was said.
        let artist = Origin::Artist {
            name: "Miles Davis".to_owned(),
        };
        assert_eq!(
            serde_json::to_string(&artist).unwrap(),
            r#"{"kind":"artist","name":"Miles Davis"}"#
        );
        for refused in [
            r#"{"kind":"path","path":"C:\\Windows"}"#,
            r#"{"kind":"playlist"}"#,
            r#"{"kind":"auto","id":"everything"}"#,
            r#"{"kind":"directory","path":"C:\\Windows"}"#,
        ] {
            assert!(
                serde_json::from_str::<Origin>(refused).is_err(),
                "{refused}"
            );
        }
    }

    #[test]
    fn cuts_its_names_as_a_tag_is() {
        let long = "é".repeat(MAX_TAG_CHARS + 10);
        let Origin::Album { title, artist } = (Origin::Album {
            title: long.clone(),
            artist: Some(long.clone()),
        })
        .bounded() else {
            panic!("not an album");
        };
        assert_eq!(title.chars().count(), MAX_TAG_CHARS);
        assert_eq!(artist.map(|a| a.chars().count()), Some(MAX_TAG_CHARS));
        let Origin::Artist { name } = (Origin::Artist { name: long }).bounded() else {
            panic!("not an artist");
        };
        assert_eq!(name.chars().count(), MAX_TAG_CHARS);
        let Origin::Genre { name } = (Origin::Genre {
            name: "é".repeat(MAX_TAG_CHARS + 1),
        })
        .bounded() else {
            panic!("not a genre");
        };
        assert_eq!(name.chars().count(), MAX_TAG_CHARS);
        let Origin::Directory { name } = (Origin::Directory {
            name: "é".repeat(MAX_TAG_CHARS + 1),
        })
        .bounded() else {
            panic!("not a folder");
        };
        assert_eq!(name.chars().count(), MAX_TAG_CHARS);
        let short = Origin::Artist {
            name: "Nina".to_owned(),
        };
        assert_eq!(short.clone().bounded(), short);
        assert_eq!(Origin::Favorites.bounded(), Origin::Favorites);
    }
}
