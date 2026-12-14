//! Files Kanade writes whole (KAN-109): the bytes go to a file beside the
//! name, are flushed to the disk (`sync_all`), then the file is renamed
//! into place. A write cut short (Kanade closed, the disk full, the key
//! pulled out) leaves the file there before, never half of one.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use super::paths;

/// What becomes of a file already at the name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Over {
    /// Replaced: Kanade's own state, or a file the user chose to write
    /// over in Windows' save dialog.
    Replace,
    /// Kept: the write fails (`AlreadyExists`), even for a file arrived
    /// while it was written, since a rename replaces. The name is taken
    /// first by an empty file. An empty file already there, which a write
    /// cut short leaves, holds nothing: it is replaced.
    Never,
}

/// Writes `bytes` at `path`, whole.
pub fn write(path: &Path, bytes: &[u8], over: Over) -> io::Result<()> {
    write_once(path, bytes, over, |_| Ok(()))
}

/// `write`, the file written beside read back and compared, then `ready`
/// asked just before the rename whether the file there may still be
/// replaced (KAN-64): refused, it stays as it was.
pub fn write_checked(
    path: &Path,
    bytes: &[u8],
    over: Over,
    ready: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    write_once(path, bytes, over, |beside| {
        if fs::read(beside)? != bytes {
            return Err(io::Error::other("the copy read back differs"));
        }
        ready()
    })
}

/// Writes `bytes` beside `path`, runs `check` on that file, then renames it.
fn write_once(
    path: &Path,
    bytes: &[u8],
    over: Over,
    check: impl FnOnce(&Path) -> io::Result<()>,
) -> io::Result<()> {
    let target = paths::for_io(path);
    let mut reserved = false;
    if over == Over::Never {
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(_) => reserved = true,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && !taken(path) => {}
            Err(e) => return Err(e),
        }
    }
    let beside = paths::for_io(&beside(path));
    let written = put(&beside, bytes)
        .and_then(|()| check(&beside))
        .and_then(|()| fs::rename(&beside, &target));
    if written.is_err() {
        let _ = fs::remove_file(&beside);
        if reserved {
            let _ = fs::remove_file(&target);
        }
    }
    written
}

/// Whether something is at `path` that a write `Over::Never` keeps: a
/// folder, or a file with something in it.
pub fn taken(path: &Path) -> bool {
    fs::symlink_metadata(paths::for_io(path)).is_ok_and(|m| !(m.is_file() && m.len() == 0))
}

/// A name of its own beside `path`: two writes at once never share it.
fn beside(path: &Path) -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    path.with_file_name(format!(
        ".kanade-{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ))
}

fn put(beside: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = fs::File::create(beside)?;
    #[cfg(test)]
    if CUT_SHORT.get() {
        // As a write the disk refused halfway: half the bytes there.
        file.write_all(&bytes[..bytes.len() / 2])?;
        return Err(io::Error::other("cut short"));
    }
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(test)]
thread_local! {
    /// Each write of this thread stops halfway, as a full disk would.
    static CUT_SHORT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Runs `work` with each write of this thread cut short halfway.
#[cfg(test)]
pub(crate) fn cut_short<T>(work: impl FnOnce() -> T) -> T {
    CUT_SHORT.set(true);
    let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(work));
    CUT_SHORT.set(false);
    done.unwrap_or_else(|panic| std::panic::resume_unwind(panic))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The names in `dir`, sorted.
    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn replaces_whole_or_leaves_the_file_before() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.json");
        write(&path, b"first", Over::Replace).unwrap();
        write(&path, b"second", Over::Replace).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");

        let failed = cut_short(|| write(&path, b"third, longer", Over::Replace));
        assert!(failed.is_err());
        assert_eq!(fs::read(&path).unwrap(), b"second");
        assert_eq!(names(dir.path()), ["a.json"]);

        // A new file cut short: nothing there.
        let new = dir.path().join("b.json");
        assert!(cut_short(|| write(&new, b"bytes", Over::Replace)).is_err());
        assert_eq!(names(dir.path()), ["a.json"]);
    }

    #[test]
    fn never_writes_over_a_file_but_over_an_empty_one() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cover.jpg");
        fs::write(&path, b"theirs").unwrap();
        let refused = write(&path, b"mine", Over::Never).unwrap_err();
        assert_eq!(refused.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&path).unwrap(), b"theirs");
        assert!(taken(&path));

        // What a write cut short leaves: an empty file, replaced.
        fs::write(&path, b"").unwrap();
        assert!(!taken(&path));
        write(&path, b"mine", Over::Never).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"mine");

        // A new one cut short leaves no name taken.
        let new = dir.path().join("new.jpg");
        assert!(cut_short(|| write(&new, b"mine", Over::Never)).is_err());
        assert_eq!(names(dir.path()), ["cover.jpg"]);
        assert!(!taken(&new));
        write(&new, b"mine", Over::Never).unwrap();
        assert_eq!(fs::read(&new).unwrap(), b"mine");

        // A folder of that name is taken.
        let folder = dir.path().join("folder.jpg");
        fs::create_dir(&folder).unwrap();
        assert!(taken(&folder));
        assert!(write(&folder, b"mine", Over::Never).is_err());
        assert!(folder.is_dir());
    }

    /// KAN-64: the file there is asked for again just before the rename.
    #[test]
    fn a_checked_write_leaves_the_file_it_may_not_replace() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.lrc");
        write(&path, b"theirs", Over::Replace).unwrap();
        let refused = write_checked(&path, b"mine", Over::Replace, || {
            // Written beside already, not over the file.
            assert_eq!(names(dir.path()).len(), 2);
            Err(io::Error::other("changed meanwhile"))
        });
        assert_eq!(refused.unwrap_err().to_string(), "changed meanwhile");
        assert_eq!(fs::read(&path).unwrap(), b"theirs");
        assert_eq!(names(dir.path()), ["a.lrc"]);
        write_checked(&path, b"mine", Over::Replace, || Ok(())).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"mine");

        // A new one refused leaves no name taken.
        let new = dir.path().join("b.lrc");
        let refused = write_checked(&new, b"mine", Over::Never, || Err(io::Error::other("no")));
        assert!(refused.is_err());
        assert_eq!(names(dir.path()), ["a.lrc"]);
    }

    #[test]
    fn a_panic_cut_short_lets_the_next_writes_be_whole() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        let panicked = std::panic::catch_unwind(|| cut_short(|| panic!("boom")));
        assert!(panicked.is_err());
        write(&path, b"whole", Over::Replace).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"whole");
    }
}
