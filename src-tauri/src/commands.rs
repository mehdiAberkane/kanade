//! The libraries' commands and events, between the interface and
//! `library::LibraryService`.
//!
//! The interface never gives a path: a folder comes from the picker opened
//! here, or from a drop on the window, which Windows reports to this side.
//! The commands name a library by its id. The dialogs block until the user
//! answers, so these commands run off the main thread (`async`). What they
//! do is in plain functions, tested with fake dialogs; the commands only
//! hand them the window.

// Tauri hands a command its arguments by value, State and window included.
#![allow(clippy::needless_pass_by_value)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use souvlaki::MediaControlEvent;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WebviewWindow, Window, WindowEvent};

use crate::audio::crossfade::Crossfade;
use crate::audio::equalizer::Equalizer;
use crate::audio::scope::Scope;
use crate::audio::sleep::Sleep;
use crate::audio::{
    Engine, Heard, Leveling, Origin, Playable, Playback, PlayerEvents, PlayerState, Repeat, Skip,
    Speakers,
};
use crate::background;
use crate::handed;
use crate::hotkeys::{GlobalKeys, Hotkey};
use crate::library::album_covers::{self, AlbumPictures};
use crate::library::backup::{self, Backup, Preview, Saved, Sections};
use crate::library::bin::{Bin, RestoreReport, TrashChange, TrashReport};
use crate::library::cover_changes::{CoverChange, ExtractReport, LightenPreview, LightenReport};
use crate::library::cover_lighten::{LightenOptions, Lightening};
use crate::library::coverart::OnlineImage;
use crate::library::covers;
use crate::library::duplicates::{Duplicates, LetGo};
use crate::library::health::HealthDetails;
use crate::library::listenbrainz::{Sender, Sending};
use crate::library::listens::{Counts, History, ListenLog};
use crate::library::lookup::{EditionSummary, Lookup, PreviewRow};
use crate::library::loudness::{LoudnessPreview, LoudnessReport, LoudnessRequest};
use crate::library::m3u::ExportOptions;
use crate::library::marks;
use crate::library::mix::MIX_SIZE;
use crate::library::paths as library_paths;
use crate::library::phone::{Phone, PhoneState};
use crate::library::playback::PlayerChoice;
use crate::library::playlist_folder::{FolderState, Keeper};
use crate::library::playlists::{self as lists, EditOutcome, Imported, PlaylistEdit, PlaylistId};
use crate::library::rules::{Rule, RulePreview};
use crate::library::send::{Destination, SendPreview, SendReport, SendRequest};
use crate::library::tag_changes::TagReport;
use crate::library::tag_journal::{PastChange, PastFiles, TagChange};
use crate::library::tag_write::{TagEdit, TagField};
use crate::library::tidy::TidyPreview;
use crate::library::tidy_changes::{TidyReport, TidyState};
use crate::library::{
    AlbumView, Appearance, CoverSize, DropReport, Library, LibraryError, LibraryId, LibraryService,
    LibraryView, Mark, RevealTarget, ScanErrors, ScanEvents, ScanProgress, Settings, TrackId,
    TrackRow, TrackView, WatchUpdate,
};
use crate::media;
use crate::online::{Fetch, Web};
use crate::player::launch::{Launcher, System, windows_folder, windows_program};
use crate::player::registry::{Finder, Registry, WindowsRegistry};
use crate::player::{self, Environment, Outcome, Players, TrackFile};
use crate::secrets::Secrets;
use crate::store;
use crate::summary;
use crate::thumbs::{self, Thumbs};

/// The folder of the covers' thumbnails, apart from the database
/// (`%LOCALAPPDATA%\fr.devsecopsforce.kanade\cache\covers`).
pub struct Covers(pub PathBuf);

/// Where a playlist for a long selection is written, for the player
/// (`cache\playlists`, KAN-45).
pub struct Playlists(pub PathBuf);

/// Where the covers a change replaced are kept to undo it
/// (`cache\cover-undo`, KAN-33).
pub struct CoverJournal(pub PathBuf);

/// The folder chosen to send music to (KAN-34), in a dialog of the Rust
/// side: the interface never gives it.
#[derive(Default)]
pub struct SendFolder(pub std::sync::Mutex<Option<PathBuf>>);

impl SendFolder {
    fn get(&self) -> Result<PathBuf, LibraryError> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
            .ok_or(LibraryError::NoSendFolder)
    }

    fn set(&self, folder: PathBuf) {
        *self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(folder);
    }
}

/// The folder chosen to send to, as the interface shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SendTarget {
    pub folder: String,
    /// Free space there, when Windows tells it.
    pub free: Option<u64>,
}

/// The templates to name the files sent, and the one used last.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SendState {
    pub template: String,
    pub templates: Vec<String>,
}

/// The covers the cover window may write, until it uses them: the image
/// dropped on the window or pasted, made into a cover (KAN-33), and those
/// found online (KAN-69). Never a path: the bytes.
#[derive(Default)]
pub struct StagedCover {
    dropped: std::sync::Mutex<Option<Vec<u8>>>,
    online: StagedCoverArt,
}

impl StagedCover {
    fn put(&self, jpeg: Vec<u8>) {
        *self
            .dropped
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(jpeg);
    }

    fn take(&self) -> Option<Vec<u8>> {
        self.dropped
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
    }
}

/// Where a cover comes from (KAN-33): a file picked in Windows' dialog,
/// the image dropped or pasted, a picture of the tracks (`folder`: their
/// folder's image), or the image of Cover Art Archive picked last (KAN-69).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CoverSource {
    File,
    Staged,
    Picture { key: String },
    Online { release: String, image: String },
}

/// The covers found online (KAN-69): the editions of the last search, the
/// images Cover Art Archive listed of each, and the image picked, as it was
/// downloaded. The interface names an edition and an image by their
/// identifiers: never an address, never the bytes to write.
#[derive(Default)]
struct StagedCoverArt(std::sync::Mutex<CoverArt>);

#[derive(Default)]
struct CoverArt {
    editions: Vec<String>,
    images: Vec<(String, Vec<OnlineImage>)>,
    picked: Option<Picked>,
}

/// An image picked: its bytes as they came, and the large view made of them.
struct Picked {
    release: String,
    image: String,
    bytes: Vec<u8>,
    view: Vec<u8>,
}

/// The image picked, as the cover window shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedImage {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub bytes: usize,
}

impl StagedCoverArt {
    fn art(&self) -> std::sync::MutexGuard<'_, CoverArt> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// A new search: what the last one found is forgotten.
    fn found(&self, editions: &[EditionSummary]) {
        *self.art() = CoverArt {
            editions: editions.iter().map(|e| e.id.clone()).collect(),
            ..CoverArt::default()
        };
    }

    fn edition(&self, release: &str) -> Result<(), LibraryError> {
        if self.art().editions.iter().any(|e| e == release) {
            Ok(())
        } else {
            Err(LibraryError::UnknownEdition)
        }
    }

    fn listed(&self, release: &str, images: Vec<OnlineImage>) {
        let mut art = self.art();
        art.images.retain(|(r, _)| r != release);
        art.images.push((release.to_owned(), images));
    }

    /// An image of an edition listed.
    fn image(&self, release: &str, image: &str) -> Result<OnlineImage, LibraryError> {
        self.art()
            .images
            .iter()
            .find(|(r, _)| r == release)
            .and_then(|(_, images)| images.iter().find(|i| i.id == image))
            .cloned()
            .ok_or(LibraryError::UnknownEdition)
    }

    fn pick(&self, picked: Picked) {
        self.art().picked = Some(picked);
    }

    /// What `pick` kept of `image`, if it is the image picked.
    fn picked<T>(&self, release: &str, image: &str, part: impl Fn(&Picked) -> T) -> Option<T> {
        self.art()
            .picked
            .as_ref()
            .filter(|p| p.release == release && p.image == image)
            .map(part)
    }
}

/// What became of an image dropped on the window (KAN-33).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct CoverDropped {
    error: Option<LibraryError>,
}

/// The background image's file (`background.rs`), in the data folder; none
/// when that folder is unknown, as the database then is.
pub struct Background(pub Option<PathBuf>);

/// The folder of the user's taskbar pins (`pins.rs`, KAN-68), if known.
pub struct Pins(pub Option<PathBuf>);

impl Background {
    fn path(&self) -> Result<&std::path::Path, LibraryError> {
        self.0.as_deref().ok_or_else(|| LibraryError::Io {
            message: "Kanade has no data folder".to_owned(),
        })
    }
}

/// The libraries list or their scans changed: the interface reads it again.
const LIBRARIES_CHANGED: &str = "libraries-changed";
/// Where a running scan stands, a few times a second.
const SCAN_PROGRESS: &str = "library-scan-progress";
/// What a watch update changed in a library (KAN-27).
const LIBRARY_UPDATED: &str = "library-updated";
/// Where a change of tags stands (KAN-7), a few times a second.
const TAGS_PROGRESS: &str = "tags-progress";
/// Where a tidying of the files stands (KAN-29), a few times a second.
const TIDY_PROGRESS: &str = "tidy-progress";
/// Where a change of covers stands (KAN-33), a few times a second.
const COVERS_PROGRESS: &str = "covers-progress";
/// Where the estimate of lighter covers stands (KAN-58).
const LIGHTEN_PROGRESS: &str = "cover-lighten-progress";
/// Where a sending to a folder stands (KAN-34).
const SEND_PROGRESS: &str = "send-progress";
/// Where an analysis of the loudness stands (KAN-35), a few times a second.
const LOUDNESS_PROGRESS: &str = "loudness-progress";

/// An image dropped on the window, made into a cover (or why not).
const COVER_DROPPED: &str = "cover-dropped";
/// The built-in player's track, queue or settings changed (KAN-8).
const PLAYER_STATE: &str = "player-state";
/// Where its track is, a few times a second while it plays.
const PLAYER_POSITION: &str = "player-position";
/// The sound's bands, 30 times a second while the window shows the waves
/// behind the player's bar (KAN-79).
const PLAYER_SCOPE: &str = "player-scope";
/// The listens of a track changed (KAN-48): its plays, last play and skips.
const TRACK_HEARD: &str = "track-heard";
/// Where the sending of the listens to ListenBrainz is, each time it
/// changes (KAN-95).
pub const LISTENBRAINZ: &str = "listenbrainz";

/// The libraries, absent when the database did not open (the interface
/// already says so).
pub struct Libraries(pub Option<Arc<LibraryService>>);

impl Libraries {
    pub(crate) fn get(&self) -> Result<&LibraryService, LibraryError> {
        self.0.as_deref().ok_or_else(|| LibraryError::Database {
            message: "the database is not open".to_owned(),
        })
    }
}

/// The built-in player (KAN-8); absent when the database did not open.
pub struct Audio(pub Option<Playback<Speakers, Arc<LibraryService>>>);

impl Audio {
    pub(crate) fn get(&self) -> Result<&Playback<Speakers, Arc<LibraryService>>, LibraryError> {
        self.0.as_ref().ok_or_else(|| LibraryError::Database {
            message: "the database is not open".to_owned(),
        })
    }

    /// Another player starts: Kanade's own pauses.
    fn pause(&self) {
        if let Some(playback) = &self.0 {
            playback.with(Engine::pause);
        }
    }

    /// A media key pressed, or a button of Windows' flyout (KAN-55).
    pub fn press(&self, event: &MediaControlEvent) {
        if let Some(playback) = &self.0 {
            playback.with(|engine| media::press(engine, event));
        }
    }
}

/// The listens sent to ListenBrainz (KAN-95); absent when the database did
/// not open.
pub struct ListenBrainz(pub Option<Sender>);

/// Starts what sends the listens (KAN-95); each state told as `listenbrainz`.
pub fn start_sending<R: Runtime>(
    app: &AppHandle<R>,
    service: &Arc<LibraryService>,
    secrets: impl Secrets + 'static,
    web: impl Fetch + Send + 'static,
) -> Sender {
    let told = app.clone();
    Sender::start(Arc::clone(service), secrets, web, move |state| {
        let _ = told.emit(LISTENBRAINZ, state);
    })
}

/// A track heard as far as ListenBrainz asks: sent, if the user wants.
fn wake_sending<R: Runtime>(app: &AppHandle<R>, heard: Heard) {
    if matches!(heard, Heard::Half(_))
        && let Some(sending) = app.try_state::<ListenBrainz>()
        && let Some(sender) = &sending.0
    {
        sender.listen();
    }
}

impl ListenBrainz {
    fn get(&self) -> Result<&Sender, LibraryError> {
        self.0.as_ref().ok_or_else(|| LibraryError::Database {
            message: "the database is not open".to_owned(),
        })
    }
}

/// The sound played, heard for the waves behind the player's bar (KAN-79):
/// measured only while a window shows them, the main one or the mini
/// player (KAN-78), each by its label.
pub struct SoundScope(
    Arc<Scope>,
    std::sync::Mutex<std::collections::BTreeSet<String>>,
);

impl SoundScope {
    /// Starts the thread that tells the window the bands of `scope`.
    pub fn start<R: Runtime>(app: &AppHandle<R>, scope: Arc<Scope>) -> Self {
        let told = app.clone();
        crate::audio::scope::paint(&scope, move |bands| {
            let _ = told.emit(PLAYER_SCOPE, bands);
        });
        Self(scope, std::sync::Mutex::default())
    }

    /// Window `label` shows the waves (`on`), or no longer does: the sound
    /// is measured while one of them does.
    pub fn show(&self, label: &str, on: bool) {
        let mut showing = self
            .1
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if on {
            showing.insert(label.to_owned());
        } else {
            showing.remove(label);
        }
        self.0.want(!showing.is_empty());
    }
}

/// The built-in player, as it was left (KAN-8), heard by the window, by
/// Windows' media keys and flyout (KAN-55), by the counts of listens
/// (KAN-48) and by the buttons of the main window's thumbnail in the taskbar
/// (KAN-70); `cache` holds the covers and Kanade's icon.
pub fn start_player<R: Runtime>(
    app: &AppHandle<R>,
    service: &Arc<LibraryService>,
    output: Speakers,
    cache: &Path,
) -> Playback<Speakers, Arc<LibraryService>> {
    let seed = u64::try_from(store::now_ms()).unwrap_or(1);
    let engine = Engine::new(output, Arc::clone(service), seed);
    let handle = app.clone();
    let found = Arc::clone(service);
    let covers = cache.join("covers");
    let media = media::start(
        app,
        cache.join("media"),
        move |event| pressed(&handle, &event),
        move |id| found.cover_file(id, &covers),
    );
    let written = Arc::clone(service);
    let told = app.clone();
    let listens = ListenLog::start(move |heard, at_ms| {
        if let Ok(Some(counts)) = written.hear(heard, at_ms) {
            let _ = told.emit(TRACK_HEARD, counts);
        }
        wake_sending(&told, heard);
    });
    let thumbs = Thumbs::new(thumbs::Windows(app.clone()));
    let events = (
        TauriEvents(app.clone()),
        (media.clone(), (listens, thumbs.clone())),
    );
    let playback = Playback::start(engine, events, crate::audio::TICK);
    // The track left paused is shown: a media key plays it.
    let state = playback.state();
    media.state(&state);
    thumbs.state(&state);
    thumbs.attach(crate::window::MAIN);
    app.manage(thumbs);
    playback
}

/// A media key pressed, a button of Windows' flyout or of the window's
/// thumbnail (KAN-70), once the player is there.
pub(crate) fn pressed<R: Runtime>(app: &AppHandle<R>, event: &MediaControlEvent) {
    if let Some(audio) = app.try_state::<Audio>() {
        audio.press(event);
    }
}

/// The scans' events, sent to the window.
pub struct TauriEvents<R: Runtime>(pub AppHandle<R>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent<'a> {
    library_id: LibraryId,
    progress: &'a ScanProgress,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdatedEvent<'a> {
    library_id: LibraryId,
    #[serde(flatten)]
    update: &'a WatchUpdate,
}

impl<R: Runtime> ScanEvents for TauriEvents<R> {
    // An event the window cannot get (closing) has no one left to tell.
    fn changed(&self) {
        let _ = self.0.emit(LIBRARIES_CHANGED, ());
    }

    fn progress(&self, library: LibraryId, progress: &ScanProgress) {
        let _ = self.0.emit(
            SCAN_PROGRESS,
            ProgressEvent {
                library_id: library,
                progress,
            },
        );
    }

    fn updated(&self, library: LibraryId, update: &WatchUpdate) {
        let _ = self.0.emit(
            LIBRARY_UPDATED,
            UpdatedEvent {
                library_id: library,
                update,
            },
        );
    }
}

impl<R: Runtime> PlayerEvents for TauriEvents<R> {
    fn state(&self, state: &PlayerState) {
        let _ = self.0.emit(PLAYER_STATE, state);
    }

    fn position(&self, position_ms: u64) {
        let _ = self.0.emit(PLAYER_POSITION, position_ms);
    }
}

/// The dialogs a command opens; `None` when the user closes them.
trait Dialogs {
    fn pick_folder(&self, title: &str) -> Option<PathBuf>;
    /// A folder, the picker opened in `start`.
    fn pick_subfolder(&self, title: &str, start: &Path) -> Option<PathBuf>;
    /// A program (.exe), to play with (KAN-45).
    fn pick_program(&self, title: &str) -> Option<PathBuf>;
    fn save_text(&self, title: &str, file_name: &str) -> Option<PathBuf>;
    fn save_png(&self, title: &str, file_name: &str) -> Option<PathBuf>;
    /// A table for a spreadsheet (KAN-94).
    fn save_csv(&self, title: &str, file_name: &str) -> Option<PathBuf>;
    /// A JSON file to save (`save`) or to open.
    fn json_file(&self, title: &str, save: Option<&str>) -> Option<PathBuf>;
    /// An image, to make a cover of (KAN-33).
    fn pick_image(&self, title: &str) -> Option<PathBuf>;
    /// A M3U playlist to save (`save`), or a file to import playlists
    /// from: a M3U playlist, or Ongaku's backup (KAN-31).
    fn playlist_file(&self, title: &str, save: Option<&str>) -> Option<PathBuf>;
    /// Audio files, to play at once (KAN-75); none when closed.
    fn pick_audio(&self, title: &str) -> Vec<PathBuf>;
}

/// The dialogs of Windows, over the window.
struct WindowDialogs<R: Runtime>(WebviewWindow<R>);

impl<R: Runtime> Dialogs for WindowDialogs<R> {
    #[cfg(not(feature = "e2e"))]
    fn pick_folder(&self, title: &str) -> Option<PathBuf> {
        rfd::FileDialog::new()
            .set_title(title)
            .set_parent(&self.0)
            .pick_folder()
    }

    /// The end-to-end test build: the folder the test gives (e2e.rs).
    #[cfg(feature = "e2e")]
    fn pick_folder(&self, _: &str) -> Option<PathBuf> {
        crate::e2e::picked_folder()
    }

    #[cfg(not(feature = "e2e"))]
    fn pick_subfolder(&self, title: &str, start: &Path) -> Option<PathBuf> {
        rfd::FileDialog::new()
            .set_title(title)
            .set_directory(start)
            .set_parent(&self.0)
            .pick_folder()
    }

    /// The end-to-end test build opens no dialog: nothing chosen.
    #[cfg(feature = "e2e")]
    fn pick_subfolder(&self, _: &str, _: &Path) -> Option<PathBuf> {
        None
    }

    #[cfg(not(feature = "e2e"))]
    fn pick_program(&self, title: &str) -> Option<PathBuf> {
        rfd::FileDialog::new()
            .set_title(title)
            .add_filter("Programmes", &["exe"])
            .set_parent(&self.0)
            .pick_file()
    }

    /// The end-to-end test build opens no dialog: nothing chosen.
    #[cfg(feature = "e2e")]
    fn pick_program(&self, _: &str) -> Option<PathBuf> {
        None
    }

    #[cfg(not(feature = "e2e"))]
    fn pick_image(&self, title: &str) -> Option<PathBuf> {
        rfd::FileDialog::new()
            .set_title(title)
            .add_filter("Images", &["jpg", "jpeg", "png", "webp"])
            .set_parent(&self.0)
            .pick_file()
    }

    /// The end-to-end test build opens no dialog: nothing chosen.
    #[cfg(feature = "e2e")]
    fn pick_image(&self, _: &str) -> Option<PathBuf> {
        None
    }

    #[cfg(not(feature = "e2e"))]
    fn pick_audio(&self, title: &str) -> Vec<PathBuf> {
        rfd::FileDialog::new()
            .set_title(title)
            .add_filter("Musique", crate::library::track::AUDIO_EXTENSIONS)
            .set_parent(&self.0)
            .pick_files()
            .unwrap_or_default()
    }

    /// The end-to-end test build opens no dialog: nothing chosen.
    #[cfg(feature = "e2e")]
    fn pick_audio(&self, _: &str) -> Vec<PathBuf> {
        Vec::new()
    }

    fn save_text(&self, title: &str, file_name: &str) -> Option<PathBuf> {
        rfd::FileDialog::new()
            .set_title(title)
            .set_file_name(file_name)
            .add_filter("Texte", &["txt"])
            .set_parent(&self.0)
            .save_file()
    }

    fn save_png(&self, title: &str, file_name: &str) -> Option<PathBuf> {
        rfd::FileDialog::new()
            .set_title(title)
            .set_file_name(file_name)
            .add_filter("Image PNG", &["png"])
            .set_parent(&self.0)
            .save_file()
    }

    fn save_csv(&self, title: &str, file_name: &str) -> Option<PathBuf> {
        rfd::FileDialog::new()
            .set_title(title)
            .set_file_name(file_name)
            .add_filter("Tableau CSV", &["csv"])
            .set_parent(&self.0)
            .save_file()
    }

    fn json_file(&self, title: &str, save: Option<&str>) -> Option<PathBuf> {
        let dialog = rfd::FileDialog::new()
            .set_title(title)
            .add_filter("JSON", &["json"])
            .set_parent(&self.0);
        match save {
            Some(file_name) => dialog.set_file_name(file_name).save_file(),
            None => dialog.pick_file(),
        }
    }

    fn playlist_file(&self, title: &str, save: Option<&str>) -> Option<PathBuf> {
        let dialog = rfd::FileDialog::new().set_title(title).set_parent(&self.0);
        match save {
            Some(file_name) => dialog
                .add_filter("Liste M3U8 (UTF-8)", &["m3u8"])
                .add_filter("Liste M3U (UTF-8)", &["m3u"])
                .set_file_name(file_name)
                .save_file(),
            None => dialog
                .add_filter(
                    "Listes de lecture et sauvegardes d'Ongaku",
                    &["m3u8", "m3u", "zip", "json"],
                )
                .add_filter("Listes de lecture", &["m3u8", "m3u"])
                .add_filter("Sauvegarde d'Ongaku", &["zip", "json"])
                .pick_file(),
        }
    }
}

fn add(libraries: &Libraries, dialogs: &impl Dialogs) -> Result<Option<Library>, LibraryError> {
    let service = libraries.get()?;
    let Some(folder) = dialogs.pick_folder("Ajouter une bibliothèque") else {
        return Ok(None);
    };
    service.add(&folder).map(Some)
}

fn relocate(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    id: LibraryId,
) -> Result<Option<Library>, LibraryError> {
    let service = libraries.get()?;
    let Some(folder) = dialogs.pick_folder("Nouvel emplacement de la bibliothèque") else {
        return Ok(None);
    };
    service.relocate(id, &folder).map(Some)
}

/// A player by its full path (KAN-91): one kept without it, by a Kanade of
/// before, would be looked for in the current folder.
fn on_disk(path: &Path) -> bool {
    path.is_absolute() && path.is_file()
}

fn env_var(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

/// Where a player runs: this Windows' registry and programs (KAN-45).
pub(crate) fn windows_players(playlists: &Path) -> Environment<'_, WindowsRegistry, System> {
    Environment {
        finder: Finder {
            registry: &WindowsRegistry,
            exists: &on_disk,
            var: &env_var,
        },
        launcher: &System,
        playlists,
        windows: windows_folder(),
    }
}

fn players_of(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
) -> Result<Players, LibraryError> {
    Ok(env.players(&libraries.get()?.player_choice()?))
}

/// The id the interface gives Kanade's own player (KAN-8): no program has
/// it, theirs are paths.
const BUILTIN: &str = "builtin";

/// Chooses Kanade's own player (`BUILTIN`), Windows' own (none), or a
/// detected program by its id.
fn set_player(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
    id: Option<&str>,
) -> Result<Players, LibraryError> {
    let service = libraries.get()?;
    let choice = match id {
        None => PlayerChoice::Default,
        Some(BUILTIN) => PlayerChoice::Builtin,
        Some(id) => {
            let path = env
                .program_of(&service.player_choice()?, id)
                .ok_or(LibraryError::PlayerNotFound)?;
            PlayerChoice::Program {
                path: path.to_string_lossy().into_owned(),
            }
        }
    };
    service.save_player_choice(&choice)?;
    Ok(env.players(&choice))
}

/// Chooses a program in Windows' picker; none when it is closed.
fn pick_player(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
    dialogs: &impl Dialogs,
) -> Result<Option<Players>, LibraryError> {
    let service = libraries.get()?;
    let Some(path) = dialogs.pick_program("Choisir le lecteur") else {
        return Ok(None);
    };
    let is_program = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("exe"));
    let path =
        crate::library::paths::normalize_root(&path).map_err(|_| LibraryError::NotAProgram)?;
    if !is_program || !path.is_file() {
        return Err(LibraryError::NotAProgram);
    }
    let choice = PlayerChoice::Program {
        path: path.to_string_lossy().into_owned(),
    };
    service.save_player_choice(&choice)?;
    Ok(Some(env.players(&choice)))
}

fn play_tracks(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
    ids: &[TrackId],
    enqueue: bool,
    allow_online: bool,
) -> Result<Outcome, LibraryError> {
    let service = libraries.get()?;
    let files: Vec<TrackFile> = service
        .track_paths(ids)?
        .into_iter()
        .map(TrackFile::of)
        .collect();
    env.play(&service.player_choice()?, &files, enqueue, allow_online)
}

/// Where tracks go in the built-in player's queue.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AddMode {
    /// Instead of the queue, from the track at `start`, or the whole list.
    Play,
    /// After the track playing.
    Next,
    /// At the end.
    Last,
    /// A mix (KAN-95): as `Play`, from the closest track on, so that
    /// shuffling is turned off.
    Mix,
}

/// What adding tracks to the built-in player did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutcome {
    /// The track to start is kept online only (OneDrive), and not allowed
    /// to download: nothing was added, the interface asks first.
    pub online: usize,
    /// Tracks in a format the player does not read, left out: the window
    /// offers them to Windows' own player (KAN-101).
    pub left_out: Vec<TrackId>,
    /// None of them read by the player: given to Windows' own player.
    pub windows: Option<Outcome>,
    /// Added at the end of the queue: their rows, for « Annuler » (KAN-184).
    pub added: Vec<QueueRow>,
}

/// Files looked at to find where a list starts: a library kept online only
/// is not looked at whole.
const STARTS_LOOKED_AT: usize = 200;

/// Where « Lire » of a whole list starts, in `read` (KAN-123): at its first
/// track, or shuffled at one drawn at random. Neither one known to be gone
/// or unreadable, nor, as long as another is found, one whose file is not
/// there or is only online: the list then starts without a question.
fn start_of(player: &Playback<Speakers, Arc<LibraryService>>, read: &[Playable]) -> usize {
    let mut drawn: Vec<usize> = (0..read.len())
        .filter(|&i| read[i].skip.is_none() && !read[i].unreadable)
        .collect();
    if !player.shuffle_as_played(&mut drawn) {
        return 0;
    }
    let mut online = None;
    for &i in drawn.iter().take(STARTS_LOOKED_AT) {
        let file = TrackFile::of(read[i].path.to_string_lossy().into_owned());
        if file.online_only {
            online.get_or_insert(i);
        } else if file.exists {
            return i;
        }
    }
    online.or(drawn.first().copied()).unwrap_or(0)
}

