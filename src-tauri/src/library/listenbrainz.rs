//! The listens sent to ListenBrainz (KAN-95), MetaBrainz's service, as
//! MusicBrainz is: off until the user gives the token of their account and
//! turns it on. What leaves the PC, and nothing else: the artist, the title
//! and the album of each listen, when it started, and Kanade's name and
//! version (`body`).
//!
//! The history of the listens (`listens`, KAN-48) is the sending queue too:
//! each row says where it is on its way (`sending`). Without a network it
//! waits there, and goes later (`sender`). A playback is sent once heard as
//! far as ListenBrainz asks (half of the track or 4 minutes,
//! `audio::listening`), where Kanade counts it at 30 s.
//!
//! The token is a secret: Windows' credential manager keeps it (secrets.rs),
//! never the database nor the data backup, and nothing prints it.

use std::fmt;

use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::index::{Index, TrackId};
use super::scan::LibraryError;
use super::service::LibraryService;
use crate::audio::COUNT_AFTER;
use crate::online::{Fetch, NetError, Url};

mod sender;
#[cfg(test)]
mod tests;

pub use sender::{Sender, Sending};

const ROOT: &str = "https://api.listenbrainz.org/1/";
/// The account (`Account`), in `settings`.
const ACCOUNT: &str = "listenbrainz";

/// Where a listen is on its way, in `listens.sending`. NULL: kept here, as
/// the listens of before and those heard while the sending is off; sent
/// only if the user asks for the history to be.
mod way {
    /// Counted by Kanade, not heard as far as ListenBrainz asks: not sent.
    pub const SHORT: i64 = 0;
    pub const WAITING: i64 = 1;
    pub const SENT: i64 = 2;
    /// ListenBrainz refused it, on its own.
    pub const REFUSED: i64 = 3;
}
pub use way::SHORT;

/// The listens of one request: ListenBrainz takes 1,000 at most.
pub const BATCH: usize = 500;
/// A text sent is cut there: a listen weighs 10 KB at most for
/// ListenBrainz, whatever its letters.
const MAX_TEXT: usize = 500;
/// A token is a UUID today; some room is left.
const MAX_TOKEN: usize = 100;

/// The token of the user's account, from listenbrainz.org/settings.
pub struct Token(String);

impl Token {
    /// None when `text` cannot be one: it goes into a header.
    pub fn read(text: &str) -> Option<Self> {
        let text = text.trim();
        let fits = (1..=MAX_TOKEN).contains(&text.len())
            && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
        fits.then(|| Self(text.to_owned()))
    }

    pub fn secret(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token(…)")
    }
}

/// The account the listens go to. Kept once disconnected: the same one
/// connected again does not get twice what it has.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub user: String,
    pub connected: bool,
    /// The listens go as they come.
    pub on: bool,
}

impl Account {
    fn sends(&self) -> bool {
        self.connected && self.on
    }
}

/// How many listens are where.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Ways {
    pub waiting: u32,
    pub sent: u32,
    pub refused: u32,
    /// Kept here, that the user may ask to send.
    pub history: u32,
}

/// A listen that waits to be sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Waiting {
    /// Its row in `listens`.
    pub row: i64,
    pub at_ms: i64,
    pub artist: String,
    pub title: String,
    pub album: Option<String>,
}

/// A text as it is sent: without control characters (ListenBrainz refuses
/// some), cut. None when nothing is left.
fn sent_text(text: &str) -> Option<String> {
    let text: String = text
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_TEXT)
        .collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

impl Waiting {
    /// When the playback started, in seconds: it counted 30 s later (or
    /// half of a shorter track). The same each time it is sent:
    /// ListenBrainz's server tells a listen it already has by its time and
    /// its track (read in its code on 13/12/2026, not in its documentation).
    fn started(&self) -> i64 {
        let before = i64::try_from(COUNT_AFTER.as_millis()).unwrap_or(0);
        (self.at_ms - before).div_euclid(1_000)
    }

    /// What ListenBrainz receives of it; none without a title or an artist.
    fn payload(&self) -> Option<serde_json::Value> {
        let mut track = json!({
            "artist_name": sent_text(&self.artist)?,
            "track_name": sent_text(&self.title)?,
            "additional_info": {
                "media_player": "Kanade",
                "submission_client": "Kanade",
                "submission_client_version": env!("CARGO_PKG_VERSION"),
            },
        });
        if let Some(album) = self.album.as_deref().and_then(sent_text) {
            track["release_name"] = album.into();
        }
        Some(json!({ "listened_at": self.started(), "track_metadata": track }))
    }
}

/// The body of the request that sends `payloads`.
fn body(payloads: &[serde_json::Value]) -> Vec<u8> {
    let kind = if payloads.len() == 1 {
        "single"
    } else {
        "import"
    };
    json!({ "listen_type": kind, "payload": payloads })
        .to_string()
        .into_bytes()
}

fn address(path: &str) -> Result<Url, NetError> {
    Url::parse(ROOT)
        .and_then(|root| root.join(path))
        .map_err(|_| NetError::NotAllowed)
}

/// Sends listens to the account of `token`.
async fn submit(
    web: &impl Fetch,
    token: &Token,
    payloads: &[serde_json::Value],
) -> Result<(), NetError> {
    let url = address("submit-listens")?;
    web.ask(url, token.secret(), Some(body(payloads))).await?;
    Ok(())
}

