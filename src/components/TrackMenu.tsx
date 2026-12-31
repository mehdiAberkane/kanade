import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { folderName, folderUnder } from "../lib/exclusions";
import { count, errorText } from "../lib/libraries";
import { MAX_RATING, ratingText, useMarks } from "../lib/marks";
import { usePlayback } from "../lib/player";
import { useGoTo } from "../lib/reveal";
import type { Track } from "../lib/tracks";
import { useBinning, withFile } from "../lib/useBinning";
import { useCoverEditing } from "../lib/useCoverEditor";
import { useAnalysing } from "../lib/useLoudness";
import { useSending } from "../lib/useSend";
import { usePlaylists } from "../lib/usePlaylists";
import { useTagEditing } from "../lib/useTagEditor";
import { useTidying } from "../lib/useTidy";
import { Confirm } from "./Dialog";
import { Menu, MenuEntries, type MenuEntry } from "./Menu";
import { MIX_HINT } from "./MixButton";
import { PlaylistChooser } from "./PlaylistChooser";
import { SendToPhoneItem } from "./SendToPhone";

interface Props {
  x: number;
  y: number;
  /** The tracks selected as the menu opened, in the list's order. */
  tracks: Track[];
  /** The track the menu opened on. */
  focus: Track;
  /** The folder of its library, when known: to leave a sub-folder out. */
  root?: string;
  /** In a playlist (KAN-31): takes the tracks out of it. */
  onRemove?: () => void;
  /** On rows of the player's queue (KAN-175): what is done to them there, instead of playing them. */
  queued?: MenuEntry[];
  /** Once it goes to a page. */
  onGo?: () => void;
  onClose: () => void;
}

