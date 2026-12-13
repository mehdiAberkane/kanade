// Type to jump (KAN-115): « / », then the first letters of a title, go to
// its row in the list of the page. The letters alone are the player's
// (KAN-75), so a key of its own opens the box they are typed in (JumpTo).
import { haystack, searchText } from "./search";
import { withoutArticle, type Track } from "./tracks";

/** « / », said to the list of the page, if it has one (PlayerKeys). */
export const JUMP_KEY = "kanade:jump";

/** Opens the box of the list on the page; nothing without one. */
export function askJump() {
  window.dispatchEvent(new Event(JUMP_KEY));
}

/** « bea » finds « The Beatles » too, however the list sorts it. */
function bareStarts(name: string, wanted: string): boolean {
  const bare = withoutArticle(name);
  return bare !== name && searchText(bare).startsWith(wanted);
}

/**
 * Whether a name starts with what was typed, both without case, accents
 * nor punctuation: `wanted` comes from `searchText`, and is not empty.
 */
export function nameStarts(name: string, wanted: string): boolean {
  return searchText(name).startsWith(wanted) || bareStarts(name, wanted);
}

/** The same for a track's title, from its text already made for the search. */
export function trackStarts(track: Track, wanted: string): boolean {
  // The title comes first there, after a space.
  return haystack(track).startsWith(wanted, 1) || bareStarts(track.title, wanted);
}

/**
 * The first row that `starts` takes, from the row `from` on, down (`step`
 * 1) or up (-1), and round the end of the list; -1 when none does.
 */
export function findRow(
  count: number,
  starts: (index: number) => boolean,
  from: number,
  step: 1 | -1,
): number {
  for (let k = 0; k < count; k++) {
    const index = (((from + k * step) % count) + count) % count;
    if (starts(index)) return index;
  }
  return -1;
}
