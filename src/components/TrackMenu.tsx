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
import { Icon } from "./Icon";
import { Menu, MenuGroups, type MenuEntry, type MenuGroup } from "./Menu";
import { MIX_HINT } from "./MixButton";
import { PlaylistChooser } from "./PlaylistChooser";
import { usePhoneEntry } from "./SendToPhone";
import { useKeys } from "../lib/useKeys";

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
  const playlists = usePlaylists();
  const playback = usePlayback();
  const tagging = useTagEditing();
  const tidying = useTidying();
  const covers = useCoverEditing();
  const sending = useSending();
  const analysing = useAnalysing();
  const goTo = useGoTo();
  const binning = useBinning();
  const ids = tracks.map((t) => t.id);
  const several = tracks.length > 1;
  const title = several ? count(tracks.length, "morceau", "morceaux") : focus.title;
  const phone = usePhoneEntry(() => ({ tracks, title }));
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

  const plays: MenuGroup = queued ?? [
    playback && {
      label: playback.builtin ? "Lire" : `Lire avec ${playback.name}`,
      icon: "play",
      // Of one track, Enter plays the list from it.
      keys: several || !playback.builtin ? "Entrée" : undefined,
      run: () => {
        playback.play(ids, false);
      },
    },
    playback?.builtin && {
      label: "Lire ensuite",
      icon: "playNext",
      keys: "ctrl+enter",
      run: () => {
        playback.playNext(ids);
      },
    },
  ];
  const groups: MenuGroup[] = [
    [
      ...plays,
      playback && {
        label: "Lancer un mix",
        icon: "mix",
        hint: MIX_HINT,
        run: () => {
          const others = ids.length - 1;
          const more = others > 1 ? `${String(others)} autres` : "un autre";
          playback.mix(ids, others > 0 ? `${focus.title} et ${more}` : focus.title);
        },
      },
    ],
    [
      !queued &&
        playback?.enqueue && {
          label: playback.builtin
            ? "Ajouter à la file d'attente"
            : `Ajouter à la file de ${playback.name}`,
          icon: "queue",
          keys: "shift+enter",
          run: () => {
            playback.play(ids, true);
          },
        },
      playlists && {
        label: "Ajouter à une liste…",
        icon: "playlists",
        run: () => {
          setStatus(null);
        },
        panel: (done) => (
          <PlaylistChooser api={playlists} tracks={ids} itemRole="menuitem" onDone={done} />
        ),
      },
      onRemove && {
        label: several
          ? `Retirer les ${String(tracks.length)} morceaux de cette liste`
          : "Retirer de cette liste",
        icon: "empty",
        keys: "delete",
        run: onRemove,
      },
    ],
    // The track the menu opened on (KAN-93).
    [
      {
        label: "Aller à l'album",
        icon: "album",
        run: () => {
          goTo.open("album", focus.id);
          onGo?.();
        },
      },
      {
        label: "Aller à l'artiste",
        icon: "artist",
        run: () => {
          goTo.open("artist", focus.id);
          onGo?.();
        },
      },
    ],
    [<Marks key="marks" tracks={tracks} keys={!queued} onClose={onClose} />],
    [
      {
        label: "Tags",
        icon: "tag",
        groups: [
          [
            tagging && {
              label: several
                ? `Modifier les tags des ${String(tracks.length)} morceaux…`
                : "Modifier les tags…",
              run: () => {
                tagging.edit(tracks);
              },
            },
            tagging && {
              label: "Chercher les tags en ligne…",
              run: () => {
                tagging.lookup(tracks);
              },
            },
            tagging &&
              tracks.some((t) => t.rating > 0) && {
                label: several
                  ? "Écrire les notes dans les fichiers…"
                  : "Écrire la note dans le fichier…",
                run: () => {
                  tagging.rate(tracks);
                },
              },
          ],
          [
            tagging && { label: "Historique des tags…", run: tagging.history },
            tagging?.last && {
              label: "Annuler la dernière modification des tags",
              run: tagging.undo,
            },
          ],
        ],
      },
      {
        label: "Pochette",
        icon: "picture",
        groups: [
          [
            covers && {
              label: "Voir et changer la pochette…",
              run: () => {
                covers.open(tracks, title);
              },
            },
            covers && {
              label: "Alléger les pochettes…",
              run: () => {
                covers.lighten(tracks, title);
              },
            },
          ],
        ],
      },
      {
        label: "Fichier",
        icon: "file",
        groups: [
          [
            {
              label: "Afficher dans l'Explorateur",
              stays: true,
              // The Rust side finds the file by its id and opens the Explorer.
              run: () => void attempt(() => invoke("track_reveal", { id: focus.id })),
            },
            playback && {
              label: "Ouvrir avec…",
              run: () => {
                playback.openWith(focus.id);
              },
            },
            playback?.builtin &&
              playback.other !== null && {
                label: `Lire avec ${playback.other}`,
                run: () => {
                  playback.playWith(ids);
                },
              },
            {
              label: several ? `Copier les ${String(tracks.length)} chemins` : "Copier le chemin",
              stays: true,
              run: () =>
                void attempt(
                  () => navigator.clipboard.writeText(tracks.map((t) => t.path).join("\r\n")),
                  (e) => `Impossible de copier : ${String(e)}`,
                ),
            },
          ],
          [
            tidying && {
              label: several
                ? `Ranger les fichiers des ${String(tracks.length)} morceaux…`
                : "Ranger le fichier…",
              run: () => {
                tidying.tidy(tracks);
              },
            },
            analysing && {
              label: "Analyser le volume…",
              run: () => {
                analysing.open({ tracks, title });
              },
            },
            folder !== null && {
              label: `Exclure le dossier « ${folderName(folder)} »…`,
              stays: true,
              run: () => {
                setStatus(null);
                setExcluding(true);
              },
            },
          ],
          [
            tidying?.last && { label: "Annuler le dernier rangement", run: tidying.undo },
            binning?.last && {
              label: "Annuler la dernière mise à la corbeille",
              run: binning.undo,
            },
          ],
        ],
      },
      {
        label: "Envoyer",
        icon: "send",
        groups: [
          [
            sending && {
              label: "Vers un dossier…",
              run: () => {
                sending.open({ tracks, playlists: [], title });
              },
            },
            phone,
          ],
        ],
      },
    ],
    [
      binning &&
        withFile(tracks).length > 0 && {
          label: several
            ? `Mettre les ${String(tracks.length)} morceaux à la corbeille…`
            : "Mettre à la corbeille…",
          icon: "trash",
          danger: true,
          // In a playlist by hand or the queue, it takes them out of it.
          keys: onRemove || queued ? undefined : "delete",
          run: () => {
            binning.open(tracks);
          },
        },
    ],
  ];

  return (
    <Menu x={x} y={y} label="Actions sur les morceaux" onClose={onClose}>
      <MenuGroups groups={groups} />
      {status && (
        <p className="status status-error" role="alert">
          {status}
        </p>
      )}
    </Menu>
  );
}

