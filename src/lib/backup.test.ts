import { describe, expect, it } from "vitest";
import { importedOf, previewOf, sampleBackup } from "../dev/mockBackup";
import {
  anyTicked,
  historyText,
  importedText,
  joinWords,
  missingLines,
  originText,
  savedText,
  sectionLines,
  tracksText,
  type BackupPreview,
} from "./backup";

const NONE = { libraries: false, settings: false, playlists: false, marks: false, listens: false };
const ALL = { libraries: true, settings: true, playlists: true, marks: true, listens: true };

/** A backup that changes nothing here. */
function nothing(): BackupPreview {
  return previewOf(NONE);
}

describe("the texts of a backup (KAN-42)", () => {
  it("joins words as French does", () => {
    expect(joinWords([])).toBe("");
    expect(joinWords(["a"])).toBe("a");
    expect(joinWords(["a", "b"])).toBe("a et b");
    expect(joinWords(["a", "b", "c"])).toBe("a, b et c");
  });

  it("says what an export wrote", () => {
    expect(
      savedText({ libraries: 1, playlists: 0, favorites: 1_200, ratings: 3, listens: 1 }),
    ).toBe(
      "Sauvegarde enregistrée : 1 bibliothèque, 0 liste de lecture, 1 200 favoris, 3 notes et 1 écoute, avec tes réglages.",
    );
  });

  it("says when and by which Kanade a backup was written", () => {
    expect(originText(sampleBackup(), "UTC")).toBe(
      "Sauvegarde du 28 nov. 2026, 18:30, faite par Kanade 0.9.0.",
    );
    expect(originText({ ...sampleBackup(), exportedMs: 0, app: "" })).toBe("Sauvegarde.");
  });

  it("says what each part would add or replace", () => {
    const all = sampleBackup();
    expect(sectionLines(all, "settings")).toEqual([
      "Remplacés : l'apparence, les colonnes de la liste des morceaux, le volume égalisé et le fondu enchaîné.",
      "Déjà pareils : les réglages de la bibliothèque et des mises à jour, l'affichage des albums, l'égaliseur, la file sans fin, le bouton « Précédent » et le modèle de rangement.",
      "Le lecteur de la sauvegarde n'est pas installé sur ce PC : celui d'ici reste.",
      "12 signalements ignorés de la page Santé ajoutés.",
    ]);
    expect(sectionLines(all, "playlists")).toEqual([
      "2 listes ajoutées : Road trip, Calme du dimanche.",
      "1 liste remplacée par celle du même nom : Années 80.",
      "1 dossier de listes créé.",
    ]);
    expect(sectionLines(all, "marks")).toEqual([
      "38 favoris ajoutés (82 déjà là).",
      "14 notes ajoutées, 3 notes remplacées et 28 déjà pareilles.",
    ]);
    expect(sectionLines(all, "listens")).toEqual([
      "Écoutes, passages ou dernière écoute plus récents dans la sauvegarde : 212 morceaux.",
      "1 840 écoutes ajoutées à l'historique (96 déjà là).",
      "Temps d'écoute complété sur 310 heures de l'historique.",
    ]);
    for (const section of ["libraries", "settings", "playlists", "marks", "listens"] as const) {
      expect(sectionLines(nothing(), section)).toEqual([]);
    }
  });

  it("names a refused folder once, and a long list in part", () => {
    const preview = nothing();
    preview.libraries.refused = [
      { root: "D:\\Musique", error: { code: "inside_library", name: "Tout" } },
      { root: "E:\\", error: { code: "too_broad", root: "E:\\" } },
    ];
    preview.libraries.already = Array.from({ length: 25 }, (_, i) => `B${String(i)}`);
    const lines = sectionLines(preview, "libraries");
    expect(lines[0]).toMatch(/^Déjà là : B0, B1, .+, B19 et 5 autres$/);
    expect(lines[1]).toMatch(/^Laissée : D:\\Musique\. /);
    expect(lines[2]).toMatch(/^Laissée\. .*E:\\/);
    expect(lines[2]).not.toContain("Laissée : E:");

    preview.marks = { ...preview.marks, favoritesAlready: 2, ratingsSame: 1 };
    expect(sectionLines(preview, "marks")).toEqual([
      "0 favori ajouté (2 déjà là).",
      "1 déjà pareille.",
    ]);
    preview.marks = { ...preview.marks, favorites: 2, favoritesAlready: 0, ratingsSame: 0 };
    expect(sectionLines(preview, "marks")).toEqual(["2 favoris ajoutés."]);

    // KAN-48: every playback already there.
    preview.listens = { counts: 1, plays: 0, playsAlready: 3, hours: 1 };
    expect(sectionLines(preview, "listens")).toEqual([
      "Écoutes, passages ou dernière écoute plus récents dans la sauvegarde : 1 morceau.",
      "0 écoute ajoutée à l'historique (3 déjà là).",
      "Temps d'écoute complété sur 1 heure de l'historique.",
    ]);
    preview.listens = { counts: 0, plays: 2, playsAlready: 0, hours: 0 };
    expect(sectionLines(preview, "listens")).toEqual(["2 écoutes ajoutées à l'historique."]);
  });

  it("says where the tracks land, and names the ones not found", () => {
    const all = sampleBackup();
    expect(tracksText(all)).toBe(
      "Morceaux : 1 204 retrouvés à leur emplacement, 37 retrouvés par leurs tags et leur durée, " +
        "18 retrouvés au prochain scan de leur bibliothèque et 4 introuvables.",
    );
    expect(tracksText(nothing())).toBeNull();
    expect(missingLines(all)).toEqual([
      "Blue in Green — Miles Davis",
      "Naima — John Coltrane",
      "Gnossienne n° 1 — Erik Satie",
      "Interlude",
    ]);
    const many = missingLines({ ...all, tracks: { ...all.tracks, missing: 54 } });
    expect(many[many.length - 1]).toBe("… et 50 autres");
  });

  it("keeps the history for the record", () => {
    expect(historyText(sampleBackup())).toBe(
      "L'historique (9 modifications de tags et 2 rangements) reste dans le fichier pour mémoire : il ne s'importe pas.",
    );
    const one = { ...sampleBackup(), history: { tags: 0, tidyings: 1 } };
    expect(historyText(one)).toMatch(/^L'historique \(1 rangement\)/);
    expect(historyText({ ...one, history: { tags: 0, tidyings: 0 } })).toBeNull();
  });

  it("says what an import did", () => {
    expect(importedText(importedOf(ALL))).toBe(
      "Sauvegarde importée : 1 bibliothèque, 4 réglages, 3 listes de lecture, 38 favoris, 17 notes et 1 840 écoutes. " +
        String.raw`2 bibliothèques laissées : \\NAS-SALON\Musique et F:\Ancien disque\Musique. ` +
        "Les morceaux pas encore dans l'index arrivent avec le scan de leur bibliothèque.",
    );
    expect(importedText(nothing())).toBe("Rien à importer : tout était déjà là.");
    // KAN-82: only a library, whose folder is not on this PC.
    const left = nothing();
    left.libraries.refused = importedOf(ALL).libraries.refused.slice(1);
    expect(importedText(left)).toBe(
      String.raw`Rien d'importé. 1 bibliothèque laissée : F:\Ancien disque\Musique.`,
    );
    // Only counts raised, no playback added.
    const counted = nothing();
    counted.listens = { counts: 2, plays: 0, playsAlready: 4, hours: 0 };
    expect(importedText(counted)).toBe("Sauvegarde importée : des compteurs d'écoute.");
  });

  it("imports only when a part is ticked", () => {
    expect(anyTicked(NONE)).toBe(false);
    expect(anyTicked({ ...NONE, marks: true })).toBe(true);
    expect(anyTicked({ ...NONE, listens: true })).toBe(true);
  });
});
