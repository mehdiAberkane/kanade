import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  COVER_EVENTS,
  coverDrop,
  coverReportTitle,
  extractLines,
  FOLDER_KEY,
  kindText,
  DEFAULT_LIGHTEN,
  pictureLine,
  savedText,
  summaryText,
  tracksText,
  type AlbumPictures,
  type CoverChange,
  type CoverDropped,
  type CoverSource,
  type ExtractReport,
  type LightenOptions,
  type LightenReport,
} from "../lib/coverEdit";
import { forgetCovers, toBlob } from "../lib/covers";
import { count, errorText, formatNumber } from "../lib/libraries";
import { refusalText, reportText, type TagProgress, type TagReport } from "../lib/tags";
import type { Track } from "../lib/tracks";
import type { CoverView } from "../lib/useCoverEditor";
import { useTauriEvents } from "../lib/useLibraries";
import { LightenCovers } from "./LightenCovers";
import { OnlineCovers } from "./OnlineCovers";

interface Props {
  tracks: Track[];
  /** What the tracks are: the album's title, or « 3 morceaux ». */
  title: string;
  /** What it shows first: the pictures, or making them lighter (KAN-58). */
  view?: CoverView;
  /** Files changed: the list reads them again. */
  onWritten: () => void;
  onClose: () => void;
}

/** A change of covers running, then done. */
type Run =
  | {
      kind: "write" | "undo";
      progress: TagProgress | null;
      report: TagReport | null;
      error: string | null;
    }
  | {
      kind: "lighten";
      progress: TagProgress | null;
      report: LightenReport | null;
      error: string | null;
    }
  | { kind: "extract"; report: ExtractReport | null; error: string | null };

const FOCUSABLE = ".cover-window button:not(:disabled), .cover-window select:not(:disabled)";

