// How Kanade looks (KAN-44), without the page: the settings the Appearance
// page changes, the choices it offers, and how they apply to <html> (data-*
// attributes and CSS variables that App.css reads). Kept by the Rust side
// (`library/appearance.rs`), which knows the same lists.
import { contrast, mix, readableOn, toHex } from "./color";

export type ThemeChoice = "system" | "light" | "dark";
export type Theme = "light" | "dark";
export type FontChoice = "segoe" | "georgia" | "atkinson" | "nunito";
export type NeonSpeed = "slow" | "medium" | "fast";
/** The médiathèque, columns around the page (KAN-66), or the pages in a bar. */
export type Layout = "library" | "classic";
/** How much of a background the panels let through (KAN-116). */
export type Transparency = "low" | "glass" | "high";

export interface Neon {
  enabled: boolean;
  /** `#rrggbb`, or empty for the main colour. */
  color: string;
  speed: NeonSpeed;
}

export interface Appearance {
  theme: ThemeChoice;
  /** `#rrggbb`: one of ACCENTS' `light`, or a colour of the user's. */
  accent: string;
  font: FontChoice;
  compact: boolean;
  highContrast: boolean;
  reduceMotion: boolean;
  /** The veil over the background image, 0 to 90 %. */
  backgroundDim: number;
  neon: Neon;
  /** In percent, one of ZOOM_LEVELS. */
  zoom: number;
  layout: Layout;
  /** The text alone, in percent: one of TEXT_SIZES (KAN-46). */
  textSize: number;
  /** Windows 11's Mica behind the window, where no image is shown. */
  mica: boolean;
  /** The cover of the track loaded in the player, blurred, in place of the image. */
  coverBackground: boolean;
  /** The sound's waves behind the player's bar (KAN-79). */
  waves: boolean;
  /** The panels over a background (KAN-116): one of TRANSPARENCIES. */
  transparency: Transparency;
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: "dark",
  accent: "#7c3aed",
  font: "segoe",
  compact: false,
  highContrast: false,
  reduceMotion: false,
  backgroundDim: 40,
  neon: { enabled: false, color: "", speed: "medium" },
  zoom: 100,
  layout: "library",
  textSize: 100,
  mica: false,
  coverBackground: false,
  waves: true,
  transparency: "glass",
};

/** The layouts of the window (KAN-66), the Rust side knows the same ids. */
export const LAYOUTS: { id: Layout; label: string; detail: string }[] = [
  {
    id: "library",
    label: "Médiathèque",
    detail:
      "Les pages, les bibliothèques et les listes dans une colonne à gauche, le morceau en cours à droite.",
  },
  {
    id: "classic",
    label: "Classique",
    detail: "Les pages dans une barre en haut, chaque page avec sa propre colonne.",
  },
];

/**
 * How see-through the panels are over a background image, the neon or Mica
 * (KAN-116); the Rust side knows the same ids. Verre and Forte are worked
 * out from what is behind (glassOf).
 */
export const TRANSPARENCIES: { id: Transparency; label: string; detail: string }[] = [
  {
    id: "low",
    label: "Légère",
    detail: "Des panneaux presque opaques : l'image se devine derrière.",
  },
  {
    id: "glass",
    label: "Verre",
    detail:
      "Autant d'image que possible, tout le texte restant lisible, même sur une image blanche.",
  },
  {
    id: "high",
    label: "Forte",
    detail:
      "Encore plus d'image. Les titres restent lisibles ; le reste du texte tient par un halo, moins sûr sur une zone très claire.",
  },
];

export const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: "system", label: "Comme Windows" },
  { id: "light", label: "Clair" },
  { id: "dark", label: "Sombre" },
];

/**
 * The main colours offered, each with its variant for the dark theme. Each
 * keeps text readable (WCAG AA): white on the light one, dark on the dark
 * one, and the light one on a white page, the dark one on a dark page.
 */
export const ACCENTS: { name: string; light: string; dark: string }[] = [
  { name: "Violet", light: "#7c3aed", dark: "#a78bfa" },
  { name: "Bleu", light: "#2563eb", dark: "#60a5fa" },
  { name: "Sarcelle", light: "#0f766e", dark: "#2dd4bf" },
  { name: "Vert", light: "#15803d", dark: "#4ade80" },
  { name: "Orange", light: "#c2410c", dark: "#fb923c" },
  { name: "Rose", light: "#be185d", dark: "#f472b6" },
  { name: "Rouge", light: "#b91c1c", dark: "#f87171" },
];

