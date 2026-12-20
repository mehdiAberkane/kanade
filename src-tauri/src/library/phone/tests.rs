use std::collections::HashMap;
use std::sync::mpsc;

use super::*;

/// Windows' view, as each test sets it: every file waits at first.
#[derive(Default)]
struct FakeCloud {
    states: Mutex<HashMap<PathBuf, Synced>>,
    freed: Mutex<Vec<PathBuf>>,
    refuses: Mutex<bool>,
}

impl FakeCloud {
    fn set(&self, file: &Path, synced: Synced) {
        lock(&self.states).insert(file.to_path_buf(), synced);
    }
}

impl Cloud for Arc<FakeCloud> {
    fn synced(&self, file: &Path) -> Synced {
        lock(&self.states)
            .get(file)
            .copied()
            .unwrap_or(Synced::Waiting)
    }

    fn free(&self, file: &Path) -> io::Result<()> {
        if *lock(&self.refuses) {
            return Err(io::Error::other("refused"));
        }
        lock(&self.freed).push(file.to_path_buf());
        Ok(())
    }
}

struct Setup {
    data: PathBuf,
    profile: PathBuf,
    cloud: Arc<FakeCloud>,
    told: Arc<Mutex<Vec<Following>>>,
    _dir: tempfile::TempDir,
}

/// A profile where Windows shows `names` as phones with a folder of music.
fn setup(names: &[&str]) -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    for name in names {
        fs::create_dir_all(music_of(&profile, name)).unwrap();
    }
    let data = dir.path().join("data");
    fs::create_dir(&data).unwrap();
    Setup {
        data,
        profile,
        cloud: Arc::default(),
        told: Arc::default(),
        _dir: dir,
    }
}

impl Setup {
    fn phone(&self) -> Phone {
        let told = Arc::clone(&self.told);
        Phone::new(
            &self.data,
            Some(self.profile.clone()),
            Arc::clone(&self.cloud),
            move |following| lock(&told).push(following),
        )
    }

    fn last_told(&self) -> Following {
        *lock(&self.told).last().unwrap()
    }
}

#[test]
fn finds_the_phones_windows_shows_with_a_folder_of_music() {
    let s = setup(&["Pixel 8", "aquos"]);
    // A phone without music, and a file: not phones to send to.
    fs::create_dir_all(s.profile.join(LINKED).join("Tablette").join("storage")).unwrap();
    fs::write(s.profile.join(LINKED).join("notes.txt"), b"").unwrap();
    assert_eq!(phones(&s.profile), ["aquos", "Pixel 8"]);
    assert!(phones(&s.profile.join("nowhere")).is_empty());
    let none = Phone::new(&s.data, None, Arc::clone(&s.cloud), |_| {});
    assert!(none.state().phones.is_empty());
    assert_eq!(none.sending(), Err(LibraryError::NoPhone));
}

#[test]
fn sends_to_the_first_phone_found_until_another_is_chosen() {
    let s = setup(&["Pixel 8", "aquos"]);
    let phone = s.phone();
    let state = phone.state();
    assert_eq!(
        state.to,
        Some(Place::Phone {
            name: "aquos".into(),
            here: true,
            chosen: false
        })
    );
    assert_eq!(
        (state.template.as_str(), state.playlists),
        (DEFAULT_TEMPLATE, true)
    );
    assert_eq!(state.templates[0], DEFAULT_TEMPLATE);
    assert_eq!(&state.templates[1..], naming::TEMPLATES);
    assert_eq!(
        phone.sending(),
        Ok(Sending {
            folder: music_of(&s.profile, "aquos"),
            template: DEFAULT_TEMPLATE.into(),
            playlists: true,
            followed: true,
        })
    );

    // Only a name Kanade listed: never a new path.
    assert_eq!(
        phone.choose(r"..\..\Windows").map(|_| ()),
        Err(LibraryError::UnknownPhone)
    );
    let chosen = phone.choose("Pixel 8").unwrap();
    assert_eq!(
        chosen.to,
        Some(Place::Phone {
            name: "Pixel 8".into(),
            here: true,
            chosen: true
        })
    );
    assert!(matches!(
        phone.set("{album}".into(), true),
        Err(LibraryError::InvalidTemplate { .. })
    ));
    phone.set(r"{artiste}\{titre}".into(), false).unwrap();
    // Kept between launches.
    let again = s.phone();
    let state = again.state();
    assert_eq!(state.to, chosen.to);
    assert_eq!(
        (state.template.as_str(), state.playlists),
        (r"{artiste}\{titre}", false)
    );

    // The phone unlinked: its folder gone.
    fs::remove_dir_all(s.profile.join(LINKED).join("Pixel 8")).unwrap();
    assert!(matches!(
        again.state().to,
        Some(Place::Phone { here: false, .. })
    ));
    assert_eq!(
        again.sending(),
        Err(LibraryError::PhoneAway {
            name: "Pixel 8".into()
        })
    );
}

