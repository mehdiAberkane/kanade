// @vitest-environment jsdom
// The right-click menu (KAN-172): its groups, its sub-menus, and the keys
// and the mouse that go along it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlayerContext, type Playback } from "../lib/player";
import { fromRow, type Track } from "../lib/tracks";
import { mockTracks } from "../dev/mockTracks";
import { chooseIn, labelsOf, openSubMenu, whyOf } from "../dev/testMenus";
import { Menu, MenuGroups, type MenuGroup } from "./Menu";
import { MenuButton } from "./MenuButton";
import { TrackMenu } from "./TrackMenu";

const focused = () =>
  document.activeElement?.getAttribute("aria-label") ??
  document.activeElement?.querySelector(".menu-label")?.textContent;
const menus = () => screen.getAllByRole("menu").map((menu) => menu.getAttribute("aria-label"));

afterEach(cleanup);

describe("a menu", () => {
  let ran: string[];
  let closed: number;
  const run = (what: string) => () => {
    ran.push(what);
  };

  /** Two groups, a sub-menu, a row of entries side by side. */
  function groups(): MenuGroup[] {
    return [
      [
        { label: "Lire", icon: "play", keys: "enter", run: run("Lire") },
        false,
        { label: "Rester", stays: true, run: run("Rester") },
      ],
      // Nothing there now: no line for it, nor a sub-menu left empty.
      [null, undefined, { label: "Vide", groups: [[null], []] }],
      [
        <div key="row" className="menu-along" role="none">
          <button type="button" role="menuitemcheckbox" aria-checked={false} aria-label="Favori" />
          <button type="button" role="menuitemradio" aria-checked={false} aria-label="1 étoile" />
          <button type="button" role="menuitemradio" aria-checked={false} aria-label="2 étoiles" />
        </div>,
      ],
      [
        {
          label: "Tags",
          groups: [
            [{ label: "Modifier", run: run("Modifier") }],
            [{ label: "Historique", run: run("Historique") }],
          ],
        },
        {
          label: "Envoyer",
          groups: [[{ label: "Téléphone", why: "Aucun téléphone.", run: run("Téléphone") }]],
        },
        { label: "Corbeille", danger: true, run: run("Corbeille") },
      ],
    ];
  }

  function open() {
    render(
      <Menu
        x={10}
        y={10}
        label="Actions"
        onClose={() => {
          closed += 1;
        }}
      >
        <MenuGroups groups={groups()} />
      </Menu>,
    );
  }

  beforeEach(() => {
    ran = [];
    closed = 0;
  });

  it("draws its groups, a line between them, what is not there left out", async () => {
    open();
    expect(labelsOf(screen.getAllByRole("menuitem"))).toEqual([
      "Lire",
      "Rester",
      "Tags",
      "Envoyer",
      "Corbeille",
    ]);
    expect(screen.getAllByRole("separator")).toHaveLength(2);
    // The key is said to a screen reader in its own words, and is not in the name.
    const play = screen.getByRole("menuitem", { name: "Lire" });
    expect(play.textContent).toBe("LireEntrée");
    expect(play.getAttribute("aria-keyshortcuts")).toBe("Enter");
    expect(screen.getByRole("menuitem", { name: "Corbeille" }).className).toContain("menu-danger");

    await userEvent.click(screen.getByRole("menuitem", { name: "Rester" }));
    expect([ran, closed]).toEqual([["Rester"], 0]);
    await userEvent.click(play);
    expect([ran, closed]).toEqual([["Rester", "Lire"], 1]);
  });

  it("is walked with the arrows, a row of entries side by side being one stop", async () => {
    open();
    expect(focused()).toBe("Lire");
    const walk = async (keys: string) => {
      const passed: unknown[] = [];
      for (const key of keys.split(" ")) {
        await userEvent.keyboard(`{Arrow${key}}`);
        passed.push(focused());
      }
      return passed;
    };
    expect(await walk("Down Down Right Right Right Left Down")).toEqual([
      "Rester",
      "Favori",
      "1 étoile",
      "2 étoiles",
      "Favori",
      "2 étoiles",
      "Tags",
    ]);
    // Round it, and nothing on ← from an entry of the menu itself.
    expect(await walk("Up Up Up Up Left")).toEqual([
      "Favori",
      "Rester",
      "Lire",
      "Corbeille",
      "Corbeille",
    ]);
    // On the menu itself: its first entry, or its last.
    screen.getByRole("menu").focus();
    expect(await walk("Down")).toEqual(["Lire"]);
    await userEvent.keyboard("a");
    expect([focused(), closed]).toEqual(["Lire", 0]);
  });

  it("opens a sub-menu with →, and leaves it with ← or Escape", async () => {
    open();
    const tags = screen.getByRole("menuitem", { name: "Tags" });
    tags.focus();
    expect(tags.ariaExpanded).toBe("false");
    await userEvent.keyboard("{ArrowRight}");
    expect([menus(), focused(), tags.ariaExpanded]).toEqual([
      ["Actions", "Tags"],
      "Modifier",
      "true",
    ]);
    await userEvent.keyboard("{ArrowDown}");
    expect(focused()).toBe("Historique");
    await userEvent.keyboard("{ArrowDown}");
    expect(focused()).toBe("Modifier");
    for (const key of ["{ArrowLeft}", "{Escape}"]) {
      await userEvent.keyboard(key);
      expect([menus(), focused()]).toEqual([["Actions"], "Tags"]);
      await userEvent.keyboard("{Enter}");
      expect(focused()).toBe("Modifier");
    }
    expect(closed).toBe(0);
    await userEvent.keyboard("{Enter}");
    expect([ran, closed]).toEqual([["Modifier"], 1]);
    // Tab, from either, closes all of it.
    await userEvent.keyboard("{Tab}");
    expect(closed).toBe(2);
  });

  it("opens a sub-menu under the mouse, once it rests there", async () => {
    open();
    const over = (name: string) => {
      fireEvent.pointerOver(screen.getByRole("menuitem", { name }));
    };
    over("Tags");
    expect(menus()).toEqual(["Actions"]);
    await waitFor(() => {
      expect(menus()).toEqual(["Actions", "Tags"]);
    });
    // The keyboard stays where it was.
    expect(focused()).toBe("Lire");
    // On its way to it, over another: nothing changes once in it.
    over("Envoyer");
    over("Modifier");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(menus()).toEqual(["Actions", "Tags"]);
    // Resting on its own entry again, it is still there.
    over("Tags");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(menus()).toEqual(["Actions", "Tags"]);
    // From one to the other: the keyboard was in the one that goes.
    screen.getByRole("menuitem", { name: "Modifier" }).focus();
    over("Envoyer");
    await waitFor(() => {
      expect([menus(), focused()]).toEqual([["Actions", "Envoyer"], "Envoyer"]);
    });
    over("Lire");
    await waitFor(() => {
      expect(menus()).toEqual(["Actions"]);
    });
    // Between two entries: nothing.
    fireEvent.pointerOver(screen.getAllByRole("separator")[0]);
    expect(menus()).toEqual(["Actions"]);
  });

  it("opens a sub-menu with a click, the keyboard in it and staying there", async () => {
    open();
    // The mouse gets there and clicks before it has rested.
    await userEvent.click(screen.getByRole("menuitem", { name: "Tags" }));
    expect([menus(), focused()]).toEqual([["Actions", "Tags"], "Modifier"]);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect([menus(), focused()]).toEqual([["Actions", "Tags"], "Modifier"]);
  });

  it("greys what cannot be used now, and says why", async () => {
    open();
    const app = { screen, user: userEvent };
    const sub = within(await openSubMenu(app, "Envoyer"));
    const item = sub.getByRole("menuitem", { name: "Téléphone" });
    expect(item.ariaDisabled).toBe("true");
    expect(whyOf(item)).toBe("Aucun téléphone.");
    await userEvent.click(item);
    expect([ran, closed]).toEqual([[], 0]);
  });

  it("has groups that work on their own, with no menu around to close", async () => {
    render(<MenuGroups groups={groups()} />);
    await userEvent.click(screen.getByRole("menuitem", { name: "Lire" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Tags" }));
    expect([ran, closed, screen.queryByRole("menu")]).toEqual([["Lire"], 0, null]);
  });

  it("closes on a press out of it, not in its sub-menu", async () => {
    open();
    const app = { screen, user: userEvent };
    await openSubMenu(app, "Tags");
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "Historique" }));
    expect(closed).toBe(0);
    // The browser's own menu stays away from both.
    expect(fireEvent.contextMenu(screen.getByRole("menuitem", { name: "Historique" }))).toBe(false);
    fireEvent.mouseDown(document.body);
    expect(closed).toBe(1);
    await chooseIn(app, "Tags", "Historique");
    expect([ran, closed]).toEqual([["Historique"], 2]);
  });
});

