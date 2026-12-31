// @vitest-environment jsdom
// The notices of the window (KAN-176): said from anywhere, shown in one
// place, for one length of time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Navigation } from "../lib/navigation";
import type { Notice, Standing } from "../lib/notices";

beforeEach(() => {
  vi.useFakeTimers();
  // The notices are the module's: a new one for each test.
  vi.resetModules();
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  vi.useRealTimers();
});

async function shown(children?: React.ReactNode) {
  const { act, fireEvent, render, screen } = await import("@testing-library/react");
  const notices = await import("../lib/notices");
  const { NavigationContext } = await import("../lib/navigation");
  const { Notices } = await import("./Notices");
  const go = vi.fn<Navigation["go"]>();
  const page = (inside: React.ReactNode) => (
    <NavigationContext.Provider value={{ go } as unknown as Navigation}>
      {inside}
      <Notices />
    </NavigationContext.Provider>
  );
  const view = render(page(children));
  const { NOTICE_MS } = notices;
  return {
    ...notices,
    fireEvent,
    screen,
    go,
    say: (notice: Notice) => {
      act(() => {
        notices.say(notice);
      });
    },
    hush: (key: string) => {
      act(() => {
        notices.hush(key);
      });
    },
    show: (inside: React.ReactNode) => {
      view.rerender(page(inside));
    },
    /** The time goes by, of this part of a notice's. */
    after: (part: number) => act(() => vi.advanceTimersByTimeAsync(part * NOTICE_MS)),
    /** The notices, from the top. */
    texts: () => [...document.querySelectorAll(".toast-text")].map((text) => text.textContent),
    zone: () => document.querySelector(".toasts") as HTMLElement,
    press: async (name: string) => {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
        await Promise.resolve();
      });
    },
  };
}

describe("the notices (KAN-176)", () => {
  it("are said one under the other, the three last, and leave after the same time", async () => {
    const app = await shown();
    expect(app.texts()).toEqual([]);
    app.say({ text: "Un" });
    await app.after(0.5);
    app.say({ text: "Deux", error: true });
    expect(app.texts()).toEqual(["Un", "Deux"]);
    expect(app.screen.getByRole("status").textContent).toBe("Un");
    expect(app.screen.getByRole("alert").textContent).toBe("Deux");
    // A fourth takes the place of the oldest.
    app.say({ text: "Trois" });
    app.say({ text: "Quatre" });
    expect(app.texts()).toEqual(["Deux", "Trois", "Quatre"]);
    await app.after(0.99);
    expect(app.texts()).toHaveLength(3);
    await app.after(0.01);
    expect(app.texts()).toEqual([]);
  });

  it("have one of a key, and one of a text", async () => {
    const app = await shown();
    app.say({ key: "tags", text: "Tags enregistrés" });
    app.say({ text: "Autre" });
    app.say({ key: "tags", text: "Modification annulée" });
    expect(app.texts()).toEqual(["Autre", "Modification annulée"]);
    // Said again: once, and for its whole time.
    await app.after(0.9);
    app.say({ text: ["Autre"] });
    expect(app.texts()).toEqual(["Modification annulée", "Autre"]);
    await app.after(0.9);
    expect(app.texts()).toEqual(["Autre"]);
    expect([app.isSaid("tags"), app.isSaid("autre")]).toEqual([false, false]);
    app.say({ key: "tags", text: "Tags enregistrés" });
    expect(app.isSaid("tags")).toBe(true);
    app.hush("tags");
    app.hush("tags");
    expect(app.texts()).toEqual(["Autre"]);
  });

  it("close by their cross, one at a time", async () => {
    const app = await shown();
    app.say({ text: "Un" });
    app.say({ text: "Deux" });
    const [first] = app.screen.getAllByRole("button", { name: "Fermer l'avis" });
    app.fireEvent.click(first);
    expect(app.texts()).toEqual(["Deux"]);
    // Gone already: nothing more to take away.
    app.dismiss(1);
    expect(app.texts()).toEqual(["Deux"]);
  });

  it("wait while the mouse is on them, or Kanade behind another window", async () => {
    const app = await shown();
    app.say({ text: "Un" });
    await app.after(0.5);
    app.fireEvent.mouseEnter(app.zone());
    await app.after(3);
    app.fireEvent.mouseLeave(app.zone());
    // The rest of its time, not the whole of it.
    await app.after(0.4);
    app.fireEvent.blur(window);
    await app.after(3);
    expect(app.texts()).toEqual(["Un"]);
    app.fireEvent.focus(window);
    await app.after(0.1);
    expect(app.texts()).toEqual([]);

    // Closed under the mouse: the next one does not wait for it.
    app.say({ text: "Deux" });
    app.fireEvent.mouseEnter(app.zone());
    await app.press("Fermer l'avis");
    app.say({ text: "Trois" });
    await app.after(1);
    expect(app.texts()).toEqual([]);
  });

  it("wait while the keyboard is on them, then give it back", async () => {
    const app = await shown(<button type="button">Liste</button>);
    const list = app.screen.getByRole("button", { name: "Liste" });
    list.focus();
    app.say({ text: "Un", action: { label: "Annuler", run: () => undefined } });
    app.say({ text: "Deux" });
    // They take no focus by themselves.
    expect(document.activeElement).toBe(list);
    const focus = (element: HTMLElement) => {
      app.fireEvent.focusOut(document.activeElement ?? document.body, { relatedTarget: element });
      element.focus();
    };
    focus(app.screen.getByRole("button", { name: "Annuler" }));
    await app.after(3);
    expect(app.texts()).toEqual(["Un", "Deux"]);
    // From one to the other: still on them.
    focus(app.screen.getAllByRole("button", { name: "Fermer l'avis" })[1]);
    await app.after(3);
    expect(app.texts()).toEqual(["Un", "Deux"]);
    focus(app.screen.getByRole("button", { name: "Annuler" }));
    await app.press("Annuler");
    expect(app.texts()).toEqual(["Deux"]);
    expect(document.activeElement).toBe(list);
    await app.after(1);
    expect(app.texts()).toEqual([]);
  });

  it("do what their button says, waiting for it, and say why it could not", async () => {
    const app = await shown();
    let finish: (e?: Error) => void = () => undefined;
    const undo = () =>
      new Promise<void>((resolve, reject) => {
        finish = (e) => {
          if (e) reject(e);
          else resolve();
        };
      });
    app.say({ key: "liste", text: "Liste supprimée.", action: { label: "Annuler", run: undo } });
    const button = () => app.screen.getByRole<HTMLButtonElement>("button", { name: "Annuler" });
    expect(button().className).toBe("btn");
    await app.press("Annuler");
    // As long as it takes.
    expect(button().disabled).toBe(true);
    await app.after(3);
    expect(app.texts()).toEqual(["Liste supprimée."]);
    finish();
    await app.after(0);
    expect(app.texts()).toEqual([]);

    app.say({ key: "liste", text: "Liste supprimée.", action: { label: "Annuler", run: undo } });
    await app.press("Annuler");
    finish(new Error("disque plein"));
    await app.after(0);
    expect(app.screen.getByRole("alert").textContent).toMatch(/disque plein/);
    expect(app.texts()).toHaveLength(1);
  });

  it("lead to a page, from their button and from their text", async () => {
    const app = await shown();
    app.say({
      text: "Liste créée.",
      action: {
        label: "Ouvrir la liste",
        primary: true,
        run: (go) => {
          go({ page: "playlists" });
        },
      },
    });
    expect(app.screen.getByRole("button", { name: "Ouvrir la liste" }).className).toBe(
      "btn btn-primary",
    );
    await app.press("Ouvrir la liste");
    expect(app.go).toHaveBeenLastCalledWith({ page: "playlists" });
    expect(app.texts()).toEqual([]);
    app.say({ text: "Un seul est parti : voir Réglages › Lecture." });
    await app.press("Réglages › Lecture");
    expect(app.go).toHaveBeenLastCalledWith({ page: "settings", section: "player" });
  });

  it("show four lines, and count the others", async () => {
    const app = await shown();
    const lines = () =>
      [...document.querySelectorAll(".toast-text p")].map((line) => line.textContent);
    app.say({ key: "a", text: ["1", "2", "3", "4"] });
    expect(lines()).toEqual(["1", "2", "3", "4"]);
    app.say({ key: "a", text: ["1", "2", "3", "4", "5"] });
    expect(lines()).toEqual(["1", "2", "3", "Et 2 autres."]);
  });

  it("tell a button of the player that did not answer", async () => {
    const app = await shown();
    const { act } = await import("@testing-library/react");
    act(() => {
      app.playerRefused({ code: "database", message: "locked" });
    });
    expect(app.screen.getByRole("alert").textContent).toBe("Erreur de la base de Kanade : locked");
    expect(app.isSaid(app.PLAYER)).toBe(true);
  });
});

