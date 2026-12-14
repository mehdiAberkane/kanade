import { describe, expect, it } from "vitest";
import { errorText, formatNumber } from "./libraries";
import {
  AUTO_TEXTS,
  decades,
  EMPTY_FORM,
  formOf,
  MAX_LIMIT,
  newSeed,
  previewText,
  problemText,
  ruleOf,
  ruleSummary,
  type Rule,
  type RuleForm,
} from "./rules";

const form = (change: Partial<RuleForm>): RuleForm => ({ ...EMPTY_FORM, ...change });
const problem = (change: Partial<RuleForm>) => {
  const made = ruleOf(form(change));
  return "problem" in made ? made.problem : null;
};
const rule = (change: Partial<RuleForm>) => {
  const made = ruleOf(form(change));
  return "rule" in made ? made.rule : null;
};
const names = new Map([[1, "Musique"]]);
const summary = (r: Omit<Rule, "order"> & { order?: Rule["order"] }) =>
  ruleSummary({ order: "library", ...r }, (id) => names.get(id));

describe("a rule and its form", () => {
  it("gives a new rule's form, and refuses a rule that would take everything", () => {
    expect(formOf({ order: "library" })).toEqual(EMPTY_FORM);
    expect(ruleOf(EMPTY_FORM)).toEqual({
      problem:
        "Choisis au moins une condition ou une limite : sans elles, la liste prendrait toute la musique.",
    });
    // A limit alone is enough, and a random order keeps its seed.
    expect(rule({ limited: true, order: "random", seed: 7 })).toEqual({
      order: "random",
      seed: 7,
      limit: { unit: "tracks", value: 50 },
    });
    expect(rule({ limited: true, seed: 7 })).toEqual({
      order: "library",
      limit: { unit: "tracks", value: 50 },
    });
  });

  it("keeps a rule through its form", () => {
    const kept: Rule[] = [
      {
        genre: "Rock",
        artist: "Queen",
        yearFrom: 1970,
        yearTo: 1989,
        minSeconds: 210,
        maxSeconds: 400,
        formats: ["FLAC", "MP3"],
        lossless: true,
        library: 2,
        folders: [{ library: 2, folder: "Rock/Années 80" }, { folder: "Pop" }],
        minRating: 4,
        minPlays: 3,
        addedDays: 30,
        order: "random",
        limit: { unit: "minutes", value: 120 },
        seed: 12,
      },
      { lossless: false, maxPlays: 0, order: "added", limit: { unit: "megabytes", value: 2048 } },
      { maxPlays: 5, order: "rating", limit: { unit: "megabytes", value: 700 } },
      { genre: "Jazz", order: "library", limit: { unit: "minutes", value: 90 } },
      { genre: "Jazz", order: "library", limit: { unit: "tracks", value: 25 } },
    ];
    for (const r of kept) expect(ruleOf(formOf(r))).toEqual({ rule: r });
  });

  it("shows a rule in the form's words", () => {
    const shown = formOf({
      minSeconds: 210,
      lossless: true,
      maxPlays: 5,
      order: "random",
      limit: { unit: "minutes", value: 120 },
      seed: 3,
    });
    expect(shown).toMatchObject({
      minLength: "3:30",
      maxLength: "",
      lossless: "yes",
      plays: "atMost",
      playsCount: "5",
      limited: true,
      limitValue: "2",
      limitUnit: "hours",
      seed: 3,
    });
    expect(formOf({ lossless: false, maxPlays: 0, order: "library" })).toMatchObject({
      lossless: "no",
      plays: "never",
      playsCount: "",
    });
    // Both bounds never come from the form: the lower one is kept.
    expect(formOf({ minPlays: 2, maxPlays: 5, order: "library" })).toMatchObject({
      plays: "atLeast",
      playsCount: "2",
    });
    expect(formOf({ order: "library", limit: { unit: "megabytes", value: 3072 } })).toMatchObject({
      limitValue: "3",
      limitUnit: "gigabytes",
    });
    expect(formOf({ order: "library", limit: { unit: "megabytes", value: 1500 } })).toMatchObject({
      limitValue: "1500",
      limitUnit: "megabytes",
    });
  });

  it("reads what is typed", () => {
    expect(rule({ yearFrom: " 1990 ", yearTo: "1999", genre: "  Rock " })).toEqual({
      order: "library",
      genre: "Rock",
      yearFrom: 1990,
      yearTo: 1999,
    });
    expect(rule({ minLength: "2:00", maxLength: "360" })).toEqual({
      order: "library",
      minSeconds: 120,
      maxSeconds: 360,
    });
    expect(rule({ plays: "never", playsCount: "x" })).toEqual({ order: "library", maxPlays: 0 });
    expect(rule({ plays: "atMost", playsCount: "" })).toEqual({ order: "library", maxPlays: 0 });
    expect(rule({ plays: "atLeast", playsCount: "4" })).toEqual({ order: "library", minPlays: 4 });
    expect(rule({ addedDays: "7", library: "1", minRating: 3 })).toEqual({
      order: "library",
      addedDays: 7,
      library: 1,
      minRating: 3,
    });
    const folders = [
      { library: "", folder: " Live " },
      { library: "", folder: "  " },
      { library: "2", folder: "Rock\\Années 80" },
    ];
    expect(rule({ folders, order: "folder" })).toEqual({
      order: "folder",
      folders: [{ folder: "Live" }, { library: 2, folder: "Rock\\Années 80" }],
    });
    expect(rule({ limited: true, limitValue: "2", limitUnit: "gigabytes" })?.limit).toEqual({
      unit: "megabytes",
      value: 2048,
    });
    expect(rule({ limited: true, limitValue: "3", limitUnit: "hours" })?.limit).toEqual({
      unit: "minutes",
      value: 180,
    });
    // An unknown unit counts tracks.
    expect(
      rule({ limited: true, limitValue: "9", limitUnit: "weeks" as RuleForm["limitUnit"] })?.limit,
    ).toEqual({ unit: "tracks", value: 9 });
  });

  it("says why a form gives no rule", () => {
    expect(problem({ yearFrom: "19x" })).toBe("Une année s'écrit en chiffres.");
    expect(problem({ yearTo: "-1" })).toBe("Une année s'écrit en chiffres.");
    expect(problem({ yearFrom: "2000", yearTo: "1990" })).toBe(
      "La première année est après la dernière.",
    );
    expect(problem({ minLength: "trois" })).toBe("Une durée s'écrit 3:30, ou en secondes (210).");
    expect(problem({ maxLength: "1:75" })).toBe("Une durée s'écrit 3:30, ou en secondes (210).");
    expect(problem({ minLength: "6:00", maxLength: "2:00" })).toBe(
      "La durée minimale dépasse la durée maximale.",
    );
    expect(problem({ plays: "atLeast", playsCount: "beaucoup" })).toBe(
      "Un nombre d'écoutes s'écrit en chiffres.",
    );
    expect(problem({ addedDays: "1.5" })).toBe("Un nombre de jours s'écrit en chiffres.");
    expect(problem({ folders: [{ library: "2", folder: " " }] })).toBe(
      "Écris le dossier à suivre dans cette bibliothèque, ou retire sa ligne.",
    );
    const limit = "La limite s'écrit en chiffres, à partir de 1.";
    expect(problem({ limited: true, limitValue: "0" })).toBe(limit);
    expect(problem({ limited: true, limitValue: "dix" })).toBe(limit);
    expect(problem({ limited: true, limitValue: "1000", limitUnit: "gigabytes" })).toBe(limit);
    expect(problem({ limited: true, limitValue: String(MAX_LIMIT) })).toBeNull();
  });

  it("draws seeds a u32 holds, never 0", () => {
    expect(newSeed(() => 0)).toBe(1);
    expect(newSeed(() => 0.999_999_999_9)).toBeLessThan(2 ** 32);
    expect(newSeed()).toBeGreaterThan(0);
  });
});