/// `start`: the place in `ids` of the track to start with, as a row double
/// clicked; none for the whole list (« Lire »), see `start_of`.
fn add_to_player(
    libraries: &Libraries,
    audio: &Audio,
    env: &Environment<'_, impl Registry, impl Launcher>,
    (ids, start): (&[TrackId], Option<usize>),
    mode: AddMode,
    allow_online: bool,
    origin: Option<Origin>,
) -> Result<AudioOutcome, LibraryError> {
    let service = libraries.get()?;
    let player = audio.get()?;
    let mut read = Vec::new();
    let mut outcome = AudioOutcome::default();
    // The track at `start`, or the first read after it.
    let mut from = None;
    for (i, found) in service.playables(ids)?.into_iter().enumerate() {
        match found {
            Some(track) if track.skip == Some(Skip::Format) => outcome.left_out.push(track.id),
            Some(track) => {
                if start.is_some_and(|start| i >= start) {
                    from.get_or_insert(read.len());
                }
                read.push(track);
            }
            None => {}
        }
    }
    if read.is_empty() {
        if !outcome.left_out.is_empty() {
            // WMA, APE…: Windows' own player reads them.
            let files: Vec<TrackFile> = service
                .track_paths(ids)?
                .into_iter()
                .map(TrackFile::of)
                .collect();
            let played = env.play(&PlayerChoice::Default, &files, false, allow_online)?;
            outcome.online = played.online;
            outcome.left_out.clear();
            outcome.windows = Some(played);
        }
        return Ok(outcome);
    }
    let from = match (start, mode) {
        (None, AddMode::Play) => start_of(player, &read),
        _ => from.unwrap_or(0),
    };
    // Only the track that starts is asked about: the others of a list are
    // fetched from the cloud as their turn comes, as in any player.
    if !allow_online && matches!(mode, AddMode::Play | AddMode::Mix) {
        let first = TrackFile::of(read[from].path.to_string_lossy().into_owned());
        outcome.online = usize::from(first.online_only);
        if outcome.online > 0 {
            return Ok(outcome);
        }
    }
    let ids: Vec<TrackId> = read.iter().map(|t| t.id).collect();
    player.with(|engine| match mode {
        AddMode::Play => engine.play_from(ids, from, origin.map(Origin::bounded)),
        AddMode::Next => engine.enqueue(&ids, true),
        AddMode::Last => {
            let end = engine.queue().len();
            outcome.added = (end..)
                .zip(&ids)
                .map(|(position, &id)| QueueRow { position, id })
                .collect();
            engine.enqueue(&ids, false);
        }
        AddMode::Mix => engine.play_in_order(ids, from, origin.map(Origin::bounded)),
    });
    Ok(outcome)
}

/// Tracks close to the last one of the queue that ended, added and played.
fn go_on(libraries: &Libraries, audio: &Audio) -> Result<usize, LibraryError> {
    let player = audio.get()?;
    let Some(wanted) = player.read(Engine::after_the_end) else {
        return Ok(0);
    };
    // The whole library is read: never with the player held.
    let close = libraries
        .get()?
        .more_like(wanted.last, &wanted.queued, MIX_SIZE, false)?;
    player.with(|engine| engine.go_on(wanted.version, &close));
    Ok(close.len())
}

/// A row of the queue, by its place and the track the window shows there
/// (KAN-89): a second click on a row of a queue that changed meanwhile acts
/// on nothing, where it acted on the track moved there.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueueRow {
    position: usize,
    id: TrackId,
}

/// A button of the built-in player.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Control {
    Toggle,
    Next,
    Previous,
    /// « Lecture » (X, KAN-75): from the start while it plays.
    Play,
    /// « Stop » (V), and in a fade (Shift+V, KAN-75).
    Stop,
    FadeOut,
    /// « Arrêt après ce morceau » (Ctrl+V, KAN-75).
    StopAfter {
        on: bool,
    },
    Seek {
        ms: u64,
    },
    /// Back (below zero) or forward in the track (← and →, KAN-75).
    SeekBy {
        ms: i64,
    },
    /// As a `QueueRow`; the keys that jump by ten (KAN-75) name no track.
    Jump {
        position: usize,
        #[serde(default)]
        id: Option<TrackId>,
    },
    Remove {
        rows: Vec<QueueRow>,
    },
    /// « Retirer la suite » (KAN-175): the rows under this one.
    RemoveAfter {
        row: QueueRow,
    },
    /// These rows, together, before the one at `before`.
    Move {
        rows: Vec<QueueRow>,
        before: usize,
    },
    Clear,
    /// « Annuler » after `Clear`, or rows removed (KAN-176, KAN-175).
    Refill,
    Volume {
        volume: f32,
    },
    Mute {
        muted: bool,
    },
    Repeat {
        repeat: Repeat,
    },
    Shuffle {
        shuffle: bool,
    },
    /// Settings › Lecture › Volume égalisé (KAN-63).
    Leveling {
        leveling: Leveling,
    },
    /// Settings › Lecture › Fondu enchaîné (KAN-92).
    Crossfade {
        crossfade: Crossfade,
    },
    /// Settings › Lecture › Égaliseur (KAN-92).
    Equalizer {
        equalizer: Equalizer,
    },
    /// The sleep timer (KAN-92), none to turn it off.
    Sleep {
        sleep: Option<Sleep>,
    },
    /// Settings › Lecture › File sans fin (KAN-95).
    Endless {
        on: bool,
    },
    /// Settings › Lecture › Bouton « Précédent » (KAN-145).
    AlwaysPrevious {
        on: bool,
    },
}

/// Whether the queue still has `id` at `position`.
fn holds(engine: &Engine<Speakers, Arc<LibraryService>>, position: usize, id: TrackId) -> bool {
    engine.queue().get(position) == Some(&id)
}

/// The places of `rows`, those whose track moved since left out.
fn held(engine: &Engine<Speakers, Arc<LibraryService>>, rows: &[QueueRow]) -> Vec<usize> {
    rows.iter()
        .filter(|row| holds(engine, row.position, row.id))
        .map(|row| row.position)
        .collect()
}

fn control(engine: &mut Engine<Speakers, Arc<LibraryService>>, control: Control) {
    match control {
        Control::Toggle => engine.toggle(),
        Control::Next => engine.next(),
        Control::Previous => engine.previous(),
        Control::Play => engine.play_current(),
        Control::Stop => engine.stop(),
        Control::FadeOut => engine.fade_out(),
        Control::StopAfter { on } => engine.set_stop_after(on),
        Control::Seek { ms } => engine.seek(std::time::Duration::from_millis(ms)),
        Control::SeekBy { ms } => {
            engine.seek_by(ms > 0, std::time::Duration::from_millis(ms.unsigned_abs()));
        }
        Control::Jump { position, id } => {
            if id.is_none_or(|id| holds(engine, position, id)) {
                engine.jump(position);
            }
        }
        Control::Remove { rows } => engine.remove(&held(engine, &rows)),
        Control::RemoveAfter { row } => {
            if holds(engine, row.position, row.id) {
                engine.remove_after(row.position);
            }
        }
        Control::Move { rows, before } => {
            // All of them, or none: `before` was counted with them.
            let places = held(engine, &rows);
            if places.len() == rows.len() {
                engine.move_rows(&places, before);
            }
        }
        Control::Clear => engine.clear(),
        Control::Refill => engine.refill(),
        Control::Volume { volume } => engine.set_volume(volume),
        Control::Mute { muted } => engine.set_muted(muted),
        Control::Repeat { repeat } => engine.set_repeat(repeat),
        Control::Shuffle { shuffle } => engine.set_shuffle(shuffle),
        Control::Leveling { leveling } => engine.set_leveling(leveling),
        Control::Crossfade { crossfade } => engine.set_crossfade(crossfade),
        Control::Equalizer { equalizer } => engine.set_equalizer(equalizer),
        Control::Sleep { sleep } => engine.set_sleep(sleep),
        Control::Endless { on } => engine.set_endless(on),
        Control::AlwaysPrevious { on } => engine.set_always_previous(on),
    }
}

fn open_track_with(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
    id: TrackId,
) -> Result<(), LibraryError> {
    let path = libraries.get()?.track_paths(&[id])?.remove(0);
    env.open_with(&TrackFile::of(path))
}

fn try_player(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
) -> Result<String, LibraryError> {
    env.try_player(&libraries.get()?.player_choice()?)
}

/// The icon of the player `id` as a PNG; empty when Windows has none.
fn player_icon_of(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
    id: &str,
) -> Result<Vec<u8>, LibraryError> {
    let program = env
        .program_of(&libraries.get()?.player_choice()?, id)
        .ok_or(LibraryError::PlayerNotFound)?;
    Ok(player::icon_png(&program).unwrap_or_default())
}

/// Saves the statistics' summary as text where the user chooses (KAN-36);
/// false when the dialog is closed.
fn save_summary_text(dialogs: &impl Dialogs, text: &str) -> Result<bool, LibraryError> {
    summary::check_text(text, summary::MAX_TEXT_BYTES)?;
    let Some(path) = dialogs.save_text("Enregistrer le résumé", "Kanade - statistiques.txt")
    else {
        return Ok(false);
    };
    summary::write(&path, text.as_bytes())?;
    Ok(true)
}

/// Saves the list shown, the CSV the interface made (KAN-94); false when
/// the dialog is closed.
fn save_list(dialogs: &impl Dialogs, text: &str) -> Result<bool, LibraryError> {
    summary::check_text(text, summary::MAX_LIST_BYTES)?;
    let Some(path) = dialogs.save_csv("Exporter la liste", "Kanade - morceaux.csv") else {
        return Ok(false);
    };
    summary::write(&path, text.as_bytes())?;
    Ok(true)
}

/// Saves the summary's picture, the PNG the interface drew.
fn save_summary_image(dialogs: &impl Dialogs, png: &[u8]) -> Result<bool, LibraryError> {
    summary::check_image(png)?;
    let Some(path) = dialogs.save_png("Enregistrer l'image du résumé", "Kanade - statistiques.png")
    else {
        return Ok(false);
    };
    summary::write(&path, png)?;
    Ok(true)
}

/// Asks which folder of the library to leave out (KAN-43), the picker
/// opened in the library's own.
fn exclude_folder(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    id: LibraryId,
) -> Result<Option<Library>, LibraryError> {
    let service = libraries.get()?;
    let library = service.library(id)?;
    let title = format!("Dossier à exclure de « {} »", library.name);
    let Some(folder) = dialogs.pick_subfolder(&title, Path::new(&library.root)) else {
        return Ok(None);
    };
    service.exclude_folder(id, &folder).map(Some)
}

fn export_errors(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    id: LibraryId,
) -> Result<bool, LibraryError> {
    let service = libraries.get()?;
    let name = service.export_name(id)?;
    let Some(path) = dialogs.save_text("Exporter les erreurs du scan", &name) else {
        return Ok(false);
    };
    service.export_errors(id, &path)?;
    Ok(true)
}

/// What an export of the favourites and ratings did: saved, how many.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Exported {
    pub tracks: usize,
}

fn export_marks(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
) -> Result<Option<Exported>, LibraryError> {
    let service = libraries.get()?;
    let Some(path) = dialogs.json_file(
        "Exporter les favoris et les notes",
        Some("Kanade - favoris et notes.json"),
    ) else {
        return Ok(None);
    };
    let tracks = service.export_marks(&path)?;
    Ok(Some(Exported { tracks }))
}

fn import_marks(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
) -> Result<Option<Vec<Mark>>, LibraryError> {
    libraries.get()?;
    let Some(path) = dialogs.json_file("Importer des favoris et des notes", None) else {
        return Ok(None);
    };
    marks::read_file(&path).map(Some)
}

/// A backup of Kanade's data read (KAN-42), kept here until the user brings
/// it in or gives up: what it holds never goes to the interface and back.
#[derive(Default)]
pub struct StagedBackup(pub std::sync::Mutex<Option<Backup>>);

impl StagedBackup {
    fn slot(&self) -> std::sync::MutexGuard<'_, Option<Backup>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Whether a program a backup chose to play with is a player found on this
/// PC: only then is it chosen here.
fn player_found(env: &Environment<'_, impl Registry, impl Launcher>, path: &str) -> bool {
    env.program_of(&PlayerChoice::Builtin, &library_paths::compare_key(path))
        .is_some()
}

/// Saves everything the user made in a file the user picks, named after
/// the day of `now_ms`; none when the dialog is closed.
fn export_backup(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    now_ms: i64,
) -> Result<Option<Saved>, LibraryError> {
    let service = libraries.get()?;
    let name = format!("Kanade - sauvegarde {}.json", store::day(now_ms));
    let Some(path) = dialogs.json_file("Exporter les données de Kanade", Some(&name)) else {
        return Ok(None);
    };
    service
        .export_backup(&path, env!("CARGO_PKG_VERSION"))
        .map(Some)
}

/// Reads a backup the user picks and keeps it; what bringing in all of it
/// would do. None when the dialog is closed.
fn open_backup(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    env: &Environment<'_, impl Registry, impl Launcher>,
    staged: &StagedBackup,
) -> Result<Option<Preview>, LibraryError> {
    let service = libraries.get()?;
    let Some(path) = dialogs.json_file("Importer une sauvegarde de Kanade", None) else {
        return Ok(None);
    };
    let read = backup::read_file(&path)?;
    let preview = service.backup_preview(&read, Sections::ALL, &|p| player_found(env, p))?;
    *staged.slot() = Some(read);
    Ok(Some(preview))
}

/// What bringing in these parts of the backup read would do.
fn preview_backup(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
    staged: &StagedBackup,
    sections: Sections,
) -> Result<Preview, LibraryError> {
    let service = libraries.get()?;
    let slot = staged.slot();
    let read = slot.as_ref().ok_or(LibraryError::NoBackupRead)?;
    service.backup_preview(read, sections, &|p| player_found(env, p))
}

/// Brings in these parts of the backup read, all or nothing; the built-in
/// player takes its own settings (leveling, crossfade, equalizer…) through
/// `tune`. What was done.
fn import_backup<O: crate::audio::Output, L: crate::audio::Library>(
    libraries: &Libraries,
    env: &Environment<'_, impl Registry, impl Launcher>,
    staged: &StagedBackup,
    sections: Sections,
    tune: impl FnOnce(&dyn Fn(&mut Engine<O, L>)),
) -> Result<Preview, LibraryError> {
    let service = libraries.get()?;
    let read = staged.slot().take().ok_or(LibraryError::NoBackupRead)?;
    match service.import_backup(&read, sections, &|p| player_found(env, p)) {
        Ok(plan) => {
            if plan.leveling.is_some()
                || plan.crossfade.is_some()
                || plan.equalizer.is_some()
                || plan.endless.is_some()
                || plan.always_previous.is_some()
            {
                tune(&|engine| {
                    if let Some(leveling) = plan.leveling {
                        engine.set_leveling(leveling);
                    }
                    if let Some(crossfade) = plan.crossfade {
                        engine.set_crossfade(crossfade);
                    }
                    if let Some(equalizer) = plan.equalizer {
                        engine.set_equalizer(equalizer);
                    }
                    if let Some(endless) = plan.endless {
                        engine.set_endless(endless);
                    }
                    if let Some(on) = plan.always_previous {
                        engine.set_always_previous(on);
                    }
                });
            }
            Ok(plan.preview)
        }
        Err(e) => {
            // Not brought in: the user may try again.
            *staged.slot() = Some(read);
            Err(e)
        }
    }
}

fn export_playlist(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    id: PlaylistId,
    options: ExportOptions,
) -> Result<Option<Exported>, LibraryError> {
    let service = libraries.get()?;
    let name = lists::file_name(&service.playlist_name(id)?);
    let Some(path) = dialogs.playlist_file(
        "Exporter la liste de lecture",
        Some(&format!("{name}.m3u8")),
    ) else {
        return Ok(None);
    };
    let tracks = service.export_playlist(id, &path, options)?;
    Ok(Some(Exported { tracks }))
}

fn import_playlists(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
) -> Result<Option<Imported>, LibraryError> {
    libraries.get()?;
    let Some(path) = dialogs.playlist_file("Importer des listes de lecture", None) else {
        return Ok(None);
    };
    lists::read_import(&path).map(Some)
}

/// The cover the source gives (KAN-33); None when the dialog is closed.
fn cover_of(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    staged: &StagedCover,
    ids: &[TrackId],
    source: &CoverSource,
) -> Result<Option<Vec<u8>>, LibraryError> {
    let service = libraries.get()?;
    match source {
        CoverSource::File => {
            let Some(path) = dialogs.pick_image("Choisir une pochette") else {
                return Ok(None);
            };
            let bytes = covers::read_bounded(&path).ok_or(LibraryError::NotACover)?;
            covers::prepare(&bytes).map(Some)
        }
        CoverSource::Staged => staged.take().ok_or(LibraryError::NoStagedCover).map(Some),
        CoverSource::Picture { key } => service.cover_from(ids, key).map(Some),
        CoverSource::Online { release, image } => {
            let bytes = staged
                .online
                .picked(release, image, |p| p.bytes.clone())
                .ok_or(LibraryError::UnknownEdition)?;
            covers::prepare(&bytes).map(Some)
        }
    }
}

/// « Chercher en ligne… » of the cover window: the editions of the album
/// of `ids` that Cover Art Archive has images of, best first.
async fn online_covers(
    libraries: &Libraries,
    fetch: &impl Fetch,
    art: &StagedCoverArt,
    ids: &[TrackId],
) -> Result<Vec<EditionSummary>, LibraryError> {
    let editions = libraries.get()?.search_covers(fetch, ids).await?;
    art.found(&editions);
    Ok(editions)
}

/// The images of an edition the last search found.
async fn online_images(
    libraries: &Libraries,
    fetch: &impl Fetch,
    art: &StagedCoverArt,
    release: &str,
) -> Result<Vec<OnlineImage>, LibraryError> {
    art.edition(release)?;
    let images = libraries.get()?.online_images(fetch, release).await?;
    art.listed(release, images.clone());
    Ok(images)
}

/// The image the cover window shows large, then writes: downloaded once,
/// kept until another is picked.
async fn online_pick(
    libraries: &Libraries,
    fetch: &impl Fetch,
    art: &StagedCoverArt,
    release: &str,
    image: &str,
) -> Result<PickedImage, LibraryError> {
    let found = art.image(release, image)?;
    let bytes = libraries
        .get()?
        .online_image(fetch, release, &found, CoverSize::Large)
        .await?;
    let view =
        covers::thumbnail(&bytes, CoverSize::Large.pixels()).ok_or(LibraryError::NotACover)?;
    let (width, height) = album_covers::dimensions(&bytes);
    let picked = PickedImage {
        width,
        height,
        bytes: bytes.len(),
    };
    art.pick(Picked {
        release: release.to_owned(),
        image: image.to_owned(),
        bytes,
        view,
    });
    Ok(picked)
}

/// An image of an edition, made anew as a JPEG: small for the list, large
/// for the image picked.
async fn online_view(
    libraries: &Libraries,
    fetch: &impl Fetch,
    art: &StagedCoverArt,
    release: &str,
    image: &str,
    size: CoverSize,
) -> Result<Vec<u8>, LibraryError> {
    let found = art.image(release, image)?;
    if size == CoverSize::Large
        && let Some(view) = art.picked(release, image, |p| p.view.clone())
    {
        return Ok(view);
    }
    let bytes = libraries
        .get()?
        .online_image(fetch, release, &found, size)
        .await?;
    covers::thumbnail(&bytes, size.pixels()).ok_or(LibraryError::NotACover)
}

/// Whether every path dropped is an image: a cover, not a library.
fn all_images(paths: &[PathBuf]) -> bool {
    !paths.is_empty()
        && paths.iter().all(|path| {
            path.is_file()
                && path.extension().is_some_and(|e| {
                    ["jpg", "jpeg", "png", "webp"]
                        .iter()
                        .any(|image| e.eq_ignore_ascii_case(image))
                })
        })
}

/// An image dropped on the window, made into the cover the cover window
/// will use; the error when it is not one.
fn drop_cover(staged: &StagedCover, path: &Path) -> Option<LibraryError> {
    let made = covers::read_bounded(path)
        .ok_or(LibraryError::NotACover)
        .and_then(|bytes| covers::prepare(&bytes));
    match made {
        Ok(jpeg) => {
            staged.put(jpeg);
            None
        }
        Err(error) => Some(error),
    }
}

/// Folders dropped on the window, made libraries as the picker's are.
pub(crate) fn dropped(libraries: &Libraries, paths: &[PathBuf]) -> DropReport {
    match libraries.get() {
        Ok(service) => service.add_dropped(paths),
        Err(error) => DropReport::refused(paths, &error),
    }
}

#[tauri::command(async)]
pub fn libraries_list(libraries: State<'_, Libraries>) -> Result<Vec<LibraryView>, LibraryError> {
    libraries.get()?.list()
}

/// Asks for a folder and adds it as a library; `None` when the user closed
/// the picker.
#[tauri::command(async)]
pub fn library_add<R: Runtime>(
    window: WebviewWindow<R>,
    libraries: State<'_, Libraries>,
) -> Result<Option<Library>, LibraryError> {
    add(&libraries, &WindowDialogs(window))
}

#[tauri::command(async)]
pub fn library_rename(
    id: LibraryId,
    name: &str,
    libraries: State<'_, Libraries>,
) -> Result<Library, LibraryError> {
    libraries.get()?.rename(id, name)
}

/// Watches the library's folder, or stops (KAN-27).
#[tauri::command(async)]
pub fn library_set_watch(
    id: LibraryId,
    watch: bool,
    libraries: State<'_, Libraries>,
) -> Result<Library, LibraryError> {
    libraries.get()?.set_watch(id, watch)
}

#[tauri::command(async)]
pub fn library_remove(
    id: LibraryId,
    libraries: State<'_, Libraries>,
) -> Result<usize, LibraryError> {
    libraries.get()?.remove(id)
}

#[tauri::command(async)]
pub fn library_scan(
    id: LibraryId,
    read_online_only: bool,
    libraries: State<'_, Libraries>,
) -> Result<bool, LibraryError> {
    libraries.get()?.scan(id, read_online_only)
}

#[tauri::command(async)]
pub fn library_cancel_scan(
    id: LibraryId,
    libraries: State<'_, Libraries>,
) -> Result<(), LibraryError> {
    libraries.get()?.cancel_scan(id);
    Ok(())
}

/// The players installed, and the one chosen (KAN-45).
#[tauri::command(async)]
pub fn players_list(
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
) -> Result<Players, LibraryError> {
    players_of(&libraries, &windows_players(&playlists.0))
}

/// Chooses the player `id` among the ones found, Kanade's own for
/// `builtin`, Windows' own for none. Never a path: only an id the list gave.
#[tauri::command(async)]
pub fn player_set(
    id: Option<String>,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
) -> Result<Players, LibraryError> {
    set_player(&libraries, &windows_players(&playlists.0), id.as_deref())
}

/// Chooses a program in Windows' picker; none when it is closed.
#[tauri::command(async)]
pub fn player_pick<R: Runtime>(
    window: WebviewWindow<R>,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
) -> Result<Option<Players>, LibraryError> {
    pick_player(
        &libraries,
        &windows_players(&playlists.0),
        &WindowDialogs(window),
    )
}

/// Starts the player chosen, without a file; its name.
#[tauri::command(async)]
pub fn player_try(
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
) -> Result<String, LibraryError> {
    try_player(&libraries, &windows_players(&playlists.0))
}

/// The icon of a player, as a PNG (empty when Windows has none).
#[tauri::command(async)]
pub fn player_icon(
    id: String,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
) -> Result<tauri::ipc::Response, LibraryError> {
    let png = player_icon_of(&libraries, &windows_players(&playlists.0), &id)?;
    Ok(tauri::ipc::Response::new(png))
}

/// Plays the tracks with the player chosen, in this order, or adds them
/// to what it plays (`enqueue`). Files kept online only start nothing
/// unless `allowOnline`: the interface asks first.
#[tauri::command(async)]
pub fn tracks_play(
    ids: Vec<TrackId>,
    enqueue: bool,
    allow_online: bool,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
    audio: State<'_, Audio>,
) -> Result<Outcome, LibraryError> {
    audio.pause();
    play_tracks(
        &libraries,
        &windows_players(&playlists.0),
        &ids,
        enqueue,
        allow_online,
    )
}

/// Windows' « Ouvrir avec » box for a track, to choose a program once.
#[tauri::command(async)]
pub fn track_open_with(
    id: TrackId,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
    audio: State<'_, Audio>,
) -> Result<(), LibraryError> {
    audio.pause();
    open_track_with(&libraries, &windows_players(&playlists.0), id)
}

/// A mix started from `ids` (KAN-95), a track, an album's or an artist's:
/// one of them first, then the tracks close to them, the closest first.
/// The window plays them with the player chosen.
#[tauri::command(async)]
pub fn tracks_mix(
    ids: Vec<TrackId>,
    libraries: State<'_, Libraries>,
) -> Result<Vec<TrackId>, LibraryError> {
    libraries.get()?.mix(&ids)
}

/// Tracks to the built-in player (KAN-8): played from the one at `start`
/// instead of the queue, or added after the track playing, or at its end.
/// The ones in a format it does not read are left out; when none is read,
/// Windows' own player plays them. Played instead of the queue, `origin` says
/// which list they come from (KAN-96); tracks added keep the queue's.
#[tauri::command(async)]
#[expect(
    clippy::too_many_arguments,
    reason = "Tauri hands each state as an argument"
)]
pub fn audio_add(
    ids: Vec<TrackId>,
    start: Option<usize>,
    mode: AddMode,
    allow_online: bool,
    origin: Option<Origin>,
    libraries: State<'_, Libraries>,
    audio: State<'_, Audio>,
    playlists: State<'_, Playlists>,
) -> Result<AudioOutcome, LibraryError> {
    add_to_player(
        &libraries,
        &audio,
        &windows_players(&playlists.0),
        (&ids, start),
        mode,
        allow_online,
        origin,
    )
}

/// A button of the built-in player; its state after it.
#[tauri::command(async)]
pub fn audio_control(
    control: Control,
    audio: State<'_, Audio>,
) -> Result<PlayerState, LibraryError> {
    let command = control;
    Ok(audio.get()?.with(|engine| self::control(engine, command)))
}

/// « Continuer dans le même esprit » (KAN-95): tracks close to the last one
/// of the queue that ended are added to it, and played. How many: none when
/// the whole library is in the queue, or the queue no longer waits at its
/// end.
#[tauri::command(async)]
pub fn audio_continue(
    libraries: State<'_, Libraries>,
    audio: State<'_, Audio>,
) -> Result<usize, LibraryError> {
    go_on(&libraries, &audio)
}

/// The built-in player as it is: the window asks at its start, then hears
/// `player-state`.
#[tauri::command(async)]
pub fn audio_state(audio: State<'_, Audio>) -> Result<PlayerState, LibraryError> {
    Ok(audio.get()?.state())
}

/// The tracks of the built-in player's queue, `count` from `from`, in its
/// order: the window shows a part of a queue of 50,000 at a time.
#[tauri::command(async)]
pub fn audio_queue(
    from: usize,
    count: usize,
    libraries: State<'_, Libraries>,
    audio: State<'_, Audio>,
) -> Result<Vec<Playable>, LibraryError> {
    let ids = audio.get()?.read(|engine| {
        let queue = engine.queue();
        let from = from.min(queue.len());
        queue[from..from.saturating_add(count).min(queue.len())].to_vec()
    });
    libraries.get()?.queue_entries(&ids)
}

/// The ids of the built-in player's whole queue, in its order: « Enregistrer
/// comme liste » needs nothing else, and 50,000 tracks are not read for it
/// (KAN-87).
#[tauri::command(async)]
pub fn audio_queue_ids(audio: State<'_, Audio>) -> Result<Vec<TrackId>, LibraryError> {
    Ok(audio.get()?.read(|engine| engine.queue().to_vec()))
}