/**
 * Fonts already on Windows (Segoe UI, Georgia), or shipped with Kanade
 * under the SIL Open Font License (Atkinson Hyperlegible, Nunito): nothing
 * is loaded from the Internet.
 */
export const FONTS: { id: FontChoice; label: string; detail: string; family: string }[] = [
  {
    id: "segoe",
    label: "Segoe UI",
    detail: "Celle de Windows",
    family: '"Segoe UI", Inter, Avenir, Helvetica, Arial, sans-serif',
  },
  {
    id: "atkinson",
    label: "Atkinson Hyperlegible",
    detail: "Faite pour être lue facilement",
    family: '"Atkinson Hyperlegible", "Segoe UI", Arial, sans-serif',
  },
  {
    id: "nunito",
    label: "Nunito",
    detail: "Arrondie",
    family: 'Nunito, "Segoe UI", Arial, sans-serif',
  },
  {
    id: "georgia",
    label: "Georgia",
    detail: "À empattements",
    family: 'Georgia, Cambria, "Times New Roman", serif',
  },
];

export const NEON_SPEEDS: { id: NeonSpeed; label: string; seconds: number }[] = [
  { id: "slow", label: "Lente", seconds: 26 },
  { id: "medium", label: "Moyenne", seconds: 14 },
  { id: "fast", label: "Rapide", seconds: 7 },
];

/** Light colours for the neon, beside the main colour. */
export const NEON_COLORS: { name: string; color: string }[] = [
  { name: "Cyan", color: "#22d3ee" },
  { name: "Magenta", color: "#e879f9" },
  { name: "Vert", color: "#4ade80" },
  { name: "Ambre", color: "#fbbf24" },
];

/** Themes made in advance: one click sets the theme, colours and font. */
export const PRESETS: {
  id: string;
  name: string;
  detail: string;
  set: Pick<Appearance, "theme" | "accent" | "font" | "highContrast" | "neon">;
}[] = [
  {
    id: "kanade",
    name: "Kanade",
    detail: "Sombre et violet, l'apparence par défaut",
    set: {
      theme: "dark",
      accent: "#7c3aed",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
    },
  },
  {
    id: "nuit",
    name: "Nuit",
    detail: "Sombre et bleu",
    set: {
      theme: "dark",
      accent: "#2563eb",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "slow" },
    },
  },
  {
    id: "neon",
    name: "Néon",
    detail: "Sombre, une lumière cyan qui passe",
    set: {
      theme: "dark",
      accent: "#be185d",
      font: "nunito",
      highContrast: false,
      neon: { enabled: true, color: "#22d3ee", speed: "medium" },
    },
  },
  {
    id: "papier",
    name: "Papier",
    detail: "Clair, à empattements",
    set: {
      theme: "light",
      accent: "#c2410c",
      font: "georgia",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
    },
  },
  {
    id: "foret",
    name: "Forêt",
    detail: "Sombre et vert, arrondi",
    set: {
      theme: "dark",
      accent: "#15803d",
      font: "nunito",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
    },
  },
  {
    id: "lisible",
    name: "Très lisible",
    detail: "Contraste élevé, police lisible",
    set: {
      theme: "light",
      accent: "#2563eb",
      font: "atkinson",
      highContrast: true,
      neon: { enabled: false, color: "", speed: "medium" },
    },
  },
];

/** The preset the appearance matches, if any. */
export function presetOf(appearance: Appearance): string | null {
  const same = (a: Appearance["neon"], b: Appearance["neon"]) =>
    a.enabled === b.enabled && (!a.enabled || (a.color === b.color && a.speed === b.speed));
  const found = PRESETS.find(
    ({ set }) =>
      set.theme === appearance.theme &&
      set.accent === appearance.accent &&
      set.font === appearance.font &&
      set.highContrast === appearance.highContrast &&
      same(set.neon, appearance.neon),
  );
  return found?.id ?? null;
}

/** Zoom levels, in percent, as a browser's. */
export const ZOOM_LEVELS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

