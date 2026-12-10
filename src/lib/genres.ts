// The genres (KAN-111), the « Genres » tab of the music page, from the
// albums (albums.ts) and their tracks. A genre is recognized as the filter
// recognizes it (genreKey of search.ts): the tag's value, case and accents
// aside; « Rock; Pop » stays one genre, as in the filter. The tracks
// without a genre are « Sans genre », last.
import type { Album } from "./albums";
import { formatNumber } from "./libraries";
import { genreKey } from "./search";
import { byCode, textRanks, type Track } from "./tracks";

export const NO_GENRE = "Sans genre";

export interface Genre {
  /** "" for « Sans genre ». */
  key: string;
  /** The spelling seen most often. */
  name: string;
  /** « Sans genre »: the tracks without one. */
  none: boolean;
  /** The albums with a track of this genre at least, as the albums come. */
  albums: Album[];
  /** Its tracks, album by album. */
  tracks: Track[];
  /** The album whose cover stands for it: the one with most of its tracks. */
  cover: Album;
}

interface Building {
  key: string;
  spellings: Map<string, number>;
  albums: Album[];
  /** Its tracks on each of its albums, to pick the cover. */
  counts: number[];
  tracks: Track[];
}

/** Each list of albums' genres: made once (KAN-86). */
const grouped = new WeakMap<Album[], Genre[]>();

/** The genres of these albums' tracks, in no particular order (see sortGenres). */
export function groupGenres(albums: Album[]): Genre[] {
  let genres = grouped.get(albums);
  if (!genres) {
    genres = group(albums);
    grouped.set(albums, genres);
  }
  return genres;
}

function group(albums: Album[]): Genre[] {
  const byKey = new Map<string, Building>();
  for (const album of albums) {
    for (const { track } of album.tracks) {
      const key = genreKey(track);
      let genre = byKey.get(key);
      if (!genre) {
        genre = { key, spellings: new Map(), albums: [], counts: [], tracks: [] };
        byKey.set(key, genre);
      }
      // A track of an album comes after the album's others: the album is
      // the last one listed, or not listed yet.
      const last = genre.albums.length - 1;
      if (last >= 0 && genre.albums[last] === album) genre.counts[last] += 1;
      else {
        genre.albums.push(album);
        genre.counts.push(1);
      }
      genre.tracks.push(track);
      if (key !== "") {
        const spelling = (track.genre as string).trim();
        genre.spellings.set(spelling, (genre.spellings.get(spelling) ?? 0) + 1);
      }
    }
  }
  return [...byKey.values()].map((genre) => {
    let name = NO_GENRE;
    let seen = 0;
    for (const [spelling, count] of genre.spellings) {
      if (count > seen) {
        name = spelling;
        seen = count;
      }
    }
    let cover = 0;
    genre.counts.forEach((count, i) => {
      if (count > genre.counts[cover]) cover = i;
    });
    return {
      key: genre.key,
      name,
      none: genre.key === "",
      albums: genre.albums,
      tracks: genre.tracks,
      cover: genre.albums[cover],
    };
  });
}

/** By name, « Sans genre » last. */
export function sortGenres(genres: Genre[]): Genre[] {
  const names = textRanks(genres, (g) => g.name);
  return genres
    .map((_, i) => i)
    .sort(
      (i, j) =>
        Number(genres[i].none) - Number(genres[j].none) ||
        names[i] - names[j] ||
        byCode(genres[i].key, genres[j].key),
    )
    .map((i) => genres[i]);
}

/** « 12 albums · 140 morceaux ». */
export function genreLine(genre: Genre): string {
  const plural = (n: number, one: string, many: string) =>
    `${formatNumber(n)} ${n > 1 ? many : one}`;
  // Its albums, « Sans album » aside.
  const albums = genre.albums.filter((a) => !a.noAlbum).length;
  return [
    albums > 0 ? plural(albums, "album", "albums") : null,
    plural(genre.tracks.length, "morceau", "morceaux"),
  ]
    .filter(Boolean)
    .join(" · ");
}