/// A track that plays next, and its place in the queue: a click on it goes
/// there (KAN-175).
#[derive(Debug, Serialize)]
pub struct Coming {
    position: usize,
    #[serde(flatten)]
    track: Playable,
}

/// The tracks that play after the current one, `count` at most, in the
/// order they play: shuffled, not the queue's (« Ensuite », KAN-71).
#[tauri::command(async)]
pub fn audio_coming(
    count: usize,
    libraries: State<'_, Libraries>,
    audio: State<'_, Audio>,
) -> Result<Vec<Coming>, LibraryError> {
    let (places, ids): (Vec<usize>, Vec<TrackId>) = audio
        .get()?
        .read(|engine| engine.coming(count))
        .into_iter()
        .unzip();
    let tracks = libraries.get()?.queue_entries(&ids)?;
    Ok(places
        .into_iter()
        .zip(tracks)
        .map(|(position, track)| Coming { position, track })
        .collect())
}

/// The window shows the waves behind the player's bar (`on`), or no longer
/// does: the sound is measured only while one does (KAN-79).
#[tauri::command]
// Tauri hands a command its arguments by value, the window included.
#[allow(clippy::needless_pass_by_value)]
pub fn audio_scope<R: Runtime>(on: bool, window: WebviewWindow<R>, scope: State<'_, SoundScope>) {
    scope.show(window.label(), on);
}

/// « Ouvrir des fichiers » (L, KAN-75): audio files chosen in Windows'
/// picker, played at once as files opened from the Explorer (KAN-74), the
/// window told by `files-opened`. False when the picker is closed.
#[tauri::command(async)]
pub fn files_open<R: Runtime>(window: WebviewWindow<R>) -> bool {
    open_files(window.app_handle(), &WindowDialogs(window.clone()))
}

/// Ctrl+Alt+L (KAN-75): the window to the front, and the picker over it.
pub fn open_files_from_key<R: Runtime>(app: &AppHandle<R>) {
    crate::window::to_front(app);
    if let Some(window) = app.get_webview_window("main") {
        open_files(app, &WindowDialogs(window));
    }
}

fn open_files<R: Runtime>(app: &AppHandle<R>, dialogs: &impl Dialogs) -> bool {
    let files = dialogs.pick_audio("Ouvrir des fichiers");
    let chosen = !files.is_empty();
    handed::opened(app, files);
    chosen
}

/// The global hotkeys (KAN-75): on or off, and those another program holds.
#[derive(Debug, Serialize)]
pub struct HotkeysState {
    pub on: bool,
    pub refused: Vec<Hotkey>,
}

#[tauri::command(async)]
pub fn hotkeys_get(
    libraries: State<'_, Libraries>,
    keys: State<'_, GlobalKeys>,
) -> Result<HotkeysState, LibraryError> {
    Ok(HotkeysState {
        on: libraries.get()?.global_keys()?,
        refused: keys.refused(),
    })
}

/// Turns the global hotkeys on or off (Réglages › Raccourcis clavier): kept, then
/// taken from Windows or given back.
#[tauri::command(async)]
pub fn hotkeys_set(
    on: bool,
    libraries: State<'_, Libraries>,
    keys: State<'_, GlobalKeys>,
) -> Result<HotkeysState, LibraryError> {
    libraries.get()?.save_global_keys(on)?;
    Ok(HotkeysState {
        on,
        refused: keys.set(on),
    })
}

/// The statistics' summary as text, saved where the user chooses; false
/// when the dialog is closed.
#[tauri::command(async)]
pub fn stats_save_text<R: Runtime>(
    text: String,
    window: WebviewWindow<R>,
) -> Result<bool, LibraryError> {
    save_summary_text(&WindowDialogs(window), &text)
}

/// The summary's picture, the PNG the interface drew, as the raw body of
/// the call; saved where the user chooses.
#[tauri::command(async)]
pub fn stats_save_image<R: Runtime>(
    window: WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<bool, LibraryError> {
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else {
        return Err(LibraryError::NotASummary);
    };
    save_summary_image(&WindowDialogs(window), png)
}

/// The list shown, as the CSV the interface made of it (KAN-94), saved
/// where the user chooses; false when the dialog is closed.
#[tauri::command(async)]
pub fn tracks_save_csv<R: Runtime>(
    text: String,
    window: WebviewWindow<R>,
) -> Result<bool, LibraryError> {
    save_list(&WindowDialogs(window), &text)
}

/// Asks which of its folders the library leaves out (KAN-43): its tracks
/// are hidden at once. `None` when the user closed the picker.
#[tauri::command(async)]
pub fn library_exclude_folder<R: Runtime>(
    id: LibraryId,
    window: WebviewWindow<R>,
    libraries: State<'_, Libraries>,
) -> Result<Option<Library>, LibraryError> {
    exclude_folder(&libraries, &WindowDialogs(window), id)
}

/// Lets back a folder the library leaves out, named as the library lists
/// it: only one of its own, never a new path.
#[tauri::command(async)]
pub fn library_include_folder(
    id: LibraryId,
    folder: String,
    libraries: State<'_, Libraries>,
) -> Result<Library, LibraryError> {
    libraries.get()?.include_folder(id, &folder)
}

/// The extensions the library leaves out, among the ones Kanade reads.
#[tauri::command(async)]
pub fn library_set_excluded_extensions(
    id: LibraryId,
    extensions: Vec<String>,
    libraries: State<'_, Libraries>,
) -> Result<Library, LibraryError> {
    libraries.get()?.set_excluded_extensions(id, extensions)
}

/// Leaves out the folder of a track, from the list's menu.
#[tauri::command(async)]
pub fn track_exclude_folder(
    id: TrackId,
    libraries: State<'_, Libraries>,
) -> Result<Library, LibraryError> {
    libraries.get()?.exclude_track_folder(id)
}

/// Asks where the library's folder now is; `None` when the user closed the
/// picker.
#[tauri::command(async)]
pub fn library_relocate<R: Runtime>(
    id: LibraryId,
    window: WebviewWindow<R>,
    libraries: State<'_, Libraries>,
) -> Result<Option<Library>, LibraryError> {
    relocate(&libraries, &WindowDialogs(window), id)
}

#[tauri::command(async)]
pub fn library_errors(
    id: LibraryId,
    libraries: State<'_, Libraries>,
) -> Result<ScanErrors, LibraryError> {
    libraries.get()?.errors(id)
}

/// Asks where to save the errors of the last scan, as text; `false` when
/// the user closed the dialog.
#[tauri::command(async)]
pub fn library_export_errors<R: Runtime>(
    id: LibraryId,
    window: WebviewWindow<R>,
    libraries: State<'_, Libraries>,
) -> Result<bool, LibraryError> {
    export_errors(&libraries, &WindowDialogs(window), id)
}

#[tauri::command(async)]
pub fn settings_get(libraries: State<'_, Libraries>) -> Result<Settings, LibraryError> {
    libraries.get()?.settings()
}

#[tauri::command(async)]
pub fn settings_set(
    settings: Settings,
    libraries: State<'_, Libraries>,
) -> Result<(), LibraryError> {
    libraries.get()?.save_settings(&settings)
}

/// Told to every window once tracks are marked (KAN-78): the mini player
/// and the main window each mark tracks, and each shows the other's marks.
const TRACKS_MARKED: &str = "tracks-marked";

/// The marks set, as `tracks_mark` received them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Marked {
    pub ids: Vec<TrackId>,
    pub favorite: Option<bool>,
    pub rating: Option<u8>,
}

/// Sets the favourite, the rating (0 to 5), or both, of these tracks
/// (KAN-32). By id; returns how many changed. Every window hears it
/// (`tracks-marked`).
#[tauri::command(async)]
pub fn tracks_mark<R: Runtime>(
    ids: Vec<TrackId>,
    favorite: Option<bool>,
    rating: Option<u8>,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
) -> Result<usize, LibraryError> {
    let changed = libraries.get()?.mark(&ids, favorite, rating)?;
    let _ = app.emit(
        TRACKS_MARKED,
        Marked {
            ids,
            favorite,
            rating,
        },
    );
    Ok(changed)
}

/// Whether track `id` is a favourite: the mini player shows it (KAN-78).
#[tauri::command(async)]
pub fn track_favorite(id: TrackId, libraries: State<'_, Libraries>) -> Result<bool, LibraryError> {
    libraries.get()?.is_favorite(id)
}

/// The listens of an imported file, found again by the interface
/// (KAN-48): each count of these tracks becomes the larger of the two.
/// By id; returns how many changed.
#[tauri::command(async)]
pub fn tracks_merge_counts(
    counts: Vec<Counts>,
    libraries: State<'_, Libraries>,
) -> Result<usize, LibraryError> {
    let counts = &counts[..counts.len().min(marks::MAX_ENTRIES)];
    libraries.get()?.merge_counts(counts)
}

/// The history of the listens and the time played per hour, for the
/// listening statistics (KAN-50).
#[tauri::command(async)]
pub fn listening_history(libraries: State<'_, Libraries>) -> Result<History, LibraryError> {
    libraries.get()?.listening_history()
}

/// How many favourites the list has, for the entry of their page (KAN-52).
#[tauri::command(async)]
pub fn favorites_count(libraries: State<'_, Libraries>) -> Result<u64, LibraryError> {
    libraries.get()?.favorite_count()
}

/// Saves the favourites and ratings in a file the user picks; none when
/// the dialog is closed.
#[tauri::command(async)]
pub fn marks_export(
    window: WebviewWindow,
    libraries: State<'_, Libraries>,
) -> Result<Option<Exported>, LibraryError> {
    export_marks(&libraries, &WindowDialogs(window))
}

/// Reads the favourites and ratings of a file the user picks (Kanade's,
/// or Ongaku's backup); the interface finds the tracks again. None when
/// the dialog is closed.
#[tauri::command(async)]
pub fn marks_import(
    window: WebviewWindow,
    libraries: State<'_, Libraries>,
) -> Result<Option<Vec<Mark>>, LibraryError> {
    import_marks(&libraries, &WindowDialogs(window))
}

/// Saves everything the user made in Kanade (KAN-42) in a file the user
/// picks; none when the dialog is closed.
#[tauri::command(async)]
pub fn backup_export(
    window: WebviewWindow,
    libraries: State<'_, Libraries>,
) -> Result<Option<Saved>, LibraryError> {
    export_backup(&libraries, &WindowDialogs(window), store::now_ms())
}

/// Reads a backup the user picks, kept on this side; what bringing in all
/// of it would do. None when the dialog is closed.
#[tauri::command(async)]
pub fn backup_open(
    window: WebviewWindow,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
    staged: State<'_, StagedBackup>,
) -> Result<Option<Preview>, LibraryError> {
    open_backup(
        &libraries,
        &WindowDialogs(window),
        &windows_players(&playlists.0),
        &staged,
    )
}

/// What bringing in these parts of the backup read would do.
#[tauri::command(async)]
pub fn backup_preview(
    sections: Sections,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
    staged: State<'_, StagedBackup>,
) -> Result<Preview, LibraryError> {
    preview_backup(
        &libraries,
        &windows_players(&playlists.0),
        &staged,
        sections,
    )
}

/// Brings in these parts of the backup read, all or nothing.
#[tauri::command(async)]
pub fn backup_import(
    sections: Sections,
    libraries: State<'_, Libraries>,
    playlists: State<'_, Playlists>,
    staged: State<'_, StagedBackup>,
    audio: State<'_, Audio>,
) -> Result<Preview, LibraryError> {
    import_backup(
        &libraries,
        &windows_players(&playlists.0),
        &staged,
        sections,
        |tune| {
            if let Ok(playback) = audio.get() {
                playback.with(|engine| tune(engine));
            }
        },
    )
}

/// The backup read is let go: the user closed its preview.
#[tauri::command(async)]
pub fn backup_close(staged: State<'_, StagedBackup>) {
    staged.slot().take();
}

/// Every playlist and folder of playlists (KAN-31).
#[tauri::command(async)]
pub fn playlists_get(libraries: State<'_, Libraries>) -> Result<lists::Playlists, LibraryError> {
    libraries.get()?.playlists()
}

/// What `rule` would hold now (KAN-57): the editor of a playlist by rule
/// says it as the rule is written.
#[tauri::command(async)]
pub fn playlist_rule_preview(
    rule: Rule,
    libraries: State<'_, Libraries>,
) -> Result<RulePreview, LibraryError> {
    libraries.get()?.rule_preview(&rule)
}

/// Changes the playlists, all or nothing; answers with them all.
#[tauri::command(async)]
pub fn playlists_edit(
    edit: PlaylistEdit,
    libraries: State<'_, Libraries>,
    folder: State<'_, PlaylistFolder>,
) -> Result<EditOutcome, LibraryError> {
    let outcome = libraries.get()?.edit_playlists(edit)?;
    if let Some(keeper) = &folder.0 {
        keeper.edited();
    }
    Ok(outcome)
}

/// Told when the folder of playlists kept up to date changes (KAN-57):
/// written again, a conflict, gone.
pub const PLAYLIST_FOLDER: &str = "playlist-folder";

/// The folder of playlists kept up to date (KAN-57); absent when the
/// database did not open.
pub struct PlaylistFolder(pub Option<Keeper>);

impl PlaylistFolder {
    fn get(&self) -> Result<&Keeper, LibraryError> {
        self.0.as_ref().ok_or_else(|| LibraryError::Database {
            message: "the database is not open".to_owned(),
        })
    }
}

/// Where the folder of playlists kept up to date stands.
#[tauri::command(async)]
pub fn playlist_folder_get(folder: State<'_, PlaylistFolder>) -> Result<FolderState, LibraryError> {
    Ok(folder.get()?.state())
}

/// The folder to keep the playlists in, chosen in Windows' dialog; None
/// when it is closed.
fn choose_playlist_folder(
    dialogs: &impl Dialogs,
    folder: &PlaylistFolder,
) -> Result<Option<FolderState>, LibraryError> {
    let keeper = folder.get()?;
    let Some(picked) = dialogs.pick_folder("Garder les listes de lecture dans…") else {
        return Ok(None);
    };
    let picked = library_paths::normalize_root(&picked).unwrap_or(picked);
    keeper.set_folder(Some(picked)).map(Some).map_err(io_error)
}

#[tauri::command(async)]
pub fn playlist_folder_pick<R: Runtime>(
    window: WebviewWindow<R>,
    folder: State<'_, PlaylistFolder>,
) -> Result<Option<FolderState>, LibraryError> {
    choose_playlist_folder(&WindowDialogs(window), &folder)
}

/// No folder kept any more: its files stay as they are.
#[tauri::command(async)]
pub fn playlist_folder_clear(
    folder: State<'_, PlaylistFolder>,
) -> Result<FolderState, LibraryError> {
    folder.get()?.set_folder(None).map_err(io_error)
}

fn io_error(e: std::io::Error) -> LibraryError {
    LibraryError::Io {
        message: e.to_string(),
    }
}

/// Writes a playlist to a M3U file the user picks; None when the dialog is
/// closed.
#[tauri::command(async)]
pub fn playlist_export(
    window: WebviewWindow,
    id: PlaylistId,
    options: ExportOptions,
    libraries: State<'_, Libraries>,
) -> Result<Option<Exported>, LibraryError> {
    export_playlist(&libraries, &WindowDialogs(window), id, options)
}

/// Reads a file the user picks to import playlists from (M3U, or Ongaku's
/// backup); the interface finds the tracks, then makes the playlists. None
/// when the dialog is closed.
#[tauri::command(async)]
pub fn playlist_import(
    window: WebviewWindow,
    libraries: State<'_, Libraries>,
) -> Result<Option<Imported>, LibraryError> {
    import_playlists(&libraries, &WindowDialogs(window))
}

/// Every picture of the tracks of `ids` (an album), and their folder's
/// image (KAN-33).
#[tauri::command(async)]
pub fn cover_pictures(
    ids: Vec<TrackId>,
    libraries: State<'_, Libraries>,
) -> Result<AlbumPictures, LibraryError> {
    libraries.get()?.cover_pictures(&ids)
}

/// One picture of the tracks of `ids` (`folder`: their folder's image),
/// as a JPEG thumbnail; empty when none.
#[tauri::command(async)]
pub fn cover_picture(
    ids: Vec<TrackId>,
    key: String,
    size: CoverSize,
    libraries: State<'_, Libraries>,
) -> Result<tauri::ipc::Response, LibraryError> {
    let jpeg = libraries.get()?.cover_picture(&ids, &key, size)?;
    Ok(tauri::ipc::Response::new(jpeg))
}

/// A pasted image, as the raw body of the call, made into the cover the
/// next `cover_set` from `staged` uses. Refused when it does not decode.
#[tauri::command(async)]
pub fn cover_stage(
    request: tauri::ipc::Request<'_>,
    staged: State<'_, StagedCover>,
) -> Result<(), LibraryError> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(LibraryError::NotACover);
    };
    staged.put(covers::prepare(bytes)?);
    Ok(())
}

/// Writes a cover into the files of `ids`; None when the dialog was closed.
/// Its progress comes as `covers-progress`.
#[tauri::command(async)]
pub fn cover_set<R: Runtime>(
    window: WebviewWindow<R>,
    ids: Vec<TrackId>,
    source: CoverSource,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
    journal: State<'_, CoverJournal>,
    staged: State<'_, StagedCover>,
) -> Result<Option<TagReport>, LibraryError> {
    let Some(jpeg) = cover_of(&libraries, &WindowDialogs(window), &staged, &ids, &source)? else {
        return Ok(None);
    };
    libraries
        .get()?
        .write_cover(&ids, jpeg, &journal.0, |progress| {
            let _ = app.emit(COVERS_PROGRESS, progress);
        })
        .map(Some)
}

/// The tracks' cover written as `cover.jpg` into their folders that have
/// none.
#[tauri::command(async)]
pub fn cover_extract(
    ids: Vec<TrackId>,
    libraries: State<'_, Libraries>,
) -> Result<ExtractReport, LibraryError> {
    libraries.get()?.extract_cover(&ids)
}

/// The last change of covers undone.
#[tauri::command(async)]
pub fn cover_undo<R: Runtime>(
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
    journal: State<'_, CoverJournal>,
) -> Result<TagReport, LibraryError> {
    libraries.get()?.undo_cover(&journal.0, |progress| {
        let _ = app.emit(COVERS_PROGRESS, progress);
    })
}

/// The change of covers the next undo would undo, if any.
#[tauri::command(async)]
pub fn cover_last(
    libraries: State<'_, Libraries>,
    journal: State<'_, CoverJournal>,
) -> Result<Option<CoverChange>, LibraryError> {
    Ok(libraries.get()?.last_cover_change(&journal.0))
}

/// Stops the change of covers running after the file it is on.
#[tauri::command(async)]
pub fn cover_cancel(libraries: State<'_, Libraries>) -> Result<(), LibraryError> {
    libraries.get()?.cancel_cover();
    Ok(())
}

/// What making the covers of the tracks of `ids` lighter would do
/// (KAN-58): pictures made smaller or taken out, and the room won. A newer
/// estimate stops this one, which then gives None; its progress comes as
/// `cover-lighten-progress`.
#[tauri::command(async)]
pub fn cover_lighten_preview<R: Runtime>(
    ids: Vec<TrackId>,
    options: LightenOptions,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
    lightening: State<'_, Lightening>,
) -> Result<Option<LightenPreview>, LibraryError> {
    let run = lightening.begin();
    libraries.get()?.lighten_preview(
        &ids,
        options,
        &lightening,
        || !lightening.current(run),
        |progress| {
            if lightening.current(run) {
                let _ = app.emit(LIGHTEN_PROGRESS, progress);
            }
        },
    )
}

/// The estimate of lighter covers stopped: the window closed.
#[tauri::command]
pub fn cover_lighten_stop(lightening: State<'_, Lightening>) {
    lightening.stop();
}

/// Makes the covers of the files of `ids` lighter, as the estimate said;
/// undone by `cover_undo`. Its progress comes as `covers-progress`, and
/// `cover_cancel` stops it after the file it is on.
#[tauri::command(async)]
pub fn cover_lighten<R: Runtime>(
    ids: Vec<TrackId>,
    options: LightenOptions,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
    lightening: State<'_, Lightening>,
    journal: State<'_, CoverJournal>,
) -> Result<LightenReport, LibraryError> {
    lightening.stop();
    libraries
        .get()?
        .lighten_covers(&ids, options, &lightening, &journal.0, |progress| {
            let _ = app.emit(COVERS_PROGRESS, progress);
        })
}

/// Where the sending of the listens to ListenBrainz is (KAN-95).
#[tauri::command(async)]
pub fn listenbrainz_get(listenbrainz: State<'_, ListenBrainz>) -> Result<Sending, LibraryError> {
    listenbrainz.get()?.state()
}

/// The user gives the token of their ListenBrainz account: checked there,
/// then kept by Windows' credential manager, never given back to the
/// interface. The listens go from now on.
#[tauri::command]
pub async fn listenbrainz_connect(
    token: String,
    listenbrainz: State<'_, ListenBrainz>,
    web: State<'_, Web>,
) -> Result<Sending, LibraryError> {
    listenbrainz.get()?.connect(web.inner(), &token).await
}

/// What the buttons of Réglages › ListenBrainz do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum SendingControl {
    On,
    Off,
    /// The listens kept here go too.
    History,
    /// What went wrong is tried again now.
    Again,
    /// The token forgotten.
    Disconnect,
}

#[tauri::command(async)]
pub fn listenbrainz_control(
    control: SendingControl,
    listenbrainz: State<'_, ListenBrainz>,
) -> Result<Sending, LibraryError> {
    let sender = listenbrainz.get()?;
    match control {
        SendingControl::On => sender.turn(true),
        SendingControl::Off => sender.turn(false),
        SendingControl::History => sender.send_history(),
        SendingControl::Again => sender.again(),
        SendingControl::Disconnect => sender.disconnect(),
    }
}

/// « Chercher en ligne… » of the cover window (KAN-69): the editions of the
/// album of `ids` that Cover Art Archive has images of, best first. Refused
/// while the search online is off: nothing leaves the PC until the user
/// turns it on.
#[tauri::command]
pub async fn cover_online_search(
    ids: Vec<TrackId>,
    libraries: State<'_, Libraries>,
    web: State<'_, Web>,
    staged: State<'_, StagedCover>,
) -> Result<Vec<EditionSummary>, LibraryError> {
    online_covers(&libraries, web.inner(), &staged.online, &ids).await
}

/// The images Cover Art Archive has of `release`, an edition of the last
/// search: the front cover first.
#[tauri::command]
pub async fn cover_online_images(
    release: String,
    libraries: State<'_, Libraries>,
    web: State<'_, Web>,
    staged: State<'_, StagedCover>,
) -> Result<Vec<OnlineImage>, LibraryError> {
    online_images(&libraries, web.inner(), &staged.online, &release).await
}

/// Downloads `image` of `release` as a cover: its size and weight, and its
/// bytes kept for `cover_set`.
#[tauri::command]
pub async fn cover_online_pick(
    release: String,
    image: String,
    libraries: State<'_, Libraries>,
    web: State<'_, Web>,
    staged: State<'_, StagedCover>,
) -> Result<PickedImage, LibraryError> {
    online_pick(&libraries, web.inner(), &staged.online, &release, &image).await
}

/// `image` of `release` as a JPEG made anew: small for the list, large for
/// the image picked.
#[tauri::command]
pub async fn cover_online_view(
    release: String,
    image: String,
    size: CoverSize,
    libraries: State<'_, Libraries>,
    web: State<'_, Web>,
    staged: State<'_, StagedCover>,
) -> Result<tauri::ipc::Response, LibraryError> {
    let jpeg = online_view(
        &libraries,
        web.inner(),
        &staged.online,
        &release,
        &image,
        size,
    )
    .await?;
    Ok(tauri::ipc::Response::new(jpeg))
}

/// The duplicates the index knows (KAN-9): the same file, the same sound.
#[tauri::command(async)]
pub fn duplicates_find(libraries: State<'_, Libraries>) -> Result<Duplicates, LibraryError> {
    libraries.get()?.find_duplicates()
}

/// Sends the duplicates let go to Windows' recycle bin, their marks and
/// playlists to the track kept.
#[tauri::command(async)]
pub fn duplicates_trash(
    groups: Vec<LetGo>,
    libraries: State<'_, Libraries>,
) -> Result<TrashReport, LibraryError> {
    libraries.get()?.trash_duplicates(&groups, &RecycleBin)
}

/// The last sending to the bin, if it can still be undone.
#[tauri::command(async)]
pub fn duplicates_last(
    libraries: State<'_, Libraries>,
) -> Result<Option<TrashChange>, LibraryError> {
    libraries.get()?.last_trash()
}

/// Puts back the files of the last sending to the bin.
#[tauri::command(async)]
pub fn duplicates_undo(libraries: State<'_, Libraries>) -> Result<RestoreReport, LibraryError> {
    libraries.get()?.undo_trash(&RecycleBin)
}

/// Windows' recycle bin, by the `trash` crate.
struct RecycleBin;

impl Bin for RecycleBin {
    fn delete(&self, path: &Path) -> std::io::Result<()> {
        trash::delete(path).map_err(std::io::Error::other)
    }

    fn restore(&self, paths: &[PathBuf], since_ms: i64) -> std::io::Result<Vec<PathBuf>> {
        let items = trash::os_limited::list().map_err(std::io::Error::other)?;
        let since = since_ms / 1000;
        let mut chosen = Vec::new();
        let mut back = Vec::new();
        for path in paths {
            let key = library_paths::compare_key(&path.to_string_lossy());
            // The last one sent from there, unless its place is taken.
            let found = items
                .iter()
                .filter(|item| {
                    item.time_deleted >= since
                        && library_paths::compare_key(&item.original_path().to_string_lossy())
                            == key
                })
                .max_by_key(|item| item.time_deleted);
            if let Some(item) = found
                && !path.exists()
            {
                chosen.push(item.clone());
                back.push(path.clone());
            }
        }
        if !chosen.is_empty() {
            trash::os_limited::restore_all(chosen).map_err(std::io::Error::other)?;
        }
        Ok(back)
    }
}

/// Sends files Kanade could not read to the recycle bin (KAN-102). The last
/// sending is the one of `duplicates_last` and `duplicates_undo`.
#[tauri::command(async)]
pub fn unreadable_trash(
    ids: Vec<TrackId>,
    libraries: State<'_, Libraries>,
) -> Result<TrashReport, LibraryError> {
    libraries.get()?.trash_unreadable(&ids, &RecycleBin)
}

/// Sends the files of these tracks to the recycle bin (KAN-94): they leave
/// the lists and the playlists, until `duplicates_undo`.
#[tauri::command(async)]
pub fn tracks_trash(
    ids: Vec<TrackId>,
    libraries: State<'_, Libraries>,
) -> Result<TrashReport, LibraryError> {
    libraries.get()?.trash_tracks(&ids, &RecycleBin)
}

/// The health reports the user chose to ignore (KAN-28).
#[tauri::command(async)]
pub fn health_ignored_get(libraries: State<'_, Libraries>) -> Result<Vec<String>, LibraryError> {
    libraries.get()?.health_ignored()
}

/// Keeps the reports ignored, made safe; returns what was kept.
#[tauri::command(async)]
pub fn health_ignored_set(
    ignored: Vec<String>,
    libraries: State<'_, Libraries>,
) -> Result<Vec<String>, LibraryError> {
    libraries.get()?.save_health_ignored(ignored)
}

/// What the health checks of KAN-47 need beyond the list's rows: covers,
/// blocks of tags, track totals, and the files the last tidying's template
/// would move. From the index only.
#[tauri::command(async)]
pub fn health_details(libraries: State<'_, Libraries>) -> Result<HealthDetails, LibraryError> {
    libraries.get()?.health_details()
}

