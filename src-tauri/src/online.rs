//! Kanade on the network (KAN-30): only when the user asks for it, only to
//! the hosts listed here, and only from the Rust side (the page's content
//! policy gives it no network at all).
//!
//! Every request goes through `Web`: HTTPS, to `HOSTS` and the Internet
//! Archive's `ARCHIVE_NODES` and nowhere else (a redirect elsewhere is
//! refused), with a User-Agent that says what asks, as MusicBrainz requires
//! (the project's page, never a personal address), one request a second at
//! most to MusicBrainz, an answer of `MAX_BODY` at most, and a time limit.
//! What each service receives is said where it is asked
//! (library/musicbrainz.rs, library/coverart.rs).

use std::future::Future;
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

pub use reqwest::Url;
use serde::Serialize;

/// Who asks: MusicBrainz turns away clients that do not say it.
pub const USER_AGENT: &str = concat!(
    "Kanade/",
    env!("CARGO_PKG_VERSION"),
    " ( https://github.com/mehdiAberkane/kanade )"
);

/// The only hosts Kanade reaches: MusicBrainz for the tags (KAN-30), Cover
/// Art Archive for the covers (KAN-69), and the Internet Archive, where Cover
/// Art Archive keeps its files and sends each request.
pub const HOSTS: &[&str] = &["musicbrainz.org", "coverartarchive.org", "archive.org"];

/// The Internet Archive's data servers, where `archive.org` sends a request
/// for a file: `ia801503.us.archive.org`, `dn711301.ca.archive.org`. One
/// name of letters and digits before one of these, nothing else.
pub const ARCHIVE_NODES: &[&str] = &["us.archive.org", "ca.archive.org"];

/// MusicBrainz asks for one request a second at most; the Internet Archive
/// does not.
const PACED: &[&str] = &["musicbrainz.org"];

/// The largest answer read: far more than an album's editions.
pub const MAX_BODY: usize = 4 * 1024 * 1024;
const MAX_REDIRECTS: usize = 3;
const TIMEOUT: Duration = Duration::from_secs(20);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// MusicBrainz asks each client for one request a second at most.
const PACE: Duration = Duration::from_secs(1);

/// Why nothing came back. The interface says each in its own words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NetError {
    /// No connection, or the host is out of reach (name, proxy, firewall).
    Offline,
    TimedOut,
    /// An answer larger than `MAX_BODY`.
    TooBig,
    /// An address, or a redirect, outside the rules.
    NotAllowed,
    /// The service answered with an error: 503 when it is busy.
    Status {
        code: u16,
    },
    /// An answer Kanade cannot read.
    BadResponse,
}

/// What asks the network: `Web`, or a fake one in the tests.
pub trait Fetch: Sync {
    /// The body of the answer to a GET of `url`.
    fn get(&self, url: Url) -> impl Future<Output = Result<Vec<u8>, NetError>> + Send;
}

/// Where requests may go.
#[derive(Debug, Clone, Copy)]
struct Rules {
    https: bool,
    hosts: &'static [&'static str],
    /// Domains whose servers are reached by one name (`ARCHIVE_NODES`).
    nodes: &'static [&'static str],
    /// The hosts asked one request a second at most.
    paced: &'static [&'static str],
    /// The port, none for the scheme's own.
    port: Option<u16>,
}

const LIVE: Rules = Rules {
    https: true,
    hosts: HOSTS,
    nodes: ARCHIVE_NODES,
    paced: PACED,
    port: None,
};

impl Rules {
    fn allow(&self, url: &Url) -> bool {
        url.scheme() == if self.https { "https" } else { "http" }
            && url.username().is_empty()
            && url.password().is_none()
            && url.port() == self.port
            && url.host_str().is_some_and(|host| {
                self.hosts.contains(&host) || self.nodes.iter().any(|node| is_node(host, node))
            })
    }

    fn paced(&self, url: &Url) -> bool {
        url.host_str()
            .is_some_and(|host| self.paced.contains(&host))
    }
}

