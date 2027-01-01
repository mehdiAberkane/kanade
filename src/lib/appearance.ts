// How Kanade looks (KAN-44), without the page: the settings the Appearance
// page changes, the choices it offers, and how they apply to <html> (data-*
// attributes and CSS variables that App.css reads). Kept by the Rust side
// (`library/appearance.rs`), which knows the same lists.
import shibuya from "../assets/shibuya.svg";
import {
  applyWidths,
  checkedArrangement,
  FIRST_ARRANGEMENT,
  type Arrangement,
} from "./arrangement";
import { checkedModules, FIRST_MODULES, type Modules } from "./modules";
import { contrast, mix, readableOn, toHex } from "./color";

export type ThemeChoice = "system" | "light" | "dark";
export type Theme = "light" | "dark";
export type FontChoice = "segoe" | "georgia" | "atkinson" | "nunito" | "mono";
export type NeonSpeed = "slow" | "medium" | "fast";
/** The médiathèque, columns around the page (KAN-66), or the pages in a bar. */
export type Layout = "library" | "deck" | "modules" | "wall" | "classic";
/** How much of a background the panels let through (KAN-116). */
export type Transparency = "low" | "glass" | "high";
/** The corners of the window's panels (KAN-150). */
export type Corners = "round" | "square";
/**
 * A set of colours and patterns (src/themes.css): Todoom's (KAN-117), then
 * Kanade's own, Momiji and Shibuya (KAN-130), Matsuri (KAN-152), Hi-fi 70
 * (KAN-153), Aurore (KAN-154), Kintsugi (KAN-151), Dernier train (KAN-223),
 * Sentō (KAN-224), Kabuki (KAN-225), Sashiko (KAN-226).
 */
export type PaletteId =
  | "base"
  | "foret"
  | "neon"
  | "manga"
  | "papier"
  | "terminal"
  | "sakura"
  | "ocean"
  | "momiji"
  | "shibuya"
  | "matsuri"
  | "hifi"
  | "aurore"
  | "kintsugi"
  | "train"
  | "sento"
  | "kabuki"
  | "sashiko";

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
  /** The colour of a cover on its page's head and the « En cours » column (KAN-221). */
  coverTint: boolean;
  /** The sound's waves behind the player's bar (KAN-79). */
  waves: boolean;
  /** The panels over a background (KAN-116): one of TRANSPARENCIES. */
  transparency: Transparency;
  /** The colours and patterns of the page (KAN-117): one of PALETTES. */
  palette: PaletteId;
  /** The corners of the panels (KAN-150): one of CORNERS. */
  corners: Corners;
  /** Where the médiathèque's blocks are, and its columns' widths (KAN-155). */
  arrangement: Arrangement;
  /** The blocks of the Modules layout: where, folded, hidden (KAN-157). */
  modules: Modules;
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
  coverTint: false,
  waves: true,
  transparency: "glass",
  palette: "base",
  corners: "round",
  arrangement: FIRST_ARRANGEMENT,
  modules: FIRST_MODULES,
};

/**
 * The layouts of the window (KAN-66, KAN-156, KAN-157, KAN-159), the Rust side
 * knows the same ids. All but the classic one have the médiathèque's look and
 * its parts, placed otherwise.
 */
export const LAYOUTS: { id: Layout; label: string; detail: string }[] = [
  {
    id: "library",
    label: "Médiathèque",
    detail:
      "Les pages, les bibliothèques et les listes dans une colonne, le morceau en cours dans une autre. Chaque bloc se place où tu veux.",
  },
  {
    id: "deck",
    label: "Platine",
    detail:
      "Le lecteur en grand à gauche, avec une grosse pochette et la suite. Les pages, les bibliothèques et les listes au-dessus de la musique.",
  },
  {
    id: "modules",
    label: "Modules",
    detail:
      "Le lecteur, l'égaliseur, la file d'attente et la bibliothèque en blocs. Chacun se déplace, se replie ou se cache.",
  },
  {
    id: "wall",
    label: "Mur de pochettes",
    detail:
      "Les albums remplissent la fenêtre, le lecteur flotte par-dessus. Un bouton en haut ouvre les pages et les listes.",
  },
  {
    id: "classic",
    label: "Classique",
    detail: "Les pages dans une barre en haut, chaque page avec sa propre colonne.",
  },
];

/**
 * The corners of the panels and of the blocks on the page (KAN-150), the Rust
 * side knows the same ids. Round: as the palette has them, straight in
 * Terminal. Buttons, covers, menus and dialogs keep their own.
 */
