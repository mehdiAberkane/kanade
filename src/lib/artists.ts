// The artists (KAN-5), from the albums (albums.ts) and their tracks. Two
// notions kept apart:
// - the album artist files the albums: the list shows these by default;
// - the track artist finds the titles, on a compilation too: listed when
//   asked, and always on the artist's page (« Apparaît aussi sur »).
// « A feat. B » is filed under A, B being a guest (setting, on by default),
// cut as Ongaku cuts it (ONG-21), so that the phone and the PC agree: only
// at « feat », « ft » or « featuring », never at « & » nor at a comma
// (« Simon & Garfunkel », « Earth, Wind & Fire »). A tag of several names
// (KAN-59, names.ts) lists the track or the album under each of them, the
// first one being the one a track is filed under.
// Names are grouped case and accents aside, shown in their most frequent
// spelling; « AC/DC » and « ACDC » stay two artists.
import { UNKNOWN_ARTIST, VARIOUS_ARTISTS, type Album } from "./albums";
import { splitFeaturing } from "./featuring";
import { formatNumber } from "./libraries";
import { mainNames, namesOf } from "./names";
import { byCode, collator, searchable, textRanks, withoutArticle, type Track } from "./tracks";

/** The names that mean « several artists »: one entry, after everyone. */
const VARIOUS = new Set(
  [
    VARIOUS_ARTISTS,
    "Various Artists",
    "Various",
    "VA",
    "V.A.",
    "V/A",
    "Compilation",
    "Compilations",
  ].map(searchable),
);

export function isVarious(name: string): boolean {
  return VARIOUS.has(searchable(name.trim()));
}

export interface Artist {
  key: string;
  /** The spelling seen most often. */
  name: string;
  /** « Artistes divers »: the compilations. */
  various: boolean;
  /** « Artiste inconnu »: tracks without any artist. */
  unknown: boolean;
  /** The albums of this artist, alone or with others, by year. */
  albums: Album[];
  /** The other albums where they play (compilations, guest titles), by year. */
  appearances: Album[];
  /** Every track credited to them, on their albums or elsewhere. */
  tracks: Track[];
  /** The album whose cover stands for them: their first, else the first they play on. */
  cover: Album;
}

interface Building {
  key: string;
  spellings: Map<string, number>;
  albums: Album[];
  appearances: Set<Album>;
  tracks: Map<number, Track>;
}

const byYear = (a: Album, b: Album) => {
  if (a.year !== b.year) {
    if (a.year === null) return 1;
    if (b.year === null) return -1;
    return a.year - b.year;
  }
  return collator.compare(a.title, b.title) || byCode(a.key, b.key);
};

/**
 * The artists of these albums, in no particular order (see sortArtists).
 * With `featuring`, « A feat. B » goes under A and B is a guest.
 */
export function groupArtists(albums: Album[], featuring: boolean): Artist[] {
  const cache = featuring ? withFeaturing : withoutFeaturing;
  let artists = cache.get(albums);
  if (!artists) {
    artists = group(albums, featuring);
    cache.set(albums, artists);
  }
  return artists;
}

/** The key of « Artistes divers ». */
const VARIOUS_KEY = "\u0001various";
/** The key of « Artiste inconnu ». */
const UNKNOWN_KEY = searchable(UNKNOWN_ARTIST);

/** The artist a name is filed under: one key, case and accents aside. */
const artistKey = (name: string) => (isVarious(name) ? VARIOUS_KEY : searchable(name));

/** The names credited: with `featuring`, « A feat. B; C » is A, B, then C. */
function credited(tag: string, featuring: boolean): string[] {
  const names = namesOf(tag);
  if (!featuring) return names;
  return names.flatMap((name) => {
    const { main, guest } = splitFeaturing(name);
    return guest ? [main, guest] : [main];
  });
}

/** The name a track is credited to: its own artist, else its album's. */
const creditOf = (track: Track, album: Album) =>
  track.artist?.trim() ? track.artist : album.artist;

/**
 * The key of the artist `track` of `album` is filed under (KAN-93): the
 * first credited, « A feat. B » under A as groupArtists says.
 */
export function trackArtistKey(album: Album, track: Track, featuring: boolean): string {
  return namedArtistKey(creditOf(track, album), featuring);
}

/** The key of the artist a tag is filed under: the first it names (KAN-166). */
export function namedArtistKey(tag: string, featuring: boolean): string {
  return artistKey(credited(tag, featuring)[0]);
}

