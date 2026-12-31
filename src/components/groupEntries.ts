import { usePlayback } from "../lib/player";
import type { Track } from "../lib/tracks";
import { useCoverEditing } from "../lib/useCoverEditor";
import { useAnalysing } from "../lib/useLoudness";
import { useSending } from "../lib/useSend";
import { useTagEditing } from "../lib/useTagEditor";
import type { MenuEntry } from "./Menu";
import { usePhoneEntry } from "./SendToPhone";

type Entry = MenuEntry | false | null | undefined;

/** What « Plus » offers on the tracks of a page: each entry, or nothing where it is not there. */
export interface GroupEntries {
  /** « Lire ensuite », « Ajouter à la file d'attente ». */
  queue: Entry[];
  editTags: Entry;
  lookupTags: Entry;
  /** Only when some have a rating. */
  writeRatings: Entry;
  changeCover: Entry;
  lightenCovers: Entry;
  /** To a folder, to the phone. */
  send: Entry[];
  analyse: Entry;
}

/**
 * The entries of « Plus » that several pages share (KAN-170), on the tracks
 * they show, in their order. `playlists` go with them when they are sent.
 */
export function useGroupEntries(
  tracks: Track[],
  title: string,
  playlists: number[] = [],
): GroupEntries {
  const playback = usePlayback();
  const tagging = useTagEditing();
  const covers = useCoverEditing();
  const sending = useSending();
  const analysing = useAnalysing();
  const phone = usePhoneEntry(() => ({ tracks, playlists, title }), "Envoyer vers le téléphone");
  const ids = () => tracks.map((t) => t.id);
  // Greyed rather than doing nothing.
  const why = tracks.length === 0 ? "Aucun morceau." : null;
  return {
    queue: [
      playback?.builtin && {
        label: "Lire ensuite",
        icon: "playNext",
        why,
        run: () => {
          playback.playNext(ids());
        },
      },
      playback?.enqueue && {
        label: playback.builtin
          ? "Ajouter à la file d'attente"
          : `Ajouter à la file de ${playback.name}`,
        icon: "queue",
        why,
        run: () => {
          playback.play(ids(), true);
        },
      },
    ],
    editTags: tagging && {
      label: "Modifier les tags…",
      icon: "tag",
      run: () => {
        tagging.edit(tracks);
      },
    },
    lookupTags: tagging && {
      label: "Chercher les tags en ligne…",
      icon: "search",
      run: () => {
        tagging.lookup(tracks);
      },
    },
    writeRatings: tagging &&
      tracks.some((t) => t.rating > 0) && {
        label: "Écrire les notes dans les fichiers…",
        icon: "star",
        run: () => {
          tagging.rate(tracks);
        },
      },
    changeCover: covers && {
      label: "Voir et changer la pochette…",
      icon: "picture",
      run: () => {
        covers.open(tracks, title);
      },
    },
    lightenCovers: covers && {
      label: "Alléger les pochettes…",
      icon: "shrink",
      why,
      run: () => {
        covers.lighten(tracks, title);
      },
    },
    send: [
      sending && {
        label: "Envoyer vers un dossier…",
        icon: "send",
        why,
        run: () => {
          sending.open({ tracks, playlists, title });
        },
      },
      phone && { ...phone, icon: "phone", why: why ?? phone.why },
    ],
    analyse: analysing && {
      label: "Analyser le volume…",
      icon: "loudness",
      why,
      run: () => {
        analysing.open({ tracks, title });
      },
    },
  };
}
