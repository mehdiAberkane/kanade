// @vitest-environment jsdom
// The Appearance page (KAN-44) as a user meets it: the whole App rendered,
// the Rust side answered by the fake backend of the browser preview, the
// window's theme and zoom recorded by it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockAppearance, type MockAppearance } from "../dev/mockAppearance";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import {
  cacheAppearance,
  DEFAULT_APPEARANCE,
  ROW_HEIGHTS,
  rowHeight,
  type Appearance,
} from "../lib/appearance";
import type { TrackRow } from "../lib/tracks";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

let libraries: MockLibraries | undefined;
let appearance: MockAppearance;

/** The fake Rust side; `overrides` answer some commands in its place. */
function backend(overrides: Partial<Record<string, (args: unknown) => unknown>> = {}) {
  const calls: string[] = [];
  libraries = createMockLibraries({ stepMs: 5, trackScale: 0.01 });
  mockIPC(
    (cmd, args) => {
      calls.push(cmd);
      const override = overrides[cmd];
      if (override) return override(args);
      if (cmd === "app_version") return "1.2.3";
      return handleMockCommand(cmd, args, { libraries, appearance });
    },
    { shouldMockEvents: true },
  );
  mockWindows("main");
  return { calls };
}

/** As kept by the Rust side, before Kanade starts. */
function saved(change: Partial<Appearance>) {
  const kept = { ...DEFAULT_APPEARANCE, ...change };
  appearance.handle("appearance_set", { appearance: kept });
  // And shown at the launch, as the window's storage keeps it.
  cacheAppearance(kept);
}

/**
 * A fresh App (a restart): modules imported again. `image` stands in for
 * the reduction of the picked file, which jsdom cannot draw.
 */
type ImageModule = typeof import("../lib/image");

async function renderApp(image?: (module: ImageModule) => Promise<Uint8Array>) {
  vi.resetModules();
  if (image) {
    vi.doMock("../lib/image", async (original) => {
      const real = await original<ImageModule>();
      return { ...real, imageToBackground: () => image(real) };
    });
  }
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  const view = rtl.render(<App />);
  return { ...rtl, view, user: userEvent.setup() };
}

/** Réglages › Apparence, once the saved appearance is read. */
async function openAppearance(image?: (module: ImageModule) => Promise<Uint8Array>) {
  const app = await renderApp(image);
  const { screen, user } = app;
  await user.click(screen.getByRole("button", { name: "Réglages" }));
  await app.waitFor(() => {
    expect(
      screen.getByRole("button", { name: "Revenir à l'apparence par défaut…" }),
    ).toHaveProperty("disabled", false);
  });
  // Another one once a layout has drawn the page anew.
  const summary = () =>
    app.within(screen.getByRole("navigation", { name: "Sommaire des réglages" }));
  const current = () => summary().getByRole("button", { current: true }).textContent;
  /** One of its three sections, from the summary (KAN-171). */
  const section = (name: "Thème" | "Disposition" | "Confort") =>
    user.click(summary().getByRole("button", { name }));
  /** A part of « Personnaliser », opened when it is not. */
  const part = async (name: string) => {
    if (current() !== "Thème") await section("Thème");
    const head = screen.getByRole("button", { name: new RegExp(`^${name} `) });
    if (head.ariaExpanded === "false") await user.click(head);
  };
  /** Ticked or not, in Confort. */
  const comfort = async (name: string | RegExp) => {
    await section("Confort");
    await user.click(screen.getByRole("checkbox", { name }));
  };
  return { ...app, section, current, part, comfort };
}

const root = () => document.documentElement;
const variable = (name: string) => root().style.getPropertyValue(name);

beforeEach(() => {
  appearance = createMockAppearance();
  let made = 0;
  URL.createObjectURL = () => `blob:fond-${String(++made)}`;
  URL.revokeObjectURL = () => undefined;
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.doUnmock("../lib/image");
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  localStorage.clear();
  for (const name of root().getAttributeNames()) {
    if (name.startsWith("data-") || name === "style") root().removeAttribute(name);
  }
});

