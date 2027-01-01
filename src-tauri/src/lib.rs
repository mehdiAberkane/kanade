// Kanade reads files that come from anywhere: no unsafe code of its own,
// the memory-safety risks stay in the crates it depends on.
#![forbid(unsafe_code)]

mod audio;
mod background;
#[cfg(test)]
mod command_rules;
mod commands;
#[cfg(feature = "e2e")]
mod e2e;
mod handed;
mod hotkeys;
pub mod library;
mod media;
mod mini;
pub mod online;
mod pins;
mod player;
pub mod secrets;
pub mod store;
mod summary;
mod thumbs;
mod window;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use commands::{Background, Covers, Libraries, TauriEvents};
use library::{LibraryService, ScanEvents, TooBroad};
use store::{DatabaseStatus, StoreError};
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Version of the app, shown in the interface.
#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// How the database opened at launch: the interface says it when it was
/// restored, started empty or could not open.
#[tauri::command]
// Tauri hands a command its arguments by value, State included.
#[allow(clippy::needless_pass_by_value)]
fn database_status(status: tauri::State<'_, DatabaseStatus>) -> DatabaseStatus {
    status.inner().clone()
}

/// Opens the database in the app's local data folder
/// (`%LOCALAPPDATA%\fr.devsecopsforce.kanade`), which also restores it,
/// migrates it and takes the daily backup, then starts the libraries and,
/// if the settings say so, their scan. Without a database, the app still
/// starts and says why.
fn open_database(
    dir: Result<&Path, String>,
    events: impl ScanEvents,
) -> (DatabaseStatus, Libraries) {
    let opened = dir
        .map_err(|message| StoreError::Io { message })
        .and_then(|dir| {
            let opened = store::open(dir, store::now_ms())?;
            Ok((opened.status, store::connect(opened.index, dir)?))
        });
    match opened {
        Ok((status, connections)) => {
            let service = LibraryService::new(connections, events, TooBroad::from_env());
            // Settings that cannot be read: no scan at launch, the rest works.
            let _ = service.scan_on_startup();
            (status, Libraries(Some(Arc::new(service))))
        }
        Err(error) => (DatabaseStatus::Failed { error }, Libraries(None)),
    }
}

/// The folders of the database and of the cache: the app's own
/// (`%LOCALAPPDATA%\fr.devsecopsforce.kanade` for both).
#[cfg(not(feature = "e2e"))]
fn folders<R: Runtime>(app: &AppHandle<R>) -> (Result<PathBuf, String>, PathBuf) {
    let data = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string());
    let cache = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("kanade"));
    (data, cache)
}