/// Whether `host` is one server of `domain`: one name of letters and
/// digits, then the domain.
fn is_node(host: &str, domain: &str) -> bool {
    host.strip_suffix(domain)
        .and_then(|name| name.strip_suffix('.'))
        .is_some_and(|name| !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric()))
}

/// Whether Kanade may ask `url`.
pub fn allowed(url: &Url) -> bool {
    LIVE.allow(url)
}

/// The network, as Tauri keeps it for the commands. Its client is made at
/// the first request, never at launch.
pub struct Web {
    rules: Rules,
    timeout: Duration,
    pace: Duration,
    client: OnceLock<reqwest::Client>,
    /// When the last request went, or is due to go.
    last: Mutex<Option<Instant>>,
}

impl Default for Web {
    fn default() -> Self {
        Self::with(LIVE, TIMEOUT, PACE)
    }
}

impl Web {
    fn with(rules: Rules, timeout: Duration, pace: Duration) -> Self {
        Self {
            rules,
            timeout,
            pace,
            client: OnceLock::new(),
            last: Mutex::new(None),
        }
    }

    fn client(&self) -> Result<&reqwest::Client, NetError> {
        if let Some(client) = self.client.get() {
            return Ok(client);
        }
        // As the updater does: reqwest comes without a provider of its own.
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            #[expect(
                deprecated,
                reason = "ring has no post-quantum key exchange, not a flaw: what \
                          goes out is a public search. The updater installs ring \
                          too; aws-lc-rs would add a C library to the build"
            )]
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let rules = self.rules;
        let client = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .https_only(rules.https)
            .timeout(self.timeout)
            .connect_timeout(CONNECT_TIMEOUT.min(self.timeout))
            .referer(false)
            .redirect(reqwest::redirect::Policy::custom(move |attempt| {
                if attempt.previous().len() > MAX_REDIRECTS {
                    attempt.error("too many redirects")
                } else if rules.allow(attempt.url()) {
                    attempt.follow()
                } else {
                    attempt.error("redirected outside the hosts allowed")
                }
            }))
            .build()
            .map_err(|_| NetError::Offline)?;
        Ok(self.client.get_or_init(|| client))
    }

    /// How long the next request waits for its turn, its turn taken.
    fn wait(&self) -> Duration {
        let mut last = self.last.lock().unwrap_or_else(PoisonError::into_inner);
        let (wait, at) = next_turn(*last, Instant::now(), self.pace);
        *last = Some(at);
        wait
    }
}

/// When a request asked at `now` may go, the one before it having gone (or
/// being due) at `last`: `pace` after it, never before `now`.
fn next_turn(last: Option<Instant>, now: Instant, pace: Duration) -> (Duration, Instant) {
    let at = last.map_or(now, |last| (last + pace).max(now));
    (at - now, at)
}

impl Fetch for Web {
    async fn get(&self, url: Url) -> Result<Vec<u8>, NetError> {
        if !self.rules.allow(&url) {
            return Err(NetError::NotAllowed);
        }
        let client = self.client()?;
        if self.rules.paced(&url) {
            tokio::time::sleep(self.wait()).await;
        }
        let mut response = client.get(url).send().await.map_err(|e| net_error(&e))?;
        // Where the redirects led: checked by the policy, and once more.
        if !self.rules.allow(response.url()) {
            return Err(NetError::NotAllowed);
        }
        let status = response.status();
        if !status.is_success() {
            return Err(NetError::Status {
                code: status.as_u16(),
            });
        }
        if response
            .content_length()
            .is_some_and(|length| length > MAX_BODY as u64)
        {
            return Err(NetError::TooBig);
        }
        // A length can be missing or wrong: the body is counted as it comes.
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| net_error(&e))? {
            if body.len() + chunk.len() > MAX_BODY {
                return Err(NetError::TooBig);
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body)
    }
}

fn net_error(error: &reqwest::Error) -> NetError {
    if error.is_redirect() {
        NetError::NotAllowed
    } else if error.is_timeout() {
        NetError::TimedOut
    } else if error.is_connect() {
        NetError::Offline
    } else {
        NetError::BadResponse
    }
}

#[cfg(test)]
pub mod fake;
#[cfg(test)]
mod tests;
