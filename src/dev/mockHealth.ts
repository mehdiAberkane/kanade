// The fake health_details (KAN-47): what the index would keep of the fake
// tracks beyond their rows. Album by album, from a hash of the album, now
// and then: a cover too small, too heavy or not square, one track with
// another picture, a track total that is not the files'; track by track, a
// file with ID3v1 tags only, blocks of tags that disagree, an extension
// that lies; and why a file does not read.
import {
  EXTENSION_MISMATCH,
  ONLY_ID3V1,
  TAGS_UNREADABLE,
  TAGS_DISAGREE,
  type DetailRow,
  type HealthDetails,
  type UnreadableRow,
} from "../lib/healthDetails";
import type { TrackRow } from "../lib/tracks";

/** A number from a text, the same each time (FNV-1a, 32 bits). */
function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export const hex = (n: number) => n.toString(16).padStart(16, "0");

/** A fake track's album, without case, as Kanade groups the albums. */
const albumOf = (r: TrackRow) =>
  r[8] ? `${r[7] ?? r[6] ?? ""}|${r[8]}|${String(r[11])}`.toLowerCase() : null;

/** A cover's width, height, weight and print. */
export type FakeCover = [number, number, number, string];

/**
 * The cover of a fake track, the same for its album: now and then too
 * small, too heavy (1 600 px, 1,85 Mo) or not square. Null without one.
 */
export function mockCover(r: TrackRow): FakeCover | null {
  if (!r[19]) return null;
  const seed = hashOf(albumOf(r) ?? String(r[0]));
  const kind = seed % 29;
  const side = kind === 0 ? 240 : kind === 1 ? 1600 : 600;
  const width = kind === 2 ? 800 : side;
  const bytes = kind === 1 ? 1_850_000 : 45_000 + (seed % 120_000);
  // Now and then one track of an album with another picture.
  const other = kind === 3 && r[0] % 4 === 0;
  return [width, side, bytes, hex(other ? seed + 1 : seed)];
}

/** Why fake files do not read, in turn (unreadable.rs), and whether they may go. */
const REASONS: [string | null, boolean][] = [
  ["Fichier vide", true],
  ["Pas du son : une page web", true],
  ["Fichier tronqué : la fin manque", true],
  ["Ouvert par un autre programme, qui empêche de le lire", false],
  ["Contenu abîmé, ou qui n'est pas du son", true],
  ["Pas du son : du texte", true],
  ["Windows refuse de le lire", false],
  [null, false],
];

/** Why an unreadable fake track is, as the Rust side says it (KAN-102). */
export function mockUnreadable(r: TrackRow): UnreadableRow {
  const [reason, disposable] = REASONS[r[0] % REASONS.length];
  return [r[0], reason, disposable];
}

/**
 * The details of `rows`, the template of the last tidying, and the files it
 * would move. `covered` gives a track's cover changed since (KAN-58), null
 * when it has none left, undefined when unchanged.
 */
export function mockHealthDetails(
  rows: TrackRow[],
  template: string | null,
  misnamed: [number, string][],
  covered: (id: number) => FakeCover | null | undefined = () => undefined,
): HealthDetails {
  const lengths = new Map<string, number>();
  for (const r of rows) {
    const album = albumOf(r);
    if (album) lengths.set(album, (lengths.get(album) ?? 0) + 1);
  }
  const tracks: DetailRow[] = [];
  for (const r of rows) {
    if (r[2] !== 0) continue;
    const id = r[0];
    const album = albumOf(r);
    const seed = hashOf(album ?? String(id));
    const changed = covered(id);
    const cover = changed === undefined ? mockCover(r) : changed;
    let flags = 0;
    if (r[13] === "MP3" && id % 389 === 0) flags |= ONLY_ID3V1;
    if (id % 433 === 0) flags |= TAGS_DISAGREE;
    if (id % 1009 === 0) flags |= EXTENSION_MISMATCH;
    if (r[13] === "MP3" && id % 491 === 0) flags |= TAGS_UNREADABLE;
    // Most albums announce their own length; some, two tracks more.
    const length = album ? lengths.get(album) : undefined;
    const total = length === undefined ? null : seed % 17 === 0 ? length + 2 : length;
    if (!cover && flags === 0 && total === null) continue;
    tracks.push([
      id,
      cover?.[0] ?? null,
      cover?.[1] ?? null,
      cover?.[2] ?? null,
      cover?.[3] ?? null,
      flags,
      total,
    ]);
  }
  const unreadable = rows.filter((r) => r[2] === 1).map(mockUnreadable);
  return { tracks, unreadable, template, misnamed };
}
