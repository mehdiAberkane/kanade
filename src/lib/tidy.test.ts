import { describe, expect, it } from "vitest";
import {
  leftText,
  movable,
  previewText,
  reportText,
  reportTitle,
  templateProblemText,
  type Left,
  type PreviewMove,
  type TidyReport,
} from "./tidy";

const move = (fields: Partial<PreviewMove> = {}): PreviewMove => ({
  id: 1,
  library: "Musique",
  from: "a.flac",
  to: "b.flac",
  left: null,
  ...fields,
});

const report = (fields: Partial<TidyReport> = {}): TidyReport => ({
  moved: 0,
  neighbours: 0,
  unchanged: 0,
  left: [],
  moreLeft: 0,
  foldersRemoved: 0,
  cancelled: false,
  ...fields,
});

describe("Tidying's texts", () => {
  it("says why a template cannot be used", () => {
    expect(templateProblemText({ problem: "unknown_field", name: "artist" })).toBe(
      "« {artist} » n'est pas un champ : choisis-en un ci-dessous.",
    );
    expect(templateProblemText({ problem: "unbalanced" })).toMatch(/pas fermé/);
    expect(templateProblemText({ problem: "no_file_name" })).toMatch(/nom du fichier/);
    expect(templateProblemText({ problem: "no_title" })).toMatch(
      /\{titre\}, \{piste\} ou \{nom du fichier\}/,
    );
  });

  it("says why a file stays", () => {
    const reasons: Left[] = [
      { reason: "collision" },
      { reason: "exists" },
      { reason: "gone" },
      { reason: "damaged" },
      { reason: "changed" },
      { reason: "in_use" },
      { reason: "outside" },
      { reason: "link" },
      { reason: "album_left" },
      { reason: "failed", message: "Accès refusé" },
    ];
    const texts = reasons.map((left) => leftText(left));
    expect(new Set(texts).size).toBe(reasons.length);
    // Put back, out of the libraries followed (KAN-83).
    expect(leftText({ reason: "outside" }, true)).toMatch(/^hors des bibliothèques suivies/);
    expect(leftText({ reason: "gone" }, true)).toBe("fichier introuvable");
    // A junction on the way (KAN-108), put back or not.
    expect(leftText({ reason: "link" }, true)).toMatch(/lien ou une jonction/);
    expect(texts[texts.length - 1]).toBe(
      "Windows a refusé, fichier laissé en place (Accès refusé)",
    );
  });

  it("sums up a preview", () => {
    expect(previewText({ moves: [], unchanged: 0 })).toBe("Aucun fichier à ranger.");
    expect(previewText({ moves: [], unchanged: 3 })).toBe("Tout est déjà rangé : rien à déplacer.");
    const preview = {
      moves: [
        move(),
        move({ id: 2 }),
        move({ id: null, from: "cover.jpg" }),
        move({ id: 3, left: { reason: "exists" } }),
      ],
      unchanged: 1,
    };
    expect(previewText(preview)).toBe(
      "2 morceaux à déplacer · 1 fichier voisin suit · 1 laissé en place · 1 déjà rangé",
    );
    expect(movable(preview)).toBe(3);
    expect(previewText({ moves: [move({ left: { reason: "gone" } })], unchanged: 0 })).toBe(
      "0 morceau à déplacer · 1 laissé en place",
    );
  });

  it("sums up a report, of a tidying or of its undo", () => {
    const done = report({ moved: 12, neighbours: 3, foldersRemoved: 2, unchanged: 4 });
    expect(reportTitle(done, false)).toBe("Fichiers rangés");
    expect(reportTitle(done, true)).toBe("Rangement annulé");
    expect(reportText(done, false)).toBe(
      "12 morceaux déplacés · 3 fichiers voisins · 4 déjà rangés · 2 dossiers vides retirés",
    );
    expect(reportText(report({ moved: 1 }), true)).toBe("1 morceau remis en place");
    const left = report({ left: [{ reason: "gone", id: 1, name: "a.flac" }], moreLeft: 1 });
    expect(reportTitle(left, false)).toBe("Aucun fichier déplacé");
    expect(reportTitle(left, true)).toBe("Rien n'a été remis en place");
    expect(reportText(left, false)).toBe("0 morceau déplacé · 2 laissés en place");
    const stopped = report({ cancelled: true, neighbours: 1 });
    expect(reportTitle(report({ cancelled: true }), false)).toBe("Arrêté");
    expect(reportText(stopped, false)).toBe("Arrêté : 0 morceau déplacé · 1 fichier voisin");
    expect(reportTitle(report(), false)).toBe("Rien à ranger");
  });
});
