use std::sync::mpsc::Receiver;

use serde_json::{Value, json};

use super::*;
use crate::library::TooBroad;
use crate::library::scanner::Recorder;
use crate::online::Url;
use crate::online::fake::FakeWeb;
use crate::secrets::fake::Drawer;
use crate::store;

const SUBMIT: &str = "/1/submit-listens";
const CHECK: &str = "/1/validate-token";

fn ok() -> FakeWeb {
    FakeWeb::default().answer(SUBMIT, &json!({ "status": "ok" }))
}

fn failing(error: NetError) -> FakeWeb {
    FakeWeb::default().fail(SUBMIT, error)
}

/// ListenBrainz refusing one listen: the whole request that holds it.
#[derive(Default)]
struct Picky {
    /// How many listens each request had.
    asked: Mutex<Vec<usize>>,
}

impl Fetch for Picky {
    async fn get(&self, _url: Url) -> Result<Vec<u8>, NetError> {
        Err(NetError::Offline)
    }

    async fn ask(
        &self,
        _url: Url,
        _token: &str,
        json: Option<Vec<u8>>,
    ) -> Result<Vec<u8>, NetError> {
        let body: Value = serde_json::from_slice(&json.unwrap()).unwrap();
        let listens = body["payload"].as_array().unwrap();
        self.asked.lock().unwrap().push(listens.len());
        if listens
            .iter()
            .any(|l| l["track_metadata"]["track_name"] == "Refusé")
        {
            return Err(NetError::Status { code: 400 });
        }
        Ok(b"{}".to_vec())
    }
}

/// A service on the disk, with these listens, in order.
fn service(dir: &std::path::Path, titles: &[&str]) -> Arc<LibraryService> {
    let data = dir.join("data");
    let opened = store::open(&data, store::now_ms()).unwrap();
    let service = LibraryService::new(
        store::connect(opened.index, &data).unwrap(),
        Recorder::default(),
        TooBroad::default(),
    );
    for (at, title) in titles.iter().enumerate() {
        service
            .index()
            .conn
            .execute(
                "INSERT INTO listens (at_ms, title, artist) VALUES (?1, ?2, 'Artiste')",
                rusqlite::params![
                    1_765_600_000_000 + i64::try_from(at).unwrap() * 1_000,
                    title
                ],
            )
            .unwrap();
    }
    Arc::new(service)
}

fn worker<W: Fetch>(service: &Arc<LibraryService>, secrets: Drawer, web: W) -> Worker<W> {
    Worker::new(
        Arc::new(Shared {
            service: Arc::clone(service),
            secrets: Box::new(secrets),
            problem: Mutex::default(),
        }),
        web,
    )
}

fn ways(service: &LibraryService) -> Ways {
    service.reads().listens_on_their_way().unwrap()
}

fn titles(sent: &Value) -> Vec<&str> {
    sent["payload"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["track_metadata"]["track_name"].as_str().unwrap())
        .collect()
}

#[test]
fn nothing_leaves_until_the_user_turns_it_on() {
    let dir = tempfile::tempdir().unwrap();
    let service = service(dir.path(), &["Un"]);
    let mut worker = worker(&service, Drawer::with("a-token"), ok());
    service.index().send_history().unwrap();
    // No account, then one turned off.
    assert_eq!(worker.step(), Ok(Next::Idle));
    service.index().connect_listenbrainz("melomane").unwrap();
    service.index().turn_listenbrainz(false).unwrap();
    service.index().send_history().unwrap();
    assert_eq!(worker.step(), Ok(Next::Idle));
    assert!(worker.web.sent().is_empty());

    service.index().turn_listenbrainz(true).unwrap();
    assert_eq!(worker.step(), Ok(Next::On));
    assert_eq!(worker.web.sent().len(), 1);
}

#[test]
fn what_waits_goes_oldest_first_with_the_token_windows_keeps() {
    let dir = tempfile::tempdir().unwrap();
    let service = service(dir.path(), &["Un", "", "Deux", "Trois"]);
    service.index().connect_listenbrainz("melomane").unwrap();
    service.index().send_history().unwrap();
    let mut worker = worker(&service, Drawer::with("a-token"), ok());
    worker.batch = 2;
    // Without a title, « » is not even asked.
    assert_eq!(worker.step(), Ok(Next::On));
    assert_eq!(worker.step(), Ok(Next::On));
    assert_eq!(worker.step(), Ok(Next::Idle));
    let sent = worker.web.sent();
    let told: Vec<_> = sent.iter().map(|(_, sent)| titles(sent)).collect();
    assert_eq!(told, [vec!["Un"], vec!["Deux", "Trois"]]);
    assert!(sent.iter().all(|(token, _)| token == "a-token"));
    assert_eq!(
        ways(&service),
        Ways {
            sent: 3,
            refused: 1,
            ..Ways::default()
        }
    );
    // Only listens without a name: the next ones are looked at.
    service
        .index()
        .conn
        .execute("UPDATE listens SET sending = 1 WHERE title = ''", [])
        .unwrap();
    assert_eq!(worker.step(), Ok(Next::On));
    assert_eq!(worker.web.sent().len(), 2);
}

