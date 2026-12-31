import { useMemo, useState } from "react";
import { groupAlbums, type Album } from "../lib/albums";
import { albumCount, groupArtists, type Artist } from "../lib/artists";
import {
  albumGroup,
  groupButton,
  lazily,
  useGroupPlay,
  type Group,
  type GroupMenuAsked,
} from "../lib/groups";
import { count } from "../lib/libraries";
import { firstAlbums, firstArtists } from "../lib/results";
import { useGoTo } from "../lib/reveal";
import { searchWords } from "../lib/search";
import type { Music } from "../lib/useMusic";
import { Cover } from "./AlbumGrid";
import { GroupMenu } from "./GroupMenu";
import { Marked } from "./Marked";
import { TilePlay } from "./TilePlay";

/** Cards at most, on the widest page (App.css shows fewer on a narrower one). */
const MOST = 6;

interface Props {
  music: Music;
  /** What is found here: the tab open may list the others itself. */
  kinds: { artists: boolean; albums: boolean };
  /** « A feat. B » under A (Réglages). */
  groupFeaturing: boolean;
  /** An artist's tracks, in the order of their page. */
  tracksOf: (artist: Artist) => number[];
}

interface Card {
  key: string;
  group: Group;
  cover: Album;
  /** « Artiste · 3 albums ». */
  line: string;
  artist: boolean;
  /** The search names it; else only its tracks were found. */
  named: boolean;
  open: () => void;
}

/**
 * The artists and albums a search finds (KAN-173), in one row above what the
 * page lists: a click opens theirs, all of it, the search let go; « Précédent »
 * comes back to the results.
 */
export function FoundGroups({ music, kinds, groupFeaturing, tracksOf }: Props) {
  const { inLibrary, found, query, offline } = music;
  const goTo = useGoTo();
  const groups = useGroupPlay();
  const [menu, setMenu] = useState<GroupMenuAsked | null>(null);
  const words = useMemo(() => searchWords(query), [query]);
  const { artists, albums } = useMemo(() => {
    // The groups of all the music: whole, and made once for every search.
    const all = groupAlbums(inLibrary);
    const ids = new Set(found.map((t) => t.id));
    return {
      artists: kinds.artists
        ? firstArtists(groupArtists(all, groupFeaturing), query, ids, kinds.albums ? 2 : MOST)
        : [],
      albums: kinds.albums ? firstAlbums(all, query, ids, MOST) : [],
    };
  }, [inLibrary, found, query, kinds.artists, kinds.albums, groupFeaturing]);

  const cards: Card[] = [
    ...artists.map(({ group: artist, named }) => ({
      key: `artist ${artist.key}`,
      group: {
        name: artist.name,
        origin: { kind: "artist" as const, name: artist.name },
        tracks: lazily(() => tracksOf(artist)),
      },
      cover: artist.cover,
      line: `Artiste · ${
        albumCount(artist) > 0
          ? count(albumCount(artist), "album", "albums")
          : count(artist.tracks.length, "morceau", "morceaux")
      }`,
      artist: true,
      named,
      open: () => {
        goTo.open("artist", artist.tracks[0].id, artist.name);
      },
    })),
    ...albums.map(({ group: album, named }) => ({
      key: `album ${album.key}`,
      group: albumGroup(album),
      cover: album,
      line: ["Album", album.artist, album.year].filter(Boolean).join(" · "),
      artist: false,
      named,
      open: () => {
        goTo.open("album", album.tracks[0].track.id);
      },
    })),
  ]
    // Those the search names first, artists then albums; then the others.
    .sort((a, b) => Number(b.named) - Number(a.named))
    .slice(0, MOST);
  if (cards.length === 0) return null;

  /** On a narrow page, a second artist gives way to the first two albums. */
  const second = cards.length > 2 && cards[1].artist && !cards[2].artist;
  const rankOf = (index: number) => {
    if (!second || index === 0 || index > 3) return index + 1;
    return index === 1 ? Math.min(4, cards.length) : index;
  };

  return (
    <section className="found-groups" aria-label="Artistes et albums trouvés">
      <ul>
        {cards.map(({ key, group, cover, line, artist, open }, index) => {
          const listeners = groupButton(group, groups?.play, setMenu);
          const away = cover.tracks.every(({ track }) => offline.has(track.libraryId));
          return (
            <li key={key} data-rank={rankOf(index)} className={away ? "dim" : undefined}>
              <button
                type="button"
                className={artist ? "found-card of-artist" : "found-card"}
                onClick={open}
                {...listeners}
              >
                <Cover album={cover} size={40} />
                <span className="found-name">
                  <Marked text={group.name} words={words} />
                </span>
                <span className="found-line">{line}</span>
              </button>
              {!away && <TilePlay group={group} onContextMenu={listeners.onContextMenu} />}
            </li>
          );
        })}
      </ul>
      {menu && (
        <GroupMenu
          {...menu}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
    </section>
  );
}
