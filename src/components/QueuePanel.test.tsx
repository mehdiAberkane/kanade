// @vitest-environment jsdom
// The player's queue as a user meets it (KAN-175): several rows chosen,
// removed and put back, moved together; the menu of a row; « Ensuite ».
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { createMockAppearance } from "../dev/mockAppearance";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { cacheAppearance, DEFAULT_APPEARANCE, type Layout } from "../lib/appearance";
import type { Control } from "../lib/audio";
import { chooseIn, labelsOf } from "../dev/testMenus";
import { trailOf } from "../dev/testPages";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(layout: Layout = "library") {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  const overrides: Partial<Record<string, Override>> = {};
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  const appearance = createMockAppearance();
  const kept = { ...DEFAULT_APPEARANCE, layout };
  appearance.handle("appearance_set", { appearance: kept });
  cacheAppearance(kept);
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      return override
        ? override(args)
        : handleMockCommand(cmd, args, { libraries: mock, appearance });
    },
    { shouldMockEvents: true },
  );
  const controls = (action: Control["action"]) =>
    calls
      .filter((c) => c.cmd === "audio_control")
      .map((c) => (c.args as { control: Control }).control)
      .filter((control) => control.action === action);
  return { calls, overrides, controls };
}

/** The app, playing its whole list from the row at `at`. */
async function playing(at = 0) {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  const { screen, within, waitFor, fireEvent } = rtl;
  const user = userEvent.setup();
  const grid = await screen.findByRole("grid", { name: "Toute la musique" });
  await waitFor(() => {
    expect(within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  const list = within(grid).getAllByRole("row").slice(1);
  const all = list.map((row) => row.querySelector("[role=gridcell]")?.firstChild?.textContent);
  await user.dblClick(list[at]);
  const items = () => [...document.querySelectorAll<HTMLElement>(".queue-list li")];
  const queue = {
    items,
    titles: () => items().map((li) => li.querySelector(".queue-title")?.textContent),
    row: (i: number) => items()[i].querySelector(".queue-play") as HTMLElement,
    chosen: () => items().flatMap((li, i) => (li.matches(".chosen") ? [i] : [])),
    /** Its panel, opened by the player's button. */
    open: async () => {
      await user.click(await screen.findByRole("button", { name: "File d'attente" }));
      await waitFor(() => {
        expect(items()).toHaveLength(all.length);
      });
    },
    click: (i: number, init: object) => fireEvent.click(items()[i].children[0], init),
    menu: (i: number) => fireEvent.contextMenu(items()[i].children[0], { clientX: 5, clientY: 5 }),
  };
  const entry = (name: string | RegExp) => screen.queryByRole("menuitem", { name });
  const undo = () => screen.getByRole("button", { name: "Annuler" });
  return { ...rtl, user, all, queue, entry, undo };
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("The queue's panel", () => {
  it("removes the rows chosen, and puts them back where they were", async () => {
    const { controls } = backend();
    const app = await playing(1);
    const { queue, all, screen, user, waitFor } = app;
    await queue.open();
    queue.click(2, { ctrlKey: true });
    // Chosen, not played.
    expect(controls("jump")).toEqual([]);
    expect(screen.getByText("1 morceau choisi")).toBeTruthy();
    expect(app.within(queue.items()[2]).getByText("Choisi")).toBeTruthy();
    queue.click(4, { shiftKey: true });
    queue.row(0).focus();
    await user.keyboard("{Control>} {/Control}");
    expect(queue.chosen()).toEqual([0, 2, 3, 4]);
    // Escape lets them go, the panel stays; then it closes.
    await user.keyboard("{Escape}");
    expect(queue.chosen()).toEqual([]);
    expect(screen.getByRole("dialog", { name: "File d'attente" })).toBeTruthy();

    queue.click(2, { metaKey: true });
    queue.click(3, { ctrlKey: true });
    await user.click(screen.getByRole("button", { name: "Ne rien choisir" }));
    expect(queue.chosen()).toEqual([]);
    queue.click(2, { ctrlKey: true });
    queue.click(3, { ctrlKey: true });
    await user.click(screen.getByRole("button", { name: "Retirer" }));
    await waitFor(() => {
      expect(queue.titles()).toEqual([...all.slice(0, 2), ...all.slice(4)]);
    });
    // The keyboard is on the row that took their place.
    expect(document.activeElement).toBe(queue.row(2));
    expect(screen.getByText("2 morceaux retirés de la file d'attente.")).toBeTruthy();
    await user.click(app.undo());
    await waitFor(() => {
      expect(queue.titles()).toEqual(all);
    });
    // The music never stopped.
    expect(queue.items()[1].getAttribute("aria-current")).toBe("true");

    // One, by the keyboard: named. The last row: the keyboard goes to the one before.
    queue.row(all.length - 1).focus();
    await user.keyboard("{Delete}");
    expect(
      await screen.findByText(`« ${String(all[all.length - 1])} » retiré de la file d'attente.`),
    ).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(queue.row(all.length - 2));
    });
    // Gone elsewhere before the queue comes back: the keyboard is not taken.
    await user.keyboard("{Delete}");
    const search = screen.getByRole("searchbox");
    search.focus();
    await waitFor(() => {
      expect(queue.items()).toHaveLength(all.length - 2);
    });
    expect(document.activeElement).toBe(search);
  });

  it("moves the rows chosen together, by the keyboard, their buttons or dragged", async () => {
    const { controls } = backend();
    const app = await playing();
    const { queue, all, user, waitFor, fireEvent } = app;
    await queue.open();
    queue.click(1, { ctrlKey: true });
    queue.click(2, { ctrlKey: true });
    queue.row(2).focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() => {
      expect(queue.titles()).toEqual([all[0], all[3], all[1], all[2], ...all.slice(4)]);
    });
    // Still chosen, the keyboard on the same one.
    expect(queue.chosen()).toEqual([2, 3]);
    expect(document.activeElement).toBe(queue.row(3));
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await waitFor(() => {
      expect(queue.titles()).toEqual(all);
    });
    // A row out of them moves alone, and its button keeps the keyboard.
    const down = app.screen.getByRole("button", { name: `Descendre « ${String(all[4])} »` });
    await user.click(down);
    await waitFor(() => {
      expect(queue.titles()[5]).toBe(all[4]);
    });
    expect(document.activeElement).toBe(queue.items()[5].querySelector(".queue-down"));
    await user.click(app.screen.getByRole("button", { name: `Monter « ${String(all[4])} »` }));
    await waitFor(() => {
      expect(queue.titles()).toEqual(all);
    });
    // Nowhere further up: nothing is asked.
    const moved = controls("move").length;
    queue.row(0).focus();
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}x");
    expect(controls("move")).toHaveLength(moved);

    // Dragged by one of them, dropped under the fifth.
    const ROW = 40;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const at = queue.items().indexOf(this);
      return at < 0 ? new DOMRect(0, 0, 0, 0) : new DOMRect(0, at * ROW, 300, ROW);
    });
    fireEvent.pointerDown(queue.row(1), { button: 0, clientY: ROW + 10 });
    fireEvent.pointerMove(window, { clientY: 5 * ROW - 5 });
    expect(
      queue
        .items()
        .map((li) => li.matches(".dragged"))
        .slice(0, 4),
    ).toEqual([false, true, true, false]);
    fireEvent.pointerUp(window, { clientY: 5 * ROW - 5 });
    await waitFor(() => {
      expect(queue.titles().slice(0, 5)).toEqual([all[0], all[3], all[4], all[1], all[2]]);
    });
  });

  it("empties to nothing with its last row, which comes back too", async () => {
    backend();
    const app = await playing();
    const { queue, all, user, screen, within, waitFor } = app;
    await queue.open();
    queue.click(0, { ctrlKey: true });
    queue.click(all.length - 1, { shiftKey: true });
    await user.keyboard("{Delete}");
    await user.click(screen.getByRole("button", { name: "Retirer" }));
    expect(
      await screen.findByText(`File d'attente vidée : ${String(all.length)} morceaux.`),
    ).toBeTruthy();
    // It stays open, with the keyboard, for what comes back or is dropped on it.
    const panel = screen.getByRole("dialog", { name: "File d'attente" });
    expect(await within(panel).findByText("La file d'attente est vide.")).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(panel);
    });
    await user.click(app.undo());
    await waitFor(() => {
      expect(queue.titles()).toHaveLength(all.length);
    });
  });

  it("lets its rows go on Escape as a block too, only from there (KAN-157)", async () => {
    backend("modules");
    const app = await playing();
    const { queue, all, user, screen, waitFor } = app;
    await waitFor(() => {
      expect(queue.items()).toHaveLength(all.length);
    });
    queue.click(1, { ctrlKey: true });
    screen.getByRole("searchbox").focus();
    await user.keyboard("{Escape}");
    expect(queue.chosen()).toEqual([1]);
    queue.row(1).focus();
    await user.keyboard("{Escape}");
    expect(queue.chosen()).toEqual([]);
    // Its origin is where the panel has its title.
    expect(document.querySelector(".queue-block .queue-head .playing-from")).toBeTruthy();
  });
});