/// Of these tracks (one per album without a cover in its tags), those
/// whose folder holds no cover image either. By id: no path comes in.
#[tauri::command(async)]
pub fn tracks_without_folder_cover(
    ids: Vec<TrackId>,
    libraries: State<'_, Libraries>,
) -> Result<Vec<TrackId>, LibraryError> {
    libraries.get()?.without_folder_cover(&ids)
}

/// How Kanade looks: the Appearance page (`library/appearance.rs`).
#[tauri::command(async)]
pub fn appearance_get(libraries: State<'_, Libraries>) -> Result<Appearance, LibraryError> {
    libraries.get()?.appearance()
}

/// Keeps the appearance, made safe; returns what was kept.
#[tauri::command(async)]
pub fn appearance_set(
    appearance: Appearance,
    libraries: State<'_, Libraries>,
) -> Result<Appearance, LibraryError> {
    libraries.get()?.save_appearance(appearance)
}

/// The background image, as JPEG bytes: none (empty) without one.
#[tauri::command(async)]
pub fn background_get(
    background: State<'_, Background>,
) -> Result<tauri::ipc::Response, LibraryError> {
    Ok(tauri::ipc::Response::new(background::read(
        background.path()?,
    )?))
}

/// A new background image: the JPEG the interface made from the picked one,
/// as the raw body of the call. Never a path.
#[tauri::command(async)]
pub fn background_set(
    request: tauri::ipc::Request<'_>,
    background: State<'_, Background>,
) -> Result<(), LibraryError> {
    let tauri::ipc::InvokeBody::Raw(jpeg) = request.body() else {
        return Err(LibraryError::NotAnImage);
    };
    background::write(background.path()?, jpeg)
}

#[tauri::command(async)]
pub fn background_clear(background: State<'_, Background>) -> Result<(), LibraryError> {
    background::clear(background.path()?)
}

/// Before an update installs: Kanade's taskbar pins given the icon of its
/// exe, as the update removes the one they had (KAN-68), then a copy of the
/// database. Without a database there is nothing to copy, and the update
/// goes on: it may well be the fix (a database written by a newer Kanade is
/// left as it was).
fn backup(libraries: &Libraries, pins: &Pins) -> Result<(), LibraryError> {
    // Waited for: the old icon must not go first.
    if let Some(repair) = pins.0.clone().and_then(crate::pins::repair) {
        let _ = repair.join();
    }
    if let Some(service) = &libraries.0 {
        service.backup_before_update()?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn backup_before_update(
    libraries: State<'_, Libraries>,
    pins: State<'_, Pins>,
) -> Result<(), LibraryError> {
    backup(&libraries, &pins)
}

/// The update is here, and its installer about to start, which closes
/// Kanade (KAN-133): the version it goes to, kept for the next launch.
#[tauri::command(async)]
pub fn update_installing(
    version: String,
    libraries: State<'_, Libraries>,
) -> Result<(), LibraryError> {
    libraries
        .get()?
        .save_updating(env!("CARGO_PKG_VERSION"), &version)
}

/// The version of an update that did not install, when Kanade still runs
/// the one it left; told once.
#[tauri::command(async)]
pub fn update_unfinished(libraries: State<'_, Libraries>) -> Result<Option<String>, LibraryError> {
    libraries
        .get()?
        .take_unfinished_update(env!("CARGO_PKG_VERSION"))
}

/// The cover of a track, for the albums: JPEG bytes, none (empty) when
/// neither its tags nor its folder hold one. By the track's id: the
/// interface never sees the image's path nor the original image.
#[tauri::command(async)]
pub fn track_cover(
    id: TrackId,
    size: CoverSize,
    libraries: State<'_, Libraries>,
    covers: State<'_, Covers>,
) -> Result<tauri::ipc::Response, LibraryError> {
    let jpeg = libraries.get()?.cover(id, size, &covers.0)?;
    Ok(tauri::ipc::Response::new(jpeg))
}

/// Writes the tag editor's fields into the files of `ids` (KAN-7), an
/// empty value removing its field; the report once every file is done.
/// Its progress comes as `tags-progress`.
#[tauri::command(async)]
pub fn tags_write<R: Runtime>(
    ids: Vec<TrackId>,
    fields: BTreeMap<TagField, String>,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
) -> Result<TagReport, LibraryError> {
    let edit = TagEdit::from_input(fields)?;
    libraries.get()?.write_tags(&ids, &edit, |progress| {
        let _ = app.emit(TAGS_PROGRESS, progress);
    })
}

/// One file's own fields, for `tags_write_each`.
#[derive(Debug, Deserialize)]
pub struct FileFields {
    id: TrackId,
    fields: BTreeMap<TagField, String>,
}

/// Writes each file's own fields (KAN-53: the editor's tools number the
/// tracks, fill them from their files' names, set their case…), every
/// value checked as `tags_write` checks it before any file is written. One
/// change, undone by `tags_undo`; its progress is `tags-progress`.
#[tauri::command(async)]
pub fn tags_write_each<R: Runtime>(
    files: Vec<FileFields>,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
) -> Result<TagReport, LibraryError> {
    let edits = files
        .into_iter()
        .map(|file| Ok((file.id, TagEdit::from_input(file.fields)?)))
        .collect::<Result<Vec<_>, LibraryError>>()?;
    libraries.get()?.write_tags_each(&edits, |progress| {
        let _ = app.emit(TAGS_PROGRESS, progress);
    })
}

/// « Écrire les notes dans les fichiers… » (KAN-49): the ratings Kanade
/// holds written into the files of `ids`, or of every rated track when
/// none are given. Undone by `tags_undo`; its progress is `tags-progress`.
#[tauri::command(async)]
pub fn tags_write_ratings<R: Runtime>(
    ids: Option<Vec<TrackId>>,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
) -> Result<TagReport, LibraryError> {
    libraries.get()?.write_ratings(ids.as_deref(), |progress| {
        let _ = app.emit(TAGS_PROGRESS, progress);
    })
}

/// « Annuler la dernière modification »: the last change of tags undone, or
/// `change`, an older one, from the history (KAN-54). Wherever it is asked
/// from, the lists read the tracks again.
#[tauri::command(async)]
pub fn tags_undo<R: Runtime>(
    change: Option<i64>,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
) -> Result<TagReport, LibraryError> {
    let report = libraries.get()?.undo_tag_change(change, |progress| {
        let _ = app.emit(TAGS_PROGRESS, progress);
    })?;
    if report.written > 0 {
        let _ = app.emit(LIBRARIES_CHANGED, ());
    }
    Ok(report)
}

/// The history of the changes of tags, the last one first (KAN-54).
#[tauri::command(async)]
pub fn tags_history(libraries: State<'_, Libraries>) -> Result<Vec<PastChange>, LibraryError> {
    libraries.get()?.tag_history()
}

/// The files `change` wrote, a page from the `from`th: their values before
/// and after.
#[tauri::command(async)]
pub fn tags_change_files(
    change: i64,
    from: Option<usize>,
    libraries: State<'_, Libraries>,
) -> Result<PastFiles, LibraryError> {
    libraries.get()?.tag_change_files(change, from.unwrap_or(0))
}

/// Stops the change of tags running after the file it is writing.
#[tauri::command(async)]
pub fn tags_cancel(libraries: State<'_, Libraries>) -> Result<(), LibraryError> {
    libraries.get()?.cancel_tags();
    Ok(())
}

/// The change the next undo would undo, if any.
#[tauri::command(async)]
pub fn tags_last_change(
    libraries: State<'_, Libraries>,
) -> Result<Option<TagChange>, LibraryError> {
    libraries.get()?.last_tag_change()
}

/// The editions found by the last search of tags online (KAN-30), kept
/// here until the next one: the interface names one by its identifier and
/// never sends a value to write.
#[derive(Default)]
pub struct StagedLookup(pub std::sync::Mutex<Option<Lookup>>);

impl StagedLookup {
    fn slot(&self) -> std::sync::MutexGuard<'_, Option<Lookup>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn lookup(&self) -> Result<Lookup, LibraryError> {
        self.slot().clone().ok_or(LibraryError::UnknownEdition)
    }
}

/// « Chercher les tags en ligne… » (KAN-30): the editions MusicBrainz knows
/// of the album of `ids`, best first. Refused while the setting is off:
/// nothing leaves the PC until the user turns it on.
#[tauri::command]
pub async fn musicbrainz_search(
    ids: Vec<TrackId>,
    libraries: State<'_, Libraries>,
    web: State<'_, Web>,
    staged: State<'_, StagedLookup>,
) -> Result<Vec<EditionSummary>, LibraryError> {
    let (lookup, editions) = libraries.get()?.search_online(web.inner(), &ids).await?;
    *staged.slot() = Some(lookup);
    Ok(editions)
}

/// Each file of the last search, as it is and as `release` would leave it.
#[tauri::command(async)]
pub fn musicbrainz_preview(
    release: String,
    libraries: State<'_, Libraries>,
    staged: State<'_, StagedLookup>,
) -> Result<Vec<PreviewRow>, LibraryError> {
    libraries.get()?.preview_online(&staged.lookup()?, &release)
}

/// Writes `release`'s `fields`, with MusicBrainz's identifiers, into the
/// files it has a track for: a change of tags, undone by `tags_undo`, its
/// progress as `tags-progress`.
#[tauri::command(async)]
pub fn musicbrainz_write<R: Runtime>(
    release: String,
    fields: Vec<TagField>,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
    staged: State<'_, StagedLookup>,
) -> Result<TagReport, LibraryError> {
    libraries
        .get()?
        .write_online(&staged.lookup()?, &release, &fields, |progress| {
            let _ = app.emit(TAGS_PROGRESS, progress);
        })
}

/// What the tidying needs to open (KAN-29): the template last used, the
/// ones offered, and the tidying an undo would undo.
#[tauri::command(async)]
pub fn tidy_state(libraries: State<'_, Libraries>) -> Result<TidyState, LibraryError> {
    libraries.get()?.tidy_state()
}

/// What tidying the files of `ids` with `template` would do: their new
/// paths, and why some stay. Nothing is moved.
#[tauri::command(async)]
pub fn tidy_preview(
    ids: Vec<TrackId>,
    template: String,
    libraries: State<'_, Libraries>,
) -> Result<TidyPreview, LibraryError> {
    libraries.get()?.tidy_preview(&ids, &template)
}

/// Refused when `folder` is a library's, or holds one: its files would
/// come back as duplicates.
fn outside_libraries(libraries: &Libraries, folder: &Path) -> Result<(), LibraryError> {
    let text = folder.to_string_lossy();
    for view in libraries.get()?.list()? {
        let root = &view.library.root;
        if library_paths::is_under(&text, root) || library_paths::is_under(root, &text) {
            return Err(LibraryError::SendIntoLibrary {
                name: view.library.name,
            });
        }
    }
    Ok(())
}

/// The folder to send music to, chosen in Windows' dialog; None when it is
/// closed. A library's folder, or one holding a library, is refused.
fn choose_send_folder(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    chosen: &SendFolder,
) -> Result<Option<SendTarget>, LibraryError> {
    let Some(picked) = dialogs.pick_folder("Envoyer la musique vers…") else {
        return Ok(None);
    };
    // The form the libraries' folders are kept in (real case, long names),
    // to compare them: a short name (RUNNER~1) would not match.
    let folder = library_paths::normalize_root(&picked).unwrap_or(picked);
    outside_libraries(libraries, &folder)?;
    chosen.set(folder.clone());
    Ok(Some(SendTarget {
        free: fs4::available_space(library_paths::for_io(&folder)).ok(),
        folder: folder.to_string_lossy().into_owned(),
    }))
}

#[tauri::command(async)]
pub fn send_folder<R: Runtime>(
    window: WebviewWindow<R>,
    libraries: State<'_, Libraries>,
    chosen: State<'_, SendFolder>,
) -> Result<Option<SendTarget>, LibraryError> {
    choose_send_folder(&libraries, &WindowDialogs(window), &chosen)
}

#[tauri::command(async)]
pub fn send_state(libraries: State<'_, Libraries>) -> Result<SendState, LibraryError> {
    Ok(SendState {
        template: libraries.get()?.send_template()?,
        templates: crate::library::naming::TEMPLATES
            .iter()
            .map(|t| (*t).to_owned())
            .collect(),
    })
}

/// What sending `request` to the folder chosen would do.
#[tauri::command(async)]
pub fn send_preview(
    request: SendRequest,
    libraries: State<'_, Libraries>,
    chosen: State<'_, SendFolder>,
) -> Result<SendPreview, LibraryError> {
    libraries.get()?.send_preview(&request, &chosen.get()?)
}

/// Sends `request` to the folder chosen; its progress comes as
/// `send-progress`.
#[tauri::command(async)]
pub fn send_start<R: Runtime>(
    request: SendRequest,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
    chosen: State<'_, SendFolder>,
) -> Result<SendReport, LibraryError> {
    libraries.get()?.send(&request, &chosen.get()?, |progress| {
        let _ = app.emit(SEND_PROGRESS, progress);
    })
}

/// Stops the sending after the file it is copying: to a folder or to the
/// phone.
#[tauri::command(async)]
pub fn send_cancel(libraries: State<'_, Libraries>) -> Result<(), LibraryError> {
    libraries.get()?.cancel_send();
    Ok(())
}

/// Told as the files sent to the phone reach it (KAN-61).
pub const PHONE_FOLLOWING: &str = "phone-following";
/// Where a sending to the phone stands.
const PHONE_PROGRESS: &str = "phone-progress";

/// The phone to send music to, and the files followed (KAN-61); absent
/// when the database did not open.
pub struct Phones(pub Option<Phone>);

impl Phones {
    fn get(&self) -> Result<&Phone, LibraryError> {
        self.0.as_ref().ok_or_else(|| LibraryError::Database {
            message: "the database is not open".to_owned(),
        })
    }
}

/// The phones Windows shows, the one music goes to, and the files on
/// their way.
#[tauri::command(async)]
pub fn phone_get(phone: State<'_, Phones>) -> Result<PhoneState, LibraryError> {
    Ok(phone.get()?.state())
}

/// Sends to the phone `name`, one `phone_get` listed.
#[tauri::command(async)]
pub fn phone_choose(name: String, phone: State<'_, Phones>) -> Result<PhoneState, LibraryError> {
    phone.get()?.choose(&name)
}

/// A folder to send to in the phone's place (an SD card, a synced
/// folder), chosen in Windows' dialog; None when it is closed. A library's
/// folder, or one holding a library, is refused.
fn choose_phone_folder(
    libraries: &Libraries,
    dialogs: &impl Dialogs,
    phone: &Phones,
) -> Result<Option<PhoneState>, LibraryError> {
    let phone = phone.get()?;
    let Some(picked) = dialogs.pick_folder("Envoyer la musique du téléphone vers…") else {
        return Ok(None);
    };
    let folder = library_paths::normalize_root(&picked).unwrap_or(picked);
    outside_libraries(libraries, &folder)?;
    phone.set_folder(folder).map(Some).map_err(io_error)
}

#[tauri::command(async)]
pub fn phone_pick_folder<R: Runtime>(
    window: WebviewWindow<R>,
    libraries: State<'_, Libraries>,
    phone: State<'_, Phones>,
) -> Result<Option<PhoneState>, LibraryError> {
    choose_phone_folder(&libraries, &WindowDialogs(window), &phone)
}

/// The template of the names on the phone, and whether the playlists sent
/// go along as M3U8 files.
#[tauri::command(async)]
pub fn phone_set(
    template: String,
    playlists: bool,
    phone: State<'_, Phones>,
) -> Result<PhoneState, LibraryError> {
    phone.get()?.set(template, playlists)
}

/// What to send to the phone: the template and the folder are its own.
#[derive(Debug, Clone, Deserialize)]
pub struct PhoneRequest {
    #[serde(default)]
    ids: Vec<TrackId>,
    #[serde(default)]
    playlists: Vec<PlaylistId>,
}

/// Sends `request` to the phone at once (KAN-61), as « Envoyer vers un
/// dossier… » does, a file there told apart by its name and size only; its
/// progress comes as `phone-progress`. The files copied to a phone are
/// then followed until they reach it.
#[tauri::command(async)]
pub fn phone_send<R: Runtime>(
    request: PhoneRequest,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
    phone: State<'_, Phones>,
) -> Result<SendReport, LibraryError> {
    let phone = phone.get()?;
    let sending = phone.sending()?;
    // The phone's folder may have become a library since.
    outside_libraries(&libraries, &sending.folder)?;
    let request = SendRequest {
        ids: request.ids,
        playlists: if sending.playlists {
            request.playlists
        } else {
            Vec::new()
        },
        template: sending.template,
    };
    let into = Destination {
        folder: &sending.folder,
        phone: true,
    };
    let report = libraries.get()?.send_to(&request, into, |progress| {
        let _ = app.emit(PHONE_PROGRESS, progress);
    })?;
    if sending.followed {
        phone.follow(report.written.clone(), crate::store::now_ms());
    }
    Ok(report)
}

/// What « Analyser le volume… » would do (KAN-35): what is measured, what
/// already has its gains, what is left.
#[tauri::command(async)]
pub fn loudness_preview(
    request: LoudnessRequest,
    libraries: State<'_, Libraries>,
) -> Result<LoudnessPreview, LibraryError> {
    libraries.get()?.loudness_preview(&request)
}

/// Measures the loudness of `request`'s tracks and writes their ReplayGain;
/// the report at the end, however long. Its progress comes as
/// `loudness-progress`; the lists read the tracks again once gains are
/// written.
#[tauri::command(async)]
pub fn loudness_start<R: Runtime>(
    request: LoudnessRequest,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
) -> Result<LoudnessReport, LibraryError> {
    let report = libraries.get()?.analyse_loudness(&request, |progress| {
        let _ = app.emit(LOUDNESS_PROGRESS, progress);
    })?;
    if report.written > 0 {
        let _ = app.emit(LIBRARIES_CHANGED, ());
    }
    Ok(report)
}

/// Stops the analysis once the album it is writing is written.
#[tauri::command(async)]
pub fn loudness_cancel(libraries: State<'_, Libraries>) -> Result<(), LibraryError> {
    libraries.get()?.cancel_loudness();
    Ok(())
}

/// Tidies the files of `ids` with `template`, the plan made again here;
/// the report once every file is done. Its progress comes as
/// `tidy-progress`.
#[tauri::command(async)]
pub fn tidy_apply<R: Runtime>(
    ids: Vec<TrackId>,
    template: String,
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
) -> Result<TidyReport, LibraryError> {
    libraries.get()?.tidy(&ids, &template, |progress| {
        let _ = app.emit(TIDY_PROGRESS, progress);
    })
}

/// « Annuler le dernier rangement »: its files put back.
#[tauri::command(async)]
pub fn tidy_undo<R: Runtime>(
    app: AppHandle<R>,
    libraries: State<'_, Libraries>,
) -> Result<TidyReport, LibraryError> {
    libraries.get()?.undo_tidy(|progress| {
        let _ = app.emit(TIDY_PROGRESS, progress);
    })
}

/// Stops the tidying running after the file it is moving.
#[tauri::command(async)]
pub fn tidy_cancel(libraries: State<'_, Libraries>) -> Result<(), LibraryError> {
    libraries.get()?.cancel_tidy();
    Ok(())
}

/// Every track of every library, for the list.
#[tauri::command(async)]
pub fn tracks_list(libraries: State<'_, Libraries>) -> Result<Vec<TrackRow>, LibraryError> {
    libraries.get()?.tracks()
}

/// « Afficher dans l'Explorateur »: the file selected, or its folder once
/// the file is gone. The track comes by its id, never by a path.
#[tauri::command(async)]
pub fn track_reveal(id: TrackId, libraries: State<'_, Libraries>) -> Result<(), LibraryError> {
    let target = libraries.get()?.reveal_target(id)?;
    open_explorer(&target)
}

/// The same, for the folder of a library (KAN-185).
#[tauri::command(async)]
pub fn library_reveal(id: LibraryId, libraries: State<'_, Libraries>) -> Result<(), LibraryError> {
    let target = libraries.get()?.reveal_library(id)?;
    open_explorer(&target)
}

fn open_explorer(target: &RevealTarget) -> Result<(), LibraryError> {
    let program = windows_program("explorer.exe", windows_folder().as_deref()).map_err(io_error)?;
    let mut explorer = std::process::Command::new(program);
    // explorer.exe reads its command line itself: /select,"path" as is.
    std::os::windows::process::CommandExt::raw_arg(&mut explorer, target.explorer_argument());
    explorer.spawn().map(drop).map_err(io_error)
}

/// The list's columns as last left; `None` for the default ones.
#[tauri::command(async)]
pub fn track_view_get(libraries: State<'_, Libraries>) -> Result<Option<TrackView>, LibraryError> {
    libraries.get()?.track_view()
}

#[tauri::command(async)]
pub fn track_view_set(
    view: TrackView,
    libraries: State<'_, Libraries>,
) -> Result<TrackView, LibraryError> {
    libraries.get()?.save_track_view(view)
}

/// The albums' grid: its sort and tile size, as last left.
#[tauri::command(async)]
pub fn album_view_get(libraries: State<'_, Libraries>) -> Result<Option<AlbumView>, LibraryError> {
    libraries.get()?.album_view()
}

#[tauri::command(async)]
pub fn album_view_set(
    view: AlbumView,
    libraries: State<'_, Libraries>,
) -> Result<AlbumView, LibraryError> {
    libraries.get()?.save_album_view(view)
}

/// Files and folders dropped on the main window (KAN-74): kept, and the
/// interface, which knows where they fell, says what becomes of them
/// (handed.rs). An image is a cover for the cover window (KAN-33). Those
/// dropped on the mini player play (KAN-78). A window gone: `mini.rs`.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if matches!(event, WindowEvent::Destroyed) {
        thumbs::detach(window.app_handle(), window.label());
        crate::mini::destroyed(window);
        return;
    }
    let WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event else {
        return;
    };
    let app = window.app_handle().clone();
    let paths = paths.clone();
    // On the mini player (KAN-78): played at once.
    if window.label() == crate::mini::MINI {
        crate::mini::dropped(&app, paths);
        return;
    }
    // Off the event loop: reaching the files may take a moment.
    tauri::async_runtime::spawn_blocking(move || {
        if all_images(&paths) {
            let error = drop_cover(&app.state::<StagedCover>(), &paths[0]);
            let _ = app.emit(COVER_DROPPED, CoverDropped { error });
            return;
        }
        handed::dropped(&app, paths);
    });
}

#[cfg(test)]
pub(crate) mod tests {
    use std::fs;
    use std::path::Path;

    use super::*;
    use crate::audio::engine::tests::{Fake, Shelf};
    use crate::library::TooBroad;
    use crate::library::scanner::Recorder;
    use crate::store;

    /// Dialogs that answer what the test chose, as a user would.
    struct Answer(Option<PathBuf>);

    impl Dialogs for Answer {
        fn pick_folder(&self, _: &str) -> Option<PathBuf> {
            self.0.clone()
        }
        fn pick_subfolder(&self, _: &str, _: &Path) -> Option<PathBuf> {
            self.0.clone()
        }
        fn pick_program(&self, _: &str) -> Option<PathBuf> {
            self.0.clone()
        }
        fn save_text(&self, _: &str, _: &str) -> Option<PathBuf> {
            self.0.clone()
        }
        fn save_png(&self, _: &str, _: &str) -> Option<PathBuf> {
            self.0.clone()
        }
        fn save_csv(&self, _: &str, _: &str) -> Option<PathBuf> {
            self.0.clone()
        }
        fn json_file(&self, _: &str, _: Option<&str>) -> Option<PathBuf> {
            self.0.clone()
        }
        fn pick_image(&self, _: &str) -> Option<PathBuf> {
            self.0.clone()
        }
        fn playlist_file(&self, _: &str, _: Option<&str>) -> Option<PathBuf> {
            self.0.clone()
        }
        fn pick_audio(&self, _: &str) -> Vec<PathBuf> {
            self.0.clone().into_iter().collect()
        }
    }

    /// The folder of playlists is chosen in the dialog, kept, and let go
    /// (KAN-57); a closed dialog changes nothing.
    #[test]
    fn the_folder_of_playlists_is_chosen_then_let_go() {
        let data = tempfile::tempdir().unwrap();
        let lists = tempfile::tempdir().unwrap();
        assert!(choose_playlist_folder(&Answer(None), &PlaylistFolder(None)).is_err());
        let folder = PlaylistFolder(Some(Keeper::start(data.path(), |_| {})));
        assert_eq!(choose_playlist_folder(&Answer(None), &folder), Ok(None));
        assert_eq!(folder.get().unwrap().state().folder, None);
        let chosen = choose_playlist_folder(&Answer(Some(lists.path().to_path_buf())), &folder)
            .unwrap()
            .unwrap();
        let normalized = library_paths::normalize_root(lists.path()).unwrap();
        assert_eq!(chosen.folder, Some(normalized.display().to_string()));
        let none = folder.get().unwrap().set_folder(None).unwrap();
        assert_eq!(none.folder, None);
        assert_eq!(
            io_error(std::io::Error::other("refused")),
            LibraryError::Io {
                message: "refused".into()
            }
        );
    }