describe("Réglages › Apparence", () => {
  it("shows each change at once, keeps it, and finds it again after a restart", async () => {
    const { calls } = backend();
    const { screen, user, waitFor, view, fireEvent, section, part, comfort } =
      await openAppearance();
    expect(screen.getByRole("heading", { level: 2, name: "Thème" })).toBeTruthy();
    await part("Clair ou sombre");
    // Dark by default since the médiathèque (KAN-66).
    expect(root().dataset.theme).toBe("dark");

    await user.click(screen.getByRole("radio", { name: "Clair" }));
    expect(root().dataset.theme).toBe("light");
    await waitFor(() => {
      expect(appearance.window.theme).toBe("light");
      expect(appearance.handle("appearance_get")).toMatchObject({ theme: "light" });
    });
    await user.click(screen.getByRole("radio", { name: "Comme Windows" }));
    await waitFor(() => {
      expect(appearance.window.theme).toBeNull();
    });
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    // The layout (KAN-66): the classic one, then the médiathèque again.
    await section("Disposition");
    await user.click(screen.getByRole("radio", { name: /^Classique/ }));
    expect(root().dataset.layout).toBe("classic");
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: /^Médiathèque/ }));
    expect(root().dataset.layout).toBe("library");
    expect(screen.getByRole("navigation", { name: "Pages" })).toBeTruthy();
    await comfort(/Affichage compact/);
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ theme: "light", compact: true });
    });
    // Changes in a row are kept once, when they rest: made at once here, as
    // the time between two clicks depends on the machine.
    const saves = () => calls.filter((c) => c === "appearance_set").length;
    await part("Clair ou sombre");
    const before = saves();
    fireEvent.click(screen.getByRole("radio", { name: "Sombre" }));
    fireEvent.click(screen.getByRole("radio", { name: "Comme Windows" }));
    fireEvent.click(screen.getByRole("radio", { name: "Clair" }));
    await waitFor(() => {
      expect(saves()).toBe(before + 1);
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(saves()).toBe(before + 1);

    // A restart: the saved appearance, the list's rows compact.
    view.unmount();
    root().removeAttribute("data-theme");
    const again = await renderApp();
    await again.waitFor(() => {
      expect(root().dataset.density).toBe("compact");
    });
    expect(root().dataset.theme).toBe("light");
    const rows = await again.screen.findAllByRole("row");
    const body = rows.filter((row) => row.style.top !== "");
    expect(body[1].style.top).toBe(`${String(ROW_HEIGHTS.airy.compact)}px`);
  });

  it("changes the main colour, the font, the contrast and the animations", async () => {
    backend();
    const { screen, user, fireEvent, part, comfort } = await openAppearance();
    await part("Clair ou sombre");
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    await part("Couleur principale");
    await user.click(screen.getByRole("radio", { name: "Bleu" }));
    expect(screen.getByRole("button", { name: "Couleur principale Bleu" })).toBeTruthy();
    expect(variable("--accent")).toBe("#2563eb");
    expect(screen.getByText(/Chaque couleur a sa variante/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Autre couleur"), { target: { value: "#ffff00" } });
    expect(variable("--accent")).not.toBe("#ffff00");
    expect(screen.getByText(/Ta couleur est un peu foncée/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Couleur principale #ffff00" })).toBeTruthy();
    await part("Clair ou sombre");
    await user.click(screen.getByRole("radio", { name: "Sombre" }));
    await part("Couleur principale");
    fireEvent.change(screen.getByLabelText("Autre couleur"), { target: { value: "#1e3a8a" } });
    expect(screen.getByText(/Ta couleur est un peu éclaircie/)).toBeTruthy();

    await part("Police");
    await user.click(screen.getByRole("radio", { name: /Nunito/ }));
    expect(variable("--font")).toMatch(/^Nunito/);
    await comfort("Contraste élevé");
    expect(root().dataset.contrast).toBe("high");
    await comfort("Réduire les animations");
    expect(root().dataset.motion).toBe("reduce");
    await comfort("Réduire les animations");
    expect(root().dataset.motion).toBeUndefined();
  });

  it("shows the sound's waves around the position unless turned off (KAN-79)", async () => {
    backend();
    const { screen, user, waitFor, section } = await openAppearance();
    await section("Confort");
    const waves = screen.getByRole("checkbox", {
      name: "Ondes du son autour de la position du morceau",
    });
    expect(waves).toHaveProperty("checked", true);
    await user.click(waves);
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ waves: false });
    });
    await user.click(screen.getByRole("checkbox", { name: "Réduire les animations" }));
    expect(waves).toHaveProperty("disabled", true);
  });

  it("shows its three sections one at a time, « Précédent » going back (KAN-171)", async () => {
    backend();
    const { screen, user, section, current } = await openAppearance();
    /** The section's title, then those of its blocks. */
    const headings = () =>
      [...document.querySelectorAll(".settings-parts :is(h2, h3)")].map((h) => h.textContent);
    expect(current()).toBe("Thème");
    expect(headings()).toEqual(["Thème", "Thèmes tout faits", "Personnaliser"]);
    await section("Disposition");
    expect(headings()).toEqual(["Disposition", "Choisir une disposition", "Place des blocs"]);
    // Chosen from the summary, the keyboard stays there.
    expect(document.activeElement?.textContent).toBe("Disposition");
    await section("Confort");
    const comfort = ["Confort", "Taille du texte", "Zoom", "Lisibilité", "Animations"];
    expect(headings()).toEqual(comfort);
    // Chosen again, it is where the window is.
    await section("Confort");
    await user.click(screen.getByRole("button", { name: "Page précédente" }));
    expect(current()).toBe("Disposition");
    await user.click(screen.getByRole("button", { name: "Page précédente" }));
    expect(current()).toBe("Thème");
    // A search finds them, each whole.
    await user.type(screen.getByRole("searchbox", { name: "Rechercher un réglage" }), "zoom");
    expect(headings()).toEqual(comfort);
  });

  it("opens one part of the theme at a time, each saying what it holds (KAN-179)", async () => {
    backend();
    const { screen, user, within } = await openAppearance();
    const parts = within(screen.getByRole("group", { name: "Personnaliser" }));
    const heads = () => parts.getAllByRole("button", { expanded: false });
    expect(heads().map((h) => h.textContent)).toEqual([
      "Clair ou sombre Sombre",
      "Palette Base",
      "Couleur principale Violet",
      "Police Segoe UI",
      "Fond d'écran Aucune image",
      "Effet néon Éteint",
      "Coins Arrondis",
    ]);
    await user.click(heads()[1]);
    expect(parts.getByRole("radiogroup", { name: "Palette" })).toBeTruthy();
    await user.click(parts.getByRole("button", { name: "Police Segoe UI" }));
    expect(parts.queryByRole("radiogroup", { name: "Palette" })).toBeNull();
    expect(parts.getByRole("radiogroup", { name: "Police" })).toBeTruthy();
    await user.click(parts.getByRole("button", { name: "Police Segoe UI" }));
    expect(parts.queryByRole("radiogroup")).toBeNull();
    // A whole theme changes them together.
    await user.click(screen.getByRole("button", { name: /^Papier/ }));
    expect(heads().map((h) => h.textContent)).toEqual([
      "Clair ou sombre Clair",
      "Palette Papier",
      "Couleur principale Papier",
      "Police Georgia",
      "Fond d'écran Aucune image",
      "Effet néon Éteint",
      "Coins Arrondis",
    ]);
  });

  it("applies a theme made in advance in one click", async () => {
    backend();
    const { screen, user } = await openAppearance();
    const kanade = screen.getByRole("button", { name: /^Kanade/ });
    expect(kanade.getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: /^Néon/ }));
    expect(screen.getByRole("button", { name: /^Néon/ }).getAttribute("aria-pressed")).toBe("true");
    expect(kanade.getAttribute("aria-pressed")).toBe("false");
    expect(root().dataset.theme).toBe("dark");
    expect(variable("--neon")).toBe("#22d3ee");
    expect(document.querySelector(".neon")).not.toBeNull();
    expect(root().dataset.backdrop).toBe("");
    await user.click(screen.getByRole("button", { name: /^Très lisible/ }));
    expect(root().dataset.contrast).toBe("high");
    expect(document.querySelector(".backdrop")).toBeNull();
    expect(root().dataset.backdrop).toBeUndefined();
  });

  it("dresses the window in one of Todoom's palettes, its colour offered (KAN-117)", async () => {
    backend();
    const { screen, user, waitFor, within, part, comfort } = await openAppearance();
    await part("Palette");
    const palette = (name: RegExp) =>
      within(screen.getByRole("radiogroup", { name: "Palette" })).getByRole("radio", { name });
    expect(palette(/^Base/)).toHaveProperty("checked", true);
    expect(root().dataset.palette).toBeUndefined();

    // Its own colour comes with it, first of the main colours, and is kept.
    await user.click(palette(/^Forêt/));
    expect(root().dataset.palette).toBe("foret");
    await part("Couleur principale");
    expect(screen.getByRole("radio", { name: "Forêt" })).toHaveProperty("checked", true);
    expect(screen.getByRole("button", { name: "Couleur principale Forêt" })).toBeTruthy();
    expect(variable("--accent")).toBe("#e0a43a");
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({
        palette: "foret",
        accent: "#276b33",
      });
    });
    // Changed afterwards, the palette stays.
    await user.click(screen.getByRole("radio", { name: "Bleu" }));
    expect(root().dataset.palette).toBe("foret");
    expect(screen.getByRole("button", { name: "Palette Forêt" })).toBeTruthy();

    // Terminal: dark only, whatever the theme, and its font.
    await part("Clair ou sombre");
    await user.click(screen.getByRole("radio", { name: "Comme Windows" }));
    await part("Palette");
    expect(palette(/^Forêt/)).toHaveProperty("checked", true);
    await user.click(palette(/^Terminal/));
    expect(root().dataset.theme).toBe("dark");
    expect(variable("--font")).toMatch(/^ui-monospace/);
    await part("Police");
    expect(screen.getByRole("radio", { name: /^Chasse fixe/ })).toHaveProperty("checked", true);
    await part("Clair ou sombre");
    expect(screen.getByText(/La palette Terminal est sombre seulement/)).toBeTruthy();
    await waitFor(() => {
      expect(appearance.window.theme).toBe("dark");
    });
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    expect(root().dataset.theme).toBe("dark");

    // Papier: light only; Terminal's font goes with it.
    await part("Palette");
    await user.click(palette(/^Papier/));
    expect(root().dataset.theme).toBe("light");
    expect(variable("--font")).toMatch(/^"Segoe UI"/);
    expect(screen.getByText(/Un bureau de papier crème/)).toBeTruthy();
    await part("Clair ou sombre");
    expect(screen.getByText(/La palette Papier est claire seulement/)).toBeTruthy();

    // High contrast comes first.
    await comfort("Contraste élevé");
    expect(root().dataset.palette).toBeUndefined();
    await part("Palette");
    expect(screen.getByText(/la palette laisse la place au noir et blanc/)).toBeTruthy();
    await comfort("Contraste élevé");
    expect(root().dataset.palette).toBe("papier");
    await part("Palette");

    // A theme made in advance chooses its palette too.
    await user.click(screen.getByRole("button", { name: /^Kanade/ }));
    expect(palette(/^Base/)).toHaveProperty("checked", true);
    expect(root().dataset.palette).toBeUndefined();
    await user.click(screen.getByRole("button", { name: /^Néon/ }));
    expect(palette(/^Néon/)).toHaveProperty("checked", true);
    expect(root().dataset.palette).toBe("neon");
  });

  it("shows Shibuya's street behind glass panels, until an image takes its place (KAN-130)", async () => {
    backend();
    const { screen, user, waitFor, fireEvent, part, comfort } = await openAppearance(() =>
      Promise.resolve(JPEG),
    );
    const backdrop = () => document.querySelector<HTMLElement>(".backdrop-image");
    const preview = () => document.querySelector<HTMLElement>(".background-preview");
    const mica = () => screen.getByRole("checkbox", { name: /Effet Mica/ });
    await part("Fond d'écran");
    await waitFor(() => {
      expect(mica()).toHaveProperty("disabled", false);
    });
    await part("Palette");
    await user.click(screen.getByRole("radio", { name: "Shibuya" }));
    expect(root().dataset.palette).toBe("shibuya");
    expect(root().dataset.backdrop).toBe("");
    expect(backdrop()?.style.backgroundImage).toContain("shibuya.svg");
    // Glass of night blue, less of it than over any image.
    expect(variable("--glass-tint")).toBe("#071426");
    expect(variable("--glass")).toBe("39%");
    expect(screen.getByRole("button", { name: "Fond d'écran Décor de la palette" })).toBeTruthy();
    await part("Fond d'écran");
    expect(preview()?.style.backgroundImage).toContain("shibuya.svg");
    expect(screen.getByText(/Le décor vient de la palette Shibuya/)).toBeTruthy();
    expect(screen.getByRole("slider", { name: /^Assombrissement/ })).toHaveProperty(
      "disabled",
      false,
    );
    expect(mica()).toHaveProperty("disabled", true);
    expect(screen.getByText("Pas avec cette palette, qui a son propre décor.")).toBeTruthy();

    // An image of one's own takes its place, and the glass of any image.
    fireEvent.change(screen.getByLabelText("Image de fond"), {
      target: { files: [new File(["x"], "fond.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(backdrop()?.style.backgroundImage).toContain("blob:fond-");
    });
    expect(variable("--glass-tint")).toBe("#000000");
    expect(screen.queryByText(/Le décor vient de la palette/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retirer l'image" }));
    await waitFor(() => {
      expect(backdrop()?.style.backgroundImage).toContain("shibuya.svg");
    });

    // High contrast first; then another palette: nothing behind.
    await comfort("Contraste élevé");
    expect(backdrop()).toBeNull();
    expect(root().dataset.backdrop).toBeUndefined();
    await comfort("Contraste élevé");
    expect(backdrop()).not.toBeNull();
    await part("Fond d'écran");
    await user.click(screen.getByRole("button", { name: /^Momiji/ }));
    expect(root().dataset.palette).toBe("momiji");
    expect(backdrop()).toBeNull();
    expect(variable("--accent")).toBe("#ff7640");
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({
        palette: "momiji",
        accent: "#b3380f",
      });
    });
  });

  it("lights the neon in the colour and at the speed chosen", async () => {
    backend();
    const { screen, user, fireEvent, part, comfort } = await openAppearance();
    await part("Effet néon");
    const cyan = screen.getByRole("radio", { name: "Cyan" });
    expect(cyan).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("checkbox", { name: /Une lumière qui passe/ }));
    expect(document.querySelector(".neon")).not.toBeNull();
    expect(variable("--neon")).toBe(variable("--accent"));

    await user.click(cyan);
    expect(variable("--neon")).toBe("#22d3ee");
    fireEvent.change(screen.getByLabelText("Autre couleur du néon"), {
      target: { value: "#ff00aa" },
    });
    expect(variable("--neon")).toBe("#ff00aa");
    await user.click(screen.getByRole("radio", { name: "Couleur principale" }));
    expect(variable("--neon")).toBe(variable("--accent"));
    await user.click(screen.getByRole("radio", { name: "Rapide" }));
    expect(variable("--neon-duration")).toBe("7s");

    await comfort("Réduire les animations");
    await part("Effet néon");
    expect(screen.getByText(/la lumière reste immobile/)).toBeTruthy();
  });

  it("sets a background image, veils it, then removes it", async () => {
    const { calls } = backend();
    const { screen, user, waitFor, fireEvent, part } = await openAppearance(() =>
      Promise.resolve(JPEG),
    );
    await part("Fond d'écran");
    const preview = () => document.querySelector<HTMLElement>(".background-preview");
    const dim = screen.getByRole("slider", { name: /^Assombrissement/ });
    expect(dim).toHaveProperty("disabled", true);
    expect(preview()?.textContent).toBe("Aucune image");

    const picker = screen.getByLabelText<HTMLInputElement>("Image de fond");
    const opened = vi.spyOn(picker, "click");
    await user.click(screen.getByRole("button", { name: "Choisir une image…" }));
    expect(opened).toHaveBeenCalled();
    fireEvent.change(picker, {
      target: { files: [new File(["x"], "fond.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(preview()?.style.backgroundImage).toContain("blob:fond-");
    });
    expect(appearance.handle("background_get")).toEqual(JPEG);
    expect(screen.getByRole("button", { name: "Fond d'écran Ton image" })).toBeTruthy();
    expect(document.querySelector(".backdrop-image")).not.toBeNull();
    expect(root().dataset.backdrop).toBe("");
    fireEvent.change(picker, { target: { files: [] } });

    expect(dim).toHaveProperty("disabled", false);
    fireEvent.change(dim, { target: { value: "70" } });
    // Dark on the dark theme, the default.
    expect(variable("--veil")).toBe("rgb(0 0 0 / 70%)");
    expect(screen.getByText("70 %")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Retirer l'image" }));
    await waitFor(() => {
      expect(preview()?.textContent).toBe("Aucune image");
    });
    expect(calls).toContain("background_clear");
    expect(document.querySelector(".backdrop")).toBeNull();
  });

  it("saves a change still waiting when the page goes away, never later", async () => {
    backend();
    const { screen, user, view, part } = await openAppearance();
    await part("Clair ou sombre");
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    // Gone before its save: made now, so that it never reaches what comes next.
    view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(appearance.handle("appearance_get")).toMatchObject({ theme: "light" });
  });

  it("lets the image through the panels as chosen, Verre by default (KAN-116)", async () => {
    backend();
    appearance.handle("background_set", JPEG);
    const { screen, user, waitFor, fireEvent, part, comfort } = await openAppearance();
    await part("Fond d'écran");
    // Black, just enough of it for a white image under the default veil,
    // once the appearance is read (a loaded machine answers late).
    await waitFor(() => {
      expect(root().dataset.glass).toBe("glass");
      expect(variable("--glass")).toBe("61%");
    });
    expect(screen.getByRole("radio", { name: /^Verre/ })).toHaveProperty("checked", true);
    expect(variable("--glass-tint")).toBe("#000000");
    // The violet reads on the worst the glass can look: a touch lighter.
    expect(variable("--accent")).not.toBe("#a78bfa");

    // A darker veil needs less tint, down to what keeps the panels in view.
    fireEvent.change(screen.getByRole("slider", { name: /^Assombrissement/ }), {
      target: { value: "70" },
    });
    expect(variable("--glass")).toBe("30%");
    await user.click(screen.getByRole("radio", { name: /^Forte/ }));
    expect(root().dataset.glass).toBe("high");
    expect(variable("--glass")).toBe("15%");
    expect(variable("--accent")).toBe("#a78bfa");

    await user.click(screen.getByRole("radio", { name: /^Légère/ }));
    expect(root().dataset.glass).toBeUndefined();
    expect(variable("--glass")).toBe("");
    expect(variable("--glass-tint")).toBe("");
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ transparency: "low" });
    });

    // In high contrast, the panel at 84 %, whatever is chosen.
    await user.click(screen.getByRole("radio", { name: /^Verre/ }));
    expect(root().dataset.glass).toBe("glass");
    await comfort("Contraste élevé");
    expect(root().dataset.glass).toBeUndefined();
    await part("Fond d'écran");
    expect(
      screen.getByText(/En contraste élevé, les panneaux restent presque opaques/),
    ).toBeTruthy();
    await comfort("Contraste élevé");
    expect(root().dataset.glass).toBe("glass");
    await part("Fond d'écran");

    // Nothing behind, no glass.
    await user.click(screen.getByRole("button", { name: "Retirer l'image" }));
    await waitFor(() => {
      expect(root().dataset.backdrop).toBeUndefined();
    });
    expect(root().dataset.glass).toBeUndefined();
  });

  it("gives the panels straight corners, and keeps them (KAN-150)", async () => {
    backend();
    const { screen, user, waitFor, within, view, part } = await openAppearance();
    await part("Coins");
    const corners = () => screen.getByRole("radiogroup", { name: "Coins" });
    const corner = (name: string) => within(corners()).getByRole("radio", { name });
    expect(corner("Arrondis")).toHaveProperty("checked", true);
    expect(root().dataset.corners).toBeUndefined();

    await user.click(corner("Droits"));
    expect(root().dataset.corners).toBe("square");
    expect(corner("Droits")).toHaveProperty("checked", true);
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ corners: "square" });
    });

    // Terminal has no others: the page says so, the choice stays.
    const terminal = /La palette Terminal n'a que des coins droits/;
    expect(screen.queryByText(terminal)).toBeNull();
    await part("Palette");
    await user.click(screen.getByRole("radio", { name: /^Terminal/ }));
    await part("Coins");
    expect(screen.getByText(terminal)).toBeTruthy();
    await part("Palette");
    await user.click(screen.getByRole("radio", { name: /^Base/ }));
    expect(root().dataset.corners).toBe("square");
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ palette: "base" });
    });

    // A restart: there from the first render, then as kept.
    view.unmount();
    root().removeAttribute("data-corners");
    const again = await openAppearance();
    expect(root().dataset.corners).toBe("square");
    await again.part("Coins");
    await again.user.click(corner("Arrondis"));
    expect(root().dataset.corners).toBeUndefined();
  });

  it("moves the médiathèque's blocks, keeps them, and puts them back (KAN-155)", async () => {
    backend();
    const { screen, user, waitFor, within, view, section } = await openAppearance();
    await section("Disposition");
    const place = (group: string, name: string) =>
      within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name });
    const reset = () => screen.getByRole("button", { name: "Remettre la disposition d'origine" });
    const picture = () =>
      screen.getByRole("img", { name: /^De gauche à droite/ }).getAttribute("aria-label");
    expect(place("Place du lecteur", "En bas")).toHaveProperty("checked", true);
    expect(place("Place du menu", "À gauche")).toHaveProperty("checked", true);
    expect(picture()).toBe(
      "De gauche à droite : le menu, la page, « En cours », le lecteur en bas.",
    );
    expect(reset()).toHaveProperty("disabled", true);

    await user.click(place("Place du lecteur", "En haut"));
    await user.click(place("Place du menu", "À droite"));
    expect(picture()).toBe(
      "De gauche à droite : « En cours », la page, le menu, le lecteur en haut.",
    );
    const choice = place("Place du lecteur", "À droite");
    await user.click(choice);
    expect(picture()).toBe("De gauche à droite : la page, le menu, le lecteur.");
    // The page is the same one, wherever the blocks go: the choice has the focus.
    expect(document.activeElement).toBe(choice);
    expect(screen.getByText(/Le lecteur en colonne montre aussi la pochette/)).toBeTruthy();

    // The menu wider, by its edge.
    screen.getByRole("separator", { name: "Largeur du menu" }).focus();
    await user.keyboard("{ArrowLeft}");
    const arrangement = { player: "right", menu: "right", menuWidth: 316, nowWidth: null };
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ arrangement });
    });

    // A restart: as they were left.
    view.unmount();
    root().removeAttribute("style");
    await (await openAppearance()).section("Disposition");
    expect(place("Place du lecteur", "À droite")).toHaveProperty("checked", true);
    expect(place("Place du menu", "À droite")).toHaveProperty("checked", true);
    expect(variable("--menu-chosen")).toBe("316px");

    await user.click(reset());
    expect(place("Place du lecteur", "En bas")).toHaveProperty("checked", true);
    expect(place("Place du menu", "À gauche")).toHaveProperty("checked", true);
    expect(variable("--menu-chosen")).toBe("");
    expect(reset()).toHaveProperty("disabled", true);

    // The classic layout has its own places.
    await user.click(screen.getByRole("radio", { name: /^Classique/ }));
    expect(screen.queryByRole("radiogroup", { name: "Place du lecteur" })).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("changes the layout to Platine at once, and keeps it (KAN-156)", async () => {
    backend();
    const { screen, user, waitFor, view, section } = await openAppearance();
    await section("Disposition");
    const platine = () => screen.getByRole("radio", { name: /^Platine/ });
    expect(platine()).toHaveProperty("checked", false);
    await user.click(platine());
    expect(root().dataset.layout).toBe("deck");
    // The page is the same one: the choice has the focus.
    expect(document.activeElement).toBe(platine());
    expect(platine()).toHaveProperty("checked", true);
    // Its blocks have their own places.
    expect(screen.queryByRole("radiogroup", { name: "Place du lecteur" })).toBeNull();
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ layout: "deck" });
    });
    view.unmount();
    await (await openAppearance()).section("Disposition");
    expect(platine()).toHaveProperty("checked", true);
    expect(root().dataset.layout).toBe("deck");
  });

  it("keeps the layout chosen under the keyboard, the page drawn anew or not (KAN-157)", async () => {
    backend();
    const { screen, user, waitFor, view, section } = await openAppearance();
    await section("Disposition");
    const choice = (name: RegExp) => screen.getByRole("radio", { name });
    for (const [name, id] of [
      [/^Modules/, "modules"],
      [/^Classique/, "classic"],
      [/^Modules/, "modules"],
      [/^Platine/, "deck"],
      [/^Médiathèque/, "library"],
      [/^Modules/, "modules"],
    ] as const) {
      await user.click(choice(name));
      expect(root().dataset.layout).toBe(id);
      expect(choice(name)).toHaveProperty("checked", true);
      expect(document.activeElement).toBe(choice(name));
    }
    expect(screen.queryByRole("radiogroup", { name: "Place du lecteur" })).toBeNull();
    // Another choice: the page left and opened again has the keyboard on its
    // title (KAN-191). It is on the section it was left on.
    await user.click(screen.getByRole("button", { name: "Santé" }));
    await user.click(screen.getByRole("button", { name: "Réglages" }));
    expect(choice(/^Modules/)).toHaveProperty("checked", true);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ layout: "modules" });
    });
    view.unmount();
    await (await openAppearance()).section("Disposition");
    expect(choice(/^Modules/)).toHaveProperty("checked", true);
  });

  it("shows the image kept at the last launch", async () => {
    backend();
    appearance.handle("background_set", JPEG);
    const { screen, waitFor, part } = await openAppearance();
    await part("Fond d'écran");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Changer d'image…" })).toBeTruthy();
    });
  });

  it("says why an image was refused", async () => {
    backend();
    let answer = (m: ImageModule): Promise<Uint8Array> =>
      Promise.reject(new m.ImageError("Ce fichier n'est pas une image."));
    const { screen, fireEvent, part } = await openAppearance((m) => answer(m));
    await part("Fond d'écran");
    const picker = screen.getByLabelText("Image de fond");
    const pick = () => {
      fireEvent.change(picker, { target: { files: [new File(["x"], "a.txt")] } });
    };
    pick();
    expect((await screen.findByRole("alert")).textContent).toBe("Ce fichier n'est pas une image.");
    // The Rust side refuses what is not a JPEG.
    answer = () => Promise.resolve(new Uint8Array([0x3c, 0x73]));
    pick();
    expect((await screen.findByText(/ne peut pas servir de fond/)).getAttribute("role")).toBe(
      "alert",
    );
  });

  it("makes the text alone bigger, the lists' rows with it, and keeps it (KAN-46)", async () => {
    backend();
    const { screen, user, waitFor, view, section } = await openAppearance();
    await section("Confort");
    expect(screen.getByRole("radio", { name: "Normale" })).toHaveProperty("checked", true);
    await user.click(screen.getByRole("radio", { name: "Très grande" }));
    expect(variable("--text-scale")).toBe("1.3");
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ textSize: 130 });
    });
    // The text alone: the window keeps its zoom.
    expect(appearance.window.zoom).toBe(1);

    // The list's rows, at once, then after a restart.
    await user.click(screen.getByRole("button", { name: "Musique" }));
    const top = async (app: { screen: typeof screen }) => {
      const rows = await app.screen.findAllByRole("row");
      return rows.filter((row) => row.style.top !== "")[1].style.top;
    };
    const tall = `${String(rowHeight("airy", { compact: false, textSize: 130 }))}px`;
    expect(await top({ screen })).toBe(tall);
    view.unmount();
    const again = await renderApp();
    expect(await top(again)).toBe(tall);
    expect(variable("--text-scale")).toBe("1.3");
  });

  it("lets Windows 11's Mica through where no image is shown (KAN-46)", async () => {
    backend();
    const { screen, user, waitFor, fireEvent, part } = await openAppearance(() =>
      Promise.resolve(JPEG),
    );
    await part("Fond d'écran");
    const box = () => screen.getByRole("checkbox", { name: /Effet Mica/ });
    await waitFor(() => {
      expect(box()).toHaveProperty("disabled", false);
    });
    expect(screen.getByText(/Les couleurs de ton bureau/)).toBeTruthy();
    expect(appearance.window.mica).toBeNull();

    await user.click(box());
    await waitFor(() => {
      expect(root().dataset.mica).toBe("");
    });
    expect(root().dataset.backdrop).toBe("");
    expect(appearance.window.mica).toEqual({ on: true, dark: true });
    await part("Clair ou sombre");
    expect(screen.getByRole("button", { name: "Fond d'écran Mica" })).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    await waitFor(() => {
      expect(appearance.window.mica).toEqual({ on: true, dark: false });
    });
    expect(root().dataset.mica).toBe("");

    // An image hides it, and the box says why it cannot be changed.
    await part("Fond d'écran");
    fireEvent.change(screen.getByLabelText("Image de fond"), {
      target: { files: [new File(["x"], "fond.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(box()).toHaveProperty("disabled", true);
    });
    expect(root().dataset.mica).toBeUndefined();
    expect(screen.getByText("Sans image de fond : retire l'image pour le voir.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retirer l'image" }));
    await waitFor(() => {
      expect(root().dataset.mica).toBe("");
    });

    await user.click(box());
    expect(root().dataset.mica).toBeUndefined();
    expect(root().dataset.backdrop).toBeUndefined();
    await waitFor(() => {
      expect(appearance.window.mica).toBeNull();
      expect(appearance.handle("appearance_get")).toMatchObject({ mica: false });
    });
  });

  it("keeps Mica off where Windows does not have it", async () => {
    appearance = createMockAppearance({ mica: false });
    backend();
    saved({ mica: true });
    const { screen, part } = await openAppearance();
    await part("Fond d'écran");
    const box = screen.getByRole("checkbox", { name: /Effet Mica/ });
    await screen.findByText("Seulement sous Windows 11.");
    expect(box).toHaveProperty("disabled", true);
    expect(root().dataset.mica).toBeUndefined();
    expect(root().dataset.backdrop).toBeUndefined();
  });

  it("keeps Mica off when the Rust side does not answer", async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
    backend({ window_mica: () => Promise.reject({ code: "window" }) });
    saved({ mica: true });
    const { screen, part } = await openAppearance();
    await part("Fond d'écran");
    await screen.findByText("Seulement sous Windows 11.");
    expect(root().dataset.mica).toBeUndefined();
  });

  it("shows the cover of the track loaded, blurred, in place of the image (KAN-46)", async () => {
    backend();
    appearance.handle("background_set", JPEG);
    const { screen, user, waitFor, act, part } = await openAppearance();
    await part("Fond d'écran");
    const { invoke } = await import("@tauri-apps/api/core");
    const backdrop = () => document.querySelector<HTMLElement>(".backdrop-image");
    await waitFor(() => {
      expect(backdrop()).not.toBeNull();
    });
    const image = backdrop()?.style.backgroundImage;

    const rows = await invoke<TrackRow[]>("tracks_list");
    const playable = rows.filter((row) => row[2] === 0);
    const covered = playable.find((row) => row[19]);
    const bare = playable.find((row) => !row[19]);
    if (!covered || !bare) throw new Error("the fake tracks have covers and tracks without");
    /** A track loaded in the player, then paused: still loaded. */
    const load = (row: TrackRow) =>
      act(async () => {
        await invoke("audio_add", { ids: [row[0]], mode: "play", allowOnline: true });
        await invoke("audio_control", { control: { action: "toggle" } });
      });

    // Not asked for yet: the image stays.
    await load(covered);
    expect(backdrop()?.classList.contains("is-cover")).toBe(false);

    await user.click(screen.getByRole("checkbox", { name: /Pochette du morceau en cours/ }));
    await waitFor(() => {
      expect(backdrop()?.classList.contains("is-cover")).toBe(true);
    });
    const cover = backdrop()?.style.backgroundImage;
    expect(cover).toContain("blob:fond-");
    expect(cover).not.toBe(image);

    // A track without a cover: the image comes back.
    await load(bare);
    await waitFor(() => {
      expect(backdrop()?.classList.contains("is-cover")).toBe(false);
    });
    expect(backdrop()?.style.backgroundImage).toBe(image);
    await load(covered);
    await waitFor(() => {
      expect(backdrop()?.style.backgroundImage).toBe(cover);
    });

    // The queue emptied: nothing loaded, the image again.
    await act(async () => {
      await invoke("audio_control", { control: { action: "clear" } });
    });
    await waitFor(() => {
      expect(backdrop()?.style.backgroundImage).toBe(image);
    });

    // Without an image, the cover alone, under the veil.
    await user.click(screen.getByRole("button", { name: "Retirer l'image" }));
    await waitFor(() => {
      expect(backdrop()).toBeNull();
    });
    expect(root().dataset.backdrop).toBeUndefined();
    await load(covered);
    await waitFor(() => {
      expect(backdrop()?.style.backgroundImage).toBe(cover);
    });
    expect(document.querySelector(".backdrop-veil")).not.toBeNull();
    expect(root().dataset.backdrop).toBe("");
    await user.click(screen.getByRole("checkbox", { name: /Pochette du morceau en cours/ }));
    expect(backdrop()).toBeNull();
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toMatchObject({ coverBackground: false });
    });
  });

  it("keeps the last track's cover when an earlier one comes late", async () => {
    let slow: number | null = null;
    backend({
      track_cover: async (args) => {
        if ((args as { id: number }).id === slow) {
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        return handleMockCommand("track_cover", args as never, { libraries, appearance });
      },
    });
    saved({ coverBackground: true });
    const { waitFor, act } = await openAppearance();
    const { invoke } = await import("@tauri-apps/api/core");
    const rows = await invoke<TrackRow[]>("tracks_list");
    const [first, second] = rows.filter((row) => row[2] === 0 && row[19]);
    slow = first[0];
    await act(async () => {
      await invoke("audio_add", { ids: [first[0]], mode: "play", allowOnline: true });
      await invoke("audio_control", { control: { action: "toggle" } });
    });
    await act(async () => {
      await invoke("audio_add", { ids: [second[0]], mode: "play", allowOnline: true });
      await invoke("audio_control", { control: { action: "toggle" } });
    });
    const backdrop = () => document.querySelector<HTMLElement>(".backdrop-image");
    await waitFor(() => {
      expect(backdrop()).not.toBeNull();
    });
    const shown = backdrop()?.style.backgroundImage;
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(backdrop()?.style.backgroundImage).toBe(shown);
  });

  it("shows no cover when the player cannot be read", async () => {
    backend({ audio_state: () => Promise.reject(new Error("no database")) });
    saved({ coverBackground: true });
    const { screen, part } = await openAppearance();
    await part("Fond d'écran");
    expect(screen.getByRole("button", { name: /^Fond d'écran Pochette du morceau/ })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Pochette du morceau/ })).toHaveProperty(
      "checked",
      true,
    );
    expect(document.querySelector(".backdrop")).toBeNull();
  });

  it("zooms the whole window from the page, the keyboard and the wheel", async () => {
    backend();
    const { screen, user, waitFor, fireEvent, section } = await openAppearance();
    await section("Confort");
    const zoom = () => (appearance.handle("appearance_get") as Appearance).zoom;
    const shown = () => screen.queryByRole("status")?.textContent;

    await user.click(screen.getByRole("button", { name: "Zoom avant" }));
    expect(shown()).toBe("110 %");
    await waitFor(() => {
      expect(appearance.window.zoom).toBe(1.1);
      expect(zoom()).toBe(110);
    });
    await user.click(screen.getByRole("button", { name: "Zoom arrière" }));
    await user.click(screen.getByRole("button", { name: "Zoom arrière" }));
    expect(shown()).toBe("90 %");

    fireEvent.keyDown(window, { key: "+", ctrlKey: true });
    fireEvent.keyDown(window, { key: "+", code: "NumpadAdd", ctrlKey: true });
    expect(shown()).toBe("110 %");
    fireEvent.keyDown(window, { key: "-", ctrlKey: true });
    expect(shown()).toBe("100 %");
    // Ignored: without Ctrl, with Alt, or another key.
    fireEvent.keyDown(window, { key: "+" });
    fireEvent.keyDown(window, { key: "+", ctrlKey: true, altKey: true });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(shown()).toBe("100 %");

    fireEvent.wheel(window, { ctrlKey: true, deltaY: -100 });
    expect(shown()).toBe("110 %");
    fireEvent.wheel(window, { ctrlKey: true, deltaY: 20 });
    fireEvent.wheel(window, { deltaY: 500 });
    expect(shown()).toBe("110 %");
    fireEvent.wheel(window, { ctrlKey: true, deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(shown()).toBe("100 %");
    // Ctrl + 0, where a French keyboard gives « à ».
    fireEvent.keyDown(window, { key: "+", ctrlKey: true });
    fireEvent.keyDown(window, { key: "à", code: "Digit0", ctrlKey: true });
    expect(shown()).toBe("100 %");

    for (let i = 0; i < 14; i++) fireEvent.keyDown(window, { key: "=", ctrlKey: true });
    expect(screen.getByRole("button", { name: "Zoom avant" })).toHaveProperty("disabled", true);
    await user.click(screen.getByTitle("Revenir à 100 %"));
    for (let i = 0; i < 14; i++)
      fireEvent.keyDown(window, { key: "-", code: "NumpadSubtract", ctrlKey: true });
    expect(screen.getByRole("button", { name: "Zoom arrière" })).toHaveProperty("disabled", true);
    await waitFor(
      () => {
        expect(shown()).toBeUndefined();
      },
      { timeout: 3000 },
    );
  });

  it("puts everything back as at the first launch, after asking", async () => {
    const { calls } = backend();
    saved({ theme: "light", accent: "#15803d", compact: true, layout: "classic" });
    appearance.handle("background_set", JPEG);
    const { screen, user, waitFor } = await openAppearance();
    await waitFor(() => {
      expect(root().dataset.theme).toBe("light");
    });
    expect(root().dataset.layout).toBe("classic");
    await user.click(screen.getByRole("button", { name: "Revenir à l'apparence par défaut…" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(root().dataset.theme).toBe("light");

    await user.click(screen.getByRole("button", { name: "Revenir à l'apparence par défaut…" }));
    await user.click(screen.getByRole("button", { name: "Tout remettre" }));
    expect(root().dataset.theme).toBe("dark");
    expect(root().dataset.layout).toBe("library");
    expect(root().dataset.density).toBeUndefined();
    await waitFor(() => {
      expect(appearance.handle("appearance_get")).toEqual(DEFAULT_APPEARANCE);
      expect(calls).toContain("background_clear");
    });
  });

  it("follows Windows' theme while it is chosen", async () => {
    let listener: ((event: { matches: boolean }) => void) | undefined;
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: (_: string, l: typeof listener) => {
        listener = l;
      },
      removeEventListener: () => undefined,
    }));
    backend();
    saved({ theme: "system" });
    const { act, waitFor } = await openAppearance();
    expect(root().dataset.theme).toBe("dark");
    act(() => {
      listener?.({ matches: false });
    });
    await waitFor(() => {
      expect(root().dataset.theme).toBe("light");
    });
  });

  it("says when the appearance cannot be read", async () => {
    // The Rust side rejects with its error, an object, not an Error.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    const refused = () => Promise.reject({ code: "database", message: "verrouillée" });
    backend({ appearance_get: refused, background_get: refused });
    const { screen, user, waitFor, part } = await openAppearance();
    expect(screen.getByRole("alert").textContent).toBe("Erreur de la base de Kanade : verrouillée");
    // Shown all the same; once kept, the message goes.
    await part("Clair ou sombre");
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    expect(root().dataset.theme).toBe("light");
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("says when a change cannot be kept", async () => {
    const { calls } = backend({
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      appearance_set: () => Promise.reject({ code: "database", message: "disque plein" }),
    });
    const { screen, user, part } = await openAppearance();
    await part("Clair ou sombre");
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Erreur de la base de Kanade : disque plein",
    );
    expect(calls).toContain("appearance_set");
    expect(root().dataset.theme).toBe("light");
  });

  it("lets a save refused as the page goes away pass quietly", async () => {
    const { calls } = backend({
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      appearance_set: () => Promise.reject({ code: "database", message: "disque plein" }),
    });
    const { screen, user, view, part } = await openAppearance();
    await part("Clair ou sombre");
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toContain("appearance_set");
  });
});

describe("without the provider", () => {
  it("gives the default appearance, and its actions do nothing", async () => {
    vi.resetModules();
    const { renderHook } = await import("@testing-library/react");
    const { useAppearance, useRowHeight } = await import("../lib/useAppearance");
    const { result } = renderHook(() => ({ state: useAppearance(), row: useRowHeight("track") }));
    const { state, row } = result.current;
    expect(state.appearance).toEqual(DEFAULT_APPEARANCE);
    expect(row).toBe(28);
    state.update({ theme: "dark" });
    state.zoomBy(1);
    state.zoomTo(200);
    await state.reset();
    await state.background.choose(new File([], "x"));
    await state.background.clear();
    expect(state.appearance.theme).toBe("dark");
  });
});
