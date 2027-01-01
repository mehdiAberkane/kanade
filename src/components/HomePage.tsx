import { useMemo, useState, type ReactNode } from "react";
import { groupAlbums, type Album } from "../lib/albums";
import { useCover } from "../lib/covers";
import {
  albumGroup,
  groupButton,
  lazily,
  useGroupPlay,
  type Group,
  type GroupMenuAsked,
} from "../lib/groups";
import {
  drawnFavourites,
  lastAdded,
  mostPlayed,
  playableAlbums,
  recents,
  toResume,
  type Resumed,
} from "../lib/home";
import { count } from "../lib/libraries";
import { inPeriod } from "../lib/listening";
import { useKeptState, useNavigation, type Destination } from "../lib/navigation";
import { originKey, originPlace } from "../lib/playing";
import { useGoTo } from "../lib/reveal";
import { useListening } from "../lib/useListening";
import { useAppearance } from "../lib/useAppearance";
import { useAddLibrary, useWatchNews } from "../lib/useLibraries";
import { useMusic } from "../lib/useMusic";
import { usePlaylists } from "../lib/usePlaylists";
import { trackIndex, useTracks } from "../lib/useTracks";
import { Cover } from "./AlbumGrid";
import { GroupMenu } from "./GroupMenu";
import { Icon } from "./Icon";
import { NoMusic } from "./NoMusic";
import { SettingBox } from "./SettingBox";
import { TilePlay } from "./TilePlay";
import { PlayerQuestion, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";

/** Covers in a row, on the widest page (pages.css shows fewer on a narrower one). */
const MOST = 8;
/** As wide as its place in the row (pages.css). */
const TILE = "var(--tile)";
/** The favourites drawn: others at each launch. */
const LAUNCH = Math.floor(Math.random() * 2 ** 32);

/** A cover of the page: what it plays, and where it opens. */
interface Tile {
  key: string;
  group: Group;
  picture: ReactNode;
  line: string;
  open: () => void;
}

/**
 * Where Kanade opens (KAN-213): what was played last, what just came, what
 * is played most, and favourites drawn at random, in rows of covers. As
 * everywhere, the round button plays, a click opens.
 */
export function HomePage() {
  const { place, go } = useNavigation();
  const { layout } = useAppearance().appearance;
  const { tracks, error, mark, refresh } = useTracks();
  const music = useMusic(place, tracks);
  const { inLibrary, offline } = music;
  const actions = useTrackActions(refresh);
  useWatchNews();
  const { add, adding, refusal } = useAddLibrary();
  const { listening, error: unheard } = useListening();
  const lists = usePlaylists();
  const goTo = useGoTo();
  // As they were when the page opened: what is played from here moves nothing.
  const [played] = useState(recents);
  const [seed, setSeed] = useKeptState("favourites drawn", LAUNCH);

  const albums = useMemo(
    () => playableAlbums(groupAlbums(inLibrary), offline),
    [inLibrary, offline],
  );
  const plays = useMemo(() => listening?.plays ?? [], [listening]);
  const resumed = useMemo(
    () => toResume(played, albums, lists?.playlists ?? null, plays, MOST),
    [played, albums, lists?.playlists, plays],
  );
  const added = useMemo(() => lastAdded(albums, MOST), [albums]);
  const most = useMemo(
    () => mostPlayed(albums, inPeriod(plays, "month", music.now), MOST),
    [albums, plays, music.now],
  );
  // Not again at each heart: a row would change under the mouse.
  const favourites = useMemo(() => drawnFavourites(albums, seed, MOST), [albums, seed]);

  const albumTile = (album: Album, said?: string): Tile => ({
    key: album.key,
    group: albumGroup(album),
    picture: <Cover album={album} size={TILE} />,
    line: [said, album.artist].filter(Boolean).join(" · "),
    open: () => {
      goTo.open("album", album.tracks[0].track.id);
    },
  });
  const resumeTile = (one: Resumed): Tile => {
    if ("album" in one) return albumTile(one.album);
    const index = trackIndex(inLibrary);
    return {
      key: originKey(one.list),
      group: {
        name: one.name,
        origin: one.list,
        tracks: lazily(() =>
          one.tracks.filter((id) => {
            const track = index.get(id);
            return track?.status === "present" && !offline.has(track.libraryId);
          }),
        ),
      },
      picture: <ListPicture first={one.list.kind === "favorites" ? null : one.tracks[0]} />,
      line: `${one.list.kind === "favorites" ? "" : "Liste · "}${count(one.tracks.length, "morceau", "morceaux")}`,
      open: () => {
        // A playlist has a page, as the favourites do.
        go(originPlace(one.list) as Destination);
      },
    };
  };

  let main;
  // All at once: a row that came later would push the others down.
  const ready = (listening || unheard) && (!lists || lists.playlists || lists.error);
  if (music.nothing || !ready) {
    main = (
      <NoMusic
        music={music}
        reading={tracks === null || !ready}
        failed={error !== null}
        onAdd={() => void add()}
        adding={adding}
      />
    );
  } else {
    main = (
      <>
        {albums.length === 0 && (
          <p className="hint">
            Aucun album à lire pour l'instant : les fichiers sont introuvables, ou leur bibliothèque
            est hors ligne.
          </p>
        )}
        <Row title="Reprendre" tiles={resumed.map(resumeTile)} />
        <Row title="Ajoutés récemment" tiles={added.map((album) => albumTile(album))} />
        <Row
          title="Les plus écoutés ces 30 derniers jours"
          tiles={most.map((one) => albumTile(one.album, count(one.plays, "écoute", "écoutes")))}
        />
        <Row
          title="Favoris au hasard"
          tiles={favourites.map((one) =>
            albumTile(one.album, count(one.favourites, "favori", "favoris")),
          )}
          tool={
            // Of one or two, the same ones would come again.
            favourites.length > 2 && (
              <button
                type="button"
                className="btn btn-quiet btn-small"
                onClick={() => {
                  setSeed(seed + 1);
                }}
              >
                <Icon name="shuffle" size={16} /> En tirer d'autres
              </button>
            )
          }
        />
        {/* The wall of covers opens on itself (opening.ts). */}
        {layout !== "wall" && (
          <p className="home-opens">
            <SettingBox name="opensHome">Ouvrir Kanade sur cette page</SettingBox>
          </p>
        )}
      </>
    );
  }

  return (
    <section className="home">
      {/* The welcome has its own (KAN-193). */}
      {!music.blank && <h1>Accueil</h1>}
      <TrackContexts actions={actions} mark={mark} origin={null}>
        {error && (
          <p className="status status-error" role="alert">
            Impossible de lire les morceaux : {error}
          </p>
        )}
        {refusal && (
          <p className="status status-error" role="alert">
            {refusal}
          </p>
        )}
        <PlayerQuestion actions={actions} />
        {main}
      </TrackContexts>
      <TrackDialogs actions={actions} />
    </section>
  );
}

/** One row of covers under its title; none when it would be empty. */
function Row({ title, tiles, tool }: { title: string; tiles: Tile[]; tool?: ReactNode }) {
  const groups = useGroupPlay();
  const [menu, setMenu] = useState<GroupMenuAsked | null>(null);
  if (tiles.length === 0) return null;
  return (
    <section className="home-row" aria-label={title}>
      <div className="home-row-head">
        <h2>{title}</h2>
        {tool}
      </div>
      <ul className="album-tiles">
        {tiles.map(({ key, group, picture, line, open }, index) => {
          const listeners = groupButton(group, groups?.play, setMenu);
          return (
            <li key={key} data-rank={index + 1}>
              <button type="button" className="album-tile-button" onClick={open} {...listeners}>
                {picture}
                <span className="album-title">{group.name}</span>
                <span className="album-line">{line}</span>
              </button>
              <TilePlay group={group} onContextMenu={listeners.onContextMenu} />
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

/** A list's picture: the cover of its first track, or a heart for the favourites (null). */
function ListPicture({ first }: { first: number | null }) {
  return first === null ? (
    <span className="album-cover placeholder home-list">
      <Icon name="heart" />
    </span>
  ) : (
    <FirstCover id={first} />
  );
}

function FirstCover({ id }: { id: number }) {
  const url = useCover(id, 0, "small");
  return url ? (
    <img className="album-cover home-list" src={url} alt="" />
  ) : (
    <span className="album-cover placeholder home-list">
      <Icon name="playlists" />
    </span>
  );
}
