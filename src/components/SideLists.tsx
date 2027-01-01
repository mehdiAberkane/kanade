// The libraries and the playlists as the columns list them: on the music's
// and the Listes pages in the classic layout, in the médiathèque's column
// otherwise (KAN-66), where each has a picture and says what it is. The one
// the built-in player's queue comes from is marked (KAN-96).
import { useState, type PointerEvent, type ReactNode } from "react";
import { useCover } from "../lib/covers";
import { followDrag, scrollAtEdge } from "../lib/drag";
import { scrollerOf } from "../lib/follow";
import {
  ALL_MUSIC,
  cardState,
  count,
  formatNumber,
  messageOf,
  type LibraryView,
} from "../lib/libraries";
import type { ChosenList } from "../lib/navigation";
import { say } from "../lib/notices";
import { playingFrom, usePlaying } from "../lib/playing";
import type { Playlist, PlaylistFolder } from "../lib/playlists";
import type { AutoList } from "../lib/rules";
import { usePlaylists } from "../lib/usePlaylists";
import { Icon } from "./Icon";
import { PlayingMark } from "./PlayingMark";

const BADGES = { scanning: "scan", queued: "en attente", offline: "hors ligne", idle: null };

const tracksText = (n: number) => count(n, "morceau", "morceaux");

/** A line of a column: its name, and what the médiathèque adds. */
function Item(props: {
  current: boolean;
  onClick: () => void;
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
  name: string;
  /** The classic layout's number at the right. */
  number: number;
  /** The médiathèque's: a picture and a line under the name. */
  rich: boolean;
  thumb: ReactNode;
  /** What it is, then what it holds: compact, the second alone (KAN-210). */
  kind: string;
  sub: string;
  badge?: string | null;
  className?: string;
  /** The player's queue comes from it, playing or paused. */
  playing?: "playing" | "paused" | null;
}) {
  return (
    <button
      type="button"
      className={
        [props.rich ? "side-item" : "", props.className ?? ""].join(" ").trim() || undefined
      }
      aria-current={props.current ? "true" : undefined}
      onClick={props.onClick}
      onPointerDown={props.onPointerDown}
    >
      {props.rich && props.thumb}
      {props.rich ? (
        <span className="side-text">
          <span className="side-name">{props.name}</span>
          <span className="side-line">
            <span className="side-kind">{props.kind} · </span>
            {props.sub}
          </span>
        </span>
      ) : (
        <span className="side-name">{props.name}</span>
      )}
      {props.playing && <PlayingMark playing={props.playing === "playing"} />}
      {props.badge && <span className="side-badge">{props.badge}</span>}
      {!props.rich && <span className="count">{formatNumber(props.number)}</span>}
    </button>
  );
}

/** « Toute la musique », then each library. */
export function LibraryNav(props: {
  libraries: LibraryView[];
  /** All the tracks, and those of a library. */
  total: number;
  countOf: (library: LibraryView) => number;
  /** The library shown; null for all, undefined for none (another page). */
  current: number | null | undefined;
  onChoose: (library: number | null) => void;
  rich: boolean;
}) {
  const { rich } = props;
  const playing = usePlaying();
  return (
    <ul>
      <li>
        <Item
          current={props.current === null}
          playing={playingFrom(playing, { kind: "library", id: null })}
          onClick={() => {
            props.onChoose(null);
          }}
          name={ALL_MUSIC}
          number={props.total}
          rich={rich}
          thumb={
            <span className="side-thumb">
              <Icon name="music" />
            </span>
          }
          kind="Toutes les bibliothèques"
          sub={tracksText(props.total)}
        />
      </li>
      {props.libraries.map((l) => {
        const n = props.countOf(l);
        return (
          <li key={l.id}>
            <Item
              current={props.current === l.id}
              playing={playingFrom(playing, { kind: "library", id: l.id })}
              onClick={() => {
                props.onChoose(l.id);
              }}
              name={l.name}
              number={n}
              rich={rich}
              thumb={
                <span className="side-thumb">
                  <Icon name="libraries" />
                </span>
              }
              kind="Bibliothèque"
              sub={tracksText(n)}
              badge={BADGES[cardState(l)]}
            />
          </li>
        );
      })}
    </ul>
  );
}

/** A playlist dragged in the column, and the folder it would go in: null for none of them. */
interface Filing {
  playlist: number;
  /** undefined: it stays where it is. */
  into: number | null | undefined;
}

