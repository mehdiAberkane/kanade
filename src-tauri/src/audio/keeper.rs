//! What the player keeps between two launches (KAN-87), written by a thread
//! of its own. The engine hands what it has after each command and each
//! change of track, held as it is: what it hands is in order. The disk is
//! never touched with the engine held, and is written once a second at
//! most: a slider dragged, or ↑ held, hands dozens of states a second, of
//! which only the last is written. The queue, the heavy part, is handed only
//! when it changed, and written apart from the rest.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use super::engine::Moment;
use super::queue::Queue;

/// What the player is written at most this often, but at its closing.
pub const EVERY: Duration = Duration::from_secs(1);

/// What the engine hands to be kept.
#[derive(Debug, Clone, PartialEq)]
pub struct Keep {
    pub moment: Moment,
    /// The queue, when it changed since it was last handed.
    pub queue: Option<Queue>,
}

#[derive(Default)]
struct Slot {
    /// What was handed and not written yet: only the last.
    waiting: Option<Keep>,
    /// The writer is writing what it took.
    writing: bool,
    /// Asked to write what waits at once, without its pause.
    hurry: bool,
    closing: bool,
}

struct Shared {
    slot: Mutex<Slot>,
    changed: Condvar,
}

impl Shared {
    fn slot(&self) -> MutexGuard<'_, Slot> {
        self.slot.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait<'a>(&self, slot: MutexGuard<'a, Slot>) -> MutexGuard<'a, Slot> {
        self.changed
            .wait(slot)
            .unwrap_or_else(PoisonError::into_inner)
    }
}

/// The thread that writes what the player keeps.
pub struct Keeper {
    shared: Arc<Shared>,
    thread: Option<JoinHandle<()>>,
}

impl Keeper {
    /// Starts the thread that writes by `write`, `every` at most.
    pub fn start(every: Duration, write: impl FnMut(&Keep) + Send + 'static) -> Self {
        let shared = Arc::new(Shared {
            slot: Mutex::new(Slot::default()),
            changed: Condvar::new(),
        });
        let writer = Arc::clone(&shared);
        let thread = thread::Builder::new()
            .name("kanade-keeper".into())
            .spawn(move || run(&writer, every, write))
            .ok();
        Self { shared, thread }
    }

    /// `keep` is what the player has now: it replaces what waits, but a
    /// queue that waits stays when `keep` has none, as the newest one.
    pub fn keep(&self, keep: Keep) {
        let mut slot = self.shared.slot();
        let queue = match (keep.queue, slot.waiting.take()) {
            (Some(queue), _) => Some(queue),
            (None, waiting) => waiting.and_then(|waiting| waiting.queue),
        };
        slot.waiting = Some(Keep {
            moment: keep.moment,
            queue,
        });
        self.shared.changed.notify_all();
    }

    /// Waits until what was handed is written, at once: Kanade closes.
    pub fn flush(&self) {
        let mut slot = self.shared.slot();
        if self.thread.is_none() {
            return;
        }
        slot.hurry = true;
        self.shared.changed.notify_all();
        while slot.waiting.is_some() || slot.writing {
            slot = self.shared.wait(slot);
        }
        slot.hurry = false;
    }
}

