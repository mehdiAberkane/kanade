// The Appearance page's commands, faked for the browser preview and the
// tests (KAN-44): kept in memory and made safe as the Rust side does
// (library/appearance.rs, background.rs). Also the window's theme, zoom and
// Mica (KAN-46), which the preview imitates on the page itself.
import type { InvokeArgs } from "@tauri-apps/api/core";
import {
  CORNERS,
  DEFAULT_APPEARANCE,
  FONTS,
  LAYOUTS,
  NEON_SPEEDS,
  PALETTES,
  TEXT_SIZES,
  THEMES,
  TRANSPARENCIES,
  type Appearance,
  type Neon,
} from "../lib/appearance";
import { checkedArrangement } from "../lib/arrangement";
import { isHex } from "../lib/color";
import { checkedModules } from "../lib/modules";
import { NOT_MINE } from "./mockLibraries";

export interface MockAppearance {
  handle: (cmd: string, args?: InvokeArgs) => unknown;
  /** The calls that changed the window: its theme, its zoom and Mica. */
  window: {
    theme: string | null;
    zoom: number;
    mica: { on: boolean; dark: boolean } | null;
    /** Asked for by the Scène (KAN-158): the preview's own window does not grow. */
    fullScreen: boolean;
  };
}

/** `?background=light`: a light image to start with, to check the text on it. */
export type BackgroundScenario = "none" | "light";

export function backgroundScenario(search: string): BackgroundScenario {
  return new URLSearchParams(search).get("background") === "light" ? "light" : "none";
}

/** `?mica=unsupported`: a Windows without Mica (Windows 10). */
export function micaSupported(search: string): boolean {
  return new URLSearchParams(search).get("mica") !== "unsupported";
}

/** What the preview shows for Mica: the desktop's colours, blurred. */
const FAKE_MICA = {
  dark: "linear-gradient(135deg, #2a2533 0%, #1f2b34 60%, #262626 100%)",
  light: "linear-gradient(135deg, #eceef8 0%, #f5eee8 60%, #f1f1f1 100%)",
};

function oneOf<T extends string>(value: unknown, known: readonly { id: T }[], fallback: T): T {
  return known.find((k) => k.id === value)?.id ?? fallback;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

/** As the Rust side keeps it: an unknown value gives way to the default. */
export function sanitize(sent: Partial<Appearance> | undefined): Appearance {
  const d = DEFAULT_APPEARANCE;
  const s = sent ?? {};
  const neon: Partial<Neon> = s.neon ?? {};
  const hex = (value: unknown) =>
    typeof value === "string" && isHex(value) ? value.toLowerCase() : null;
  return {
    theme: oneOf(s.theme, THEMES, d.theme),
    accent: hex(s.accent) ?? d.accent,
    font: oneOf(s.font, FONTS, d.font),
    compact: s.compact === true,
    highContrast: s.highContrast === true,
    reduceMotion: s.reduceMotion === true,
    backgroundDim: clamp(s.backgroundDim, 0, 90, d.backgroundDim),
    neon: {
      enabled: neon.enabled === true,
      color: hex(neon.color) ?? "",
      speed: oneOf(neon.speed, NEON_SPEEDS, d.neon.speed),
    },
    zoom: clamp(s.zoom, 50, 300, d.zoom),
    layout: oneOf(s.layout, LAYOUTS, d.layout),
    textSize: TEXT_SIZES.find((t) => t.size === s.textSize)?.size ?? d.textSize,
    mica: s.mica === true,
    coverBackground: s.coverBackground === true,
    coverTint: s.coverTint === true,
    // Shown unless turned off, as an appearance kept before them (KAN-79).
    waves: s.waves !== false,
    transparency: oneOf(s.transparency, TRANSPARENCIES, d.transparency),
    palette: oneOf(s.palette, PALETTES, d.palette),
    corners: oneOf(s.corners, CORNERS, d.corners),
    arrangement: checkedArrangement(s.arrangement),
    modules: checkedModules(s.modules),
  };
}

function refuse(code: string): Promise<never> {
  // The Rust side rejects with its error, an object, as the libraries' mock.
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject({ code });
}

export function createMockAppearance(
  options: {
    background?: Uint8Array;
    /** The browser preview: the page zooms itself and imitates Mica. */
    zoomsPage?: boolean;
    /** False for a Windows without Mica. */
    mica?: boolean;
  } = {},
): MockAppearance {
  let appearance = DEFAULT_APPEARANCE;
  let background = options.background ?? new Uint8Array();
  const hasMica = options.mica ?? true;
  const window: MockAppearance["window"] = {
    theme: null,
    zoom: 1,
    mica: null,
    fullScreen: false,
  };

  function handle(cmd: string, args?: InvokeArgs): unknown {
    const named = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "appearance_get":
        return appearance;
      case "appearance_set":
        appearance = sanitize(named.appearance as Partial<Appearance> | undefined);
        return appearance;
      case "background_get":
        return background;
      case "background_set": {
        // The raw body: a JPEG, never a path.
        const jpeg = args instanceof Uint8Array ? args : null;
        if (!jpeg || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return refuse("not_an_image");
        background = jpeg.slice();
        return null;
      }
      case "background_clear":
        background = new Uint8Array();
        return null;
      case "plugin:window|set_theme":
        window.theme = (named.value as string | null | undefined) ?? null;
        return null;
      case "plugin:webview|set_webview_zoom":
        window.zoom = named.value as number;
        // The preview cannot zoom like WebView2: the page zooms itself.
        if (options.zoomsPage)
          document.documentElement.style.setProperty("zoom", String(window.zoom));
        return null;
      case "window_mica": {
        const on = named.on === true && hasMica;
        window.mica = on ? { on, dark: named.dark === true } : null;
        if (options.zoomsPage)
          document.documentElement.style.backgroundImage = on
            ? FAKE_MICA[named.dark === true ? "dark" : "light"]
            : "";
        return hasMica;
      }
      case "window_full_screen":
        window.fullScreen = named.on === true;
        return null;
      default:
        return NOT_MINE;
    }
  }

  return { handle, window };
}

/** A light picture (sky, sun, hills), as JPEG bytes, made in the browser. */
export function lightPicture(): Uint8Array {
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 900;
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  const sky = context.createLinearGradient(0, 0, 0, 900);
  sky.addColorStop(0, "#dbeafe");
  sky.addColorStop(1, "#fef9c3");
  context.fillStyle = sky;
  context.fillRect(0, 0, 1600, 900);
  context.fillStyle = "#fde68a";
  context.beginPath();
  context.arc(1250, 220, 120, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#bbf7d0";
  context.beginPath();
  context.ellipse(500, 900, 900, 260, 0, 0, Math.PI * 2);
  context.fill();
  const base64 = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}
