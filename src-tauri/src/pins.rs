//! Kanade's taskbar pins keep their icon through updates (KAN-68).
//!
//! The installer (Tauri's MSI) makes the Start menu shortcut with the icon
//! `C:\Windows\Installer\{ProductCode}\ProductIcon`, and a pin is a copy of
//! that shortcut, in the user's `TASKBAR_PINS`. Each version is a new
//! product, whose update removes the old one's folder: the pin went blank.
//!
//! Kanade gives its pins the icon of its own exe, which stays where it is:
//! at start, and before an update installs (`backup_before_update`), so that
//! a pin made meanwhile is right before the old icon goes. Only a shortcut
//! that opens this very exe, with its icon from another file, is changed;
//! the other pins are only read.
//!
//! Read and written by Windows' own shell link (`IShellLink`,
//! `IPersistFile`), through winsafe: its unsafe code stays in the crate.
//! Explorer is not told (winsafe does not wrap `SHChangeNotify`): a pin
//! repaired while it showed blank is drawn again at its next refresh.

use std::path::{Path, PathBuf};
use std::thread::{self, JoinHandle};

use winsafe::{self as w, co, prelude::*};

use crate::library::paths::same_path;

/// Where Explorer keeps the user's taskbar pins, under `%APPDATA%`.
const TASKBAR_PINS: &str = r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar";

/// The folder of the user's taskbar pins, if Windows says where `%APPDATA%` is.
pub fn folder() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("APPDATA")?).join(TASKBAR_PINS))
}

/// Gives the pins in `folder` that open this exe its icon, on a thread of
/// their own: the handle tells how many were changed.
pub fn repair(folder: PathBuf) -> Option<JoinHandle<usize>> {
    Some(repair_in(folder, std::env::current_exe().ok()?))
}

/// Gives the shortcuts in `folder` that open `exe` its icon. COM is started
/// on a thread made for it, and stopped there.
fn repair_in(folder: PathBuf, exe: PathBuf) -> JoinHandle<usize> {
    thread::spawn(move || {
        let Ok(entries) = std::fs::read_dir(&folder) else {
            return 0;
        };
        let Ok(_com) =
            w::CoInitializeEx(co::COINIT::APARTMENTTHREADED | co::COINIT::DISABLE_OLE1DDE)
        else {
            return 0;
        };
        entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("lnk"))
            })
            // A shortcut that cannot be read or written is left as it is.
            .filter(|path| repair_pin(path, &exe).unwrap_or(false))
            .count()
    })
}

/// Gives the shortcut at `path` the icon of `exe` if it opens `exe` with
/// another file's icon. True when it was changed.
fn repair_pin(path: &Path, exe: &Path) -> w::HrResult<bool> {
    let (Some(path), Some(exe)) = (path.to_str(), exe.to_str()) else {
        return Ok(false);
    };
    let link = w::CoCreateInstance::<w::IShellLink>(
        &co::CLSID::ShellLink,
        None::<&w::IUnknown>,
        co::CLSCTX::INPROC_SERVER,
    )?;
    let file = link.QueryInterface::<w::IPersistFile>()?;
    // Read only: most pins are other apps', left as they are.
    file.Load(path, co::STGM::READ)?;
    let target = link.GetPath(None, co::SLGP::RAWPATH)?;
    let (icon, _) = link.GetIconLocation()?;
    if !needs_exe_icon(&target, &icon, exe) {
        return Ok(false);
    }
    link.SetIconLocation(exe, 0)?;
    file.Save(Some(path), true)?;
    Ok(true)
}