/** The level `steps` away from `current`, snapped to a known one first. */
export function stepZoom(current: number, steps: number): number {
  let nearest = 0;
  ZOOM_LEVELS.forEach((level, i) => {
    if (Math.abs(level - current) < Math.abs(ZOOM_LEVELS[nearest] - current)) nearest = i;
  });
  const i = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, nearest + steps));
  return ZOOM_LEVELS[i];
}

/**
 * The sizes of the text alone (KAN-46), in percent: the rest of the window
 * keeps its size, unlike the zoom. The Rust side knows the same sizes.
 */
export const TEXT_SIZES: { size: number; label: string }[] = [
  { size: 90, label: "Petite" },
  { size: 100, label: "Normale" },
  { size: 115, label: "Grande" },
  { size: 130, label: "Très grande" },
];

/** Heights of the virtualised lists' rows, in pixels, at the normal text size. */
export const ROW_HEIGHTS = {
  track: { normal: 28, compact: 24 },
  artist: { normal: 56, compact: 50 },
  /** The lists of tracks of the médiathèque, airier (KAN-66). */
  airy: { normal: 40, compact: 32 },
  /** A playlist's there: its cover and the artist beside the title. */
  covered: { normal: 56, compact: 46 },
};

/**
 * The height of a virtualised list's rows, in whole pixels, as JS and CSS
 * share it: compact or not, and grown or shrunk with the text.
 */
export function rowHeight(
  list: keyof typeof ROW_HEIGHTS,
  appearance: Pick<Appearance, "compact" | "textSize">,
): number {
  const base = ROW_HEIGHTS[list][appearance.compact ? "compact" : "normal"];
  return Math.round((base * appearance.textSize) / 100);
}

export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  if (choice === "system") return systemDark ? "dark" : "light";
  return choice;
}

/** The surfaces the colours are checked against, per theme (App.css). */
const SURFACES = {
  light: {
    normal: { panel: "#ffffff", onAccent: "#ffffff" },
    high: { panel: "#ffffff", onAccent: "#ffffff" },
  },
  dark: {
    normal: { panel: "#282828", onAccent: "#141414" },
    high: { panel: "#000000", onAccent: "#000000" },
  },
};

/** Contrast asked of text: AA, or AAA with high contrast. */
export function textRatio(highContrast: boolean): number {
  return highContrast ? 7 : 4.5;
}

/**
 * The main colour as the theme shows it, and the text on it. On the light
 * theme it must read against white (white text on it, it on a white page);
 * on the dark one against the dark page (dark text on it).
 */
export function accentColors(
  appearance: Pick<Appearance, "accent" | "highContrast">,
  theme: Theme,
  glass: Glass | null = null,
): { accent: string; accentText: string } {
  const offered = ACCENTS.find((a) => a.light === appearance.accent);
  const base = offered ? offered[theme] : appearance.accent;
  const surface = SURFACES[theme][appearance.highContrast ? "high" : "normal"];
  const ratio = textRatio(appearance.highContrast);
  const onPanel = readableOn(base, surface.panel, ratio);
  // On Verre, it reads on the worst the glass can look too (KAN-116): a touch
  // lighter on the dark theme, darker on the light one, only if it must.
  const accent = glass?.level === "glass" ? readableOn(onPanel, glass.worst, ratio) : onPanel;
  // On the dark theme, the text on the accent is darker than the page.
  return { accent, accentText: surface.onAccent };
}

/** The colour of a selected row: a little of the accent on the panel (App.css). */
export function selectedRow(accent: string, theme: Theme, highContrast: boolean): string {
  return mix(accent, SURFACES[theme][highContrast ? "high" : "normal"].panel, 0.22);
}

/**
 * The text of App.css on the panels, per theme: the text, the grey text,
 * errors and successes. Verre keeps each readable on the glass, the text
 * alone Forte (glassOf).
 */
export const PANEL_TEXT: Record<Theme, { text: string; muted: string; error: string; ok: string }> =
  {
    light: { text: "#1f1f1f", muted: "#5f5f5f", error: "#b3261e", ok: "#166534" },
    dark: { text: "#f0f0f0", muted: "#a8a8a8", error: "#f28b82", ok: "#6fcf8a" },
  };