export const CORNERS: { id: Corners; label: string }[] = [
  { id: "round", label: "Arrondis" },
  { id: "square", label: "Droits" },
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
  {
    id: "mono",
    label: "Chasse fixe",
    detail: "Celle de la console de Windows, chaque lettre de la même largeur",
    family: 'ui-monospace, "Cascadia Mono", "Cascadia Code", Consolas, "Courier New", monospace',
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

/**
 * The colours of a palette in one mode, as the page shows them: App.css for
 * the base palette, src/themes.css for the others (a Rust test checks that
 * they agree). Contrast is checked against them (appearance.test.ts).
 */
export interface Surfaces {
  /** The page behind the panels. */
  bg: string;
  /** The panels: text, the main colour and selected rows are read on them. */
  panel: string;
  border: string;
  text: string;
  muted: string;
  error: string;
  ok: string;
  /** Under a warning, an offline badge: text reads on it. */
  warningBg: string;
  /** Under a question before deleting: text reads on it. */
  errorBg: string;
  /** Text on an error-coloured button. */
  dangerText: string;
  /** Text on the main colour (--accent-text). */
  onAccent: string;
}

/**
 * A picture behind the panels, a palette's own (KAN-130): shown as a
 * background image is, veil and glass included, when no other one is.
 */
export interface Scene {
  url: string;
  /**
   * The grey, from 0 to 255, no colour of it is brighter than: the glass
   * takes less tint than on any image (appearance.test.ts checks the text
   * on each colour of the drawing).
   */
  brightest: number;
  /** The colour of the glass over it, very dark. */
  tint: string;
}

/**
 * A palette (KAN-117): the colours and patterns of the page, in the modes it
 * has, after Todoom's (same ids; colours held to Kanade's contrast), but
 * Kanade's own at the end. Its own rules and drawings are in src/themes.css,
 * under data-palette on <html>.
 */
export interface Palette {
  id: PaletteId;
  label: string;
  detail: string;
  /** The modes it has: the first when the theme asks for one it has not. */
  modes: readonly Theme[];
  /** The main colour it offers, kept as `light`; each mode shows its variant, as ACCENTS. */
  accent: { light: string; dark: string };
  /** The font it offers, if any. */
  font?: FontChoice;
  surfaces: Partial<Record<Theme, Surfaces>>;
  /** The colours of the sound's waves (KAN-79), from left to right. */
  waves: readonly [string, string, string];
  scene?: Scene;
  /** Kanade's own: what is open and what plays stand out more (data-own). */
  own?: true;
}

/** The palettes, in the order the Appearance page shows them; the first is the default. */
export const PALETTES: Palette[] = [
  {
    id: "base",
    label: "Base",
    detail: "Des gris neutres, en clair et en sombre.",
    modes: ["dark", "light"],
    accent: { light: "#7c3aed", dark: "#a78bfa" },
    surfaces: {
      dark: {
        bg: "#1e1e1e",
        panel: "#282828",
        border: "#3c3c3c",
        text: "#f0f0f0",
        muted: "#a8a8a8",
        error: "#f28b82",
        ok: "#6fcf8a",
        warningBg: "#3d3420",
        errorBg: "#3f2422",
        dangerText: "#141414",
        onAccent: "#141414",
      },
      light: {
        bg: "#f6f6f6",
        panel: "#ffffff",
        border: "#dcdcdc",
        text: "#1f1f1f",
        muted: "#5f5f5f",
        error: "#b3261e",
        ok: "#166534",
        warningBg: "#fff4d6",
        errorBg: "#fde7e5",
        dangerText: "#ffffff",
        onAccent: "#ffffff",
      },
    },
    waves: ["#22d3ee", "#a855f7", "#ec4899"],
  },
  {
    id: "foret",
    label: "Forêt",
    detail: "Un sous-bois, vert sapin et lumière ambre ; en clair, un feuillage de printemps.",
    modes: ["dark", "light"],
    accent: { light: "#276b33", dark: "#e0a43a" },
    surfaces: {
      dark: {
        bg: "#0c1812",
        panel: "#13251c",
        border: "#2e4436",
        text: "#ece8da",
        muted: "#a9b49f",
        error: "#ffb4a6",
        ok: "#8fd49f",
        warningBg: "#3f3f2b",
        errorBg: "#393c32",
        dangerText: "#1f1405",
        onAccent: "#1f1405",
      },
      light: {
        bg: "#eef3e6",
        panel: "#fbfaf3",
        border: "#c5d1b4",
        text: "#1f2a1c",
        muted: "#4f5f47",
        error: "#b3261e",
        ok: "#1b6e34",
        warningBg: "#e8d6c3",
        errorBg: "#efd8d1",
        dangerText: "#ffffff",
        onAccent: "#ffffff",
      },
    },
    waves: ["#6cc080", "#e0a43a", "#f2c869"],
  },
  {
    id: "neon",
    label: "Néon",
    detail:
      "Une nuit synthwave : violet profond, bords rose et cyan, soleil couchant. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#b5176f", dark: "#ff4aa8" },
    surfaces: {
      dark: {
        bg: "#0d0221",
        panel: "#1b0745",
        border: "#3b1a85",
        text: "#fbf6ff",
        muted: "#bba9e8",
        error: "#ff9ab0",
        ok: "#7dffb8",
        warningBg: "#49294d",
        errorBg: "#3f1f56",
        dangerText: "#1a0026",
        onAccent: "#1a0026",
      },
    },
    waves: ["#19e6ff", "#7b2cff", "#ff4aa8"],
  },
  {
    id: "manga",
    label: "Manga",
    detail: "Une page à l'encre noire, un seul rouge vif ; en sombre, la page inversée.",
    modes: ["dark", "light"],
    accent: { light: "#c8001c", dark: "#ff6379" },
    surfaces: {
      dark: {
        bg: "#0b0b0b",
        panel: "#171717",
        border: "#4a473f",
        text: "#f6f2e8",
        muted: "#bdb8ab",
        error: "#ff8a9a",
        ok: "#7ee8a4",
        warningBg: "#453627",
        errorBg: "#3c292c",
        dangerText: "#111111",
        onAccent: "#111111",
      },
      light: {
        bg: "#f1ede2",
        panel: "#fbf8ef",
        border: "#b9b3a3",
        text: "#111111",
        muted: "#55514a",
        error: "#b00019",
        ok: "#146a32",
        warningBg: "#e2d4bf",
        errorBg: "#efd0cd",
        dangerText: "#ffffff",
        onAccent: "#ffffff",
      },
    },
    waves: ["#ff6379", "#e11d48", "#ff6379"],
  },
  {
    id: "papier",
    label: "Papier",
    detail: "Un bureau de papier crème, encre bleue, titres écrits à la main. Clair seulement.",
    modes: ["light"],
    accent: { light: "#1f4fa8", dark: "#8ab4ff" },
    surfaces: {
      light: {
        bg: "#f3ead3",
        panel: "#faf3e0",
        border: "#c9bd9c",
        text: "#1b2a4a",
        muted: "#4f5a73",
        error: "#a3201a",
        ok: "#1a6b3a",
        warningBg: "#e0d1b3",
        errorBg: "#ecd1c0",
        dangerText: "#fffdf4",
        onAccent: "#fffdf4",
      },
    },
    waves: ["#1f4fa8", "#b3261e", "#1f4fa8"],
  },
  {
    id: "terminal",
    label: "Terminal",
    detail: "Un vieil écran au phosphore vert, un peu d'ambre, à chasse fixe. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#8a5a00", dark: "#ffb000" },
    font: "mono",
    surfaces: {
      dark: {
        bg: "#050a05",
        panel: "#0a140a",
        border: "#1f5a1f",
        text: "#5dff7a",
        muted: "#4fcf6a",
        error: "#ff7a6a",
        ok: "#8dffa0",
        warningBg: "#3b3717",
        errorBg: "#312419",
        dangerText: "#031003",
        onAccent: "#031003",
      },
    },
    waves: ["#5dff7a", "#8dffa0", "#ffb000"],
  },
  {
    id: "sakura",
    label: "Sakura",
    detail: "Rose et blanc, quelques pétales ; en sombre, une nuit de hanami aux lanternes.",
    modes: ["dark", "light"],
    accent: { light: "#b0125a", dark: "#ff8fb8" },
    surfaces: {
      dark: {
        bg: "#1c0f1f",
        panel: "#291630",
        border: "#54345e",
        text: "#fbeaf1",
        muted: "#cfb0c0",
        error: "#ff9aa8",
        ok: "#8ff0b0",
        warningBg: "#54383f",
        errorBg: "#4b2b43",
        dangerText: "#2a0f1c",
        onAccent: "#2a0f1c",
      },
      light: {
        bg: "#fff5f7",
        panel: "#fffafb",
        border: "#f3c6d3",
        text: "#3a1f2b",
        muted: "#75485a",
        error: "#b3162d",
        ok: "#17693a",
        warningBg: "#e8d5c9",
        errorBg: "#f3d6da",
        dangerText: "#ffffff",
        onAccent: "#ffffff",
      },
    },
    waves: ["#ff8fb8", "#f29bb7", "#ffbf5e"],
  },
  {
    id: "ocean",
    label: "Océan",
    detail: "La mer profonde et un cyan lumineux ; en clair, un lagon turquoise et du sable.",
    modes: ["dark", "light"],
    accent: { light: "#006670", dark: "#2de2e6" },
    surfaces: {
      dark: {
        bg: "#04121f",
        panel: "#082237",
        border: "#25607f",
        text: "#e6f6ff",
        muted: "#9fc4d9",
        error: "#ff9a9a",
        ok: "#8ff5be",
        warningBg: "#394244",
        errorBg: "#303547",
        dangerText: "#03212b",
        onAccent: "#03212b",
      },
      light: {
        bg: "#eaf8f6",
        panel: "#f6fcfb",
        border: "#b8dcd7",
        text: "#0d2f3a",
        muted: "#3f6370",
        error: "#b3162d",
        ok: "#17693a",
        warningBg: "#e0d7c9",
        errorBg: "#ebd7da",
        dangerText: "#ffffff",
        onAccent: "#ffffff",
      },
    },
    waves: ["#0ea5e9", "#2de2e6", "#66c0ff"],
  },
  {
    id: "momiji",
    label: "Momiji",
    own: true,
    detail:
      "Les érables d'automne au Japon : bordeaux, orange et or, la pochette en disque vinyle. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#b3380f", dark: "#ff7640" },
    surfaces: {
      dark: {
        bg: "#1c090b",
        panel: "#2a1f1e",
        border: "#4f3a35",
        text: "#fdf3ec",
        muted: "#d2bbb0",
        error: "#ffa8a0",
        ok: "#a9d98c",
        warningBg: "#4a3522",
        errorBg: "#4d2724",
        dangerText: "#230b05",
        onAccent: "#230b05",
      },
    },
    waves: ["#e8481c", "#f2a24a", "#f7c873"],
  },
  {
    id: "shibuya",
    label: "Shibuya",
    own: true,
    detail:
      "Une nuit de pluie vue d'un café de Tokyo : enseignes au néon derrière des panneaux de verre. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#0b6b82", dark: "#4fdcf5" },
    surfaces: {
      dark: {
        bg: "#0c1624",
        panel: "#142130",
        border: "#3d5166",
        text: "#f4f8fc",
        muted: "#b9c6d3",
        error: "#ffa3a3",
        ok: "#8bf0b8",
        warningBg: "#3d3a30",
        errorBg: "#402c38",
        dangerText: "#06202a",
        onAccent: "#06202a",
      },
    },
    waves: ["#4fdcf5", "#a78bfa", "#f472d0"],
    scene: { url: shibuya, brightest: 186, tint: "#071426" },
  },
  {
    id: "matsuri",
    label: "Matsuri",
    own: true,
    detail:
      "Un soir de fête d'été au Japon : nuit indigo, guirlande de lanternes rouges et feux d'artifice. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#a8430c", dark: "#ff8a4a" },
    surfaces: {
      dark: {
        bg: "#0c0c24",
        panel: "#191a3c",
        border: "#3d3e72",
        text: "#f5eefc",
        muted: "#aeaad0",
        error: "#ff9fb2",
        ok: "#8fe6b4",
        warningBg: "#4a3e37",
        errorBg: "#54283c",
        dangerText: "#1c0f14",
        onAccent: "#1c0f14",
      },
    },
    waves: ["#ff5d8f", "#ff8a4a", "#ffd166"],
  },
  {
    id: "hifi",
    label: "Hi-fi 70",
    own: true,
    detail:
      "Une chaîne hi-fi des années 70 : coffret en noyer, façade sombre et cadrans ambrés à aiguille. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#7a4d00", dark: "#f2a83a" },
    surfaces: {
      dark: {
        bg: "#4f2e16",
        panel: "#1d1612",
        border: "#5e4834",
        text: "#f6e8cf",
        muted: "#b9a182",
        error: "#ff9c86",
        ok: "#a8d98a",
        warningBg: "#4a361c",
        errorBg: "#4e2a22",
        dangerText: "#1d1612",
        onAccent: "#1d1612",
      },
    },
    waves: ["#f2a83a", "#f07f3c", "#f6dca0"],
  },
  {
    id: "aurore",
    label: "Aurore",
    own: true,
    detail:
      "Une nuit polaire : voiles verts et violets d'une aurore boréale, sapins noirs à l'horizon. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#0b6b4a", dark: "#5fe0a8" },
    surfaces: {
      dark: {
        bg: "#06111a",
        panel: "#0f1f2a",
        border: "#2c4654",
        text: "#e6f5f2",
        muted: "#93b3b4",
        error: "#ff9fa6",
        ok: "#c5e88a",
        warningBg: "#3b3f34",
        errorBg: "#3f2c38",
        dangerText: "#06111a",
        onAccent: "#06111a",
      },
    },
    waves: ["#5fe0a8", "#45cfe0", "#a98bff"],
  },
  {
    id: "kintsugi",
    label: "Kintsugi",
    own: true,
    detail:
      "La laque japonaise réparée à l'or : panneaux presque noirs, traversés de fines fissures dorées. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#7d5a14", dark: "#d8a94e" },
    surfaces: {
      dark: {
        bg: "#070606",
        panel: "#171413",
        border: "#3d342b",
        text: "#f1eae0",
        muted: "#a89c8c",
        error: "#ff9f94",
        ok: "#a3d39c",
        warningBg: "#40331a",
        errorBg: "#45261f",
        dangerText: "#171413",
        onAccent: "#171413",
      },
    },
    waves: ["#d8a94e", "#b9752f", "#f3dca2"],
  },
  {
    id: "train",
    label: "Dernier train",
    own: true,
    detail:
      "Un quai de gare la nuit : le morceau en cours est la gare, la suite est la ligne. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#6b5900", dark: "#ffd23f" },
    surfaces: {
      dark: {
        bg: "#181c1f",
        panel: "#262c30",
        border: "#47525a",
        text: "#f3f6f7",
        muted: "#bcc7cd",
        error: "#ffb0a6",
        ok: "#9be0b0",
        warningBg: "#4a4022",
        errorBg: "#4d302f",
        dangerText: "#181c1f",
        onAccent: "#181c1f",
      },
    },
    waves: ["#ffd23f", "#eef6f8", "#ffd23f"],
  },
  {
    id: "sento",
    label: "Sentō",
    own: true,
    detail:
      "Le bain public japonais : carrelage bleu, mont Fuji peint sur le mur et seau jaune. Le jour ou la nuit.",
    modes: ["dark", "light"],
    accent: { light: "#1c3d9e", dark: "#ffd147" },
    surfaces: {
      dark: {
        bg: "#0f2f38",
        panel: "#16323c",
        border: "#3a6470",
        text: "#eef8f8",
        muted: "#b8d2d7",
        error: "#ffb6ae",
        ok: "#a6e8bc",
        warningBg: "#414531",
        errorBg: "#443540",
        dangerText: "#10262d",
        onAccent: "#10262d",
      },
      light: {
        bg: "#e2f1f4",
        panel: "#fbfefe",
        border: "#b9dce3",
        text: "#0f3440",
        muted: "#2f4f59",
        error: "#961a14",
        ok: "#0f5630",
        warningBg: "#f6e6b8",
        errorBg: "#f8dbd8",
        dangerText: "#ffffff",
        onAccent: "#ffffff",
      },
    },
    waves: ["#2148b0", "#3fb0c9", "#ffd147"],
  },
  {
    id: "kabuki",
    label: "Kabuki",
    own: true,
    detail:
      "Le rideau du théâtre kabuki, à bandes noires, orange et vertes, derrière des panneaux sobres. Sombre seulement.",
    modes: ["dark"],
    accent: { light: "#4f6a17", dark: "#bfce6c" },
    surfaces: {
      dark: {
        bg: "#17130f",
        panel: "#211c17",
        border: "#4b4036",
        text: "#f7f0e2",
        muted: "#bfb19b",
        error: "#ff9d8a",
        ok: "#9fd8a8",
        warningBg: "#473620",
        errorBg: "#4f2a20",
        dangerText: "#1b1a0c",
        onAccent: "#1b1a0c",
      },
    },
    waves: ["#e06a34", "#bfce6c", "#f7f0e2"],
  },
  {
    id: "sashiko",
    label: "Sashiko",
    own: true,
    detail:
      "La toile indigo des vêtements de travail japonais, renforcée au fil blanc. Le clair est une toile écrue au fil bleu.",
    modes: ["dark", "light"],
    accent: { light: "#274b93", dark: "#f0dcae" },
    surfaces: {
      dark: {
        bg: "#16233f",
        panel: "#223459",
        border: "#4c638f",
        text: "#f4f0e6",
        muted: "#c0cbe0",
        error: "#ffb3a8",
        ok: "#aee0b4",
        warningBg: "#454552",
        errorBg: "#4a3a55",
        dangerText: "#16233f",
        onAccent: "#16233f",
      },
      light: {
        bg: "#dfe3ea",
        panel: "#f8f7f3",
        border: "#bcc6d8",
        text: "#1a2a4d",
        muted: "#46547a",
        error: "#a0211a",
        ok: "#14603a",
        warningBg: "#ece2c9",
        errorBg: "#f0d6d2",
        dangerText: "#ffffff",
        onAccent: "#ffffff",
      },
    },
    waves: ["#f0dcae", "#8fa8dc", "#f4f0e6"],
  },
];

