import { describe, expect, it } from "vitest";
import {
  addedText,
  appliedText,
  clock,
  decibels,
  LEVELING_MODES,
  nextRepeat,
  noticeText,
  REPEAT_LABELS,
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
    expect(noticeText({ kind: "skipped", title: "So What", reason: "gone" })).toBe(
      "« So What » passé : fichier introuvable.",
    );
    expect(noticeText({ kind: "skipped", title: "A", reason: "format" })).toMatch(/format non lu/);
    expect(noticeText({ kind: "skipped", title: "A", reason: "unreadable" })).toMatch(/illisible/);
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
    expect(addedText({ online: 0, leftOut: 0, windows: null })).toBeNull();
    expect(addedText({ online: 0, leftOut: 2, windows: null })).toBe(
      "2 morceaux laissés de côté : le lecteur intégré ne lit pas leur format (Opus, APE, WavPack…).",
    );
    expect(addedText({ online: 0, leftOut: 0, windows: { launched: true } })).toMatch(
      /lecteur de Windows s'en charge/,
    );
  });
});