describe("a rule in words", () => {
  it("says each condition", () => {
    expect(summary({})).toBe("Tous les morceaux · par artiste, album et piste");
    expect(
      summary({
        genre: "Rock",
        yearFrom: 1990,
        yearTo: 1999,
        order: "random",
        limit: { unit: "tracks", value: 50 },
      }),
    ).toBe("Genre « Rock », des années 1990 · au hasard · 50 morceaux au plus");
    expect(summary({ artist: "Nina Simone", order: "added" })).toBe(
      "Artiste « Nina Simone » · les derniers ajoutés d'abord",
    );
    expect(summary({ formats: ["FLAC", "ALAC"], lossless: true, order: "rating" })).toBe(
      "FLAC ou ALAC, sans perte · les mieux notés d'abord",
    );
    expect(summary({ formats: [], lossless: false })).toBe(
      "Avec perte · par artiste, album et piste",
    );
    expect(summary({ library: 1, folders: [{ folder: "Live" }] })).toBe(
      "Bibliothèque « Musique », dossier « Live » · par artiste, album et piste",
    );
    const folders = [
      { library: 1, folder: "Rock/Live" },
      { library: 9, folder: "Jazz" },
      { folder: "Pop" },
    ];
    expect(summary({ folders, order: "folder" })).toBe(
      "Dossiers « Rock/Live » (Musique) ou « Jazz » (bibliothèque retirée depuis) ou « Pop » · comme dans les dossiers",
    );
    const four = [...folders, { folder: "Soul" }];
    expect(summary({ folders: four })).toMatch(/ou « Pop » ou un autre · /);
    expect(summary({ folders: [...four, { folder: "Funk" }] })).toMatch(/ ou 2 autres · /);
    expect(summary({ folders: [], genre: "Rock" })).toMatch(/^Genre « Rock » · /);
    expect(summary({ library: 9 })).toBe(
      "Bibliothèque « retirée depuis » · par artiste, album et piste",
    );
    expect(summary({ minRating: 1, addedDays: 1 })).toBe(
      "1 étoile ou plus, ajoutés depuis 1 jour · par artiste, album et piste",
    );
    expect(summary({ minRating: 4, addedDays: 30 })).toBe(
      "4 étoiles ou plus, ajoutés depuis 30 jours · par artiste, album et piste",
    );
  });

  it("says years, durations and plays", () => {
    const first = (r: Omit<Rule, "order">) => summary(r).split(" · ")[0];
    expect(first({ yearFrom: 1995, yearTo: 1995 })).toBe("De 1995");
    expect(first({ yearFrom: 1991, yearTo: 2000 })).toBe("De 1991 à 2000");
    expect(first({ yearFrom: 1990, yearTo: 2005 })).toBe("De 1990 à 2005");
    expect(first({ yearFrom: 1990 })).toBe("De 1990 ou après");
    expect(first({ yearTo: 2000 })).toBe("De 2000 ou avant");
    expect(first({ minSeconds: 120, maxSeconds: 360 })).toBe("Durée de 2:00 à 6:00");
    expect(first({ minSeconds: 600 })).toBe("Durée de 10:00 ou plus");
    expect(first({ maxSeconds: 3725 })).toBe("Durée de 1:02:05 ou moins");
    expect(first({ maxPlays: 0 })).toBe("Jamais écoutés");
    expect(first({ minPlays: 2, maxPlays: 5 })).toBe("Écoutés de 2 à 5 fois");
    expect(first({ minPlays: 3 })).toBe("Écoutés au moins 3 fois");
    expect(first({ maxPlays: 1 })).toBe("Écoutés au plus 1 fois");
  });

  it("says the limit in its largest unit", () => {
    const last = (limit: Rule["limit"]) => summary({ limit }).split(" · ")[2];
    expect(last({ unit: "tracks", value: 1 })).toBe("1 morceau au plus");
    expect(last({ unit: "minutes", value: 90 })).toBe("90 min au plus");
    expect(last({ unit: "minutes", value: 120 })).toBe("2 h au plus");
    expect(last({ unit: "megabytes", value: 500 })).toBe("500 Mo au plus");
    expect(last({ unit: "megabytes", value: 1024 })).toBe("1 Go au plus");
    expect(last({ unit: "tracks", value: 2000 })).toBe(`${formatNumber(2000)} morceaux au plus`);
  });

  it("says what a rule holds, and why the Rust side refused one", () => {
    expect(previewText({ tracks: 0, durationMs: 0, size: 0 })).toBe(
      "Aucun morceau ne répond à cette règle pour l'instant.",
    );
    expect(
      previewText({ tracks: 120, durationMs: (7 * 60 + 32) * 60_000, size: 1.2 * 1024 ** 3 }),
    ).toBe("120 morceaux · 7 h 32 min · 1,2 Go");
    expect(previewText({ tracks: 1, durationMs: 200_000, size: 4_000_000 })).toBe(
      "1 morceau · 3:20 · 3,8 Mo",
    );
    expect(problemText("empty")).toBe(
      "Cette règle n'a ni condition ni limite : elle prendrait toute la musique.",
    );
    expect(problemText("range")).toBe("Un début est après sa fin (années, durées ou écoutes).");
    expect(problemText("limit")).toBe(`Une limite va de 1 à ${formatNumber(MAX_LIMIT)}.`);
    expect(problemText("rating")).toBe("Une note va de 0 à 5 étoiles.");
    expect(problemText("library")).toBe("Cette bibliothèque n'existe plus : choisis-en une autre.");
    expect(problemText("folders")).toBe("Une liste suit 100 dossiers au plus.");
    // As the Rust side's errors say them.
    expect(errorText({ code: "invalid_rule", problem: "rating" })).toBe(problemText("rating"));
    expect(errorText({ code: "playlist_by_rule" })).toBe(
      "Une liste par règle prend ses morceaux de sa règle : change la règle, ou fige la liste.",
    );
    expect(errorText({ code: "playlist_by_hand" })).toBe(
      "Cette liste n'a pas de règle : elle a peut-être été figée entre-temps.",
    );
  });

  it("describes each automatic playlist, and offers the decades found", () => {
    expect(Object.keys(AUTO_TEXTS)).toEqual([
      "recent",
      "top",
      "recentlyPlayed",
      "neverPlayed",
      "leastPlayed",
      "rediscover",
      "bestRated",
    ]);
    expect(decades([1995, 1991, null, 0, 2003, -5, 1969])).toEqual([2000, 1990, 1960]);
    expect(decades([])).toEqual([]);
  });
});
