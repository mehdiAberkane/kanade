import { describe, expect, it } from "vitest";
import {
  cardState,
  count,
  dropLines,
  errorText,
  messageOf,
  updateLine,
  watchLine,
  formatNumber,
  lastScanLine,
  onlineOnlyLine,
  progressLine,
  scanDate,
  type LastScan,
  type LibraryError,
  type LibraryView,
} from "./libraries";

const NOON_UTC = Date.UTC(2026, 10, 23, 12);

function last(fields: Partial<LastScan> = {}): LastScan {
  return {
    endedMs: NOON_UTC,
    outcome: { kind: "done" },
    added: 0,
    updated: 0,
    moved: 0,
    unchanged: 0,
    unreadable: 0,
    missing: 0,
    removed: 0,
    errors: 0,
    onlineOnly: 0,
    reread: 0,
    ...fields,
  };
}

function view(fields: Partial<LibraryView> = {}): LibraryView {
  return {
    id: 1,
    name: "Musique",
    root: String.raw`D:\Musique`,
    addedMs: 0,
    lastScan: null,
    exclusions: { folders: [], extensions: [] },
    tracks: 0,
    scan: { state: "idle" },
    watch: true,
    watcher: { state: "watching" },
    ...fields,
  };
}

/** French numbers use a narrow no-break space between thousands. */
const plain = (text: string) => text.replace(/\s/g, " ");

