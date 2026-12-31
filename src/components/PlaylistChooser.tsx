import { useState } from "react";
import { formatNumber, messageOf } from "../lib/libraries";
import { say } from "../lib/notices";
import { addedText, nameTaken, playlistsByName, type Playlist } from "../lib/playlists";
import { usePlaylists, type PlaylistsApi } from "../lib/usePlaylists";
import { Icon } from "./Icon";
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
      say({ text: addedText(playlist.name, outcome) });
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
            say({ text: addedText(name, outcome) });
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

/** « Ajouter à une liste… », the chooser under it: among the buttons of a page (GroupHeader.tsx). */
export function AddToPlaylist({ tracks }: { tracks: number[] }) {
  const api = usePlaylists();
  if (!api) return null;
  return (
    <PopoverButton
      className="btn action-btn"
      content={
        <>
          <Icon name="plus" size={18} />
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