/** Each list of albums' artists, « feat. » split or not: made once (KAN-86). */
const withFeaturing = new WeakMap<Album[], Artist[]>();
const withoutFeaturing = new WeakMap<Album[], Artist[]>();

function group(albums: Album[], featuring: boolean): Artist[] {
  // Each name normalized once: it comes back with each of its tracks.
  const keys = new Map<string, string>();
  const keyOf = (name: string) => {
    let key = keys.get(name);
    if (key === undefined) {
      key = artistKey(name);
      keys.set(name, key);
    }
    return key;
  };
  // And each tag cut once, for the same reason.
  const cut = new Map<string, string[]>();
  const creditedOf = (tag: string) => {
    let names = cut.get(tag);
    if (names === undefined) {
      names = credited(tag, featuring);
      cut.set(tag, names);
    }
    return names;
  };
  const byKey = new Map<string, Building>();
  const entry = (name: string): Building => {
    const key = keyOf(name);
    const shown = key === VARIOUS_KEY ? VARIOUS_ARTISTS : name;
    let artist = byKey.get(key);
    if (!artist) {
      artist = { key, spellings: new Map(), albums: [], appearances: new Set(), tracks: new Map() };
      byKey.set(key, artist);
    }
    artist.spellings.set(shown, (artist.spellings.get(shown) ?? 0) + 1);
    return artist;
  };

  for (const album of albums) {
    // Each of the album's artists: it is one album, on each one's page.
    const names = featuring ? mainNames(album.artist) : namesOf(album.artist);
    const owners = new Set(names.map(entry));
    for (const owner of owners) owner.albums.push(album);
    for (const { track } of album.tracks) {
      for (const owner of owners) owner.tracks.set(track.id, track);
      // A track without artist is the album artist's.
      for (const name of creditedOf(creditOf(track, album))) {
        const artist = entry(name);
        if (owners.has(artist)) continue;
        artist.appearances.add(album);
        artist.tracks.set(track.id, track);
      }
    }
  }

  return [...byKey.values()].map((artist) => {
    let name = "";
    let seen = 0;
    for (const [spelling, count] of artist.spellings) {
      if (count > seen) {
        name = spelling;
        seen = count;
      }
    }
    const own = [...artist.albums].sort(byYear);
    const appearances = [...artist.appearances].sort(byYear);
    return {
      key: artist.key,
      name,
      various: artist.key === VARIOUS_KEY,
      unknown: artist.key === UNKNOWN_KEY,
      albums: own,
      appearances,
      tracks: [...artist.tracks.values()],
      // Every artist comes from an album: one of the two lists has one.
      cover: own.find((a) => !a.noAlbum) ?? (appearances.length > 0 ? appearances[0] : own[0]),
    };
  });
}

/** The artists with albums of their own: the list by default. */
export function albumArtists(artists: Artist[]): Artist[] {
  return artists.filter((a) => a.albums.length > 0);
}

/**
 * By name, articles aside as the setting says; « Artiste inconnu », then
 * « Artistes divers » come last.
 */
export function sortArtists(artists: Artist[], ignoreArticles: boolean): Artist[] {
  const rank = (a: Artist) => (a.various ? 2 : a.unknown ? 1 : 0);
  // Each name ranked once (KAN-86), articles aside as the setting says.
  const names = textRanks(artists, (a) => (ignoreArticles ? withoutArticle(a.name) : a.name));
  return artists
    .map((_, i) => i)
    .sort(
      (i, j) =>
        rank(artists[i]) - rank(artists[j]) ||
        names[i] - names[j] ||
        byCode(artists[i].key, artists[j].key),
    )
    .map((i) => artists[i]);
}

/** Their own albums (« Sans album » aside). */
export function albumCount(artist: Artist): number {
  return artist.albums.filter((a) => !a.noAlbum).length;
}

/** « 2 albums · 24 morceaux », or « Sur 3 albums · 5 morceaux » for a guest. */
export function artistLine(artist: Artist): string {
  const own = albumCount(artist);
  const other = artist.appearances.length;
  const tracks = artist.tracks.length;
  const plural = (n: number, one: string, many: string) =>
    `${formatNumber(n)} ${n > 1 ? many : one}`;
  const albums =
    own > 0
      ? plural(own, "album", "albums")
      : other > 0
        ? `Sur ${plural(other, "album", "albums")}`
        : null;
  return [albums, plural(tracks, "morceau", "morceaux")].filter(Boolean).join(" · ");
}