/** High contrast (App.css): it comes before the palette, which it hides. */
const HIGH_CONTRAST: Record<Theme, Surfaces> = {
  light: {
    bg: "#ffffff",
    panel: "#ffffff",
    border: "#000000",
    text: "#000000",
    muted: "#262626",
    error: "#8c1d18",
    ok: "#0b5a24",
    warningBg: "#fff0b3",
    errorBg: "#ffe1de",
    dangerText: "#ffffff",
    onAccent: "#ffffff",
  },
  dark: {
    bg: "#000000",
    panel: "#000000",
    border: "#ffffff",
    text: "#ffffff",
    muted: "#e0e0e0",
    error: "#ffb4ab",
    ok: "#8be3a5",
    warningBg: "#3d3000",
    errorBg: "#4a1410",
    dangerText: "#000000",
    onAccent: "#000000",
  },
};

/** The palette of this id, or the base one for an id this version does not know. */
export function paletteOf(id: string): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}

/** The palette the page shows: the base one in high contrast, which hides the others. */
export function shownPalette(appearance: { palette?: PaletteId; highContrast: boolean }): Palette {
  return appearance.highContrast ? PALETTES[0] : paletteOf(appearance.palette ?? "base");
}

/**
 * The mode the page shows: the theme chosen (or Windows'), unless the
 * palette has only one, light (Papier) or dark (Néon, Terminal).
 */
