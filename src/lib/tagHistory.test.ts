import { describe, expect, it } from "vitest";
import { changeKind, editLines, keysText } from "./tagHistory";

describe("the history of the changes of tags (KAN-54)", () => {
  it("names a change from the items it wrote", () => {
    expect(changeKind(["rating"])).toBe("Notes écrites dans les fichiers");
    expect(changeKind(["replayGainTrackGain", "replayGainTrackPeak"])).toBe(
      "Volume analysé (ReplayGain)",
    );
    expect(changeKind(["title", "musicBrainzRelease"])).toBe("Tags trouvés sur MusicBrainz");
    expect(changeKind(["lyrics"])).toBe("Paroles enregistrées dans les tags");
    expect(changeKind(["lyrics", "title"])).toBe("Tags modifiés");
    expect(changeKind(["rating", "title"])).toBe("Tags modifiés");
    expect(changeKind(["replayGainTrackGain", "genre"])).toBe("Tags modifiés");
    // An old change whose items are not known.
    expect(changeKind([])).toBe("Tags modifiés");
  });

  it("says each item once, the year's two as one", () => {
    expect(
      keysText([
        "title",
        "track",
        "date",
        "year",
        "replayGainTrackGain",
        "replayGainAlbumPeak",
        "musicBrainzTrack",
        "musicBrainzRelease",
      ]),
    ).toBe("Titre, N° de piste, Année, ReplayGain, identifiants MusicBrainz");
    expect(keysText(["albumArtist", "rating"])).toBe("Artiste de l'album, Note");
    expect(keysText([])).toBe("");
  });

  it("puts a file's items before and after in words, in the editor's order", () => {
    const lines = editLines({
      id: 1,
      name: "01 - So What.flac",
      path: "D:\\Musique\\01 - So What.flac",
      before: { rating: [], genre: ["Jazz", "Cool"], title: ["so what"] },
      after: { rating: ["1"], title: ["So What"], musicBrainzRelease: ["abc"] },
    });
    expect(lines).toEqual([
      { key: "title", label: "Titre", before: "so what", after: "So What" },
      { key: "genre", label: "Genre", before: "Jazz ; Cool", after: "" },
      { key: "rating", label: "Note", before: "", after: "1 étoile" },
      {
        key: "musicBrainzRelease",
        label: "MusicBrainz : édition",
        before: "",
        after: "abc",
      },
    ]);
    const [stars] = editLines({
      id: 2,
      name: "a.mp3",
      path: "a.mp3",
      before: { rating: ["4"] },
      after: { rating: ["2"] },
    });
    expect([stars.before, stars.after]).toEqual(["4 étoiles", "2 étoiles"]);
    // Lyrics: their length, as the Rust side gives it (KAN-64).
    const [lyrics] = editLines({
      id: 3,
      name: "b.mp3",
      path: "b.mp3",
      before: { lyrics: [] },
      after: { lyrics: ["3214"] },
    });
    expect([lyrics.label, lyrics.before, lyrics.after.replace(/\s/g, " ")]).toEqual([
      "Paroles",
      "",
      "3 214 caractères",
    ]);
  });
});
