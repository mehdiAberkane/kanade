import { describe, expect, it } from "vitest";
import {
  coverReportTitle,
  extractLines,
  kindText,
  pictureLine,
  previewLines,
  savedText,
  summaryText,
  tracksText,
  type AlbumPictures,
  type LightenPreview,
  type LightenReport,
  type PictureInfo,
} from "./coverEdit";
import type { TagReport } from "./tags";

/** French numbers use a narrow no-break space between thousands. */
const plain = (text: string) => text.replace(/\s/g, " ");

function picture(fields: Partial<PictureInfo> = {}): PictureInfo {
  return {
    key: "a",
    kind: "front",
    mime: "image/jpeg",
    width: 1_200,
    height: 1_200,
    bytes: 245_000,
    tracks: 12,
    front: true,
    ...fields,
  };
}

function album(fields: Partial<AlbumPictures> = {}): AlbumPictures {
  return { tracks: 12, read: 12, without: 0, pictures: [picture()], folder: null, ...fields };
}

describe("the cover window's texts", () => {
  it("names the kinds of pictures", () => {
    expect(
      ["front", "back", "leaflet", "media", "artist", "other"].map((k) =>
        kindText(k as PictureInfo["kind"]),
      ),
    ).toEqual(["Pochette", "Dos", "Livret", "Disque", "Artiste", "Autre image"]);
  });

  it("tells a picture's size, weight and type", () => {
    expect(plain(pictureLine(picture()))).toBe("1 200 × 1 200 px · 239,3 Ko · JPEG");
    expect(plain(pictureLine({ width: null, height: 10, bytes: 900, mime: "image/x-icon" }))).toBe(
      "900 octets · image/x-icon",
    );
    expect(pictureLine({ width: 1, height: 1, bytes: 67, mime: "IMAGE/PNG" })).toBe(
      "1 × 1 px · 67 octets · PNG",
    );
    expect(pictureLine({ width: 1, height: 1, bytes: 67 })).toBe("1 × 1 px · 67 octets");
  });

  it("tells how many tracks hold a picture", () => {
    expect(tracksText(picture(), 12)).toBe("dans les 12 pistes");
    expect(tracksText(picture({ tracks: 1 }), 1)).toBe("dans la piste");
    expect(tracksText(picture({ tracks: 3 }), 12)).toBe("dans 3 pistes sur 12");
    expect(tracksText(picture({ tracks: 1 }), 12)).toBe("dans 1 piste sur 12");
  });

  it("sums the album's covers up", () => {
    expect(summaryText(album())).toBe("Toutes les pistes ont la même pochette.");
    expect(summaryText(album({ tracks: 1, read: 1 }))).toBe("La piste a sa pochette.");
    expect(
      summaryText(
        album({
          pictures: [picture(), picture({ key: "b", tracks: 2 })],
          without: 1,
          tracks: 14,
          read: 13,
        }),
      ),
    ).toBe(
      "Les pistes n'ont pas toutes la même pochette : 2 différentes. 1 piste n'a pas de pochette. 1 fichier n'a pas pu être lu.",
    );
    expect(summaryText(album({ without: 3, tracks: 14 }))).toBe(
      "3 pistes n'ont pas de pochette. 2 fichiers n'ont pas pu être lus.",
    );
    expect(
      summaryText(album({ pictures: [picture({ front: false, kind: "back" })], without: 12 })),
    ).toBe("Aucune piste n'a de pochette.");
    expect(summaryText(album({ read: 0 }))).toBe(
      "Aucun fichier n'a pu être lu : introuvables, ou seulement sur OneDrive.",
    );
  });

  it("titles what a change did", () => {
    const report = (fields: Partial<TagReport>): TagReport => ({
      written: 0,
      unchanged: 0,
      refused: [],
      moreRefused: 0,
      cancelled: false,
      ...fields,
    });
    expect(coverReportTitle(report({ written: 3 }), false)).toBe("Pochette enregistrée");
    expect(coverReportTitle(report({ written: 3 }), true)).toBe("Pochettes rétablies");
    expect(coverReportTitle(report({ moreRefused: 1 }), false)).toBe("Aucun fichier modifié");
    expect(coverReportTitle(report({ moreRefused: 1 }), true)).toBe("Rien n'a été rétabli");
    expect(coverReportTitle(report({ cancelled: true }), false)).toBe("Arrêté");
    expect(coverReportTitle(report({ unchanged: 4 }), false)).toBe("Rien à modifier");
  });

  it("tells what making the covers lighter would do, then did (KAN-58)", () => {
    const preview: LightenPreview = {
      tracks: 5,
      files: 2,
      shrunk: 2,
      removed: 1,
      bytesBefore: 4 * 1_048_576,
      bytesAfter: 1_048_576,
      unchanged: 1,
      left: 2,
    };
    expect(previewLines(preview, { shrink: 1_200, strip: "others" }).map(plain)).toEqual([
      "2 fichiers à modifier : 2 images réduites, 1 image retirée.",
      "Environ 3 Mo gagnés : leurs images passent de 4 Mo à 1 Mo.",
      "1 fichier est déjà léger.",
      "2 fichiers ne peuvent pas être modifiés : introuvable, illisible, en lecture seule ou seulement sur OneDrive.",
    ]);
    const one = { ...preview, files: 1, shrunk: 0, unchanged: 3, left: 1 };
    expect(previewLines(one, { shrink: null, strip: "all" }).map(plain)).toEqual([
      "1 fichier à modifier : 1 image retirée.",
      "Environ 3 Mo gagnés : leurs images passent de 4 Mo à 1 Mo.",
      "3 fichiers sont déjà légers.",
      "1 fichier ne peut pas être modifié : introuvable, illisible, en lecture seule ou seulement sur OneDrive.",
    ]);
    // Nothing to do: why, and not that the others are light.
    const none = { ...preview, files: 0, left: 0 };
    expect(previewLines(none, { shrink: 800, strip: "none" })).toEqual([
      "Rien à alléger : les images sont déjà assez petites.",
    ]);
    expect(previewLines(none, { shrink: null, strip: "others" })).toEqual([
      "Rien à alléger : aucune image à réduire ni à retirer.",
    ]);
    // Never less than nothing won.
    const report: LightenReport = {
      written: 1,
      unchanged: 0,
      refused: [],
      moreRefused: 0,
      cancelled: false,
      sizeBefore: 1_024,
      sizeAfter: 2_048,
    };
    expect(plain(savedText(report))).toBe("Place gagnée : 0 octets (de 1 Ko à 2 Ko).");
  });

  it("tells what an extraction did, folder by folder", () => {
    expect(extractLines({ written: ["Kind of Blue"], kept: [], without: [] })).toEqual([
      "cover.jpg écrit dans « Kind of Blue ».",
    ]);
    expect(extractLines({ written: [], kept: ["CD1", "CD2"], without: ["Bonus"] })).toEqual([
      "« CD1 », « CD2 » ont déjà un cover.jpg : laissé tel quel.",
      "Aucune pochette dans les pistes de « Bonus ».",
    ]);
    expect(extractLines({ written: [], kept: ["CD1"], without: [] })).toEqual([
      "« CD1 » a déjà un cover.jpg : laissé tel quel.",
    ]);
  });
});