/** What shows behind the panels (AppearanceProvider); the neon is the appearance's. */
export interface Behind {
  /** The background image, or the cover in its place. */
  image: boolean;
  /** Windows 11's Mica, shown only without an image. */
  mica: boolean;
}

/** The panels over a background, on Verre or Forte (KAN-116). */
export interface Glass {
  level: "glass" | "high";
  /** Black on the dark theme, white on the light one. */
  tint: string;
  /** How much of the tint, from 0 to 1, in hundredths. */
  opacity: number;
  /**
   * The worst the glass can look, the grey the text is sure to read on: a
   * white image under the panel on the dark theme, a black one on the light.
   */
  worst: string;
}

/** The image under the glass, saturated (App.css): the tint darkens it, its colours stay. */
export const GLASS_SATURATE = 1.4;

/** The least tint of each level: under a strong veil, the panels still show. */
const LEAST_TINT = { glass: 0.3, high: 0.15 };

/**
 * The glass of the panels over what is behind them, or null for the panel
 * at 84 % (App.css): Légère, and high contrast whatever is chosen. The tint
 * is the least that keeps the text readable on the worst image under it,
 * whatever the veil: lowering the veil shows more of the image between the
 * panels, never less readable text in them.
 */
export function glassOf(
  appearance: Pick<Appearance, "transparency" | "highContrast" | "backgroundDim" | "neon">,
  theme: Theme,
  behind: Behind,
): Glass | null {
  const level = appearance.transparency;
  if (level === "low" || appearance.highContrast) return null;
  const dark = theme === "dark";
  const colours = PANEL_TEXT[theme];
  const readable =
    level === "glass" ? [colours.text, colours.muted, colours.error, colours.ok] : [colours.text];
  const limit = greyLimit(readable, dark);
  // The worst under the panel, as a grey: a white image under the dark
  // veil, a black one under the light veil. The neon and Mica may be any
  // colour, as bright or as dark as can be. Saturated, an image never gets
  // past them (appearance.test.ts).
  const anything = appearance.neon.enabled || behind.mica;
  const dim = appearance.backgroundDim / 100;
  // In whole levels, as the page lays the veil on the image.
  const under = anything ? (dark ? 255 : 0) : Math.round(255 * (dark ? 1 - dim : dim));
  const tint = dark ? 0 : 255;
  // Never the tint itself under the panel: the veil stops at 90 %.
  const needed = Math.max(0, (under - limit) / (under - tint));
  const opacity = Math.max(LEAST_TINT[level], Math.ceil(needed * 100 - 1e-9) / 100);
  const worst = tint * opacity + under * (1 - opacity);
  return {
    level,
    tint: toHex([tint, tint, tint]),
    opacity,
    worst: toHex([worst, worst, worst]),
  };
}

/**
 * The brightest grey every colour reads on (AA), or on the light theme the
 * darkest one.
 */
function greyLimit(colours: string[], dark: boolean): number {
  const reads = (grey: number) =>
    colours.every((c) => contrast(c, toHex([grey, grey, grey])) >= 4.5);
  let limit = dark ? 0 : 255;
  for (let grey = 0; grey <= 255; grey++) {
    if (!reads(grey)) continue;
    if (dark) limit = grey;
    else if (grey < limit) limit = grey;
  }
  return limit;
}

/** What veils the background image: dark on the dark theme, light on the light one. */
export function veilColor(theme: Theme, dim: number): string {
  const tint = theme === "dark" ? "0 0 0" : "255 255 255";
  return `rgb(${tint} / ${String(dim)}%)`;
}

export function fontFamily(font: FontChoice): string {
  return (FONTS.find((f) => f.id === font) ?? FONTS[0]).family;
}

export function neonSeconds(speed: NeonSpeed): number {
  return (NEON_SPEEDS.find((s) => s.id === speed) ?? NEON_SPEEDS[1]).seconds;
}

/**
 * What the page shows for an appearance: attributes and CSS variables of
 * <html>. The glass of the panels, when a background shows (glassOf).
 */