/// The end-to-end test build: the folder the test gives, for both (e2e.rs).
#[cfg(feature = "e2e")]
fn folders<R: Runtime>(_: &AppHandle<R>) -> (Result<PathBuf, String>, PathBuf) {
    let data = e2e::data_dir();
    let cache = data
        .clone()
        .unwrap_or_else(|_| std::env::temp_dir().join("kanade-e2e"));
    (data, cache)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    // Under the Edge WebDriver, its options for WebView2 (e2e.rs).
    #[cfg(feature = "e2e")]
    let context = e2e::with_webdriver_options(context);
    // Files opened from the Explorer (KAN-74). Known before the windows are
    // made: the others of a selection arrive meanwhile (KAN-135).
    let args: Vec<_> = std::env::args_os().collect();
    let opened = handed::files_of(&args, &std::env::current_dir().unwrap_or_default());
    // One Kanade at a time, the first plugin: a second launch (a file opened
    // from the Explorer, KAN-74) hands its files to the one running, whose
    // window stays where it is (KAN-121).
    let builder = tauri::Builder::default()
        .manage(handed::Handed::launched(opened))
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            handed::second_launch(app, window::Desktop(app.clone()), &args, &cwd);
        }));
    // In-app updates from GitHub Releases: tauri.conf.json, plugins.updater.
    // Not in the end-to-end test build (e2e.rs).
    #[cfg(not(feature = "e2e"))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        // Restarts Kanade once an update is installed.
        .plugin(tauri_plugin_process::init())
        // Kanade closed from the Scène (KAN-158): before the next one, which
        // keeps the window's place.
        .plugin(window::scene_plugin())
        // The main window back where it was closed, at its size (KAN-67).
        .plugin(window::place_plugin())
        // Winamp's keys anywhere in Windows (KAN-75), taken only once the
        // user turns them on.
        .plugin(hotkeys::plugin())
        // The buttons of the window's thumbnail in the taskbar (KAN-70).
        .plugin(tauri_plugin_thumbar::init())
        .setup(|app| {
            // The plugin put it back as the window was made, before this.
            if let Some(main) = app.get_webview_window("main") {
                window::keep_in_view(&main, window::FIRST_SIZE);
            }
            let (data, cache) = folders(app.handle());
            let (status, libraries) = open_database(
                data.as_deref().map_err(Clone::clone),
                TauriEvents(app.handle().clone()),
            );
            app.manage(Background(
                data.as_ref().ok().map(|data| data.join("background.jpg")),
            ));
            app.manage(status);
            let covers = cache.join("cache").join("covers");
            // The built-in player, as it was left (KAN-8), and Windows' media
            // keys and flyout (KAN-55); the waves behind its bar (KAN-79).
            let speakers = audio::Speakers::default();
            app.manage(commands::SoundScope::start(app.handle(), speakers.scope()));
            // The listens sent to ListenBrainz, off until the user turns it
            // on (KAN-95): before the player, which says them.
            app.manage(commands::ListenBrainz(libraries.0.as_ref().map(
                |service| {
                    commands::start_sending(
                        app.handle(),
                        service,
                        secrets::Windows("listenbrainz"),
                        online::Web::default(),
                    )
                },
            )));
            app.manage(commands::Audio(libraries.0.as_ref().map(|service| {
                commands::start_player(app.handle(), service, speakers, &cache.join("cache"))
            })));
            let keys = hotkeys::GlobalKeys::new(hotkeys::Windows(app.handle().clone()));
            if let Some(service) = &libraries.0
                && service.global_keys().unwrap_or(false)
            {
                keys.set(true);
            }
            app.manage(keys);
            app.manage(libraries);
            app.manage(Covers(covers.clone()));
            app.manage(commands::Playlists(cache.join("cache").join("playlists")));
            app.manage(commands::CoverJournal(
                cache.join("cache").join("cover-undo"),
            ));
            app.manage(commands::StagedCover::default());
            app.manage(library::cover_lighten::Lightening::default());
            app.manage(commands::StagedBackup::default());
            // MusicBrainz, asked only when the user searches tags online (KAN-30).
            app.manage(online::Web::default());
            app.manage(commands::StagedLookup::default());
            app.manage(commands::SendFolder::default());
            // The folder of playlists kept up to date for other players
            // (KAN-57), on a thread of its own, with the database.
            let handle = app.handle().clone();
            app.manage(commands::PlaylistFolder(
                data.as_ref()
                    .ok()
                    .filter(|_| app.state::<Libraries>().0.is_some())
                    .map(|data| {
                        library::playlist_folder::Keeper::start(data, move |state| {
                            let _ = handle.emit(commands::PLAYLIST_FOLDER, state);
                        })
                    }),
            ));
            // The phone music is sent to, and the files on their way to it
            // (KAN-61), followed on a thread of its own.
            let handle = app.handle().clone();
            app.manage(commands::Phones(
                data.as_ref()
                    .ok()
                    .filter(|_| app.state::<Libraries>().0.is_some())
                    .map(|data| {
                        library::phone::Phone::start(
                            data,
                            std::env::var_os("USERPROFILE").map(PathBuf::from),
                            library::phone::Windows,
                            move |following| {
                                let _ = handle.emit(commands::PHONE_FOLLOWING, following);
                            },
                        )
                    }),
            ));
            // Kanade's taskbar pins given the icon of its exe (KAN-68), off the
            // main thread; again before an update installs.
            let pins = pins::folder();
            if let Some(folder) = &pins {
                let _ = pins::repair(folder.clone());
            }
            app.manage(commands::Pins(pins));
            // Files opened from the Explorer (KAN-74): played now that the
            // player is there; the window hears it when it asks.
            handed::started(app.handle());
            // The covers of tracks gone or changed, off the main thread.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if let Some(service) = &handle.state::<Libraries>().0 {
                    let _ = service.purge_covers(&covers);
                }
            });
            Ok(())
        })
        .on_window_event(commands::on_window_event)
        .invoke_handler(tauri::generate_handler![
            app_version,
            database_status,
            commands::libraries_list,
            commands::library_add,
            commands::library_rename,
            commands::library_set_watch,
            commands::library_remove,
            commands::library_scan,
            commands::library_cancel_scan,
            commands::library_relocate,
            commands::players_list,
            commands::player_set,
            commands::player_pick,
            commands::player_try,
            commands::player_icon,
            commands::tracks_play,
            commands::audio_add,
            commands::tracks_mix,
            commands::audio_continue,
            commands::audio_control,
            commands::audio_state,
            commands::audio_queue,
            commands::audio_queue_ids,
            commands::audio_coming,
            commands::audio_scope,
            commands::files_open,
            commands::hotkeys_get,
            commands::hotkeys_set,
            commands::track_open_with,
            commands::stats_save_text,
            commands::tracks_save_csv,
            commands::stats_save_image,
            commands::library_exclude_folder,
            commands::library_include_folder,
            commands::library_set_excluded_extensions,
            commands::track_exclude_folder,
            commands::library_errors,
            commands::library_export_errors,
            commands::settings_get,
            commands::settings_set,
            commands::backup_before_update,
            commands::update_installing,
            commands::update_unfinished,
            commands::track_cover,
            commands::tracks_list,
            commands::track_reveal,
            commands::library_reveal,
            commands::track_view_get,
            commands::track_view_set,
            commands::album_view_get,
            commands::album_view_set,
            commands::tracks_mark,
            commands::track_favorite,
            commands::tracks_merge_counts,
            commands::listening_history,
            commands::favorites_count,
            commands::listenbrainz_get,
            commands::listenbrainz_connect,
            commands::listenbrainz_control,
            commands::tags_write,
            commands::tags_write_each,
            commands::tags_write_ratings,
            commands::tags_undo,
            commands::tags_cancel,
            commands::tags_last_change,
            commands::tags_history,
            commands::tags_change_files,
            commands::musicbrainz_search,
            commands::musicbrainz_preview,
            commands::musicbrainz_write,
            commands::tidy_state,
            commands::tidy_preview,
            commands::tidy_apply,
            commands::tidy_undo,
            commands::tidy_cancel,
            commands::marks_export,
            commands::marks_import,
            commands::backup_export,
            commands::backup_open,
            commands::backup_preview,
            commands::backup_import,
            commands::backup_close,
            commands::playlists_get,
            commands::playlists_edit,
            commands::playlist_rule_preview,
            commands::phone_get,
            commands::phone_choose,
            commands::phone_pick_folder,
            commands::phone_set,
            commands::phone_send,
            commands::playlist_folder_get,
            commands::playlist_folder_pick,
            commands::playlist_folder_clear,
            commands::playlist_export,
            commands::playlist_import,
            commands::cover_pictures,
            commands::cover_picture,
            commands::cover_stage,
            commands::cover_set,
            commands::cover_extract,
            commands::cover_undo,
            commands::cover_last,
            commands::cover_cancel,
            commands::cover_lighten_preview,
            commands::cover_lighten_stop,
            commands::cover_lighten,
            commands::cover_online_search,
            commands::cover_online_images,
            commands::cover_online_pick,
            commands::cover_online_view,
            commands::duplicates_find,
            commands::duplicates_trash,
            commands::unreadable_trash,
            commands::tracks_trash,
            commands::duplicates_last,
            commands::duplicates_undo,
            commands::send_folder,
            commands::send_state,
            commands::send_preview,
            commands::send_start,
            commands::send_cancel,
            commands::loudness_preview,
            commands::loudness_start,
            commands::loudness_cancel,
            commands::health_ignored_get,
            commands::health_ignored_set,
            commands::tracks_without_folder_cover,
            commands::health_details,
            commands::appearance_get,
            commands::appearance_set,
            commands::background_get,
            commands::background_set,
            commands::background_clear,
            window::window_mica,
            window::window_full_screen,
            mini::mini_open,
            mini::mini_next,
            handed::handed_play,
            handed::handed_tracks,
            handed::handed_libraries,
            handed::handed_open_windows,
            handed::handed_unseen,
        ])
        .run(context)
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::scanner::Recorder;

    /// The updater settings that installed copies rely on: a wrong endpoint or
    /// key, and no update ever reaches them again.
    #[test]
    fn updates_come_signed_from_this_repository_releases() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &conf["plugins"]["updater"];
        assert_eq!(
            updater["endpoints"],
            serde_json::json!([
                "https://github.com/mehdiAberkane/kanade/releases/latest/download/latest.json"
            ])
        );
        // Base64 of "untrusted comment: minisign public key: ", the start of
        // every key `tauri signer generate` writes.
        let pubkey = updater["pubkey"].as_str().unwrap();
        assert!(
            pubkey.starts_with("dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6"),
            "{pubkey}"
        );
        // The installer shows its progress and asks nothing.
        assert_eq!(updater["windows"]["installMode"], "passive");
        // The release build writes the .sig files and latest.json.
        assert_eq!(conf["bundle"]["createUpdaterArtifacts"], true);
        // latest.json is not signed, only the installer is: the version
        // announced must be the one signed with the installer, or an older
        // genuine installer could come back under a newer number.
        assert_eq!(updater["requireSignedVersion"], true);
        // Never an older version.
        assert!(updater.get("allowDowngrades").is_none());
    }

    /// The signature of the Kanade 0.2.0 installer, as published in its
    /// latest.json: Kanade's key, `version:0.2.0` in its trusted comment.
    const SIGNED_0_2_0: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTMEtjZzA2WDN2cytSRzN3NGlyckc4R1hhOUtBbGJ6YTNmT012RFR0VjAyOEZNWjhzTVdGb0hrMmxRUjRYVXZaWG15aWdKVUlVM2JmcUw0aC92S2ZBZEFNaTNTVGp3WFFVPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk1NDU5OTA4CWZpbGU6S2FuYWRlXzAuMi4wX3g2NF9lbi1VUy5tc2kJdmVyc2lvbjowLjIuMApsQkozYWFSU3ZSS3NuRjVpUnZKTTZYM1hEaGRjYVczbXkvNnBKb1FQM0ZTbUxXTnFJTjRtL2o1V2kyQmpHWUprOGFCRWVFS3dHbWdSOHRDcUQ3eG5CZz09Cg==";

    /// The bytes `kanade`, signed by a throwaway key that is not Kanade's
    /// (made for this test, then deleted).
    const SIGNED_BY_ANOTHER_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUS1d6YS9QNUxpREx5QkdBQVY4UDMreFJBMWlSSjJZbG41TEQvTnVSUnVpV1FGejVSY1V6enIvRGNuQ241S0MzR3pZUFNJSVBLUWpGY3hJNjhoZkhqSk96Z3BXZUdOK2dVPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk1NTQ4ODAwCWZpbGU6cGF5bG9hZC50eHQKK1MwT1o1bCtydjZXQUJjLysvdUlJYlZxdWxoM3I3K05PUGFVdGhEVGRYV2ZmZEEySlZqaHQ5UFZwZHpFR3VBM0EyOXJBcER0eVpMb2U2ZW43VVlCQ2c9PQo=";

    /// The updater as installed copies run it, with the key and settings of
    /// tauri.conf.json: a release that is not newer is not offered, and an
    /// installer whose signature does not match, or comes from another key,
    /// is refused before anything is installed.
    #[test]
    fn updates_are_refused_when_older_or_wrongly_signed() {
        use tauri_plugin_updater::UpdaterExt;

        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context
            .config_mut()
            .plugins
            .0
            .insert("updater".into(), conf["plugins"]["updater"].clone());
        context.package_info_mut().version = env!("CARGO_PKG_VERSION").parse().unwrap();
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let updater = app.updater().unwrap();
        let release = |version: &str, signature: &str| {
            let platform = serde_json::json!({
                "url": "https://github.com/mehdiAberkane/kanade/releases/download/v0.2.0/Kanade_0.2.0_x64_en-US.msi",
                "signature": signature,
            });
            serde_json::json!({
                "version": version,
                "notes": "- KAN-1: something",
                "pub_date": "2026-11-23T18:51:49Z",
                "platforms": { "windows-x86_64": platform, "windows-x86_64-msi": platform },
            })
        };

        // Older or the same: not offered.
        for version in ["0.0.1", env!("CARGO_PKG_VERSION")] {
            let offered = updater
                .restore_update(release(version, SIGNED_0_2_0))
                .unwrap();
            assert!(offered.is_none(), "{version}");
        }
        // Newer, with Kanade's signature of another file: refused.
        let update = updater
            .restore_update(release("99.0.0", SIGNED_0_2_0))
            .unwrap()
            .unwrap();
        assert_eq!(update.body.as_deref(), Some("- KAN-1: something"));
        assert!(matches!(
            update.verify(b"not the installer"),
            Err(tauri_plugin_updater::Error::Minisign(_))
        ));
        // Newer, the file matches its signature, but the key is not Kanade's.
        let update = updater
            .restore_update(release("99.0.0", SIGNED_BY_ANOTHER_KEY))
            .unwrap()
            .unwrap();
        assert!(matches!(
            update.verify(b"kanade"),
            Err(tauri_plugin_updater::Error::Minisign(_))
        ));
    }

    #[test]
    fn app_version_is_a_semver_triple() {
        let parts: Vec<&str> = app_version().split('.').collect();
        assert_eq!(parts.len(), 3);
        assert!(parts.iter().all(|p| p.parse::<u32>().is_ok()));
    }

    #[test]
    fn the_database_opens_at_launch_and_says_how() {
        let dir = tempfile::tempdir().unwrap();
        let (status, libraries) = open_database(Ok(dir.path()), Recorder::default());
        assert_eq!(status, DatabaseStatus::Ready);
        assert!(dir.path().join(store::DB_FILE).exists());
        assert!(libraries.0.unwrap().list().unwrap().is_empty());

        // A database that cannot open: the interface is told why, and the
        // libraries are not there.
        let file = tempfile::NamedTempFile::new().unwrap();
        let (status, libraries) = open_database(Ok(file.path()), Recorder::default());
        assert!(matches!(
            status,
            DatabaseStatus::Failed {
                error: StoreError::Io { .. }
            }
        ));
        assert!(libraries.0.is_none());

        // No local data folder: the interface is told, the app still starts.
        let (status, _) =
            open_database(Err("no local data folder".to_owned()), Recorder::default());
        assert_eq!(
            status,
            DatabaseStatus::Failed {
                error: StoreError::Io {
                    message: "no local data folder".to_owned()
                }
            }
        );
    }
}
