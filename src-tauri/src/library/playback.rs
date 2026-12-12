//! Which player plays the tracks: Kanade's own (KAN-8), Windows' own
//! choice, or a program the user picked (KAN-45), kept as JSON in
//! `settings`; and what the built-in player had when Kanade closed. What a
//! program is and how it is launched is in `crate::player`.

use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};

use super::index::Index;
use crate::audio::{Memory, Moment, Queue};

pub(super) const PLAYER: &str = "player";
/// What the built-in player had but its queue (`Moment`). Before KAN-87,
/// the queue too.
const PLAYER_MEMORY: &str = "player_memory";
/// The built-in player's queue, written only when it changes (KAN-87).
const PLAYER_QUEUE: &str = "player_queue";
/// Winamp's keys anywhere in Windows (KAN-75, `crate::hotkeys`): off until
/// the user turns them on. Kept for this PC only, out of the data's backup:
/// another program may hold the keys on another PC.
const GLOBAL_KEYS: &str = "global_keys";

/// The player chosen in Settings › Lecture.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PlayerChoice {
    /// Kanade's own player (KAN-8).
    #[default]
    Builtin,
    /// What Windows opens the file with, as a double click in the Explorer.
    Default,
    /// A program, by the path of its .exe.
    Program { path: String },
}

impl Index {
    /// The player last chosen; Kanade's own when none was, or when what
    /// was kept no longer reads.
    pub fn player_choice(&self) -> rusqlite::Result<PlayerChoice> {
        Ok(self.json(PLAYER)?.unwrap_or_default())
    }

    pub fn save_player_choice(&mut self, choice: &PlayerChoice) -> rusqlite::Result<()> {
        self.save_json(PLAYER, choice)
    }

    /// What the built-in player had when Kanade closed; none at the first
    /// launch, or when what was kept no longer reads. A queue kept by a
    /// Kanade before KAN-87 is read where it was, with the rest.
    pub fn player_memory(&self) -> rusqlite::Result<Option<Memory>> {
        let Some(moment) = self.player_moment()? else {
            return Ok(None);
        };
        let queue = match self.json::<Queue>(PLAYER_QUEUE)? {
            Some(queue) => queue,
            None => self
                .json::<Former>(PLAYER_MEMORY)?
                .map_or_else(Queue::default, |former| former.queue),
        };
        Ok(Some(Memory::of(queue, moment)))
    }

    /// What the built-in player had but its queue: its volume and settings,
    /// without reading a queue of 100,000 tracks.
    pub fn player_moment(&self) -> rusqlite::Result<Option<Moment>> {
        self.json(PLAYER_MEMORY)
    }

    /// Keeps what the built-in player has (KAN-87): `moment`, and `queue`
    /// when it changed, in one transaction.
    pub fn save_player(&self, moment: &Moment, queue: Option<&Queue>) -> rusqlite::Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        if let Some(queue) = queue {
            self.save_json(PLAYER_QUEUE, queue)?;
        }
        self.save_json(PLAYER_MEMORY, moment)?;
        tx.commit()
    }

    #[cfg(test)]
    pub fn save_player_memory(&self, memory: &Memory) -> rusqlite::Result<()> {
        self.save_player(&memory.moment, Some(&memory.queue))
    }

    /// Whether the player takes its keys anywhere in Windows (KAN-75).
    pub fn global_keys(&self) -> rusqlite::Result<bool> {
        Ok(self.json(GLOBAL_KEYS)?.unwrap_or(false))
    }

    pub fn save_global_keys(&self, on: bool) -> rusqlite::Result<()> {
        self.save_json(GLOBAL_KEYS, &on)
    }

    pub(super) fn json<T: serde::de::DeserializeOwned>(
        &self,
        key: &str,
    ) -> rusqlite::Result<Option<T>> {
        let json: Option<String> = self
            .conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .optional()?;
        Ok(json.and_then(|json| serde_json::from_str(&json).ok()))
    }
}

/// The queue as a Kanade before KAN-87 kept it, with the rest.
#[derive(Deserialize)]
struct Former {
    #[serde(default)]
    queue: Queue,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::TrackId;

