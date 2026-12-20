//! Sending music to the phone in one click (KAN-61).
//!
//! Windows 11 shows a phone linked by « Appareils mobiles » (and the app
//! « Lien avec Windows » on the phone) as a synced folder, as OneDrive is:
//! `%USERPROFILE%\CrossDevice\<phone>\storage\Music`. A file written there
//! is kept on the PC first, then Windows passes it to the phone, sometimes
//! hours later. Kanade finds the phones there by itself; a folder of
//! another kind (an SD card, a synced folder) can be chosen in their place
//! in Windows' dialog (commands.rs). What is chosen, the template of the
//! names and the files followed are kept in `phone.json` beside
//! `kanade.db`: of this PC, neither in the database nor in the backup.
//!
//! The sending itself is the one of « Envoyer vers un dossier… »
//! (send.rs), a file already there told apart by its name and size only:
//! reading one would download it from the phone.
//!
//! Each file copied to a phone is followed (`Follower`, a thread of its
//! own) by what Windows says of it (`Cloud`), never by opening it: once it
//! is on the phone, Kanade asks Windows to free its place on the PC, as
//! « Libérer de l'espace » of the Explorer does. Nothing else of the
//! phone's folder is touched.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::naming;
use super::paths;
use super::scan::LibraryError;
use super::tidy_changes;
use super::whole_file::{self, Over};

/// Beside `kanade.db`.
pub const KEPT_FILE: &str = "phone.json";
/// The names of the files on the phone by default: those they have on the
/// PC, as the files sent before by Bluetooth kept theirs.
pub const DEFAULT_TEMPLATE: &str = "{nom du fichier}";
/// Under the user's folder: each phone Windows shows.
const LINKED: &str = "CrossDevice";
/// How often the files followed are looked at.
const LOOK_EVERY: Duration = Duration::from_secs(30);
/// A file asked to be freed, still on the PC after this: left there.
const FREEING_MS: i64 = 10 * 60 * 1000;
/// A file sent, still not on the phone after this: no longer followed.
const WAITING_MS: i64 = 7 * 24 * 60 * 60 * 1000;

/// Where the music goes, as the user chose it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Target {
    /// A phone Windows shows, by its folder's name.
    Phone { name: String },
    /// A folder chosen in Windows' dialog.
    Folder { folder: PathBuf },
}

/// Where a file followed stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    /// Copied, not yet on the phone.
    Waiting,
    /// On the phone, its place on the PC asked to be freed.
    Freeing,
    /// On the phone only.
    Freed,
    /// On the phone, its copy on the PC kept: Windows did not free it.
    Kept,
    /// Gone before it reached the phone, or not there after a week.
    Lost,
}

impl Stage {
    /// Still to be looked at.
    fn open(self) -> bool {
        matches!(self, Self::Waiting | Self::Freeing)
    }
}

/// A file copied to the phone, followed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Followed {
    pub file: PathBuf,
    pub stage: Stage,
    /// When it was copied, or asked to be freed.
    pub since_ms: i64,
}

/// What is kept between launches.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Kept {
    /// None: the first phone found.
    pub target: Option<Target>,
    pub template: Option<String>,
    /// The playlists sent are not written as M3U8 files.
    pub no_playlists: bool,
    pub following: Vec<Followed>,
}

/// The files followed, counted.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Following {
    pub sent: usize,
    /// On the phone, freed or not.
    pub arrived: usize,
    /// Their place on the PC freed.
    pub freed: usize,
    pub lost: usize,
}

impl Following {
    fn of(followed: &[Followed]) -> Self {
        let count = |stages: &[Stage]| {
            followed
                .iter()
                .filter(|f| stages.contains(&f.stage))
                .count()
        };
        Self {
            sent: followed.len(),
            arrived: count(&[Stage::Freeing, Stage::Freed, Stage::Kept]),
            freed: count(&[Stage::Freed]),
            lost: count(&[Stage::Lost]),
        }
    }
}

/// Where a sending goes now, for the interface: shown, never sent back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Place {
    /// `chosen` by the user, else the first phone found; `here` when its
    /// folder is.
    Phone {
        name: String,
        here: bool,
        chosen: bool,
    },
    Folder {
        folder: String,
        here: bool,
    },
}

