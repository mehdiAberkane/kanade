// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../lib/appearance";
import {
  backgroundScenario,
  createMockAppearance,
  lightPicture,
  micaSupported,
  sanitize,
} from "./mockAppearance";
import { NOT_MINE } from "./mockLibraries";

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty("zoom");
  document.documentElement.style.removeProperty("background-image");
});

describe("the fake appearance", () => {
  it("keeps what it is sent, made safe as the Rust side does", () => {
    const mock = createMockAppearance();
    expect(mock.handle("appearance_get")).toEqual(DEFAULT_APPEARANCE);
    const kept = mock.handle("appearance_set", {
      appearance: {
        theme: "dark",
        accent: "#2563EB",
        font: "atkinson",
        compact: true,
        highContrast: true,
        reduceMotion: true,
        backgroundDim: 140,
        neon: { enabled: true, color: "#22D3EE", speed: "fast" },
        zoom: 20,
        layout: "classic",
        textSize: 130,
        mica: true,
        coverBackground: true,
        coverTint: true,
        waves: false,
        transparency: "high",
        palette: "terminal",
        corners: "square",
        arrangement: { player: "left", menu: "right", menuWidth: 5, nowWidth: null },
        modules: {
          columns: [
            ["library", "queue"],
            ["equalizer", "player"],
          ],
          folded: ["queue", "waves", "player"],
          hidden: [],
        },
      },
    });
    expect(kept).toEqual({
      theme: "dark",
      accent: "#2563eb",
      font: "atkinson",
      compact: true,
      highContrast: true,
      reduceMotion: true,
      backgroundDim: 90,
      neon: { enabled: true, color: "#22d3ee", speed: "fast" },
      zoom: 50,
      layout: "classic",
      textSize: 130,
      mica: true,
      coverBackground: true,
      coverTint: true,
      waves: false,
      transparency: "high",
      palette: "terminal",
      corners: "square",
      arrangement: { player: "left", menu: "right", menuWidth: 180, nowWidth: null },
      modules: {
        columns: [
          ["library", "queue"],
          ["equalizer", "player"],
        ],
        folded: ["player", "queue"],
        hidden: [],
      },
    });
    expect(mock.handle("appearance_get")).toEqual(kept);
    expect(sanitize(undefined)).toEqual(DEFAULT_APPEARANCE);
    expect(sanitize({ theme: "sepia", accent: "red", backgroundDim: "a lot" } as never)).toEqual(
      DEFAULT_APPEARANCE,
    );
    // A text size of its own, or a box that is not a boolean: the default.
    expect(
      sanitize({ textSize: 120, mica: "yes", coverBackground: 1, coverTint: 1 } as never),
    ).toEqual(DEFAULT_APPEARANCE);
    // The waves are shown unless turned off (KAN-79).
    expect(sanitize({ waves: 0 } as never).waves).toBe(true);
    // Verre unless another transparency is known (KAN-116).
    expect(sanitize({ transparency: "opaque" } as never).transparency).toBe("glass");
    // A palette of Todoom's, the base one otherwise (KAN-117).
    expect(sanitize({ palette: "aurora" } as never).palette).toBe("base");
    // Round unless straight corners are chosen (KAN-150).
    expect(sanitize({ corners: "bevelled" } as never).corners).toBe("round");
    // Each block of Modules has one place, or all their first one (KAN-157).
    expect(sanitize({ modules: { columns: [["player"]] } } as never)).toEqual(DEFAULT_APPEARANCE);
  });

  it("notes the full screen the Scène asks for (KAN-158)", () => {
    const mock = createMockAppearance();
    expect(mock.window.fullScreen).toBe(false);
    expect(mock.handle("window_full_screen", { on: true })).toBeNull();
    expect(mock.window.fullScreen).toBe(true);
    mock.handle("window_full_screen", { on: false });
    expect(mock.window.fullScreen).toBe(false);
  });

  it("keeps a JPEG as the background, refuses anything else", async () => {
    const mock = createMockAppearance();
    expect(mock.handle("background_get")).toEqual(new Uint8Array());
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    expect(mock.handle("background_set", jpeg)).toBeNull();
    jpeg[3] = 0; // a copy was kept
    expect(mock.handle("background_get")).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));
    await expect(mock.handle("background_set", new Uint8Array([0x3c]))).rejects.toEqual({
      code: "not_an_image",
    });
    await expect(mock.handle("background_set", { path: "C:/fond.jpg" })).rejects.toEqual({
      code: "not_an_image",
    });
    expect(mock.handle("background_clear")).toBeNull();
    expect(mock.handle("background_get")).toEqual(new Uint8Array());
  });

  it("records the window's theme and zoom, and zooms the preview's page", () => {
    const mock = createMockAppearance({ zoomsPage: true });
    mock.handle("plugin:window|set_theme", { value: "dark" });
    mock.handle("plugin:webview|set_webview_zoom", { value: 1.5 });
    expect(mock.window).toEqual({ theme: "dark", zoom: 1.5, fullScreen: false, mica: null });
    expect(document.documentElement.style.getPropertyValue("zoom")).toBe("1.5");
    mock.handle("plugin:window|set_theme", {});
    expect(mock.window.theme).toBeNull();

    const tests = createMockAppearance();
    tests.handle("plugin:webview|set_webview_zoom", { value: 2 });
    expect(document.documentElement.style.getPropertyValue("zoom")).toBe("1.5");
    expect(tests.handle("tracks_list")).toBe(NOT_MINE);
  });

  it("puts Mica behind the preview's page where Windows has it", () => {
    const style = document.documentElement.style;
    const mock = createMockAppearance({ zoomsPage: true });
    expect(mock.handle("window_mica", { on: true, dark: true })).toBe(true);
    expect(mock.window.mica).toEqual({ on: true, dark: true });
    expect(style.backgroundImage).toContain("rgb(42, 37, 51)");
    mock.handle("window_mica", { on: true, dark: false });
    expect(style.backgroundImage).toContain("rgb(236, 238, 248)");
    mock.handle("window_mica", { on: false, dark: false });
    expect(mock.window.mica).toBeNull();
    expect(style.backgroundImage).toBe("");

    // Windows 10: refused, and the page keeps its own background.
    const old = createMockAppearance({ zoomsPage: true, mica: false });
    expect(old.handle("window_mica", { on: true, dark: true })).toBe(false);
    expect(old.window.mica).toBeNull();
    expect(style.backgroundImage).toBe("");
    // The component tests: nothing drawn on the page.
    const tests = createMockAppearance();
    expect(tests.handle("window_mica", { on: true, dark: true })).toBe(true);
    expect(style.backgroundImage).toBe("");
    expect(tests.handle("window_mica")).toBe(true);
    expect(tests.window.mica).toBeNull();

    expect(micaSupported("?mica=unsupported")).toBe(false);
    expect(micaSupported("?db=empty")).toBe(true);
  });

  it("starts with a light picture when the address asks for it", () => {
    expect(backgroundScenario("?background=light")).toBe("light");
    expect(backgroundScenario("?db=empty")).toBe("none");
    // jsdom draws nothing: a stand-in canvas that answers a tiny JPEG.
    const context = {
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      fillStyle: "",
    };
    vi.spyOn(document, "createElement").mockReturnValue({
      getContext: () => context,
      toDataURL: () => `data:image/jpeg;base64,${btoa("\xff\xd8\xff")}`,
    } as unknown as HTMLElement);
    expect([...lightPicture()]).toEqual([0xff, 0xd8, 0xff]);
  });
});
