// What « / » then the first letters of a title find in a list (KAN-115).
import { describe, expect, it } from "vitest";
import { findRow, nameStarts, trackStarts } from "./jump";
import { searchText } from "./search";
import type { Track } from "./tracks";

const starts = (name: string, typed: string) => nameStarts(name, searchText(typed));

/** A track as far as its title is read. */
const track = (title: string, artist: string | null = null): Track =>
  ({ title, artist, path: `D:\\Musique\\${title}.mp3` }) as Track;
const trackWith = (title: string, typed: string) => trackStarts(track(title), searchText(typed));

describe("nameStarts and trackStarts", () => {
  it.each([
    ["Bohemian Rhapsody", "boh", true],
    ["Bohemian Rhapsody", "rhap", false],
    // Case, accents and punctuation aside.
    ["Étoile", "eto", true],
    ["AC/DC", "acdc", true],
    ["(I Can't Get No) Satisfaction", "i can", true],
    ["L'amour", "l'am", true],
    // With its article or without it.
    ["The Beatles", "the b", true],
    ["The Beatles", "bea", true],
    ["L'amour", "amo", true],
    ["Thermal", "mal", false],
  ])("%s, typed « %s »: %s", (name, typed, found) => {
    expect(starts(name, typed)).toBe(found);
    expect(trackWith(name, typed)).toBe(found);
  });

  it("looks at a track's title, not at its artist", () => {
    expect(trackStarts(track("Blue Train", "John Coltrane"), "john")).toBe(false);
  });
});

describe("findRow", () => {
  const rows = ["a1", "b1", "a2", "c", "a3"];
  const find = (letter: string, from: number, step: 1 | -1) =>
    findRow(rows.length, (i) => rows[i].startsWith(letter), from, step);

  it("goes down or up from a row, and round the end", () => {
    expect(find("a", 0, 1)).toBe(0);
    expect(find("a", 1, 1)).toBe(2);
    expect(find("a", 5, 1)).toBe(0);
    expect(find("a", 1, -1)).toBe(0);
    expect(find("a", -1, -1)).toBe(4);
    // No row with the keyboard yet (-1), then up.
    expect(find("c", -2, -1)).toBe(3);
  });

  it("finds nothing where nothing starts so, nor in an empty list", () => {
    expect(find("z", 0, 1)).toBe(-1);
    expect(findRow(0, () => true, 0, 1)).toBe(-1);
  });
});