#[test]
fn the_listen_refused_is_found_by_halves_and_left_aside() {
    let dir = tempfile::tempdir().unwrap();
    let service = service(
        dir.path(),
        &["1", "2", "3", "4", "5", "Refusé", "7", "8", "9", "10"],
    );
    service.index().connect_listenbrainz("melomane").unwrap();
    service.index().send_history().unwrap();
    let mut worker = worker(&service, Drawer::with("a-token"), Picky::default());
    while worker.step() == Ok(Next::On) {}
    assert_eq!(
        ways(&service),
        Ways {
            sent: 9,
            refused: 1,
            ..Ways::default()
        }
    );
    assert_eq!(*worker.web.asked.lock().unwrap(), [10, 5, 5, 2, 1, 1, 2, 1]);
    assert_eq!(*worker.shared.problem(), None);
}

#[test]
fn a_token_refused_or_gone_stops_until_the_user_acts() {
    let dir = tempfile::tempdir().unwrap();
    let service = service(dir.path(), &["Un"]);
    service.index().connect_listenbrainz("melomane").unwrap();
    service.index().send_history().unwrap();

    let refused = failing(NetError::Status { code: 401 });
    let mut worker = worker(&service, Drawer::with("a-token"), refused);
    assert_eq!(worker.step(), Ok(Next::Idle));
    assert_eq!(*worker.shared.problem(), Some(Problem::TokenRefused));
    assert_eq!(worker.step(), Ok(Next::Idle));
    assert_eq!(worker.web.sent().len(), 1, "not asked again");

    let locked = Drawer {
        locked: true,
        ..Drawer::default()
    };
    for secrets in [Drawer::default(), locked, Drawer::with("pas un jeton")] {
        let mut worker = super::tests::worker(&service, secrets, ok());
        assert_eq!(worker.step(), Ok(Next::Idle));
        assert_eq!(*worker.shared.problem(), Some(Problem::TokenGone));
        assert!(worker.web.sent().is_empty());
    }
    assert_eq!(ways(&service).waiting, 1, "kept for later");
}

#[test]
fn without_a_network_each_try_waits_longer() {
    let dir = tempfile::tempdir().unwrap();
    let service = service(dir.path(), &["Un"]);
    service.index().connect_listenbrainz("melomane").unwrap();
    service.index().send_history().unwrap();
    let mut worker = worker(
        &service,
        Drawer::with("a-token"),
        failing(NetError::Offline),
    );
    let minutes = |m: u64| Ok(Next::After(Duration::from_secs(m * 60)));
    for wait in [1, 5, 15, 30, 30] {
        assert_eq!(worker.step(), minutes(wait));
    }
    let offline = Problem::Later {
        error: NetError::Offline,
    };
    assert_eq!(*worker.shared.problem(), Some(offline));
    // Too many requests: as long as it says.
    worker.web = failing(NetError::RateLimited { wait_s: 7 });
    assert_eq!(worker.step(), Ok(Next::After(Duration::from_secs(7))));
    // Back: sent, and the next failure starts over.
    worker.web = ok();
    assert_eq!(worker.step(), Ok(Next::On));
    assert_eq!(*worker.shared.problem(), None);
    assert_eq!(ways(&service).sent, 1);
    service
        .index()
        .conn
        .execute("UPDATE listens SET sending = 1", [])
        .unwrap();
    worker.web = failing(NetError::Status { code: 503 });
    assert_eq!(worker.step(), minutes(1));
}

/// The sending started, and each state it tells.
fn started(
    service: &Arc<LibraryService>,
    secrets: &Drawer,
    web: FakeWeb,
) -> (Sender, Receiver<Sending>) {
    let (told, states) = mpsc::channel();
    let sender = Sender::start(Arc::clone(service), secrets.clone(), web, move |state| {
        let _ = told.send(state.clone());
    });
    (sender, states)
}

/// Waits for a state that fits.
fn wait_for(states: &Receiver<Sending>, fits: impl Fn(&Sending) -> bool) -> Sending {
    loop {
        let state = states
            .recv_timeout(Duration::from_secs(20))
            .expect("the state never came");
        if fits(&state) {
            return state;
        }
    }
}

