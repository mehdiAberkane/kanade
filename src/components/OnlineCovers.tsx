import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  kindText,
  onlineImageText,
  pictureLine,
  type CoverSource,
  type OnlineImage,
  type PickedImage,
} from "../lib/coverEdit";
import { toBlob } from "../lib/covers";
import { errorText, isLibraryError } from "../lib/libraries";
import {
  coversText,
  editionFacts,
  ONLINE_EXPLANATION,
  turnOnlineOn,
  type EditionSummary,
} from "../lib/online";
import { SettingsLinks } from "./SettingsLinks";

interface Props {
  ids: number[];
  /** What the tracks are: the album's title, or « 3 morceaux ». */
  title: string;
  /** Writes the image picked into the tracks. */
  onWrite: (source: CoverSource) => void;
  onBack: () => void;
  /** Closes the whole window: a link leads to Réglages. */
  onClose: () => void;
}

type Phase =
  | { kind: "searching" }
  | { kind: "off" }
  | { kind: "failed"; error: string }
  | { kind: "found"; editions: EditionSummary[] };

/** The images of an edition: being listed, listed, or not. */
type Listing =
  | { release: string; images: null; error: null }
  | { release: string; images: OnlineImage[]; error: null }
  | { release: string; images: null; error: string };

/** The image picked: being downloaded, downloaded, or not. */
interface Pick {
  release: string;
  image: OnlineImage;
  info: PickedImage | null;
  error: string | null;
}

/** « Livret · page 3 · 1 200 × 1 200 px · 245 Ko »: its size once downloaded. */
function captionOf(pick: Pick): string {
  const text = onlineImageText(pick.image);
  return pick.info ? `${text} · ${pictureLine(pick.info)}` : text;
}

/** Images asked of Cover Art Archive at once: a page of thumbnails, not a flood. */
const AT_ONCE = 4;
let asking = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(task: () => Promise<T>): Promise<T> {
  if (asking >= AT_ONCE) {
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
    });
  }
  asking += 1;
  try {
    return await task();
  } finally {
    asking -= 1;
    waiting.shift()?.();
  }
}

