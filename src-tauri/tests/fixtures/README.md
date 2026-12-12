# Audio test files

One second of a 440 Hz tone (mono, 44.1 kHz), **without tags**, in seven formats:
`tone.wav`, `tone.mp3`, `tone.flac`, `tone.ogg` (Vorbis), `tone.opus`, `tone.m4a`
(AAC in MP4) and `tone.wma` (WMA 2 in ASF). Made here, nothing downloaded: no
third-party content.

`tone-moov-last.m4a` is `tone.m4a` with its index (`moov`) after its sound
(`mdat`), as ffmpeg lays an MP4 out by default: the script moves the atom and
shifts the chunk offsets (KAN-98).

The Rust tests copy them to a temporary folder and write the tags they need with
lofty, so each format is tested with and without tags. lofty does not write ASF: the
WMA's tags are written by the tests' own helpers (`src/library/asf/tests.rs`).

Regenerate them with Python 3 and VLC 3 (`C:\Program Files\VideoLAN\VLC\vlc.exe`):

```powershell
python src-tauri/tests/fixtures/make_fixtures.py
```

Known quirks, handled by the script or the tests:

- VLC's FLAC leaves the total sample count at 0 (unknown duration); the script
  writes 44100 in the STREAMINFO block, as a real FLAC file has it.
- The MP3 encoder drops the last partial frame: the MP3 lasts 0.89 s.
- VLC's ASF muxer leaves the preroll (2 s) out of the play duration, which a WMA of
  Windows Media Player includes, and writes 1 as the file's highest bitrate. Kanade
  takes a play duration shorter than the preroll as it is (`src/library/asf.rs`), and
  the bitrate from the audio stream: the WMA lasts 0.93 s, at 64 kbps.
- VLC does not exit after writing a file; the script stops it after 30 s.
