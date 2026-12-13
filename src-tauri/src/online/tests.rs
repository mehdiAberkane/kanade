use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::thread;

use super::*;

/// A server on this computer: each request gets what `answer` gives for
/// its path, after a pause if it asks for one, and is told to the test.
struct Server {
    port: u16,
    requests: mpsc::Receiver<String>,
}

struct Answer {
    bytes: Vec<u8>,
    after: Duration,
}

impl Server {
    fn start(answer: impl Fn(&str) -> Answer + Send + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (told, requests) = mpsc::channel();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let request = read_request(&mut stream);
                let path = request.split_whitespace().nth(1).unwrap_or("").to_owned();
                let _ = told.send(request);
                let Answer { bytes, after } = answer(&path);
                thread::sleep(after);
                // The client may have hung up already (an answer refused).
                let _ = stream.write_all(&bytes);
            }
        });
        Self { port, requests }
    }

    fn url(&self, path: &str) -> Url {
        Url::parse(&format!("http://127.0.0.1:{}{path}", self.port)).unwrap()
    }

    /// A `Web` allowed to reach this server only, as `Web` reaches
    /// MusicBrainz, without waiting between requests.
    fn web(&self) -> Web {
        self.web_with(Duration::from_secs(5), Duration::ZERO)
    }

    fn web_with(&self, timeout: Duration, pace: Duration) -> Web {
        let rules = Rules {
            https: false,
            hosts: &["127.0.0.1"],
            nodes: &[],
            tokens: &[],
            paced: &["127.0.0.1"],
            port: Some(self.port),
        };
        Web::with(rules, timeout, pace)
    }

    fn asked(&self) -> Vec<String> {
        self.requests.try_iter().collect()
    }
}

/// The request: its headers, then its body when it says its length.
fn read_request(stream: &mut TcpStream) -> String {
    let mut request = Vec::new();
    let mut byte = [0; 1];
    while !request.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap_or(0) == 1 {
        request.push(byte[0]);
    }
    let headers = String::from_utf8_lossy(&request).to_ascii_lowercase();
    let length = headers
        .lines()
        .find_map(|line| line.strip_prefix("content-length: ")?.parse().ok());
    let mut body = vec![0; length.unwrap_or(0)];
    let _ = stream.read_exact(&mut body);
    request.extend_from_slice(&body);
    String::from_utf8_lossy(&request).into_owned()
}

fn now(bytes: Vec<u8>) -> Answer {
    Answer {
        bytes,
        after: Duration::ZERO,
    }
}

fn response(status: &str, headers: &str, body: &[u8]) -> Vec<u8> {
    let mut bytes = format!("HTTP/1.1 {status}\r\nConnection: close\r\n{headers}\r\n").into_bytes();
    bytes.extend_from_slice(body);
    bytes
}

fn ok(body: &[u8]) -> Vec<u8> {
    response(
        "200 OK",
        &format!("Content-Length: {}\r\n", body.len()),
        body,
    )
}

fn redirect(to: &str) -> Vec<u8> {
    response(
        "302 Found",
        &format!("Location: {to}\r\nContent-Length: 0\r\n"),
        b"",
    )
}

fn get(web: &Web, url: Url) -> Result<Vec<u8>, NetError> {
    tauri::async_runtime::block_on(web.get(url))
}

#[test]
fn only_https_to_the_hosts_listed() {
    for url in [
        "https://musicbrainz.org/ws/2/release?query=a",
        "https://MusicBrainz.org/",
        "https://musicbrainz.org:443/",
        // Cover Art Archive, and where it sends each request (KAN-69).
        "https://coverartarchive.org/release/a/1-250.jpg",
        "https://archive.org/download/mbid-a/index.json",
        "https://ia801503.us.archive.org/6/items/mbid-a/index.json",
        "https://DN711301.ca.archive.org/0/items/mbid-a/1_thumb250.jpg",
        // ListenBrainz, for the listens the user sends (KAN-95).
        "https://api.listenbrainz.org/1/submit-listens",
    ] {
        assert!(allowed(&Url::parse(url).unwrap()), "{url}");
    }
    for url in [
        "http://musicbrainz.org/",
        "ftp://musicbrainz.org/",
        "https://musicbrainz.org:8443/",
        "https://beta.musicbrainz.org/",
        "https://musicbrainz.org.example.com/",
        "https://example.com/musicbrainz.org",
        "https://user@musicbrainz.org/",
        "https://user:secret@musicbrainz.org/",
        "https://127.0.0.1/",
        "http://coverartarchive.org/release/a",
        "http://api.listenbrainz.org/1/submit-listens",
        "https://listenbrainz.org/",
        "https://beta-api.listenbrainz.org/1/submit-listens",
        "https://beta.coverartarchive.org/",
        "https://us.archive.org/",
        "https://.us.archive.org/",
        "https://a.b.us.archive.org/",
        "https://ia80-1.us.archive.org/",
        "https://ia801503.us.archive.org.example.com/",
        "https://ia801503.eu.archive.org/",
        "https://web.archive.org.example.com/",
        "https://ia801503.us.archive.org:8443/",
    ] {
        assert!(!allowed(&Url::parse(url).unwrap()), "{url}");
    }
}

