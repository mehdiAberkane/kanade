import { describe, expect, it } from "vitest";
import {
  awayReason,
  followingLine,
  PHONE_TEMPLATE,
  placeName,
  templateLabel,
  type PhoneState,
  type Place,
} from "./phone";

const NOTHING = { sent: 0, arrived: 0, freed: 0, lost: 0 };

function state(to: Place | null): PhoneState {
  return {
    phones: [],
    to,
    template: PHONE_TEMPLATE,
    templates: [PHONE_TEMPLATE],
    playlists: true,
    following: NOTHING,
  };
}

describe("the phone (KAN-61)", () => {
  it("names the template by default by what it does", () => {
    expect(templateLabel(PHONE_TEMPLATE)).toBe("Nom du fichier du PC, tout dans Musique");
    expect(templateLabel("{artiste} - {titre}")).toBe("{artiste} - {titre}");
  });

  it("names where the music goes", () => {
    expect(placeName({ kind: "phone", name: "Pixel 8", here: true, chosen: false })).toBe(
      "Pixel 8",
    );
    expect(placeName({ kind: "folder", folder: "F:\\Musique", here: true })).toBe("F:\\Musique");
  });

  it("says why nothing can be sent", () => {
    expect(awayReason(null)).toBe("Recherche du téléphone…");
    expect(awayReason(state(null))).toMatch(/^Aucun téléphone relié à Windows/);
    expect(
      awayReason(state({ kind: "phone", name: "Pixel 8", here: true, chosen: false })),
    ).toBeNull();
    expect(awayReason(state({ kind: "phone", name: "Pixel 8", here: false, chosen: true }))).toBe(
      "« Pixel 8 » n'est pas relié à Windows en ce moment.",
    );
    expect(awayReason(state({ kind: "folder", folder: "F:\\Musique", here: false }))).toBe(
      "Le dossier « F:\\Musique » n'est pas là : rebranche la carte ou le disque.",
    );
  });

  it("says how many files reached the phone", () => {
    expect(followingLine(NOTHING)).toBeNull();
    expect(followingLine({ sent: 18, arrived: 0, freed: 0, lost: 0 })).toBe(
      "0 sur 18 arrivés sur le téléphone. Windows les passe quand le téléphone est joignable.",
    );
    expect(followingLine({ sent: 18, arrived: 12, freed: 10, lost: 0 })).toBe(
      "12 sur 18 arrivés sur le téléphone, 10 libérés sur le PC. Windows les passe quand le téléphone est joignable.",
    );
    expect(followingLine({ sent: 9, arrived: 4, freed: 1, lost: 2 })).toBe(
      "4 sur 9 arrivés sur le téléphone, 1 libéré sur le PC, 2 jamais arrivés. Windows les passe quand le téléphone est joignable.",
    );
    expect(followingLine({ sent: 18, arrived: 18, freed: 18, lost: 0 })).toBe(
      "Les 18 fichiers envoyés sont sur le téléphone, libérés sur le PC.",
    );
    expect(followingLine({ sent: 1, arrived: 1, freed: 1, lost: 0 })).toBe(
      "Le fichier envoyé est sur le téléphone, libéré sur le PC.",
    );
    expect(followingLine({ sent: 1, arrived: 1, freed: 0, lost: 0 })).toBe(
      "Le fichier envoyé est sur le téléphone.",
    );
    expect(followingLine({ sent: 3, arrived: 2, freed: 2, lost: 1 })).toBe(
      "2 sur 3 arrivés sur le téléphone, libérés sur le PC, 1 jamais arrivé.",
    );
  });
});