describe("errorText", () => {
  it.each<[LibraryError, string]>([
    [
      { code: "root_unavailable", root: "E:", message: "gone" },
      "Dossier introuvable ou injoignable : E:",
    ],
    [{ code: "not_a_folder", path: "a.mp3" }, "Ce n'est pas un dossier : a.mp3"],
    [
      { code: "too_broad", root: "C:\\" },
      "C:\\ est trop large pour une bibliothèque (tout le disque système ou tout le profil) : " +
        "choisis le dossier de ta musique.",
    ],
    [{ code: "already_added", name: "M" }, "Ce dossier est déjà la bibliothèque « M »."],
    [
      { code: "inside_library", name: "M" },
      "Ce dossier est dans la bibliothèque « M » : ses morceaux y sont déjà.",
    ],
    [
      { code: "contains_library", name: "M" },
      "Ce dossier contient la bibliothèque « M » : ses morceaux seraient comptés deux fois.",
    ],
    [
      { code: "network_root", root: String.raw`\\nas\musique` },
      String.raw`Dossier réseau : \\nas\musique. Une sauvegarde n'ajoute pas de dossier réseau : ` +
        "s'il est à toi, ajoute-le depuis la page Bibliothèques.",
    ],
    [{ code: "not_found" }, "Cette bibliothèque n'existe plus."],
    [{ code: "empty_name" }, "Une bibliothèque a besoin d'un nom."],
    [
      { code: "not_an_image" },
      "Cette image ne peut pas servir de fond : choisis une photo JPEG, PNG ou WebP.",
    ],
    [
      { code: "not_marks_file" },
      "Ce fichier ne contient pas de favoris ni de notes : choisis un fichier exporté par " +
        "Kanade, ou une sauvegarde d'Ongaku.",
    ],
    [
      { code: "not_in_library", name: "M" },
      "Ce dossier n'est pas dans la bibliothèque « M » : choisis un de ses sous-dossiers.",
    ],
    [
      { code: "file_gone", name: "a.mp3" },
      "Ce fichier n'est plus sur le disque : a.mp3. Rien n'a été lancé.",
    ],
    [
      { code: "path_too_long", name: "a.mp3" },
      "Le chemin de a.mp3 est trop long pour la plupart des lecteurs : raccourcis le nom de son dossier.",
    ],
    [
      { code: "player_not_found" },
      "Ce lecteur est introuvable : il a peut-être été désinstallé ou déplacé.",
    ],
    [
      { code: "not_a_program" },
      "Ce fichier n'est pas un programme : choisis le .exe d'un lecteur.",
    ],
    [{ code: "launch_failed", message: "refusé" }, "Le lecteur n'a pas démarré : refusé"],
    [
      { code: "invalid_tag", field: "year" },
      "Une des valeurs ne peut pas être écrite dans un tag : rien n'a été modifié.",
    ],
    [
      { code: "tags_busy" },
      "Des tags sont déjà en cours d'écriture : attends la fin, ou arrête-la.",
    ],
    [{ code: "nothing_to_undo" }, "Aucune modification des tags à annuler."],
    [{ code: "nothing_to_put_back" }, "Cette suppression ne peut plus être annulée."],
    [{ code: "playlist_not_found" }, "Cette liste de lecture, ou ce groupe, n'existe plus."],
    [
      { code: "playlist_name_taken", name: "Jazz" },
      "Le nom « Jazz » est déjà pris : choisis-en un autre.",
    ],
    [{ code: "playlist_name_empty" }, "Il faut un nom."],
    [{ code: "playlist_full", max: 100 }, "Une liste de lecture contient au plus 100 morceaux."],
    [
      { code: "not_playlist_file" },
      "Ce fichier n'est pas une liste de lecture : choisis un fichier M3U ou M3U8, ou une " +
        "sauvegarde d'Ongaku.",
    ],
    [
      { code: "not_backup_file" },
      "Ce fichier n'est pas une sauvegarde de Kanade : choisis un fichier exporté depuis " +
        "Réglages › Sauvegarde des données.",
    ],
    [
      { code: "backup_too_new", version: 2 },
      "Cette sauvegarde vient d'une version plus récente de Kanade (format 2) : " +
        "mets Kanade à jour pour l'importer.",
    ],
    [{ code: "no_backup_read" }, "Aucune sauvegarde à importer : choisis de nouveau le fichier."],
    [
      { code: "not_a_cover" },
      "Cette image ne peut pas servir de pochette : choisis une image JPEG, PNG ou WebP " +
        "de moins de 32 Mo et de 8 000 pixels de côté.",
    ],
    [
      { code: "no_folder_image" },
      "Le dossier de l'album n'a pas d'image de pochette (cover.jpg, folder.jpg…).",
    ],
    [{ code: "no_staged_cover" }, "Aucune image à utiliser : dépose-la de nouveau, ou colle-la."],
    [
      { code: "covers_busy" },
      "Des pochettes sont déjà en cours d'écriture : attends la fin, ou arrête-la.",
    ],
    [{ code: "no_cover_change" }, "Aucune modification des pochettes à annuler."],
    [{ code: "invalid_lighten" }, "Choisis une taille proposée, ou des images à retirer."],
    [{ code: "duplicates_outdated" }, "Une recherche plus récente des doublons a pris sa place."],
    [
      { code: "online_off" },
      "La recherche en ligne est désactivée : active-la dans Réglages › Recherche en ligne.",
    ],
    [
      { code: "nothing_to_search" },
      "Ces morceaux n'ont pas de titre d'album : Kanade ne sait pas quoi chercher.",
    ],
    [{ code: "unknown_edition" }, "Cette édition n'est plus en mémoire : relance la recherche."],
    [{ code: "not_handed" }, "Ces fichiers ne sont plus en mémoire : dépose-les à nouveau."],
    [
      { code: "online", error: { kind: "offline" } },
      "MusicBrainz ne répond pas : vérifie la connexion à Internet, puis réessaie.",
    ],
    [
      { code: "online", error: { kind: "timed_out" } },
      "MusicBrainz a mis trop de temps à répondre : réessaie dans un moment.",
    ],
    [
      { code: "online", error: { kind: "too_big" } },
      "La réponse de MusicBrainz était trop grande : Kanade l'a laissée de côté.",
    ],
    [
      { code: "online", error: { kind: "not_allowed" } },
      "MusicBrainz a renvoyé vers une autre adresse : Kanade ne l'a pas suivie.",
    ],
    [
      { code: "online", error: { kind: "status", code: 503 } },
      "MusicBrainz est très demandé en ce moment : réessaie dans un moment.",
    ],
    [
      { code: "online", error: { kind: "status", code: 500 } },
      "MusicBrainz a répondu par une erreur (500).",
    ],
    [
      { code: "online", error: { kind: "bad_response" } },
      "Kanade n'a pas compris la réponse de MusicBrainz.",
    ],
    [
      { code: "listenbrainz", error: { kind: "rate_limited", waitS: 1 } },
      "ListenBrainz reçoit trop de demandes : réessaie dans 1 seconde.",
    ],
    [
      { code: "listenbrainz", error: { kind: "bad_response" } },
      "Kanade n'a pas compris la réponse de ListenBrainz.",
    ],
    [
      { code: "listenbrainz_token" },
      "ListenBrainz ne connaît pas ce jeton : copie-le de nouveau depuis listenbrainz.org/settings.",
    ],
    [
      { code: "secret_not_kept", message: "denied" },
      "Le gestionnaire d'identifiants de Windows a refusé : denied",
    ],
    [{ code: "io", message: "denied" }, "Erreur de fichier : denied"],
    [{ code: "database", message: "locked" }, "Erreur de la base de Kanade : locked"],
    [
      { code: "no_phone" },
      "Aucun téléphone relié à Windows : relie-le par « Appareils mobiles », ou choisis un dossier dans Réglages › Téléphone.",
    ],
    [
      { code: "phone_away", name: "Pixel 8" },
      "« Pixel 8 » n'est plus là : relie de nouveau le téléphone, ou rebranche la carte.",
    ],
    [{ code: "unknown_phone" }, "Ce téléphone n'est plus relié à Windows."],
  ])("tells %o in French", (error, text) => {
    expect(errorText(error)).toBe(text);
  });

  it("tells an Error by its message, and the Rust side's errors in French", () => {
    expect(messageOf(new Error("Déjà pris."))).toBe("Déjà pris.");
    expect(messageOf({ code: "playlist_name_empty" })).toBe("Il faut un nom.");
  });

  it("shows what came when it is not an error of the libraries", () => {
    expect(errorText("boom")).toBe("Erreur inattendue : boom");
    expect(errorText(null)).toBe("Erreur inattendue : null");
  });
});