    /// The favourites and ratings go out to a file and come back from it
    /// (KAN-32); a closed dialog does nothing.
    #[test]
    fn the_marks_go_out_to_a_file_and_come_back() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "Un");
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        libraries.get().unwrap().wait_idle();
        let service = libraries.get().unwrap();
        let id = TrackId(service.tracks().unwrap()[0].0);
        assert_eq!(service.mark(&[id], Some(true), Some(4)).unwrap(), 1);
        let row = &service.tracks().unwrap()[0];
        assert_eq!((row.21, row.22), (true, 4));
        let listened = Counts {
            id,
            plays: 2,
            played_ms: Some(5_000),
            skips: 1,
        };
        assert_eq!(service.merge_counts(&[listened]).unwrap(), 1);

        let file = dir.path().join("notes.json");
        let exported = export_marks(&libraries, &Answer(Some(file.clone()))).unwrap();
        assert_eq!(exported, Some(Exported { tracks: 1 }));
        let marks = import_marks(&libraries, &Answer(Some(file)))
            .unwrap()
            .unwrap();
        assert_eq!(
            (marks[0].title.as_str(), marks[0].favorite, marks[0].rating),
            ("Un", true, 4)
        );
        assert_eq!(
            (marks[0].count, marks[0].last, marks[0].skips),
            (2, 5_000, 1)
        );

        assert_eq!(export_marks(&libraries, &Answer(None)).unwrap(), None);
        assert_eq!(import_marks(&libraries, &Answer(None)).unwrap(), None);
        let none = Libraries(None);
        assert!(export_marks(&none, &Answer(None)).is_err());
        assert!(import_marks(&none, &Answer(None)).is_err());
    }

    /// Everything goes out to a file and comes back in another Kanade
    /// (KAN-42): its tracks come in missing, then the scan of their library
    /// finds their files, under the same ids. A closed dialog does nothing.
    #[test]
    fn the_data_go_out_to_a_file_and_come_back_in_another_kanade() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "Un");
        crate::library::track::tests::tagged_copy("tone.flac", &music.join("b.flac"), "Deux");
        let first = libraries(&dir.path().join("premier"));
        add(&first, &Answer(Some(music))).unwrap();
        first.get().unwrap().wait_idle();
        let service = first.get().unwrap();
        let rows = service.tracks().unwrap();
        let id_of = |title: &str| TrackId(rows.iter().find(|r| r.5 == title).unwrap().0);
        let (un, deux) = (id_of("Un"), id_of("Deux"));
        service.mark(&[un], Some(true), Some(4)).unwrap();
        service
            .edit_playlists(PlaylistEdit::Create {
                name: "Jazz".into(),
                folder: None,
                tracks: vec![deux, un],
            })
            .unwrap();
        // A player this PC does not have stays behind.
        service
            .save_player_choice(&PlayerChoice::Program {
                path: dir.path().join("lecteur.exe").display().to_string(),
            })
            .unwrap();

        let file = dir.path().join("sauvegarde.json");
        assert_eq!(export_backup(&first, &Answer(None), 0).unwrap(), None);
        let saved = export_backup(&first, &Answer(Some(file.clone())), store::now_ms()).unwrap();
        assert_eq!(
            saved,
            Some(Saved {
                libraries: 1,
                playlists: 1,
                favorites: 1,
                ratings: 1,
                listens: 0,
            })
        );

        let second = libraries(&dir.path().join("second"));
        let env = windows_players(dir.path());
        let staged = StagedBackup::default();
        assert_eq!(
            preview_backup(&second, &env, &staged, Sections::ALL),
            Err(LibraryError::NoBackupRead)
        );
        assert_eq!(
            open_backup(&second, &Answer(None), &env, &staged).unwrap(),
            None
        );
        let preview = open_backup(&second, &Answer(Some(file)), &env, &staged)
            .unwrap()
            .unwrap();
        assert_eq!(
            (preview.libraries.added.len(), preview.tracks.at_scan),
            (1, 2)
        );
        assert_eq!(preview.settings.refused, vec![backup::SettingId::Player]);
        let marks_only = Sections {
            marks: true,
            ..Sections::default()
        };
        let preview = preview_backup(&second, &env, &staged, marks_only).unwrap();
        assert_eq!(preview.tracks.missing, 1);

        let mut player = Engine::new(Fake::default(), Shelf::default(), 1);
        let mut tuned = false;
        let done = import_backup(&second, &env, &staged, Sections::ALL, |tune| {
            tune(&mut player);
            tuned = true;
        })
        .unwrap();
        assert_eq!(done.playlists.added, vec!["Jazz".to_owned()]);
        assert!(!tuned, "the first Kanade never played");
        assert_eq!(
            import_backup(
                &second,
                &env,
                &staged,
                Sections::ALL,
                |_: &dyn Fn(&mut Engine<Fake, Shelf>)| {}
            ),
            Err(LibraryError::NoBackupRead)
        );

        let service = second.get().unwrap();
        service.wait_idle();
        let rows = service.tracks().unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|r| r.2 == 0), "found again by the scan");
        let un = rows.iter().find(|r| r.5 == "Un").unwrap();
        assert_eq!((un.21, un.22), (true, 4));
        let deux = rows.iter().find(|r| r.5 == "Deux").unwrap();
        let lists = service.playlists().unwrap();
        assert_eq!(
            lists.playlists[0].tracks,
            vec![TrackId(deux.0), TrackId(un.0)]
        );

        let none = Libraries(None);
        assert!(export_backup(&none, &Answer(None), 0).is_err());
        assert!(open_backup(&none, &Answer(None), &env, &staged).is_err());
    }

    /// A track of the backup under a library already here, its file not
    /// there yet: it comes in missing while the scans of that library wait,
    /// and its file put back is found under the same id. The leveling, the
    /// crossfade, the equalizer, the endless queue and « Précédent » go to
    /// the built-in player.
    #[test]
    fn a_track_not_there_yet_comes_in_missing_under_a_library_already_here() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        let file = music.join("a.mp3");
        crate::library::track::tests::tagged_copy("tone.mp3", &file, "Un");
        let first = libraries(&dir.path().join("premier"));
        add(&first, &Answer(Some(music.clone()))).unwrap();
        let service = first.get().unwrap();
        service.wait_idle();
        let un = TrackId(service.tracks().unwrap()[0].0);
        service.mark(&[un], Some(true), None).unwrap();
        let leveling = Leveling {
            mode: crate::audio::gain::Mode::Track,
            ..Leveling::default()
        };
        let crossfade = Crossfade {
            seconds: 6.0,
            albums_gapless: false,
        };
        let equalizer = Equalizer {
            on: true,
            preset: crate::audio::equalizer::Preset::Rock,
            gains: [4.0, 3.0, 2.0, 0.0, -1.0, -1.0, 0.0, 2.0, 3.0, 4.0],
        };
        crate::audio::Library::remember(
            first.0.as_ref().unwrap(),
            &crate::audio::Moment {
                leveling,
                crossfade,
                equalizer,
                endless: true,
                always_previous: true,
                ..crate::audio::Moment::default()
            },
            None,
        );
        let saved = dir.path().join("sauvegarde.json");
        export_backup(&first, &Answer(Some(saved.clone())), store::now_ms()).unwrap();
        fs::remove_file(&file).unwrap();

        let second = libraries(&dir.path().join("second"));
        let library = add(&second, &Answer(Some(music))).unwrap().unwrap();
        let service = second.get().unwrap();
        service.wait_idle();
        assert!(service.tracks().unwrap().is_empty());
        let env = windows_players(dir.path());
        let staged = StagedBackup::default();
        let preview = open_backup(&second, &Answer(Some(saved)), &env, &staged)
            .unwrap()
            .unwrap();
        assert_eq!(
            (preview.libraries.already.len(), preview.tracks.at_scan),
            (1, 1)
        );
        let mut player = Engine::new(Fake::default(), Shelf::default(), 1);
        import_backup(&second, &env, &staged, Sections::ALL, |tune| {
            tune(&mut player);
        })
        .unwrap();
        let state = player.state();
        assert_eq!(
            (state.leveling, state.crossfade, state.equalizer),
            (leveling, crossfade, equalizer)
        );
        assert!(state.endless && state.always_previous);
        let rows = service.tracks().unwrap();
        assert_eq!(rows.len(), 1);
        assert!(rows[0].2 != 0 && rows[0].21, "missing, a favourite");
        let ghost = rows[0].0;

        crate::library::track::tests::tagged_copy("tone.mp3", &file, "Un");
        service.scan(library.id, false).unwrap();
        service.wait_idle();
        let rows = service.tracks().unwrap();
        assert_eq!((rows.len(), rows[0].0, rows[0].2), (1, ghost, 0));
        assert!(rows[0].21);
    }

    /// A cover comes from a file picked, an image dropped or pasted, or a
    /// picture of the tracks (KAN-33); a closed picker gives none.
    #[test]
    fn a_cover_comes_from_a_file_an_image_dropped_or_the_tracks() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "Un");
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music.clone()))).unwrap();
        let service = libraries.get().unwrap();
        service.wait_idle();
        let ids = vec![TrackId(service.tracks().unwrap()[0].0)];
        let staged = StagedCover::default();
        let image = dir.path().join("pochette.PNG");
        fs::write(&image, crate::library::track::tests::PNG_1X1).unwrap();

        let from_file = cover_of(
            &libraries,
            &Answer(Some(image.clone())),
            &staged,
            &ids,
            &CoverSource::File,
        )
        .unwrap()
        .unwrap();
        assert_eq!(&from_file[..2], [0xFF, 0xD8]);
        assert_eq!(
            cover_of(&libraries, &Answer(None), &staged, &ids, &CoverSource::File),
            Ok(None)
        );
        let text = dir.path().join("faux.png");
        fs::write(&text, "du texte").unwrap();
        assert_eq!(
            cover_of(
                &libraries,
                &Answer(Some(text.clone())),
                &staged,
                &ids,
                &CoverSource::File
            ),
            Err(LibraryError::NotACover)
        );

        // Dropped: images only, made into the staged cover, used once.
        assert!(all_images(std::slice::from_ref(&image)));
        assert!(!all_images(&[image.clone(), music]));
        assert!(!all_images(&[]));
        assert_eq!(drop_cover(&staged, &text), Some(LibraryError::NotACover));
        assert_eq!(drop_cover(&staged, &image), None);
        let staged_once = cover_of(
            &libraries,
            &Answer(None),
            &staged,
            &ids,
            &CoverSource::Staged,
        );
        assert!(matches!(staged_once, Ok(Some(_))));
        assert_eq!(
            cover_of(
                &libraries,
                &Answer(None),
                &staged,
                &ids,
                &CoverSource::Staged
            ),
            Err(LibraryError::NoStagedCover)
        );

        let key = service.cover_pictures(&ids).unwrap().pictures[0]
            .key
            .clone();
        let from_track = cover_of(
            &libraries,
            &Answer(None),
            &staged,
            &ids,
            &CoverSource::Picture { key },
        );
        assert!(matches!(from_track, Ok(Some(_))));
        let none = Libraries(None);
        assert!(cover_of(&none, &Answer(None), &staged, &ids, &CoverSource::Staged).is_err());
    }

    /// A playlist goes out to a M3U file and comes back from it, its paths
    /// relative to the file (KAN-31); a closed dialog does nothing.
    #[test]
    fn a_playlist_goes_out_to_a_file_and_comes_back() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        for name in ["a.mp3", "b.mp3"] {
            crate::library::track::tests::tagged_copy("tone.mp3", &music.join(name), name);
        }
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        let service = libraries.get().unwrap();
        service.wait_idle();
        let mut rows = service.tracks().unwrap();
        // b, then a: the playlist's order, not the folder's.
        rows.sort_by(|x, y| y.4.cmp(&x.4));
        let ids: Vec<TrackId> = rows.iter().map(|r| TrackId(r.0)).collect();
        let created = service
            .edit_playlists(PlaylistEdit::Create {
                name: "Soirée : AC/DC".into(),
                folder: None,
                tracks: ids.clone(),
            })
            .unwrap();
        let id = PlaylistId(created.created.unwrap());
        assert_eq!(service.playlists().unwrap().playlists[0].tracks, ids);

        let options = ExportOptions {
            relative: true,
            slash: false,
        };
        assert_eq!(
            export_playlist(&libraries, &Answer(None), id, options).unwrap(),
            None
        );
        let file = dir.path().join("Listes").join("soirée.m3u8");
        fs::create_dir(dir.path().join("Listes")).unwrap();
        assert_eq!(
            export_playlist(&libraries, &Answer(Some(file.clone())), id, options).unwrap(),
            Some(Exported { tracks: 2 })
        );
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains("\r\n..\\Musique\\b.mp3\r\n"), "{text}");

        let Some(Imported::M3u { name, read }) =
            import_playlists(&libraries, &Answer(Some(file))).unwrap()
        else {
            panic!("not read back as a M3U playlist");
        };
        assert_eq!(name, "soirée");
        let read: Vec<&str> = read.entries.iter().map(|e| e.path.as_str()).collect();
        let indexed: Vec<&str> = rows.iter().map(|r| r.4.as_str()).collect();
        assert_eq!(read, indexed);

        assert_eq!(import_playlists(&libraries, &Answer(None)).unwrap(), None);
        assert_eq!(
            export_playlist(&libraries, &Answer(None), PlaylistId(99), options),
            Err(LibraryError::PlaylistNotFound)
        );
        let none = Libraries(None);
        assert!(export_playlist(&none, &Answer(None), id, options).is_err());
        assert!(import_playlists(&none, &Answer(None)).is_err());
    }

    /// A folder left out from the picker (KAN-43): its tracks are hidden;
    /// one outside the library is refused, a closed picker does nothing.
    #[test]
    fn a_picked_folder_is_left_out_of_its_library() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        let podcasts = music.join("Podcasts");
        fs::create_dir_all(&podcasts).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "Un");
        crate::library::track::tests::tagged_copy("tone.mp3", &podcasts.join("b.mp3"), "Deux");
        let libraries = libraries(dir.path());
        let library = add(&libraries, &Answer(Some(music.clone())))
            .unwrap()
            .unwrap();
        libraries.get().unwrap().wait_idle();
        assert_eq!(libraries.get().unwrap().tracks().unwrap().len(), 2);

        assert_eq!(
            exclude_folder(&libraries, &Answer(None), library.id).unwrap(),
            None
        );
        assert_eq!(
            exclude_folder(&libraries, &Answer(Some(music)), library.id).unwrap_err(),
            LibraryError::NotInLibrary {
                name: "Musique".into()
            }
        );
        let left = exclude_folder(&libraries, &Answer(Some(podcasts)), library.id)
            .unwrap()
            .unwrap();
        assert_eq!(left.exclusions.folders, vec!["Podcasts"]);
        let service = libraries.get().unwrap();
        assert_eq!(service.tracks().unwrap().len(), 1);
        assert!(exclude_folder(&Libraries(None), &Answer(None), library.id).is_err());
    }

    pub(crate) fn libraries(dir: &Path) -> Libraries {
        let data = dir.join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        Libraries(Some(Arc::new(LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            Recorder::default(),
            TooBroad::default(),
        ))))
    }

    #[test]
    fn the_picked_folder_is_added_and_a_closed_picker_adds_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        let libraries = libraries(dir.path());

        assert_eq!(add(&libraries, &Answer(None)).unwrap(), None);
        let library = add(&libraries, &Answer(Some(music))).unwrap().unwrap();
        assert_eq!(library.name, "Musique");
        let service = libraries.get().unwrap();
        service.wait_idle();
        assert_eq!(service.list().unwrap().len(), 1);
    }

    #[test]
    fn a_library_moves_to_the_picked_folder() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("E");
        fs::create_dir(&old).unwrap();
        let libraries = libraries(dir.path());
        let library = add(&libraries, &Answer(Some(old.clone())))
            .unwrap()
            .unwrap();
        libraries.get().unwrap().wait_idle();
        let new = dir.path().join("F");
        fs::rename(&old, &new).unwrap();

        assert_eq!(
            relocate(&libraries, &Answer(None), library.id).unwrap(),
            None
        );
        let moved = relocate(&libraries, &Answer(Some(new)), library.id)
            .unwrap()
            .unwrap();
        assert!(moved.root.ends_with('F'), "{}", moved.root);
        libraries.get().unwrap().wait_idle();
    }

    #[test]
    fn the_errors_are_saved_where_the_user_chose() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        fs::write(music.join("broken.mp3"), b"not audio").unwrap();
        let libraries = libraries(dir.path());
        let library = add(&libraries, &Answer(Some(music))).unwrap().unwrap();
        libraries.get().unwrap().wait_idle();

        assert!(!export_errors(&libraries, &Answer(None), library.id).unwrap());
        let to = dir.path().join("errors.txt");
        assert!(export_errors(&libraries, &Answer(Some(to.clone())), library.id).unwrap());
        assert!(fs::read_to_string(&to).unwrap().contains("broken.mp3"));
    }

    /// KAN-36: the summary goes where the user chose, as text or as a
    /// PNG; anything else is refused before the dialog opens.
    #[test]
    fn the_summary_is_saved_where_the_user_chose() {
        let dir = tempfile::tempdir().unwrap();
        let text = dir.path().join("résumé.txt");
        assert!(save_summary_text(&Answer(Some(text.clone())), "50 000 morceaux").unwrap());
        assert_eq!(fs::read_to_string(&text).unwrap(), "50 000 morceaux");
        assert!(!save_summary_text(&Answer(None), "x").unwrap());

        let png = dir.path().join("résumé.png");
        let picture = b"\x89PNG\r\n\x1a\nIHDR";
        assert!(save_summary_image(&Answer(Some(png.clone())), picture).unwrap());
        assert_eq!(fs::read(&png).unwrap(), picture);
        assert!(!save_summary_image(&Answer(None), picture).unwrap());
        assert_eq!(
            save_summary_image(&Answer(Some(png)), b"GIF89a").unwrap_err(),
            LibraryError::NotASummary
        );
    }

    /// KAN-94: the list goes where the user chose, as the interface made it.
    #[test]
    fn the_list_is_saved_where_the_user_chose() {
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("morceaux.csv");
        let csv = "\u{feff}Titre;Durée\r\nÉté;0:03:07\r\n";
        assert!(!save_list(&Answer(None), csv).unwrap());
        assert!(save_list(&Answer(Some(to.clone())), csv).unwrap());
        assert_eq!(fs::read_to_string(&to).unwrap(), csv);
    }

    /// KAN-45: the player chosen, picked, tried; tracks played by id, and
    /// Windows' « Ouvrir avec » box, all with a registry and programs of
    /// the test's own.
    #[test]
    fn the_tracks_play_with_the_player_chosen() {
        use crate::player::registry::tests::{finder, sample};
        use crate::player::tests::Recorder;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a & b.mp3"), "Un");
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        libraries.get().unwrap().wait_idle();
        let id = TrackId(libraries.get().unwrap().tracks().unwrap()[0].0);

        let reg = sample();
        let launcher = Recorder::default();
        let env = Environment {
            finder: finder(&reg),
            launcher: &launcher,
            playlists: dir.path(),
            windows: Some(r"C:\Windows".into()),
        };
        let players = players_of(&libraries, &env).unwrap();
        assert_eq!(players.detected.len(), 3);
        let vlc = players.detected[2].id.clone();
        let chosen = set_player(&libraries, &env, Some(&vlc)).unwrap();
        assert!(matches!(
            chosen.chosen,
            player::Chosen::Program {
                available: true,
                ..
            }
        ));
        assert_eq!(
            set_player(&libraries, &env, Some("nope")).unwrap_err(),
            LibraryError::PlayerNotFound
        );

        let outcome = play_tracks(&libraries, &env, &[id], true, false).unwrap();
        assert_eq!(outcome.player, "VLC");
        assert_eq!(try_player(&libraries, &env), Ok("VLC".into()));
        open_track_with(&libraries, &env, id).unwrap();
        assert_eq!(
            play_tracks(&libraries, &env, &[TrackId(9999)], false, false).unwrap_err(),
            LibraryError::TrackNotFound
        );
        let started = launcher.started.borrow();
        assert!(started[0].1.last().unwrap().ends_with("a & b.mp3"));
        assert_eq!(started.len(), 3);
        drop(started);
        // The icon of a program of the test: a PNG when VLC is installed on
        // this PC, nothing otherwise.
        let icon = player_icon_of(&libraries, &env, &vlc).unwrap();
        assert!(icon.is_empty() || icon.starts_with(&[0x89, b'P', b'N', b'G']));
        assert_eq!(
            player_icon_of(&libraries, &env, "nope"),
            Err(LibraryError::PlayerNotFound)
        );

        // Back to Windows' own; then a program picked, or something else.
        assert!(matches!(
            set_player(&libraries, &env, None).unwrap().chosen,
            player::Chosen::Default { .. }
        ));
        assert_eq!(pick_player(&libraries, &env, &Answer(None)), Ok(None));
        let text = dir.path().join("notes.txt");
        fs::write(&text, "x").unwrap();
        assert_eq!(
            pick_player(&libraries, &env, &Answer(Some(text))),
            Err(LibraryError::NotAProgram)
        );
        assert_eq!(
            pick_player(
                &libraries,
                &env,
                &Answer(Some(dir.path().join("absent.exe")))
            ),
            Err(LibraryError::NotAProgram)
        );
        let program = dir.path().join("Lecteur.exe");
        fs::write(&program, "x").unwrap();
        let picked = pick_player(&libraries, &env, &Answer(Some(program)))
            .unwrap()
            .unwrap();
        let player::Chosen::Program { player, .. } = picked.chosen else {
            panic!("{:?}", picked.chosen);
        };
        assert_eq!(player.name, "Lecteur");
        let none = Libraries(None);
        assert!(players_of(&none, &env).is_err());
        assert!(
            windows_players(dir.path())
                .players(&PlayerChoice::Default)
                .detected
                .len()
                < 100
        );
    }

    #[test]
    fn without_a_database_every_command_says_so() {
        let none = Libraries(None);
        let closed = LibraryError::Database {
            message: "the database is not open".to_owned(),
        };
        let folder = Answer(Some(PathBuf::from("C:\\Musique")));
        assert_eq!(add(&none, &folder).unwrap_err(), closed);
        assert_eq!(relocate(&none, &folder, LibraryId(1)).unwrap_err(), closed);
        assert_eq!(
            export_errors(&none, &folder, LibraryId(1)).unwrap_err(),
            closed
        );
        let report = dropped(&none, &[PathBuf::from("C:\\Musique")]);
        assert_eq!(report.refused[0].error, closed);
        // Nothing to copy before an update, which may be the fix: it goes on,
        // as without a folder of pins.
        assert_eq!(backup(&none, &Pins(None)), Ok(()));
    }

    #[test]
    fn dropped_folders_become_libraries() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        let libraries = libraries(dir.path());
        let report = dropped(&libraries, &[music]);
        assert_eq!(report.added.len(), 1);
        assert!(report.refused.is_empty());
        libraries.get().unwrap().wait_idle();
    }

    /// A cover goes to the interface as raw bytes, by track id.
    #[test]
    fn a_cover_goes_through_tauri_as_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "A");
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        libraries.get().unwrap().wait_idle();
        let id = libraries.get().unwrap().tracks().unwrap()[0].0;

        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![track_cover])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        app.manage(libraries);
        app.manage(Covers(dir.path().join("covers")));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let request = |args: serde_json::Value| {
            tauri::test::get_ipc_response(
                &webview,
                tauri::webview::InvokeRequest {
                    cmd: "track_cover".into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: "http://tauri.localhost".parse().unwrap(),
                    body: tauri::ipc::InvokeBody::Json(args),
                    headers: tauri::http::HeaderMap::default(),
                    invoke_key: tauri::test::INVOKE_KEY.to_owned(),
                },
            )
        };

        match request(serde_json::json!({ "id": id, "size": "small" })).unwrap() {
            tauri::ipc::InvokeResponseBody::Raw(bytes) => assert_eq!(&bytes[..2], [0xFF, 0xD8]),
            tauri::ipc::InvokeResponseBody::Json(json) => panic!("not bytes: {json}"),
        }
        assert_eq!(
            request(serde_json::json!({ "id": 9999, "size": "large" })).unwrap_err(),
            serde_json::json!({ "code": "track_not_found" })
        );
    }

    /// The Appearance page's commands: its settings as JSON, the background
    /// image as raw bytes both ways.
    #[test]
    fn the_appearance_and_its_background_go_through_tauri() {
        let dir = tempfile::tempdir().unwrap();
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                appearance_get,
                appearance_set,
                background_get,
                background_set,
                background_clear,
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        app.manage(libraries(dir.path()));
        app.manage(Background(Some(
            dir.path().join("data").join("background.jpg"),
        )));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let call = |cmd: &str, body: tauri::ipc::InvokeBody| {
            tauri::test::get_ipc_response(
                &webview,
                tauri::webview::InvokeRequest {
                    cmd: cmd.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: "http://tauri.localhost".parse().unwrap(),
                    body,
                    headers: tauri::http::HeaderMap::default(),
                    invoke_key: tauri::test::INVOKE_KEY.to_owned(),
                },
            )
        };
        let background = || match call("background_get", serde_json::json!({}).into()).unwrap() {
            tauri::ipc::InvokeResponseBody::Raw(bytes) => bytes,
            tauri::ipc::InvokeResponseBody::Json(json) => panic!("not bytes: {json}"),
        };

        let first = invoke(&webview, "appearance_get", serde_json::json!({})).unwrap();
        assert_eq!(
            (first["theme"].as_str(), first["layout"].as_str()),
            (Some("dark"), Some("library"))
        );
        let kept = invoke(
            &webview,
            "appearance_set",
            serde_json::json!({ "appearance": { "theme": "light", "zoom": 9000, "layout": "classic" } }),
        )
        .unwrap();
        assert_eq!(
            (
                kept["theme"].as_str(),
                kept["zoom"].as_u64(),
                kept["layout"].as_str()
            ),
            (Some("light"), Some(300), Some("classic"))
        );
        assert_eq!(
            invoke(&webview, "appearance_get", serde_json::json!({})).unwrap(),
            kept
        );

        assert!(background().is_empty());
        let jpeg = crate::background::tests::jpeg(32, 24);
        call("background_set", jpeg.clone().into()).unwrap();
        assert_eq!(background(), jpeg);
        let refused = serde_json::json!({ "code": "not_an_image" });
        assert_eq!(
            call("background_set", b"<svg/>".to_vec().into()).unwrap_err(),
            refused
        );
        assert_eq!(
            call(
                "background_set",
                serde_json::json!({ "path": "C:/Musique/fond.jpg" }).into()
            )
            .unwrap_err(),
            refused,
            "never a path"
        );
        assert_eq!(background(), jpeg);
        invoke(&webview, "background_clear", serde_json::json!({})).unwrap();
        assert!(background().is_empty());

        // Without a data folder, as without a database.
        let without = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![background_get])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        without.manage(Background(None));
        let webview = tauri::WebviewWindowBuilder::new(&without, "main", Default::default())
            .build()
            .unwrap();
        assert_eq!(
            invoke(&webview, "background_get", serde_json::json!({})).unwrap_err()["code"],
            "io"
        );
    }

    /// The built-in player's events, not heard: a test reads its state.
    pub(crate) struct Quiet;

    impl PlayerEvents for Quiet {
        fn state(&self, _: &PlayerState) {}
        fn position(&self, _: u64) {}
    }

    /// A library of the fixtures, and a built-in player whose output is
    /// silent: nothing comes out of the PC.
    pub(crate) fn with_player(
        dir: &Path,
        events: impl PlayerEvents,
    ) -> (Libraries, Audio, Vec<(TrackId, String)>) {
        let music = dir.join("Musique");
        fs::create_dir(&music).unwrap();
        for (file, _) in crate::library::track::tests::FIXTURES {
            crate::library::track::tests::tagged_copy(file, &music.join(file), file);
        }
        // A format the player does not read.
        crate::library::asf::tests::tagged_wma(&music.join("tone.wma"), "tone.wma");
        let libraries = libraries(dir);
        add(&libraries, &Answer(Some(music))).unwrap();
        let service = Arc::clone(libraries.0.as_ref().unwrap());
        service.wait_idle();
        let tracks = service
            .tracks()
            .unwrap()
            .into_iter()
            .map(|row| (TrackId(row.0), row.13))
            .collect();
        let engine = Engine::new(Speakers::silent(), service, 1);
        let audio = Audio(Some(Playback::start(
            engine,
            events,
            std::time::Duration::from_secs(3600),
        )));
        (libraries, audio, tracks)
    }

    /// KAN-75: files chosen in the picker play at once, as files opened
    /// from the Explorer; the global hotkeys follow their setting, and those
    /// another program holds are said.
    #[test]
    fn files_chosen_play_and_the_global_keys_follow_their_setting() {
        use crate::hotkeys::tests::Taken;
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                hotkeys_get,
                hotkeys_set,
                handed::handed_unseen
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (libraries, audio, tracks) = with_player(dir.path(), Quiet);
        app.manage(libraries);
        app.manage(audio);
        app.manage(handed::Handed::default());
        app.manage(GlobalKeys::new(Taken::elsewhere(&[Hotkey::Search])));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let (told, heard) = std::sync::mpsc::channel();
        app.listen_any(handed::FILES_OPENED, move |event| {
            let _ = told.send(event.payload().to_owned());
        });

        // The window, open, asked for the files of the launch: none.
        assert_eq!(
            invoke(&webview, "handed_unseen", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        // The picker closed: nothing played.
        assert!(!open_files(app.handle(), &Answer(None)));
        let queue = || {
            app.state::<Audio>()
                .get()
                .unwrap()
                .read(|engine| engine.queue().to_vec())
        };
        assert_eq!(queue(), []);
        let (id, _) = tracks.iter().find(|(_, f)| f == "FLAC").unwrap();
        let file = app
            .state::<Libraries>()
            .get()
            .unwrap()
            .track_paths(&[*id])
            .unwrap();
        assert!(open_files(
            app.handle(),
            &Answer(Some(PathBuf::from(&file[0])))
        ));
        assert_eq!(queue(), [*id]);
        let opened: serde_json::Value = serde_json::from_str(
            &heard
                .recv_timeout(std::time::Duration::from_secs(10))
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            (&opened["played"], &opened["added"]),
            (&1.into(), &false.into())
        );

        let state = |cmd, args| invoke(&webview, cmd, args).unwrap();
        assert_eq!(
            state("hotkeys_get", serde_json::json!({})),
            serde_json::json!({ "on": false, "refused": [] })
        );
        assert_eq!(
            state("hotkeys_set", serde_json::json!({ "on": true })),
            serde_json::json!({ "on": true, "refused": ["search"] })
        );
        assert_eq!(
            state("hotkeys_get", serde_json::json!({})),
            serde_json::json!({ "on": true, "refused": ["search"] })
        );
        assert_eq!(
            state("hotkeys_set", serde_json::json!({ "on": false })),
            serde_json::json!({ "on": false, "refused": [] })
        );
        assert_eq!(state("hotkeys_get", serde_json::json!({}))["on"], false);
    }

    /// KAN-8: tracks to the built-in player by id; the formats it does not
    /// read left out, or given to Windows' own player when there are only
    /// those; files kept online only asked about first.
    #[test]
    fn the_tracks_go_to_the_built_in_player() {
        use crate::player::registry::tests::{finder, sample};
        use crate::player::tests::Recorder as Launches;

        let dir = tempfile::tempdir().unwrap();
        let (libraries, audio, tracks) = with_player(dir.path(), Quiet);
        let reg = sample();
        let launcher = Launches::default();
        let env = Environment {
            finder: finder(&reg),
            launcher: &launcher,
            playlists: dir.path(),
            windows: Some(r"C:\Windows".into()),
        };
        let mut ids: Vec<TrackId> = tracks.iter().map(|(id, _)| *id).collect();
        let wma = tracks.iter().find(|(_, f)| f == "WMA").unwrap().0;
        ids.retain(|id| *id != wma);
        let start = 3;
        ids.insert(start, wma);

        // From the WMA: left out, the player starts with the track after it.
        // The album they come from is kept, its name cut as a tag's (KAN-96).
        let album = Origin::Album {
            title: "é".repeat(2_000),
            artist: None,
        };
        let outcome = add_to_player(
            &libraries,
            &audio,
            &env,
            (&ids, Some(start)),
            AddMode::Play,
            false,
            Some(album),
        )
        .unwrap();
        assert_eq!(outcome.left_out, [wma]);
        let state = audio.get().unwrap().state();
        let queue = |audio: &Audio| audio.get().unwrap().read(|e| e.queue().to_vec());
        assert_eq!(state.queue_length, ids.len() - 1);
        assert!(state.playing);
        assert_eq!(state.current.unwrap().id, ids[start + 1]);
        assert!(!queue(&audio).contains(&wma));
        let origin_title = |audio: &Audio| match audio.get().unwrap().state().origin {
            Some(Origin::Album { title, .. }) => title.chars().count(),
            _ => 0,
        };
        assert_eq!(origin_title(&audio), crate::library::track::MAX_TAG_CHARS);

        // Added to the queue: it stays the album's.
        add_to_player(
            &libraries,
            &audio,
            &env,
            (&ids[..1], None),
            AddMode::Next,
            false,
            Some(Origin::Favorites),
        )
        .unwrap();
        assert_eq!(origin_title(&audio), crate::library::track::MAX_TAG_CHARS);
        let end = queue(&audio).len();
        let outcome = add_to_player(
            &libraries,
            &audio,
            &env,
            (&[wma, ids[0]], None),
            AddMode::Last,
            false,
            None,
        )
        .unwrap();
        // Its row, for « Annuler »; the WMA has none.
        assert_eq!(outcome.left_out, [wma]);
        assert_eq!(
            outcome.added,
            [QueueRow {
                position: end,
                id: ids[0]
            }]
        );
        let at = audio.get().unwrap().state().at.unwrap();
        let after = queue(&audio);
        assert_eq!(after.len(), ids.len() + 1);
        assert_eq!(after[at + 1], ids[0]);
        assert_eq!(after.last(), Some(&ids[0]));

        // Only a WMA: Windows' own player.
        let outcome = add_to_player(
            &libraries,
            &audio,
            &env,
            (&[wma], None),
            AddMode::Play,
            false,
            None,
        )
        .unwrap();
        assert!(outcome.windows.unwrap().launched);
        assert_eq!(launcher.started.borrow().len(), 1);
        // Nothing known: nothing done.
        let none = add_to_player(
            &libraries,
            &audio,
            &env,
            (&[TrackId(9999)], None),
            AddMode::Play,
            false,
            None,
        );
        assert_eq!(none, Ok(AudioOutcome::default()));
        assert_eq!(
            add_to_player(
                &Libraries(None),
                &audio,
                &env,
                (&ids, None),
                AddMode::Play,
                false,
                None
            )
            .unwrap_err(),
            LibraryError::Database {
                message: "the database is not open".into()
            }
        );
        assert!(Audio(None).get().is_err());
        Audio(None).pause();
        Audio(None).press(&MediaControlEvent::Play);
    }

    /// KAN-55: a media key, or a button of Windows' flyout, drives the
    /// built-in player and tells the window.
    #[test]
    fn a_media_key_drives_the_built_in_player() {
        use std::sync::Mutex;

        #[derive(Default)]
        struct Told(Mutex<Vec<bool>>);
        impl PlayerEvents for Arc<Told> {
            fn state(&self, state: &PlayerState) {
                self.0.lock().unwrap().push(state.playing);
            }
            fn position(&self, _: u64) {}
        }

        let dir = tempfile::tempdir().unwrap();
        let told = Arc::new(Told::default());
        let (_libraries, audio, tracks) = with_player(dir.path(), Arc::clone(&told));
        let ids: Vec<TrackId> = tracks.iter().map(|(id, _)| *id).collect();
        let playback = audio.get().unwrap();
        playback.with(|e| e.play(ids.clone(), 0));
        audio.press(&MediaControlEvent::Pause);
        assert!(!playback.state().playing);
        audio.press(&MediaControlEvent::Next);
        assert_eq!(playback.state().at, Some(1));
        assert_eq!(told.0.lock().unwrap()[1..], [false, true]);
    }

    /// KAN-55: the player Kanade starts hears Windows' keys once it is
    /// there; Windows refusing its controls (the mock's window) changes
    /// nothing else.
    #[test]
    fn the_player_starts_with_windows_media_controls() {
        let dir = tempfile::tempdir().unwrap();
        let (libraries, _, tracks) = with_player(dir.path(), Quiet);
        let app = tauri::test::mock_app();
        tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        // Not there yet: a key does nothing.
        pressed(app.handle(), &MediaControlEvent::Play);
        let service = libraries.0.as_ref().unwrap();
        let cache = dir.path().join("cache");
        let playback = start_player(app.handle(), service, Speakers::silent(), &cache);
        assert_eq!(playback.state().queue_length, 0);
        // The buttons of the window's thumbnail hear it too (KAN-70).
        let thumbs = app.try_state::<Thumbs<thumbs::Windows<tauri::test::MockRuntime>>>();
        assert!(thumbs.is_some());
        playback.with(|e| e.play(tracks.iter().map(|(id, _)| *id).collect(), 0));
        app.manage(Audio(Some(playback)));
        pressed(app.handle(), &MediaControlEvent::Pause);
        assert!(!app.state::<Audio>().get().unwrap().state().playing);
    }

    /// KAN-123: « Lire » of a whole list starts at random when shuffled, and
    /// at its first track otherwise; a row double clicked plays first either
    /// way. Never drawn: a track gone or unreadable; nor one whose file is
    /// not there or only online, as long as another is found.
    #[cfg(windows)]
    #[test]
    fn a_whole_list_starts_at_random_when_shuffled() {
        use crate::player::registry::tests::{finder, sample};
        use crate::player::tests::Recorder as Launches;
        use std::collections::BTreeSet;

        let dir = tempfile::tempdir().unwrap();
        let (libraries, audio, tracks) = with_player(dir.path(), Quiet);
        let reg = sample();
        let launcher = Launches::default();
        let env = Environment {
            finder: finder(&reg),
            launcher: &launcher,
            playlists: dir.path(),
            windows: None,
        };
        let ids: Vec<TrackId> = tracks
            .iter()
            .filter(|(_, f)| crate::audio::reads(f))
            .map(|(id, _)| *id)
            .collect();
        let player = audio.get().unwrap();
        let play = |start, allow_online| {
            let list = (&ids[..], start);
            let mode = AddMode::Play;
            add_to_player(&libraries, &audio, &env, list, mode, allow_online, None).unwrap()
        };
        let current = || player.state().current.unwrap().id;
        // Where « Lire » starts, over and over.
        let starts = || -> BTreeSet<TrackId> {
            (0..200)
                .map(|_| {
                    assert_eq!(play(None, false).online, 0);
                    current()
                })
                .collect()
        };

        assert_eq!(starts(), BTreeSet::from([ids[0]]), "in order");
        player.with(|e| e.set_shuffle(true));
        assert_eq!(starts(), ids.iter().copied().collect(), "shuffled");
        // The list as shown, each track once.
        assert_eq!(player.read(|e| e.queue().to_vec()), ids);
        let mut round: Vec<TrackId> =
            player.read(|e| e.coming(ids.len()).into_iter().map(|(_, id)| id).collect());
        round.push(current());
        round.sort_unstable();
        assert_eq!(round, ids);
        // A row double clicked.
        play(Some(2), false);
        assert_eq!(current(), ids[2]);

        // One damaged, one gone, both known from a scan; one gone since.
        let service = libraries.get().unwrap();
        let files = service.track_paths(&ids).unwrap();
        fs::write(&files[0], [0; 4096]).unwrap();
        fs::remove_file(&files[1]).unwrap();
        let library = service.list().unwrap()[0].library.id;
        service.scan(library, false).unwrap();
        service.wait_idle();
        fs::remove_file(&files[2]).unwrap();
        assert_eq!(starts(), ids[3..].iter().copied().collect());

        // All but one only online: that one, without a question; then all
        // of them: asked, and one of them plays once the user agrees.
        let online_only = |files: &[String]| {
            for file in files {
                let status = std::process::Command::new("attrib")
                    .arg("+O")
                    .arg(file)
                    .status()
                    .unwrap();
                assert!(status.success());
            }
        };
        online_only(&files[4..]);
        assert_eq!(starts(), BTreeSet::from([ids[3]]));
        online_only(&files[3..4]);
        assert_eq!(play(None, false).online, 1);
        assert_eq!(play(None, true).online, 0);
        assert!(ids[3..].contains(&current()));
    }

    /// A file kept online only (OneDrive) is played once the user agrees.
    #[cfg(windows)]
    #[test]
    fn the_built_in_player_asks_before_a_file_online_only() {
        use crate::player::registry::tests::{finder, sample};
        use crate::player::tests::Recorder as Launches;

        let dir = tempfile::tempdir().unwrap();
        let (libraries, audio, tracks) = with_player(dir.path(), Quiet);
        let reg = sample();
        let launcher = Launches::default();
        let env = Environment {
            finder: finder(&reg),
            launcher: &launcher,
            playlists: dir.path(),
            windows: None,
        };
        let (flac, _) = tracks.iter().find(|(_, f)| f == "FLAC").unwrap();
        let path = libraries
            .get()
            .unwrap()
            .track_paths(&[*flac])
            .unwrap()
            .remove(0);
        let status = std::process::Command::new("attrib")
            .arg("+O")
            .arg(&path)
            .status()
            .unwrap();
        assert!(status.success());
        let asked = add_to_player(
            &libraries,
            &audio,
            &env,
            (&[*flac], None),
            AddMode::Play,
            false,
            None,
        )
        .unwrap();
        assert_eq!(asked.online, 1);
        assert_eq!(audio.get().unwrap().state().queue_length, 0);
        add_to_player(
            &libraries,
            &audio,
            &env,
            (&[*flac], None),
            AddMode::Play,
            true,
            None,
        )
        .unwrap();
        assert_eq!(audio.get().unwrap().read(|e| e.queue().to_vec()), [*flac]);
    }

    /// KAN-103: a button of the built-in player answers while the Health
    /// reads the whole library and a command writes: the track it goes to
    /// is read on the player's own connection.
    #[test]
    fn the_player_answers_while_the_health_reads() {
        use std::sync::mpsc;

        let dir = tempfile::tempdir().unwrap();
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![audio_add, audio_control])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (libraries, audio, tracks) = with_player(dir.path(), Quiet);
        let service = Arc::clone(libraries.0.as_ref().unwrap());
        app.manage(libraries);
        app.manage(audio);
        app.manage(Playlists(dir.path().join("playlists")));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let readable: Vec<i64> = tracks
            .iter()
            .filter(|(_, f)| crate::audio::reads(f))
            .map(|(id, _)| id.0)
            .collect();
        invoke(
            &webview,
            "audio_add",
            serde_json::json!({ "ids": readable, "start": 0, "mode": "play", "allowOnline": false }),
        )
        .unwrap();

        let busy = service.busy();
        let (told, heard) = mpsc::channel();
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let _ = told.send(invoke(
                    &webview,
                    "audio_control",
                    serde_json::json!({ "control": { "action": "next" } }),
                ));
            });
            let answer = heard.recv_timeout(std::time::Duration::from_secs(5));
            // Whatever the answer, the thread that waits ends.
            drop(busy);
            let state = answer.expect("the player waited for the database").unwrap();
            assert_eq!(state["current"]["id"], readable[1]);
        });
    }

    /// KAN-95: a mix of a track, played in its order by the built-in player,
    /// then more tracks close to the last one once the queue ended.
    #[test]
    fn a_mix_plays_and_goes_on_once_it_ended() {
        let dir = tempfile::tempdir().unwrap();
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                tracks_mix,
                audio_add,
                audio_control,
                audio_continue,
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (libraries, audio, tracks) = with_player(dir.path(), Quiet);
        app.manage(libraries);
        app.manage(audio);
        app.manage(Playlists(dir.path().join("playlists")));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let call = |cmd, args| invoke(&webview, cmd, args).unwrap();
        let control = |control| call("audio_control", serde_json::json!({ "control": control }));
        let readable: Vec<i64> = tracks
            .iter()
            .filter(|(_, format)| crate::audio::reads(format))
            .map(|(id, _)| id.0)
            .collect();

        let mix = call("tracks_mix", serde_json::json!({ "ids": [readable[0]] }));
        assert_eq!(mix[0], readable[0]);
        assert_eq!(mix.as_array().unwrap().len(), readable.len());
        assert_eq!(call("audio_continue", serde_json::json!({})), 0, "no queue");
        control(serde_json::json!({ "action": "shuffle", "shuffle": true }));
        call(
            "audio_add",
            serde_json::json!({
                "ids": readable[..2], "start": 0, "mode": "mix", "allowOnline": false,
                "origin": { "kind": "mix", "name": "é".repeat(2_000) },
            }),
        );
        let state = control(serde_json::json!({ "action": "endless", "on": true }));
        assert_eq!(state["shuffle"], false);
        assert_eq!(state["endless"], true);
        assert_eq!(state["alwaysPrevious"], false);
        let state = control(serde_json::json!({ "action": "alwaysPrevious", "on": true }));
        assert_eq!(state["alwaysPrevious"], true);
        let name = state["origin"]["name"].as_str().unwrap();
        assert_eq!(name.chars().count(), crate::library::track::MAX_TAG_CHARS);
        assert_eq!(call("audio_continue", serde_json::json!({})), 0, "it plays");

        control(serde_json::json!({ "action": "endless", "on": false }));
        control(serde_json::json!({ "action": "clear" }));
        call(
            "audio_add",
            serde_json::json!({
                "ids": readable[..2], "start": 1, "mode": "play", "allowOnline": false,
            }),
        );
        let ended = control(serde_json::json!({ "action": "next" }));
        assert_eq!(ended["ended"], true);
        let left = readable.len() - 2;
        assert_eq!(call("audio_continue", serde_json::json!({})), left);
        let state = control(serde_json::json!({ "action": "stopAfter", "on": false }));
        assert_eq!(state["ended"], false);
        assert_eq!(state["playing"], true);
        assert_eq!(state["queueLength"], readable.len());
        assert_eq!(state["at"], 2);
    }

    /// KAN-8: the built-in player's commands through Tauri, and its state
    /// heard by the window.
    #[test]
    fn the_built_in_player_answers_through_tauri() {
        use std::sync::mpsc;
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                audio_add,
                audio_control,
                audio_state,
                audio_queue,
                audio_queue_ids,
                audio_coming,
                tracks_play,
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (libraries, audio, tracks) = with_player(dir.path(), TauriEvents(app.handle().clone()));
        app.manage(libraries);
        app.manage(audio);
        app.manage(Playlists(dir.path().join("playlists")));
        let (told, heard) = mpsc::channel();
        app.listen_any(PLAYER_STATE, move |event| {
            let _ = told.send(event.payload().to_owned());
        });
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let readable: Vec<i64> = tracks
            .iter()
            .filter(|(_, f)| crate::audio::reads(f))
            .map(|(id, _)| id.0)
            .collect();

        let empty = invoke(&webview, "audio_state", serde_json::json!({})).unwrap();
        assert_eq!(empty["current"], serde_json::Value::Null);
        assert_eq!(empty["volume"], 1.0);
        let added = invoke(
            &webview,
            "audio_add",
            serde_json::json!({ "ids": readable, "start": 1, "mode": "play", "allowOnline": false }),
        )
        .unwrap();
        assert_eq!(
            added,
            serde_json::json!({ "online": 0, "leftOut": [], "windows": null, "added": [] })
        );
        let state = invoke(&webview, "audio_state", serde_json::json!({})).unwrap();
        assert_eq!(state["current"]["id"], readable[1]);
        assert_eq!(state["playing"], true);
        let told: serde_json::Value = serde_json::from_str(
            &heard
                .recv_timeout(std::time::Duration::from_secs(5))
                .unwrap(),
        )
        .unwrap();
        assert_eq!(told["current"]["id"], readable[1]);

        let control = |control: serde_json::Value| {
            invoke(
                &webview,
                "audio_control",
                serde_json::json!({ "control": control }),
            )
            .unwrap()
        };
        assert_eq!(
            control(serde_json::json!({ "action": "toggle" }))["playing"],
            false
        );
        assert_eq!(
            control(serde_json::json!({ "action": "next" }))["current"]["id"],
            readable[2]
        );
        assert_eq!(
            control(serde_json::json!({ "action": "previous" }))["current"]["id"],
            readable[1]
        );
        assert_eq!(
            control(serde_json::json!({ "action": "jump", "position": 0 }))["at"],
            0
        );
        // A silent output never plays, nor seeks: the answer comes all the same.
        assert!(control(serde_json::json!({ "action": "seek", "ms": 500 }))["positionMs"].is_u64());
        assert_eq!(
            control(serde_json::json!({
                "action": "move",
                "rows": [{ "position": 0, "id": readable[0] }],
                "before": 3,
            }))["at"],
            2
        );
        assert_eq!(
            control(serde_json::json!({ "action": "volume", "volume": 0.25 }))["volume"],
            0.25
        );
        assert_eq!(
            control(serde_json::json!({ "action": "mute", "muted": true }))["muted"],
            true
        );
        assert_eq!(
            control(serde_json::json!({ "action": "repeat", "repeat": "one" }))["repeat"],
            "one"
        );
        assert_eq!(
            control(serde_json::json!({ "action": "shuffle", "shuffle": true }))["shuffle"],
            true
        );
        // KAN-75: « Lecture », « Arrêt après ce morceau », the stops, ± 5 s.
        assert_eq!(
            control(serde_json::json!({ "action": "play" }))["playing"],
            true
        );
        assert_eq!(
            control(serde_json::json!({ "action": "stopAfter", "on": true }))["stopAfter"],
            true
        );
        let stopped = control(serde_json::json!({ "action": "stop" }));
        assert_eq!(
            serde_json::json!([
                stopped["playing"],
                stopped["stopAfter"],
                stopped["positionMs"]
            ]),
            serde_json::json!([false, false, 0])
        );
        assert_eq!(
            control(serde_json::json!({ "action": "fadeOut" }))["playing"],
            false
        );
        for ms in [-5000, 5000] {
            let moved = control(serde_json::json!({ "action": "seekBy", "ms": ms }));
            assert!(moved["positionMs"].is_u64());
        }
        // Played again: the track loaded, with its gain.
        control(serde_json::json!({ "action": "play" }));
        // KAN-63: evened out by default; the fixtures have no ReplayGain.
        let state = invoke(&webview, "audio_state", serde_json::json!({})).unwrap();
        assert_eq!(
            state["leveling"],
            serde_json::json!({ "mode": "auto", "preampDb": 0.0, "fallbackDb": -6.0 })
        );
        assert_eq!(state["gain"]["source"], "fallback");
        assert_eq!(state["gain"]["db"], -6.0);
        let leveled = control(serde_json::json!({
            "action": "leveling",
            "leveling": { "mode": "off", "preampDb": 3.0, "fallbackDb": -40.0 },
        }));
        assert_eq!(leveled["leveling"]["mode"], "off");
        assert_eq!(leveled["leveling"]["fallbackDb"], -12.0);
        assert_eq!(leveled["gain"]["source"], "off");
        let queue = invoke(
            &webview,
            "audio_queue",
            serde_json::json!({ "from": 1, "count": 100 }),
        )
        .unwrap();
        assert_eq!(queue.as_array().unwrap().len(), readable.len() - 1);
        // KAN-87: the whole queue's ids, in its order, for a playlist.
        let all = invoke(&webview, "audio_queue_ids", serde_json::json!({})).unwrap();
        assert_eq!(all.as_array().unwrap().len(), readable.len());
        assert_eq!(all[1], queue[0]["id"]);
        let past = invoke(
            &webview,
            "audio_queue",
            serde_json::json!({ "from": 99, "count": 5 }),
        )
        .unwrap();
        assert_eq!(past, serde_json::json!([]));
        assert!(queue[0]["title"].is_string());
        assert_eq!(queue[0]["skip"], serde_json::Value::Null);
        assert!(queue[0].get("path").is_none(), "no path goes to the window");
        // KAN-71: what plays next, shuffled too, in the order it plays:
        // « Suivant » brings the first.
        let coming = invoke(
            &webview,
            "audio_coming",
            serde_json::json!({ "count": 100 }),
        )
        .unwrap();
        let coming: Vec<i64> = coming
            .as_array()
            .unwrap()
            .iter()
            .map(|track| track["id"].as_i64().unwrap())
            .collect();
        assert_eq!(coming.len(), readable.len() - 1);
        assert_eq!(
            control(serde_json::json!({ "action": "next" }))["current"]["id"],
            coming[0]
        );
        let one = invoke(&webview, "audio_coming", serde_json::json!({ "count": 1 })).unwrap();
        assert_eq!(one.as_array().unwrap().len(), 1);
        assert_eq!(one[0]["id"], coming[1]);
        // KAN-175: its place in the queue, to go to it.
        let all = invoke(&webview, "audio_queue_ids", serde_json::json!({})).unwrap();
        let place = usize::try_from(one[0]["position"].as_u64().unwrap()).unwrap();
        assert_eq!(all[place], coming[1]);
        assert!(one[0].get("path").is_none(), "no path goes to the window");
        // A row whose track moved since names another: nothing done (KAN-89).
        let state = control(serde_json::json!({ "action": "toggle" }));
        let first = invoke(
            &webview,
            "audio_queue",
            serde_json::json!({ "from": 0, "count": 2 }),
        )
        .unwrap();
        let (first, second) = (first[0]["id"].clone(), first[1]["id"].clone());
        let row = |position: usize, id: &serde_json::Value| serde_json::json!({ "position": position, "id": id });
        for stale in [
            serde_json::json!({ "action": "remove", "rows": [row(0, &second)] }),
            serde_json::json!({ "action": "removeAfter", "row": row(0, &second) }),
            serde_json::json!({ "action": "jump", "position": 0, "id": second }),
            serde_json::json!({
                "action": "move", "rows": [row(0, &second), row(1, &second)], "before": 0,
            }),
        ] {
            let after = control(stale);
            assert_eq!(after["queueLength"], state["queueLength"]);
            assert_eq!(after["at"], state["at"]);
            assert_eq!(after["queueVersion"], state["queueVersion"]);
        }
        assert_eq!(
            control(serde_json::json!({
                "action": "remove", "rows": [row(0, &first), row(9, &first)],
            }))["queueLength"],
            readable.len() - 1
        );
        // KAN-175: « Annuler », then « Retirer la suite ».
        let back = control(serde_json::json!({ "action": "refill" }));
        assert_eq!(back["queueLength"], readable.len());
        assert_eq!(back["canRefill"], false);
        control(serde_json::json!({ "action": "jump", "position": 0 }));
        let short = control(serde_json::json!({ "action": "removeAfter", "row": row(0, &first) }));
        assert_eq!(short["queueLength"], 1);
        assert_eq!(short["canRefill"], true);
        let cleared = control(serde_json::json!({ "action": "clear" }));
        assert_eq!(cleared["queueLength"], 0);
        assert_eq!(cleared["current"], serde_json::Value::Null);
        // Another player played: Kanade's own paused (nothing to pause here).
        let unknown = invoke(
            &webview,
            "tracks_play",
            serde_json::json!({ "ids": [9999], "enqueue": false, "allowOnline": false }),
        );
        assert_eq!(unknown.unwrap_err()["code"], "track_not_found");
    }

    /// KAN-79: the waves behind the player's bar, measured once the window
    /// looks, and told to it as their bands.
    #[test]
    fn the_window_hears_the_sound_bands_once_it_looks() {
        use std::sync::mpsc;
        use tauri::Listener;

        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![audio_scope])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let speakers = Speakers::silent();
        let scope = speakers.scope();
        app.manage(SoundScope::start(app.handle(), speakers.scope()));
        let (told, heard) = mpsc::channel();
        app.listen_any(PLAYER_SCOPE, move |event| {
            let _ = told.send(event.payload().to_owned());
        });
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        invoke(&webview, "audio_scope", serde_json::json!({ "on": true })).unwrap();
        assert!(scope.wanted());
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        let bands = loop {
            // A loud low hum, as the output would give it.
            let hum: Vec<f32> = (0..256)
                .map(|i| if i % 64 < 32 { 0.5 } else { -0.5 })
                .collect();
            for _ in 0..8 {
                scope.take(&hum, 44_100, std::time::Instant::now());
            }
            if let Ok(payload) = heard.recv_timeout(std::time::Duration::from_millis(50)) {
                let bands: Vec<u8> = serde_json::from_str(&payload).unwrap();
                if bands.iter().any(|&level| level > 0) {
                    break bands;
                }
            }
            assert!(std::time::Instant::now() < deadline, "never told");
        };
        assert_eq!(bands.len(), crate::audio::scope::BANDS);
        invoke(&webview, "audio_scope", serde_json::json!({ "on": false })).unwrap();
        assert!(!scope.wanted());
    }

    /// A track gone from the index shows in the queue without a title.
    #[test]
    fn a_track_gone_from_the_index_stays_in_the_queue_untitled() {
        let dir = tempfile::tempdir().unwrap();
        let libraries = libraries(dir.path());
        let entries = libraries
            .get()
            .unwrap()
            .queue_entries(&[TrackId(7)])
            .unwrap();
        assert_eq!(entries[0].title, "");
        assert_eq!(entries[0].skip, Some(Skip::Gone));
    }

    /// KAN-7: the tags written through Tauri, their progress heard, the
    /// change undone; a value no tag can hold refused before any file.
    #[test]
    fn the_tags_are_written_and_undone_through_tauri() {
        use crate::library::track::tests::{FIXTURES, tagged_copy};
        use std::sync::{Arc, Mutex};
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        for (file, _) in FIXTURES {
            tagged_copy(file, &music.join(file), "So What");
        }
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                tags_write,
                tags_write_each,
                tags_write_ratings,
                tags_undo,
                tags_cancel,
                tags_last_change,
                tags_history,
                tags_change_files,
                tracks_list,
                tracks_mark,
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let heard = Arc::new(Mutex::new(Vec::new()));
        let told = Arc::clone(&heard);
        app.listen_any(TAGS_PROGRESS, move |event| {
            told.lock().unwrap().push(event.payload().to_owned());
        });
        let data = dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        let service = LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            Recorder::default(),
            TooBroad::default(),
        );
        service.add(&music).unwrap();
        service.wait_idle();
        app.manage(Libraries(Some(Arc::new(service))));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let rows = invoke(&webview, "tracks_list", serde_json::json!({})).unwrap();
        let ids: Vec<i64> = rows
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row[0].as_i64().unwrap())
            .collect();
        assert_eq!(ids.len(), FIXTURES.len());

        assert_eq!(
            invoke(
                &webview,
                "tags_write",
                serde_json::json!({ "ids": ids, "fields": { "year": "59" } })
            )
            .unwrap_err(),
            serde_json::json!({ "code": "invalid_tag", "field": "year" })
        );
        assert_eq!(
            invoke(&webview, "tags_last_change", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        let report = invoke(
            &webview,
            "tags_write",
            serde_json::json!({
                "ids": ids,
                "fields": { "title": "Blue in Green", "albumArtist": "" }
            }),
        )
        .unwrap();
        assert_eq!(report["written"], FIXTURES.len());
        assert_eq!(report["refused"], serde_json::json!([]));
        assert_eq!(report["cancelled"], false);
        let last = heard.lock().unwrap().last().cloned().unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&last).unwrap(),
            serde_json::json!({ "done": FIXTURES.len(), "total": FIXTURES.len() })
        );
        let change = invoke(&webview, "tags_last_change", serde_json::json!({})).unwrap();
        assert_eq!(change["files"], FIXTURES.len());
        assert!(change["doneMs"].as_i64().unwrap() > 0);

        assert_eq!(
            invoke(&webview, "tags_cancel", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        let undone = invoke(&webview, "tags_undo", serde_json::json!({})).unwrap();
        assert_eq!(undone["written"], FIXTURES.len());
        assert_eq!(
            invoke(&webview, "tags_undo", serde_json::json!({})).unwrap_err(),
            serde_json::json!({ "code": "nothing_to_undo" })
        );

        // KAN-53: each file its own fields, every value checked before any
        // file is written, then one change undone as the others.
        let each = |second: &str| {
            serde_json::json!({ "files": [
                { "id": ids[0], "fields": { "track": "1", "title": "One" } },
                { "id": ids[1], "fields": { "track": second } },
            ] })
        };
        assert_eq!(
            invoke(&webview, "tags_write_each", each("0")).unwrap_err(),
            serde_json::json!({ "code": "invalid_tag", "field": "track" })
        );
        assert_eq!(
            invoke(&webview, "tags_last_change", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        let report = invoke(&webview, "tags_write_each", each("2")).unwrap();
        assert_eq!(report["written"], 2);
        let rows = invoke(&webview, "tracks_list", serde_json::json!({})).unwrap();
        let numbered: Vec<(serde_json::Value, serde_json::Value)> = rows
            .as_array()
            .unwrap()
            .iter()
            .take(2)
            .map(|row| (row[5].clone(), row[9].clone()))
            .collect();
        assert_eq!(
            numbered,
            [("One".into(), 1.into()), ("So What".into(), 2.into())]
        );
        let change = invoke(&webview, "tags_last_change", serde_json::json!({})).unwrap();
        assert_eq!(change["files"], 2);
        let undone = invoke(&webview, "tags_undo", serde_json::json!({})).unwrap();
        assert_eq!(undone["written"], 2);

        // KAN-54: the history, the last change first, its files with their
        // values, a page at a time; an older change undone by its id.
        let history = invoke(&webview, "tags_history", serde_json::json!({})).unwrap();
        assert_eq!(history.as_array().unwrap().len(), 2);
        assert_eq!(history[0]["keys"], serde_json::json!(["title", "track"]));
        assert!(history[0]["undoneMs"].as_i64().is_some());
        assert_eq!(history[1]["keys"][0], "title");
        let numbering = serde_json::json!({ "change": history[0]["id"] });
        let files = invoke(&webview, "tags_change_files", numbering).unwrap();
        assert_eq!(files["total"], 2);
        assert_eq!(files["files"][0]["id"], ids[0]);
        assert_eq!(
            files["files"][0]["after"]["title"],
            serde_json::json!(["One"])
        );
        let page = serde_json::json!({ "change": history[0]["id"], "from": 1 });
        let page = invoke(&webview, "tags_change_files", page).unwrap();
        assert_eq!(page["files"].as_array().unwrap().len(), 1);
        assert_eq!(
            invoke(
                &webview,
                "tags_undo",
                serde_json::json!({ "change": history[0]["id"] })
            )
            .unwrap_err(),
            serde_json::json!({ "code": "nothing_to_undo" })
        );
        let write = |id: i64, fields: serde_json::Value| {
            invoke(
                &webview,
                "tags_write",
                serde_json::json!({ "ids": [id], "fields": fields }),
            )
            .unwrap();
            invoke(&webview, "tags_last_change", serde_json::json!({})).unwrap()["id"].clone()
        };
        let older = write(ids[0], serde_json::json!({ "title": "Older" }));
        let later = write(ids[1], serde_json::json!({ "genre": "Bebop" }));
        let undone = invoke(
            &webview,
            "tags_undo",
            serde_json::json!({ "change": older }),
        )
        .unwrap();
        assert_eq!(undone["written"], 1);
        let last = invoke(&webview, "tags_last_change", serde_json::json!({})).unwrap();
        assert_eq!(last["id"], later);
        invoke(&webview, "tags_undo", serde_json::json!({})).unwrap();

        // KAN-49: the ratings written, every rated track or those asked.
        let none = invoke(&webview, "tags_write_ratings", serde_json::json!({})).unwrap();
        assert_eq!(none["written"], 0);
        invoke(
            &webview,
            "tracks_mark",
            serde_json::json!({ "ids": ids, "favorite": null, "rating": 4 }),
        )
        .unwrap();
        let all = invoke(&webview, "tags_write_ratings", serde_json::json!({})).unwrap();
        assert_eq!(all["written"], FIXTURES.len());
        assert_eq!(all["refused"], serde_json::json!([]));
        invoke(
            &webview,
            "tracks_mark",
            serde_json::json!({ "ids": [ids[0]], "favorite": null, "rating": 2 }),
        )
        .unwrap();
        let one = invoke(
            &webview,
            "tags_write_ratings",
            serde_json::json!({ "ids": [ids[0], ids[0], ids[1]] }),
        )
        .unwrap();
        assert_eq!(
            (one["written"].clone(), one["unchanged"].clone()),
            (1.into(), 1.into())
        );
        let rows = invoke(&webview, "tracks_list", serde_json::json!({})).unwrap();
        let path = rows.as_array().unwrap()[0][4].as_str().unwrap().to_owned();
        let read = crate::library::track::read_track(
            std::path::Path::new(&path),
            crate::library::track::tests::stamp_of(std::path::Path::new(&path)),
        )
        .unwrap();
        assert_eq!(read.details.rating, Some(2), "{path}");
    }

    /// KAN-29: the tidying through Tauri: what it opens with, its preview,
    /// the files moved with their progress heard, then put back.
    #[test]
    fn the_files_are_tidied_and_put_back_through_tauri() {
        use crate::library::tidy::tests::{SO_WHAT, song};
        use std::sync::{Arc, Mutex};
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        song(&music, r"Rip\track01.flac", SO_WHAT);
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                tidy_state,
                tidy_preview,
                tidy_apply,
                tidy_undo,
                tidy_cancel,
                tracks_list,
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let heard = Arc::new(Mutex::new(Vec::new()));
        let told = Arc::clone(&heard);
        app.listen_any(TIDY_PROGRESS, move |event| {
            told.lock().unwrap().push(event.payload().to_owned());
        });
        let data = dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        let service = LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            Recorder::default(),
            TooBroad::default(),
        );
        service.add(&music).unwrap();
        service.wait_idle();
        app.manage(Libraries(Some(Arc::new(service))));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let rows = invoke(&webview, "tracks_list", serde_json::json!({})).unwrap();
        let ids = [rows[0][0].as_i64().unwrap()];

        let state = invoke(&webview, "tidy_state", serde_json::json!({})).unwrap();
        let template = crate::library::naming::DEFAULT_TEMPLATE;
        assert_eq!(state["template"], template);
        assert_eq!(state["templates"].as_array().unwrap().len(), 3);
        assert_eq!(state["last"], serde_json::Value::Null);
        assert_eq!(
            invoke(
                &webview,
                "tidy_preview",
                serde_json::json!({ "ids": ids, "template": "{album}" })
            )
            .unwrap_err(),
            serde_json::json!({ "code": "invalid_template", "problem": { "problem": "no_title" } })
        );
        let preview = invoke(
            &webview,
            "tidy_preview",
            serde_json::json!({ "ids": ids, "template": template }),
        )
        .unwrap();
        assert_eq!(
            preview,
            serde_json::json!({
                "moves": [{
                    "id": ids[0],
                    "library": "Musique",
                    "from": r"Rip\track01.flac",
                    "to": r"Miles Davis\1959 - Kind of Blue\01 - So What.flac",
                    "left": null
                }],
                "unchanged": 0
            })
        );
        let report = invoke(
            &webview,
            "tidy_apply",
            serde_json::json!({ "ids": ids, "template": template }),
        )
        .unwrap();
        assert_eq!(
            report,
            serde_json::json!({
                "moved": 1,
                "neighbours": 0,
                "unchanged": 0,
                "left": [],
                "moreLeft": 0,
                "foldersRemoved": 1,
                "cancelled": false
            })
        );
        assert!(
            music
                .join(r"Miles Davis\1959 - Kind of Blue\01 - So What.flac")
                .is_file()
        );
        let last = heard.lock().unwrap().last().cloned().unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&last).unwrap(),
            serde_json::json!({ "done": 1, "total": 1 })
        );
        let state = invoke(&webview, "tidy_state", serde_json::json!({})).unwrap();
        assert_eq!(state["last"]["files"], 1);

        assert_eq!(
            invoke(&webview, "tidy_cancel", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        let undone = invoke(&webview, "tidy_undo", serde_json::json!({})).unwrap();
        assert_eq!(undone["moved"], 1);
        assert!(music.join(r"Rip\track01.flac").is_file());
        assert_eq!(
            invoke(&webview, "tidy_undo", serde_json::json!({})).unwrap_err(),
            serde_json::json!({ "code": "nothing_to_tidy_back" })
        );
    }

    /// The playlists (KAN-31) and the covers (KAN-33) through Tauri: a
    /// playlist made, an image dropped on the window then written as the
    /// album's cover, undone, the cover extracted.
    #[test]
    fn the_playlists_and_the_covers_go_through_tauri() {
        use std::sync::mpsc;
        use std::time::Duration;
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        for name in ["a.mp3", "b.flac"] {
            crate::library::track::tests::tagged_copy(
                &format!("tone.{}", &name[2..]),
                &music.join(name),
                name,
            );
        }
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                playlists_get,
                playlists_edit,
                playlist_rule_preview,
                cover_pictures,
                cover_picture,
                cover_stage,
                cover_set,
                cover_extract,
                cover_undo,
                cover_last,
                cover_cancel,
                cover_lighten_preview,
                cover_lighten_stop,
                cover_lighten,
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (told, heard) = mpsc::channel();
        for name in [COVERS_PROGRESS, COVER_DROPPED, LIGHTEN_PROGRESS] {
            let told = told.clone();
            app.listen_any(name, move |event| {
                let _ = told.send((name, event.payload().to_owned()));
            });
        }
        let data = dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        let service = Arc::new(LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            TauriEvents(app.handle().clone()),
            TooBroad::default(),
        ));
        app.manage(Libraries(Some(Arc::clone(&service))));
        app.manage(CoverJournal(dir.path().join("cover-undo")));
        app.manage(StagedCover::default());
        app.manage(Lightening::default());
        service.add(&music).unwrap();
        service.wait_idle();
        let ids: Vec<i64> = service.tracks().unwrap().iter().map(|r| r.0).collect();
        // A folder of playlists, up to date.
        let lists = dir.path().join("Listes");
        fs::create_dir(&lists).unwrap();
        let (kept, folder_state) = mpsc::channel();
        let keeper = Keeper::start(&data, move |state: &FolderState| {
            let _ = kept.send(state.clone());
        });
        keeper.set_folder(Some(lists.clone())).unwrap();
        let until = |files: usize| loop {
            let state = folder_state.recv_timeout(Duration::from_secs(20)).unwrap();
            if state.updated_ms.is_some() && state.files == files {
                break;
            }
        };
        until(0);
        app.manage(PlaylistFolder(Some(keeper)));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let made = invoke(
            &webview,
            "playlists_edit",
            serde_json::json!({ "edit": { "kind": "create", "name": "Soir", "folder": null, "tracks": ids } }),
        )
        .unwrap();
        assert_eq!(made["added"], 2);
        // Its file follows within seconds, not within the minute (KAN-107).
        until(1);
        assert!(lists.join("Soir.m3u8").is_file());
        let all = invoke(&webview, "playlists_get", serde_json::json!({})).unwrap();
        assert_eq!(all["playlists"][0]["tracks"], serde_json::json!(ids));
        assert_eq!(all["auto"][0]["name"], "Ajouts récents");
        // A playlist by rule: what it would hold, then what it holds.
        let rule = serde_json::json!({ "formats": ["FLAC"] });
        let preview = invoke(
            &webview,
            "playlist_rule_preview",
            serde_json::json!({ "rule": rule }),
        )
        .unwrap();
        assert_eq!(preview["tracks"], 1);
        assert!(preview["durationMs"].as_i64().unwrap() > 0);
        assert!(preview["size"].as_i64().unwrap() > 0);
        let made = invoke(
            &webview,
            "playlists_edit",
            serde_json::json!({ "edit": { "kind": "createRule", "name": "Sans perte", "folder": null, "rule": rule } }),
        )
        .unwrap();
        assert_eq!(
            made["playlists"]["playlists"][1]["tracks"],
            serde_json::json!([ids[1]])
        );
        assert_eq!(
            made["playlists"]["playlists"][1]["rule"]["formats"],
            serde_json::json!(["FLAC"])
        );
        let refused = invoke(
            &webview,
            "playlists_edit",
            serde_json::json!({ "edit": { "kind": "setRule", "id": made["created"], "rule": {} } }),
        )
        .unwrap_err();
        assert_eq!(refused["code"], "invalid_rule");
        assert_eq!(refused["problem"], "empty");

        let found = invoke(
            &webview,
            "cover_pictures",
            serde_json::json!({ "ids": ids }),
        )
        .unwrap();
        assert_eq!(found["read"], 2);
        let key = found["pictures"][0]["key"].as_str().unwrap().to_owned();
        let thumbnail = raw_invoke(
            &webview,
            "cover_picture",
            tauri::ipc::InvokeBody::Json(
                serde_json::json!({ "ids": ids, "key": key, "size": "small" }),
            ),
        )
        .unwrap();
        assert!(
            matches!(thumbnail, tauri::ipc::InvokeResponseBody::Raw(ref jpeg) if jpeg.starts_with(&[0xFF, 0xD8]))
        );

        // An image dropped on the window becomes the cover to use.
        let image = dir.path().join("pochette.png");
        fs::write(&image, crate::library::track::tests::PNG_1X1).unwrap();
        on_window_event(
            &webview.as_ref().window(),
            &WindowEvent::DragDrop(tauri::DragDropEvent::Drop {
                paths: vec![image],
                position: tauri::PhysicalPosition::new(0.0, 0.0),
            }),
        );
        let (name, payload) = heard.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(
            (name, payload.as_str()),
            (COVER_DROPPED, r#"{"error":null}"#)
        );
        let report = invoke(
            &webview,
            "cover_set",
            serde_json::json!({ "ids": ids, "source": { "kind": "staged" } }),
        )
        .unwrap();
        assert_eq!(report["written"], 2);
        assert_eq!(
            heard.recv_timeout(Duration::from_secs(10)).unwrap().0,
            COVERS_PROGRESS
        );
        assert_eq!(
            invoke(&webview, "cover_last", serde_json::json!({})).unwrap()["files"],
            2
        );
        let undone = invoke(&webview, "cover_undo", serde_json::json!({})).unwrap();
        assert_eq!(undone["written"], 2);
        assert_eq!(
            invoke(&webview, "cover_last", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        let extracted =
            invoke(&webview, "cover_extract", serde_json::json!({ "ids": ids })).unwrap();
        assert_eq!(extracted["written"], serde_json::json!(["Musique"]));
        assert_eq!(
            invoke(&webview, "cover_cancel", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );

        // Covers made lighter (KAN-58): estimated, written, undone.
        while heard.try_recv().is_ok() {}
        let all = serde_json::json!({ "shrink": null, "strip": "all" });
        let preview = invoke(
            &webview,
            "cover_lighten_preview",
            serde_json::json!({ "ids": ids, "options": all }),
        )
        .unwrap();
        assert_eq!(
            (&preview["files"], &preview["removed"]),
            (&serde_json::json!(2), &serde_json::json!(2))
        );
        assert_eq!(
            heard.recv_timeout(Duration::from_secs(10)).unwrap().0,
            LIGHTEN_PROGRESS
        );
        let lightened = invoke(
            &webview,
            "cover_lighten",
            serde_json::json!({ "ids": ids, "options": all }),
        )
        .unwrap();
        assert_eq!(lightened["written"], 2);
        assert!(lightened["sizeAfter"].as_u64() < lightened["sizeBefore"].as_u64());
        assert_eq!(
            invoke(&webview, "cover_last", serde_json::json!({})).unwrap()["lightened"],
            true
        );
        let undone = invoke(&webview, "cover_undo", serde_json::json!({})).unwrap();
        assert_eq!(undone["written"], 2);
        assert_eq!(
            invoke(
                &webview,
                "cover_lighten_preview",
                serde_json::json!({ "ids": ids, "options": { "shrink": 900, "strip": "none" } }),
            )
            .unwrap_err(),
            serde_json::json!({ "code": "invalid_lighten" })
        );
        assert_eq!(
            invoke(&webview, "cover_lighten_stop", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );

        // A pasted image comes as the raw body; anything else is refused.
        raw_invoke(
            &webview,
            "cover_stage",
            tauri::ipc::InvokeBody::Raw(crate::library::track::tests::PNG_1X1.to_vec()),
        )
        .unwrap();
        assert!(app.state::<StagedCover>().take().is_some());
        assert_eq!(
            invoke(&webview, "cover_stage", serde_json::json!({})).unwrap_err(),
            serde_json::json!({ "code": "not_a_cover" })
        );
    }

    /// The folder to send to (KAN-34) comes from the dialog; a library's
    /// folder, or one holding a library, is refused; a closed dialog gives
    /// none. Then the sending goes through Tauri.
    #[test]
    fn music_is_sent_to_a_folder_chosen_in_the_dialog() {
        use std::sync::mpsc;
        use std::time::Duration;
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "A");
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music.clone()))).unwrap();
        libraries.get().unwrap().wait_idle();
        let chosen = SendFolder::default();
        assert_eq!(
            choose_send_folder(&libraries, &Answer(None), &chosen),
            Ok(None)
        );
        // Given as the dialog may give them: on GitHub's runners the temp
        // folder has a short name (RUNNER~1), the library its long one.
        fs::create_dir(music.join("Sous")).unwrap();
        for refused in [music.join("Sous"), dir.path().to_path_buf()] {
            assert!(matches!(
                choose_send_folder(&libraries, &Answer(Some(refused)), &chosen),
                Err(LibraryError::SendIntoLibrary { .. })
            ));
        }
        assert_eq!(chosen.get(), Err(LibraryError::NoSendFolder));
        let key = tempfile::tempdir().unwrap();
        let target =
            choose_send_folder(&libraries, &Answer(Some(key.path().to_path_buf())), &chosen)
                .unwrap()
                .unwrap();
        assert_eq!(
            target.folder,
            library_paths::normalize_root(key.path())
                .unwrap()
                .to_string_lossy()
        );
        assert!(target.free.is_some());

        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                send_state,
                send_preview,
                send_start,
                send_cancel
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (told, heard) = mpsc::channel();
        app.listen_any(SEND_PROGRESS, move |event| {
            let _ = told.send(event.payload().to_owned());
        });
        let id = libraries.get().unwrap().tracks().unwrap()[0].0;
        app.manage(libraries);
        app.manage(chosen);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let state = invoke(&webview, "send_state", serde_json::json!({})).unwrap();
        assert_eq!(state["templates"].as_array().unwrap().len(), 3);
        let request = serde_json::json!({
            "request": { "ids": [id], "template": state["template"] }
        });
        let preview = invoke(&webview, "send_preview", request.clone()).unwrap();
        assert_eq!(preview["copyFiles"], 1);
        let report = invoke(&webview, "send_start", request).unwrap();
        assert_eq!(report["copied"], 1);
        assert!(heard.recv_timeout(Duration::from_secs(10)).is_ok());
        assert_eq!(
            invoke(&webview, "send_cancel", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
    }

    /// What Windows says of the files sent to the phone, in the tests:
    /// on the phone only, as soon as written.
    struct Arrived;

    impl crate::library::phone::Cloud for Arrived {
        fn synced(&self, _: &Path) -> crate::library::phone::Synced {
            crate::library::phone::Synced::OnPhone { here: false }
        }

        fn free(&self, _: &Path) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// KAN-61: the phone Windows shows is chosen by its name; a folder can
    /// be chosen in its place, never a library's. A sending goes to it at
    /// once, by the phone's template, and its files are followed.
    #[test]
    fn music_is_sent_to_the_phone_windows_shows() {
        use std::sync::mpsc;
        use std::time::Duration;
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "A");
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music.clone()))).unwrap();
        libraries.get().unwrap().wait_idle();
        let profile = dir.path().join("profile");
        let phone_music = profile
            .join("CrossDevice")
            .join("Pixel 8")
            .join("storage")
            .join("Music");
        fs::create_dir_all(&phone_music).unwrap();
        let data = dir.path().join("phone-data");
        fs::create_dir(&data).unwrap();

        assert!(choose_phone_folder(&libraries, &Answer(None), &Phones(None)).is_err());
        let (told, heard) = mpsc::channel();
        let phones = Phones(Some(Phone::start(
            &data,
            Some(profile.clone()),
            Arrived,
            move |following| {
                let _ = told.send(following);
            },
        )));
        assert_eq!(
            choose_phone_folder(&libraries, &Answer(None), &phones),
            Ok(None)
        );
        assert!(matches!(
            choose_phone_folder(&libraries, &Answer(Some(music)), &phones),
            Err(LibraryError::SendIntoLibrary { .. })
        ));
        let card = tempfile::tempdir().unwrap();
        let state = choose_phone_folder(
            &libraries,
            &Answer(Some(card.path().to_path_buf())),
            &phones,
        )
        .unwrap()
        .unwrap();
        assert!(matches!(
            state.to,
            Some(crate::library::phone::Place::Folder { here: true, .. })
        ));

        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                phone_get,
                phone_choose,
                phone_set,
                phone_send
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (progressed, progress) = mpsc::channel();
        app.listen_any(PHONE_PROGRESS, move |event| {
            let _ = progressed.send(event.payload().to_owned());
        });
        let id = libraries.get().unwrap().tracks().unwrap()[0].0;
        app.manage(libraries);
        app.manage(phones);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let state = invoke(&webview, "phone_get", serde_json::json!({})).unwrap();
        assert_eq!(state["phones"], serde_json::json!(["Pixel 8"]));
        assert_eq!(state["to"]["kind"], "folder");
        let state = invoke(
            &webview,
            "phone_choose",
            serde_json::json!({ "name": "Pixel 8" }),
        )
        .unwrap();
        assert_eq!(state["to"]["name"], "Pixel 8");
        assert!(
            invoke(
                &webview,
                "phone_choose",
                serde_json::json!({ "name": "Autre" })
            )
            .is_err()
        );
        assert!(
            invoke(
                &webview,
                "phone_set",
                serde_json::json!({ "template": "{album}", "playlists": true })
            )
            .is_err()
        );
        let state = invoke(
            &webview,
            "phone_set",
            serde_json::json!({ "template": "{titre}", "playlists": false }),
        )
        .unwrap();
        assert_eq!(state["playlists"], false);

        let report = invoke(
            &webview,
            "phone_send",
            serde_json::json!({ "request": { "ids": [id], "playlists": [] } }),
        )
        .unwrap();
        assert_eq!(report["copied"], 1);
        assert!(report.get("written").is_none());
        assert!(phone_music.join("A.mp3").is_file());
        assert!(progress.recv_timeout(Duration::from_secs(10)).is_ok());
        let freed = std::iter::from_fn(|| heard.recv_timeout(Duration::from_secs(10)).ok())
            .find(|f| f.freed == 1);
        assert!(freed.is_some());

        // The phone unlinked: said, nothing sent.
        fs::remove_dir_all(profile.join("CrossDevice").join("Pixel 8")).unwrap();
        let away = invoke(
            &webview,
            "phone_send",
            serde_json::json!({ "request": { "ids": [id] } }),
        )
        .unwrap_err();
        assert_eq!(away["code"], "phone_away");
    }

    /// The loudness through Tauri (KAN-35): an album previewed, measured and
    /// its gains written, its progress heard, the lists told to read again.
    #[test]
    fn the_loudness_of_an_album_is_measured_and_written() {
        use std::sync::mpsc;
        use std::time::Duration;
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        for file in ["tone.flac", "tone.mp3"] {
            crate::library::track::tests::tagged_copy(file, &music.join(file), file);
        }
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        libraries.get().unwrap().wait_idle();
        let ids: Vec<i64> = libraries
            .get()
            .unwrap()
            .tracks()
            .unwrap()
            .iter()
            .map(|r| r.0)
            .collect();

        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                loudness_preview,
                loudness_start,
                loudness_cancel
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (told, heard) = mpsc::channel();
        let progress = told.clone();
        app.listen_any(LOUDNESS_PROGRESS, move |_| {
            let _ = progress.send(LOUDNESS_PROGRESS);
        });
        app.listen_any(LIBRARIES_CHANGED, move |_| {
            let _ = told.send(LIBRARIES_CHANGED);
        });
        app.manage(libraries);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let request = serde_json::json!({
            "request": { "groups": [{ "ids": ids, "album": true }], "redo": false }
        });
        let preview = invoke(&webview, "loudness_preview", request.clone()).unwrap();
        assert_eq!(
            (preview["albums"].as_u64(), preview["files"].as_u64()),
            (Some(1), Some(2))
        );
        let report = invoke(&webview, "loudness_start", request.clone()).unwrap();
        assert_eq!(report["written"], 2);
        let mut told = Vec::new();
        while let Ok(name) = heard.recv_timeout(Duration::from_secs(10)) {
            told.push(name);
            if name == LIBRARIES_CHANGED {
                break;
            }
        }
        assert!(told.contains(&LOUDNESS_PROGRESS), "{told:?}");
        assert_eq!(told.last(), Some(&LIBRARIES_CHANGED), "{told:?}");
        // Done: the next time, nothing to measure, nothing changed.
        let again = invoke(&webview, "loudness_start", request).unwrap();
        assert_eq!(
            (again["written"].as_u64(), again["done"].as_u64()),
            (Some(0), Some(2))
        );
        assert_eq!(
            invoke(&webview, "loudness_cancel", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
    }

    /// KAN-95: the listens sent to ListenBrainz, through Tauri, with a fake
    /// network and a fake credential manager.
    #[test]
    fn the_sending_to_listenbrainz_goes_through_tauri() {
        use crate::online::fake::FakeWeb;
        use crate::secrets::fake::Drawer;
        use std::sync::mpsc;
        use std::time::Duration;
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "A");
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                listenbrainz_get,
                listenbrainz_connect,
                listenbrainz_control
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (told, states) = mpsc::channel();
        app.listen_any(LISTENBRAINZ, move |event| {
            let state: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let _ = told.send(state);
        });
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        let service = Arc::clone(libraries.0.as_ref().unwrap());
        service.wait_idle();
        let id = TrackId(service.tracks().unwrap()[0].0);
        // Before the sending is there, what is heard wakes nothing.
        wake_sending(app.handle(), Heard::Half(id));

        let web =
            FakeWeb::default().answer("submit-listens", &serde_json::json!({ "status": "ok" }));
        let secrets = Drawer::default();
        let sender = start_sending(app.handle(), &service, secrets.clone(), web);
        let account = FakeWeb::default().answer(
            "validate-token",
            &serde_json::json!({ "valid": true, "user_name": "melomane" }),
        );
        tauri::async_runtime::block_on(sender.connect(&account, "a-token")).unwrap();
        app.manage(ListenBrainz(Some(sender)));
        app.manage(Web::default());
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let wait_for = |sent: u64| loop {
            let state = states.recv_timeout(Duration::from_secs(20)).unwrap();
            if state["sent"] == sent {
                return state;
            }
        };
        let state = invoke(&webview, "listenbrainz_get", serde_json::json!({})).unwrap();
        assert_eq!(
            state,
            serde_json::json!({
                "user": "melomane", "on": true, "problem": null,
                "waiting": 0, "sent": 0, "refused": 0, "history": 0,
            })
        );
        let control = |what: &str| {
            let control = serde_json::json!({ "control": { "do": what } });
            invoke(&webview, "listenbrainz_control", control).unwrap()
        };
        // The playback counts, then is heard enough: it goes.
        let heard = |heard: Heard| {
            service.hear(heard, store::now_ms()).unwrap();
            wake_sending(app.handle(), heard);
        };
        heard(Heard::Played(id));
        heard(Heard::Half(id));
        wait_for(1);
        // Off, it stays here; then it goes with the history, when asked.
        assert_eq!(control("off")["on"], false);
        heard(Heard::Played(id));
        heard(Heard::Half(id));
        let state = control("on");
        assert_eq!(
            (&state["on"], &state["history"]),
            (&true.into(), &1.into()),
            "{state}"
        );
        control("history");
        wait_for(2);
        assert_eq!(control("again")["problem"], serde_json::Value::Null);
        // What is no token is refused before any network.
        assert_eq!(
            invoke(
                &webview,
                "listenbrainz_connect",
                serde_json::json!({ "token": "pas un jeton" })
            ),
            Err(serde_json::json!({ "code": "listenbrainz_token" }))
        );
        assert_eq!(control("disconnect")["user"], serde_json::Value::Null);
        assert_eq!(*secrets.kept.lock().unwrap(), None);
    }

    /// Without its database, Kanade sends nothing and says why.
    #[test]
    fn nothing_is_sent_to_listenbrainz_without_the_database() {
        let refused = ListenBrainz(None).get().map(|_| ()).unwrap_err();
        assert!(matches!(refused, LibraryError::Database { .. }));
    }

    /// The duplicates through Tauri (KAN-9): the same file twice is found;
    /// nothing sent to the bin, nothing to undo. Sending to the bin itself
    /// is tested with a folder (duplicates/tests.rs): never the user's bin.
    #[test]
    fn the_duplicates_go_through_tauri() {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "A");
        fs::copy(music.join("a.mp3"), music.join("a (1).mp3")).unwrap();
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                duplicates_find,
                duplicates_last,
                duplicates_undo,
                tracks_trash
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        libraries.get().unwrap().wait_idle();
        app.manage(libraries);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let found = invoke(&webview, "duplicates_find", serde_json::json!({})).unwrap();
        assert_eq!(found["groups"][0]["kind"], "identical");
        assert_eq!(found["groups"][0]["ids"].as_array().unwrap().len(), 2);
        assert_eq!(found["unprinted"], 0);
        assert_eq!(
            invoke(&webview, "duplicates_last", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        // KAN-94: by id; one unknown never reaches the PC's recycle bin,
        // nor does an undo of nothing.
        let sent = invoke(
            &webview,
            "tracks_trash",
            serde_json::json!({ "ids": [999] }),
        )
        .unwrap();
        assert_eq!(sent["trashed"], 0);
        assert_eq!(sent["refused"][0]["refusal"]["code"], "gone");
        assert_eq!(
            invoke(&webview, "duplicates_undo", serde_json::json!({})).unwrap_err()["code"],
            "no_trash_change"
        );
    }

    /// The search of tags online through Tauri (KAN-30): refused while the
    /// setting is off, before any request; then an edition of the last
    /// search previewed and written, named by its identifier only.
    #[test]
    fn the_tags_found_online_go_through_tauri() {
        use crate::library::lookup::Lookup;
        use crate::library::musicbrainz::{Disc, Edition, EditionTrack};
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "A");
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                musicbrainz_search,
                musicbrainz_preview,
                musicbrainz_write
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music.clone()))).unwrap();
        libraries.get().unwrap().wait_idle();
        let id = TrackId(libraries.get().unwrap().tracks().unwrap()[0].0);
        app.manage(libraries);
        app.manage(Web::default());
        app.manage(StagedLookup::default());
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        assert_eq!(
            invoke(
                &webview,
                "musicbrainz_search",
                serde_json::json!({ "ids": [id] })
            ),
            Err(serde_json::json!({ "code": "online_off" }))
        );
        let release = "b84ee12a-09ef-421b-82de-0441a926375b";
        assert_eq!(
            invoke(
                &webview,
                "musicbrainz_preview",
                serde_json::json!({ "release": release })
            ),
            Err(serde_json::json!({ "code": "unknown_edition" })),
            "no search made"
        );
        // The fixture is track 3 of disc 2.
        let edition = Edition {
            id: release.into(),
            group: "c84ee12a-09ef-421b-82de-0441a926375b".into(),
            title: "Kind of Blue".into(),
            artist: "Miles Davis".into(),
            artist_id: None,
            date: Some("1959-08-17".into()),
            country: None,
            status: None,
            formats: vec![],
            covers: 0,
            discs: vec![Disc {
                number: 2,
                tracks: vec![EditionTrack {
                    disc: 2,
                    number: 3,
                    title: "Blue in Green".into(),
                    artist: "Miles Davis".into(),
                    artist_id: None,
                    length_ms: None,
                    recording: None,
                    id: None,
                }],
            }],
        };
        *app.state::<StagedLookup>().slot() = Some(Lookup {
            tracks: vec![id],
            editions: vec![edition],
        });
        let rows = invoke(
            &webview,
            "musicbrainz_preview",
            serde_json::json!({ "release": release }),
        )
        .unwrap();
        assert_eq!(rows[0]["before"]["title"], "A");
        assert_eq!(rows[0]["after"]["title"], "Blue in Green");
        assert_eq!(rows[0]["after"]["albumArtist"], "Miles Davis");
        let report = invoke(
            &webview,
            "musicbrainz_write",
            serde_json::json!({ "release": release, "fields": ["title"] }),
        )
        .unwrap();
        assert_eq!(report["written"], 1);
        let file = lofty::read_from_path(music.join("a.mp3")).unwrap();
        let tag = lofty::file::TaggedFileExt::primary_tag(&file).unwrap();
        let text = |key| tag.get_string(key);
        assert_eq!(text(lofty::tag::ItemKey::TrackTitle), Some("Blue in Green"));
        assert_eq!(
            text(lofty::tag::ItemKey::MusicBrainzReleaseId),
            Some(release)
        );
        assert_eq!(
            text(lofty::tag::ItemKey::AlbumTitle),
            Some("Test Album"),
            "not chosen"
        );
    }

    /// The same, with a body of any kind and the answer as it comes.
    fn raw_invoke(
        webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        cmd: &str,
        body: tauri::ipc::InvokeBody,
    ) -> Result<tauri::ipc::InvokeResponseBody, serde_json::Value> {
        tauri::test::get_ipc_response(
            webview,
            tauri::webview::InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
                body,
                headers: tauri::http::HeaderMap::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_owned(),
            },
        )
    }

    /// Runs a command as the interface does, through Tauri's IPC.
    pub(crate) fn invoke(
        webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        cmd: &str,
        args: serde_json::Value,
    ) -> Result<serde_json::Value, serde_json::Value> {
        tauri::test::get_ipc_response(
            webview,
            tauri::webview::InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(args),
                headers: tauri::http::HeaderMap::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_owned(),
            },
        )
        .map(|body| body.deserialize().unwrap())
    }

    /// The whole path of a library through Tauri: dropped on the window,
    /// listed, renamed, scanned, removed; the settings; the events.
    #[test]
    fn the_commands_and_events_go_through_tauri() {
        use std::sync::mpsc;
        use std::time::Duration;
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                libraries_list,
                library_rename,
                library_set_watch,
                library_remove,
                library_scan,
                library_cancel_scan,
                library_errors,
                settings_get,
                settings_set,
                backup_before_update,
                update_installing,
                update_unfinished,
                tracks_list,
                track_view_get,
                track_view_set,
                album_view_get,
                album_view_set,
                health_ignored_get,
                health_ignored_set,
                tracks_without_folder_cover,
                health_details,
                tracks_mark,
                tracks_merge_counts,
                listening_history,
                favorites_count,
                players_list,
                player_set,
                player_icon,
                tracks_play,
                track_open_with,
                library_include_folder,
                library_set_excluded_extensions,
                track_exclude_folder,
                handed::handed_libraries,
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (told, heard) = mpsc::channel();
        for name in [LIBRARIES_CHANGED, SCAN_PROGRESS, handed::FILES_DROPPED] {
            let told = told.clone();
            app.listen_any(name, move |event| {
                let _ = told.send((name, event.payload().to_owned()));
            });
        }
        let data = dir.path().join("data");
        let opened = store::open(&data, store::now_ms()).unwrap();
        app.manage(Libraries(Some(Arc::new(LibraryService::new(
            store::connect(opened.index, &data).unwrap(),
            TauriEvents(app.handle().clone()),
            TooBroad::default(),
        )))));
        app.manage(Playlists(dir.path().join("playlists")));
        app.manage(Audio(None));
        app.manage(handed::Handed::default());
        // Never the user's own pins.
        app.manage(Pins(Some(dir.path().join("pins"))));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let wait_idle = || app.state::<Libraries>().get().unwrap().wait_idle();

        // A file dragged over the window adds nothing; a folder dropped is
        // kept, and becomes a library once the window says it fell there
        // (KAN-74).
        on_window_event(&webview.as_ref().window(), &WindowEvent::Focused(true));
        on_window_event(
            &webview.as_ref().window(),
            &WindowEvent::DragDrop(tauri::DragDropEvent::Drop {
                paths: vec![music],
                position: tauri::PhysicalPosition::new(0.0, 0.0),
            }),
        );
        let dropped = loop {
            let (name, payload) = heard.recv_timeout(Duration::from_secs(10)).unwrap();
            if name == handed::FILES_DROPPED {
                break payload;
            }
        };
        let batch: serde_json::Value = serde_json::from_str(&dropped).unwrap();
        let report = invoke(
            &webview,
            "handed_libraries",
            serde_json::json!({ "batch": batch["batch"] }),
        )
        .unwrap();
        assert_eq!(report["added"][0]["name"], "Musique", "{report}");
        wait_idle();

        let list = invoke(&webview, "libraries_list", serde_json::json!({})).unwrap();
        let id = list[0]["id"].clone();
        assert_eq!(list[0]["scan"]["state"], "idle");
        let renamed = invoke(
            &webview,
            "library_rename",
            serde_json::json!({ "id": id, "name": "Jazz" }),
        )
        .unwrap();
        assert_eq!(renamed["name"], "Jazz");
        let listed = invoke(&webview, "libraries_list", serde_json::json!({})).unwrap();
        assert_eq!(listed[0]["watch"], true);
        assert_eq!(
            listed[0]["watcher"],
            serde_json::json!({ "state": "watching" })
        );
        let unwatched = invoke(
            &webview,
            "library_set_watch",
            serde_json::json!({ "id": id, "watch": false }),
        )
        .unwrap();
        assert_eq!(unwatched["watch"], false);
        let listed = invoke(&webview, "libraries_list", serde_json::json!({})).unwrap();
        assert_eq!(listed[0]["watcher"], serde_json::json!({ "state": "off" }));
        assert_eq!(
            invoke(
                &webview,
                "library_rename",
                serde_json::json!({ "id": id, "name": " " })
            )
            .unwrap_err(),
            serde_json::json!({ "code": "empty_name" })
        );
        let queued = invoke(
            &webview,
            "library_scan",
            serde_json::json!({ "id": id, "readOnlineOnly": false }),
        )
        .unwrap();
        assert_eq!(queued, true);
        invoke(
            &webview,
            "library_cancel_scan",
            serde_json::json!({ "id": id }),
        )
        .unwrap();
        wait_idle();
        let errors = invoke(&webview, "library_errors", serde_json::json!({ "id": id })).unwrap();
        assert_eq!(errors, serde_json::json!({ "errors": [], "omitted": 0 }));

        assert_eq!(
            invoke(&webview, "settings_get", serde_json::json!({})).unwrap(),
            serde_json::json!({
                "scanOnStartup": true,
                "ignoreArticles": true,
                "checkUpdates": true,
                "groupFeaturing": true,
                "onlineLookup": false,
                "autoListSize": 50,
                "followPlaying": true,
                "opensHome": true,
                "keys": {}
            })
        );
        invoke(
            &webview,
            "settings_set",
            serde_json::json!({ "settings": { "scanOnStartup": false, "checkUpdates": false } }),
        )
        .unwrap();
        assert_eq!(
            invoke(&webview, "settings_get", serde_json::json!({})).unwrap(),
            serde_json::json!({
                "scanOnStartup": false,
                "ignoreArticles": true,
                "checkUpdates": false,
                "groupFeaturing": true,
                "onlineLookup": false,
                "autoListSize": 50,
                "followPlaying": true,
                "opensHome": true,
                "keys": {}
            })
        );

        // Before an update installs: a copy of the database, with the others.
        assert_eq!(
            invoke(&webview, "backup_before_update", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        // Its installer starts, and Kanade again, on the same version: told
        // once.
        invoke(
            &webview,
            "update_installing",
            serde_json::json!({ "version": "99.0.0" }),
        )
        .unwrap();
        for told in [serde_json::json!("99.0.0"), serde_json::Value::Null] {
            assert_eq!(
                invoke(&webview, "update_unfinished", serde_json::json!({})).unwrap(),
                told
            );
        }
        let names: Vec<String> = store::backups(&data)
            .unwrap()
            .into_iter()
            .filter_map(|(_, path)| Some(path.file_name()?.to_str()?.to_owned()))
            .collect();
        assert!(names.iter().any(|n| n.ends_with("-update.db")), "{names:?}");

        // The list: an empty folder has no track; its columns as left.
        assert_eq!(
            invoke(&webview, "tracks_list", serde_json::json!({})).unwrap(),
            serde_json::json!([])
        );
        assert_eq!(
            invoke(&webview, "track_view_get", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        let view = serde_json::json!({
            "columns": [{ "id": "title", "width": 300, "visible": true }],
            "sort": { "column": "artist", "descending": false },
            "covers": true,
            "others": [{ "id": "year", "width": 80, "visible": true }],
        });
        assert_eq!(
            invoke(
                &webview,
                "track_view_set",
                serde_json::json!({ "view": view })
            )
            .unwrap(),
            view
        );
        assert_eq!(
            invoke(&webview, "track_view_get", serde_json::json!({})).unwrap(),
            view
        );
        // The albums' grid too.
        assert_eq!(
            invoke(&webview, "album_view_get", serde_json::json!({})).unwrap(),
            serde_json::Value::Null
        );
        let albums = serde_json::json!({
            "sort": { "column": "year", "descending": true },
            "size": 400,
        });
        assert_eq!(
            invoke(
                &webview,
                "album_view_set",
                serde_json::json!({ "view": albums })
            )
            .unwrap(),
            serde_json::json!({ "sort": { "column": "year", "descending": true }, "size": 320 })
        );
        assert_eq!(
            invoke(&webview, "album_view_get", serde_json::json!({})).unwrap()["size"],
            320
        );

        assert_eq!(
            invoke(
                &webview,
                "tracks_mark",
                serde_json::json!({ "ids": [9999], "favorite": true, "rating": null })
            )
            .unwrap(),
            0
        );
        // KAN-48: the listens of an imported file, merged by id.
        assert_eq!(
            invoke(
                &webview,
                "tracks_merge_counts",
                serde_json::json!({ "counts": [
                    { "id": 9999, "plays": 3, "playedMs": 5000, "skips": 1 }
                ] })
            )
            .unwrap(),
            0
        );
        assert_eq!(
            invoke(&webview, "favorites_count", serde_json::json!({})).unwrap(),
            0
        );
        // KAN-50: nothing played yet.
        assert_eq!(
            invoke(&webview, "listening_history", serde_json::json!({})).unwrap(),
            serde_json::json!({ "texts": [""], "listens": [], "hours": [] })
        );
        // KAN-43: what the library leaves out.
        let wav = invoke(
            &webview,
            "library_set_excluded_extensions",
            serde_json::json!({ "id": id, "extensions": ["WAV", "exe"] }),
        )
        .unwrap();
        assert_eq!(
            wav["exclusions"],
            serde_json::json!({ "folders": [], "extensions": ["wav"] })
        );
        let same = invoke(
            &webview,
            "library_include_folder",
            serde_json::json!({ "id": id, "folder": r"..\Windows" }),
        )
        .unwrap();
        assert_eq!(same["exclusions"], wav["exclusions"]);
        assert_eq!(
            invoke(
                &webview,
                "track_exclude_folder",
                serde_json::json!({ "id": 9999 })
            )
            .unwrap_err(),
            serde_json::json!({ "code": "track_not_found" })
        );
        wait_idle();
        // KAN-45: this Windows' players read, Windows' own chosen; a track
        // unknown starts nothing.
        let players = invoke(&webview, "players_list", serde_json::json!({})).unwrap();
        assert!(players["detected"].is_array());
        let own = invoke(&webview, "player_set", serde_json::json!({ "id": null })).unwrap();
        assert_eq!(own["chosen"]["kind"], "default");
        let kanade = invoke(
            &webview,
            "player_set",
            serde_json::json!({ "id": "builtin" }),
        )
        .unwrap();
        assert_eq!(kanade["chosen"]["kind"], "builtin");
        assert_eq!(
            invoke(&webview, "player_icon", serde_json::json!({ "id": "nope" })).unwrap_err(),
            serde_json::json!({ "code": "player_not_found" })
        );
        for (cmd, args) in [
            (
                "tracks_play",
                serde_json::json!({ "ids": [9999], "enqueue": false, "allowOnline": false }),
            ),
            ("track_open_with", serde_json::json!({ "id": 9999 })),
        ] {
            assert_eq!(
                invoke(&webview, cmd, args).unwrap_err(),
                serde_json::json!({ "code": "track_not_found" })
            );
        }
        assert_eq!(
            invoke(
                &webview,
                "health_ignored_set",
                serde_json::json!({ "ignored": ["track-gaps|album:a", "track-gaps|album:a"] })
            )
            .unwrap(),
            serde_json::json!(["track-gaps|album:a"])
        );
        assert_eq!(
            invoke(&webview, "health_ignored_get", serde_json::json!({})).unwrap(),
            serde_json::json!(["track-gaps|album:a"])
        );
        assert_eq!(
            invoke(
                &webview,
                "tracks_without_folder_cover",
                serde_json::json!({ "ids": [9999] })
            )
            .unwrap(),
            serde_json::json!([])
        );
        // KAN-47: no tidying yet, so no template and no file misnamed.
        let details = invoke(&webview, "health_details", serde_json::json!({})).unwrap();
        assert_eq!(
            (details["template"].clone(), details["misnamed"].clone()),
            (serde_json::Value::Null, serde_json::json!([]))
        );

        assert_eq!(
            invoke(&webview, "library_remove", serde_json::json!({ "id": id })).unwrap(),
            0
        );
        assert_eq!(
            invoke(&webview, "libraries_list", serde_json::json!({})).unwrap(),
            serde_json::json!([])
        );

        // The scans told the window as they went.
        let names: Vec<&str> = heard.try_iter().map(|(name, _)| name).collect();
        assert!(names.contains(&LIBRARIES_CHANGED), "{names:?}");
        assert!(names.contains(&SCAN_PROGRESS), "{names:?}");
    }

    #[test]
    fn the_progress_event_names_its_library() {
        let progress = ScanProgress {
            seen: 3,
            ..ScanProgress::default()
        };
        let json = serde_json::to_value(ProgressEvent {
            library_id: LibraryId(4),
            progress: &progress,
        })
        .unwrap();
        assert_eq!(json["libraryId"], 4);
        assert_eq!(json["progress"]["seen"], 3);
        assert_eq!(json["progress"]["folder"], "");
    }

    /// Cover Art Archive answering for an edition of « Test Album » (the
    /// fixtures' album): one front cover, its versions a PNG of one pixel.
    fn cover_art_archive(image: &[u8]) -> crate::online::fake::FakeWeb {
        use crate::library::musicbrainz::sample;
        crate::online::fake::FakeWeb::default()
            .raw("-250.jpg", image)
            .raw("-1200.jpg", image)
            .answer(
                "coverartarchive.org/release/",
                &serde_json::json!({ "images": [
                    { "id": 20, "front": true, "types": ["Front"], "thumbnails": { "1200": "" } }
                ] }),
            )
            .answer("query=", &sample::search(&[(1, 100)]))
            .answer(
                "release-group=",
                &sample::browse(vec![sample::release(
                    1,
                    "Test Album",
                    "Artist",
                    &[&[("Un", 1000)]],
                )]),
            )
    }

    /// « Chercher en ligne… » of the cover window (KAN-69): an edition, its
    /// images, one shown and picked, then written; nothing before the
    /// setting is on, nothing that the last search did not find.
    #[test]
    fn the_covers_found_online_are_listed_shown_and_written() {
        use crate::library::Settings;
        use crate::library::musicbrainz::sample::mbid;
        use crate::library::track::tests::PNG_1X1;
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "Un");
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        let service = libraries.get().unwrap();
        service.wait_idle();
        let ids = vec![TrackId(service.tracks().unwrap()[0].0)];
        let staged = StagedCover::default();
        let art = &staged.online;
        let web = cover_art_archive(PNG_1X1);
        let release = mbid(1);
        let online = CoverSource::Online {
            release: release.clone(),
            image: "20".into(),
        };

        assert_eq!(
            tauri::async_runtime::block_on(online_covers(&libraries, &web, art, &ids)),
            Err(LibraryError::OnlineOff)
        );
        service
            .save_settings(&Settings {
                online_lookup: true,
                ..Settings::default()
            })
            .unwrap();
        assert_eq!(
            tauri::async_runtime::block_on(online_images(&libraries, &web, art, &release)),
            Err(LibraryError::UnknownEdition),
            "no search made"
        );
        assert!(web.asked().is_empty());

        let editions =
            tauri::async_runtime::block_on(online_covers(&libraries, &web, art, &ids)).unwrap();
        assert_eq!(
            editions
                .iter()
                .map(|e| (e.id.clone(), e.covers))
                .collect::<Vec<_>>(),
            [(release.clone(), 2)]
        );
        let view = |size| {
            tauri::async_runtime::block_on(online_view(&libraries, &web, art, &release, "20", size))
        };
        assert_eq!(
            view(CoverSize::Small),
            Err(LibraryError::UnknownEdition),
            "its images not listed"
        );
        let images =
            tauri::async_runtime::block_on(online_images(&libraries, &web, art, &release)).unwrap();
        assert_eq!(images[0].id, "20");
        assert!(view(CoverSize::Small).unwrap().starts_with(&[0xFF, 0xD8]));
        assert_eq!(
            cover_of(&libraries, &Answer(None), &staged, &ids, &online),
            Err(LibraryError::UnknownEdition),
            "none picked"
        );

        let picked =
            tauri::async_runtime::block_on(online_pick(&libraries, &web, art, &release, "20"))
                .unwrap();
        assert_eq!(
            picked,
            PickedImage {
                width: Some(1),
                height: Some(1),
                bytes: PNG_1X1.len()
            }
        );
        let asked = web.asked().len();
        assert!(view(CoverSize::Large).unwrap().starts_with(&[0xFF, 0xD8]));
        assert_eq!(web.asked().len(), asked, "the image picked: not again");
        let cover = cover_of(&libraries, &Answer(None), &staged, &ids, &online)
            .unwrap()
            .unwrap();
        assert!(cover.starts_with(&[0xFF, 0xD8]), "made anew");
        assert!(web.asked().iter().all(crate::online::allowed));

        // Not an image: refused, the image picked before kept.
        let page = cover_art_archive(b"<html>busy</html>");
        assert_eq!(
            tauri::async_runtime::block_on(online_pick(&libraries, &page, art, &release, "20")),
            Err(LibraryError::NotACover)
        );
        assert_eq!(
            tauri::async_runtime::block_on(online_view(
                &libraries,
                &page,
                art,
                &release,
                "20",
                CoverSize::Small
            )),
            Err(LibraryError::NotACover)
        );
        assert!(cover_of(&libraries, &Answer(None), &staged, &ids, &online).is_ok());

        // A new search forgets the last one's images and the image picked.
        tauri::async_runtime::block_on(online_covers(&libraries, &web, art, &ids)).unwrap();
        assert_eq!(view(CoverSize::Large), Err(LibraryError::UnknownEdition));
        assert_eq!(
            cover_of(&libraries, &Answer(None), &staged, &ids, &online),
            Err(LibraryError::UnknownEdition)
        );
    }

    /// The commands of the covers found online, through Tauri: refused
    /// before a search; the image picked shown and written without the
    /// network.
    #[test]
    fn the_covers_found_online_go_through_tauri() {
        use crate::library::album_covers::PictureKind;
        use crate::library::musicbrainz::sample::mbid;
        use crate::library::track::tests::PNG_1X1;
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("Musique");
        fs::create_dir(&music).unwrap();
        crate::library::track::tests::tagged_copy("tone.mp3", &music.join("a.mp3"), "Un");
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                cover_online_search,
                cover_online_images,
                cover_online_pick,
                cover_online_view,
                cover_set
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let libraries = libraries(dir.path());
        add(&libraries, &Answer(Some(music))).unwrap();
        libraries.get().unwrap().wait_idle();
        let id = TrackId(libraries.get().unwrap().tracks().unwrap()[0].0);
        app.manage(libraries);
        app.manage(Web::default());
        app.manage(StagedCover::default());
        app.manage(CoverJournal(dir.path().join("cover-undo")));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let release = mbid(1);
        let picture = serde_json::json!({ "release": release, "image": "20" });
        assert_eq!(
            invoke(
                &webview,
                "cover_online_search",
                serde_json::json!({ "ids": [id] })
            ),
            Err(serde_json::json!({ "code": "online_off" }))
        );
        let unknown = Err(serde_json::json!({ "code": "unknown_edition" }));
        assert_eq!(
            invoke(
                &webview,
                "cover_online_images",
                serde_json::json!({ "release": release })
            ),
            unknown
        );
        assert_eq!(
            invoke(&webview, "cover_online_pick", picture.clone()),
            unknown
        );
        let mut large = picture.clone();
        large["size"] = "large".into();
        assert_eq!(
            invoke(&webview, "cover_online_view", large.clone()),
            unknown
        );
        let mut source = picture;
        source["kind"] = "online".into();
        let set = serde_json::json!({ "ids": [id], "source": source });
        assert_eq!(invoke(&webview, "cover_set", set.clone()), unknown);

        // As a search, its images and a pick would leave it.
        let art = &app.state::<StagedCover>().online;
        art.found(&[]);
        art.0.lock().unwrap().editions.push(release.clone());
        art.listed(
            &release,
            vec![OnlineImage {
                id: "20".into(),
                kind: PictureKind::Front,
                comment: None,
                large: 1200,
            }],
        );
        art.pick(Picked {
            release,
            image: "20".into(),
            bytes: PNG_1X1.to_vec(),
            view: vec![0xFF, 0xD8, 0xFF],
        });
        let view = tauri::test::get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: "cover_online_view".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(large),
                headers: tauri::http::HeaderMap::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_owned(),
            },
        )
        .unwrap();
        assert!(
            matches!(view, tauri::ipc::InvokeResponseBody::Raw(ref jpeg) if jpeg == &[0xFF, 0xD8, 0xFF])
        );
        let report = invoke(&webview, "cover_set", set).unwrap();
        assert_eq!(report["written"], 1);
    }
}