/** One picture of the tracks, as a thumbnail the Rust side makes. */
function PictureImage({
  ids,
  pictureKey,
  size,
  alt,
}: {
  ids: number[];
  pictureKey: string;
  size: "small" | "large";
  alt: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let live = true;
    invoke<ArrayBuffer | number[]>("cover_picture", { ids, key: pictureKey, size }).then(
      (bytes) => {
        const blob = toBlob(bytes);
        made = blob && URL.createObjectURL(blob);
        if (live) setUrl(made);
      },
      () => {
        // Not read: the empty frame stays.
      },
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [ids, pictureKey, size]);
  return url ? (
    <img src={url} alt={alt} />
  ) : (
    <span className="cover-blank" role="img" aria-label={alt} />
  );
}

/**
 * « Pochette… » (KAN-33): the album's cover in large, every picture of its
 * tracks and its folder's image; a new cover from a file, the clipboard or
 * an image dropped on the window, from one of these pictures, or found
 * online (KAN-69, OnlineCovers); the cover written as cover.jpg; the covers
 * made lighter (KAN-58, LightenCovers); and the last change undone.
 */
export function CoverWindow({
  tracks,
  title,
  view: start = "pictures",
  onWritten,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const ids = useMemo(() => tracks.map((t) => t.id), [tracks]);
  const [view, setView] = useState<CoverView>(start);
  const [lightening, setLightening] = useState<LightenOptions>(DEFAULT_LIGHTEN);
  const [found, setFound] = useState<AlbumPictures | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  /** The panel of the covers found online, over the pictures. */
  const [online, setOnline] = useState(false);
  const [last, setLast] = useState<CoverChange | null>(null);
  /** Read again after each change. */
  const [version, setVersion] = useState(0);
  const running = run !== null && run.report === null && run.error === null;
  const back = () => {
    setRun(null);
  };

  // Read when shown: a selection of many albums opened on making them
  // lighter does not read all their pictures for nothing.
  const showsPictures = view === "pictures";
  useEffect(() => {
    if (!showsPictures) return;
    invoke<AlbumPictures>("cover_pictures", { ids }).then(setFound, (e: unknown) => {
      setSaid(errorText(e));
    });
  }, [ids, version, showsPictures]);

  const readLast = useCallback(() => {
    invoke<CoverChange | null>("cover_last").then(setLast, () => {
      // Not read: no undo offered, nothing else lost.
    });
  }, []);
  useEffect(readLast, [readLast]);

  const finish = useCallback(() => {
    readLast();
    setVersion((v) => v + 1);
  }, [readLast]);

  /** Writes a cover from `source`; null undoes the last change. */
  const write = useCallback(
    async (source: CoverSource | null) => {
      const undo = source === null;
      const kind = undo ? "undo" : "write";
      setSaid(null);
      // Written: « Retour à la pochette » shows the tracks' pictures.
      setOnline(false);
      setRun({ kind, progress: null, report: null, error: null });
      try {
        const report =
          source === null
            ? await invoke<TagReport>("cover_undo")
            : await invoke<TagReport | null>("cover_set", { ids, source });
        // The dialog closed: back to the pictures.
        setRun(report && { kind, progress: null, report, error: null });
        if (report && report.written > 0) {
          forgetCovers();
          onWritten();
        }
      } catch (e) {
        setRun({ kind, progress: null, report: null, error: errorText(e) });
      }
      finish();
    },
    [ids, onWritten, finish],
  );

  async function lighten() {
    setSaid(null);
    setRun({ kind: "lighten", progress: null, report: null, error: null });
    try {
      const report = await invoke<LightenReport>("cover_lighten", { ids, options: lightening });
      setRun({ kind: "lighten", progress: null, report, error: null });
      if (report.written > 0) {
        forgetCovers();
        onWritten();
      }
    } catch (e) {
      setRun({ kind: "lighten", progress: null, report: null, error: errorText(e) });
    }
    finish();
  }

  async function extract() {
    setSaid(null);
    setRun({ kind: "extract", report: null, error: null });
    try {
      const report = await invoke<ExtractReport>("cover_extract", { ids });
      setRun({ kind: "extract", report, error: null });
    } catch (e) {
      setRun({ kind: "extract", report: null, error: errorText(e) });
    }
    finish();
  }

  async function paste() {
    setSaid(null);
    try {
      const items = await navigator.clipboard.read();
      const item = items.find((i) => i.types.some((t) => t.startsWith("image/")));
      const type = item?.types.find((t) => t.startsWith("image/"));
      if (!item || !type) {
        setSaid("Le presse-papiers ne contient pas d'image.");
        return;
      }
      const bytes = new Uint8Array(await (await item.getType(type)).arrayBuffer());
      await invoke("cover_stage", bytes);
    } catch (e) {
      setSaid(e instanceof Error ? "Kanade n'a pas pu lire le presse-papiers." : errorText(e));
      return;
    }
    await write({ kind: "staged" });
  }

  // An image dropped on Kanade comes here while the window is open.
  useEffect(() => {
    coverDrop.open = true;
    return () => {
      coverDrop.open = false;
    };
  }, []);
  useTauriEvents(
    useCallback(
      () => [
        listen<TagProgress>(COVER_EVENTS.progress, (event) => {
          setRun((current) =>
            current && current.kind !== "extract"
              ? { ...current, progress: event.payload }
              : current,
          );
        }),
        listen<CoverDropped>(COVER_EVENTS.dropped, ({ payload }) => {
          if (payload.error) setSaid(errorText(payload.error));
          else void write({ kind: "staged" });
        }),
      ],
      [write],
    ),
  );

  // Focus inside, then back where it was once closed. What had it is taken
  // at the first render: a window inside (the online search) focuses itself
  // in its own effects, which run before these.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(
    () => () => {
      opener?.focus();
    },
    [opener],
  );
  // Set with what it focuses, in the same commit: the focus is never left
  // on the page in between (a key typed then would be lost), and whatever
  // sees the content sees the focus too.
  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, [run, found, view]);

  // Escape closes it, except while writing. Tab stays inside.
  // Captured: before the page's own Escape (an album's « back »), which
  // then sees it handled.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!running) onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      items[at === -1 ? 0 : (at + step + items.length) % items.length].focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [running, onClose]);

  let body;
  if (run?.error) {
    body = (
      <>
        <h2 id="cover-window-title">
          {run.kind === "extract"
            ? "Extraction impossible"
            : run.kind === "lighten"
              ? "Pochettes non allégées"
              : "Pochette non écrite"}
        </h2>
        <p className="status status-error" role="alert">
          {run.error}
        </p>
        <ReportButtons view={view} onBack={back} onClose={onClose} />
      </>
    );
  } else if (run?.kind === "extract" && run.report) {
    body = (
      <>
        <h2 id="cover-window-title">Extraction</h2>
        {extractLines(run.report).map((line) => (
          <p key={line}>{line}</p>
        ))}
        <ReportButtons view={view} onBack={back} onClose={onClose} />
      </>
    );
  } else if (run && run.kind !== "extract" && run.report) {
    const undo = run.kind === "undo";
    const report: TagReport = run.report;
    body = (
      <>
        <h2 id="cover-window-title">{coverReportTitle(report, undo, run.kind === "lighten")}</h2>
        <p role="status">{reportText(report, undo)}</p>
        {run.kind === "lighten" && run.report.written > 0 && <p>{savedText(run.report)}</p>}
        {report.refused.length > 0 && (
          <ul className="tag-refused" aria-label="Fichiers non écrits">
            {report.refused.map((r) => (
              <li key={r.id}>
                <strong>{r.name}</strong> : {refusalText(r)}
              </li>
            ))}
          </ul>
        )}
        {report.moreRefused > 0 && (
          <p className="hint">Et {count(report.moreRefused, "autre", "autres")}.</p>
        )}
        <ReportButtons
          view={view}
          onBack={back}
          onClose={onClose}
          onUndo={!undo && report.written > 0 ? () => void write(null) : null}
        />
      </>
    );
  } else if (run) {
    const progress = run.kind === "extract" ? null : run.progress;
    body = (
      <>
        <h2 id="cover-window-title">
          {run.kind === "extract"
            ? "Extraction de la pochette"
            : run.kind === "undo"
              ? "Annulation de la dernière modification"
              : run.kind === "lighten"
                ? "Allègement des pochettes"
                : "Écriture de la pochette"}
        </h2>
        <progress
          className="tag-progress"
          max={progress?.total ?? 1}
          value={progress?.done ?? 0}
          aria-label="Fichiers écrits"
        />
        <p className="hint" role="status">
          {progress
            ? `${formatNumber(progress.done)} sur ${count(progress.total, "fichier", "fichiers")}`
            : "Préparation…"}
        </p>
        {run.kind !== "extract" && (
          <div className="dialog-actions">
            <button
              type="button"
              className="btn"
              data-first
              onClick={() => {
                invoke("cover_cancel").catch(() => {
                  // Not stopped: the change goes to its end, and says so.
                });
              }}
            >
              Arrêter
            </button>
          </div>
        )}
      </>
    );
  } else if (view === "lighten") {
    body = (
      <LightenCovers
        ids={ids}
        title={title}
        options={lightening}
        onOptions={setLightening}
        onApply={() => void lighten()}
        onBack={() => {
          setView("pictures");
        }}
        onClose={onClose}
      />
    );
  } else if (online) {
    body = (
      <OnlineCovers
        ids={ids}
        title={title}
        onWrite={(source) => void write(source)}
        onBack={() => {
          setOnline(false);
        }}
        onClose={onClose}
      />
    );
  } else {
    body = (
      <Pictures
        ids={ids}
        title={title}
        found={found}
        chosen={chosen}
        onChoose={setChosen}
        said={said}
        last={last}
        onWrite={(source) => void write(source)}
        onPaste={() => void paste()}
        onOnline={() => {
          setSaid(null);
          setOnline(true);
        }}
        onExtract={() => void extract()}
        onLighten={() => {
          setSaid(null);
          setView("lighten");
        }}
        onUndo={() => void write(null)}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog cover-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cover-window-title"
      >
        {body}
      </div>
    </div>
  );
}

function ReportButtons({
  view,
  onBack,
  onClose,
  onUndo = null,
}: {
  /** Where « Retour » goes back to. */
  view: CoverView;
  onBack: () => void;
  onClose: () => void;
  onUndo?: (() => void) | null;
}) {
  return (
    <div className="dialog-actions">
      {onUndo && (
        <button type="button" className="btn" onClick={onUndo}>
          Annuler cette modification
        </button>
      )}
      <button type="button" className="btn" onClick={onBack}>
        {view === "lighten" ? "Retour à l'allègement" : "Retour à la pochette"}
      </button>
      <button type="button" className="btn btn-primary" data-first onClick={onClose}>
        Fermer
      </button>
    </div>
  );
}

interface PicturesProps {
  ids: number[];
  title: string;
  found: AlbumPictures | null;
  chosen: string | null;
  onChoose: (key: string) => void;
  said: string | null;
  last: CoverChange | null;
  onWrite: (source: CoverSource) => void;
  onPaste: () => void;
  onOnline: () => void;
  onExtract: () => void;
  onLighten: () => void;
  onUndo: () => void;
  onClose: () => void;
}

/** The pictures of the tracks, the one chosen in large, and what to do. */
function Pictures(props: PicturesProps) {
  const { ids, found } = props;
  const said = props.said && (
    <p className="status status-error" role="alert">
      {props.said}
    </p>
  );
  const heading = <h2 id="cover-window-title">Pochette · {props.title}</h2>;
  if (found === null) {
    return (
      <>
        {heading}
        {said || <p className="hint">Lecture des images…</p>}
      </>
    );
  }
  const fronts = found.pictures.filter((p) => p.front);
  // The picture chosen, else the album's cover (the front covers come
  // first), else its folder's image.
  const first = found.pictures.length > 0 ? found.pictures[0].key : null;
  const shown = props.chosen ?? first ?? (found.folder ? FOLDER_KEY : null);
  const picture = found.pictures.find((p) => p.key === shown);
  const caption = picture
    ? `${kindText(picture.kind)} · ${pictureLine(picture)} · ${tracksText(picture, found.read)}`
    : found.folder && shown === FOLDER_KEY
      ? `Image du dossier : ${found.folder.name} · ${pictureLine(found.folder)}`
      : null;
  // Already the only cover of every track: nothing to give them.
  const everywhere = picture?.front === true && fronts.length === 1 && found.without === 0;

  return (
    <>
      {heading}
      {
        <>
          <div className="cover-main">
            <figure className="cover-large">
              {shown ? (
                <PictureImage ids={ids} pictureKey={shown} size="large" alt={caption ?? ""} />
              ) : (
                <span className="cover-blank" role="img" aria-label="Aucune image" />
              )}
              {caption && <figcaption>{caption}</figcaption>}
            </figure>
            <div className="cover-side">
              <p>{summaryText(found)}</p>
              {(found.pictures.length > 0 || found.folder) && (
                <ul className="cover-pictures" aria-label="Images des pistes et du dossier">
                  {found.pictures.map((p) => (
                    <li key={p.key}>
                      <button
                        type="button"
                        aria-pressed={p.key === shown}
                        onClick={() => {
                          props.onChoose(p.key);
                        }}
                      >
                        <PictureImage ids={ids} pictureKey={p.key} size="small" alt="" />
                        <span>
                          <strong>{kindText(p.kind)}</strong> {tracksText(p, found.read)}
                          <br />
                          <span className="hint">{pictureLine(p)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                  {found.folder && (
                    <li>
                      <button
                        type="button"
                        aria-pressed={shown === FOLDER_KEY}
                        onClick={() => {
                          props.onChoose(FOLDER_KEY);
                        }}
                      >
                        <PictureImage ids={ids} pictureKey={FOLDER_KEY} size="small" alt="" />
                        <span>
                          <strong>Image du dossier</strong> {found.folder.name}
                          <br />
                          <span className="hint">{pictureLine(found.folder)}</span>
                        </span>
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>
          </div>
          <div className="settings-row cover-actions">
            <button
              type="button"
              className="btn btn-primary"
              data-first
              onClick={() => {
                props.onWrite({ kind: "file" });
              }}
            >
              Choisir une image…
            </button>
            <button type="button" className="btn" onClick={props.onPaste}>
              Coller l'image
            </button>
            <button type="button" className="btn" onClick={props.onOnline}>
              Chercher en ligne…
            </button>
            {shown && (
              <button
                type="button"
                className="btn"
                disabled={everywhere}
                title={everywhere ? "C'est déjà la pochette de toutes les pistes." : undefined}
                onClick={() => {
                  props.onWrite({ kind: "picture", key: shown });
                }}
              >
                {shown === FOLDER_KEY
                  ? "Mettre l'image du dossier dans les pistes"
                  : "Mettre cette image sur toutes les pistes"}
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={fronts.length === 0}
              onClick={props.onExtract}
            >
              Extraire en cover.jpg
            </button>
            <button
              type="button"
              className="btn"
              disabled={found.pictures.length === 0}
              onClick={props.onLighten}
            >
              Alléger les pochettes…
            </button>
            {props.last && (
              <button type="button" className="btn" onClick={props.onUndo}>
                {props.last.lightened
                  ? "Annuler le dernier allègement"
                  : "Annuler la dernière modification"}
              </button>
            )}
            <button type="button" className="btn" onClick={props.onClose}>
              Fermer
            </button>
          </div>
          <p className="hint">Tu peux aussi déposer une image sur cette fenêtre.</p>
        </>
      }
      {said}
    </>
  );
}
