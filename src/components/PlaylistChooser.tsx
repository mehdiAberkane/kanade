import { useEffect, useRef, useState } from "react";
import { formatNumber, messageOf } from "../lib/libraries";
import { addedText, nameTaken, playlistsByName, type Playlist } from "../lib/playlists";
import { usePlaylists, type PlaylistsApi } from "../lib/usePlaylists";
import { NameForm } from "./NameForm";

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
 * « Ajouter à une liste » (KAN-31): the playlists, by name, and a new one.
 * What was added, or already there, is said at the bottom of the window.
 */
export function PlaylistChooser({ api, tracks, itemRole, onDone }: Props) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // None yet, or not read: a new one can still be made.
  const all = api.playlists ? playlistsByName(api.playlists) : [];

  async function addTo(playlist: Playlist) {
    try {
      const outcome = await api.edit({ kind: "add", id: playlist.id, tracks });
      api.say(addedText(playlist.name, outcome));
      onDone();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <div className="chooser">
      <p className="chooser-title">Ajouter à une liste</p>
      {creating ? (
        <NameForm
          label="Nom de la nouvelle liste"
          submitLabel="Créer"
          taken={(name) => nameTaken(all, name)}
          onSubmit={async (name) => {
            const outcome = await api.edit({ kind: "create", name, folder: null, tracks });
            api.say(addedText(name, outcome));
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
          className="chooser-new"
          onClick={() => {
            setError(null);
            setCreating(true);
          }}
        >
          Nouvelle liste…
        </button>
      )}
      {all.length > 0 && (
        <div className="chooser-list">
          {all.map((p) => (
            <button key={p.id} type="button" role={itemRole} onClick={() => void addTo(p)}>
              <span className="chooser-name">{p.name}</span>
              <span className="count">{formatNumber(p.tracks.length)}</span>
            </button>
          ))}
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

/**
 * A button that opens « Ajouter à une liste » under it: on an album's page,
 * an artist's, the queue. Escape or a click outside closes it.
 */
export function AddToPlaylist({ tracks }: { tracks: number[] }) {
  const api = usePlaylists();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    // In capture, the key marked handled: the page under it does not go back.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    const outside = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", outside);
    };
  }, [open]);

  if (!api) return null;
  return (
    <span className="add-to-playlist" ref={box}>
      <button
        type="button"
        className="btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(!open);
        }}
      >
        Ajouter à une liste…
      </button>
      {open && (
        <div className="chooser-popover" role="dialog" aria-label="Ajouter à une liste">
          <PlaylistChooser
            api={api}
            tracks={tracks}
            onDone={() => {
              setOpen(false);
            }}
          />
        </div>
      )}
    </span>
  );
}