#[test]
fn sends_to_a_folder_chosen_in_its_place_without_following_it() {
    let s = setup(&[]);
    let phone = s.phone();
    assert_eq!(phone.state().to, None);
    assert_eq!(phone.sending(), Err(LibraryError::NoPhone));
    let card = s.data.parent().unwrap().join("Carte SD");
    fs::create_dir(&card).unwrap();
    let state = phone.set_folder(card.clone()).unwrap();
    assert_eq!(
        state.to,
        Some(Place::Folder {
            folder: card.display().to_string(),
            here: true
        })
    );
    let sending = phone.sending().unwrap();
    assert_eq!(
        (sending.folder.as_path(), sending.followed),
        (card.as_path(), false)
    );
    // The card taken out.
    fs::remove_dir(&card).unwrap();
    assert_eq!(
        phone.sending(),
        Err(LibraryError::PhoneAway {
            name: card.display().to_string()
        })
    );
}

#[test]
fn a_kept_state_that_cannot_be_read_starts_anew() {
    let s = setup(&["Pixel 8"]);
    fs::write(s.data.join(KEPT_FILE), b"{ not json").unwrap();
    assert_eq!(s.phone().state().template, DEFAULT_TEMPLATE);
    // A state that cannot be saved changes nothing.
    fs::remove_dir_all(&s.data).unwrap();
    fs::write(&s.data, b"a file where the folder was").unwrap();
    let phone = s.phone();
    assert!(phone.set("{titre}".into(), true).is_err());
    assert_eq!(phone.state().template, DEFAULT_TEMPLATE);
    assert!(matches!(
        phone.choose("Pixel 8"),
        Err(LibraryError::Io { .. })
    ));
}

#[test]
fn follows_each_file_until_it_is_on_the_phone_and_freed_on_the_pc() {
    let s = setup(&["Pixel 8"]);
    let phone = s.phone();
    let music = music_of(&s.profile, "Pixel 8");
    let [a, b, c, d] = ["a", "b", "c", "d"].map(|n| music.join(format!("{n}.mp3")));
    phone.follow(Vec::new(), 0);
    assert!(lock(&s.told).is_empty());
    phone.follow(vec![a.clone(), b.clone(), c.clone(), d], 0);
    assert_eq!(
        s.last_told(),
        Following {
            sent: 4,
            ..Following::default()
        }
    );
    // Nothing moved: nothing said.
    assert!(phone.look(1_000));
    assert_eq!(lock(&s.told).len(), 1);

    s.cloud.set(&a, Synced::OnPhone { here: true });
    s.cloud.set(&b, Synced::OnPhone { here: false });
    s.cloud.set(&c, Synced::Gone);
    assert!(phone.look(2_000));
    assert_eq!(*lock(&s.cloud.freed), std::slice::from_ref(&a));
    assert_eq!(
        s.last_told(),
        Following {
            sent: 4,
            arrived: 2,
            freed: 1,
            lost: 1
        }
    );
    // Freed by Windows; asked once only.
    s.cloud.set(&a, Synced::OnPhone { here: false });
    assert!(phone.look(3_000));
    assert_eq!(lock(&s.cloud.freed).len(), 1);
    assert_eq!(s.last_told().freed, 2);
    // A week without reaching the phone: no longer followed.
    assert!(phone.look(WAITING_MS));
    assert!(!phone.look(WAITING_MS + 1));
    assert_eq!(
        s.last_told(),
        Following {
            sent: 4,
            arrived: 2,
            freed: 2,
            lost: 2
        }
    );
    // Kept between launches.
    assert_eq!(s.phone().state().following, s.last_told());

    // A new sending: the settled files forgotten.
    let [e, f, g] = ["e", "f", "g"].map(|n| music.join(format!("{n}.mp3")));
    phone.follow(vec![e.clone()], 10);
    assert_eq!(s.last_told().sent, 1);
    // Windows refuses to free it: kept on the PC.
    *lock(&s.cloud.refuses) = true;
    s.cloud.set(&e, Synced::OnPhone { here: true });
    assert!(!phone.look(20));
    assert_eq!(phone.state().following.arrived, 1);
    assert_eq!(lock(&phone.shared.kept).following[0].stage, Stage::Kept);

    // Asked, never freed in time; deleted on the PC once on the phone.
    *lock(&s.cloud.refuses) = false;
    phone.follow(vec![f.clone(), g.clone()], 100);
    s.cloud.set(&f, Synced::OnPhone { here: true });
    s.cloud.set(&g, Synced::OnPhone { here: true });
    assert!(phone.look(200));
    s.cloud.set(&g, Synced::Gone);
    assert!(phone.look(300));
    assert!(!phone.look(200 + FREEING_MS + 1));
    let stages: Vec<Stage> = lock(&phone.shared.kept)
        .following
        .iter()
        .map(|f| f.stage)
        .collect();
    assert_eq!(stages, [Stage::Kept, Stage::Kept]);
    assert_eq!(
        s.last_told(),
        Following {
            sent: 2,
            arrived: 2,
            freed: 0,
            lost: 0
        }
    );
}

