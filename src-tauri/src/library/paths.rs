//! Windows paths, compared and written one way everywhere.
//!
//! Windows does not tell `D:\Musique`, `d:\musique`, `D:/Musique/`,
//! `D:\MUSIQU~1` or `\\?\D:\Musique` apart: neither may Kanade. A library
//! root is put in its reference form once (`normalize_root`): the walked
//! paths then come out in the real case of the disk, and every "is this
//! file under that folder" goes through `is_under`, which ignores case.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::SystemTime;

/// The reference form of a folder: the full path the disk resolves it to
/// (real case, long names, links followed, a mapped network drive as its
/// `\\server\share`), drive letter in upper case, `\` separators, no
/// trailing `\` but on a drive root, and no `\\?\` prefix: Rust adds it by
/// itself when a path is too long, and `for_io` when a name needs it.
pub fn normalize_root(path: &Path) -> io::Result<PathBuf> {
    let resolved = fs::canonicalize(path)?;
    let text = resolved
        .to_str()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "path is not valid Unicode"))?;
    let mut plain = strip_verbatim(text);
    if plain.as_bytes().get(1) == Some(&b':') {
        plain[..1].make_ascii_uppercase();
    }
    Ok(PathBuf::from(plain))
}

/// `\\?\C:\x` becomes `C:\x`, `\\?\UNC\server\share` becomes
/// `\\server\share`; any other path is kept.
pub fn strip_verbatim(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = path.strip_prefix(r"\\?\") {
        rest.to_owned()
    } else {
        path.to_owned()
    }
}

/// A path without `\\?\`, with `\` separators and no trailing `\` (but
/// on a drive root).
fn plain(path: &str) -> String {
    let mut plain = strip_verbatim(path).replace('/', "\\");
    while plain.ends_with('\\') && !plain.ends_with(":\\") && plain.len() > 1 {
        plain.pop();
    }
    plain
}

/// The form two paths are compared in: `plain`, and, on Windows, no case.
pub fn compare_key(path: &str) -> String {
    let key = plain(path);
    if cfg!(windows) {
        key.to_lowercase()
    } else {
        key
    }
}

/// Whether two paths name one same file as NTFS tells names apart
/// (KAN-108): each character in its simple upper case, one for one.
/// `compare_key` lowers whole strings, which takes the Kelvin sign for a
/// « k »; NTFS keeps them two names. For a rename that replaces.
pub fn same_name(a: &str, b: &str) -> bool {
    let upper = |c: char| {
        let mut upper = c.to_uppercase();
        match (upper.next(), upper.next()) {
            (Some(one), None) if cfg!(windows) => one,
            _ => c,
        }
    };
    let (a, b) = (plain(a), plain(b));
    a.chars().count() == b.chars().count()
        && a.chars().zip(b.chars()).all(|(x, y)| upper(x) == upper(y))
}

/// Whether two paths name the same file, as Windows sees it.
pub fn same_path(a: &str, b: &str) -> bool {
    compare_key(a) == compare_key(b)
}

/// Whether `path` is `root` or inside it, as Windows sees it. Compared
/// component by component: `C:\Music` does not contain `C:\Music2`.
pub fn is_under(path: &str, root: &str) -> bool {
    let (path, root) = (compare_key(path), compare_key(root));
    if path == root {
        return true;
    }
    let prefix = if root.ends_with('\\') {
        root
    } else {
        root + "\\"
    };
    path.starts_with(&prefix)
}

/// A LIKE pattern (escape character `!`) for the paths under `root`, as a
/// first filter in SQL: SQLite's LIKE ignores the case of ASCII letters
/// only, `is_under` decides.
pub fn like_under(root: &str) -> String {
    let root = strip_verbatim(root).replace('/', "\\");
    let root = root.trim_end_matches('\\');
    let mut pattern = String::with_capacity(root.len() + 2);
    for c in root.chars() {
        if matches!(c, '!' | '%' | '_') {
            pattern.push('!');
        }
        pattern.push(c);
    }
    if !pattern.ends_with('\\') {
        pattern.push('\\');
    }
    pattern.push('%');
    pattern
}

