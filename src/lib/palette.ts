// What the palette of commands finds (KAN-214): pages, actions, settings,
// then artists, albums and lists, by the first letters of their words. Pure
// functions; CommandPalette.tsx says what there is to find, and shows it.
import type { IconName } from "../components/Icon";
import { searchText } from "./search";
import { withoutArticle } from "./tracks";

/** What is found, in the order of its groups when nothing is closer. */
export const KINDS = ["page", "action", "setting", "artist", "album", "list"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_TITLES: Record<Kind, string> = {
  page: "Pages",
  action: "Actions",
  setting: "Réglages",
  artist: "Artistes",
  album: "Albums",
  list: "Listes et bibliothèques",
};

/** Shown at most in a group, once something is typed: the closest ones. */
export const MOST = 6;

export interface Entry {
  /** Its own, among all of them. */
  key: string;
  kind: Kind;
  name: string;
  icon: IconName;
  /** Said after its name, and searched too: an album's artist, a setting's group. */
  line?: string;
  /** What it may also be looked for by: never shown. */
  words?: string;
}

/** Something to do. */
export interface Command extends Entry {
  /** The key that does the same. */
  keys?: string;
  run: () => void;
  /** The palette stays open: it goes on there. */
  stays?: true;
}

export interface Found<E extends Entry> {
  kind: Kind;
  entries: E[];
}

/** The texts of an entry, made once for as long as it is given again: its name, with and without its article, then all of it. */
const texts = new WeakMap<Entry, { names: string[]; all: string }>();

function textsOf(entry: Entry) {
  let made = texts.get(entry);
  if (!made) {
    const names = [searchText(entry.name), searchText(withoutArticle(entry.name))];
    made = { names, all: ` ${names[0]} ${searchText(`${entry.line ?? ""} ${entry.words ?? ""}`)}` };
    texts.set(entry, made);
  }
  return made;
}

/** Nothing of it is what is typed. */
const FAR = 4;

/**
 * How close an entry is to what is typed: 0 when it is its name, 1 when its
 * name starts so, 2 when a word of its name does, 3 when each word typed
 * starts one of its words.
 */
function closeness(entry: Entry, wanted: string): number {
  const { names, all } = textsOf(entry);
  if (names.includes(wanted)) return 0;
  if (names.some((name) => name.startsWith(wanted))) return 1;
  if (names[0].includes(` ${wanted}`)) return 2;
  return wanted.split(" ").every((word) => all.includes(` ${word}`)) ? 3 : FAR;
}

/**
 * The entries `typed` finds, by kind, the closest kind first; each as it is
 * given, the closest first. Nothing typed: the commands, all of them.
 */
export function find<E extends Entry>(entries: readonly E[], typed: string): Found<E>[] {
  const wanted = searchText(typed);
  const groups = KINDS.map((kind) => {
    const of = entries.filter((entry) => entry.kind === kind);
    const close = of.map((entry) => ({ entry, far: wanted ? closeness(entry, wanted) : 0 }));
    const kept = close.filter(({ far }) => far < FAR).sort((a, b) => a.far - b.far);
    return {
      kind,
      far: kept[0]?.far ?? FAR,
      entries: kept.slice(0, wanted ? MOST : undefined).map(({ entry }) => entry),
    };
  });
  return groups
    .filter((group) => group.entries.length > 0)
    .sort((a, b) => a.far - b.far)
    .map(({ kind, entries: found }) => ({ kind, entries: found }));
}