/** The right-click menu of the tracks of a list, or of the player's queue. */
export function TrackMenu({ x, y, tracks, focus, root, onRemove, queued, onGo, onClose }: Props) {
  const [status, setStatus] = useState<string | null>(null);
  /** Asking before the focused track's folder is left out (KAN-43). */
  const [excluding, setExcluding] = useState(false);
  /** Choosing the playlist to add them to (KAN-31). */
  const [adding, setAdding] = useState(false);
  const playlists = usePlaylists();
  const mark = useMarks();
  const playback = usePlayback();
  const tagging = useTagEditing();
  const tidying = useTidying();
  const covers = useCoverEditing();
  const sending = useSending();
  const analysing = useAnalysing();
  const goTo = useGoTo();
  const binning = useBinning();
  const ids = tracks.map((t) => t.id);
  const allFavorite = tracks.every((t) => t.favorite);
  const several = tracks.length > 1 ? `les ${tracks.length} morceaux ` : "";
  /** The rating they all have, if they have the same. */
  const rating = tracks.every((t) => t.rating === focus.rating) ? focus.rating : null;
  // The library's own folder cannot be left out: only one under it.
  const folder = root === undefined ? null : folderUnder(focus.path, root);

  /** Runs `action`; the menu closes once it went through. */
  async function attempt(action: () => Promise<unknown>, failure = errorText) {
    try {
      await action();
      onClose();
    } catch (e) {
      setStatus(failure(e));
    }
  }

  if (excluding && folder !== null) {
    return (
      <Confirm
        title={`Exclure le dossier « ${folderName(folder)} » ?`}
        action="Exclure"
        destroys
        // The Rust side finds the folder by the track's id. Refused: said in
        // the menu, back.
        onConfirm={() => {
          void attempt(() => invoke("track_exclude_folder", { id: focus.id })).then(() => {
            setExcluding(false);
          });
        }}
        onCancel={onClose}
      >
        <p>Ses morceaux disparaissent de la liste, sans qu'aucun fichier soit touché.</p>
        <p className="hint">L'exclusion se retire dans la fiche de la bibliothèque.</p>
      </Confirm>
    );
  }
  return (
    <Menu
      x={x}
      y={y}
      label="Actions sur les morceaux"
      step={adding ? "lists" : "actions"}
      onClose={onClose}
    >
      {adding && playlists ? (
        <PlaylistChooser api={playlists} tracks={ids} itemRole="menuitem" onDone={onClose} />
      ) : (
        <>
          {queued && <MenuEntries entries={queued} onClose={onClose} />}
          {!queued && playback?.builtin && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  playback.play(ids, false);
                  onClose();
                }}
              >
                Lire
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  playback.playNext(ids);
                  onClose();
                }}
              >
                Lire ensuite
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  playback.play(ids, true);
                  onClose();
                }}
              >
                Ajouter à la file d'attente
              </button>
              {playback.other && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    playback.playWith(ids);
                    onClose();
                  }}
                >
                  Lire avec {playback.other}
                </button>
              )}
            </>
          )}
          {!queued && playback && !playback.builtin && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  playback.play(ids, false);
                  onClose();
                }}
              >
                Lire avec {playback.name}
              </button>
              {playback.enqueue && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    playback.play(ids, true);
                    onClose();
                  }}
                >
                  Ajouter à la file de {playback.name}
                </button>
              )}
            </>
          )}
          {playback && (
            <button
              type="button"
              role="menuitem"
              title={MIX_HINT}
              onClick={() => {
                const others = ids.length - 1;
                const more = others > 1 ? `${String(others)} autres` : "un autre";
                playback.mix(ids, others > 0 ? `${focus.title} et ${more}` : focus.title);
                onClose();
              }}
            >
              Lancer un mix
            </button>
          )}
          {playlists && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setStatus(null);
                setAdding(true);
              }}
            >
              Ajouter à une liste…
            </button>
          )}
          {/* The track the menu opened on (KAN-93). */}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              goTo.open("album", focus.id);
              onGo?.();
              onClose();
            }}
          >
            Aller à l'album
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              goTo.open("artist", focus.id);
              onGo?.();
              onClose();
            }}
          >
            Aller à l'artiste
          </button>
          {onRemove && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRemove();
                onClose();
              }}
            >
              {tracks.length > 1
                ? `Retirer les ${tracks.length} morceaux de cette liste`
                : "Retirer de cette liste"}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              mark(ids, { favorite: !allFavorite });
              onClose();
            }}
          >
            {allFavorite ? `Retirer ${several}des favoris` : `Ajouter ${several}aux favoris`}
          </button>
          {/* A star clicked again, when they all have it, takes the rating away. */}
          <div className="menu-stars" role="group" aria-label="Note">
            <span className="menu-stars-label" aria-hidden="true">
              Note
            </span>
            {Array.from({ length: MAX_RATING }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                role="menuitemradio"
                aria-checked={rating === n}
                aria-label={ratingText(n)}
                className={rating !== null && rating >= n ? "on" : undefined}
                onClick={() => {
                  mark(ids, { rating: rating === n ? 0 : n });
                  onClose();
                }}
              >
                ★
              </button>
            ))}
          </div>
          {tagging && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                tagging.edit(tracks);
                onClose();
              }}
            >
              {tracks.length > 1
                ? `Modifier les tags des ${tracks.length} morceaux…`
                : "Modifier les tags…"}
            </button>
          )}
          {tagging && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                tagging.lookup(tracks);
                onClose();
              }}
            >
              Chercher les tags en ligne…
            </button>
          )}
          {tagging && tracks.some((t) => t.rating > 0) && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                tagging.rate(tracks);
                onClose();
              }}
            >
              {tracks.length > 1
                ? "Écrire les notes dans les fichiers…"
                : "Écrire la note dans le fichier…"}
            </button>
          )}
          {tagging?.last && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                tagging.undo();
                onClose();
              }}
            >
              Annuler la dernière modification des tags
            </button>
          )}
          {tagging && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                tagging.history();
                onClose();
              }}
            >
              Historique des tags…
            </button>
          )}
          {covers && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                covers.open(
                  tracks,
                  tracks.length > 1 ? count(tracks.length, "morceau", "morceaux") : focus.title,
                );
                onClose();
              }}
            >
              Pochette…
            </button>
          )}
          {covers && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                covers.lighten(
                  tracks,
                  tracks.length > 1 ? count(tracks.length, "morceau", "morceaux") : focus.title,
                );
                onClose();
              }}
            >
              Alléger les pochettes…
            </button>
          )}
          {sending && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                sending.open({
                  tracks,
                  playlists: [],
                  title:
                    tracks.length > 1 ? count(tracks.length, "morceau", "morceaux") : focus.title,
                });
                onClose();
              }}
            >
              Envoyer vers un dossier…
            </button>
          )}
          <SendToPhoneItem
            target={() => ({
              tracks,
              title: tracks.length > 1 ? count(tracks.length, "morceau", "morceaux") : focus.title,
            })}
            onSent={onClose}
          />
          {analysing && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                analysing.open({
                  tracks,
                  title:
                    tracks.length > 1 ? count(tracks.length, "morceau", "morceaux") : focus.title,
                });
                onClose();
              }}
            >
              Analyser le volume…
            </button>
          )}
          {tidying && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                tidying.tidy(tracks);
                onClose();
              }}
            >
              {tracks.length > 1
                ? `Ranger les fichiers des ${tracks.length} morceaux…`
                : "Ranger le fichier…"}
            </button>
          )}
          {tidying?.last && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                tidying.undo();
                onClose();
              }}
            >
              Annuler le dernier rangement
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            // The Rust side finds the file by its id and opens the Explorer.
            onClick={() => void attempt(() => invoke("track_reveal", { id: focus.id }))}
          >
            Afficher dans l'Explorateur
          </button>
          {playback && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                playback.openWith(focus.id);
                onClose();
              }}
            >
              Ouvrir avec…
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() =>
              void attempt(
                () => navigator.clipboard.writeText(tracks.map((t) => t.path).join("\r\n")),
                (e) => `Impossible de copier : ${String(e)}`,
              )
            }
          >
            {tracks.length > 1 ? `Copier les ${tracks.length} chemins` : "Copier le chemin"}
          </button>
          {folder !== null && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setStatus(null);
                setExcluding(true);
              }}
            >
              Exclure le dossier « {folderName(folder)} »…
            </button>
          )}
          {binning && withFile(tracks).length > 0 && (
            <button
              type="button"
              role="menuitem"
              className="danger"
              onClick={() => {
                binning.open(tracks);
                onClose();
              }}
            >
              {tracks.length > 1
                ? `Mettre les ${tracks.length} morceaux à la corbeille…`
                : "Mettre à la corbeille…"}
            </button>
          )}
          {binning?.last && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                binning.undo();
                onClose();
              }}
            >
              Annuler la dernière mise à la corbeille
            </button>
          )}
        </>
      )}
      {status && (
        <p className="status status-error" role="alert">
          {status}
        </p>
      )}
    </Menu>
  );
}