#[test]
fn asks_with_kanade_s_name_and_reads_the_answer() {
    let server = Server::start(|_| now(ok(b"{\"releases\":[]}")));
    let web = server.web();
    assert_eq!(
        get(&web, server.url("/ws/2/release?fmt=json")).unwrap(),
        b"{\"releases\":[]}"
    );
    // The client, made once, serves the next request too.
    assert!(get(&web, server.url("/again")).is_ok());
    let asked = server.asked();
    assert_eq!(asked.len(), 2);
    let request = asked[0].to_ascii_lowercase();
    assert!(
        request.starts_with("get /ws/2/release?fmt=json "),
        "{request}"
    );
    let agent = format!("user-agent: {}\r\n", USER_AGENT.to_ascii_lowercase());
    assert!(request.contains(&agent), "{request}");
    assert!(
        USER_AGENT.ends_with(" ( https://github.com/mehdiAberkane/kanade )"),
        "the project's page, as MusicBrainz asks: no personal address"
    );
    assert!(!request.contains("referer"), "{request}");
}

#[test]
fn an_address_outside_the_rules_is_never_asked() {
    let server = Server::start(|_| now(ok(b"")));
    // The live rules: HTTPS to MusicBrainz only.
    assert_eq!(
        get(&Web::default(), server.url("/")),
        Err(NetError::NotAllowed)
    );
    let elsewhere = Url::parse(&format!("http://localhost:{}/", server.port)).unwrap();
    assert_eq!(get(&server.web(), elsewhere), Err(NetError::NotAllowed));
    assert!(server.asked().is_empty());
}

#[test]
fn a_redirect_stays_with_the_hosts_allowed() {
    let server = Server::start(|path| {
        now(match path {
            "/away" => redirect("http://example.com/"),
            "/moved" => redirect("/here"),
            "/loop" => redirect("/loop"),
            _ => ok(b"here"),
        })
    });
    let web = server.web();
    assert_eq!(get(&web, server.url("/moved")).unwrap(), b"here");
    assert_eq!(server.asked().len(), 2);
    assert_eq!(get(&web, server.url("/away")), Err(NetError::NotAllowed));
    assert_eq!(server.asked().len(), 1, "example.com never asked");
    assert_eq!(get(&web, server.url("/loop")), Err(NetError::NotAllowed));
    assert_eq!(server.asked().len(), 1 + MAX_REDIRECTS);
}

/// KAN-91: each redirect waits its turn, and the time limit is the whole
/// way's, not each step's.
#[test]
fn a_redirect_is_a_request_like_another() {
    let server = Server::start(|path| {
        now(match path {
            "/moved" => redirect("/moved again"),
            "/moved%20again" => redirect("/here"),
            "/nowhere" => redirect("http://["),
            "/unsaid" => response("302 Found", "Content-Length: 0\r\n", b""),
            _ => ok(b"here"),
        })
    });
    let pace = Duration::from_millis(200);
    let web = server.web_with(Duration::from_secs(5), pace);
    let started = Instant::now();
    assert_eq!(get(&web, server.url("/moved")).unwrap(), b"here");
    assert!(started.elapsed() >= pace * 2, "{:?}", started.elapsed());
    let web = server.web();
    assert_eq!(
        get(&web, server.url("/nowhere")),
        Err(NetError::BadResponse)
    );
    assert_eq!(
        get(&web, server.url("/unsaid")),
        Err(NetError::Status { code: 302 })
    );

    let slow = Server::start(|path| Answer {
        bytes: redirect(&format!("{path}x")),
        after: Duration::from_millis(400),
    });
    let web = slow.web_with(Duration::from_millis(700), Duration::ZERO);
    assert_eq!(get(&web, slow.url("/")), Err(NetError::TimedOut));
    assert_eq!(slow.asked().len(), 2);
}

