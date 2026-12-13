//! Starting a program (KAN-45): Kanade runs it itself, each file an
//! argument of its own. Never through `cmd /c` nor a command line made as
//! text: a file named `a & b.mp3` or `50%.flac` runs nothing. Behind a
//! trait, so that the tests start nothing.

use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub trait Launcher {
    /// Starts `program` with `args`, without waiting for it.
    fn spawn(&self, program: &Path, args: &[OsString]) -> io::Result<()>;
}

/// The programs of this Windows.
pub struct System;

impl Launcher for System {
    fn spawn(&self, program: &Path, args: &[OsString]) -> io::Result<()> {
        Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(drop)
    }
}

/// Windows' own folder (`C:\Windows`), as Windows itself says it: not read
/// in `%SystemRoot%`, which whatever starts Kanade can set (KAN-91).
pub fn windows_folder() -> Option<PathBuf> {
    let system = winsafe::GetSystemDirectory().ok()?;
    Path::new(&system).parent().map(Path::to_path_buf)
}

/// A program of Windows by its full path (`C:\Windows\explorer.exe`), so
/// that one of the same name in the current folder or on the `PATH` is
/// never run: with no folder to look in, none is.
pub fn windows_program(relative: &str, windows: Option<&Path>) -> io::Result<PathBuf> {
    windows
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join(relative))
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "le dossier de Windows est introuvable",
            )
        })
}

/// Windows' command lines hold 32,767 UTF-16 units; a margin for the
/// program and its options.
pub const MAX_COMMAND_CHARS: usize = 32_000;

/// The length of the command line Windows would make: each argument
/// quoted, with a space before it. Counted in bytes, never fewer than the
/// units of UTF-16 Windows counts (an emoji takes four, not two): a long
/// selection goes to a playlist a little sooner, never too late.
pub fn command_length(program: &Path, args: &[OsString]) -> usize {
    program.as_os_str().len() + 2 + args.iter().map(|a| a.len() + 3).sum::<usize>()
}

/// The paths as a M3U8 playlist in `dir` (one file, written over at each
/// use), for a selection too long for a command line.
pub fn write_playlist(dir: &Path, paths: &[String]) -> io::Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let file = dir.join("Kanade - lecture.m3u8");
    let mut text = String::from("#EXTM3U\r\n");
    for path in paths {
        text.push_str(path);
        text.push_str("\r\n");
    }
    fs::write(&file, text)?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_a_command_line_and_writes_a_playlist() {
        let args = [OsString::from("a b.mp3"), OsString::from("x")];
        assert_eq!(command_length(Path::new("vlc.exe"), &args), 7 + 2 + 10 + 4);
        let wide = "🎷 Été 東京.mp3";
        assert!(
            command_length(Path::new("vlc.exe"), &[OsString::from(wide)])
                >= 7 + 2 + wide.encode_utf16().count() + 3
        );
        let dir = tempfile::tempdir().unwrap();
        let file = write_playlist(
            &dir.path().join("listes"),
            &[
                r"D:\Musique\Été & co.flac".to_owned(),
                r"D:\Musique\50%.mp3".to_owned(),
            ],
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "#EXTM3U\r\nD:\\Musique\\Été & co.flac\r\nD:\\Musique\\50%.mp3\r\n"
        );
    }

    /// KAN-91: by a full path, or not at all.
    #[test]
    fn windows_programs_are_in_windows_folder() {
        assert_eq!(
            windows_program("explorer.exe", Some(Path::new(r"D:\Win"))).unwrap(),
            PathBuf::from(r"D:\Win\explorer.exe")
        );
        assert!(windows_program("explorer.exe", None).is_err());
        assert!(windows_program("explorer.exe", Some(Path::new(""))).is_err());
        let folder = windows_folder().unwrap();
        for program in ["explorer.exe", r"System32\rundll32.exe"] {
            let path = windows_program(program, Some(&folder)).unwrap();
            assert!(path.is_absolute() && path.is_file(), "{path:?}");
        }
    }

    /// A real program, run with a name that a shell would read as two
    /// commands: it gets the whole name as one argument.
    #[test]
    fn starts_a_program_with_each_file_one_argument() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("out.txt");
        // A script that writes what it was given, then stops.
        let script = dir.path().join("echo.ps1");
        fs::write(
            &script,
            "param($Name, $To)\r\nSet-Content -LiteralPath $To -Value $Name\r\n",
        )
        .unwrap();
        let program = windows_program(
            r"System32\WindowsPowerShell\v1.0\powershell.exe",
            windows_folder().as_deref(),
        )
        .unwrap();
        let args: Vec<OsString> = vec![
            "-NoProfile".into(),
            "-ExecutionPolicy".into(),
            "Bypass".into(),
            "-File".into(),
            script.into(),
            "a & b %PATH% c.mp3".into(),
            out.clone().into(),
        ];
        System.spawn(&program, &args).unwrap();
        let mut read = String::new();
        // Up to 30 s: on a busy machine, PowerShell took more than 10 s to
        // start (seen on GitHub while a release built).
        for _ in 0..300 {
            // Set-Content makes the file empty first, then writes: waiting
            // for the file alone can read it in between (seen on GitHub).
            if let Ok(text) = fs::read_to_string(&out)
                && !text.is_empty()
            {
                read = text;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        assert!(read.starts_with("a & b %PATH%"), "{read:?}");
        assert!(
            System
                .spawn(Path::new(r"C:\Absent\nothing.exe"), &[])
                .is_err()
        );
    }
}
