import { describe, expect, it } from "vitest";
import { problemLine, sendingLine, type Sending } from "./listenbrainz";

const sending = (change: Partial<Sending>): Sending => ({
  user: "melomane",
  on: true,
  waiting: 0,
  sent: 0,
  refused: 0,
  history: 0,
  problem: null,
  ...change,
});

describe("the words of the sending to ListenBrainz (KAN-95)", () => {
  it("counts what waits, went and was refused", () => {
    expect(sendingLine(sending({}))).toBe("Aucune écoute envoyée pour le moment.");
    expect(sendingLine(sending({ waiting: 1 }))).toBe("1 écoute en attente.");
    expect(sendingLine(sending({ waiting: 2, sent: 1, refused: 1 }))).toBe(
      "2 écoutes en attente, 1 envoyée, 1 refusée par ListenBrainz.",
    );
    expect(sendingLine(sending({ refused: 2 }))).toBe("2 écoutes refusées par ListenBrainz.");
  });

  it("says what went wrong and what to do", () => {
    expect(problemLine({ kind: "later", error: { kind: "rate_limited", waitS: 30 } })).toBe(
      "ListenBrainz reçoit trop de demandes : réessaie dans 30 secondes. Les écoutes attendent " +
        "ici, et Kanade réessaiera aussi tout seul.",
    );
    expect(problemLine({ kind: "token_refused" })).toContain("Donne le nouveau");
    expect(problemLine({ kind: "token_gone" })).toContain("gestionnaire d'identifiants de Windows");
  });
});
