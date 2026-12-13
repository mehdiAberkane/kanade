//! The thread that sends the listens (KAN-95): as they come, or once the
//! network is back. The player and the commands never wait for it.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError, mpsc};
use std::time::{Duration, Instant};

use serde::Serialize;

use super::{Account, BATCH, LibraryError, LibraryService, Token, Ways, account_of, submit, way};
use crate::online::{Fetch, NetError};
use crate::secrets::Secrets;

#[cfg(test)]
mod tests;

/// How long to wait after each failure in a row before the next try.
const AGAIN: [Duration; 4] = [
    Duration::from_secs(60),
    Duration::from_secs(5 * 60),
    Duration::from_secs(15 * 60),
    Duration::from_secs(30 * 60),
];

/// Why nothing goes, though it should.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Problem {
    /// ListenBrainz did not answer, or not as it should: tried again later,
    /// on its own.
    Later { error: NetError },
    /// ListenBrainz no longer takes the token: the user gives another.
    TokenRefused,
    /// Windows' credential manager no longer has it, or does not give it.
    TokenGone,
}

/// Where the sending is, for Réglages.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Sending {
    /// The account connected.
    pub user: Option<String>,
    pub on: bool,
    #[serde(flatten)]
    pub ways: Ways,
    pub problem: Option<Problem>,
}

/// What wakes the thread.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Wake {
    /// A listen to send: its turn comes.
    Listen,
    /// The user changed something, or asks to try again: at once.
    User,
}

/// What the thread does next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Next {
    /// More may wait: goes on.
    On,
    /// Nothing to send, or nothing can be until the user does something.
    Idle,
    /// Tried again after this long.
    After(Duration),
}

struct Shared {
    service: Arc<LibraryService>,
    secrets: Box<dyn Secrets>,
    problem: Mutex<Option<Problem>>,
}

impl Shared {
    fn problem(&self) -> MutexGuard<'_, Option<Problem>> {
        self.problem.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn state(&self) -> Result<Sending, LibraryError> {
        let Account {
            user,
            connected,
            on,
        } = self.service.index().listenbrainz_account()?;
        // A count of the whole history: no command waits for it.
        let ways = self.service.reads().listens_on_their_way()?;
        Ok(Sending {
            user: connected.then_some(user),
            on,
            ways,
            problem: *self.problem(),
        })
    }
}

/// The sending, as the commands and the player reach it.
pub struct Sender {
    shared: Arc<Shared>,
    wake: mpsc::Sender<Wake>,
}

impl Sender {
    /// Starts the thread; `tell` runs on it, each time the state changed.
    /// What waited is sent at once, if the user left the sending on.
    pub fn start(
        service: Arc<LibraryService>,
        secrets: impl Secrets + 'static,
        web: impl Fetch + Send + 'static,
        tell: impl Fn(&Sending) + Send + 'static,
    ) -> Self {
        let shared = Arc::new(Shared {
            service,
            secrets: Box::new(secrets),
            problem: Mutex::default(),
        });
        let (wake, wakes) = mpsc::channel();
        let mut worker = Worker::new(Arc::clone(&shared), web);
        std::thread::spawn(move || worker.run(&wakes, tell));
        Self { shared, wake }
    }

    pub fn state(&self) -> Result<Sending, LibraryError> {
        self.shared.state()
    }

    /// A listen was heard as far as ListenBrainz asks.
    pub fn listen(&self) {
        // The thread ends only with Kanade.
        let _ = self.wake.send(Wake::Listen);
    }

    /// The user gives the token of their account: checked with
    /// ListenBrainz, then kept by Windows, and the listens go from now on.
    pub async fn connect(&self, web: &impl Fetch, text: &str) -> Result<Sending, LibraryError> {
        let token = Token::read(text).ok_or(LibraryError::ListenbrainzToken)?;
        let user = account_of(web, &token)
            .await
            .map_err(|error| LibraryError::Listenbrainz { error })?
            .ok_or(LibraryError::ListenbrainzToken)?;
        self.shared
            .secrets
            .set(token.secret())
            .map_err(|message| LibraryError::SecretNotKept { message })?;
        self.shared.service.index().connect_listenbrainz(&user)?;
        self.again()
    }

    /// The token forgotten, by Windows first; what waited stays here.
    pub fn disconnect(&self) -> Result<Sending, LibraryError> {
        self.shared
            .secrets
            .remove()
            .map_err(|message| LibraryError::SecretNotKept { message })?;
        self.shared.service.index().disconnect_listenbrainz()?;
        self.again()
    }

    /// Turns the sending on or off, the account kept.
    pub fn turn(&self, on: bool) -> Result<Sending, LibraryError> {
        self.shared.service.index().turn_listenbrainz(on)?;
        self.again()
    }

    /// The listens kept here go too.
    pub fn send_history(&self) -> Result<Sending, LibraryError> {
        self.shared.service.index().send_history()?;
        self.again()
    }