/// What ListenBrainz says of a token.
#[derive(Deserialize)]
struct Checked {
    valid: bool,
    user_name: Option<String>,
}

/// The name of the account `token` is of; none when it is of none.
pub async fn account_of(web: &impl Fetch, token: &Token) -> Result<Option<String>, NetError> {
    let answer = web
        .ask(address("validate-token")?, token.secret(), None)
        .await;
    let answer = match answer {
        Err(NetError::Status { code: 400 | 401 }) => return Ok(None),
        answer => answer?,
    };
    let checked: Checked = serde_json::from_slice(&answer).map_err(|_| NetError::BadResponse)?;
    Ok(checked
        .user_name
        .filter(|_| checked.valid)
        .and_then(|name| sent_text(&name)))
}

impl Index {
    pub fn listenbrainz_account(&self) -> rusqlite::Result<Account> {
        Ok(self.json(ACCOUNT)?.unwrap_or_default())
    }

    /// The listens go to `user` from now on: turned on. Another account than
    /// the one before has none of them yet.
    pub fn connect_listenbrainz(&mut self, user: &str) -> rusqlite::Result<()> {
        if self.listenbrainz_account()?.user != user {
            self.conn.execute(
                "UPDATE listens SET sending = NULL WHERE sending <> ?1",
                [way::SHORT],
            )?;
        }
        self.save_json(
            ACCOUNT,
            &Account {
                user: user.to_owned(),
                connected: true,
                on: true,
            },
        )
    }

    /// Nothing goes any more: what waited stays here.
    pub fn disconnect_listenbrainz(&mut self) -> rusqlite::Result<()> {
        let account = self.listenbrainz_account()?;
        self.conn.execute(
            "UPDATE listens SET sending = NULL WHERE sending = ?1",
            [way::WAITING],
        )?;
        self.save_json(
            ACCOUNT,
            &Account {
                connected: false,
                on: false,
                ..account
            },
        )
    }

    pub fn turn_listenbrainz(&mut self, on: bool) -> rusqlite::Result<()> {
        let account = self.listenbrainz_account()?;
        self.save_json(ACCOUNT, &Account { on, ..account })
    }

    /// The last playback of `id` was heard as far as ListenBrainz asks: it
    /// waits to be sent, or stays here while the sending is off.
    pub fn heard_half(&mut self, id: TrackId) -> rusqlite::Result<()> {
        let way = self.listenbrainz_account()?.sends().then_some(way::WAITING);
        self.conn.execute(
            "UPDATE listens SET sending = ?2 WHERE sending = ?3 AND rowid = \
             (SELECT rowid FROM listens WHERE track_id = ?1 ORDER BY rowid DESC LIMIT 1)",
            params![id.0, way, way::SHORT],
        )?;
        Ok(())
    }

    /// Every listen kept here waits to be sent: the history the user asks to
    /// send. Returns how many.
    pub fn send_history(&mut self) -> rusqlite::Result<usize> {
        self.conn.execute(
            "UPDATE listens SET sending = ?1 WHERE sending IS NULL \
             AND coalesce(artist, album_artist) IS NOT NULL",
            [way::WAITING],
        )
    }

    /// The next listens to send, oldest first, `limit` at most. Without an
    /// artist, the album's; without any, ListenBrainz takes none.
    pub fn waiting_listens(&self, limit: usize) -> rusqlite::Result<Vec<Waiting>> {
        self.conn
            .prepare_cached(
                "SELECT rowid, at_ms, coalesce(artist, album_artist, ''), title, album \
                 FROM listens WHERE sending = 1 ORDER BY at_ms LIMIT ?1",
            )?
            .query_map([i64::try_from(limit).unwrap_or(i64::MAX)], |r| {
                Ok(Waiting {
                    row: r.get(0)?,
                    at_ms: r.get(1)?,
                    artist: r.get(2)?,
                    title: r.get(3)?,
                    album: r.get(4)?,
                })
            })?
            .collect()
    }

    /// These listens no longer wait: `way`. One put back meanwhile (the
    /// account disconnected) stays as it is.
    fn settle_listens(&mut self, rows: &[i64], way: i64) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        {
            let mut stmt =
                tx.prepare("UPDATE listens SET sending = ?2 WHERE rowid = ?1 AND sending = 1")?;
            for row in rows {
                stmt.execute([*row, way])?;
            }
        }
        tx.commit()
    }

    pub fn listens_on_their_way(&self) -> rusqlite::Result<Ways> {
        self.conn.query_row(
            "SELECT count(*) FILTER (WHERE sending = ?1), \
             count(*) FILTER (WHERE sending = ?2), \
             count(*) FILTER (WHERE sending = ?3), \
             count(*) FILTER (WHERE sending IS NULL \
             AND coalesce(artist, album_artist) IS NOT NULL) FROM listens",
            [way::WAITING, way::SENT, way::REFUSED],
            |r| {
                Ok(Ways {
                    waiting: r.get(0)?,
                    sent: r.get(1)?,
                    refused: r.get(2)?,
                    history: r.get(3)?,
                })
            },
        )
    }
}