describe("numbers", () => {
  it("count in French, singular up to one", () => {
    expect(count(0, "morceau", "morceaux")).toBe("0 morceau");
    expect(count(1, "morceau", "morceaux")).toBe("1 morceau");
    expect(plain(count(12_480, "morceau", "morceaux"))).toBe("12 480 morceaux");
    expect(plain(formatNumber(3_210))).toBe("3 210");
  });
});

describe("cardState", () => {
  it("puts a running or waiting scan first, then offline", () => {
    const progress = { seen: 1, added: 0, updated: 0, removed: 0, errors: 0, folder: "" };
    const offline = last({ outcome: { kind: "unavailable", message: "gone" } });
    expect(cardState(view({ scan: { state: "scanning", progress }, lastScan: offline }))).toBe(
      "scanning",
    );
    expect(cardState(view({ scan: { state: "queued" }, lastScan: offline }))).toBe("queued");
    expect(cardState(view({ lastScan: offline }))).toBe("offline");
    expect(cardState(view({ lastScan: last() }))).toBe("idle");
    expect(cardState(view())).toBe("idle");
  });
});

describe("lastScanLine", () => {
  it("says when a library was never scanned", () => {
    expect(lastScanLine(null)).toBe("Pas encore scannée.");
  });

  it("sums up what a scan changed", () => {
    expect(
      plain(
        lastScanLine(
          last({ added: 1_200, updated: 2, moved: 1, missing: 1, removed: 2, errors: 3 }),
          "UTC",
        ),
      ),
    ).toBe(
      "Dernier scan le 23 nov. 2026, 12:00 : 1 200 ajoutés, 3 mis à jour, 1 introuvable, " +
        "2 retirés, 3 en erreur.",
    );
    expect(lastScanLine(last({ unchanged: 40 }), "UTC")).toBe(
      "Dernier scan le 23 nov. 2026, 12:00 : aucun changement.",
    );
    // KAN-26: the files of an older Kanade, read again once.
    expect(plain(lastScanLine(last({ reread: 12_345 }), "UTC"))).toBe(
      "Dernier scan le 23 nov. 2026, 12:00 : 12 345 relus une fois pour la qualité du son et " +
        "le compositeur.",
    );
  });

  it("tells a stopped, an offline and a failed scan", () => {
    expect(lastScanLine(last({ outcome: { kind: "cancelled" }, added: 1 }), "UTC")).toBe(
      "Scan arrêté le 23 nov. 2026, 12:00 : 1 ajouté. Le prochain scan reprendra.",
    );
    expect(
      lastScanLine(last({ outcome: { kind: "unavailable", message: "os error 3" } }), "UTC"),
    ).toBe(
      "Hors ligne depuis le 23 nov. 2026, 12:00 : disque débranché, ou dossier déplacé. " +
        "Rebranche le disque, ou change l'emplacement. Ses morceaux restent dans Kanade, grisés.",
    );
    expect(lastScanLine(last({ outcome: { kind: "failed", message: "disk full" } }), "UTC")).toBe(
      "Le scan du 23 nov. 2026, 12:00 a échoué : disk full",
    );
  });

  it("dates in French, in the given time zone", () => {
    expect(scanDate(NOON_UTC, "Europe/Paris")).toBe("23 nov. 2026, 13:00");
  });
});

