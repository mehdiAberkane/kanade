// @vitest-environment jsdom
// « Son » in the player (KAN-222): the equalizer, the fade and the evened volume
// set from any page, the same as in Réglages.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { playerLoaded } from "../dev/testPages";

let libraries: MockLibraries | undefined;
/** What the player was told, but for what every start tells it. */
let controls: unknown[];

beforeEach(() => {
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002 });
  const mock = libraries;
  controls = [];
  // jsdom scrolls nothing.
  Element.prototype.scrollIntoView = () => undefined;
  mockIPC(
    (cmd, args?: InvokeArgs) => {
      if (cmd === "audio_control") controls.push((args as { control: unknown }).control);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  localStorage.clear();
});

/** The app with a track playing, its button « Son », and what it opens. */
async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const user = userEvent.setup();
  const { screen, within, waitFor } = rtl;
  const grid = await screen.findByRole("grid", { name: "Toute la musique" });
  await waitFor(() => {
    expect(within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  await user.dblClick(within(grid).getAllByRole("row")[1]);
  const button = within(await playerLoaded({ screen })).getByRole("button", { name: /^Son : / });
  const open = async () => {
    await user.click(button);
    return within(screen.getByRole("dialog", { name: "Son" }));
  };
  const shown = () => screen.queryByRole("dialog", { name: "Son" }) !== null;
  return { ...rtl, user, grid, button, open, shown };
}

describe("« Son »", () => {
  it("sets the equalizer over the page, which stays; Échap gives the keyboard back", async () => {
    const { button, open, shown, user, screen, grid, waitFor } = await renderApp();
    expect(button.getAttribute("aria-label")).toBe("Son : égaliseur, fondu, volume égalisé");
    expect(button.classList.contains("now-on")).toBe(false);
    const panel = await open();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    // The last of the window: the keyboard goes in it, and on from there.
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Son" }));
    await user.tab();
    const on = panel.getByRole("checkbox", { name: "Activer l'égaliseur" });
    expect(document.activeElement).toBe(on);
    await user.click(on);
    await waitFor(() => {
      expect(controls[controls.length - 1]).toMatchObject({
        action: "equalizer",
        equalizer: { on: true },
      });
      // Said by its button too, once closed.
      expect(button.getAttribute("aria-label")).toBe("Son : égaliseur activé");
      expect(button.classList.contains("now-on")).toBe(true);
    });
    await user.selectOptions(panel.getByRole("combobox", { name: "Préréglage" }), "Rock");
    await waitFor(() => {
      expect(controls[controls.length - 1]).toMatchObject({
        equalizer: { on: true, preset: "rock" },
      });
    });

    await user.keyboard("{Escape}");
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(grid.isConnected).toBe(true);
  });

  it("is closed by a click outside, or on its button, not by one in it", async () => {
    const { button, open, shown, user, screen } = await renderApp();
    const panel = await open();
    await user.click(panel.getByText("Fondu enchaîné"));
    expect(shown()).toBe(true);
    await user.click(screen.getByRole("heading", { level: 1 }));
    expect(shown()).toBe(false);
    await open();
    await user.click(button);
    expect(shown()).toBe(false);
  });

  it("stays by its button when the window changes size", async () => {
    const { button, open, screen, fireEvent } = await renderApp();
    await open();
    const { style } = screen.getByRole("dialog", { name: "Son" });
    const box = (left: number) => () =>
      ({ left, right: left + 30, top: 700, bottom: 730 }) as DOMRect;
    button.getBoundingClientRect = box(600);
    fireEvent(window, new Event("resize"));
    expect(style.left).toBe("600px");
    button.getBoundingClientRect = box(400);
    fireEvent(window, new Event("resize"));
    expect(style.left).toBe("400px");
  });

  it("shows what Réglages sets, and Réglages what it sets", async () => {
    const { open, shown, user, screen, fireEvent, waitFor, within } = await renderApp();
    // The rest is there: its link leads to it, and closes the panel.
    const first = await open();
    await user.click(first.getByRole("button", { name: "Réglages › Volume égalisé" }));
    expect(shown()).toBe(false);
    const section = (name: string) =>
      within(screen.getByRole("heading", { level: 2, name }).parentElement as HTMLElement);
    await screen.findByRole("heading", { level: 2, name: "Volume égalisé" });

    const panel = await open();
    await user.selectOptions(
      panel.getByRole("combobox", { name: "Volume égalisé" }),
      "Par morceau",
    );
    fireEvent.change(panel.getByRole("slider", { name: /^Fondu enchaîné/ }), {
      target: { value: "5" },
    });
    await waitFor(() => {
      expect(section("Volume égalisé").getByRole("radio", { name: /^Par morceau/ })).toHaveProperty(
        "checked",
        true,
      );
      expect(section("Fondu enchaîné").getByText("5 s")).toBeTruthy();
    });
    expect(controls).toContainEqual({
      action: "crossfade",
      crossfade: { seconds: 5, albumsGapless: true },
    });

    await user.click(section("Égaliseur").getByRole("checkbox", { name: "Activer l'égaliseur" }));
    await user.click(section("Volume égalisé").getByRole("radio", { name: /^Désactivé/ }));
    const again = await open();
    await waitFor(() => {
      expect(again.getByRole("checkbox")).toHaveProperty("checked", true);
      expect(again.getByRole("combobox", { name: "Volume égalisé" })).toHaveProperty(
        "value",
        "off",
      );
    });
  });
});