#[test]
fn an_error_of_the_service_is_said() {
    let server = Server::start(|_| {
        now(response(
            "503 Service Unavailable",
            "Content-Length: 4\r\n",
            b"busy",
        ))
    });
    assert_eq!(
        get(&server.web(), server.url("/")),
        Err(NetError::Status { code: 503 })
    );
}

#[test]
fn an_answer_too_big_is_left() {
    let big = MAX_BODY + 1;
    let server = Server::start(move |path| {
        now(match path {
            // Said too big: not read at all.
            "/said" => response("200 OK", &format!("Content-Length: {big}\r\n"), b"{}"),
            // Not said: counted as it comes.
            "/unsaid" => response("200 OK", "", &vec![b' '; big]),
            _ => ok(&vec![b' '; MAX_BODY]),
        })
    });
    let web = server.web();
    assert_eq!(get(&web, server.url("/said")), Err(NetError::TooBig));
    assert_eq!(get(&web, server.url("/unsaid")), Err(NetError::TooBig));
    assert_eq!(get(&web, server.url("/full")).unwrap().len(), MAX_BODY);
}

#[test]
fn an_answer_kanade_cannot_read_is_said() {
    let server = Server::start(|path| {
        now(match path {
            "/cut" => response("200 OK", "Content-Length: 100\r\n", b"{\"rel"),
            _ => b"this is not HTTP\r\n\r\n".to_vec(),
        })
    });
    let web = server.web();
    assert_eq!(get(&web, server.url("/cut")), Err(NetError::BadResponse));
    assert_eq!(get(&web, server.url("/odd")), Err(NetError::BadResponse));
}

#[test]
fn too_slow_is_timed_out() {
    let server = Server::start(|_| Answer {
        bytes: ok(b"late"),
        after: Duration::from_secs(3),
    });
    let web = server.web_with(Duration::from_millis(300), Duration::ZERO);
    assert_eq!(get(&web, server.url("/")), Err(NetError::TimedOut));
}

#[test]
fn nobody_answering_is_offline() {
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    // The listener is gone: the port refuses.
    let rules = Rules {
        https: false,
        hosts: &["127.0.0.1"],
        nodes: &[],
        tokens: &[],
        paced: &["127.0.0.1"],
        port: Some(port),
    };
    let web = Web::with(rules, Duration::from_secs(5), Duration::ZERO);
    let url = Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap();
    assert_eq!(get(&web, url), Err(NetError::Offline));
}

#[test]
fn requests_wait_their_turn() {
    let server = Server::start(|_| now(ok(b"")));
    let pace = Duration::from_millis(300);
    let web = server.web_with(Duration::from_secs(5), pace);
    let started = Instant::now();
    get(&web, server.url("/1")).unwrap();
    get(&web, server.url("/2")).unwrap();
    assert!(started.elapsed() >= pace);

    // A host not paced (the Internet Archive's): at once.
    let pace = Duration::from_secs(5);
    let rules = Rules {
        paced: &[],
        ..server.web().rules
    };
    let web = Web::with(rules, Duration::from_secs(5), pace);
    let started = Instant::now();
    get(&web, server.url("/1")).unwrap();
    get(&web, server.url("/2")).unwrap();
    assert!(started.elapsed() < pace);
    // Only MusicBrainz and ListenBrainz are.
    let paced = |url: &str| LIVE.paced(&Url::parse(url).unwrap());
    assert!(paced("https://musicbrainz.org/ws/2/release"));
    assert!(paced("https://api.listenbrainz.org/1/submit-listens"));
    assert!(!paced("https://coverartarchive.org/release/a"));
    assert!(!paced("https://ia801503.us.archive.org/a"));
}

#[test]
fn one_request_a_second_at_most() {
    let now = Instant::now();
    assert_eq!(next_turn(None, now, PACE), (Duration::ZERO, now));
    assert_eq!(next_turn(Some(now), now, PACE), (PACE, now + PACE));
    // Two asked at once: the second after the first.
    let (_, first) = next_turn(Some(now), now, PACE);
    assert_eq!(
        next_turn(Some(first), now, PACE),
        (PACE * 2, now + PACE * 2)
    );
    // Long after the last one: at once.
    let later = now + Duration::from_secs(5);
    assert_eq!(next_turn(Some(now), later, PACE), (Duration::ZERO, later));
    assert_eq!(PACE, Duration::from_secs(1));
}

