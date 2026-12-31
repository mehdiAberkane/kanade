// What a search finds besides tracks (KAN-173): the first artists and albums,
// those it names, then those its tracks are of. Pure functions, over the
// groups of the « Artistes » and « Albums » tabs.
import type { Album } from "./albums";
import type { Artist } from "./artists";
import { searchText } from "./search";
import { byCode, collator, withoutArticle, type Track } from "./tracks";

/** Named by nothing of the search: only its tracks were found. */
const UNNAMED = 5;

/** The text a group is searched by, made once: its name, with and without its article. */
const texts = new WeakMap<object, string[]>();

function textsOf(group: object, name: string): string[] {
  let made = texts.get(group);
  if (!made) {
    made = [searchText(name), searchText(withoutArticle(name))];
    texts.set(group, made);
  }
  return made;
}

/**
 * How close a name is to a search: 0 when it is it, 1 when it starts so, 2
 * when a word of it does, 3 when it has every word somewhere.
 */
function closeness(names: string[], wanted: string): number {
  if (names.includes(wanted)) return 0;
  if (names.some((name) => name.startsWith(wanted))) return 1;
  if (names[0].includes(` ${wanted}`)) return 2;
  return wanted.split(" ").every((word) => names[0].includes(word)) ? 3 : UNNAMED;
}

/** An artist or an album found: by its name, or only by its tracks. */
export interface Result<T> {
  group: T;
  named: boolean;
}

/** Of `groups`, the first `most` for a search that found these tracks. */
function first<T extends { key: string }>(
  groups: T[],
  most: number,
  found: ReadonlySet<number>,
  nameOf: (group: T) => string,
  closeOf: (group: T) => number,
  tracksOf: (group: T) => Track[],
): Result<T>[] {
  const kept = [];
  for (const group of groups) {
    let count = 0;
    for (const track of tracksOf(group)) if (found.has(track.id)) count += 1;
    if (count > 0) kept.push({ group, count, close: closeOf(group) });
  }
  return kept
    .sort(
      (a, b) =>
        a.close - b.close ||
        b.count - a.count ||
        collator.compare(nameOf(a.group), nameOf(b.group)) ||
        byCode(a.group.key, b.group.key),
    )
    .slice(0, most)
    .map(({ group, close }) => ({ group, named: close !== UNNAMED }));
}

/** The first artists of a search; « Artistes divers » and the unknown one are nobody. */
export function firstArtists(
  artists: Artist[],
  query: string,
  found: ReadonlySet<number>,
  most: number,
): Result<Artist>[] {
  const wanted = searchText(query);
  return first(
    artists.filter((a) => !a.various && !a.unknown),
    most,
    found,
    (artist) => artist.name,
    (artist) => closeness(textsOf(artist, artist.name), wanted),
    (artist) => artist.tracks,
  );
}

/** The first albums of a search: by their title, then with their artist's name. */
export function firstAlbums(
  albums: Album[],
  query: string,
  found: ReadonlySet<number>,
  most: number,
): Result<Album>[] {
  const wanted = searchText(query);
  return first(
    albums.filter((a) => !a.noAlbum),
    most,
    found,
    (album) => album.title,
    (album) => {
      const names = textsOf(album, album.title);
      const close = closeness(names, wanted);
      if (close !== UNNAMED) return close;
      const all = `${names[0]} ${searchText(album.artist)}`;
      return wanted.split(" ").every((word) => all.includes(word)) ? UNNAMED - 1 : UNNAMED;
    },
    (album) => album.tracks.map(({ track }) => track),
  );
}