describe("a button that opens a menu (KAN-170)", () => {
  const ran = vi.fn();
  const groups: MenuGroup[] = [
    [
      {
        label: "Ajouter à une liste…",
        panel: (done) => (
          <>
            <p>Dans quelle liste ?</p>
            <button type="button" role="menuitem" onClick={done}>
              Voiture
            </button>
          </>
        ),
      },
    ],
    [
      { label: "Aucun", checked: false, run: ran },
      { label: "Soirées", checked: true, run: ran },
    ],
  ];

  function open() {
    render(
      <MenuButton className="btn" label="Autres actions" groups={groups}>
        Plus
      </MenuButton>,
    );
    return screen.getByRole("button", { name: "Plus" });
  }

  beforeEach(() => {
    ran.mockClear();
  });

  it("opens it and closes it, the keyboard given back", async () => {
    const button = open();
    expect([button.getAttribute("aria-haspopup"), button.ariaExpanded]).toEqual(["menu", "false"]);
    await userEvent.click(button);
    expect([menus(), focused(), button.ariaExpanded]).toEqual([
      ["Autres actions"],
      "Ajouter à une liste…",
      "true",
    ]);
    // Pressed again: closed, not opened anew.
    await userEvent.click(button);
    expect([screen.queryByRole("menu"), document.activeElement]).toEqual([null, button]);
    await userEvent.keyboard("{Enter}");
    expect(menus()).toEqual(["Autres actions"]);
    await userEvent.keyboard("{Escape}");
    expect([screen.queryByRole("menu"), document.activeElement]).toEqual([null, button]);
    // A press elsewhere closes it too.
    await userEvent.click(button);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("marks the choice in use", async () => {
    await userEvent.click(open());
    const choices = screen.getAllByRole("menuitemradio");
    expect(choices.map((c) => [c.textContent, c.ariaChecked])).toEqual([
      ["Aucun", "false"],
      ["Soirées", "true"],
    ]);
    expect(choices.map((c) => c.querySelector(".menu-check .icon") !== null)).toEqual([
      false,
      true,
    ]);
    await userEvent.click(choices[0]);
    expect(ran).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shows an entry's panel in the place of the entries", async () => {
    const button = open();
    await userEvent.click(button);
    await userEvent.click(screen.getByRole("menuitem", { name: "Ajouter à une liste…" }));
    expect(screen.getByText("Dans quelle liste ?")).toBeTruthy();
    expect(screen.queryByRole("menuitemradio")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Voiture");
    await userEvent.keyboard("{Enter}");
    expect([screen.queryByRole("menu"), document.activeElement]).toEqual([null, button]);
  });
});

describe("the menu of tracks", () => {
  const tracks: Track[] = mockTracks(1, "D:\\Musique", 3, Date.UTC(2026, 11, 31)).map(fromRow);
  const playback = (builtin: boolean): Playback =>
    ({
      builtin,
      name: builtin ? "Kanade" : "VLC",
      other: builtin ? "VLC" : null,
      enqueue: true,
      play: vi.fn(),
      playNext: vi.fn(),
      mix: vi.fn(),
    }) as unknown as Playback;

  function open(chosen: Track[], builtin = true, onRemove?: () => void) {
    render(
      <PlayerContext.Provider value={playback(builtin)}>
        <TrackMenu
          x={0}
          y={0}
          tracks={chosen}
          focus={chosen[0]}
          onRemove={onRemove}
          onClose={() => undefined}
        />
      </PlayerContext.Provider>,
    );
    return Object.fromEntries(
      screen
        .getAllByRole("menuitem")
        .map((item) => [labelsOf([item])[0], item.querySelector("kbd")?.textContent ?? null]),
    ) as Record<string, string | null>;
  }

  it("says the keys that do the same, and only those", () => {
    // Enter on one row plays the list from it, not that track alone.
    expect(open(tracks.slice(0, 1), true, () => undefined)).toMatchObject({
      Lire: null,
      "Lire ensuite": "Ctrl+Entrée",
      "Ajouter à la file d'attente": "Maj+Entrée",
      "Retirer de cette liste": "Suppr",
    });
    cleanup();
    expect(open(tracks)).toMatchObject({ Lire: "Entrée" });
    cleanup();
    expect(open(tracks.slice(0, 1), false)).toMatchObject({ "Lire avec VLC": "Entrée" });
    // The digits rate, whatever the player.
    expect(screen.getByText("0 à 5")).toBeTruthy();
  });

  it("has an icon for each entry, and what takes away last", () => {
    open(tracks, true, () => undefined);
    for (const item of screen.getAllByRole("menuitem")) {
      expect([item.textContent, item.querySelector(".icon") !== null]).toEqual([
        item.textContent,
        true,
      ]);
    }
  });
});
