use super::*;
use LeftOutReason::{NotPath, Web};

fn track(path: &str, title: &str, artist: Option<&str>, duration_ms: Option<i64>) -> ExportTrack {
    ExportTrack {
        path: path.to_owned(),
        title: title.to_owned(),
        artist: artist.map(str::to_owned),
        duration_ms,
    }
}

fn sample() -> Vec<ExportTrack> {
    vec![
        track(
            r"D:\Musique\Miles Davis\Kind of Blue\01 - So What.flac",
            "So What",
            Some("Miles Davis"),
            Some(562_400),
        ),
        track(r"D:\Listes\Été.mp3", "Été", None, None),
        track(
            r"E:\Ailleurs\a.mp3",
            "Deux\r\nlignes",
            Some("A\tB"),
            Some(1_499),
        ),
        track(r"\\NAS\musique\b.mp3", "Partagé", Some("C"), Some(2_000)),
    ]
}

const RELATIVE: ExportOptions = ExportOptions {
    relative: true,
    slash: false,
};

#[test]
fn writes_the_paths_relative_or_absolute_with_either_slash() {
    let folder = Path::new(r"D:\Listes");
    let text = write(&sample(), folder, RELATIVE);
    assert_eq!(
        text,
        "#EXTM3U\r\n\
         #EXTINF:562,Miles Davis - So What\r\n\
         ..\\Musique\\Miles Davis\\Kind of Blue\\01 - So What.flac\r\n\
         #EXTINF:-1,Été\r\n\
         Été.mp3\r\n\
         #EXTINF:1,A B - Deux  lignes\r\n\
         E:\\Ailleurs\\a.mp3\r\n\
         #EXTINF:2,C - Partagé\r\n\
         \\\\NAS\\musique\\b.mp3\r\n"
    );
    let text = write(
        &sample(),
        folder,
        ExportOptions {
            relative: false,
            slash: true,
        },
    );
    assert!(text.contains("\r\nD:/Musique/Miles Davis/Kind of Blue/01 - So What.flac\r\n"));
    assert!(text.contains("\r\n//NAS/musique/b.mp3\r\n"));
    // A folder written in another case is the same folder.
    let text = write(
        &sample()[..1],
        Path::new(r"d:\musique\miles davis"),
        RELATIVE,
    );
    assert!(
        text.ends_with("\r\nKind of Blue\\01 - So What.flac\r\n"),
        "{text}"
    );
}

/// A folder in `#` under the playlist's would read as a comment, for every
/// player: written after `.\`, it reads back (KAN-88).
#[test]
fn a_path_in_hash_is_written_after_a_dot_and_reads_back() {
    let folder = Path::new(r"D:\Listes");
    let tracks = vec![
        track(r"D:\Listes\#1 Dads\Hit.mp3", "Hit", None, None),
        track(r"D:\#2\a.mp3", "A", None, None),
    ];
    for (slash, written) in [(false, r".\#1 Dads\Hit.mp3"), (true, "./#1 Dads/Hit.mp3")] {
        let text = write(
            &tracks,
            folder,
            ExportOptions {
                relative: true,
                slash,
            },
        );
        assert!(text.contains(&format!("\r\n{written}\r\n")), "{text}");
        let paths: Vec<String> = read(&text, folder)
            .entries
            .into_iter()
            .map(|e| e.path)
            .collect();
        assert_eq!(paths, [r"D:\Listes\#1 Dads\Hit.mp3", r"D:\#2\a.mp3"]);
    }
}

#[test]
fn what_is_written_reads_back_the_same() {
    let folder = Path::new(r"D:\Listes");
    for slash in [false, true] {
        let text = write(
            &sample(),
            folder,
            ExportOptions {
                relative: true,
                slash,
            },
        );
        let read = read(&text, folder);
        assert!(read.left_out.is_empty());
        let paths: Vec<String> = read.entries.iter().map(|e| e.path.clone()).collect();
        let expected: Vec<String> = sample().into_iter().map(|t| t.path).collect();
        assert_eq!(paths, expected);
        assert_eq!(read.entries[0].artist.as_deref(), Some("Miles Davis"));
        assert_eq!(read.entries[0].title.as_deref(), Some("So What"));
        assert_eq!(read.entries[0].seconds, Some(562));
        assert_eq!(read.entries[1].seconds, None);
        assert_eq!(read.entries[1].title.as_deref(), Some("Été"));
        assert_eq!(read.entries[1].artist, None);
    }
}

#[test]
fn reads_what_other_players_write() {
    let text = "\u{FEFF}#EXTM3U\n\
        #PLAYLIST:Soirée\n\
        #EXTINF:245.6 tvg-id=\"x\",Miles Davis - So What - Live\n\
        ..\\Jazz\\So What.flac\n\
        #extinf:12,Sans artiste\n\
        C:/Musique/Été/01.mp3\n\
        \\\\NAS\\musique\\a.mp3\n\
        \\\\?\\C:\\Long\\b.mp3\n\
        \\\\?\\UNC\\nas\\partage\\c.mp3\n\
        file:///D:/Mus%C3%A9e/b%20c.flac\n\
        file://nas/partage/d.mp3\n\
        file://localhost/E:/e.mp3\n\
        \\Racine\\x.mp3\n\
        .\\ici\\..\\là.ogg\n\
        \n\
        #EXTGRP:groupe\n\
           sous-dossier/espacé.mp3   \r\n";
    let read = read(text, Path::new(r"D:\Listes\Jazz"));
    assert!(read.left_out.is_empty(), "{:?}", read.left_out);
    let paths: Vec<&str> = read.entries.iter().map(|e| e.path.as_str()).collect();
    assert_eq!(
        paths,
        [
            r"D:\Listes\Jazz\So What.flac",
            r"C:\Musique\Été\01.mp3",
            r"\\NAS\musique\a.mp3",
            r"C:\Long\b.mp3",
            r"\\nas\partage\c.mp3",
            r"D:\Musée\b c.flac",
            r"\\nas\partage\d.mp3",
            r"E:\e.mp3",
            r"D:\Racine\x.mp3",
            r"D:\Listes\Jazz\là.ogg",
            r"D:\Listes\Jazz\sous-dossier\espacé.mp3",
        ]
    );
    let first = &read.entries[0];
    assert_eq!(
        (
            first.line,
            first.seconds,
            first.artist.as_deref(),
            first.title.as_deref()
        ),
        (4, Some(245), Some("Miles Davis"), Some("So What - Live"))
    );
    assert_eq!(first.text, r"..\Jazz\So What.flac");
    // Its #EXTINF is for the next path only.
    assert_eq!(read.entries[1].title.as_deref(), Some("Sans artiste"));
    assert_eq!(read.entries[2].title, None);
}