impl Drop for Keeper {
    /// What waits is written, then the thread ends.
    fn drop(&mut self) {
        self.shared.slot().closing = true;
        self.shared.changed.notify_all();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn run(shared: &Shared, every: Duration, mut write: impl FnMut(&Keep)) {
    let mut written: Option<Instant> = None;
    let mut slot = shared.slot();
    loop {
        if slot.waiting.is_none() {
            if slot.closing {
                return;
            }
            slot = shared.wait(slot);
            continue;
        }
        let left = written.map_or(Duration::ZERO, |at| every.saturating_sub(at.elapsed()));
        if !left.is_zero() && !slot.hurry && !slot.closing {
            // What comes meanwhile takes the place of what waits.
            slot = shared
                .changed
                .wait_timeout(slot, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
            continue;
        }
        let Some(keep) = slot.waiting.take() else {
            continue;
        };
        slot.writing = true;
        drop(slot);
        // A write that panics costs only that write: the player goes on.
        let _ = catch_unwind(AssertUnwindSafe(|| write(&keep)));
        written = Some(Instant::now());
        slot = shared.slot();
        slot.writing = false;
        shared.changed.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::TrackId;

    fn moment(volume: f32) -> Moment {
        Moment {
            volume,
            ..Moment::default()
        }
    }

    fn queue(ids: &[i64]) -> Queue {
        let mut queue = Queue::default();
        queue.append(&ids.iter().copied().map(TrackId).collect::<Vec<_>>());
        queue
    }

    type Written = Arc<Mutex<Vec<Keep>>>;

    fn keeper(every: Duration) -> (Keeper, Written) {
        let written = Written::default();
        let wrote = Arc::clone(&written);
        let keeper = Keeper::start(every, move |keep| wrote.lock().unwrap().push(keep.clone()));
        (keeper, written)
    }

    #[test]
    fn writes_the_last_state_once_a_second_at_most_and_all_of_it_at_the_end() {
        let (keeper, written) = keeper(Duration::from_secs(60));
        keeper.keep(Keep {
            moment: moment(0.5),
            queue: Some(queue(&[1, 2])),
        });
        keeper.flush();
        // Fifty states in a row: the first one written is still within its
        // minute, so they wait, each in place of the one before.
        for step in 1..=50u8 {
            keeper.keep(Keep {
                moment: moment(f32::from(step) / 100.0),
                queue: None,
            });
        }
        // A queue handed among them stays, the newest one, with the last
        // moment.
        keeper.keep(Keep {
            moment: moment(0.6),
            queue: Some(queue(&[3])),
        });
        keeper.keep(Keep {
            moment: moment(0.7),
            queue: None,
        });
        assert_eq!(written.lock().unwrap().len(), 1, "not before its minute");
        keeper.flush();
        let written = written.lock().unwrap().clone();
        assert_eq!(
            written,
            [
                Keep {
                    moment: moment(0.5),
                    queue: Some(queue(&[1, 2])),
                },
                Keep {
                    moment: moment(0.7),
                    queue: Some(queue(&[3])),
                },
            ]
        );
    }

    #[test]
    fn what_waits_is_written_at_the_end_and_a_write_that_panics_is_lost_alone() {
        let written = Written::default();
        let wrote = Arc::clone(&written);
        let keeper = Keeper::start(Duration::from_secs(60), move |keep| {
            assert!(keep.moment.volume < 0.9, "a write that fails");
            wrote.lock().unwrap().push(keep.clone());
        });
        keeper.keep(Keep {
            moment: moment(0.95),
            queue: None,
        });
        keeper.flush();
        keeper.keep(Keep {
            moment: moment(0.2),
            queue: None,
        });
        keeper.keep(Keep {
            moment: moment(0.3),
            queue: None,
        });
        // Dropped: what waits is written at once, its minute or not.
        drop(keeper);
        assert_eq!(
            *written.lock().unwrap(),
            [Keep {
                moment: moment(0.3),
                queue: None,
            }]
        );
    }

    #[test]
    fn a_state_handed_after_the_pause_is_written_by_itself() {
        let (keeper, written) = keeper(Duration::from_millis(30));
        keeper.keep(Keep {
            moment: moment(0.1),
            queue: None,
        });
        keeper.keep(Keep {
            moment: moment(0.2),
            queue: None,
        });
        for _ in 0..400 {
            if written.lock().unwrap().last().map(|k| k.moment.volume) == Some(0.2) {
                break;
            }
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(
            written.lock().unwrap().last().map(|k| k.moment.volume),
            Some(0.2)
        );
        drop(keeper);
    }
}
