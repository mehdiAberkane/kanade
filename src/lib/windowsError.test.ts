import { describe, expect, it } from "vitest";
import { noticeText } from "./audio";
import { databaseMessage } from "./database";
import { trashLines } from "./duplicates";
import { errorText, type LibraryError } from "./libraries";
import { folderLine } from "./playlistFolder";
import { refusalText } from "./tags";
import { leftText } from "./tidy";
import { awayText, told, windowsCodes } from "./windowsError";

const DENIED = "Accès refusé. (os error 5)";

describe("what Windows answers, in words (KAN-190)", () => {
  it("says what happened, never the number", () => {
    expect(told("Le chemin d’accès spécifié est introuvable. (os error 3)")).toBe(
      "fichier ou dossier introuvable",
    );
    expect(told("Le périphérique n’est pas prêt. (os error 21)")).toBe(
      "disque débranché, ou pas prêt",
    );
    // In a longer message, only its own part changes.
    expect(told(`Dossier illisible (${DENIED})`)).toBe(
      "Dossier illisible (accès refusé par Windows)",
    );
    expect(told(`lecture impossible : ${DENIED}`)).toBe(
      "lecture impossible : accès refusé par Windows",
    );
  });

  it("keeps Windows' own sentence for an error it does not know", () => {
    expect(told("Le serveur RPC n'est pas disponible. (os error 1722)")).toBe(
      "Le serveur RPC n'est pas disponible",
    );
    expect(told("os error 1722")).toBe("erreur 1722 de Windows");
  });

  it("leaves a message that is not from Windows as it is", () => {
    expect(told("database disk image is malformed")).toBe("database disk image is malformed");
    expect(windowsCodes("database disk image is malformed")).toEqual([]);
    expect(windowsCodes(DENIED)).toEqual([5]);
  });

  it("says what to do when a library's folder does not answer", () => {
    expect(awayText("Le chemin réseau n’a pas été trouvé. (os error 53)")).toMatch(
      /^le dossier réseau ne répond pas\./,
    );
    expect(awayText(DENIED)).toMatch(/^Windows refuse d'ouvrir le dossier\./);
    expect(awayText("Le périphérique n’est pas prêt. (os error 21)")).toMatch(
      /Rebranche le disque, ou change l'emplacement\.$/,
    );
  });

  it("shows no number wherever a message of Windows is told", () => {
    const errors: LibraryError[] = [
      { code: "io", message: DENIED },
      { code: "database", message: DENIED },
      { code: "launch_failed", message: DENIED },
      { code: "secret_not_kept", message: DENIED },
    ];
    const said = [
      ...errors.map(errorText),
      noticeText({ kind: "no_output", message: DENIED }),
      databaseMessage({ state: "failed", error: { code: "io", message: DENIED } })?.text,
      ...trashLines(
        {
          trashed: 0,
          freed: 0,
          refused: [{ id: 1, refusal: { code: "failed", message: DENIED } }],
        } as unknown as Parameters<typeof trashLines>[0],
        new Map(),
      ),
      refusalText({ kind: "failed", message: DENIED }),
      leftText({ reason: "failed", message: DENIED }),
      folderLine({ folder: "D:", error: DENIED, files: 0, conflicts: [], updatedMs: null }),
    ];
    expect(said).toHaveLength(10);
    for (const text of said) {
      expect(text).toContain("accès refusé par Windows");
      expect(text).not.toContain("os error");
    }
  });
});