/**
 * The heart and the stars of the tracks, on one row (KAN-32).
 * @param keys the list's keys do the same where the menu was opened
 */
function Marks({ tracks, keys, onClose }: { tracks: Track[]; keys: boolean; onClose: () => void }) {
  const mark = useMarks();
  const ids = tracks.map((t) => t.id);
  const favorites = tracks.filter((t) => t.favorite).length;
  const all = favorites === tracks.length;
  /** The rating they all have, if they have the same. */
  const [{ rating: first }] = tracks;
  const rating = tracks.every((t) => t.rating === first) ? first : null;
  const { hint } = useKeys();
  const words = all ? "Retirer des favoris" : "Ajouter aux favoris";
  return (
    <div className="menu-along" role="none">
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={all ? true : favorites > 0 ? "mixed" : false}
        className="menu-entry"
        title={keys ? hint(words, "favorite") : words}
        onClick={() => {
          mark(ids, { favorite: !all });
          onClose();
        }}
      >
        <Icon name="heart" size={16} filled={all} />
        <span className="menu-label">Favori</span>
      </button>
      {/* A star clicked again, when they all have it, takes the rating away. */}
      <div className="menu-stars" role="group" aria-label="Note">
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
            <Icon name="star" filled={rating !== null && rating >= n} />
          </button>
        ))}
      </div>
      {keys && <kbd aria-hidden="true">0 à 5</kbd>}
    </div>
  );
}