export function applyAppearance(
  root: HTMLElement,
  appearance: Appearance,
  theme: Theme,
  glass: Glass | null = null,
): void {
  const { accent, accentText } = accentColors(appearance, theme, glass);
  const set = (name: string, value: string) => {
    root.style.setProperty(name, value);
  };
  root.dataset.theme = theme;
  toggle(root, "contrast", appearance.highContrast ? "high" : null);
  toggle(root, "density", appearance.compact ? "compact" : null);
  toggle(root, "motion", appearance.reduceMotion ? "reduce" : null);
  root.dataset.layout = appearance.layout;
  set("--accent", accent);
  set("--accent-text", accentText);
  set("--font", fontFamily(appearance.font));
  set("--veil", veilColor(theme, appearance.backgroundDim));
  set("--neon", appearance.neon.color || accent);
  set("--neon-duration", `${String(neonSeconds(appearance.neon.speed))}s`);
  set("--text-scale", String(appearance.textSize / 100));
  set("--track-row-height", `${String(rowHeight("track", appearance))}px`);
  set("--artist-row-height", `${String(rowHeight("artist", appearance))}px`);
  toggle(root, "glass", glass?.level ?? null);
  if (glass) {
    set("--glass", `${String(Math.round(glass.opacity * 100))}%`);
    set("--glass-tint", glass.tint);
  } else {
    // Légère: the panel at 84 %, as App.css has it.
    root.style.removeProperty("--glass");
    root.style.removeProperty("--glass-tint");
  }
}

function toggle(root: HTMLElement, name: string, value: string | null) {
  if (value) root.setAttribute(`data-${name}`, value);
  else root.removeAttribute(`data-${name}`);
}

/**
 * The appearance as last applied, kept in the browser's storage too, so the
 * next launch shows it at once rather than after the database answers.
 */
const CACHE = "kanade.appearance";

export function cachedAppearance(): Appearance {
  try {
    const cached = localStorage.getItem(CACHE);
    if (cached) return checkedAppearance(JSON.parse(cached));
  } catch {
    // Unreadable or unavailable: the default, until the database answers.
  }
  return DEFAULT_APPEARANCE;
}

/**
 * An appearance from the browser's storage, each field checked as Rust
 * checks its own (`Appearance::sanitized`): one changed by hand or left by
 * another version gives way to the default, rather than a blank window or
 * a row height of 0 (KAN-84).
 */
function checkedAppearance(value: unknown): Appearance {
  const fallback = DEFAULT_APPEARANCE;
  const given = record(value);
  const neon = record(given.neon);
  return {
    theme: oneOf(given.theme, THEMES, fallback.theme),
    accent: colour(given.accent) ?? fallback.accent,
    font: oneOf(given.font, FONTS, fallback.font),
    compact: flag(given.compact, fallback.compact),
    highContrast: flag(given.highContrast, fallback.highContrast),
    reduceMotion: flag(given.reduceMotion, fallback.reduceMotion),
    backgroundDim: within(given.backgroundDim, 0, 90, fallback.backgroundDim),
    neon: {
      enabled: flag(neon.enabled, fallback.neon.enabled),
      color: colour(neon.color) ?? "",
      speed: oneOf(neon.speed, NEON_SPEEDS, fallback.neon.speed),
    },
    zoom: within(given.zoom, ZOOM_LEVELS[0], ZOOM_LEVELS[ZOOM_LEVELS.length - 1], fallback.zoom),
    layout: oneOf(given.layout, LAYOUTS, fallback.layout),
    textSize: TEXT_SIZES.some((t) => t.size === given.textSize)
      ? (given.textSize as number)
      : fallback.textSize,
    mica: flag(given.mica, fallback.mica),
    coverBackground: flag(given.coverBackground, fallback.coverBackground),
    waves: flag(given.waves, fallback.waves),
    transparency: oneOf(given.transparency, TRANSPARENCIES, fallback.transparency),
  };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function oneOf<T extends string>(value: unknown, choices: { id: T }[], fallback: T): T {
  return choices.find((c) => c.id === value)?.id ?? fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** A whole number between `min` and `max`, as Rust keeps it. */
function within(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;
}

/** `#rrggbb`, in lower case. */
function colour(value: unknown): string | null {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

export function cacheAppearance(appearance: Appearance): void {
  try {
    localStorage.setItem(CACHE, JSON.stringify(appearance));
  } catch {
    // Storage full or refused: the database still has it.
  }
}