/// What the settings and the menus show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneState {
    /// The phones Windows shows, by name.
    pub phones: Vec<String>,
    pub to: Option<Place>,
    pub template: String,
    pub templates: Vec<String>,
    pub playlists: bool,
    pub following: Following,
}

/// Where to send now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sending {
    pub folder: PathBuf,
    pub template: String,
    pub playlists: bool,
    /// A phone's folder: its files are followed.
    pub followed: bool,
}

/// What Windows says of a file of a synced folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Synced {
    /// Not yet on the phone, or Windows does not say.
    Waiting,
    /// On the phone; `here` while its copy is still on the PC.
    OnPhone {
        here: bool,
    },
    Gone,
}

/// Windows' view of the files of a synced folder; faked in the tests.
pub trait Cloud: Send + Sync + 'static {
    fn synced(&self, file: &Path) -> Synced;
    /// Asks Windows to free the place of `file` on the PC.
    fn free(&self, file: &Path) -> io::Result<()>;
}

/// The phones Windows shows under `profile`: those with a folder of music.
pub fn phones(profile: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(paths::for_io(&profile.join(LINKED))) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| paths::for_io(&music_of(profile, name)).is_dir())
        .collect();
    names.sort_by_key(|name| paths::compare_key(name));
    names
}

/// The folder of music of the phone `name`.
fn music_of(profile: &Path, name: &str) -> PathBuf {
    profile
        .join(LINKED)
        .join(name)
        .join("storage")
        .join("Music")
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Default)]
struct Bell {
    now: bool,
    stop: bool,
}

struct Shared {
    data: PathBuf,
    /// The user's folder: None where Windows does not say it.
    profile: Option<PathBuf>,
    cloud: Box<dyn Cloud>,
    kept: Mutex<Kept>,
    told: Box<dyn Fn(Following) + Send + Sync>,
    bell: Mutex<Bell>,
    rung: Condvar,
}

/// The phone's settings, and the files followed.
pub struct Phone {
    shared: Arc<Shared>,
}

