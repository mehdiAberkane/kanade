import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { COVER_EVENTS, coverDrop, type CoverDropped } from "../lib/coverEdit";
import {
  allImages,
  HANDED_EVENTS,
  mergeOpened,
  outsideLines,
  targetAt,
  targetText,
  unplayedLines,
  type Aim,
  type DropTarget,
  type Dropped,
  type HandedTracks,
  type Opened,
  type Played,
} from "../lib/handed";
import { dropLines, errorText, type DropReport } from "../lib/libraries";
import { hush, say } from "../lib/notices";
import { outcomeText, type Outcome } from "../lib/player";
import { addedText } from "../lib/playlists";
import { usePlaylists } from "../lib/usePlaylists";
import type { Gesture } from "../lib/undo";
import { useTauriEvents } from "../lib/useLibraries";

/** What Tauri says of a drag over the window: where, in physical pixels. */
interface DragAt {
  position: { x: number; y: number };
}

/** And what, as the drag enters the window or drops. */
interface DragFiles extends DragAt {
  paths: string[];
}

/** What a drag over the window would do. */
type Over = { kind: "cover" } | ({ kind: "files" } & Aim);

/** What became of the last files takes the place of the ones before. */
const KEY = "handed";

/** Opens the files the built-in player does not read with Windows' player. */
async function openInWindows(batch: number) {
  const outcome = await invoke<Outcome>("handed_open_windows", { batch });
  say({
    key: KEY,
    text: outcome.launched
      ? (outcomeText(outcome) ?? "Ouverts avec le lecteur de Windows.")
      : "Windows n'a ouvert aucun lecteur pour ces fichiers.",
  });
}

/** Says `lines`, if any; `windows`: the batch Windows' player can open; `gesture` undoes it. */
function tell(lines: string[], windows: number | null = null, gesture: Gesture | null = null) {
  if (lines.length === 0) {
    hush(KEY);
    return;
  }
  say({
    key: KEY,
    text: lines,
    gesture,
    action:
      windows === null
        ? undefined
        : { label: "Ouvrir avec le lecteur de Windows", run: () => openInWindows(windows) },
  });
}

/**
 * Files dragged over the window (KAN-74): where they fall says what becomes
 * of them. On the player's bar, its column or the band at the bottom, they
 * play at once; on a playlist open, they join it; elsewhere, their folders
 * become libraries. Windows hands the paths to the Rust side, which keeps
 * them as a batch: the window says only where they fell. An image becomes
 * the cover while a cover window is open (KAN-33). Files opened from the
 * Explorer play at once too. Only what does not play is said (KAN-142).
 */
