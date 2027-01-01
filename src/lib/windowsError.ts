// What Windows answers, in words of use (KAN-190). The Rust side gives its
// message as it is, « Le périphérique n'est pas prêt. (os error 21) »: the
// page says what happened, never the number, which the user can ask for where
// it helps (WindowsSays.tsx).

/** What the usual errors of Windows mean, by their number. */
const SAID = new Map<number, string>(
  (
    [
      [[2, 3], "fichier ou dossier introuvable"],
      [[5], "accès refusé par Windows"],
      [[15, 21, 1167], "disque débranché, ou pas prêt"],
      [[19], "disque protégé en écriture"],
      [[23, 1117, 1392], "disque ou fichier abîmé"],
      [[32, 33], "fichier ouvert par un autre programme"],
      [[39, 112], "disque plein"],
      [[51, 53, 64, 67, 1231], "dossier réseau injoignable"],
      [[80, 183], "un fichier de ce nom existe déjà"],
      [[206], "chemin trop long"],
    ] as [number[], string][]
  ).flatMap(([codes, text]) => codes.map((code): [number, string] => [code, text])),
);

/** Its sentence, then its number, as Rust writes them, in a longer message or alone. */
const ERROR = /(\s*)([^():]*)\(?os error (\d+)\)?/g;

/** The numbers Windows gave its errors in `message`. */
export function windowsCodes(message: string): number[] {
  return [...message.matchAll(ERROR)].map((found) => Number(found[3]));
}

/**
 * `message` without the numbers of Windows: what each means, or Windows' own
 * sentence for one Kanade does not know.
 */
export function told(message: string): string {
  return message.replace(ERROR, (_, space: string, sentence: string, code: string) => {
    const own = sentence.trim().replace(/\.$/, "");
    return space + (SAID.get(Number(code)) ?? (own || `erreur ${code} de Windows`));
  });
}

/** Why the folder of a library does not answer, and what to do. */
export function awayText(message: string): string {
  switch (told(message)) {
    case "dossier réseau injoignable":
      return "le dossier réseau ne répond pas. Vérifie que l'autre appareil est allumé et relié.";
    case "accès refusé par Windows":
      return "Windows refuse d'ouvrir le dossier. Vérifie ses autorisations.";
    default:
      return "disque débranché, ou dossier déplacé. Rebranche le disque, ou change l'emplacement.";
  }
}
