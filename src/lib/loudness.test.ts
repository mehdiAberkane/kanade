import { describe, expect, it } from "vitest";
import {
  leftLine,
  leftReason,
  loudnessGroups,
  previewLines,
  progressText,
  reportLines,
  type LoudnessPreview,
  type LoudnessReport,
} from "./loudness";
import type { Track } from "./tracks";

let nextId = 1;
function track(album: string | null, fields: Partial<Track> = {}): Track {
  const id = nextId++;
  return {
    id,
    libraryId: 1,
    status: "present",
    statusSinceMs: null,
    path: `D:\\Musique\\${album ?? "Divers"}\\${String(id)}.flac`,
    title: `Titre ${String(id)}`,
    artist: "Miles Davis",
    albumArtist: album === null ? null : "Miles Davis",
    album,
    track: id,
    disc: 1,
    year: 1959,
    genre: "Jazz",
    format: "FLAC",
    durationMs: 300_000,
    bitrateKbps: 900,
    size: 30_000_000,
    addedMs: null,
    modifiedMs: 1,
    hasCover: false,
    untitled: false,
    favorite: false,
    rating: 0,
    composer: null,
    sampleRate: null,
    bitDepth: null,
    codec: null,
    lossless: true,
    trackGain: null,
    albumGain: null,
    lyrics: 0,
    plays: 0,
    playedMs: null,
    skips: 0,
    ...fields,
  };
}

const preview = (fields: Partial<LoudnessPreview> = {}): LoudnessPreview => ({
  albums: 0,
  singles: 0,
  files: 0,
  durationMs: 0,
  done: 0,
  left: [],
  moreLeft: 0,
  ...fields,
});

const report = (fields: Partial<LoudnessReport> = {}): LoudnessReport => ({
  written: 0,
  unchanged: 0,
  done: 0,
  left: [],
  moreLeft: 0,
  cancelled: false,
  ...fields,
});

describe("what is measured", () => {
  it("takes each album whole, and the tracks without one on their own", () => {
    const blue = [track("Kind of Blue"), track("Kind of Blue"), track("Kind of Blue")];
    blue[2] = { ...blue[2], status: "missing" };
    const sketches = [track("Sketches of Spain"), track("Sketches of Spain")];
    const loose = [track(null), track(null)];
    const all = [...blue, ...sketches, ...loose];
    // One track of the album is enough to measure it whole; the one missing
    // is not asked. The album not chosen is left alone.
    const groups = loudnessGroups([blue[0], loose[1]], all);
    expect(groups).toEqual([
      { ids: [blue[0].id, blue[1].id], album: true },
      { ids: [loose[1].id], album: false },
    ]);
    // A track not in the list read is asked as it is.
    const elsewhere = track("Ailleurs");
    expect(loudnessGroups([elsewhere], all)).toEqual([{ ids: [elsewhere.id], album: false }]);
    // An album whose tracks are all gone gives nothing to measure.
    const gone = [track("Perdu", { status: "missing" })];
    expect(loudnessGroups(gone, gone)).toEqual([]);
  });
});

describe("texts", () => {
  it("says why a track is left", () => {
    expect(leftReason({ kind: "gone" })).toBe("introuvable ou illisible");
    expect(leftReason({ kind: "unsupported" })).toMatch(/^format dont Kanade ne lit pas le son/);
    expect(leftReason({ kind: "online_only" })).toMatch(/OneDrive/);
    expect(leftReason({ kind: "undecodable" })).toBe("son illisible : fichier abîmé");
    expect(leftReason({ kind: "silent" })).toBe("silencieux, ou trop court pour être mesuré");
    expect(leftReason({ kind: "refused", refusal: { kind: "read_only" } })).toBe(
      "fichier en lecture seule",
    );
    const titles = new Map([[1, "So What"]]);
    expect(leftLine({ id: 1, name: "a.opus", kind: "unsupported" }, titles)).toMatch(
      /^« So What » : format/,
    );
    expect(leftLine({ id: 2, name: "b.wav", kind: "silent" }, titles)).toMatch(/^« b\.wav » :/);
    expect(leftLine({ id: 3, name: "", kind: "gone" }, titles)).toBe(
      "« n° 3 » : introuvable ou illisible",
    );
  });

  it("previews what an analysis will do", () => {
    expect(previewLines(preview())).toEqual(["Rien à analyser."]);
    expect(
      previewLines(
        preview({ albums: 2, singles: 3, files: 25, durationMs: 5_430_000, done: 12, moreLeft: 2 }),
      ),
    ).toEqual([
      "25 fichiers à analyser (2 albums et 3 morceaux sans album, 1 h 31 min de musique).",
      "12 fichiers ont déjà leur ReplayGain : laissés tels quels.",
      "2 fichiers laissés :",
    ]);
    expect(
      previewLines(
        preview({
          singles: 1,
          files: 1,
          done: 1,
          left: [{ id: 1, name: "a.opus", kind: "unsupported" }],
        }),
      ),
    ).toEqual([
      "1 fichier à analyser (1 morceau sans album).",
      "1 fichier a déjà son ReplayGain : laissé tel quel.",
      "1 fichier laissé :",
    ]);
    expect(previewLines(preview({ albums: 1, files: 9, durationMs: 2_520_000 }))[0]).toBe(
      "9 fichiers à analyser (1 album, 42:00 de musique).",
    );
    expect(progressText({ done: 1200, total: 4000 })).toMatch(
      /^1\s200 sur 4\s000 fichiers analysés…$/,
    );
    expect(progressText({ done: 0, total: 1 })).toBe("0 sur 1 fichier analysé…");
  });

  it("reports what an analysis did", () => {
    const titles = new Map([[4, "Blue in Green"]]);
    expect(reportLines(report(), titles)).toEqual(["Aucun fichier modifié."]);
    expect(
      reportLines(
        report({
          written: 12,
          unchanged: 2,
          done: 30,
          left: [{ id: 4, name: "x.flac", kind: "refused", refusal: { kind: "in_use" } }],
          moreLeft: 3,
          cancelled: true,
        }),
        titles,
      ),
    ).toEqual([
      "Analyse arrêtée : les albums écrits le restent, la suite se fera à la prochaine.",
      "ReplayGain écrit dans 12 fichiers.",
      "2 fichiers avaient déjà ces valeurs.",
      "30 fichiers déjà analysés, laissés tels quels.",
      "« Blue in Green » : ouvert par un autre programme : ferme-le et réessaie.",
      "… et 3 autres laissés.",
    ]);
    expect(reportLines(report({ written: 1, unchanged: 1, done: 1, moreLeft: 1 }), titles)).toEqual(
      [
        "ReplayGain écrit dans 1 fichier.",
        "1 fichier avait déjà ces valeurs.",
        "1 fichier déjà analysé, laissé tel quel.",
        "… et 1 autre laissé.",
      ],
    );
  });
});