export function DropZone() {
  const playlists = usePlaylists();
  const [over, setOver] = useState<Over | null>(null);
  /** Files opened from the Explorer: those opened next join them. */
  const last = useRef<Opened | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  /** Where the files fell: Rust says it has them a moment later. */
  const target = useRef<DropTarget>({ kind: "library" });
  /** Files (not images) dragged over the window now. */
  const dragging = useRef(false);
  const edit = playlists?.edit;

  const opened = useCallback((files: Opened) => {
    // Kept even when they all play: the next of their selection may not.
    const all = files.added && last.current ? mergeOpened(last.current, files) : files;
    last.current = all;
    tell(unplayedLines(all), all.unread > 0 ? all.batch : null);
  }, []);

  const aim = useCallback(({ position }: DragAt) => {
    const ratio = window.devicePixelRatio;
    const found = targetAt(position.x / ratio, position.y / ratio, strip.current);
    target.current = found.target;
    setOver({ kind: "files", ...found });
  }, []);

  const answer = useCallback(
    async (batch: number, where: DropTarget) => {
      last.current = null;
      try {
        if (where.kind === "play") {
          const played = await invoke<Played>("handed_play", { batch });
          tell(unplayedLines(played), played.unread > 0 ? batch : null);
        } else if (where.kind === "playlist" && edit) {
          const found = await invoke<HandedTracks>("handed_tracks", { batch });
          const lines: string[] = [];
          let gesture: Gesture | null = null;
          if (found.ids.length > 0) {
            const outcome = await edit({ kind: "add", id: where.id, tracks: found.ids });
            lines.push(addedText(where.name, outcome));
            ({ gesture } = outcome);
          } else if (found.outside === 0) {
            lines.push("Aucun morceau des bibliothèques à ajouter.");
          }
          tell([...lines, ...outsideLines(found)], null, gesture);
        } else {
          tell(dropLines(await invoke<DropReport>("handed_libraries", { batch })));
        }
      } catch (e) {
        say({ key: KEY, text: errorText(e), error: true });
      }
    },
    [edit],
  );

  // The files opened from the Explorer. Those of the launch, before the
  // window listened, are asked once it listens: from that answer on, Rust
  // tells the others as `files-opened`, so none falls in between. Rust gives
  // them once: the answer is kept even if React ran this twice (StrictMode),
  // as the second asks too late to get them.
  useEffect(() => {
    const listening = listen<Opened>(HANDED_EVENTS.opened, ({ payload }) => {
      opened(payload);
    });
    void listening
      .catch(() => undefined)
      .then(() => invoke<Opened | null>("handed_unseen"))
      .then(
        (files) => {
          if (files) opened(files);
        },
        () => {},
      );
    return () => {
      void listening.then(
        (stop) => {
          stop();
        },
        () => {},
      );
    };
  }, [opened]);

  useTauriEvents(
    useCallback(
      () => [
        listen<DragFiles>("tauri://drag-enter", ({ payload }) => {
          dragging.current = !allImages(payload.paths);
          if (dragging.current) aim(payload);
          else setOver({ kind: "cover" });
        }),
        listen<DragAt>("tauri://drag-over", ({ payload }) => {
          if (dragging.current) aim(payload);
        }),
        listen("tauri://drag-leave", () => {
          dragging.current = false;
          setOver(null);
        }),
        listen<DragFiles>("tauri://drag-drop", ({ payload }) => {
          if (!allImages(payload.paths)) aim(payload);
          dragging.current = false;
          setOver(null);
        }),
        listen<Dropped>(HANDED_EVENTS.dropped, ({ payload }) => {
          void answer(payload.batch, target.current);
        }),
        // An image with no cover window to take it.
        listen<CoverDropped>(COVER_EVENTS.dropped, ({ payload }) => {
          if (coverDrop.open) return;
          say({
            key: KEY,
            text: payload.error
              ? errorText(payload.error)
              : "Pour changer une pochette, ouvre « Pochette… » sur un album, puis dépose l'image dessus.",
            error: payload.error !== null,
          });
        }),
      ],
      [aim, answer],
    ),
  );

  const files = over?.kind === "files" ? over : null;
  return (
    <>
      {over && (
        <div
          className={`drop-overlay${files && files.target.kind !== "library" ? " drop-overlay-aside" : ""}`}
          aria-hidden="true"
        >
          <p>
            {files
              ? targetText(files.target)
              : coverDrop.open
                ? "Dépose l'image pour en faire la pochette"
                : "Une image devient une pochette : ouvre d'abord « Pochette… » sur un album"}
          </p>
        </div>
      )}
      {files?.target.kind === "playlist" && files.box && (
        <div
          className="drop-target drop-target-on"
          aria-hidden="true"
          style={{
            top: files.box.top,
            left: files.box.left,
            width: files.box.width,
            height: files.box.height,
          }}
        />
      )}
      {/* Kept in the page while hidden: its place is read at the first drag. */}
      <div
        ref={strip}
        className={`drop-strip${files ? " drop-strip-shown" : ""}${files?.target.kind === "play" ? " drop-target-on" : ""}`}
        data-drop="play"
        aria-hidden="true"
      >
        Écouter tout de suite
      </div>
    </>
  );
}
