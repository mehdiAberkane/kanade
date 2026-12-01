// The fake `track_lyrics` (KAN-37): lyrics made up from the track's row,
// where the row says they are (its field 30: 1 in the tags, 2 a `.lrc`).
// Now and then the cases the Rust side tells: a `.lrc` too large, one read
// in an old Japanese encoding.
import type { Found, TrackLyrics } from "../lib/lyrics";
import { LYRICS_FILE, LYRICS_IN_TAGS, type TrackRow } from "../lib/tracks";

/** Lines made up for the samples. */
const VERSES = [
  [
    "Sous les néons bleus de la gare",
    "On attend un train qui ne vient pas",
    "Les heures glissent sur le quai",
    "Et la ville respire tout bas",
  ],
  [
    "Ta voix revient comme une marée",
    "Elle efface le sable et les noms",
    "Je garde un ticket froissé",
    "Au fond d'une poche, sans raison",
  ],
  [
    "Les fenêtres s'allument une à une",
    "Chacune avec son histoire",
    "On compte les étoiles de la lune",
    "Qu'on ne voit plus depuis le soir",
  ],
];
const CHORUS = ["Reste encore un peu", "Le jour peut attendre", "Reste encore un peu"];
const JAPANESE = ["夜の街を歩いて", "君の声を探してた", "遠い灯りが揺れて", "明日へと続く道"];

const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
/** `[01:23.40]`. */
const stamp = (ms: number) =>
  `[${pad(ms / 60_000)}:${pad((ms / 1000) % 60)}.${pad((ms % 1000) / 10)}]`;

/** A `.lrc` of about one line every 5 s over the track, its chorus sung twice. */
function syncedLrc(row: TrackRow, words: string[][]): string {
  const duration = row[14] ?? 180_000;
  const lines = [`[ti:${row[5]}]`, `[ar:${row[6] ?? ""}]`, "[by:Kanade]"];
  let at = 8_000;
  let verse = 0;
  const chorusAt: number[] = [];
  while (at < duration - 15_000) {
    for (const line of words[verse % words.length]) {
      lines.push(`${stamp(at)}${line}`);
      at += 4_500 + ((row[0] * 7 + at) % 1500);
    }
    // An instrumental break, then the chorus.
    lines.push(stamp(at));
    at += 3_000;
    chorusAt.push(at);
    at += CHORUS.length * 4_000;
    verse += 1;
  }
  // Each chorus line once, with all its times: LRC's own way.
  CHORUS.forEach((line, i) => {
    lines.push(`${chorusAt.map((t) => stamp(t + i * 4_000)).join("")}${line}`);
  });
  return lines.join("\n");
}

/** Plain lyrics, as in the tags: verses, a blank line between. */
function plainLyrics(row: TrackRow): string {
  const start = row[0] % VERSES.length;
  return [VERSES[start], CHORUS, VERSES[(start + 1) % VERSES.length], CHORUS]
    .map((verse) => verse.join("\n"))
    .join("\n\n");
}

function lrcOf(row: TrackRow): Found {
  if ((row[30] & LYRICS_FILE) === 0) return { state: "none" };
  if (row[0] % 49 === 0) return { state: "tooLarge", bytes: 5_452_595 };
  if (row[0] % 13 === 0) {
    return { state: "text", text: syncedLrc(row, [JAPANESE]), encoding: "Shift_JIS" };
  }
  return { state: "text", text: syncedLrc(row, VERSES), encoding: null };
}

/** What `track_lyrics` answers for the track of `row`. */
export function mockLyrics(row: TrackRow): TrackLyrics {
  return {
    lrc: lrcOf(row),
    tags:
      (row[30] & LYRICS_IN_TAGS) === 0
        ? { state: "none" }
        : { state: "text", text: plainLyrics(row), encoding: null },
  };
}
