import { describe, expect, it } from "vitest";
import {
  addedText,
  appliedText,
  clock,
  crossfadeText,
  decibels,
  isSleep,
  LEVELING_MODES,
  nextRepeat,
  noticeText,
  REPEAT_LABELS,
  SLEEP_CHOICES,
  sleepText,
} from "./audio";

describe("the built-in player's texts", () => {
  it("shows times as a clock", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(187_400)).toBe("3:07");
    expect(clock(3_723_000)).toBe("1:02:03");
    expect(clock(-5)).toBe("0:00");
  });

  it("goes round the repeats", () => {
    expect(nextRepeat("off")).toBe("all");
    expect(nextRepeat("all")).toBe("one");
    expect(nextRepeat("one")).toBe("off");
    expect(REPEAT_LABELS.one).toBe("Répéter : ce morceau");
  });

  it("says why a track was skipped, or the player stopped", () => {
    expect(noticeText({ kind: "skipped", id: 1, title: "So What", reason: "gone" })).toBe(
      "« So What » passé : fichier introuvable.",
    );
    expect(noticeText({ kind: "skipped", id: 1, title: "A", reason: "format" })).toMatch(
      /format non lu/,
    );
    expect(noticeText({ kind: "skipped", id: 1, title: "A", reason: "unreadable" })).toMatch(
      /illisible/,
    );
    expect(noticeText({ kind: "stopped" })).toMatch(/^Lecture arrêtée/);
    expect(noticeText({ kind: "no_output", message: "no device" })).toBe(
      "Aucune sortie audio : no device",
    );
    expect(noticeText({ kind: "output_gone" })).toBe("Sortie audio débranchée : lecture en pause.");
  });

  it("says the gain a track plays with (KAN-63)", () => {
    expect(decibels(-6)).toBe("−6,00 dB");
    expect(decibels(1.5)).toBe("+1,50 dB");
    expect(decibels(0)).toBe("0,00 dB");
    expect(appliedText({ source: "album", db: -6.2, limited: false })).toBe(
      "Volume égalisé : −6,20 dB (gain de l'album)",
    );
    expect(appliedText({ source: "track", db: 2.04, limited: true })).toBe(
      "Volume égalisé : +2,04 dB (gain du morceau, réduit pour ne pas saturer)",
    );
    expect(appliedText({ source: "fallback", db: -6, limited: false })).toBe(
      "Volume égalisé : −6,00 dB (morceau sans ReplayGain)",
    );
    expect(appliedText({ source: "off", db: 0, limited: false })).toBe("Volume égalisé désactivé");
    expect(LEVELING_MODES.map((m) => m.mode)).toEqual(["auto", "track", "album", "off"]);
  });

  it("says what adding tracks did, when there is something to say", () => {
    expect(addedText({ online: 0, leftOut: [], windows: null, added: [] })).toBeNull();
    expect(addedText({ online: 0, leftOut: [4, 5], windows: null, added: [] })).toBe(
      "2 morceaux laissés de côté : le lecteur intégré ne lit pas leur format (WMA, APE, WavPack…).",
    );
    expect(addedText({ online: 0, leftOut: [], windows: { launched: true }, added: [] })).toMatch(
      /lecteur de Windows s'en charge/,
    );
  });
});

describe("the crossfade and the sleep timer (KAN-92)", () => {
  it("says how long two tracks blend", () => {
    expect(crossfadeText(0)).toBe("Désactivé");
    expect(crossfadeText(2)).toBe("2 s");
    expect(crossfadeText(2.5)).toBe("2,5 s");
  });

  it("knows which choice the timer set is", () => {
    const fifteen = { kind: "minutes" as const, minutes: 15, endsAtMs: 1 };
    expect(isSleep(null, SLEEP_CHOICES[0].sleep)).toBe(false);
    expect(isSleep(fifteen, SLEEP_CHOICES[0].sleep)).toBe(true);
    expect(isSleep(fifteen, SLEEP_CHOICES[1].sleep)).toBe(false);
    expect(isSleep(fifteen, { kind: "track" })).toBe(false);
    expect(isSleep({ kind: "album", endsAtMs: null }, { kind: "album" })).toBe(true);
    expect(SLEEP_CHOICES.map((c) => c.label)).toContain("À la fin de l'album");
  });

  it("says what is left, counted up to the second", () => {
    const at = { kind: "minutes" as const, minutes: 15, endsAtMs: 900_000 };
    expect(sleepText(at, 0)).toBe("Arrêt dans 15:00");
    expect(sleepText(at, 300)).toBe("Arrêt dans 15:00");
    expect(sleepText(at, 1_000)).toBe("Arrêt dans 14:59");
    expect(sleepText(at, 901_000)).toBe("Arrêt dans 0:00");
    expect(sleepText({ kind: "track", endsAtMs: null }, 0)).toBe("Arrêt à la fin du morceau");
    expect(sleepText({ kind: "album", endsAtMs: null }, 0)).toBe("Arrêt à la fin de l'album");
    expect(sleepText({ kind: "queue", endsAtMs: null }, 0)).toBe("Arrêt à la fin de la file");
  });
});
