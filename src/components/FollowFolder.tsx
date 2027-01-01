import { useState } from "react";
import type { Folder } from "../lib/folders";
import {
  followable,
  followers,
  followingRule,
  freeName,
  withFolder,
  type Followed,
  type Follower,
} from "../lib/following";
import { count, messageOf } from "../lib/libraries";
import { useNavigation } from "../lib/navigation";
import { createdId, nameTaken } from "../lib/playlists";
import { sayOf, usePlaylists, type PlaylistsApi } from "../lib/usePlaylists";
import { Icon } from "./Icon";
import type { MenuEntry } from "./Menu";
import { NameForm } from "./NameForm";
import { PopoverButton } from "./PopoverButton";

/**
 * « Suivre dans une liste » (KAN-129): a playlist that follows a folder of
 * the « Dossiers » tab, a new one or one that already follows others. Beside
 * each folder listed; nothing where there are no playlists.
 */
export function FollowFolder({ folder }: { folder: Folder }) {
  const api = usePlaylists();
  const wanted = followable(folder);
  if (!api || !wanted) return null;
  const label = `Suivre « ${folder.name} » dans une liste`;
  return (
    <PopoverButton
      className="folder-follow"
      content={<Icon name="playlists" />}
      name={`${label}…`}
      label={label}
    >
      {(close) => <FollowChooser api={api} name={folder.name} wanted={wanted} onDone={close} />}
    </PopoverButton>
  );
}

/** The same in « Plus », on the folder's own page; null for a library's root. */
export function useFollowEntry(folder: Folder): MenuEntry | null {
  const api = usePlaylists();
  const wanted = followable(folder);
  if (!api || !wanted) return null;
  return {
    label: "Suivre dans une liste…",
    icon: "playlists",
    panel: (done) => (
      <FollowChooser
        api={api}
        name={folder.name}
        wanted={wanted}
        itemRole="menuitem"
        onDone={done}
      />
    ),
  };
}

interface ChooserProps {
  api: PlaylistsApi;
  /** The folder's own name. */
  name: string;
  wanted: Followed;
  /** In a menu: its items take the menu's keys. */
  itemRole?: "menuitem";
  onDone: () => void;
}

function FollowChooser({ api, name, wanted, itemRole, onDone }: ChooserProps) {
  const { go } = useNavigation();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Not read yet: a new one can still be made.
  const all = api.playlists?.playlists ?? [];
  const following = followers(all, wanted);
  // One that follows just this folder is opened rather than made twice.
  const own = following.some((f) => f.alone);

  async function addTo(follower: Follower) {
    const { id, name: list } = follower.playlist;
    try {
      const rule = withFolder(follower, wanted);
      const { gesture } = await api.edit({ kind: "setRule", id, rule });
      sayOf(`« ${list} » suit maintenant le dossier « ${name} ».`, id, gesture);
      onDone();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <div className="chooser">
      <p className="chooser-title">
        La liste suit « {name} » et ses sous-dossiers : elle change avec leurs fichiers.
      </p>
      {creating && (
        <NameForm
          label="Nom de la nouvelle liste"
          initial={freeName(all, name)}
          submitLabel="Créer"
          taken={(given) => nameTaken(all, given)}
          onSubmit={async (given) => {
            const outcome = await api.edit({
              kind: "createRule",
              name: given,
              folder: null,
              rule: followingRule(wanted),
            });
            sayOf(
              `Liste « ${given} » créée : elle suit le dossier « ${name} ».`,
              createdId(outcome),
              outcome.gesture,
            );
            onDone();
          }}
          onCancel={() => {
            setCreating(false);
          }}
        />
      )}
      {!creating && !own && (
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
      {following.length > 0 && (
        <div className="chooser-list">
          <p className="chooser-title">Ou une liste qui suit déjà des dossiers :</p>
          {following.map((follower) => {
            const { playlist, folders, has } = follower;
            return (
              <button
                key={playlist.id}
                type="button"
                role={itemRole}
                className="menu-entry"
                onClick={() => {
                  if (has) go({ page: "playlists", list: { kind: "playlist", id: playlist.id } });
                  else void addTo(follower);
                }}
              >
                <span className="chooser-name">{playlist.name}</span>
                <span className="count">
                  {has ? "le suit déjà, ouvrir" : count(folders.length, "dossier", "dossiers")}
                </span>
              </button>
            );
          })}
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
