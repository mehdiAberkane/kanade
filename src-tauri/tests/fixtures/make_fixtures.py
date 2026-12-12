"""Regenerates the audio test files: one second of a 440 Hz tone, without
tags, in WAV, MP3, FLAC, Ogg Vorbis, Opus, M4A (also with its index last) and
WMA. Needs Python 3 and VLC 3 (no download).

    python tests/fixtures/make_fixtures.py [output folder]
"""

import math
import struct
import subprocess
import sys
import wave
from pathlib import Path

VLC = Path(r"C:\Program Files\VideoLAN\VLC\vlc.exe")
RATE = 44100
# (file, VLC transcode options, VLC muxer)
TARGETS = [
    ("tone.mp3", "acodec=mp3,ab=64,channels=1,samplerate=44100", "raw"),
    ("tone.flac", "acodec=flac,channels=1,samplerate=44100", "raw"),
    ("tone.ogg", "acodec=vorb,ab=64,channels=1,samplerate=44100", "ogg"),
    ("tone.opus", "acodec=opus,ab=32,channels=1,samplerate=48000", "ogg"),
    ("tone.m4a", "acodec=mp4a,ab=64,channels=1,samplerate=44100", "mp4"),
    ("tone.wma", "acodec=wma2,ab=64,channels=1,samplerate=44100", "asf"),
]


def write_tone(path: Path) -> None:
    """One second, mono, 44.1 kHz, 16 bits."""
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(
            b"".join(
                struct.pack("<h", int(8000 * math.sin(2 * math.pi * 440 * i / RATE)))
                for i in range(RATE)
            )
        )


def transcode(src: Path, dst: Path, options: str, mux: str) -> None:
    sout = f"#transcode{{{options}}}:std{{access=file,mux={mux},dst='{dst.resolve().as_posix()}'}}"
    args = [str(VLC), "-I", "dummy", "--dummy-quiet", "--play-and-exit",
            "--no-media-library", "--no-one-instance", src.resolve().as_uri(), "--sout", sout]
    try:
        # VLC does not exit by itself after writing the file: stop it.
        subprocess.run(args, timeout=30, capture_output=True, check=False)
    except subprocess.TimeoutExpired:
        pass
    if not dst.exists() or dst.stat().st_size == 0:
        sys.exit(f"VLC did not write {dst}")


def patch_flac_total_samples(path: Path, total: int) -> None:
    """VLC's raw FLAC leaves the total sample count of STREAMINFO at 0, an
    unknown duration; real FLAC files carry it."""
    data = bytearray(path.read_bytes())
    if data[:4] != b"fLaC":
        sys.exit(f"{path} is not a FLAC file")
    field = int.from_bytes(data[18:26], "big")
    field = (field & ~((1 << 36) - 1)) | total
    data[18:26] = field.to_bytes(8, "big")
    path.write_bytes(bytes(data))


def moov_last(src: Path, dst: Path) -> None:
    """The M4A with its index (`moov`) after its sound (`mdat`), as ffmpeg
    lays it out by default: the chunk offsets of `stco`/`co64` follow the
    sound to its new place (KAN-98)."""
    data = src.read_bytes()
    atoms = []
    pos = 0
    while pos < len(data):
        size, kind = struct.unpack(">I4s", data[pos:pos + 8])
        atoms.append((kind, data[pos:pos + size]))
        pos += size
    old_mdat = sum(len(a) for k, a in atoms[:[k for k, _ in atoms].index(b"mdat")])
    rest = [a for k, a in atoms if k != b"moov"]
    new_mdat = sum(len(a) for a in rest[:[k for k, _ in atoms if k != b"moov"].index(b"mdat")])
    moov = bytearray(next(a for k, a in atoms if k == b"moov"))
    shift_offsets(moov, 8, len(moov), new_mdat - old_mdat)
    dst.write_bytes(b"".join(rest) + bytes(moov))


def shift_offsets(atom: bytearray, start: int, end: int, shift: int) -> None:
    """Moves every chunk offset of the atoms between `start` and `end`."""
    pos = start
    while pos < end:
        size, kind = struct.unpack(">I4s", atom[pos:pos + 8])
        if kind in (b"trak", b"mdia", b"minf", b"stbl"):
            shift_offsets(atom, pos + 8, pos + size, shift)
        elif kind in (b"stco", b"co64"):
            width = 4 if kind == b"stco" else 8
            count = struct.unpack(">I", atom[pos + 12:pos + 16])[0]
            for i in range(count):
                at = pos + 16 + width * i
                value = int.from_bytes(atom[at:at + width], "big") + shift
                atom[at:at + width] = value.to_bytes(width, "big")
        pos += size


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent
    out.mkdir(parents=True, exist_ok=True)
    wav = out / "tone.wav"
    write_tone(wav)
    for name, options, mux in TARGETS:
        transcode(wav, out / name, options, mux)
    patch_flac_total_samples(out / "tone.flac", RATE)
    moov_last(out / "tone.m4a", out / "tone-moov-last.m4a")
    print("written:", ", ".join(["tone.wav"] + [t[0] for t in TARGETS] + ["tone-moov-last.m4a"]))


if __name__ == "__main__":
    main()