#[test]
fn leaves_out_web_addresses_and_lines_that_are_no_path_and_says_so() {
    let text = "https://radio.example/flux\n\
        rtsp://cam/x\n\
        spotify:track:4uLU6hMCjMI75M1A2tKUQC\n\
        C:\\mauvais|nom.mp3\n\
        C:Musique\\a.mp3\n\
        \\\\serveur\n\
        C:\\a:b.mp3\n\
        file:///nulle/part\n\
        file:///C:/%FF%FE.mp3\n\
        ..\\..\\..\\..\n\
        D:\\Bon.mp3\n";
    let read = read(text, Path::new(r"D:\Listes"));
    assert_eq!(read.entries.len(), 1);
    assert_eq!(read.entries[0].path, r"D:\Bon.mp3");
    let left: Vec<(usize, LeftOutReason)> =
        read.left_out.iter().map(|l| (l.line, l.reason)).collect();
    assert_eq!(
        left,
        [
            (1, Web),
            (2, Web),
            (3, NotPath),
            (4, NotPath),
            (5, NotPath),
            (6, NotPath),
            (7, NotPath),
            (8, NotPath),
            (9, NotPath),
            (10, NotPath),
        ]
    );
    assert_eq!(read.left_out[0].text, "https://radio.example/flux");
}

#[test]
fn reads_the_code_page_of_older_players() {
    // « C:\Musique\Été.mp3 » in Windows-1252, with « … » and « œ ».
    let bytes = b"C:\\Musique\\\xC9t\xE9 \x85 \x9C.mp3\r\n";
    let text = decode(bytes);
    assert_eq!(text, "C:\\Musique\\Été … œ.mp3\r\n");
    let read = read(&text, Path::new(r"C:\Listes"));
    assert_eq!(read.entries[0].path, r"C:\Musique\Été … œ.mp3");
    // UTF-8, with or without its mark.
    assert_eq!(decode("Été".as_bytes()), "Été");
    assert_eq!(decode(b"\xEF\xBB\xBF\xC3\x89t\xC3\xA9"), "Été");
    for byte in 0x80..=0xFF_u8 {
        assert_ne!(windows_1252(byte), '?');
    }
}

#[test]
fn reads_a_hundred_thousand_tracks_and_counts_the_rest() {
    let mut text = String::from("#EXTM3U\n");
    for i in 0..MAX_LISTED + 50 {
        text.push_str(&format!("https://radio.example/{i}\n"));
    }
    for i in 0..MAX_TRACKS + 5 {
        text.push_str(&format!(
            "#EXTINF:60,Artiste - Titre {i}\nAlbum\\{i:06}.flac\n"
        ));
    }
    let read = read(&text, Path::new(r"D:\Listes"));
    assert_eq!(read.entries.len(), MAX_TRACKS);
    assert_eq!(read.beyond, 5);
    assert_eq!(
        read.entries[MAX_TRACKS - 1].path,
        r"D:\Listes\Album\099999.flac"
    );
    assert_eq!(read.left_out.len(), MAX_LISTED);
    assert_eq!(read.more_left_out, 50);
}

#[test]
fn texts_read_are_bounded() {
    let long = "é".repeat(MAX_TEXT_CHARS + 50);
    let text = format!("#EXTINF:1,{long} - {long}\nC:\\{}\n", "x".repeat(400));
    let read = read(&text, Path::new(r"C:\Listes"));
    let entry = &read.entries[0];
    assert_eq!(
        entry.artist.as_ref().unwrap().chars().count(),
        MAX_TEXT_CHARS
    );
    assert_eq!(
        entry.title.as_ref().unwrap().chars().count(),
        MAX_TEXT_CHARS
    );
    assert_eq!(entry.text.chars().count(), MAX_SHOWN_CHARS);
    let too_long = format!("C:\\{}", "y".repeat(MAX_PATH_UNITS));
    let read = super::read(&too_long, Path::new(r"C:\Listes"));
    assert_eq!(read.left_out[0].reason, LeftOutReason::NotPath);
}

/// Bytes of no sense never make the reading fail.
#[test]
fn any_bytes_read_without_panicking() {
    let mut seed: u64 = 0x2545_F491_4F6C_DD1D;
    let alphabet = b"\\/:.?*<>|\"%#,-EXTINFfile Cabc\r\n\x00\xC3\xA9\xFF\x85";
    for _ in 0..2_000 {
        let length = usize::try_from(seed % 120).unwrap();
        let bytes: Vec<u8> = (0..length)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                alphabet[usize::try_from(seed % alphabet.len() as u64).unwrap()]
            })
            .collect();
        let read = read(&decode(&bytes), Path::new(r"C:\Listes"));
        for entry in &read.entries {
            assert!(entry.path.contains('\\'), "{:?}", entry.path);
        }
    }
}