/// The range of `lower(path)` that holds the paths under `root`, as a
/// first filter in SQL read through the index on `lower(path)` (KAN-85),
/// where LIKE read the whole table. SQLite's `lower` changes ASCII letters
/// only, as LIKE ignored their case only: `is_under` decides. From `root\`
/// to `root]`, the character after `\`.
pub fn lower_range_under(root: &str) -> (String, String) {
    let root = strip_verbatim(root).replace('/', "\\");
    let root = root.trim_end_matches('\\').to_ascii_lowercase();
    (format!("{root}\\"), format!("{root}]"))
}

/// What `lower(path)` starts with for the paths that `compare_key` takes
/// for `path` (KAN-104): `path` with its ASCII letters lowered, as SQLite's
/// `lower` does, up to its first other character, which such a path may
/// hold in another case (`É` for `é`). True when there is none: then
/// `lower(path)` is all of it.
pub fn lower_start(path: &str) -> (String, bool) {
    let path = strip_verbatim(path).replace('/', "\\");
    match path.find(|c: char| !c.is_ascii()) {
        Some(at) => (path[..at].to_ascii_lowercase(), false),
        None => (path.to_ascii_lowercase(), true),
    }
}

/// The range of `lower(path)` that holds the paths starting with `start`
/// (`lower_start`): from it to it with its last character the next one.
pub fn lower_range_from(start: &str) -> (String, String) {
    let mut to = start.to_owned();
    let next = to.pop().map_or(char::MAX, |last| {
        char::from_u32(u32::from(last) + 1).unwrap_or(char::MAX)
    });
    to.push(next);
    (start.to_owned(), to)
}

/// The path to open a file with: on Windows, the `\\?\` form, which also
/// reaches names the usual form cannot (a trailing dot or space, a
/// reserved name such as `NUL.mp3`) and paths past 260 characters.
pub fn for_io(path: &Path) -> PathBuf {
    if !cfg!(windows) {
        return path.to_path_buf();
    }
    let Some(text) = path.to_str() else {
        return path.to_path_buf();
    };
    if text.starts_with(r"\\?\") || !path.is_absolute() {
        return path.to_path_buf();
    }
    match text.strip_prefix(r"\\") {
        Some(share) => PathBuf::from(format!(r"\\?\UNC\{share}")),
        None => PathBuf::from(format!(r"\\?\{text}")),
    }
}

/// The deepest folder on the way from `root` down to `path` that is on the
/// disk, through real folders only (KAN-82): a link or a junction is never
/// gone through, as the scan of the whole library does not follow them,
/// and the folder it leads to (a network share) is never touched;
/// `symlink_metadata` reads a link without following it. None when `path`
/// is not under `root`.
pub fn real_folder(root: &str, path: &Path) -> Option<PathBuf> {
    if !is_under(&path.to_string_lossy(), root) {
        return None;
    }
    let mut folder = PathBuf::from(root);
    let depth = folder.components().count();
    for part in path.components().skip(depth) {
        // `..` would climb out while the text stays under the root.
        if !matches!(part, Component::Normal(_)) {
            break;
        }
        let next = folder.join(part);
        match fs::symlink_metadata(for_io(&next)) {
            // False for a link or a junction to a folder.
            Ok(metadata) if metadata.is_dir() => folder = next,
            _ => break,
        }
    }
    Some(folder)
}

/// Whether the way from `root` down to `folder`, itself included, goes
/// through a link or a junction on the disk (KAN-108): a file put there
/// would leave the library, wherever its path says it is. A folder not
/// made yet does not; neither does a file in the way, which Windows
/// refuses to make a folder of. A reparse point that is no link (a
/// OneDrive folder) is a folder.
pub fn through_link(root: &str, folder: &Path) -> bool {
    let Some(real) = real_folder(root, folder) else {
        return true;
    };
    let Some(next) = folder.components().nth(real.components().count()) else {
        return false;
    };
    if !matches!(next, Component::Normal(_)) {
        return true;
    }
    match fs::symlink_metadata(for_io(&real.join(next))) {
        Ok(metadata) => metadata.file_type().is_symlink(),
        Err(e) => e.kind() != io::ErrorKind::NotFound,
    }
}

