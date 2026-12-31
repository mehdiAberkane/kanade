import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { jumpTo, QueueMenuContext, takeOut, type QueueMenuAsked } from "../lib/queue";
import type { Track } from "../lib/tracks";
import { useLibraries } from "../lib/useLibraries";
import { trackIndex, TracksContext, type TrackStore } from "../lib/useTracks";
import { Menu, MenuEntries, type MenuEntry } from "./Menu";
import { PlayerQuestion, TrackContexts, TrackDialogs, useTrackActions } from "./TrackActions";
import { TrackMenu } from "./TrackMenu";

const NO_TRACKS: Track[] = [];

/**
 * The menu of the rows of the player's queue (KAN-175), asked for from its
 * panel or « Ensuite » (`useQueueMenu`): the player is on every page, and
 * the windows its menu opens stay once the queue's panel is closed.
 */
export function QueueMenus({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<QueueMenuAsked | null>(null);
  /** What the menu opens (an editor, a question) is there from its first use. */
  const [used, setUsed] = useState(false);
  const store = useContext(TracksContext);
  const ask = useCallback((next: QueueMenuAsked) => {
    setUsed(true);
    setAsked(next);
  }, []);
  return (
    <QueueMenuContext.Provider value={ask}>
      {children}
      {used && store && (
        <QueueMenu
          asked={asked}
          store={store}
          onClose={() => {
            setAsked(null);
          }}
        />
      )}
    </QueueMenuContext.Provider>
  );
}

function QueueMenu({
  asked,
  store,
  onClose,
}: {
  asked: QueueMenuAsked | null;
  store: TrackStore;
  onClose: () => void;
}) {
  const actions = useTrackActions(store.refresh);
  const { show } = store;
  const shown = asked !== null;
  // The tracks are read for it when no page did yet.
  useEffect(() => (shown ? show() : undefined), [shown, show]);
  return (
    <TrackContexts actions={actions} mark={store.mark} origin={null}>
      {asked && <RowMenu asked={asked} tracks={store.tracks ?? NO_TRACKS} onClose={onClose} />}
      <PlayerQuestion actions={actions} />
      <TrackDialogs actions={actions} />
    </TrackContexts>
  );
}

/** What is done to the rows in the queue, then to their tracks. */
function RowMenu({
  asked,
  tracks,
  onClose,
}: {
  asked: QueueMenuAsked;
  tracks: Track[];
  onClose: () => void;
}) {
  const { x, y, rows, focus, title, length, under, onGo } = asked;
  const { libraries } = useLibraries();
  // The keyboard goes back to the row it was opened from.
  const [from] = useState(() => document.activeElement as HTMLElement);
  const closed = useRef(onClose);
  useEffect(() => {
    closed.current = onClose;
  }, [onClose]);
  const close = useCallback(() => {
    closed.current();
    from.focus({ preventScroll: true });
  }, [from]);
  // A track gone from Kanade, or one played in passing (KAN-74), is in no list.
  const index = trackIndex(tracks);
  const listed = useMemo(
    () => [...new Set(rows.map((row) => row.id))].flatMap((id) => index.get(id) ?? []),
    [rows, index],
  );
  const onTrack = index.get(focus.id);

  const several = rows.length > 1;
  const entries: MenuEntry[] = [
    ...(several
      ? []
      : [
          {
            label: "Lire maintenant",
            run: () => {
              jumpTo(focus);
            },
          },
        ]),
    {
      label: several
        ? `Retirer les ${String(rows.length)} morceaux de la file d'attente`
        : "Retirer de la file d'attente",
      run: () => {
        takeOut({ action: "remove", rows }, length, title);
      },
    },
    ...(several || !under || focus.position >= length - 1
      ? []
      : [
          {
            label: "Retirer la suite",
            run: () => {
              takeOut({ action: "removeAfter", row: focus }, length);
            },
          },
        ]),
  ];
  if (!onTrack) {
    return (
      <Menu x={x} y={y} label="Actions sur la file d'attente" onClose={close}>
        <MenuEntries entries={entries} onClose={close} />
      </Menu>
    );
  }
  return (
    <TrackMenu
      x={x}
      y={y}
      tracks={listed}
      focus={onTrack}
      root={libraries?.find((l) => l.id === onTrack.libraryId)?.root}
      queued={entries}
      onGo={onGo}
      onClose={close}
    />
  );
}
