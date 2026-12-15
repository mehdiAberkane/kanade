import { describe, expect, it } from "vitest";
import {
  albumArtists,
  capitalized,
  NAME_TEMPLATES,
  nameTail,
  numbered,
  numberError,
  readName,
  readNameTemplate,
  tidySpaces,
  type NameTemplate,
} from "./tagTools";

describe("numbering the tracks", () => {
  it("numbers them in their order, from the number chosen", () => {
    expect(numbered([7, 3, 9], 1)).toEqual(
      new Map([
        [7, "1"],
        [3, "2"],
        [9, "3"],
      ]),
    );
    expect([...numbered([7, 3], 12).values()]).toEqual(["12", "13"]);
  });

  it("takes a number from 1 whose last stays within 9 999", () => {
    expect(numberError("1", 12)).toBeNull();
    expect(numberError(" 3 ", 12)).toBeNull();
    expect(numberError("9999", 1)).toBeNull();
    expect(numberError("0", 12)).toBe("Un nombre de 1 à 9 999.");
    expect(numberError("", 12)).toBe("Un nombre de 1 à 9 999.");
    expect(numberError("1.5", 12)).toBe("Un nombre de 1 à 9 999.");
    expect(numberError("9990", 12)).toBe("Le dernier numéro dépasserait 9 999.");
  });
});

describe("the case and the spaces", () => {
  it("takes the spaces in excess away", () => {
    expect(tidySpaces("  So   What  ")).toBe("So What");
    expect(tidySpaces("So What ( Live )")).toBe("So What (Live)");
    expect(tidySpaces("Blue [ Take 2 ] { x }")).toBe("Blue [Take 2] {x}");
    expect(tidySpaces("Tab\there")).toBe("Tab here");
  });

  it("gives each word a capital, the short ones small inside the title", () => {
    expect(capitalized("la vie en rose")).toBe("La Vie en Rose");
    expect(capitalized("au clair de la lune")).toBe("Au Clair de la Lune");
    expect(capitalized("the end of the world")).toBe("The End of the World");
    // Never last, nor after a bracket, a colon or a dash.
    expect(capitalized("what it's made of")).toBe("What It's Made Of");
    expect(capitalized("song (the live take)")).toBe("Song (The Live Take)");
    expect(capitalized("intro - the start")).toBe("Intro - The Start");
    expect(capitalized("part one: a new day")).toBe("Part One: A New Day");
    expect(capitalized("rock-and-roll")).toBe("Rock-and-Roll");
    expect(capitalized("  so   what  ")).toBe("So What");
    expect(capitalized("")).toBe("");
  });

  it("knows the accents and the elided articles", () => {
    expect(capitalized("élan vital")).toBe("Élan Vital");
    expect(capitalized("l'été indien")).toBe("L'Été Indien");
    expect(capitalized("la chanson d'amour")).toBe("La Chanson d'Amour");
    expect(capitalized("le temps d'un été")).toBe("Le Temps d'un Été");
    expect(capitalized("cassettes d’hiver")).toBe("Cassettes d’Hiver");
    expect(capitalized("c'est la vie")).toBe("C'est la Vie");
    expect(capitalized("don't stop me now")).toBe("Don't Stop Me Now");
    expect(capitalized("2 unlimited")).toBe("2 Unlimited");
    expect(capitalized("rock 'n' roll")).toBe("Rock 'N' Roll");
  });

  it("leaves a word with capitals as written, and a title shouted in small letters", () => {
    expect(capitalized("AC/DC live")).toBe("AC/DC Live");
    expect(capitalized("paul McCartney")).toBe("Paul McCartney");
    expect(capitalized("my iPhone")).toBe("My iPhone");
    expect(capitalized("ABBA")).toBe("ABBA");
    expect(capitalized("R.E.M.")).toBe("R.E.M.");
    expect(capitalized("THE BEATLES")).toBe("The Beatles");
    expect(capitalized("LIVE AT THE OLYMPIA")).toBe("Live at the Olympia");
    expect(capitalized("The Fall Of The House")).toBe("The Fall of the House");
  });
});

describe("the artist copied to the album's", () => {
  const artists = new Map([
    [1, "Miles Davis feat. John Coltrane"],
    [2, "Simon & Garfunkel"],
    [3, "  "],
    [4, "Daft Punk (ft. Pharrell Williams)"],
  ]);

  it("leaves the guests out, unless asked, and the tracks without an artist", () => {
    expect(albumArtists(artists, false)).toEqual(
      new Map([
        [1, "Miles Davis"],
        [2, "Simon & Garfunkel"],
        [4, "Daft Punk"],
      ]),
    );
    expect(albumArtists(artists, true).get(1)).toBe("Miles Davis feat. John Coltrane");
    expect(albumArtists(artists, true).has(3)).toBe(false);
    // Several artists (KAN-59): each one's guest left out, once each.
    const several = new Map([[1, "A feat. B; C;A (ft. D)"]]);
    expect(albumArtists(several, false).get(1)).toBe("A; C");
    expect(albumArtists(several, true).get(1)).toBe("A feat. B; C;A (ft. D)");
  });
});

