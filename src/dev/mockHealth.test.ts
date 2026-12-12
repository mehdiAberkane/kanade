import { describe, expect, it } from "vitest";
import {
  EXTENSION_MISMATCH,
  ONLY_ID3V1,
  TAGS_DISAGREE,
  TAGS_UNREADABLE,
} from "../lib/healthDetails";
import { mockHealthDetails, mockUnreadable } from "./mockHealth";
import { mockTracks } from "./mockTracks";

const NOW = Date.UTC(2026, 11, 2);

describe("the fake details of the health checks (KAN-47)", () => {
  const rows = mockTracks(1, "D:\\Musique", 5_000, NOW);
  const details = mockHealthDetails(rows, "{titre}", [[rows[0][0], "x.flac"]]);
  const byId = new Map(details.tracks.map((d) => [d[0], d]));

  it("describe the present tracks only, and pass the template and the misnamed files on", () => {
    const present = new Set(rows.filter((r) => r[2] === 0).map((r) => r[0]));
    expect(details.tracks.every((d) => present.has(d[0]))).toBe(true);
    expect(details.tracks.length).toBeGreaterThan(present.size * 0.9);
    expect([details.template, details.misnamed]).toEqual(["{titre}", [[rows[0][0], "x.flac"]]]);
  });

  it("say why files do not read, and which may go to the bin (KAN-102)", () => {
    const unread = rows.filter((r) => r[2] === 1).map((r) => r[0]);
    expect(details.unreadable.map((row) => row[0])).toEqual(unread);
    const all = Array.from({ length: 8 }, (_, id) => {
      const [first] = rows;
      const r = [...first] as typeof first;
      r[0] = id;
      return mockUnreadable(r);
    });
    expect(all[0]).toEqual([0, "Fichier vide", true]);
    expect(all[3][2]).toBe(false);
    expect(all[7]).toEqual([7, null, false]);
  });

  it("give a cover to the tracks with a picture, now and then too small, heavy or oblong", () => {
    const covered = details.tracks.filter((d) => d[3] !== null);
    const withPicture = rows.filter((r) => r[2] === 0 && r[19]).length;
    expect(covered.length).toBe(withPicture);
    expect(covered.some((d) => (d[2] ?? 0) < 300)).toBe(true);
    expect(covered.some((d) => (d[3] ?? 0) > 1024 * 1024)).toBe(true);
    expect(covered.some((d) => d[1] !== d[2])).toBe(true);
    expect(covered.every((d) => d[4]?.length === 16)).toBe(true);
  });

  it("take the covers made lighter since (KAN-58)", () => {
    const covered = rows.find((r) => r[2] === 0 && r[19]) as (typeof rows)[number];
    const id = covered[0];
    const lighter = mockHealthDetails(rows, null, [], (track) =>
      track === id ? [800, 800, 70_000, "00000000000000ff"] : undefined,
    );
    const changed = lighter.tracks.find((d) => d[0] === id);
    expect(changed?.slice(1, 5)).toEqual([800, 800, 70_000, "00000000000000ff"]);
    const gone = mockHealthDetails(rows, null, [], (track) => (track === id ? null : undefined));
    expect(gone.tracks.find((d) => d[0] === id)?.[3] ?? null).toBeNull();
  });

  it("know an album without artist tags by its title", () => {
    const [one] = mockTracks(1, "D:\\Musique", 1, NOW);
    const nameless = [...one] as typeof one;
    nameless[6] = null;
    nameless[7] = null;
    const [found] = mockHealthDetails([nameless], null, []).tracks;
    expect(found[6]).toBe(1);
  });

  it("flag a few files, and announce each album's length, now and then two more", () => {
    const flagged = (flag: number) => details.tracks.filter((d) => d[5] & flag).length;
    for (const flag of [ONLY_ID3V1, TAGS_DISAGREE, EXTENSION_MISMATCH, TAGS_UNREADABLE]) {
      expect(flagged(flag)).toBeGreaterThan(0);
      expect(flagged(flag)).toBeLessThan(rows.length / 50);
    }
    // ID3v1 is MP3's only.
    const old = details.tracks.filter((d) => d[5] & ONLY_ID3V1);
    expect(old.every((d) => rows.find((r) => r[0] === d[0])?.[13] === "MP3")).toBe(true);
    const loose = rows.find((r) => r[2] === 0 && r[8] === null && !r[19]);
    if (loose) expect(byId.get(loose[0])?.[6] ?? null).toBeNull();
    const totals = details.tracks.map((d) => d[6]).filter((t) => t !== null);
    expect(totals.length).toBeGreaterThan(details.tracks.length / 2);
  });
});