#[test]
fn the_thread_follows_the_files_sent_and_stops_with_kanade() {
    let s = setup(&["Pixel 8"]);
    let (heard, hear) = mpsc::channel();
    let phone = Phone::start(
        &s.data,
        Some(s.profile.clone()),
        Arc::clone(&s.cloud),
        move |following| {
            let _ = heard.send(following);
        },
    );
    let file = music_of(&s.profile, "Pixel 8").join("a.mp3");
    s.cloud.set(&file, Synced::OnPhone { here: false });
    phone.follow(vec![file], crate::store::now_ms());
    let freed = std::iter::from_fn(|| hear.recv_timeout(Duration::from_secs(10)).ok())
        .find(|f| f.freed == 1);
    assert!(freed.is_some());
    drop(phone);
}

#[test]
fn windows_says_a_plain_file_waits_and_a_missing_one_is_gone() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a.mp3");
    fs::write(&file, b"sound").unwrap();
    assert_eq!(Windows.synced(&file), Synced::Waiting);
    assert_eq!(Windows.synced(&dir.path().join("none.mp3")), Synced::Gone);
    assert_eq!(Windows::provider_state(&file), None);
    assert!(Windows.free(&dir.path().join("none.mp3")).is_err());
}

#[test]
fn freeing_marks_the_file_unpinned_and_keeps_its_other_attributes() {
    use std::os::windows::fs::MetadataExt;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a.mp3");
    fs::write(&file, b"sound").unwrap();
    let mut permissions = fs::metadata(&file).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&file, permissions).unwrap();
    Windows.free(&file).unwrap();
    let attributes = fs::metadata(&file).unwrap().file_attributes();
    assert_eq!(attributes & 0x10_0000, 0x10_0000, "{attributes:#x}");
    assert_eq!(attributes & 0x1, 0x1, "{attributes:#x}");
    let mut permissions = fs::metadata(&file).unwrap().permissions();
    #[expect(clippy::permissions_set_readonly_false, reason = "a test's own file")]
    permissions.set_readonly(false);
    fs::set_permissions(&file, permissions).unwrap();
}

#[test]
fn the_errors_say_what_is_missing() {
    assert_eq!(LibraryError::NoPhone.to_string(), "no phone to send to");
    let away = LibraryError::PhoneAway {
        name: "Pixel 8".into(),
    };
    assert_eq!(away.to_string(), "Pixel 8 is not there");
    assert_eq!(
        serde_json::to_value(&away).unwrap(),
        serde_json::json!({ "code": "phone_away", "name": "Pixel 8" })
    );
    assert_eq!(LibraryError::UnknownPhone.to_string(), "no such phone");
}
