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
import { outcomeText, type Outcome } from "../lib/player";
import { addedText } from "../lib/playlists";
import { usePlaylists } from "../lib/usePlaylists";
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

/**
 * What the corner notice says, shown when it has lines; `windows`: the batch
 * Windows' player can open.
 */
interface Notice {
  lines: string[];
  windows: number | null;
  /** Files opened from the Explorer: those opened next join them. */
  opened: Opened | null;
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
  const [notice, setNotice] = useState<Notice | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  /** Where the files fell: Rust says it has them a moment later. */
  const target = useRef<DropTarget>({ kind: "library" });
  /** Files (not images) dragged over the window now. */
  const dragging = useRef(false);
  const edit = playlists?.edit;

  const say = useCallback((lines: string[], windows: number | null = null) => {
    setNotice({ lines, windows, opened: null });
  }, []);

  const opened = useCallback((files: Opened) => {
    setNotice((shown) => {
      const all = files.added && shown?.opened ? mergeOpened(shown.opened, files) : files;
      // Kept without lines when they all play: the next of their selection
      // may not.
      return {
        lines: unplayedLines(all),
        windows: all.unread > 0 ? all.batch : null,
        opened: all,
      };
    });
  }, []);

  const aim = useCallback(({ position }: DragAt) => {
    const ratio = window.devicePixelRatio;
    const found = targetAt(position.x / ratio, position.y / ratio, strip.current);
    target.current = found.target;
    setOver({ kind: "files", ...found });
  }, []);

  const answer = useCallback(
    async (batch: number, where: DropTarget) => {
      try {
        if (where.kind === "play") {
          const played = await invoke<Played>("handed_play", { batch });
          say(unplayedLines(played), played.unread > 0 ? batch : null);
        } else if (where.kind === "playlist" && edit) {
          const found = await invoke<HandedTracks>("handed_tracks", { batch });
          const lines: string[] = [];
          if (found.ids.length > 0) {
            const outcome = await edit({ kind: "add", id: where.id, tracks: found.ids });
            lines.push(addedText(where.name, outcome));
          } else if (found.outside === 0) {
            lines.push("Aucun morceau des bibliothèques à ajouter.");
          }
          say([...lines, ...outsideLines(found)]);
        } else {
          say(dropLines(await invoke<DropReport>("handed_libraries", { batch })));
        }
      } catch (e) {
        say([errorText(e)]);
      }
    },
    [edit, say],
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
          say([
            payload.error
              ? errorText(payload.error)
              : "Pour changer une pochette, ouvre « Pochette… » sur un album, puis dépose l'image dessus.",
          ]);
        }),
      ],
      [aim, answer, say],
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
      {notice && notice.lines.length > 0 && (
        <div className="drop-notice" role="status">
          <ul>
            {notice.lines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          <div className="drop-notice-actions">
            {notice.windows !== null && (
              <WindowsButton
                key={notice.windows}
                batch={notice.windows}
                onDone={(lines) => {
                  say(lines);
                }}
              />
            )}
            <button
              className="btn"
              onClick={() => {
                setNotice(null);
              }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Opens the files the built-in player does not read with Windows' player. */
function WindowsButton({ batch, onDone }: { batch: number; onDone: (lines: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        invoke<Outcome>("handed_open_windows", { batch }).then(
          (outcome) => {
            const said = outcomeText(outcome);
            onDone([
              outcome.launched
                ? (said ?? "Ouverts avec le lecteur de Windows.")
                : "Windows n'a ouvert aucun lecteur pour ces fichiers.",
            ]);
          },
          (e: unknown) => {
            onDone([errorText(e)]);
          },
        );
      }}
    >
      Ouvrir avec le lecteur de Windows
    </button>
  );
}
