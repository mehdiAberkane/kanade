// The sections of the Réglages page (KAN-178), in seven groups: what its
// summary lists, what its search looks through, and where a link
// « Réglages › Lecture » leads. Pure; SettingsPage draws each of them.
import { searchText, searchWords } from "./search";

interface SettingsSection {
  id: string;
  /** The title of the section, as it heads it. */
  title: string;
  /** What it may also be looked for by: searched, never shown. */
  words: string;
}

interface SettingsGroup {
  id: string;
  title: string;
  /** Its sections are as long as a page each: shown one at a time (KAN-171). */
  apart?: true;
  sections: readonly SettingsSection[];
}

export const SETTINGS_GROUPS = [
  {
    id: "appearance",
    title: "Apparence",
    apart: true,
    sections: [
      {
        id: "theme",
        title: "Thème",
        words:
          "apparence clair sombre palette couleur principale police fond d'écran image néon Mica transparence coins ondes pochette teinte",
      },
      {
        id: "layout",
        title: "Disposition",
        words:
          "apparence médiathèque platine modules mur de pochettes classique colonnes place des blocs lecteur menu densité",
      },
      {
        id: "comfort",
        title: "Confort",
        words:
          "apparence taille du texte zoom lisibilité contraste élevé réduire les animations accessibilité",
      },
    ],
  },
  {
    id: "libraries",
    title: "Bibliothèque et listes",
    sections: [
      { id: "scan", title: "Bibliothèques", words: "scanner scan au lancement dossiers suivis" },
      {
        id: "playlists",
        title: "Listes de lecture",
        words: "dossier M3U M3U8 fichiers foobar2000 VLC autre lecteur",
      },
      {
        id: "in-place",
        title: "Réglés sur place",
        words:
          "page d'ouverture accueil démarrage lancement ignorer articles the le la les trier tri colonnes artistes invités feat ft featuring taille listes automatiques",
      },
    ],
  },
  {
    id: "sound",
    title: "Lecture et son",
    sections: [
      {
        id: "player",
        title: "Lecture",
        words: "lecteur intégré Windows VLC programme lire avec ouvrir double clic",
      },
      {
        id: "follow",
        title: "Morceau en cours",
        words: "suivre liste défiler",
      },
      { id: "previous", title: "Bouton « Précédent »", words: "début morceau d'avant" },
      { id: "endless", title: "File sans fin", words: "continuer mix dans le même esprit" },
      { id: "crossfade", title: "Fondu enchaîné", words: "crossfade transition blanc secondes" },
      {
        id: "leveling",
        title: "Volume égalisé",
        words: "ReplayGain gain préamplification album niveau",
      },
      {
        id: "equalizer",
        title: "Égaliseur",
        words: "equalizer basses aigus bandes fréquences préréglage",
      },
    ],
  },
  {
    id: "keyboard",
    title: "Clavier",
    sections: [
      {
        id: "keys",
        title: "Raccourcis clavier",
        words: "touches globaux Winamp F1 espace",
      },
    ],
  },
  {
    id: "sending",
    title: "Téléphone et envoi",
    sections: [
      {
        id: "phone",
        title: "Téléphone",
        words: "envoyer Android Appareils mobiles carte SD dossier modèle noms",
      },
    ],
  },
  {
    id: "network",
    title: "En ligne",
    sections: [
      {
        id: "online",
        title: "Recherche en ligne",
        words: "internet MusicBrainz Cover Art Archive tags pochettes",
      },
      {
        id: "listenbrainz",
        title: "Envoi des écoutes à ListenBrainz",
        words: "compte jeton scrobble internet",
      },
    ],
  },
  {
    id: "data",
    title: "Données et mises à jour",
    sections: [
      {
        id: "updates",
        title: "Mises à jour",
        words: "version installer vérifier nouveautés",
      },
      {
        id: "backup",
        title: "Sauvegarde des données",
        words: "exporter importer fichier JSON autre PC",
      },
      {
        id: "marks",
        title: "Favoris, notes et écoutes",
        words: "exporter importer étoiles Ongaku écrire dans les fichiers",
      },
    ],
  },
] as const satisfies readonly SettingsGroup[];

type Group = (typeof SETTINGS_GROUPS)[number];
export type SectionId = Group["sections"][number]["id"];
/** A group of the page, from its top, or one of its sections. */
export type SettingsPlace = Group["id"] | SectionId;

const all = SETTINGS_GROUPS.flatMap((group): SettingsSection[] => [...group.sections]);

/** The group a place of the page is in: the first without one. */
export function groupAt(place: string | undefined): Group {
  return (
    SETTINGS_GROUPS.find(
      ({ id, sections }) => id === place || sections.some((section) => section.id === place),
    ) ?? SETTINGS_GROUPS[0]
  );
}

/** The sections a place shows: those of its group, or one of them alone. */
export function sectionsAt(place: string | undefined): readonly SettingsSection[] {
  const { sections, ...group }: SettingsGroup = groupAt(place);
  if (!group.apart) return sections;
  return [sections.find(({ id }) => id === place) ?? sections[0]];
}

/** What a search leaves of the groups: sections with each word, at the start of one of theirs. */
export function searchSettings(query: string): { group: Group; sections: SettingsSection[] }[] {
  const wanted = searchWords(query);
  return SETTINGS_GROUPS.map((group) => ({
    group,
    sections: [...group.sections].filter(({ title, words }) => {
      const text = ` ${searchText(`${title} ${words}`)}`;
      return wanted.every((word) => text.includes(` ${word}`));
    }),
  })).filter(({ sections }) => sections.length > 0);
}

/** « Réglages › Lecture », as a text names one of the sections. */
const NAMED = new RegExp(`(Réglages › (?:${all.map(({ title }) => title).join("|")}))`);

/** A text cut at the sections it names: each piece, and the section when it is one's name. */
export function cutAtSettings(text: string): { text: string; section?: SectionId }[] {
  return text
    .split(NAMED)
    .filter(Boolean)
    .map((piece) => {
      const named = all.find(({ title }) => piece === `Réglages › ${title}`);
      return named ? { text: piece, section: named.id as SectionId } : { text: piece };
    });
}
