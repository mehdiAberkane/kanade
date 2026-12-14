// Lyrics (KAN-37): the `.lrc` beside a track, or else the lyrics in its
// tags, as the Rust side reads them (library/lyrics.rs): bounded, decoded.
// Parsed here by the rules shared with Ongaku (docs/paroles.md), and shown
// as text, never as HTML.
import { formatSize } from "./tracks";

/** One line; `timeMs` null for lyrics without times. */
export interface LyricLine {
  timeMs: number | null;
  text: string;
}

/** A line of synced lyrics: it has its time. */
export interface TimedLine extends LyricLine {
  timeMs: number;
}

/** Synced lyrics, each line with its time: the line sung follows the playing. Or plain. */
export type Lyrics = { synced: true; lines: TimedLine[] } | { synced: false; lines: LyricLine[] };

/** `[01:23.45]`, `[1:23]`, `[01:23:45]`: minutes, seconds, a fraction. */
const TIME = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
/** `[offset:+500]`, in milliseconds: positive, the lyrics come earlier. */
const OFFSET = /^\[offset:\s*([+-]?\d+)\s*\]/i;
/** `[ar:…]`, `[ti:…]`, `[by:…]`: about the file, not lyrics. */
const TAG = /^\[[a-zA-Z]+:.*\]$/;
/** A word's time in enhanced LRC (`<00:12.34>`): not shown. */
const WORD_TIME = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/** A byte order mark a decoded text may still start with. */
const BOM = String.fromCharCode(0xfeff);

function toMs(match: RegExpExecArray): number {
  // An optional group not there is undefined, whatever the type says.
  const fraction = match[3] as string | undefined;
  // « .5 » is 500 ms, « .45 » 450 ms, « .456 » 456 ms.
  const millis = fraction ? Number(fraction.padEnd(3, "0").slice(0, 3)) : 0;
  return (Number(match[1]) * 60 + Number(match[2])) * 1000 + millis;
}

/**
 * Lyrics as LRC writes them, or as plain text. A line may have several
 * times (a chorus sung twice); lines in disorder are put in order; tags
 * about the file are left out. Once one line has a time, the lines without
 * one are left out too. Plain lyrics keep one blank line between verses.
 * Null when nothing is left.
 */
export function parseLrc(text: string): Lyrics | null {
  const raw = (text.startsWith(BOM) ? text.slice(1) : text).split(/\r\n|\r|\n/);
  const offsetLine = raw.map((line) => OFFSET.exec(line.trim())).find((m) => m !== null);
  const offset = offsetLine ? Number(offsetLine[1]) : 0;
  const timed: TimedLine[] = [];
  const plain: LyricLine[] = [];
  for (const rawLine of raw) {
    const line = rawLine.trim();
    let rest = line;
    const times: number[] = [];
    for (let match = TIME.exec(rest); match; match = TIME.exec(rest)) {
      times.push(toMs(match) - offset);
      rest = rest.slice(match[0].length);
    }
    if (times.length > 0) {
      const words = rest.replace(WORD_TIME, "").trim();
      for (const time of times) timed.push({ timeMs: Math.max(0, time), text: words });
    } else if (!TAG.test(line)) {
      plain.push({ timeMs: null, text: line });
    }
  }
  if (timed.length > 0) {
    // A stable sort: lines of the same time keep their order.
    timed.sort((a, b) => a.timeMs - b.timeMs);
    return { lines: timed, synced: true };
  }
  const lines = plain.filter((line, i) => line.text !== "" || (i > 0 && plain[i - 1].text !== ""));
  while (lines.length > 0 && lines[lines.length - 1].text === "") lines.pop();
  return lines.length === 0 ? null : { lines, synced: false };
}

/** The line sung at `positionMs`: the last one started; -1 before the first, or unsynced. */
export function currentLine(lyrics: Lyrics, positionMs: number): number {
  if (!lyrics.synced) return -1;
  let low = 0;
  let high = lyrics.lines.length;
  // The first line that starts after the position.
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lyrics.lines[middle].timeMs <= positionMs) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

// --- What the Rust side found (track_lyrics) ---------------------------

/** What was found of a track's lyrics in one place (lyrics.rs, `Found`). */
export type Found =
  | { state: "none" }
  | { state: "text"; text: string; encoding: string | null }
  | { state: "tooLarge"; bytes: number }
  | { state: "onlineOnly" }
  | { state: "unreadable"; message: string };

export interface TrackLyrics {
  /** The `.lrc` beside the file, named like it: shown first. */
  lrc: Found;
  tags: Found;
  /**
   * What tells this `.lrc` from another, sent back to replace it (KAN-64);
   * null without one, or when it was not read.
   */
  lrcVersion: string | null;
}

export type LyricsSource = "lrc" | "tags";

export const SOURCE_LABELS: Record<LyricsSource, string> = {
  lrc: "Fichier .lrc",
  tags: "Tags du fichier",
};

/** The text found in `source`, if any. */
export function textOf(lyrics: TrackLyrics, source: LyricsSource): string | null {
  const found = lyrics[source];
  return found.state === "text" ? found.text : null;
}

/** Where to read first: the `.lrc`, else the tags; null when neither has text. */
export function firstSource(lyrics: TrackLyrics): LyricsSource | null {
  if (textOf(lyrics, "lrc") !== null) return "lrc";
  return textOf(lyrics, "tags") !== null ? "tags" : null;
}

/** Why a place's lyrics are not shown; null when there is nothing to say. */
export function issueText(found: Found, source: LyricsSource): string | null {
  const lrc = source === "lrc";
  switch (found.state) {
    case "tooLarge":
      return lrc
        ? `Le fichier .lrc est trop gros (${formatSize(found.bytes)}) : il n'est pas lu.`
        : `Les paroles des tags sont trop longues (${formatSize(found.bytes)}) : elles ne sont pas lues.`;
    case "onlineOnly":
      return lrc
        ? "Le fichier .lrc n'est qu'en ligne (OneDrive…) : il n'est pas lu, pour ne pas le télécharger."
        : "Le morceau n'est qu'en ligne (OneDrive…) : ses tags ne sont pas lus, pour ne pas le télécharger.";
    case "unreadable":
      return lrc
        ? `Le fichier .lrc n'a pas pu être lu : ${found.message}`
        : `Les tags du morceau n'ont pas pu être lus : ${found.message}`;
    case "none":
    case "text":
      return null;
  }
}

/** Names of the encodings old `.lrc` files are in, as Windows users know them. */
const ENCODINGS: Record<string, string> = {
  "windows-1252": "Windows-1252 (Europe de l'Ouest)",
  "windows-1250": "Windows-1250 (Europe centrale)",
  "windows-1251": "Windows-1251 (cyrillique)",
  "KOI8-R": "KOI8-R (cyrillique)",
  Shift_JIS: "Shift-JIS (japonais)",
  "EUC-JP": "EUC-JP (japonais)",
  GBK: "GBK (chinois simplifié)",
  gb18030: "GB18030 (chinois simplifié)",
  Big5: "Big5 (chinois traditionnel)",
  "EUC-KR": "EUC-KR (coréen)",
  "UTF-16LE": "UTF-16",
  "UTF-16BE": "UTF-16",
};

/** « Shift-JIS (japonais) ». */
export function encodingName(encoding: string): string {
  return ENCODINGS[encoding] ?? encoding;
}

/** « Lu en Shift-JIS (japonais). » for a `.lrc` not in UTF-8; null otherwise. */
export function encodingText(found: Found): string | null {
  if (found.state !== "text" || found.encoding === null) return null;
  return `Lu en ${encodingName(found.encoding)}.`;
}