describe("The menu of a row of the queue", () => {
  it("plays it, takes it out or what comes after it, and has what its track has", async () => {
    const { controls } = backend();
    const app = await playing(1);
    const { queue, all, user, screen, entry, waitFor } = app;
    await queue.open();
    queue.row(3).focus();
    queue.menu(3);
    expect(screen.getByRole("menu", { name: "Actions sur les morceaux" })).toBeTruthy();
    // Not what puts a track in the queue it is in.
    expect(entry("Lire ensuite")).toBeNull();
    expect(entry("Tags")).toBeTruthy();
    // The digits rate in a list of tracks only.
    expect(screen.queryByText("0 à 5")).toBeNull();
    // Escape closes the menu alone, the keyboard back on its row.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(queue.row(3));

    queue.menu(3);
    await user.click(entry("Lire maintenant") as HTMLElement);
    await waitFor(() => {
      expect(queue.items()[3].getAttribute("aria-current")).toBe("true");
    });
    queue.menu(4);
    await user.click(entry("Retirer la suite") as HTMLElement);
    await waitFor(() => {
      expect(queue.titles()).toEqual(all.slice(0, 5));
    });
    // Nothing under the last one.
    queue.menu(4);
    expect(entry("Retirer la suite")).toBeNull();
    await user.click(entry("Retirer de la file d'attente") as HTMLElement);
    await waitFor(() => {
      expect(queue.items()).toHaveLength(4);
    });

    // On one of the rows chosen: about them all. On another: about it alone.
    queue.click(0, { ctrlKey: true });
    queue.click(1, { ctrlKey: true });
    queue.menu(2);
    expect(entry("Lire maintenant")).toBeTruthy();
    await user.keyboard("{Escape}");
    queue.menu(1);
    expect([entry("Lire maintenant"), entry("Retirer la suite")]).toEqual([null, null]);
    await user.click(entry("Retirer les 2 morceaux de la file d'attente") as HTMLElement);
    await waitFor(() => {
      expect(queue.titles()).toEqual(all.slice(2, 4));
    });
    expect(controls("remove")).toHaveLength(2);
  });

  it("goes to its album or its artist, the panel closed, and opens its windows", async () => {
    backend();
    const app = await playing();
    const { queue, user, screen, entry } = app;
    await queue.open();
    queue.menu(1);
    await chooseIn(app, "Tags", "Modifier les tags…");
    expect(await screen.findByRole("dialog", { name: /tags/i })).toBeTruthy();
    await user.keyboard("{Escape}");
    for (const to of ["Aller à l'album", "Aller à l'artiste"]) {
      if (!screen.queryByRole("dialog", { name: "File d'attente" })) await queue.open();
      queue.menu(1);
      await user.click(entry(to) as HTMLElement);
      expect(screen.queryByRole("dialog", { name: "File d'attente" })).toBeNull();
    }
    expect(trailOf(app)[1]).toBe("Artistes");
  });

  it("has only what is done in the queue until the tracks are read", async () => {
    const { overrides } = backend();
    const read = libraries?.handle("tracks_list", undefined);
    let answer: (rows: unknown) => void = () => undefined;
    overrides.tracks_list = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    vi.resetModules();
    const { act, fireEvent, render, screen } = await import("@testing-library/react");
    const { invoke } = await import("@tauri-apps/api/core");
    const { default: App } = await import("../App");
    render(<App />);
    await screen.findByRole("heading", { level: 1 });
    const ids = (read as [number][]).map(([id]) => id).slice(0, 5);
    await act(() => invoke("audio_add", { ids, start: 0, mode: "play" }));
    fireEvent.click(await screen.findByRole("button", { name: "File d'attente" }));
    const [first] = await screen.findAllByTitle(/^Lire ce morceau\. Glisser/);
    fireEvent.contextMenu(first);
    expect(screen.getByRole("menuitem", { name: "Lire maintenant" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Tags" })).toBeNull();
    // They come: the menu has the rest, without opening it again.
    answer(read);
    expect(await screen.findByRole("menuitem", { name: "Tags" })).toBeTruthy();
  });

  it("only takes out a track that is in no list", async () => {
    const { overrides, controls } = backend();
    const app = await playing();
    const { queue, user, screen, entry, waitFor } = app;
    // Played in passing (KAN-74): not one of the libraries'.
    const passing = { id: -1, title: "De passage", artist: null, durationMs: 1000, skip: null };
    overrides.audio_queue = () => [passing, passing];
    await user.click(await screen.findByRole("button", { name: "File d'attente" }));
    await waitFor(() => {
      expect(queue.items()).toHaveLength(2);
    });
    queue.menu(0);
    expect(screen.getByRole("menu", { name: "Actions sur la file d'attente" })).toBeTruthy();
    expect(labelsOf(screen.getAllByRole("menuitem"))).toEqual([
      "Lire maintenant",
      "Retirer de la file d'attente",
      "Retirer la suite",
    ]);
    await user.click(entry("Retirer de la file d'attente") as HTMLElement);
    expect(controls("remove")).toEqual([{ action: "remove", rows: [{ position: 0, id: -1 }] }]);
    // Not the track at that place: nothing left the queue, nothing is said.
    expect(screen.queryByText(/retiré de la file/)).toBeNull();
  });

  it("says a removal the player refuses", async () => {
    const { overrides } = backend();
    const app = await playing();
    const { queue, user, screen, entry } = app;
    await queue.open();
    queue.menu(1);
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
    overrides.audio_control = () => Promise.reject({ kind: "no_output" });
    await user.click(entry("Retirer de la file d'attente") as HTMLElement);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});

describe("« Ensuite » (KAN-175)", () => {
  it("plays the track clicked, has its menu, and shows the whole queue", async () => {
    const { controls } = backend();
    const app = await playing();
    const { all, user, screen, within, fireEvent, waitFor, entry, queue } = app;
    const next = within(await screen.findByRole("region", { name: "Ensuite" }));
    const names = () => next.getAllByRole("listitem").map((li) => li.children[0].children[0]);
    const title = (i: number) => names()[i].textContent;
    await waitFor(() => {
      expect(title(1)).toBe(all[2]);
    });
    await user.click(names()[1]);
    await waitFor(() => {
      expect(title(0)).toBe(all[3]);
    });
    // The keyboard stays there.
    expect(document.activeElement).toBe(names()[1].parentElement);
    expect(controls("jump")).toEqual([
      { action: "jump", position: 2, id: expect.any(Number) as number },
    ]);

    fireEvent.contextMenu(names()[0], { clientX: 5, clientY: 5 });
    await user.click(entry("Retirer de la file d'attente") as HTMLElement);
    await waitFor(() => {
      expect(title(0)).toBe(all[4]);
    });
    await user.click(next.getByRole("button", { name: "Voir la file" }));
    expect(screen.getByRole("dialog", { name: "File d'attente" })).toBeTruthy();
    await waitFor(() => {
      expect(queue.titles()).toEqual([...all.slice(0, 3), ...all.slice(4)]);
    });
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    expect(document.activeElement?.textContent).toBe("Voir la file");

    // Shuffled, those under it here are not those under it in the queue.
    fireEvent.contextMenu(names()[0], { clientX: 5, clientY: 5 });
    expect(entry("Retirer la suite")).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Lecture aléatoire" }));
    await waitFor(() => {
      expect(names().length).toBeGreaterThan(0);
    });
    fireEvent.contextMenu(names()[0], { clientX: 5, clientY: 5 });
    expect(entry("Retirer la suite")).toBeNull();
  });
});
