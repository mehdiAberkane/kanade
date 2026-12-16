import { expect, test } from "claude-code/testing";

import { linesOf, playerOf, positionAt, timeText } from "../hooks/player";
import type { Track } from "../types";

const TRACK: Track = {
  kind: "track",
  isPlaying: true,
  title: "Alone",
  artist: "Heart",
  album: "Bad Animals",
  positionMs: 60_000,
  durationMs: 218_000,
  atMs: 1_000_000,
};
const LINE = {
  app: true,
  status: "playing",
  title: "Alone",
  artist: "Heart",
  album: "Bad Animals",
  positionMs: 60_000,
  durationMs: 218_000,
  atMs: 1_000_000,
};

test("a line of the script says the track", () => {
  expect(playerOf(JSON.stringify(LINE))).toEqual(TRACK);
  expect(playerOf(JSON.stringify({ ...LINE, status: "paused" }))).toEqual({
    ...TRACK,
    isPlaying: false,
  });
});

test("Kanade closed, or without a track", () => {
  expect(playerOf('{"app":false}')).toEqual({ kind: "closed" });
  expect(playerOf(JSON.stringify({ ...LINE, status: "stopped", title: "" }))).toEqual({
    kind: "empty",
  });
});

test("a line that is none of the script's is left aside", () => {
  for (const line of ["", "{", "null", "12", "[]", '{"title":"Alone"}']) {
    expect(playerOf(line)).toBeUndefined();
  }
});

test("a tag is one line of a bounded length, and a number never a surprise", () => {
  const said = playerOf(
    JSON.stringify({
      ...LINE,
      title: ` A\u0000lone\n\u001b[31m${"é".repeat(5000)}`,
      artist: 12,
      album: null,
      positionMs: -5,
      durationMs: "long",
      atMs: null,
    }),
  ) as Track;
  expect(said.title.startsWith("A lone [31mé")).toBe(true);
  expect([...said.title].length).toBe(300);
  expect(said).toMatchObject({ artist: "", album: "", positionMs: 0, durationMs: 0, atMs: 0 });
});

test("the output is read line by line, whatever the pieces", () => {
  expect(linesOf('{"app":fal')).toEqual({ lines: [], rest: '{"app":fal' });
  expect(linesOf("one\r\ntwo\r\nth")).toEqual({ lines: ["one", "two"], rest: "th" });
});

test("the position moves on while the music plays", () => {
  expect(positionAt(TRACK, 1_003_000)).toBe(63_000);
  expect(positionAt({ ...TRACK, isPlaying: false }, 1_003_000)).toBe(60_000);
  // A clock behind the one that told it.
  expect(positionAt(TRACK, 999_000)).toBe(60_000);
  // Told before a long pause.
  expect(positionAt(TRACK, 9_000_000)).toBe(60_000);
});

test("the position never goes past the end", () => {
  expect(positionAt({ ...TRACK, positionMs: 217_000 }, 1_004_000)).toBe(218_000);
  expect(positionAt({ ...TRACK, durationMs: 0 }, 1_004_000)).toBe(64_000);
});

test("a time reads as a player shows it", () => {
  expect(timeText(0)).toBe("0:00");
  expect(timeText(187_900)).toBe("3:07");
  expect(timeText(3_723_000)).toBe("1:02:03");
});