    /// The user changed something, or asks to try again: what went wrong is
    /// tried again at once.
    pub fn again(&self) -> Result<Sending, LibraryError> {
        *self.shared.problem() = None;
        let _ = self.wake.send(Wake::User);
        self.state()
    }
}

/// What the thread runs, a request at a time.
struct Worker<W> {
    shared: Arc<Shared>,
    web: W,
    /// The listens of the next request: fewer once ListenBrainz refused
    /// some, to find which.
    batch: usize,
    /// The failures in a row.
    failed: usize,
    /// Nothing goes until the user does something.
    halted: bool,
}

impl<W: Fetch> Worker<W> {
    fn new(shared: Arc<Shared>, web: W) -> Self {
        Self {
            shared,
            web,
            batch: BATCH,
            failed: 0,
            halted: false,
        }
    }

    fn run(&mut self, wakes: &mpsc::Receiver<Wake>, tell: impl Fn(&Sending)) {
        loop {
            // The database busy or full: as without a network.
            let next = self.step().unwrap_or(Next::After(AGAIN[0]));
            if let Ok(state) = self.shared.state() {
                tell(&state);
            }
            let until = match next {
                Next::On => continue,
                Next::Idle => None,
                Next::After(wait) => Some(Instant::now() + wait),
            };
            match self.wait(wakes, until, &tell) {
                Some(Wake::Listen) => {}
                Some(Wake::User) => {
                    self.halted = false;
                    self.failed = 0;
                }
                None => return,
            }
        }
    }

    /// Waits for something to do: none once Kanade closes. Before `until`,
    /// a new listen only waits with the others.
    fn wait(
        &self,
        wakes: &mpsc::Receiver<Wake>,
        until: Option<Instant>,
        tell: impl Fn(&Sending),
    ) -> Option<Wake> {
        let Some(until) = until else {
            return wakes.recv().ok();
        };
        loop {
            match wakes.recv_timeout(until.saturating_duration_since(Instant::now())) {
                Ok(Wake::User) => return Some(Wake::User),
                Ok(Wake::Listen) => {
                    if let Ok(state) = self.shared.state() {
                        tell(&state);
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => return Some(Wake::Listen),
                Err(mpsc::RecvTimeoutError::Disconnected) => return None,
            }
        }
    }

    /// Sends the next listens that wait, if any may go.
    fn step(&mut self) -> Result<Next, LibraryError> {
        let waiting = {
            let index = self.shared.service.index();
            if self.halted || !index.listenbrainz_account()?.sends() {
                return Ok(Next::Idle);
            }
            index.waiting_listens(self.batch)?
        };
        if waiting.is_empty() {
            *self.shared.problem() = None;
            return Ok(Next::Idle);
        }
        let secret = self.shared.secrets.get().ok().flatten();
        let Some(token) = secret.as_deref().and_then(Token::read) else {
            return Ok(self.halt(Problem::TokenGone));
        };
        let (mut rows, mut payloads, mut nameless) = (Vec::new(), Vec::new(), Vec::new());
        for listen in &waiting {
            if let Some(payload) = listen.payload() {
                rows.push(listen.row);
                payloads.push(payload);
            } else {
                nameless.push(listen.row);
            }
        }
        self.settle(&nameless, way::REFUSED)?;
        if rows.is_empty() {
            return Ok(Next::On);
        }
        // No lock is held while it is asked.
        let error = match tauri::async_runtime::block_on(submit(&self.web, &token, &payloads)) {
            Ok(()) => {
                self.settle(&rows, way::SENT)?;
                self.batch = (self.batch * 2).min(BATCH);
                self.failed = 0;
                *self.shared.problem() = None;
                return Ok(Next::On);
            }
            Err(NetError::Status { code: 400 }) if rows.len() > 1 => {
                // One of them is refused: found by halves.
                self.batch = rows.len() / 2;
                return Ok(Next::On);
            }
            Err(NetError::Status { code: 400 }) => {
                self.settle(&rows, way::REFUSED)?;
                return Ok(Next::On);
            }
            Err(NetError::Status { code: 401 }) => {
                return Ok(self.halt(Problem::TokenRefused));
            }
            Err(error) => error,
        };
        *self.shared.problem() = Some(Problem::Later { error });
        let wait = AGAIN[self.failed.min(AGAIN.len() - 1)];
        self.failed += 1;
        Ok(Next::After(match error {
            NetError::RateLimited { wait_s } => Duration::from_secs(wait_s),
            _ => wait,
        }))
    }

    fn halt(&mut self, problem: Problem) -> Next {
        *self.shared.problem() = Some(problem);
        self.halted = true;
        Next::Idle
    }

    fn settle(&self, rows: &[i64], way: i64) -> Result<(), LibraryError> {
        Ok(self.shared.service.index().settle_listens(rows, way)?)
    }
}
