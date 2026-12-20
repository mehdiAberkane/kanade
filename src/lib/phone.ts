// Sending to the phone in one click (KAN-61): the phone Windows shows
// through « Appareils mobiles » (a synced folder, as OneDrive is), or a
// folder chosen in its place. Rust finds it, keeps the setting and follows
// each file sent until it reaches the phone; the interface names a phone
// by the name Rust listed, never by a path (KAN-23).

/** Where a sending goes now: shown, never sent back. */
export type Place =
  | { kind: "phone"; name: string; here: boolean; chosen: boolean }
  | { kind: "folder"; folder: string; here: boolean };

/** The files sent to the phone, as Windows says they stand. */
export interface Following {
  sent: number;
  /** On the phone, freed on the PC or not. */
  arrived: number;
  /** Their place on the PC freed. */
  freed: number;
  /** Gone before reaching the phone, or not there after a week. */
  lost: number;
}

export interface PhoneState {
  /** The phones Windows shows, by name. */
  phones: string[];
  to: Place | null;
  template: string;
  templates: string[];
  playlists: boolean;
  following: Following;
}

export const PHONE_EVENTS = {
  progress: "phone-progress",
  following: "phone-following",
} as const;

/** The names on the phone by default: those the files have on the PC. */
export const PHONE_TEMPLATE = "{nom du fichier}";

/** What the template list says of a template. */
export function templateLabel(template: string): string {
  return template === PHONE_TEMPLATE ? "Nom du fichier du PC, tout dans Musique" : template;
}

/** The name of where the music goes: the phone, or the folder chosen. */
export function placeName(place: Place): string {
  return place.kind === "phone" ? place.name : place.folder;
}

/** Why nothing can be sent now, or null: what a greyed entry says. */
export function awayReason(state: PhoneState | null): string | null {
  if (!state) return "Recherche du téléphone…";
  const to = state.to;
  if (!to) {
    return "Aucun téléphone relié à Windows : relie-le par « Appareils mobiles », ou choisis un dossier dans Réglages › Téléphone.";
  }
  if (to.here) return null;
  return to.kind === "phone"
    ? `« ${to.name} » n'est pas relié à Windows en ce moment.`
    : `Le dossier « ${to.folder} » n'est pas là : rebranche la carte ou le disque.`;
}

function plural(n: number, word: string): string {
  return n > 1 ? `${word}s` : word;
}

/** What has reached the phone, or null when nothing is followed. */
export function followingLine(following: Following): string | null {
  const { sent, arrived, freed, lost } = following;
  if (sent === 0) return null;
  const on =
    arrived === sent
      ? sent > 1
        ? `Les ${String(sent)} fichiers envoyés sont sur le téléphone`
        : "Le fichier envoyé est sur le téléphone"
      : `${String(arrived)} sur ${String(sent)} arrivés sur le téléphone`;
  const parts = [on];
  if (freed > 0 && freed < arrived)
    parts.push(`${String(freed)} ${plural(freed, "libéré")} sur le PC`);
  else if (freed > 0) parts.push(freed > 1 ? "libérés sur le PC" : "libéré sur le PC");
  if (lost > 0) parts.push(`${String(lost)} jamais ${plural(lost, "arrivé")}`);
  const waiting = sent - arrived - lost;
  return `${parts.join(", ")}.${waiting > 0 ? " Windows les passe quand le téléphone est joignable." : ""}`;
}