/** An image of an edition, made anew as a JPEG by the Rust side. */
function OnlineView({
  release,
  image,
  size,
  alt,
}: {
  release: string;
  image: string;
  size: "small" | "large";
  alt: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let live = true;
    setUrl(null);
    inTurn(() =>
      invoke<ArrayBuffer | number[]>("cover_online_view", { release, image, size }),
    ).then(
      (bytes) => {
        const blob = toBlob(bytes);
        made = blob && URL.createObjectURL(blob);
        if (live) setUrl(made);
      },
      () => {
        // Not downloaded: the empty frame stays.
      },
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [release, image, size]);
  return url ? (
    <img src={url} alt={alt} />
  ) : (
    <span className="cover-blank" role="img" aria-label={alt} />
  );
}

/**
 * « Chercher en ligne… » of the cover window (KAN-69): the editions of the
 * album that Cover Art Archive has images of, found through MusicBrainz once
 * the setting is on (the Rust side refuses otherwise, and the panel then
 * says what would be sent); the images of the one chosen; the one picked in
 * large, then written into the tracks.
 */
export function OnlineCovers({ ids, title, onWrite, onBack, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: "searching" });
  const box = useRef<HTMLDivElement>(null);

  // An answer once the panel is gone changes nothing: React drops it.
  const search = useCallback(async () => {
    setPhase({ kind: "searching" });
    try {
      const editions = await invoke<EditionSummary[]>("cover_online_search", { ids });
      setPhase({ kind: "found", editions });
    } catch (e) {
      const off = isLibraryError(e) && e.code === "online_off";
      setPhase(off ? { kind: "off" } : { kind: "failed", error: errorText(e) });
    }
  }, [ids]);

  // The Rust side says first whether the search is on: nothing leaves the
  // PC before.
  useEffect(() => {
    void search();
  }, [search]);

  // Set with what it focuses, in the same commit: the focus is never left
  // on the page in between (a key typed then would be lost), and whatever
  // sees the content sees the focus too.
  useLayoutEffect(() => {
    box.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, [phase.kind]);

  async function turnOn() {
    try {
      await turnOnlineOn();
    } catch (e) {
      setPhase({ kind: "failed", error: errorText(e) });
      return;
    }
    await search();
  }

  const backButton = (first: boolean) => (
    <button type="button" className="btn" data-first={first ? true : undefined} onClick={onBack}>
      Retour
    </button>
  );
  let body;
  switch (phase.kind) {
    case "searching":
      body = (
        <>
          <p role="status">Recherche des éditions sur MusicBrainz…</p>
          <p className="hint">
            Une question par seconde, comme MusicBrainz le demande : quelques secondes.
          </p>
          <div className="dialog-actions">{backButton(true)}</div>
        </>
      );
      break;
    case "off":
      body = (
        <>
          <p>La recherche en ligne est désactivée. Avant de l'activer :</p>
          <p className="hint">{ONLINE_EXPLANATION}</p>
          <p className="hint">
            <SettingsLinks onGo={onClose}>
              Elle se désactive dans Réglages › Recherche en ligne.
            </SettingsLinks>
          </p>
          <div className="dialog-actions">
            {backButton(false)}
            <button
              type="button"
              className="btn btn-primary"
              data-first
              onClick={() => void turnOn()}
            >
              Activer et chercher
            </button>
          </div>
        </>
      );
      break;
    case "failed":
      body = (
        <>
          <p className="status status-error" role="alert">
            {phase.error}
          </p>
          <div className="dialog-actions">
            {backButton(false)}
            <button
              type="button"
              className="btn btn-primary"
              data-first
              onClick={() => void search()}
            >
              Réessayer
            </button>
          </div>
        </>
      );
      break;
    case "found":
      body =
        phase.editions.length === 0 ? (
          <>
            <p role="status">
              Cover Art Archive n'a d'image d'aucune édition que MusicBrainz connaît de cet album.
              Vérifie son titre et son artiste dans « Modifier les tags… », puis réessaie.
            </p>
            <div className="dialog-actions">{backButton(true)}</div>
          </>
        ) : (
          <Editions editions={phase.editions} onWrite={onWrite} back={backButton(false)} />
        );
      break;
  }

  return (
    <div ref={box} className="online-covers">
      <h2 id="cover-window-title">Pochette en ligne · {title}</h2>
      {body}
    </div>
  );
}

/** The editions, the images of the one chosen, and the one picked in large. */
function Editions({
  editions,
  onWrite,
  back,
}: {
  editions: EditionSummary[];
  onWrite: Props["onWrite"];
  back: ReactNode;
}) {
  const [at, setAt] = useState(0);
  const edition = editions[at];
  const release = edition.id;
  const [listing, setListing] = useState<Listing | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  /** The last image asked for: an answer for another comes too late. */
  const latest = useRef(0);

  const choose = useCallback((edition: string, image: OnlineImage) => {
    latest.current += 1;
    const asked = latest.current;
    setPick({ release: edition, image, info: null, error: null });
    invoke<PickedImage>("cover_online_pick", { release: edition, image: image.id }).then(
      (info) => {
        if (latest.current === asked) setPick({ release: edition, image, info, error: null });
      },
      (e: unknown) => {
        if (latest.current === asked) {
          setPick({ release: edition, image, info: null, error: errorText(e) });
        }
      },
    );
  }, []);

  useEffect(() => {
    let live = true;
    latest.current += 1;
    setListing({ release, images: null, error: null });
    setPick(null);
    invoke<OnlineImage[]>("cover_online_images", { release }).then(
      (images) => {
        if (!live) return;
        setListing({ release, images, error: null });
        // The front cover first: picked at once.
        if (images.length > 0) choose(release, images[0]);
      },
      (e: unknown) => {
        if (live) setListing({ release, images: null, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [release, choose]);

  // What the last edition gave, until the effect asks for this one's.
  const shown = listing?.release === release ? listing : null;
  const images = shown?.images ?? null;
  const error = shown?.error ?? null;
  const picked = pick?.release === release ? pick : null;
  const ready = picked?.info ? picked : null;

  return (
    <>
      <label className="online-covers-edition">
        Édition
        <select
          value={at}
          data-first
          onChange={(event) => {
            setAt(Number(event.target.value));
          }}
        >
          {editions.map((e, i) => (
            <option key={e.id} value={i}>
              {[e.title || "Sans titre", editionFacts(e), coversText(e)].join(" · ")}
            </option>
          ))}
        </select>
      </label>
      <div className="cover-main">
        <figure className="cover-large">
          {picked ? (
            <>
              <OnlineView
                release={picked.release}
                image={picked.image.id}
                size={picked.info ? "large" : "small"}
                alt={captionOf(picked)}
              />
              <figcaption>{captionOf(picked)}</figcaption>
            </>
          ) : (
            <span className="cover-blank" role="img" aria-label="Aucune image" />
          )}
        </figure>
        <div className="cover-side">
          <p>
            {edition.title || "Sans titre"}
            {edition.artist && ` — ${edition.artist}`} : {coversText(edition)} sur Cover Art
            Archive.
          </p>
          {error && (
            <p className="status status-error" role="alert">
              {error}
            </p>
          )}
          {images === null && error === null && <p className="hint">Liste des images…</p>}
          {images && images.length === 0 && (
            <p className="hint">Cover Art Archive n'a plus d'image de cette édition.</p>
          )}
          {images && images.length > 0 && (
            <ul className="cover-pictures" aria-label="Images de l'édition">
              {images.map((image) => (
                <li key={image.id}>
                  <button
                    type="button"
                    aria-pressed={picked?.image.id === image.id}
                    onClick={() => {
                      choose(release, image);
                    }}
                  >
                    <OnlineView release={release} image={image.id} size="small" alt="" />
                    <span>
                      <strong>{kindText(image.kind)}</strong>
                      {image.comment && (
                        <>
                          <br />
                          <span className="hint">{image.comment}</span>
                        </>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {picked?.error && (
            <p className="status status-error" role="alert">
              {picked.error}
            </p>
          )}
          {picked && picked.info === null && picked.error === null && (
            <p className="hint" role="status">
              Téléchargement de l'image…
            </p>
          )}
        </div>
      </div>
      <div className="settings-row cover-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!ready}
          onClick={
            ready
              ? () => {
                  onWrite({ kind: "online", release: ready.release, image: ready.image.id });
                }
              : undefined
          }
        >
          Mettre cette image sur toutes les pistes
        </button>
        {back}
      </div>
      <p className="hint">
        Images de Cover Art Archive (coverartarchive.org), gardées par Internet Archive : Kanade les
        refait en JPEG avant de les montrer ou de les écrire.
      </p>
    </>
  );
}