describe("a notice that stays (KAN-176)", () => {
  type Told = Omit<Standing, "key"> | null;

  async function standing() {
    const { useStanding } = await import("../lib/notices");
    return function Owner({ name, notice }: { name: string; notice: Told }) {
      useStanding(name, notice);
      return null;
    };
  }

  it("is over those that pass, follows its owner, and leaves with it", async () => {
    const Owner = await standing();
    const app = await shown();
    app.say({ text: "Un" });
    app.show(<Owner name="volume" notice={{ text: "Analyse : 1 sur 4" }} />);
    expect(app.texts()).toEqual(["Analyse : 1 sur 4", "Un"]);
    // While it runs: no cross of its own.
    expect(app.screen.getAllByRole("button", { name: "Fermer l'avis" })).toHaveLength(1);
    app.show(<Owner name="volume" notice={{ text: "Analyse : 2 sur 4" }} />);
    await app.after(3);
    expect(app.texts()).toEqual(["Analyse : 2 sur 4"]);

    const closed = vi.fn();
    const done = vi.fn();
    app.show(
      <Owner
        name="volume"
        notice={{
          text: "Analyse finie.",
          onClose: closed,
          action: { label: "Voir le bilan", run: done },
        }}
      />,
    );
    await app.press("Voir le bilan");
    expect(done).toHaveBeenCalledOnce();
    // Its owner's to take away.
    expect(app.texts()).toEqual(["Analyse finie."]);
    await app.press("Fermer l'avis");
    expect(closed).toHaveBeenCalledOnce();
    app.show(<Owner name="volume" notice={null} />);
    expect(app.texts()).toEqual([]);
    app.show(<Owner name="volume" notice={null} />);
    app.show(<Owner name="volume" notice={{ text: "De nouveau" }} />);
    expect(app.texts()).toEqual(["De nouveau"]);
    app.show(null);
    expect(app.texts()).toEqual([]);
  });

  it("leaves a place to what was just done, however many stay", async () => {
    const Owner = await standing();
    const app = await shown();
    app.say({ text: "Un" });
    app.say({ text: "Deux" });
    app.show(
      ["a", "b", "c"].map((name) => <Owner key={name} name={name} notice={{ text: name }} />),
    );
    app.say({ text: "Trois" });
    expect(app.texts()).toEqual(["a", "b", "c", "Trois"]);
  });
});
