import { describe, expect, it } from "vitest";
import {
  changes,
  editionFacts,
  fieldText,
  firstFields,
  matchText,
  previewText,
  type EditionSummary,
  type PreviewRow,
  type Shown,
} from "./online";

const edition = (fields: Partial<EditionSummary> = {}): EditionSummary => ({
  id: "f5093c06-23e3-404f-aeaa-40f72885ee3a",
  title: "Kind of Blue",
  artist: "Miles Davis",
  date: "1959-08-17",
  country: "US",
  status: "Official",
  formats: ["CD"],
  discs: 1,
  tracks: 5,
  matched: 5,
  files: 5,
  lengthGapMs: 1200,
  known: false,
  covers: 2,
  ...fields,
});

const shown = (fields: Partial<Shown> = {}): Shown => ({
  title: "So What",
  artist: "Miles Davis",
  album: "Kind of Blue",
  albumArtist: "Miles Davis",
  year: 1959,
  track: 1,
  trackTotal: 5,
  disc: 1,
  discTotal: 1,
  ...fields,
});

const row = (id: number, before: Partial<Shown>, after: Partial<Shown> | null): PreviewRow => ({
  id,
  before: shown(before),
  after: after && shown(after),
});

describe("tags found online", () => {
  it("ticks every field at first, the disc only for an album of several", () => {
    expect(firstFields(edition())).toEqual([
      "title",
      "artist",
      "album",
      "albumArtist",
      "year",
      "track",
    ]);
    expect(firstFields(edition({ discs: 2 }))).toContain("disc");
  });

  it("says what an edition is, its status in French", () => {
    expect(editionFacts(edition())).toBe("1959-08-17 · US · CD · 5 pistes");
    expect(
      editionFacts(
        edition({ formats: ["CD", "DVD-Video"], discs: 2, tracks: 1, status: "Bootleg" }),
      ),
    ).toBe("1959-08-17 · US · CD, DVD-Video · 2 disques · 1 piste · pirate");
    expect(editionFacts(edition({ status: "Promotion" }))).toContain("promotionnelle");
    expect(editionFacts(edition({ status: "Pseudo-Release" }))).toContain("traduction");
    expect(editionFacts(edition({ status: "Withdrawn" }))).toContain("Withdrawn");
    expect(
      editionFacts(edition({ date: null, country: null, formats: [], status: null, tracks: 0 })),
    ).toBe("0 piste");
  });

  it("says how many files it has a track for", () => {
    expect(matchText(edition())).toBe("5 morceaux sur 5 trouvés");
    expect(matchText(edition({ matched: 1, files: 3 }))).toBe("1 morceau sur 3 trouvé");
    expect(matchText(edition({ matched: 0, files: 3 }))).toBe("0 morceau sur 3 trouvé");
  });

  it("shows each field as the editor does, the totals with the numbers", () => {
    expect(fieldText(shown(), "track")).toBe("1/5");
    expect(fieldText(shown({ trackTotal: null }), "track")).toBe("1");
    expect(fieldText(shown({ track: null }), "track")).toBe("");
    expect(fieldText(shown({ disc: 2, discTotal: 2 }), "disc")).toBe("2/2");
    expect(fieldText(shown(), "year")).toBe("1959");
    expect(fieldText(shown({ year: null }), "year")).toBe("");
    expect(fieldText(shown(), "albumArtist")).toBe("Miles Davis");
    expect(fieldText(shown({ title: null }), "title")).toBe("");
  });

  it("counts a field as changed when its value or its total does", () => {
    expect(changes(row(1, {}, {}), "title")).toBe(false);
    expect(changes(row(1, { title: "so what" }, {}), "title")).toBe(true);
    expect(changes(row(1, { trackTotal: null }, {}), "track")).toBe(true);
    expect(changes(row(1, { title: "so what" }, null), "title")).toBe(false);
  });

  it("says what writing would do", () => {
    const rows = [row(1, { title: "so what" }, {}), row(2, {}, {})];
    expect(previewText(rows, ["title"])).toBe(
      "1 fichier change avec les champs cochés. Les identifiants MusicBrainz s'ajoutent à 2 fichiers trouvés.",
    );
    expect(previewText(rows, [])).toBe(
      "Aucun champ coché ne change. Les identifiants MusicBrainz s'ajoutent à 2 fichiers trouvés.",
    );
    expect(previewText([...rows, row(3, { title: "x" }, null)], ["title"])).toContain(
      "1 morceau sans piste dans cette édition reste tel quel.",
    );
    expect(
      previewText(
        [
          row(1, { year: 1958 }, {}),
          row(2, { year: 1958 }, {}),
          row(3, {}, null),
          row(4, {}, null),
        ],
        ["year"],
      ),
    ).toBe(
      "2 fichiers changent avec les champs cochés. Les identifiants MusicBrainz s'ajoutent à 2 fichiers trouvés. 2 morceaux sans piste dans cette édition restent tels quels.",
    );
  });
});