export function themeOf(
  appearance: Pick<Appearance, "theme" | "highContrast"> & { palette?: PaletteId },
  systemDark: boolean,
): Theme {
  const wanted = resolveTheme(appearance.theme, systemDark);
  const { modes } = shownPalette(appearance);
  return modes.includes(wanted) ? wanted : modes[0];
}

/** The colours the page shows in `theme`: the palette's, or high contrast's. */
export function surfacesOf(
  appearance: { palette?: PaletteId; highContrast: boolean },
  theme: Theme,
): Surfaces {
  if (appearance.highContrast) return HIGH_CONTRAST[theme];
  const palette = shownPalette(appearance);
  // A mode the palette lacks is never shown (themeOf): its other one stands in.
  return palette.surfaces[theme] ?? palette.surfaces[palette.modes[0]] ?? HIGH_CONTRAST[theme];
}

/**
 * What choosing a palette changes: the palette, its main colour, its font
 * (Terminal's monospace); the font the previous one offered gives way to
 * the default one.
 */
export function choosePalette(
  appearance: Pick<Appearance, "palette" | "font">,
  id: PaletteId,
): Pick<Appearance, "palette" | "accent" | "font"> {
  const chosen = paletteOf(id);
  const before = paletteOf(appearance.palette).font;
  const font =
    chosen.font ??
    (before && appearance.font === before ? DEFAULT_APPEARANCE.font : appearance.font);
  return { palette: chosen.id, accent: chosen.accent.light, font };
}

