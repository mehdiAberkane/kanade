// The fix of a report of the Santé page (KAN-54): the tag editor (KAN-7)
// opened on the tracks the report concerns, the value it proposes already
// in the form, in the field at fault of each track. Nothing is written
// before the editor's « Enregistrer », and only what differs changes.
import { looseKey, repairedText, type CheckId, type Issue } from "./health";
import { mapNames } from "./names";
import type { EachValues, TagField } from "./tags";
import type { Track } from "./tracks";

/** The editor's tracks and the values its form opens with. */
export interface Fix {
  tracks: Track[];
  fills: EachValues;
}

/** The field a report's proposal goes in, for each of its tracks. */
const FIELD: Partial<Record<CheckId, TagField>> = {
  "album-spellings": "album",
  "album-years": "year",
  "album-artists": "albumArtist",
};

/** The reports whose values go in the field at fault of each track. */
const BY_TRACK = new Set<CheckId>([
  "artist-spellings",
  "artist-spaces",
  "genre-numeric",
  "genre-spellings",
  "broken-text",
]);

/** The reports the editor fixes by hand: a tag to type, numbers to set. */
const BY_HAND = new Set<CheckId>([
  "track-doubles",
  "track-gaps",
  "no-title",
  "no-artist",
  "no-album",
  "no-track",
  "no-year",
  "no-genre",
  "genre-rare",
]);

/** Whether the reports of `check` propose values the editor can fill. */
export function proposes(check: CheckId): boolean {
  return check in FIELD || BY_TRACK.has(check);
}

/** One space between words, none around (the rule of health.ts). */
const tidy = (text: string) => text.trim().replace(/\s+/g, " ");

/** The text fields the editor writes, as the broken text check reads them. */
const TEXT_FIELDS: [TagField, (t: Track) => string | null][] = [
  ["title", (t) => (t.untitled ? null : t.title)],
  ["artist", (t) => t.artist],
  ["albumArtist", (t) => t.albumArtist],
  ["album", (t) => t.album],
  ["genre", (t) => t.genre],
];

/** For each track, the value of each field that `value` gives, when it gives one. */
function byTrack(
  tracks: Track[],
  fields: [TagField, (t: Track) => string | null][],
  value: (text: string) => string | null,
): EachValues {
  const fills: Partial<Record<TagField, Map<number, string>>> = {};
  for (const [field, of] of fields) {
    const values = new Map<number, string>();
    for (const track of tracks) {
      const text = of(track);
      const next = text === null ? null : value(text);
      if (next !== null && next !== text) values.set(track.id, next);
    }
    if (values.size > 0) fills[field] = values;
  }
  return fills;
}

const ARTISTS: [TagField, (t: Track) => string | null][] = [
  ["artist", (t) => t.artist],
  ["albumArtist", (t) => t.albumArtist],
];

const GENRE: [TagField, (t: Track) => string | null][] = [["genre", (t) => t.genre]];

/**
 * In `fields`, each name `at` points at replaced by `proposal`, the other
 * names of the tag kept (KAN-59).
 */
const renamed = (
  tracks: Track[],
  fields: [TagField, (t: Track) => string | null][],
  at: (name: string) => boolean,
  proposal: string,
): EachValues =>
  byTrack(tracks, fields, (text) => mapNames(text, (name) => (at(name) ? proposal : null)));

function fillsOf(issue: Issue, tracks: Track[]): EachValues {
  const { proposal } = issue;
  const field = FIELD[issue.check];
  if (field !== undefined) {
    return proposal === null ? {} : { [field]: new Map(tracks.map((t) => [t.id, proposal])) };
  }
  if (issue.check === "broken-text") return byTrack(tracks, TEXT_FIELDS, repairedText);
  if (proposal === null) return {};
  const loose = looseKey(proposal);
  switch (issue.check) {
    case "artist-spellings":
      return renamed(tracks, ARTISTS, (name) => looseKey(name) === loose, proposal);
    case "artist-spaces":
      return renamed(tracks, ARTISTS, (name) => tidy(name) === proposal, proposal);
    case "genre-spellings":
      return renamed(tracks, GENRE, (name) => looseKey(name) === loose, proposal);
    case "genre-numeric":
      // The report's title is the number itself.
      return renamed(tracks, GENRE, (name) => name === issue.title, proposal);
    default:
      return {};
  }
}

/**
 * The fix of `issue`: its tracks still here, and the values it proposes.
 * Null when the editor does not fix it (a file, a cover, a name) or when
 * none of its tracks is here.
 */
export function fixOf(issue: Issue, byId: ReadonlyMap<number, Track>): Fix | null {
  if (!proposes(issue.check) && !BY_HAND.has(issue.check)) return null;
  const tracks = issue.trackIds.flatMap((id) => {
    const track = byId.get(id);
    return track?.status === "present" ? [track] : [];
  });
  if (tracks.length === 0) return null;
  return { tracks, fills: fillsOf(issue, tracks) };
}

/** Whether a fix fills a value, or leaves the form to type in. */
export function fills(fix: Fix): boolean {
  return Object.keys(fix.fills).length > 0;
}

/** Every report's fix at once: their tracks, each with the values proposed for it. */
export function fixAll(issues: Issue[], byId: ReadonlyMap<number, Track>): Fix | null {
  const tracks = new Map<number, Track>();
  const merged: Partial<Record<TagField, Map<number, string>>> = {};
  for (const issue of issues) {
    const fix = fixOf(issue, byId);
    if (!fix) continue;
    for (const track of fix.tracks) tracks.set(track.id, track);
    for (const [field, values] of Object.entries(fix.fills) as [
      TagField,
      ReadonlyMap<number, string>,
    ][]) {
      const into = merged[field] ?? new Map<number, string>();
      for (const [id, value] of values) into.set(id, value);
      merged[field] = into;
    }
  }
  return tracks.size === 0 ? null : { tracks: [...tracks.values()], fills: merged };
}
