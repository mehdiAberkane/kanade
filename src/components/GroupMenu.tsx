import { useContext, useState } from "react";
import type { GroupMenuAsked } from "../lib/groups";
import { PlayerContext } from "../lib/player";
import { useGoTo } from "../lib/reveal";
import { useGiveBack } from "../lib/useGiveBack";
import { usePlaylists } from "../lib/usePlaylists";
import { Menu, MenuEntries, type MenuEntry } from "./Menu";
import { PlaylistChooser } from "./PlaylistChooser";

/**
 * The right-click menu of an album, an artist, a genre or a folder, from
 * where they are listed (KAN-174): played and filed without being opened.
 */
export function GroupMenu({ x, y, group, onClose }: GroupMenuAsked & { onClose: () => void }) {
  const playback = useContext(PlayerContext);
  const playlists = usePlaylists();
  const goTo = useGoTo();
  const [adding, setAdding] = useState(false);
  const close = useGiveBack(onClose);
  const { origin, artists = [] } = group;

  const plays: MenuEntry[] = [];
  if (playback) {
    const { builtin, name } = playback;
    plays.push({
      label: builtin ? "Lire" : `Lire avec ${name}`,
      run: () => {
        playback.play(group.tracks(), false, origin);
      },
    });
    if (builtin) {
      plays.push({
        label: "Lire ensuite",
        run: () => {
          playback.playNext(group.tracks());
        },
      });
    }
    if (playback.enqueue) {
      plays.push({
        label: builtin ? "Ajouter à la file d'attente" : `Ajouter à la file de ${name}`,
        run: () => {
          playback.play(group.tracks(), true, origin);
        },
      });
    }
  }
  const goes: MenuEntry[] = artists.map(({ label, name, track }) => ({
    label,
    run: () => {
      goTo.open("artist", track, name);
    },
  }));

  return (
    <Menu
      x={x}
      y={y}
      label={`Actions sur « ${group.name} »`}
      step={adding ? "lists" : "actions"}
      onClose={close}
    >
      {adding && playlists ? (
        <PlaylistChooser
          api={playlists}
          tracks={group.tracks()}
          itemRole="menuitem"
          onDone={close}
        />
      ) : (
        <>
          <MenuEntries entries={plays} onClose={close} />
          {playlists && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setAdding(true);
              }}
            >
              Ajouter à une liste…
            </button>
          )}
          <MenuEntries entries={goes} onClose={close} />
        </>
      )}
    </Menu>
  );
}
