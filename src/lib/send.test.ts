import { describe, expect, it } from "vitest";
import { itemReason, previewLine, reportLines, spaceLine, type SendPreview } from "./send";

/** French numbers use a narrow no-break space between thousands. */
const plain = (text: string) => text.replace(/\s/g, " ");

function preview(fields: Partial<SendPreview> = {}): SendPreview {
  return {
    items: [],
    copyFiles: 0,
    copyBytes: 0,
    there: 0,
    free: null,
    playlists: [],
    lyrics: 0,
    ...fields,
  };
}

const item = (state: SendPreview["items"][number]["state"]) => ({
  id: 1,
  to: "a.flac",
  size: 1,
  state,
});

describe("the sending's texts", () => {
  it("sums the preview up", () => {
    expect(previewLine(preview())).toBe("Rien à copier.");
    expect(
      plain(
        previewLine(
          preview({
            items: [item("copy"), item("copy"), item("there"), item("taken")],
            copyFiles: 2,
            copyBytes: 2048,
            there: 1,
          }),
        ),
      ),
    ).toBe("2 fichiers à copier (2 Ko), 1 déjà là, 1 laissé.");
    expect(previewLine(preview({ items: [item("copy")], copyFiles: 1, copyBytes: 10 }))).toBe(
      "1 fichier à copier (10 octets).",
    );
    // KAN-37: the `.lrc` beside the tracks go along.
    expect(
      previewLine(preview({ items: [item("copy")], copyFiles: 1, copyBytes: 10, lyrics: 1 })),
    ).toBe("1 fichier à copier (10 octets). Avec leurs paroles : 1 fichier de paroles (.lrc).");
    expect(plain(previewLine(preview({ lyrics: 3 })))).toBe(
      "Rien à copier. Avec leurs paroles : 3 fichiers de paroles (.lrc).",
    );
  });

  it("says the free space, and when it is short", () => {
    expect(spaceLine(preview())).toBeNull();
    expect(spaceLine(preview({ free: 2048, copyBytes: 1024 }))).toEqual({
      text: "2 Ko libres.",
      short: false,
    });
    const short = spaceLine(preview({ free: 1024, copyBytes: 2048 }));
    expect(short?.short).toBe(true);
    expect(short?.text).toBe("Pas assez de place : 1 Ko libres pour 2 Ko.");
  });

  it("says why a file stays", () => {
    expect([itemReason("copy"), itemReason("there")]).toEqual([null, null]);
    expect((["taken", "twice", "gone", "online"] as const).map((s) => itemReason(s))).toEqual([
      "un autre fichier porte déjà ce nom",
      "un autre morceau envoyé prend le même nom",
      "introuvable ou illisible",
      "seulement sur OneDrive",
    ]);
  });

  it("tells what a sending did", () => {
    const titles = new Map([[1, "So What"]]);
    expect(
      reportLines(
        {
          copied: 3,
          copiedBytes: 3072,
          there: 2,
          left: [
            { id: 1, failure: { code: "too_big" } },
            { id: 2, failure: { code: "failed", message: "accès refusé" } },
            { id: 3, failure: { code: "unreadable", message: "Accès refusé. (os error 5)" } },
          ],
          playlists: ["Soir.m3u8"],
          playlistsTaken: ["Matin.m3u8"],
          lyrics: 2,
          lyricsLeft: 2,
          stopped: "full",
          cancelled: false,
        },
        titles,
      ).map(plain),
    ).toEqual([
      "Le disque est plein : l'envoi s'est arrêté.",
      "3 fichiers copiés (3 Ko).",
      "2 fichiers déjà là, laissés tels quels.",
      "2 fichiers de paroles (.lrc) copiés avec leurs morceaux.",
      "2 fichiers de paroles (.lrc) laissés : un autre fichier porte déjà leur nom, ou la copie a échoué. Leurs morceaux sont envoyés.",
      "Liste « Soir.m3u8 » écrite.",
      "Liste « Matin.m3u8 » laissée : un autre fichier porte ce nom.",
      "« So What » laissé : trop gros pour ce disque (FAT32 : 4 Go par fichier).",
      "« n° 2 » laissé : la copie a échoué (accès refusé).",
      "« n° 3 » laissé : son fichier n'a pas pu être lu (Accès refusé. (os error 5)).",
    ]);
    const empty = {
      copied: 0,
      copiedBytes: 0,
      there: 0,
      left: [],
      playlists: [],
      playlistsTaken: [],
      lyrics: 0,
      lyricsLeft: 0,
      stopped: null,
      cancelled: true,
    };
    expect(reportLines(empty, titles)).toEqual([
      "Envoi arrêté : la suite se fera au prochain envoi.",
      "Aucun fichier copié.",
    ]);
    expect(reportLines({ ...empty, cancelled: false, stopped: "unplugged" }, titles)[0]).toMatch(
      /clé débranchée/,
    );
    expect(reportLines({ ...empty, cancelled: false, stopped: "protected" }, titles)[0]).toMatch(
      /protégé en écriture/,
    );
    expect(
      reportLines(
        {
          ...empty,
          cancelled: false,
          copied: 1,
          copiedBytes: 5,
          there: 1,
          lyrics: 1,
          lyricsLeft: 1,
        },
        titles,
      ),
    ).toEqual([
      "1 fichier copié (5 octets).",
      "1 fichier déjà là, laissé tel quel.",
      "1 fichier de paroles (.lrc) copié avec son morceau.",
      "1 fichier de paroles (.lrc) laissé : un autre fichier porte déjà son nom, ou la copie a échoué. Son morceau est envoyé.",
    ]);
  });
});