/// Whether a folder or the name of `path` ends with a dot or a space
/// (KAN-108). Windows drops them from a path without `\\?\`, as its shell
/// does: `Album.\x.mp3` would be `Album\x.mp3` there, another file.
pub fn trimmed_by_windows(path: &Path) -> bool {
    path.components().any(|part| match part {
        Component::Normal(name) => {
            let name = name.to_string_lossy();
            name.ends_with('.') || name.ends_with(' ')
        }
        _ => false,
    })
}

/// What Kanade reads of a file's metadata: those of `std::fs`, or those of
/// walkdir, which has a type of its own since its version 3 (KAN-144).
pub trait Details {
    /// The attributes Windows gives the file; none elsewhere.
    fn attributes(&self) -> u32;
    fn size(&self) -> u64;
    fn modified_at(&self) -> io::Result<SystemTime>;
}

impl Details for fs::Metadata {
    #[cfg(windows)]
    fn attributes(&self) -> u32 {
        std::os::windows::fs::MetadataExt::file_attributes(self)
    }

    #[cfg(not(windows))]
    fn attributes(&self) -> u32 {
        0
    }

    fn size(&self) -> u64 {
        self.len()
    }

    fn modified_at(&self) -> io::Result<SystemTime> {
        self.modified()
    }
}

impl Details for walkdir::Metadata {
    #[cfg(windows)]
    fn attributes(&self) -> u32 {
        walkdir::os::windows::MetadataExt::file_attributes(self)
    }

    #[cfg(not(windows))]
    fn attributes(&self) -> u32 {
        0
    }

    fn size(&self) -> u64 {
        self.len()
    }

    fn modified_at(&self) -> io::Result<SystemTime> {
        self.modified()
    }
}

/// Whether a file is only in the cloud (OneDrive, Google Drive...):
/// reading it would download it. Told by its attributes, without opening it.
pub fn is_online_only(details: &impl Details) -> bool {
    const OFFLINE: u32 = 0x1000;
    const RECALL_ON_OPEN: u32 = 0x4_0000;
    const RECALL_ON_DATA_ACCESS: u32 = 0x40_0000;
    details.attributes() & (OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS) != 0
}

/// A junction at `link` to `target`, as `mklink /J` makes it: no right is
/// needed, unlike a symbolic link.
#[cfg(test)]
pub(crate) fn junction(link: &Path, target: &Path) {
    let status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .stdout(std::process::Stdio::null())
        .status()
        .unwrap();
    assert!(status.success());
}

#[cfg(test)]
mod tests {
    use super::*;