    #[test]
    fn keeps_the_player_chosen_and_falls_back_on_kanades_own() {
        let mut index = Index::open_in_memory().unwrap();
        assert_eq!(index.player_choice().unwrap(), PlayerChoice::Builtin);
        index.save_player_choice(&PlayerChoice::Default).unwrap();
        assert_eq!(index.player_choice().unwrap(), PlayerChoice::Default);
        let vlc = PlayerChoice::Program {
            path: r"C:\Program Files\VideoLAN\VLC\vlc.exe".into(),
        };
        index.save_player_choice(&vlc).unwrap();
        assert_eq!(index.player_choice().unwrap(), vlc);
        index.save_json(PLAYER, &"not a choice").unwrap();
        assert_eq!(index.player_choice().unwrap(), PlayerChoice::Builtin);
    }

    fn queue(ids: &[i64]) -> Queue {
        let mut queue = Queue::default();
        queue.append(&ids.iter().copied().map(TrackId).collect::<Vec<_>>());
        queue
    }

    #[test]
    fn keeps_what_the_built_in_player_had() {
        let index = Index::open_in_memory().unwrap();
        assert_eq!(index.player_memory().unwrap(), None);
        let memory = Memory {
            queue: queue(&[4, 5]),
            moment: Moment {
                position_ms: 42_000,
                volume: 0.4,
                ..Moment::default()
            },
        };
        index.save_player_memory(&memory).unwrap();
        assert_eq!(index.player_memory().unwrap(), Some(memory.clone()));
        // The rest without the queue: the queue kept stands.
        let louder = Moment {
            volume: 0.9,
            ..memory.moment
        };
        index.save_player(&louder, None).unwrap();
        assert_eq!(
            index.player_memory().unwrap(),
            Some(Memory {
                queue: queue(&[4, 5]),
                moment: louder.clone(),
            })
        );
        assert_eq!(index.player_moment().unwrap(), Some(louder.clone()));
        // The track playing moved on: its place is kept with the rest.
        let on = Moment {
            place: Some(crate::audio::queue::Place { at: Some(1) }),
            ..louder
        };
        index.save_player(&on, None).unwrap();
        let recalled = index.player_memory().unwrap().unwrap();
        assert_eq!(recalled.queue.current(), Some(TrackId(5)));
        index.save_json(PLAYER_MEMORY, &"not a memory").unwrap();
        assert_eq!(index.player_memory().unwrap(), None);
    }

    /// A Kanade before KAN-87 kept the queue with the rest: it is read
    /// there, until the player keeps it in its own key.
    #[test]
    fn reads_the_queue_a_former_kanade_kept_with_the_rest() {
        let index = Index::open_in_memory().unwrap();
        let former = serde_json::json!({
            "queue": queue(&[7, 8, 9]),
            "positionMs": 12_000,
            "volume": 0.5,
            "repeat": "all",
        });
        index.save_json(PLAYER_MEMORY, &former).unwrap();
        let memory = index.player_memory().unwrap().unwrap();
        assert_eq!(memory.queue, queue(&[7, 8, 9]));
        assert_eq!(
            (memory.moment.position_ms, memory.moment.volume),
            (12_000, 0.5)
        );
        assert_eq!(memory.moment.repeat, crate::audio::Repeat::All);
        // Kept anew: its queue in its own key, the rest without it.
        index
            .save_player(&memory.moment, Some(&memory.queue))
            .unwrap();
        let rest: serde_json::Value = index.json(PLAYER_MEMORY).unwrap().unwrap();
        assert!(rest.get("queue").is_none(), "{rest}");
        assert_eq!(index.player_memory().unwrap(), Some(memory));
    }

    #[test]
    fn takes_the_keys_anywhere_only_once_asked() {
        let index = Index::open_in_memory().unwrap();
        assert!(!index.global_keys().unwrap(), "off by default");
        index.save_global_keys(true).unwrap();
        assert!(index.global_keys().unwrap());
        index.save_global_keys(false).unwrap();
        assert!(!index.global_keys().unwrap());
        index.save_json(GLOBAL_KEYS, &"on").unwrap();
        assert!(!index.global_keys().unwrap());
    }
}
