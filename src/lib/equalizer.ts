// The equalizer of the built-in player (KAN-92; audio/equalizer.rs): ten
// bands an octave apart, each raised or lowered by up to 12 dB, and
// presets. The Rust side shapes the sound; the window only chooses the
// gains. Its lists of presets and bands stay the same as Rust's (a Rust
// test reads them here).

/** The bands' centres, in Hz, from the lowest. */
export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1_000, 2_000, 4_000, 8_000, 16_000];

/** A band is raised or lowered by this much at most, in dB. */
export const EQ_MAX_DB = 12;

export const PRESET_IDS = [
  "flat",
  "bass",
  "treble",
  "vocal",
  "rock",
  "pop",
  "jazz",
  "classical",
  "electronic",
  "acoustic",
  "custom",
] as const;

export type Preset = (typeof PRESET_IDS)[number];

/** Settings › Lecture › Égaliseur (audio/equalizer.rs: Equalizer). */
export interface Equalizer {
  on: boolean;
  preset: Preset;
  /** Each band's gain in dB, from the lowest. */
  gains: number[];
}

export const FLAT_EQUALIZER: Equalizer = {
  on: false,
  preset: "flat",
  gains: EQ_FREQUENCIES.map(() => 0),
};

/** Each preset's name and gains; « Personnalisé » keeps the bands set by hand. */
const PRESETS: Record<Exclude<Preset, "custom">, { label: string; gains: number[] }> = {
  flat: { label: "Plat", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  bass: { label: "Basses renforcées", gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  treble: { label: "Aigus renforcés", gains: [0, 0, 0, 0, 0, 0, 2, 4, 5, 6] },
  vocal: { label: "Voix", gains: [-2, -2, -1, 0, 2, 3, 3, 2, 0, -1] },
  rock: { label: "Rock", gains: [4, 3, 2, 0, -1, -1, 0, 2, 3, 4] },
  pop: { label: "Pop", gains: [-1, 0, 2, 3, 3, 2, 0, -1, -1, -1] },
  jazz: { label: "Jazz", gains: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3] },
  classical: { label: "Classique", gains: [0, 0, 0, 0, 0, 0, -2, -2, -2, -3] },
  electronic: { label: "Électro", gains: [5, 4, 1, 0, -2, 1, 0, 1, 4, 5] },
  acoustic: { label: "Acoustique", gains: [3, 3, 2, 1, 1, 1, 2, 2, 2, 1] },
};

export function presetLabel(preset: Preset): string {
  return preset === "custom" ? "Personnalisé" : PRESETS[preset].label;
}

/** The equalizer set to `preset`, on. */
export function withPreset(equalizer: Equalizer, preset: Exclude<Preset, "custom">): Equalizer {
  return { ...equalizer, on: true, preset, gains: [...PRESETS[preset].gains] };
}

/**
 * The equalizer with band `index` at `db`: « Personnalisé », unless the
 * bands now read as a preset.
 */
export function withBand(equalizer: Equalizer, index: number, db: number): Equalizer {
  const clamped = Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, Math.round(db * 10) / 10));
  const gains = equalizer.gains.map((gain, i) => (i === index ? clamped : gain));
  return { ...equalizer, on: true, preset: presetOf(gains), gains };
}

/** The preset these gains are, else « Personnalisé ». */
function presetOf(gains: number[]): Preset {
  const found = (Object.keys(PRESETS) as Exclude<Preset, "custom">[]).find((preset) =>
    PRESETS[preset].gains.every((gain, i) => gain === gains[i]),
  );
  return found ?? "custom";
}

/** « 31 Hz », « 1 kHz », « 16 kHz ». */
export function bandLabel(hz: number): string {
  return hz >= 1_000 ? `${String(hz / 1_000)} kHz` : `${String(hz)} Hz`;
}

/** « 31 », « 1k », « 16k »: under a narrow band. */
export function shortBand(hz: number): string {
  return hz >= 1_000 ? `${String(hz / 1_000)}k` : String(hz);
}

/** « +3 », « −4,5 », « 0 »: over a narrow band. */
export function shortGain(db: number): string {
  if (db === 0) return "0";
  const text = Math.abs(db).toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  return `${db > 0 ? "+" : "−"}${text}`;
}

/** « +3 dB », « −4,5 dB », « 0 dB ». */
export function gainLabel(db: number): string {
  return `${shortGain(db)} dB`;
}