    /// KAN-108: the Kelvin sign is not « k » to NTFS, whatever lowering
    /// says; the case of the same letters is.
    #[test]
    fn a_name_is_the_same_as_ntfs_tells_names_apart() {
        assert!(same_name(
            r"C:\Jazz\so what.flac",
            r"\\?\C:\JAZZ\So What.flac"
        ));
        assert!(same_name(r"C:\Été\", r"c:/été"));
        assert!(!same_name(r"C:\kelvin.flac", "C:\\\u{212a}elvin.flac"));
        assert_eq!(
            compare_key(r"C:\kelvin.flac"),
            compare_key("C:\\\u{212a}elvin.flac")
        );
        assert!(!same_name(r"C:\a.flac", r"C:\ab.flac"));
        // Upper case of more than one character (ß is SS): kept as it is.
        assert!(same_name("C:\\straße", "C:\\STRAßE"));
        assert!(!same_name("C:\\straße", "C:\\STRASSE"));
    }

    #[test]
    fn a_folder_or_a_name_ending_in_a_dot_or_a_space_is_trimmed_by_windows() {
        assert!(trimmed_by_windows(Path::new(r"C:\Musique\Album.\x.mp3")));
        assert!(trimmed_by_windows(Path::new(r"C:\Musique\Album \x.mp3")));
        assert!(trimmed_by_windows(Path::new(r"\\?\C:\Musique\x.mp3.")));
        assert!(!trimmed_by_windows(Path::new(r"C:\Musique\A.B\.x.mp3")));
        assert!(!trimmed_by_windows(Path::new(r"\\?\C:\")));
    }

    /// KAN-108: a junction on the way leads out of the library, a folder
    /// to make does not, and neither does a file in the way.
    #[cfg(windows)]
    #[test]
    fn a_way_through_a_junction_is_told() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Musique");
        let outside = dir.path().join("Ailleurs");
        fs::create_dir_all(root.join(r"Jazz\Miles")).unwrap();
        fs::create_dir(&outside).unwrap();
        fs::write(root.join("file"), b"x").unwrap();
        junction(&root.join("Lien"), &outside);
        let root_text = root.to_string_lossy();
        let through = |at: &str| through_link(&root_text, &root.join(at));
        assert!(!through(r"Jazz\Miles"));
        assert!(!through(r"Jazz\Miles\New\Deeper"));
        assert!(!through(r"Rock\New"));
        assert!(!through(r"file\New"));
        assert!(through("Lien"));
        assert!(through(r"Lien\New"));
        assert!(through(r"Jazz\..\..\Ailleurs"));
        assert!(through_link(&root_text, &outside));
        assert_eq!(
            real_folder(&root_text, &root.join(r"Lien\New")),
            Some(root.clone())
        );
    }

    #[test]
    fn the_verbatim_prefix_goes() {
        assert_eq!(strip_verbatim(r"\\?\C:\Music"), r"C:\Music");
        assert_eq!(
            strip_verbatim(r"\\?\UNC\nas\music\Jazz"),
            r"\\nas\music\Jazz"
        );
        assert_eq!(strip_verbatim(r"C:\Music"), r"C:\Music");
    }

    #[test]
    fn a_folder_contains_its_files_and_not_its_neighbours() {
        assert!(is_under(r"C:\Music\Jazz\a.flac", r"C:\Music"));
        assert!(is_under(r"C:\Music", r"C:\Music"));
        assert!(!is_under(r"C:\Music2\a.flac", r"C:\Music"));
        assert!(!is_under(r"C:\Mus", r"C:\Music"));
        assert!(is_under(r"C:\a.flac", r"C:\"));
        assert!(is_under(r"\\nas\music\a.flac", r"\\?\UNC\nas\music"));
    }

    #[cfg(windows)]
    #[test]
    fn windows_spellings_of_one_folder_are_the_same() {
        for spelling in [
            r"d:\musique",
            r"D:\MUSIQUE\",
            "D:/Musique",
            r"\\?\D:\Musique",
            r"D:\Musique\\",
        ] {
            assert!(same_path(spelling, r"D:\Musique"), "{spelling}");
            assert!(is_under(r"D:\Musique\Été\a.mp3", spelling), "{spelling}");
        }
        // Beyond ASCII, too.
        assert!(is_under(r"d:\musique\ÉTÉ\a.mp3", r"D:\Musique\Été"));
        assert!(!same_path(r"D:\Musique", r"D:\Musique2"));
    }

    #[test]
    fn the_sql_filter_escapes_like_wildcards() {
        assert_eq!(like_under(r"C:\Music"), r"C:\Music\%");
        assert_eq!(like_under(r"C:\"), r"C:\%");
        assert_eq!(like_under("D:/Musique/"), r"D:\Musique\%");
        assert_eq!(like_under(r"\\?\D:\Musique\"), r"D:\Musique\%");
        assert_eq!(like_under(r"D:\50% off_now!"), r"D:\50!% off!_now!!\%");
        let range = |from: &str, to: &str| (from.to_owned(), to.to_owned());
        assert_eq!(
            lower_range_under(r"C:\Music"),
            range(r"c:\music\", r"c:\music]")
        );
        assert_eq!(lower_range_under(r"C:\"), range(r"c:\", "c:]"));
        assert_eq!(
            lower_range_under(r"\\?\D:\Été/Live\"),
            range(r"d:\Été\live\", r"d:\Été\live]")
        );
    }

    #[test]
    fn a_path_is_looked_up_by_its_start_in_ascii() {
        let start = lower_start;
        assert_eq!(
            start(r"C:\Music\So What.flac"),
            (r"c:\music\so what.flac".to_owned(), true)
        );
        assert_eq!(
            start(r"\\?\D:/Musique/A.mp3"),
            (r"d:\musique\a.mp3".to_owned(), true)
        );
        // From its first letter that SQLite's lower does not change.
        assert_eq!(
            start(r"D:\Musique\Été\a.mp3"),
            (r"d:\musique\".to_owned(), false)
        );
        assert_eq!(start(r"D:\Beyoncé"), (r"d:\beyonc".to_owned(), false));
        let range = |from: &str, to: &str| (from.to_owned(), to.to_owned());
        assert_eq!(
            lower_range_from(r"d:\musique\"),
            range(r"d:\musique\", r"d:\musique]")
        );
        assert_eq!(
            lower_range_from(r"d:\beyonc"),
            range(r"d:\beyonc", r"d:\beyond")
        );
        assert_eq!(lower_range_from(""), range("", "\u{10FFFF}"));
    }

    #[cfg(windows)]
    #[test]
    fn files_open_through_the_verbatim_form() {
        assert_eq!(
            for_io(Path::new(r"C:\Music\a.mp3")),
            Path::new(r"\\?\C:\Music\a.mp3")
        );
        assert_eq!(
            for_io(Path::new(r"\\nas\music\a.mp3")),
            Path::new(r"\\?\UNC\nas\music\a.mp3")
        );
        assert_eq!(
            for_io(Path::new(r"\\?\C:\a.mp3")),
            Path::new(r"\\?\C:\a.mp3")
        );
        assert_eq!(for_io(Path::new("relative.mp3")), Path::new("relative.mp3"));
    }

    #[test]
    fn a_root_is_put_in_its_reference_form() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("Musique")).unwrap();
        let reference = normalize_root(&dir.path().join("Musique")).unwrap();
        let text = reference.to_str().unwrap();
        assert!(!text.starts_with(r"\\?\"), "{text}");
        assert!(text.ends_with("Musique"), "{text}");
        if cfg!(windows) {
            assert!(text.as_bytes()[0].is_ascii_uppercase(), "{text}");
            for spelling in [
                dir.path().join("musique"),
                dir.path().join("MUSIQUE").join(""),
                PathBuf::from(
                    dir.path()
                        .join("Musique")
                        .to_str()
                        .unwrap()
                        .replace('\\', "/"),
                ),
            ] {
                assert_eq!(
                    normalize_root(&spelling).unwrap(),
                    reference,
                    "{spelling:?}"
                );
            }
        }
        assert!(normalize_root(&dir.path().join("Missing")).is_err());
    }

    /// The attribute OneDrive and others put on a file kept online only,
    /// set here with attrib (FILE_ATTRIBUTE_OFFLINE).
    #[cfg(windows)]
    #[test]
    fn an_online_only_file_is_recognised_without_opening_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cloud.mp3");
        fs::write(&path, b"placeholder").unwrap();
        assert!(!is_online_only(&fs::metadata(&path).unwrap()));
        let status = std::process::Command::new("attrib")
            .arg("+O")
            .arg(&path)
            .status()
            .unwrap();
        assert!(status.success());
        assert!(is_online_only(&fs::metadata(&path).unwrap()));
    }
}