/// KAN-95: `server` may be given the user's token.
fn trusted(server: &Server) -> Web {
    let rules = Rules {
        tokens: &["127.0.0.1"],
        ..server.web().rules
    };
    Web::with(rules, Duration::from_secs(5), Duration::ZERO)
}

fn ask(web: &Web, url: Url, token: &str, json: Option<&[u8]>) -> Result<Vec<u8>, NetError> {
    tauri::async_runtime::block_on(web.ask(url, token, json.map(<[u8]>::to_vec)))
}

#[test]
fn a_token_goes_in_a_header_to_its_own_host_only() {
    let server = Server::start(|_| now(ok(b"{}")));
    let web = trusted(&server);
    let url = || server.url("/1/submit-listens");
    assert_eq!(
        ask(&web, url(), "a-token", Some(b"{\"a\":1}")).unwrap(),
        b"{}"
    );
    assert!(ask(&web, url(), "a-token", None).is_ok());
    let asked = server.asked();
    assert!(
        asked[0].starts_with("POST /1/submit-listens "),
        "{}",
        asked[0]
    );
    assert!(asked[0].ends_with("{\"a\":1}"), "{}", asked[0]);
    assert!(
        asked[1].starts_with("GET /1/submit-listens "),
        "{}",
        asked[1]
    );
    for request in &asked {
        let request = request.to_ascii_lowercase();
        assert!(
            request.contains("authorization: token a-token\r\n"),
            "{request}"
        );
    }
    assert!(
        asked[0]
            .to_ascii_lowercase()
            .contains("content-type: application/json\r\n")
    );

    // Not the host that gave it: never sent there.
    assert_eq!(
        ask(&server.web(), url(), "a-token", None),
        Err(NetError::NotAllowed)
    );
    let may = |url: &str| LIVE.takes_token(&Url::parse(url).unwrap());
    assert!(may("https://api.listenbrainz.org/1/submit-listens"));
    assert!(!may("https://musicbrainz.org/ws/2/release"));
    assert!(!may("http://api.listenbrainz.org/1/submit-listens"));
    // What a header does not take.
    assert_eq!(ask(&web, url(), "a\r\nb", None), Err(NetError::BadResponse));
    assert!(server.asked().is_empty());
}

#[test]
fn a_request_with_a_token_is_never_redirected() {
    let server = Server::start(|path| {
        now(match path {
            "/moved" => redirect("/here"),
            _ => ok(b"here"),
        })
    });
    let web = trusted(&server);
    assert_eq!(
        ask(&web, server.url("/moved"), "a-token", None),
        Err(NetError::NotAllowed)
    );
    assert_eq!(server.asked().len(), 1, "« /here » never asked");
}

#[test]
fn too_many_requests_says_how_long_to_wait() {
    let server = Server::start(|path| {
        let headers = match path {
            "/said" => "X-RateLimit-Reset-In: 12\r\n",
            "/after" => "Retry-After: 34\r\n",
            "/long" => "X-RateLimit-Reset-In: 99999999\r\n",
            "/none" => "X-RateLimit-Reset-In: 0\r\n",
            "/date" => "Retry-After: Sun, 13 Dec 2026 12:00:00 GMT\r\n",
            _ => "",
        };
        now(response(
            "429 Too Many Requests",
            &format!("{headers}Content-Length: 0\r\n"),
            b"",
        ))
    });
    let web = server.web();
    for (path, wait_s) in [
        ("/said", 12),
        ("/after", 34),
        ("/long", MAX_REST),
        ("/none", 1),
        ("/date", REST),
        ("/unsaid", REST),
    ] {
        assert_eq!(
            get(&web, server.url(path)),
            Err(NetError::RateLimited { wait_s }),
            "{path}"
        );
    }
}

#[test]
fn errors_have_stable_names() {
    assert_eq!(
        serde_json::to_value(NetError::Status { code: 503 }).unwrap(),
        serde_json::json!({ "kind": "status", "code": 503 })
    );
    assert_eq!(
        serde_json::to_value(NetError::TimedOut).unwrap(),
        serde_json::json!({ "kind": "timed_out" })
    );
    assert_eq!(
        serde_json::to_value(NetError::RateLimited { wait_s: 12 }).unwrap(),
        serde_json::json!({ "kind": "rate_limited", "waitS": 12 })
    );
}