/**
 * The appearance of a window always dark, the mini player's (KAN-78): a
 * palette without a dark mode (Papier) gives way to the base one.
 */
export function alwaysDark(appearance: Appearance): Appearance {
  return paletteOf(appearance.palette).modes.includes("dark")
    ? appearance
    : { ...appearance, palette: "base" };
}

/** The picture behind the panels when there is no other image (KAN-130), if the palette has one. */
export function sceneOf(appearance: { palette?: PaletteId; highContrast: boolean }): Scene | null {
  return shownPalette(appearance).scene ?? null;
}

/** The colours of the sound's waves (KAN-79): the palette's. */
export function wavesOf(appearance: {
  palette?: PaletteId;
  highContrast: boolean;
}): readonly string[] {
  return shownPalette(appearance).waves;
}

/**
 * Themes made in advance: one click sets the theme, the palette (KAN-117),
 * colours and font.
 */
export const PRESETS: {
  id: string;
  name: string;
  detail: string;
  set: Pick<Appearance, "theme" | "accent" | "font" | "highContrast" | "neon" | "palette">;
}[] = [
  {
    id: "kanade",
    name: "Kanade",
    detail: "Sombre et violet, par défaut",
    set: {
      theme: "dark",
      accent: "#7c3aed",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "base",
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
      palette: "base",
    },
  },
  {
    id: "neon",
    name: "Néon",
    detail: "Une lumière cyan qui passe",
    set: {
      theme: "dark",
      accent: "#b5176f",
      font: "nunito",
      highContrast: false,
      neon: { enabled: true, color: "#22d3ee", speed: "medium" },
      palette: "neon",
    },
  },
  {
    id: "papier",
    name: "Papier",
    detail: "Crème, encre bleue, à empattements",
    set: {
      theme: "light",
      accent: "#1f4fa8",
      font: "georgia",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "papier",
    },
  },
  {
    id: "foret",
    name: "Forêt",
    detail: "Vert sapin et lumière ambre",
    set: {
      theme: "dark",
      accent: "#276b33",
      font: "nunito",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "foret",
    },
  },
  {
    id: "momiji",
    name: "Momiji",
    detail: "L'automne au Japon",
    set: {
      theme: "dark",
      accent: "#b3380f",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "momiji",
    },
  },
  {
    id: "shibuya",
    name: "Shibuya",
    detail: "Une nuit de pluie à Tokyo",
    set: {
      theme: "dark",
      accent: "#0b6b82",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "shibuya",
    },
  },
  {
    id: "matsuri",
    name: "Matsuri",
    detail: "Un soir de fête d'été",
    set: {
      theme: "dark",
      accent: "#a8430c",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "matsuri",
    },
  },
  {
    id: "hifi",
    name: "Hi-fi 70",
    detail: "Bois et cadrans ambrés",
    set: {
      theme: "dark",
      accent: "#7a4d00",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "hifi",
    },
  },
  {
    id: "aurore",
    name: "Aurore",
    detail: "Une nuit polaire",
    set: {
      theme: "dark",
      accent: "#0b6b4a",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "aurore",
    },
  },
  {
    id: "kintsugi",
    name: "Kintsugi",
    detail: "La laque réparée à l'or",
    set: {
      theme: "dark",
      accent: "#7d5a14",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "kintsugi",
    },
  },
  {
    id: "train",
    name: "Dernier train",
    detail: "Un quai de gare la nuit",
    set: {
      theme: "dark",
      accent: "#6b5900",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "train",
    },
  },
  {
    id: "sento",
    name: "Sentō",
    detail: "Le bain public et le mont Fuji",
    set: {
      theme: "light",
      accent: "#1c3d9e",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "sento",
    },
  },
  {
    id: "kabuki",
    name: "Kabuki",
    detail: "Le rideau de scène à trois couleurs",
    set: {
      theme: "dark",
      accent: "#4f6a17",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "kabuki",
    },
  },
  {
    id: "sashiko",
    name: "Sashiko",
    detail: "L'indigo cousu au fil blanc",
    set: {
      theme: "dark",
      accent: "#274b93",
      font: "segoe",
      highContrast: false,
      neon: { enabled: false, color: "", speed: "medium" },
      palette: "sashiko",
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
      palette: "base",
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
      set.palette === appearance.palette &&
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

/** Contrast asked of text: AA, or AAA with high contrast. */
export function textRatio(highContrast: boolean): number {
  return highContrast ? 7 : 4.5;
}

/** The colours offered with a variant per mode: ACCENTS, then the palettes' own. */
const OFFERED: { light: string; dark: string }[] = [...ACCENTS, ...PALETTES.map((p) => p.accent)];

/** The offered colour kept as `accent`, with its variant per mode, if it is one. */
export function offeredAccent(accent: string): { light: string; dark: string } | undefined {
  return OFFERED.find((a) => a.light === accent);
}

/**
 * The main colour as the theme shows it, and the text on it. On the light
 * theme it must read against the panels (white text on it, it on a white
 * page); on the dark one against the dark panels (dark text on it). The
 * panels are the palette's (KAN-117), and so is the page, where the classic
 * layout has links: Hi-fi 70's wood is lighter than its panels (KAN-153).
 */
export function accentColors(
  appearance: Pick<Appearance, "accent" | "highContrast"> & { palette?: PaletteId },
  theme: Theme,
  glass: Glass | null = null,
): { accent: string; accentText: string } {
  const offered = offeredAccent(appearance.accent);
  const base = offered ? offered[theme] : appearance.accent;
  const surface = surfacesOf(appearance, theme);
  const ratio = textRatio(appearance.highContrast);
  const onPanel = readableOn(readableOn(base, surface.panel, ratio), surface.bg, ratio);
  // On Verre, it reads on the worst the glass can look too (KAN-116): a touch
  // lighter on the dark theme, darker on the light one, only if it must.
  const accent = glass?.level === "glass" ? readableOn(onPanel, glass.worst, ratio) : onPanel;
  // On the dark theme, the text on the accent is darker than the page.
  return { accent, accentText: surface.onAccent };
}

/** What floats, a menu, a notice: a step lighter than a panel in the dark (App.css, KAN-201). */
export function overlayOf(
  appearance: { palette?: PaletteId; highContrast: boolean },
  theme: Theme,
): string {
  const { text, panel } = surfacesOf(appearance, theme);
  return theme === "dark" && !appearance.highContrast ? mix(text, panel, 0.1) : panel;
}

/** The main colour there: a touch lighter in the dark, only if it must. */
export function overlayAccent(
  appearance: { palette?: PaletteId; highContrast: boolean },
  theme: Theme,
  accent: string,
): string {
  return readableOn(accent, overlayOf(appearance, theme), textRatio(appearance.highContrast));
}

/** The colour of a selected row: a little of the accent on the panel (App.css). */
export function selectedRow(
  accent: string,
  theme: Theme,
  highContrast: boolean,
  palette: PaletteId = "base",
): string {
  return mix(accent, surfacesOf({ palette, highContrast }, theme).panel, 0.22);
}

/** What shows behind the panels (AppearanceProvider); the neon is the appearance's. */
export interface Behind {
  /** The background image, the cover in its place, or the palette's scene. */
  image: boolean;
  /** The palette's scene, when it is the image. */
  scene?: Scene | null;
  /** Windows 11's Mica, shown only without an image. */
  mica: boolean;
}

/** The panels over a background, on Verre or Forte (KAN-116). */
export interface Glass {
  level: "glass" | "high";
  /** Black on the dark theme, white on the light one; a scene's own colour. */
  tint: string;
  /** How much of the tint, from 0 to 1, in hundredths. */
  opacity: number;
  /**
   * The worst the glass can look, the colour the text is sure to read on: a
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
  appearance: Pick<Appearance, "transparency" | "highContrast" | "backgroundDim" | "neon"> & {
    palette?: PaletteId;
  },
  theme: Theme,
  behind: Behind,
): Glass | null {
  const level = appearance.transparency;
  if (level === "low" || appearance.highContrast) return null;
  const dark = theme === "dark";
  // The text of the panels: the text, the grey text, errors and successes.
  // Verre keeps each readable on the glass, Forte the text alone.
  const colours = surfacesOf(appearance, theme);
  const readable =
    level === "glass" ? [colours.text, colours.muted, colours.error, colours.ok] : [colours.text];
  const anything = appearance.neon.enabled || behind.mica;
  const dim = appearance.backgroundDim / 100;
  if (behind.scene && !anything) return sceneGlass(behind.scene, level, dim, readable);
  const limit = greyLimit(readable, dark);
  // The worst under the panel, as a grey: a white image under the dark veil,
  // a black one under the light veil. The neon and Mica may be any colour,
  // as bright or as dark as can be. Saturated, an image never gets past them
  // (appearance.test.ts).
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

/** Contrast asked of what is not text: the drawing of a button, a bar (WCAG 1.4.11). */
const DRAWN_RATIO = 3;

/**
 * The Scène over the blurred cover of the track (KAN-158): Forte's glass on
 * all of it, whatever the transparency chosen. Just enough for the text to
 * read on any cover, all of it in the colour of the text; the main colour,
 * which draws the buttons and the bar there, never text, shows on it too.
 * Null in high contrast: no picture.
 */
export function coverLook(
  appearance: Appearance,
  theme: Theme,
): { glass: string; accent: string; accentText: string } | null {
  const neon = { ...appearance.neon, enabled: false };
  const forte = { ...appearance, neon, transparency: "high" } as const;
  const glass = glassOf(forte, theme, { image: true, mica: false });
  if (!glass) return null;
  const opacity = String(Math.round(glass.opacity * 100));
  const { accent, accentText } = accentColors(appearance, theme);
  return {
    glass: `color-mix(in srgb, ${glass.tint} ${opacity}%, transparent)`,
    // As the theme goes: what is written on it stays readable.
    accent: readableOn(accent, glass.worst, DRAWN_RATIO, theme === "dark" ? "#ffffff" : "#000000"),
    accentText,
  };
}

/**
 * The glass over a palette's scene (KAN-130), a dark one: in the scene's own
 * tint, just enough for its brightest colour under the veil.
 */
function sceneGlass(scene: Scene, level: Glass["level"], dim: number, readable: string[]): Glass {
  const grey = scene.brightest * (1 - dim);
  const under = toHex([grey, grey, grey]);
  let percent = LEAST_TINT[level] * 100;
  const worst = () => mix(scene.tint, under, percent / 100);
  while (readable.some((colour) => contrast(colour, worst()) < 4.5)) percent++;
  return { level, tint: scene.tint, opacity: percent / 100, worst: worst() };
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
  const palette = shownPalette(appearance);
  // The base palette is App.css itself; the others are src/themes.css.
  toggle(root, "palette", palette.id === "base" ? null : palette.id);
  toggle(root, "own", palette.own ? "true" : null);
  toggle(root, "contrast", appearance.highContrast ? "high" : null);
  toggle(root, "density", appearance.compact ? "compact" : null);
  toggle(root, "motion", appearance.reduceMotion ? "reduce" : null);
  root.dataset.layout = appearance.layout;
  toggle(root, "corners", appearance.corners === "square" ? "square" : null);
  toggle(root, "tint", appearance.coverTint && !appearance.highContrast ? "cover" : null);
  applyWidths(root, appearance.arrangement);
  set("--accent", accent);
  set("--accent-text", accentText);
  set("--overlay-accent", overlayAccent(appearance, theme, accent));
  set("--font", fontFamily(appearance.font));
  // Its letters are wide: App.css tightens the names of the list's columns.
  toggle(root, "font", appearance.font === "mono" ? "mono" : null);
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
    coverTint: flag(given.coverTint, fallback.coverTint),
    waves: flag(given.waves, fallback.waves),
    transparency: oneOf(given.transparency, TRANSPARENCIES, fallback.transparency),
    palette: oneOf(given.palette, PALETTES, fallback.palette),
    corners: oneOf(given.corners, CORNERS, fallback.corners),
    arrangement: checkedArrangement(given.arrangement),
    modules: checkedModules(given.modules),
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
