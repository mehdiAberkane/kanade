import { describe, expect, it } from "vitest";
import { ruleDraft } from "./ruleDraft";
import { NO_FILTERS, type Filters } from "./search";

const labels = new Map([
  ["rock", "Rock"],
  ["jazz", "Jazz"],
]);

const draft = (filters: Partial<Filters>, query = "", library: number | null = null) =>
  ruleDraft({ library, query, filters: { ...NO_FILTERS, ...filters } }, labels);

describe("the filters as a playlist by rule (KAN-188)", () => {
  it("says what a rule can", () => {
    expect(
      draft(
        {
          genres: ["rock"],
          decades: [1980, 1970],
          formats: ["FLAC", "MP3"],
          quality: ["lossless"],
          durations: ["long", "medium"],
          recent: 30,
          neverPlayed: true,
          minRating: 3,
        },
        "",
        4,
      ),
    ).toEqual({
      rule: {
        genre: "Rock",
        yearFrom: 1970,
        yearTo: 1989,
        formats: ["FLAC", "MP3"],
        lossless: true,
        minSeconds: 120,
        maxSeconds: 599,
        addedDays: 30,
        maxPlays: 0,
        minRating: 3,
        library: 4,
        order: "library",
      },
      left: [],
    });
    // An open end: under 2 minutes, or over 10.
    expect(draft({ durations: ["short"] })?.rule).toEqual({ maxSeconds: 119, order: "library" });
    expect(draft({ durations: ["veryLong"] })?.rule).toEqual({ minSeconds: 600, order: "library" });
    expect(draft({ quality: ["lossy"] })?.rule).toEqual({ lossless: false, order: "library" });
  });

  it("names what no rule says", () => {
    expect(
      draft(
        {
          genres: ["rock", "jazz"],
          decades: [1960, 1980],
          durations: ["short", "long"],
          formats: ["MP3"],
          minBitrate: 320,
          noCover: true,
          incomplete: true,
          noGain: true,
          favorite: true,
        },
        " nina ",
      ),
    ).toEqual({
      rule: { formats: ["MP3"], order: "library" },
      left: [
        "Rock",
        "Jazz",
        "Années 1960",
        "Années 1980",
        "320 kb/s ou plus",
        "Moins de 2 min",
        "5 à 10 min",
        "Sans pochette",
        "Tags incomplets",
        "Sans ReplayGain",
        "Favoris",
        "la recherche « nina »",
      ],
    });
    // No genre, no year: no rule says them either.
    expect(draft({ genres: [""], decades: [0], minRating: 5 })?.left).toEqual([
      "Sans genre",
      "Sans année",
    ]);
  });

  it("is none when a rule would say nothing of them", () => {
    expect(draft({}, "nina", 4)).toBeNull();
    expect(draft({ noCover: true })).toBeNull();
    // Both of them, all of them: every track, or nearly.
    expect(draft({ quality: ["lossless", "lossy"] })).toBeNull();
    expect(draft({ durations: ["short", "medium", "long", "veryLong"] })).toBeNull();
  });
});