/** Files playlists in folders by dragging them (KAN-186); « Plus » of their page does it too. */
function useFiling(folders: PlaylistFolder[]) {
  const edit = usePlaylists()?.edit;
  const [filing, setFiling] = useState<Filing | null>(null);

  async function file({ id, name, folder }: Playlist, into: number | null) {
    const to = folders.find((f) => f.id === into);
    try {
      await edit?.({ kind: "moveTo", id, folder: into });
      say({
        text: to ? `« ${name} » rangée dans « ${to.name} ».` : `« ${name} » sortie de son groupe.`,
        action: {
          label: "Annuler",
          run: async () => {
            await edit?.({ kind: "moveTo", id, folder });
          },
        },
      });
    } catch (e) {
      say({ text: messageOf(e), error: true });
    }
  }

  function start(event: PointerEvent<HTMLElement>, playlist: Playlist) {
    const list = scrollerOf(event.currentTarget);
    /** Each folder says its id, the rest of the column none. */
    const folderAt = (under: Element | null) => {
      const at = under?.closest<HTMLElement>("[data-folder]")?.dataset.folder;
      if (at === undefined) return undefined;
      const folder = at === "" ? null : Number(at);
      return folder === playlist.folder ? undefined : folder;
    };
    followDrag(event, {
      over: (under, y) => {
        if (list) scrollAtEdge(list, y);
        setFiling({ playlist: playlist.id, into: folderAt(under) });
      },
      drop: (under) => {
        const into = folderAt(under);
        if (into !== undefined) void file(playlist, into);
      },
      end: () => {
        setFiling(null);
      },
    });
  }

  // With no folder, there is nowhere to drag to.
  return { filing, start: folders.length > 0 && edit ? start : undefined };
}

/**
 * The folders and their playlists, then the playlists in none, then the
 * automatic playlists that hold tracks (KAN-57).
 */
export function PlaylistNav(props: {
  tree: { folders: { folder: PlaylistFolder; playlists: Playlist[] }[]; loose: Playlist[] };
  auto: AutoList[];
  /** The playlist or folder shown, if any. */
  current: ChosenList | null;
  onChoose: (chosen: ChosenList) => void;
  rich: boolean;
}) {
  const { tree, current, rich } = props;
  const playing = usePlaying();
  const { filing, start } = useFiling(tree.folders.map((f) => f.folder));
  const isCurrent = (kind: ChosenList["kind"], id: ChosenList["id"]) =>
    current?.kind === kind && current.id === id;
  // One shown stays, even emptied: the page shows it.
  const auto = props.auto.filter((a) => a.tracks.length > 0 || isCurrent("auto", a.kind));
  const item = (p: Playlist) => (
    <li key={p.id}>
      <Item
        className={filing?.playlist === p.id ? "dragged" : undefined}
        current={isCurrent("playlist", p.id)}
        playing={playingFrom(playing, { kind: "playlist", id: p.id })}
        onClick={() => {
          props.onChoose({ kind: "playlist", id: p.id });
        }}
        onPointerDown={
          start &&
          ((event) => {
            start(event, p);
          })
        }
        name={p.name}
        number={p.tracks.length}
        rich={rich}
        thumb={<PlaylistThumb playlist={p} />}
        kind={p.rule ? "Liste par règle" : "Liste"}
        sub={tracksText(p.tracks.length)}
      />
    </li>
  );
  /** What the playlist dragged would go in stands out. */
  const into = (folder: number | null, name = "") =>
    [name, filing?.into === folder && "drop-into"].filter(Boolean).join(" ") || undefined;
  return (
    <ul className={into(null, "playlist-tree")} data-folder="">
      {tree.folders.map(({ folder, playlists }) => (
        <li key={`folder-${String(folder.id)}`} className={into(folder.id)} data-folder={folder.id}>
          <Item
            className="side-folder"
            current={isCurrent("folder", folder.id)}
            playing={playingFrom(playing, { kind: "folder", id: folder.id })}
            onClick={() => {
              props.onChoose({ kind: "folder", id: folder.id });
            }}
            name={folder.name}
            number={playlists.length}
            rich={rich}
            thumb={
              <span className="side-thumb">
                <Icon name="folder" />
              </span>
            }
            kind="Groupe"
            sub={count(playlists.length, "liste", "listes")}
          />
          {playlists.length > 0 && <ul className="side-sub">{playlists.map(item)}</ul>}
        </li>
      ))}
      {tree.loose.map(item)}
      {auto.length > 0 && (
        <li>
          <span className="side-heading">Listes automatiques</span>
          <ul className="side-sub">
            {auto.map((a) => (
              <li key={a.kind}>
                <Item
                  current={isCurrent("auto", a.kind)}
                  playing={playingFrom(playing, { kind: "auto", id: a.kind })}
                  onClick={() => {
                    props.onChoose({ kind: "auto", id: a.kind });
                  }}
                  name={a.name}
                  number={a.tracks.length}
                  rich={rich}
                  thumb={<PlaylistThumb playlist={a} />}
                  kind="Automatique"
                  sub={tracksText(a.tracks.length)}
                />
              </li>
            ))}
          </ul>
        </li>
      )}
    </ul>
  );
}

/** A playlist's picture: its first track's cover, else a note. */
export function PlaylistThumb({
  playlist,
  large,
}: {
  playlist: { tracks: number[] };
  large?: boolean;
}) {
  const first = playlist.tracks[0] as number | undefined;
  return (
    <span className={`side-thumb${large ? " side-thumb-large" : ""}`}>
      {first === undefined ? <Icon name="playlists" /> : <TrackCover id={first} large={large} />}
    </span>
  );
}

/** A track's cover, else a note while there is none. */
function TrackCover({ id, large }: { id: number; large?: boolean }) {
  const url = useCover(id, 0, large ? "large" : "small");
  return url ? <img src={url} alt="" /> : <Icon name="playlists" />;
}