describe("the fields read in the files' names", () => {
  const template = (text: string): NameTemplate => {
    const read = readNameTemplate(text);
    if ("error" in read) throw new Error(read.error);
    return read;
  };
  const path = (name: string) =>
    String.raw`D:\Musique\Miles Davis\1959 - Kind of Blue` + "\\" + name;

  it("reads the fields of a template", () => {
    const read = template("{piste} - {titre}");
    expect(read.fields).toEqual(["track", "title"]);
    expect(readName(read, path("01 - So What.flac"), true)).toEqual({
      track: "1",
      title: "So What",
    });
    // The spaces around a dash are optional.
    expect(readName(read, path("02-Freddie Freeloader.mp3"), true)).toEqual({
      track: "2",
      title: "Freddie Freeloader",
    });
    expect(readName(read, path("So What.flac"), true)).toBeNull();
  });

  it("takes the least for a field, and numbers only for a number", () => {
    const read = template("{artiste} - {titre}");
    expect(readName(read, path("Miles Davis - So - What.flac"), true)).toEqual({
      artist: "Miles Davis",
      title: "So - What",
    });
    expect(readName(template("{piste}{titre}"), path("03Blue in Green.flac"), true)).toEqual({
      track: "3",
      title: "Blue in Green",
    });
    expect(readName(template("{piste} {titre}"), path("Track Blue.flac"), true)).toBeNull();
  });

  it("reads the folders above, and skips a part with {*}", () => {
    const read = template(String.raw`{année} - {album}\{piste} - {titre}`);
    expect(read.parts).toBe(2);
    expect(readName(read, path("01 - So What.flac"), true)).toEqual({
      year: "1959",
      album: "Kind of Blue",
      track: "1",
      title: "So What",
    });
    expect(readName(template("{artiste}/{*}/{titre}"), path("x.flac"), true)).toEqual({
      artist: "Miles Davis",
      title: "x",
    });
    // A path with fewer folders than the template reads.
    expect(readName(template(String.raw`{*}\{*}\{titre}`), "x.flac", true)).toBeNull();
    expect(readName(template("{*} - {titre}"), path("CD1 - So What.flac"), true)).toEqual({
      title: "So What",
    });
  });

  it("reads a _ as a space, when asked", () => {
    const read = template("{piste} - {titre}");
    expect(readName(read, path("01_-_So_What.flac"), true)).toEqual({
      track: "1",
      title: "So What",
    });
    expect(readName(read, path("01_-_So_What.flac"), false)).toBeNull();
    expect(readName(template("{titre}"), path("So_What.flac"), false)).toEqual({
      title: "So_What",
    });
  });

  it("leaves out a value no tag can hold", () => {
    const read = template("{année} - {piste} - {titre}");
    expect(readName(read, path("0999 - 0 - So What.flac"), true)).toEqual({ title: "So What" });
    expect(
      readName(template("{disque}-{piste} {titre}"), path("2-05 Flamenco.flac"), true),
    ).toEqual({ disc: "2", track: "5", title: "Flamenco" });
  });

  it("says why a template cannot be read", () => {
    expect(readNameTemplate("{inconnu} - {titre}")).toEqual({
      error: "Champ inconnu : {inconnu}.",
    });
    expect(readNameTemplate("{titre} - {Titre}")).toEqual({
      error: "{Titre} est deux fois dans le modèle.",
    });
    expect(readNameTemplate("sans champ")).toEqual({
      error: "Le modèle ne lit aucun champ : écris-en un, comme {titre}.",
    });
    expect(readNameTemplate("{*}")).toHaveProperty("error");
    // Without accents nor case, the apostrophe either way.
    expect(template("{Annee} {ARTISTE DE L’ALBUM}").fields).toEqual(["year", "albumArtist"]);
  });

  it("proposes templates it can read", () => {
    for (const proposed of NAME_TEMPLATES) {
      expect(readNameTemplate(proposed)).not.toHaveProperty("error");
    }
  });

  it("shows the part of the path a template reads", () => {
    expect(nameTail(path("01 - So What.flac"), 1)).toBe("01 - So What");
    expect(nameTail(path("01 - So What.flac"), 2, true)).toBe(
      String.raw`1959 - Kind of Blue\01 - So What.flac`,
    );
    expect(nameTail("x.flac", 2)).toBeNull();
  });
});