impl Phone {
    /// What is kept in `data`; `told` hears the files followed as they
    /// change. No thread: `look` brings them up to date (`start` makes the
    /// thread that does).
    pub fn new(
        data: &Path,
        profile: Option<PathBuf>,
        cloud: impl Cloud,
        told: impl Fn(Following) + Send + Sync + 'static,
    ) -> Self {
        let kept = fs::read(data.join(KEPT_FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            shared: Arc::new(Shared {
                data: data.to_path_buf(),
                profile,
                cloud: Box::new(cloud),
                kept: Mutex::new(kept),
                told: Box::new(told),
                bell: Mutex::new(Bell {
                    now: true,
                    ..Bell::default()
                }),
                rung: Condvar::new(),
            }),
        }
    }

    /// As `new`, with the thread that follows the files sent.
    pub fn start(
        data: &Path,
        profile: Option<PathBuf>,
        cloud: impl Cloud,
        told: impl Fn(Following) + Send + Sync + 'static,
    ) -> Self {
        let phone = Self::new(data, profile, cloud, told);
        let shared = Arc::clone(&phone.shared);
        thread::Builder::new()
            .name("phone".into())
            .spawn(move || follow(&shared))
            .ok();
        phone
    }

    fn phones(&self) -> Vec<String> {
        self.shared.profile.as_deref().map_or_else(Vec::new, phones)
    }

    /// The target chosen, else the first phone found; with whether the
    /// user chose it.
    fn target(&self, kept: &Kept, phones: &[String]) -> Option<(Target, bool)> {
        match &kept.target {
            Some(target) => Some((target.clone(), true)),
            None => phones
                .first()
                .map(|name| (Target::Phone { name: name.clone() }, false)),
        }
    }

    /// The folder of `target`.
    fn folder_of(&self, target: &Target) -> Option<PathBuf> {
        match target {
            Target::Phone { name } => self
                .shared
                .profile
                .as_deref()
                .map(|profile| music_of(profile, name)),
            Target::Folder { folder } => Some(folder.clone()),
        }
    }

    pub fn state(&self) -> PhoneState {
        let phones = self.phones();
        let kept = lock(&self.shared.kept);
        let to = self.target(&kept, &phones).map(|(target, chosen)| {
            let here = self
                .folder_of(&target)
                .is_some_and(|folder| paths::for_io(&folder).is_dir());
            match target {
                Target::Phone { name } => Place::Phone { name, here, chosen },
                Target::Folder { folder } => Place::Folder {
                    folder: folder.display().to_string(),
                    here,
                },
            }
        });
        let template = kept
            .template
            .clone()
            .unwrap_or_else(|| DEFAULT_TEMPLATE.to_owned());
        PhoneState {
            phones,
            to,
            template,
            templates: std::iter::once(DEFAULT_TEMPLATE)
                .chain(naming::TEMPLATES.iter().copied())
                .map(str::to_owned)
                .collect(),
            playlists: !kept.no_playlists,
            following: Following::of(&kept.following),
        }
    }

    /// Changes what is kept by `change`, saved before it counts.
    fn change(&self, change: impl FnOnce(&mut Kept)) -> io::Result<PhoneState> {
        {
            let mut kept = lock(&self.shared.kept);
            let mut next = kept.clone();
            change(&mut next);
            save(&self.shared.data, &next)?;
            *kept = next;
        }
        Ok(self.state())
    }

    /// Sends to the phone `name`, one Windows shows: the name the
    /// interface gives back is one it was given, never a new path.
    pub fn choose(&self, name: &str) -> Result<PhoneState, LibraryError> {
        let Some(name) = self.phones().into_iter().find(|n| n == name) else {
            return Err(LibraryError::UnknownPhone);
        };
        self.change(|kept| kept.target = Some(Target::Phone { name }))
            .map_err(|e| io_error(&e))
    }

    /// Sends to `folder`, chosen in Windows' dialog.
    pub fn set_folder(&self, folder: PathBuf) -> io::Result<PhoneState> {
        self.change(|kept| kept.target = Some(Target::Folder { folder }))
    }

    /// The template of the names, refused as the tidying refuses it, and
    /// whether the playlists go along.
    pub fn set(&self, template: String, playlists: bool) -> Result<PhoneState, LibraryError> {
        tidy_changes::template(&template)?;
        self.change(|kept| {
            kept.template = Some(template);
            kept.no_playlists = !playlists;
        })
        .map_err(|e| io_error(&e))
    }

    /// Where to send now: refused when nothing is found nor chosen, or
    /// when its folder is not there.
    pub fn sending(&self) -> Result<Sending, LibraryError> {
        let phones = self.phones();
        let kept = lock(&self.shared.kept);
        let (target, _) = self.target(&kept, &phones).ok_or(LibraryError::NoPhone)?;
        let name = match &target {
            Target::Phone { name } => name.clone(),
            Target::Folder { folder } => folder.display().to_string(),
        };
        let folder = self
            .folder_of(&target)
            .filter(|folder| paths::for_io(folder).is_dir())
            .ok_or(LibraryError::PhoneAway { name })?;
        Ok(Sending {
            folder,
            template: kept
                .template
                .clone()
                .unwrap_or_else(|| DEFAULT_TEMPLATE.to_owned()),
            playlists: !kept.no_playlists,
            followed: matches!(target, Target::Phone { .. }),
        })
    }

    /// Follows `files`, just copied at `now_ms`. The files of the sendings
    /// before that are settled are forgotten; those still on their way
    /// stay.
    pub fn follow(&self, files: Vec<PathBuf>, now_ms: i64) {
        if files.is_empty() {
            return;
        }
        let following = {
            let mut kept = lock(&self.shared.kept);
            kept.following.retain(|f| f.stage.open());
            kept.following
                .extend(files.into_iter().map(|file| Followed {
                    file,
                    stage: Stage::Waiting,
                    since_ms: now_ms,
                }));
            // Kept in memory all the same: the next look saves again.
            let _ = save(&self.shared.data, &kept);
            Following::of(&kept.following)
        };
        (self.shared.told)(following);
        lock(&self.shared.bell).now = true;
        self.shared.rung.notify_one();
    }

    /// Looks at the files followed at `now_ms`, frees those on the phone;
    /// whether some are still on their way.
    pub fn look(&self, now_ms: i64) -> bool {
        look(&self.shared, now_ms)
    }
}

impl Drop for Phone {
    fn drop(&mut self) {
        lock(&self.shared.bell).stop = true;
        self.shared.rung.notify_one();
    }
}

fn io_error(e: &io::Error) -> LibraryError {
    LibraryError::Io {
        message: e.to_string(),
    }
}

/// Written whole (KAN-109): a state cut short would forget the files
/// followed.
fn save(data: &Path, kept: &Kept) -> io::Result<()> {
    let json = serde_json::to_vec_pretty(kept).map_err(io::Error::other)?;
    whole_file::write(&data.join(KEPT_FILE), &json, Over::Replace)
}

/// Where `followed` stands now, from what Windows says of it.
fn next_stage(cloud: &dyn Cloud, followed: &Followed, now_ms: i64) -> (Stage, i64) {
    let Followed {
        file,
        stage,
        since_ms,
    } = followed;
    let kept_since = (*stage, *since_ms);
    match (stage, cloud.synced(file)) {
        (_, Synced::OnPhone { here: false }) => (Stage::Freed, now_ms),
        (Stage::Waiting, Synced::OnPhone { here: true }) => match cloud.free(file) {
            Ok(()) => (Stage::Freeing, now_ms),
            Err(_) => (Stage::Kept, now_ms),
        },
        (Stage::Waiting, Synced::Gone) => (Stage::Lost, now_ms),
        (Stage::Waiting, Synced::Waiting) if now_ms - since_ms > WAITING_MS => {
            (Stage::Lost, now_ms)
        }
        // Deleted on the PC once on the phone, or not freed in time.
        (Stage::Freeing, Synced::Gone) => (Stage::Kept, now_ms),
        (Stage::Freeing, _) if now_ms - since_ms > FREEING_MS => (Stage::Kept, now_ms),
        _ => kept_since,
    }
}

fn look(shared: &Shared, now_ms: i64) -> bool {
    // What to look at, the lock let go meanwhile: Windows may be slow to
    // answer.
    let open: Vec<Followed> = lock(&shared.kept)
        .following
        .iter()
        .filter(|f| f.stage.open())
        .cloned()
        .collect();
    if open.is_empty() {
        return false;
    }
    let looked: Vec<(PathBuf, Stage, i64)> = open
        .iter()
        .map(|f| {
            let (stage, since_ms) = next_stage(shared.cloud.as_ref(), f, now_ms);
            (f.file.clone(), stage, since_ms)
        })
        .collect();
    let (changed, following, still) = {
        let mut kept = lock(&shared.kept);
        let mut changed = false;
        for (file, stage, since_ms) in looked {
            if let Some(f) = kept
                .following
                .iter_mut()
                .find(|f| f.file == file && f.stage.open())
                && (f.stage, f.since_ms) != (stage, since_ms)
            {
                f.stage = stage;
                f.since_ms = since_ms;
                changed = true;
            }
        }
        if changed {
            let _ = save(&shared.data, &kept);
        }
        let still = kept.following.iter().any(|f| f.stage.open());
        (changed, Following::of(&kept.following), still)
    };
    if changed {
        (shared.told)(following);
    }
    still
}

/// The thread: looks at the files followed every `LOOK_EVERY` while some
/// are on their way, else waits to be rung.
fn follow(shared: &Shared) {
    // Windows' Shell, for what it says of a file (`Windows`).
    let _com = com();
    loop {
        {
            let mut bell = lock(&shared.bell);
            if bell.stop {
                return;
            }
            if !bell.now {
                let busy = lock(&shared.kept).following.iter().any(|f| f.stage.open());
                bell = if busy {
                    shared
                        .rung
                        .wait_timeout(bell, LOOK_EVERY)
                        .unwrap_or_else(PoisonError::into_inner)
                        .0
                } else {
                    shared
                        .rung
                        .wait(bell)
                        .unwrap_or_else(PoisonError::into_inner)
                };
                if bell.stop {
                    return;
                }
            }
            bell.now = false;
        }
        look(shared, crate::store::now_ms());
    }
}

/// COM on this thread, for the Shell; None where it cannot be had.
fn com() -> Option<impl Drop> {
    use winsafe::{self as w, co};
    w::CoInitializeEx(co::COINIT::APARTMENTTHREADED | co::COINIT::DISABLE_OLE1DDE).ok()
}

/// `System.StorageProviderState` (propkey.h): 1 kept on the phone only
/// (sparse), 2 in sync, 3 pinned: always kept on the PC too.
const PROVIDER_STATE: &str = "e77e90df-6271-4f5b-834f-2dd1f245dda4";
const PROVIDER_STATE_PID: u32 = 3;

/// The attributes `free` keeps as they are; Windows takes no others.
const KEPT_ATTRIBUTES: &[u32] = &[0x1, 0x2, 0x4, 0x20, 0x100, 0x1000, 0x2000];
const REPARSE_POINT: u32 = 0x400;
const OFFLINE: u32 = 0x1000;
const RECALL_ON_DATA_ACCESS: u32 = 0x40_0000;

/// What Windows' Shell says of a file: its attributes, and the state the
/// folder's provider gives it, as the Explorer shows it. Never by opening
/// the file.
pub struct Windows;

impl Windows {
    fn provider_state(file: &Path) -> Option<u32> {
        use winsafe::{self as w, co, prelude::*};
        let _com = com();
        let item: w::IShellItem2 =
            w::SHCreateItemFromParsingName(file.to_str()?, None::<&w::IBindCtx>).ok()?;
        let key = co::PKEY {
            fmtid: w::GUID::from_str(PROVIDER_STATE),
            pid: PROVIDER_STATE_PID,
        };
        item.GetUInt32(&key).ok()
    }
}

impl Cloud for Windows {
    fn synced(&self, file: &Path) -> Synced {
        use std::os::windows::fs::MetadataExt;
        let attributes = match fs::symlink_metadata(paths::for_io(file)) {
            Ok(meta) => meta.file_attributes(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Synced::Gone,
            Err(_) => return Synced::Waiting,
        };
        // A plain file: the provider has not taken it yet.
        if attributes & REPARSE_POINT == 0 {
            return Synced::Waiting;
        }
        match Self::provider_state(file) {
            Some(1) => Synced::OnPhone { here: false },
            Some(2 | 3) => Synced::OnPhone { here: true },
            Some(_) => Synced::Waiting,
            None if attributes & (OFFLINE | RECALL_ON_DATA_ACCESS) != 0 => {
                Synced::OnPhone { here: false }
            }
            None => Synced::Waiting,
        }
    }

    /// Marks `file` unpinned, as « Libérer de l'espace » does: the
    /// provider then keeps it on the phone only.
    fn free(&self, file: &Path) -> io::Result<()> {
        use std::os::windows::fs::MetadataExt;
        use winsafe::{self as w, co};
        let attributes = fs::symlink_metadata(paths::for_io(file))?.file_attributes();
        let named = [
            co::FILE_ATTRIBUTE::READONLY,
            co::FILE_ATTRIBUTE::HIDDEN,
            co::FILE_ATTRIBUTE::SYSTEM,
            co::FILE_ATTRIBUTE::ARCHIVE,
            co::FILE_ATTRIBUTE::TEMPORARY,
            co::FILE_ATTRIBUTE::OFFLINE,
            co::FILE_ATTRIBUTE::NOT_CONTENT_INDEXED,
        ];
        let set = KEPT_ATTRIBUTES
            .iter()
            .zip(named)
            .filter(|(bit, _)| attributes & **bit != 0)
            .fold(co::FILE_ATTRIBUTE::UNPINNED, |set, (_, flag)| set | flag);
        let path = paths::for_io(file);
        let text = path
            .to_str()
            .ok_or_else(|| io::Error::other("a name Windows cannot be given"))?;
        w::SetFileAttributes(text, set).map_err(|e| io::Error::other(e.to_string()))
    }
}

#[cfg(test)]
mod tests;