#[test]
fn the_thread_sends_what_comes_once_connected() {
    let dir = tempfile::tempdir().unwrap();
    let service = service(dir.path(), &["Un", "Deux"]);
    let secrets = Drawer::default();
    let (sender, states) = started(&service, &secrets, ok());
    assert_eq!(wait_for(&states, |_| true).user, None);

    let account = json!({ "valid": true, "user_name": "melomane" });
    let web = FakeWeb::default().answer(CHECK, &account);
    let state = tauri::async_runtime::block_on(sender.connect(&web, " a-token ")).unwrap();
    assert_eq!((state.user.as_deref(), state.on), (Some("melomane"), true));
    assert_eq!(state.ways.history, 2, "kept until the user asks");
    assert_eq!(secrets.kept.lock().unwrap().as_deref(), Some("a-token"));

    sender.send_history().unwrap();
    let state = wait_for(&states, |state| state.ways.sent == 2);
    assert_eq!((state.ways.waiting, state.problem), (0, None));

    // A listen that comes is sent at once.
    service
        .index()
        .conn
        .execute(
            "INSERT INTO listens (at_ms, title, artist, sending) VALUES (1, 'Trois', 'A', 1)",
            [],
        )
        .unwrap();
    sender.listen();
    wait_for(&states, |state| state.ways.sent == 3);

    assert!(!sender.turn(false).unwrap().on);
    let state = sender.disconnect().unwrap();
    assert_eq!((state.user, state.on), (None, false));
    assert_eq!(*secrets.kept.lock().unwrap(), None, "forgotten by Windows");
    assert_eq!(
        serde_json::to_value(sender.state().unwrap()).unwrap(),
        json!({
            "user": null, "on": false, "problem": null,
            "waiting": 0, "sent": 3, "refused": 0, "history": 0,
        })
    );
}

#[test]
fn the_thread_tries_again_when_the_user_asks() {
    let dir = tempfile::tempdir().unwrap();
    let service = service(dir.path(), &["Un"]);
    service.index().connect_listenbrainz("melomane").unwrap();
    service.index().send_history().unwrap();
    let web = failing(NetError::Offline);
    let (sender, states) = started(&service, &Drawer::with("a-token"), web);
    let offline = |state: &Sending| state.problem.is_some();
    wait_for(&states, offline);
    // Another listen waits with it; the user does not.
    sender.listen();
    wait_for(&states, offline);
    let state = sender.again().unwrap();
    assert_eq!(state.ways.waiting, 1);
    wait_for(&states, offline);
    drop(sender);
    assert!(
        states.recv_timeout(Duration::from_secs(20)).is_err(),
        "the thread ends with it"
    );
}

#[test]
fn a_token_that_is_none_is_neither_kept_nor_sent() {
    let dir = tempfile::tempdir().unwrap();
    let service = service(dir.path(), &[]);
    let secrets = Drawer::default();
    let (sender, _states) = started(&service, &secrets, ok());
    let connect = |sender: &Sender, web: &FakeWeb, text: &str| {
        tauri::async_runtime::block_on(sender.connect(web, text)).unwrap_err()
    };
    let web = FakeWeb::default().answer(CHECK, &json!({ "valid": false }));
    assert_eq!(
        connect(&sender, &web, "pas un jeton"),
        LibraryError::ListenbrainzToken
    );
    assert!(web.asked().is_empty());
    assert_eq!(
        connect(&sender, &web, "a-token"),
        LibraryError::ListenbrainzToken
    );
    let offline = FakeWeb::default().fail(CHECK, NetError::Offline);
    assert_eq!(
        connect(&sender, &offline, "a-token"),
        LibraryError::Listenbrainz {
            error: NetError::Offline
        }
    );
    assert_eq!(*secrets.kept.lock().unwrap(), None);
    assert_eq!(sender.state().unwrap().user, None);

    // Windows refuses to keep it: not connected.
    let locked = Drawer {
        locked: true,
        ..Drawer::default()
    };
    let (sender, _states) = started(&service, &locked, ok());
    let valid = FakeWeb::default().answer(CHECK, &json!({ "valid": true, "user_name": "a" }));
    let refused = LibraryError::SecretNotKept {
        message: "locked".to_owned(),
    };
    assert_eq!(connect(&sender, &valid, "a-token"), refused);
    assert_eq!(sender.disconnect().unwrap_err(), refused);
    assert_eq!(sender.state().unwrap().user, None);
}