/// Whether a shortcut to `target`, its icon in `icon`, should take the icon
/// of `exe`: it opens this app, and its icon comes from another file. An
/// empty icon is already the target's own.
fn needs_exe_icon(target: &str, icon: &str, exe: &str) -> bool {
    let (target, icon) = (target.trim(), icon.trim());
    !target.is_empty() && same_path(target, exe) && !icon.is_empty() && !same_path(icon, exe)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn only_a_pin_of_this_exe_with_another_icon_takes_the_exe_icon() {
        let exe = r"C:\Program Files\Kanade\kanade.exe";
        let gone = r"C:\WINDOWS\Installer\{DF40979C-73F7-497A-BDCE-3538E7B8E74A}\ProductIcon";
        assert!(needs_exe_icon(exe, gone, exe));
        assert!(needs_exe_icon(
            r"c:\program files\kanade\KANADE.EXE",
            gone,
            exe
        ));
        // The target's own icon, or the exe's already.
        assert!(!needs_exe_icon(exe, "", exe));
        assert!(!needs_exe_icon(
            exe,
            r"C:\PROGRAM FILES\Kanade\kanade.exe",
            exe
        ));
        // Another app, or a pin without a file (an app of the Store).
        assert!(!needs_exe_icon(
            r"C:\Program Files\Todoom\todoom.exe",
            gone,
            exe
        ));
        assert!(!needs_exe_icon("", gone, exe));
    }

    /// Runs `work` on a thread of its own, with COM started.
    fn with_com<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
        thread::spawn(move || {
            let _com = w::CoInitializeEx(co::COINIT::APARTMENTTHREADED).unwrap();
            work()
        })
        .join()
        .unwrap()
    }

    fn link() -> w::IShellLink {
        w::CoCreateInstance(
            &co::CLSID::ShellLink,
            None::<&w::IUnknown>,
            co::CLSCTX::INPROC_SERVER,
        )
        .unwrap()
    }

    /// The app the installer's shortcut names (Tauri's `ShortcutProperty`):
    /// Windows groups its windows under the pin by it.
    const APP_ID: &str = "fr.devsecopsforce.kanade";

    /// A shortcut to `target`, its icon in `icon` (none if empty), at `path`,
    /// naming the app as the installer's does.
    fn shortcut(path: &Path, target: &Path, icon: &Path) {
        let link = link();
        link.SetPath(target.to_str().unwrap()).unwrap();
        if !icon.as_os_str().is_empty() {
            link.SetIconLocation(icon.to_str().unwrap(), 3).unwrap();
        }
        let store = link.QueryInterface::<w::IPropertyStore>().unwrap();
        store
            .SetValue(
                &co::PKEY::AppUserModel_ID,
                &w::PropVariant::Bstr(APP_ID.to_owned()),
            )
            .unwrap();
        store.Commit().unwrap();
        let file = link.QueryInterface::<w::IPersistFile>().unwrap();
        file.Save(Some(path.to_str().unwrap()), true).unwrap();
    }

    /// The icon of the shortcut at `path`, and where it leads.
    fn read(path: &Path) -> (String, i32, String) {
        let link = link();
        let file = link.QueryInterface::<w::IPersistFile>().unwrap();
        file.Load(path.to_str().unwrap(), co::STGM::READ).unwrap();
        let (icon, index) = link.GetIconLocation().unwrap();
        (icon, index, link.GetPath(None, co::SLGP::RAWPATH).unwrap())
    }

    #[test]
    fn the_pins_of_this_exe_take_its_icon_and_the_others_stay() {
        let dir = tempfile::tempdir().unwrap();
        let pins = dir.path().join("TaskBar");
        fs::create_dir(&pins).unwrap();
        let exe = std::env::current_exe().unwrap();
        let other = dir.path().join("other.exe");
        fs::write(&other, b"").unwrap();
        // The icon of the version before, its folder removed by the update.
        let gone = dir.path().join("Installer").join("ProductIcon");
        {
            let (pins, exe, other, gone) = (pins.clone(), exe.clone(), other, gone.clone());
            with_com(move || {
                shortcut(&pins.join("Kanade.lnk"), &exe, &gone);
                shortcut(&pins.join("Other.lnk"), &other, &gone);
                shortcut(&pins.join("Plain.lnk"), &exe, Path::new(""));
            });
        }
        fs::write(pins.join("Broken.lnk"), b"not a shortcut").unwrap();
        fs::write(pins.join("Notes.txt"), b"").unwrap();

        assert_eq!(repair_in(pins.clone(), exe.clone()).join().unwrap(), 1);
        let read_back = {
            let pins = pins.clone();
            with_com(move || {
                ["Kanade.lnk", "Other.lnk", "Plain.lnk"].map(|name| read(&pins.join(name)))
            })
        };
        let text = |path: &Path| path.to_str().unwrap().to_owned();
        let [kanade, other_pin, plain] = read_back;
        // Its icon now the exe's first, still opening the exe, still Kanade's.
        assert!(same_path(&kanade.0, &text(&exe)), "{kanade:?}");
        assert_eq!(kanade.1, 0);
        assert!(same_path(&kanade.2, &text(&exe)), "{kanade:?}");
        let app_id: Vec<u8> = APP_ID.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let bytes = fs::read(pins.join("Kanade.lnk")).unwrap();
        assert!(bytes.windows(app_id.len()).any(|part| part == app_id));
        // Another app's pin, and one with the exe's own icon: untouched.
        assert!(same_path(&other_pin.0, &text(&gone)), "{other_pin:?}");
        assert_eq!(other_pin.1, 3);
        assert_eq!((plain.0.as_str(), plain.1), ("", 0));
        assert_eq!(
            fs::read(pins.join("Broken.lnk")).unwrap(),
            b"not a shortcut"
        );

        // Done once: nothing more to change.
        assert_eq!(repair_in(pins, exe.clone()).join().unwrap(), 0);
        // No pins at all.
        assert_eq!(repair_in(dir.path().join("none"), exe).join().unwrap(), 0);
        assert!(repair(dir.path().join("none")).unwrap().join().unwrap() == 0);
        assert!(folder().unwrap().ends_with(TASKBAR_PINS));
    }
}
