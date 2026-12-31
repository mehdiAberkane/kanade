import { describe, expect, it } from "vitest";
import {
  cutAtSettings,
  groupAt,
  searchSettings,
  sectionsAt,
  SETTINGS_GROUPS,
} from "./settingsSections";

/** The titles a search leaves. */
const found = (query: string) =>
  searchSettings(query).flatMap(({ sections }) => sections.map(({ title }) => title));

describe("the sections of Réglages (KAN-178)", () => {
  it("each have their own name, groups included", () => {
    const ids: string[] = SETTINGS_GROUPS.flatMap(({ id, sections }) => [
      id,
      ...sections.map((section) => section.id),
    ]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(SETTINGS_GROUPS.map(({ title }) => title)).toEqual([
      "Apparence",
      "Bibliothèque et listes",
      "Lecture et son",
      "Clavier",
      "Téléphone et envoi",
      "En ligne",
      "Données et mises à jour",
    ]);
  });

  it("are in the group of a place, the first one without any", () => {
    expect(groupAt(undefined).id).toBe("appearance");
    expect(groupAt("unknown").id).toBe("appearance");
    expect(groupAt("layout").id).toBe("appearance");
    expect(groupAt("sound").id).toBe("sound");
    expect(groupAt("equalizer").id).toBe("sound");
  });

  it("show all together, but those of the appearance, long as a page each (KAN-171)", () => {
    const shown = (place?: string) => sectionsAt(place).map(({ id }) => id);
    expect(shown("network")).toEqual(["online", "listenbrainz"]);
    expect(shown("online")).toEqual(["online", "listenbrainz"]);
    expect(shown("layout")).toEqual(["layout"]);
    expect([shown(), shown("appearance")]).toEqual([["theme"], ["theme"]]);
  });

  it("are found by their title or by another word for them", () => {
    expect(found("fondu")).toEqual(["Fondu enchaîné"]);
    expect(found("FONDU enchaine")).toEqual(["Fondu enchaîné"]);
    expect(found("replay")).toEqual(["Volume égalisé"]);
    expect(found("articles")).toEqual(["Réglés sur place"]);
    expect(found("musicbrainz")).toEqual(["Recherche en ligne"]);
    expect(found("apparence")).toEqual(["Thème", "Disposition", "Confort"]);
    expect(found("néon")).toEqual(["Thème"]);
    // Each word, from the start of one: « gal » is inside « égaliseur ».
    expect(found("fondu volume")).toEqual([]);
    expect(found("gal")).toEqual([]);
    expect(found("")).toHaveLength(20);
  });

  it("are the links of the texts that name them", () => {
    expect(cutAtSettings("Choisis-le dans Réglages › Lecture pour en lire plusieurs.")).toEqual([
      { text: "Choisis-le dans " },
      { text: "Réglages › Lecture", section: "player" },
      { text: " pour en lire plusieurs." },
    ]);
    expect(cutAtSettings("Réglages › Listes de lecture")).toEqual([
      { text: "Réglages › Listes de lecture", section: "playlists" },
    ]);
    expect(cutAtSettings("Réglages › Autre chose")).toEqual([{ text: "Réglages › Autre chose" }]);
  });

  it("are each named as they are in the texts of the window", () => {
    const sources = import.meta.glob<string>(
      ["../**/*.{ts,tsx}", "!../**/*.test.*", "!../dev/**"],
      {
        query: "?raw",
        import: "default",
        eager: true,
      },
    );
    const unknown = Object.entries(sources).flatMap(([file, source]) =>
      source
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
        .flatMap((line) => cutAtSettings(line))
        .filter(({ text, section }) => !section && /Réglages › (?!\$)/.test(text))
        .map(({ text }) => `${file}: ${text.trim()}`),
    );
    expect(unknown.filter((line) => !line.includes("settingsSections"))).toEqual([]);
  });
});
