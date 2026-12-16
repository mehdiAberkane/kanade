// What the lines of media.ps1 say, and where the track is: no `$` here.
import type { Player, Track } from "../types";

/** A tag comes from anywhere: one line, of a bounded length. */
const MAX_TEXT = 300;
/**
 * Kanade tells Windows its position every 5 s while it plays. One much older
 * is from before a pause: the track goes on from there, not from then.
 */
const STALE_MS = 15_000;

function textOf(value: unknown): string {
  if (typeof value !== "string") return "";
  // Control characters and line breaks, as one space.
  const line = value.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return [...line].slice(0, MAX_TEXT).join("");
}

function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** What one line of the script says; undefined when it says nothing. */
export function playerOf(line: string): Player | undefined {
  let said: unknown;
  try {
    said = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof said !== "object" || said === null || !("app" in said)) return undefined;
  if (said.app !== true) return { kind: "closed" };
  const { status, title, artist, album, positionMs, durationMs, atMs } = said as Record<
    string,
    unknown
  >;
  const shown = textOf(title);
  // Kanade without a track tells Windows it is stopped, with blanks.
  if (shown === "") return { kind: "empty" };
  return {
    kind: "track",
    isPlaying: status === "playing",
    title: shown,
    artist: textOf(artist),
    album: textOf(album),
    positionMs: numberOf(positionMs),
    durationMs: numberOf(durationMs),
    atMs: numberOf(atMs),
  };
}

/** The whole lines of `text`, and what follows the last one. */
export function linesOf(text: string): { lines: string[]; rest: string } {
  const end = text.lastIndexOf("\n") + 1;
  const lines = text
    .slice(0, end)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return { lines, rest: text.slice(end) };
}

/** Where the track is at `now`, between two positions Windows was told. */
export function positionAt(track: Track, now: number): number {
  const since = track.isPlaying ? now - track.atMs : 0;
  const position = track.positionMs + (since > 0 && since < STALE_MS ? since : 0);
  return track.durationMs > 0 ? Math.min(position, track.durationMs) : position;
}

/** "3:07", or "1:02:03" from an hour. */
export function timeText(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const two = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}:${two(seconds % 60)}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}
