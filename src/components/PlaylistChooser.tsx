import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { formatNumber, messageOf } from "../lib/libraries";
import { say } from "../lib/notices";
import {
  addedText,
  nameTaken,
  playlistsByName,
  playlistsToAddTo,
  SEARCHED_FROM,
  type Playlist,
} from "../lib/playlists";
import { searchWords } from "../lib/search";
import { usePlaylists, type PlaylistsApi } from "../lib/usePlaylists";
import { Icon } from "./Icon";
import { Marked } from "./Marked";
import { NameForm } from "./NameForm";
import { PopoverButton } from "./PopoverButton";

interface Props {
  api: PlaylistsApi;
  /** The tracks to add, in their order. */
  tracks: number[];
  /** In a menu: its items take the menu's keys. */
  itemRole?: "menuitem";
  /** Once added: what was done is said at the bottom of the window. */
  onDone: () => void;
}

/**
 * « Ajouter à une liste » (KAN-31): a new playlist, the last ones changed,
 * then the others by name; with many, a field finds one by its name
 * (KAN-187). What was added, or already there, is said at the bottom of the window.
 */
export function PlaylistChooser({ api, tracks, itemRole, onDone }: Props) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // None yet, or not read: a new one can still be made.
  const all = api.playlists ? playlistsByName(api.playlists) : [];
  const [typed, setTyped] = useState("");
  const groups = api.playlists ? playlistsToAddTo(api.playlists, typed) : [];
  const words = searchWords(typed);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searched = all.length >= SEARCHED_FROM;

  // Again once a new name is given up.
  useEffect(() => {
    if (!creating) field.current?.focus();
  }, [creating]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    if (!field.current) return;
    if (event.target !== field.current) {
      // A letter typed on a playlist goes to the field.
      const letter = key.length === 1 && key !== " " && !event.ctrlKey && !event.altKey;
      if (letter && !(event.target as HTMLElement).matches("input")) field.current.focus();
      return;
    }
    const first = list.current?.querySelector("button");
    if (key === "ArrowDown") first?.focus();
    else if (key === "Enter" && words.length > 0) first?.click();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  async function addTo(playlist: Playlist) {
    try {
      const outcome = await api.edit({ kind: "add", id: playlist.id, tracks });
      say({ text: addedText(playlist.name, outcome), gesture: outcome.gesture });
      onDone();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    // eslint-disable-next-line jsx-a11y-x/no-static-element-interactions -- the keys of the field and of the buttons in it, which have their own
    <div className="chooser" onKeyDown={onKeyDown}>
      <p className="chooser-title">Ajouter à une liste</p>
      {creating ? (
        <NameForm
          label="Nom de la nouvelle liste"
          submitLabel="Créer"
          taken={(name) => nameTaken(all, name)}
          onSubmit={async (name) => {
            const outcome = await api.edit({ kind: "create", name, folder: null, tracks });
            say({ text: addedText(name, outcome), gesture: outcome.gesture });
            onDone();
          }}
          onCancel={() => {
            setCreating(false);
          }}
        />
      ) : (
        <button
          type="button"
          role={itemRole}
          className="menu-entry chooser-new"
          onClick={() => {
            setError(null);
            setCreating(true);
          }}
        >
          Nouvelle liste…
        </button>
      )}
      {searched && !creating && (
        <input
          ref={field}
          type="search"
          className="chooser-search"
          aria-label="Chercher une liste"
          placeholder="Chercher une liste…"
          value={typed}
          data-first
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      )}
      {all.length > 0 && (
        <div className={`chooser-list${searched ? " chooser-many" : ""}`} ref={list}>
          {groups.map((group, i) => (
            <Fragment key={i}>
              {i > 0 && <hr className="menu-line" />}
              {group.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role={itemRole}
                  className="menu-entry"
                  onClick={() => void addTo(p)}
                >
                  <span className="chooser-name">
                    <Marked text={p.name} words={words} />
                  </span>
                  <span className="count">{formatNumber(p.tracks.length)}</span>
                </button>
              ))}
            </Fragment>
          ))}
          {groups.every((group) => group.length === 0) && (
            <p className="chooser-none" role="status">
              Aucune liste ne porte ce nom.
            </p>
          )}
        </div>
      )}
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** « Ajouter à une liste… », the chooser under it: among the buttons of a page (GroupHeader.tsx). */
export function AddToPlaylist({ tracks }: { tracks: number[] }) {
  const api = usePlaylists();
  if (!api) return null;
  return (
    <PopoverButton
      className="btn action-btn"
      content={
        <>
          <Icon name="plus" />
          <span className="action-word">Ajouter à une liste…</span>
        </>
      }
      name="Ajouter à une liste…"
      label="Ajouter à une liste"
      disabled={tracks.length === 0}
    >
      {(close) => <PlaylistChooser api={api} tracks={tracks} onDone={close} />}
    </PopoverButton>
  );
}