describe("progressLine", () => {
  it("tells where a scan stands", () => {
    expect(
      plain(
        progressLine({ seen: 4_172, added: 1, updated: 0, removed: 2, errors: 1, folder: "D:" }),
      ),
    ).toBe("4 172 fichiers vus · 1 ajouté · 0 mis à jour · 2 retirés · 1 en erreur");
  });
});

describe("onlineOnlyLine", () => {
  it("speaks of the files kept online only, if any", () => {
    expect(onlineOnlyLine(null)).toBeNull();
    expect(onlineOnlyLine(last())).toBeNull();
    expect(onlineOnlyLine(last({ onlineOnly: 1 }))).toBe(
      "1 fichier est en ligne uniquement : non lu.",
    );
    expect(onlineOnlyLine(last({ onlineOnly: 37 }))).toBe(
      "37 fichiers sont en ligne uniquement : non lus.",
    );
  });
});

describe("dropLines", () => {
  it("names each library added, and each path refused once", () => {
    expect(
      dropLines({
        added: [
          {
            id: 1,
            name: "Jazz",
            root: "D:\\Jazz",
            addedMs: 0,
            lastScan: null,
            watch: true,
            exclusions: { folders: [], extensions: [] },
          },
        ],
        refused: [
          { path: "C:\\", error: { code: "too_broad", root: "C:\\" } },
          { path: "D:\\Musique\\Rock", error: { code: "inside_library", name: "Musique" } },
        ],
      }),
    ).toEqual([
      "Bibliothèque « Jazz » ajoutée.",
      "C:\\ est trop large pour une bibliothèque (tout le disque système ou tout le profil) : " +
        "choisis le dossier de ta musique.",
      "D:\\Musique\\Rock : Ce dossier est dans la bibliothèque « Musique » : ses morceaux y " +
        "sont déjà.",
    ]);
  });
});

describe("the watch of the folders", () => {
  it("says what an update changed, in French plurals", () => {
    expect(updateLine({ added: 12, updated: 0, removed: 0 })).toBe("12 morceaux ajoutés");
    expect(updateLine({ added: 1, updated: 1, removed: 1 })).toBe(
      "1 morceau ajouté · 1 morceau mis à jour · 1 morceau retiré",
    );
    expect(updateLine({ added: 0, updated: 2, removed: 1500 })).toMatch(
      /^2 morceaux mis à jour · 1\s500 morceaux retirés$/,
    );
  });

  it("says how a library's folder is watched", () => {
    expect(watchLine({ state: "watching" })).toMatch(/^Surveillé : /);
    expect(watchLine({ state: "off" })).toMatch(/toutes les 30 minutes\.$/);
    expect(watchLine({ state: "failed", reason: "os error 21" })).toMatch(
      /^Windows ne peut pas surveiller ce dossier \(disque débranché, ou pas prêt\) : .*réessaie/,
    );
    // Its folder is not there: nothing is wrong with the watch itself.
    expect(watchLine({ state: "failed", reason: "os error 21" }, true)).toBe(
      "La surveillance reprendra d'elle-même quand le dossier sera de retour.",
    );
  });
});
