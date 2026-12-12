// @vitest-environment jsdom
// The médiathèque (KAN-66), the default layout, as a user meets it: the
// pages and the libraries and playlists in the left column, « Précédent »
// and « Suivant », the search in the top bar, the « En cours » column. And
// the classic layout, kept as a choice, as it was.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { cacheAppearance, DEFAULT_APPEARANCE, type Layout } from "../lib/appearance";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

/** The fake Rust side, the appearance in `layout`. */
function backend(options: { layout?: Layout; overrides?: Partial<Record<string, Override>> } = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  const appearance = { ...DEFAULT_APPEARANCE, layout: options.layout ?? "library" };
  // As the window's storage keeps it: the layout from the first render.
  cacheAppearance(appearance);
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = options.overrides?.[cmd];
      if (override) return override(args);
      if (cmd === "appearance_get") return appearance;
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return { calls };
}

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  const view = rtl.render(<App />);
  return { ...rtl, view, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

const heading = (app: App) => app.screen.getByRole("heading", { level: 1 }).textContent;

const side = (app: App, name: string) => app.within(app.screen.getByRole("navigation", { name }));

/** The rows of the music's list, once drawn. */
async function rows(app: App, name = "Toute la musique") {
  const grid = await app.screen.findByRole("grid", { name });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(3);
  });
  return app.within(grid).getAllByRole("row").slice(1);
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute("data-layout");
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("the médiathèque", () => {
  it("goes back and forth between the places seen, like a browser", async () => {
    backend();
    const app = await renderApp();
    await rows(app);
    const back = app.screen.getByRole("button", { name: "Page précédente" });
    const forward = app.screen.getByRole("button", { name: "Page suivante" });
    expect(back).toHaveProperty("disabled", true);
    expect(forward).toHaveProperty("disabled", true);

    const libs = side(app, "Bibliothèques suivies");
    await app.user.click(await libs.findByRole("button", { name: /^Musique/ }));
    await rows(app, "Musique");
    expect(heading(app)).toBe("Musique");
    // The same place again adds nothing.
    await app.user.click(libs.getByRole("button", { name: /^Musique/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Santé" }));
    expect(heading(app)).toBe("Santé");

    await app.user.click(back);
    expect(heading(app)).toBe("Musique");
    expect(libs.getByRole("button", { name: /^Musique/ }).getAttribute("aria-current")).toBe(
      "true",
    );
    await app.user.click(forward);
    expect(heading(app)).toBe("Santé");
    expect(forward).toHaveProperty("disabled", true);
    // Nothing further.
    await app.user.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(heading(app)).toBe("Santé");

    // Alt and the arrows, the mouse's side buttons.
    await app.user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(heading(app)).toBe("Musique");
    await app.user.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(heading(app)).toBe("Santé");
    app.fireEvent.mouseUp(document, { button: 3 });
    await app.waitFor(() => {
      expect(heading(app)).toBe("Musique");
    });
    app.fireEvent.mouseUp(document, { button: 4 });
    expect(heading(app)).toBe("Santé");
    // Other keys and buttons are the page's.
    await app.user.keyboard("{Control>}{Alt>}{ArrowLeft}{/Alt}{/Control}{ArrowLeft}");
    app.fireEvent.mouseUp(document, { button: 0 });
    expect(heading(app)).toBe("Santé");

    await app.user.click(app.screen.getByRole("button", { name: "Accueil : toute la musique" }));
    expect(heading(app)).toBe("Toute la musique");
    await app.user.click(back);
    await app.user.click(back);
    await app.user.click(back);
    expect(heading(app)).toBe("Toute la musique");
    expect(back).toHaveProperty("disabled", true);
  });

  it("searches the music from any page, in the top bar", async () => {
    backend();
    const app = await renderApp();
    await rows(app);
    // On the music's page, its field is in the top bar; its filters' chips stay on the page.
    const field = await app.within(app.screen.getByRole("banner")).findByRole("searchbox", {
      name: "Rechercher dans la musique",
    });
    expect(field.getAttribute("placeholder")).toBe("Que veux-tu écouter ?");
    // Its icon comes after it: over an image the field is glass, drawn over
    // what comes before it (KAN-122).
    const icon = field.parentElement?.querySelector(".icon-search");
    if (!icon) throw new Error("No icon by the field");
    expect(field.compareDocumentPosition(icon)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Its filters drop below it; a letter leaves them open, Escape closes them.
    await app.user.click(app.screen.getByRole("button", { name: "Filtres" }));
    expect(app.screen.getByRole("group", { name: "Filtres" })).toBeTruthy();
    await app.user.keyboard("a");
    expect(app.screen.getByRole("group", { name: "Filtres" })).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("group", { name: "Filtres" })).toBeNull();
    await app.user.clear(field);
    await app.user.type(field, "zzzz");
    expect(await app.screen.findByText("Rien ne correspond à cette recherche ni à ces filtres."));
    expect(
      app.within(app.screen.getByRole("main")).getAllByRole("button", { name: "Tout effacer" }),
    ).toHaveLength(2);

    await app.user.click(app.screen.getByRole("button", { name: "Statistiques" }));
    expect(app.screen.queryByRole("searchbox")).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: /^Rechercher dans la musique/ }));
    const again = await app.screen.findByRole("searchbox", { name: "Rechercher dans la musique" });
    await app.waitFor(() => {
      expect(document.activeElement).toBe(again);
    });
    expect(heading(app)).toBe("Toute la musique");
  });

  it("lists the libraries and the playlists, one kind or both, and opens them", async () => {
    backend();
    const app = await renderApp();
    await rows(app);
    const lists = await app.screen.findByRole("navigation", { name: "Listes de lecture" });
    const playlist = await app.within(lists).findByRole("button", { name: /^Apéro jazz/ });
    expect(playlist.textContent).toMatch(/^Apéro jazzListe · \d+ morceaux$/);
    expect(playlist.querySelector(".side-thumb")).toBeTruthy();

    const onlyLists = app.screen.getByRole("button", { name: "Seulement les listes" });
    await app.user.click(onlyLists);
    expect(onlyLists.getAttribute("aria-pressed")).toBe("true");
    expect(app.screen.queryByRole("navigation", { name: "Bibliothèques suivies" })).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Seulement les bibliothèques" }));
    expect(app.screen.queryByRole("navigation", { name: "Listes de lecture" })).toBeNull();
    expect(app.screen.getByRole("navigation", { name: "Bibliothèques suivies" })).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Seulement les bibliothèques" }));

    await app.user.click(
      side(app, "Listes de lecture").getByRole("button", { name: /^Apéro jazz/ }),
    );
    expect(heading(app)).toBe("Apéro jazz");
    expect(app.screen.getByText("Liste de lecture")).toBeTruthy();
    // A playlist's rows have their covers, the artist under the title.
    const grid = await app.screen.findByRole("grid", { name: "Liste Apéro jazz" });
    await app.waitFor(() => {
      expect(grid.querySelector(".row-cover")).toBeTruthy();
    });
    const title = grid.querySelector(".track-body .cell-title");
    expect(title?.hasAttribute("data-artist")).toBe(true);
    expect(grid.closest(".track-table-covered")).toBeTruthy();

    await app.user.click(side(app, "Listes de lecture").getByRole("button", { name: /^Soirées/ }));
    expect(heading(app)).toBe("Soirées");
    // The page's toolbar makes them too.
    const making = app.within(app.screen.getByRole("group", { name: "Créer ou importer" }));
    await app.user.click(making.getByRole("button", { name: "Nouvelle liste" }));
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("textbox", { name: "Nom de la nouvelle liste" })).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Musique" }));
    expect(
      side(app, "Listes de lecture")
        .getAllByRole("button")
        .every((b) => b.getAttribute("aria-current") === null),
    ).toBe(true);
  });

  it("makes a playlist from its « + »", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await rows(app);
    const plus = await app.screen.findByRole("button", { name: "Créer une liste" });
    await app.user.click(plus);
    expect(plus.getAttribute("aria-expanded")).toBe("true");
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("textbox", { name: "Nom de la nouvelle liste" })).toBeNull();

    await app.user.click(plus);
    await app.user.type(
      app.screen.getByRole("textbox", { name: "Nom de la nouvelle liste" }),
      "Route{Enter}",
    );
    await app.waitFor(() => {
      expect(heading(app)).toBe("Route");
    });
    expect(calls.find((c) => c.cmd === "playlists_edit")?.args).toEqual({
      edit: { kind: "create", name: "Route", folder: null, tracks: [] },
    });
    expect(
      side(app, "Listes de lecture")
        .getByRole("button", { name: /^Route/ })
        .getAttribute("aria-current"),
    ).toBe("true");
  });

  it("says when there is no playlist yet", async () => {
    backend({
      overrides: { playlists_get: () => ({ playlists: [], folders: [], auto: [] }) },
    });
    const app = await renderApp();
    await rows(app);
    expect(
      await side(app, "Listes de lecture").findByText(
        "Aucune liste pour l'instant : « + » en crée une.",
      ),
    ).toBeTruthy();
  });

  it("shows the track playing in its column, which can be hidden and stays so", async () => {
    backend();
    const app = await renderApp();
    const list = await rows(app);
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
    await app.user.dblClick(list[1]);
    const column = await app.screen.findByRole("complementary", { name: "En cours" });
    const inColumn = app.within(column);
    expect(inColumn.getByRole("heading", { name: "En cours" })).toBeTruthy();
    // What comes next.
    const next = await inColumn.findByRole("region", { name: "Ensuite" });
    expect(app.within(next).getAllByRole("listitem")).toHaveLength(3);

    // The lyrics open there, not over the page.
    expect(column.className).toBe("now-column");
    await app.user.click(inColumn.getByRole("button", { name: "Afficher les paroles" }));
    expect(inColumn.getByRole("dialog", { name: "Paroles" })).toBeTruthy();
    // Marked: a narrow window keeps it for them (App.css).
    expect(column.className).toBe("now-column now-column-lyrics");

    // Hidden: the lyrics close with it, and it stays hidden.
    await app.user.click(inColumn.getByRole("button", { name: "Masquer la colonne En cours" }));
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
    expect(localStorage.getItem("kanade.nowColumn")).toBe("hidden");
    const toggle = app.screen.getByRole("button", { name: "Colonne En cours" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    // The lyrics, from the player's bar, show it all the same.
    await app.user.click(app.screen.getByRole("button", { name: "Paroles" }));
    expect(await app.screen.findByRole("complementary", { name: "En cours" })).toBeTruthy();
    await app.user.click(
      app.within(app.screen.getByRole("dialog", { name: "Paroles" })).getByRole("button", {
        name: "Fermer",
      }),
    );
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();

    await app.user.click(toggle);
    expect(await app.screen.findByRole("complementary", { name: "En cours" })).toBeTruthy();
    expect(localStorage.getItem("kanade.nowColumn")).toBe("shown");
  });

  it("keeps its column shown when the window's storage refuses", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("refused");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refused");
    });
    backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const column = await app.screen.findByRole("complementary", { name: "En cours" });
    await app.user.click(
      app.within(column).getByRole("button", { name: "Masquer la colonne En cours" }),
    );
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
  });

  it("starts with its column hidden when it was left so", async () => {
    localStorage.setItem("kanade.nowColumn", "hidden");
    backend();
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    await app.screen.findByRole("region", { name: "Lecteur" });
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
  });

  it("shows the lyrics of a track of the list, nothing playing", async () => {
    backend({ overrides: { audio_coming: () => Promise.reject(new Error("no queue")) } });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.pointer({ keys: "[MouseRight]", target: list[0] });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Paroles" }));
    const column = await app.screen.findByRole("complementary", { name: "En cours" });
    // Only the lyrics' own title: no track playing to show.
    expect(app.within(column).getAllByRole("heading", { level: 2 })).toHaveLength(1);
    expect(app.within(column).getByRole("heading", { level: 2, name: "Paroles" })).toBeTruthy();
    expect(app.within(column).queryByRole("region", { name: "Ensuite" })).toBeNull();
  });
});

describe("its « Ensuite »", () => {
  const gone = {
    id: 99,
    title: "",
    artist: null,
    album: null,
    durationMs: null,
    hasCover: false,
    skip: "gone",
  };

  it("greys a track that will be passed, and names one gone from Kanade", async () => {
    backend({ overrides: { audio_coming: () => [gone] } });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const next = await app.screen.findByRole("region", { name: "Ensuite" });
    const item = app.within(next).getByRole("listitem");
    expect(item.textContent).toBe("Morceau introuvable");
    expect(item.className).toBe("dim");
  });

  it("shows what plays next in the order it plays, shuffled or repeated (KAN-71)", async () => {
    const track = (id: number, title: string) => ({ ...gone, id, title, skip: null });
    let answer = [track(91, "Dans l'ordre")];
    const { calls } = backend({ overrides: { audio_coming: () => answer } });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const shown = async (title: string) => {
      await app.waitFor(() => {
        const next = app.screen.getByRole("region", { name: "Ensuite" });
        expect(app.within(next).getByRole("listitem").textContent).toBe(title);
      });
    };
    await shown("Dans l'ordre");
    expect(calls.find((c) => c.cmd === "audio_coming")?.args).toEqual({ count: 3 });

    // Asked again as the order changes: shuffled, then repeated.
    const player = app.within(app.screen.getByRole("region", { name: "Lecteur" }));
    answer = [track(92, "Tirée au sort")];
    await app.user.click(player.getByRole("button", { name: "Lecture aléatoire" }));
    await shown("Tirée au sort");
    answer = [track(93, "Au début de la file")];
    await app.user.click(player.getByRole("button", { name: "Répéter : non" }));
    await shown("Au début de la file");
  });

  it("says nothing of a queue that cannot be read", async () => {
    const { calls } = backend({
      overrides: { audio_coming: () => Promise.reject(new Error("closed")) },
    });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const column = await app.screen.findByRole("complementary", { name: "En cours" });
    await app.waitFor(() => {
      expect(calls.some((c) => c.cmd === "audio_coming")).toBe(true);
    });
    expect(app.within(column).queryByRole("region", { name: "Ensuite" })).toBeNull();
  });
});

describe("the classic layout", () => {
  it("keeps the pages in the top bar, and each page its own column", async () => {
    backend({ layout: "classic" });
    const app = await renderApp();
    await rows(app);
    expect(document.documentElement.dataset.layout).toBe("classic");
    expect(app.screen.queryByRole("button", { name: "Page précédente" })).toBeNull();
    expect(app.screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
    // The page's own: the numbers at the right, the libraries managed elsewhere.
    const libs = side(app, "Bibliothèques suivies");
    expect(libs.getByRole("button", { name: /^Toute la musique/ }).textContent).toMatch(
      /^Toute la musique[\d\s]+$/,
    );
    await app.user.click(libs.getByRole("button", { name: /^Musique/ }));
    await rows(app, "Musique");
    // The search field on the page, not in the bar.
    expect(
      app.within(app.screen.getByRole("main")).getByRole("searchbox", {
        name: "Rechercher dans la musique",
      }),
    ).toBeTruthy();
    await app.user.click(libs.getByRole("button", { name: "Gérer les bibliothèques…" }));
    expect(heading(app)).toBe("Bibliothèques");

    await app.user.click(app.screen.getByRole("button", { name: "Listes" }));
    const lists = side(app, "Listes de lecture");
    // Each with its number at the right.
    const names = (await lists.findAllByRole("button")).map((b) => b.textContent);
    expect(names.slice(0, 4)).toEqual([
      "Nouvelle liste",
      "Nouvelle liste par règle",
      "Nouveau dossier",
      "Importer…",
    ]);
    expect(names.slice(4).map((n) => n.replace(/\d+$/, "#"))).toEqual([
      "Soirées#",
      "Apéro jazz#",
      "Dîner#",
      "Découvertes#",
      "Longues écoutes#",
      // « Rock des années 90 », 0.
      "Rock des années #",
      "Voiture#",
      // The automatic playlists that hold tracks (KAN-57): « Top 50 », 3.
      "Ajouts récents#",
      "Top #",
      "Écoutés récemment#",
      "Jamais écoutés#",
      "Les moins écoutés#",
      "Mieux notés#",
    ]);
    // An automatic playlist: its name, no picture nor kind.
    await app.user.click(lists.getByRole("button", { name: /^Top / }));
    expect(heading(app)).toBe("Top 50");
    expect(app.screen.queryByText("Liste automatique")).toBeNull();
    await app.user.click(lists.getByRole("button", { name: /^Apéro jazz/ }));
    expect(heading(app)).toBe("Apéro jazz");
    expect(app.screen.queryByText("Liste de lecture")).toBeNull();
    // « Lire » says its word, and plays.
    const play = app.screen.getByRole("button", { name: "Lire" });
    expect(play.textContent).toBe("Lire");
    await app.user.click(play);
    const bar = app.within(await app.screen.findByRole("region", { name: "Lecteur" }));
    // The player's emojis, no « En cours » column.
    expect(bar.getByRole("button", { name: "Lecture aléatoire" }).textContent).toBe("⤮");
    expect(bar.queryByRole("button", { name: "Colonne En cours" })).toBeNull();
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
    await app.user.click(bar.getByRole("button", { name: "Paroles" }));
    expect(app.screen.getByRole("dialog", { name: "Paroles" }).parentElement?.className).toBe(
      "lyrics-dock",
    );
    // A track's own, from its menu, then back to the one playing.
    const grid = await app.screen.findByRole("grid", { name: "Liste Apéro jazz" });
    const other = app.within(grid).getAllByRole("row")[3];
    await app.user.pointer({ keys: "[MouseRight]", target: other });
    await app.user.click(app.screen.getByRole("menuitem", { name: "Paroles" }));
    await app.user.click(app.screen.getByRole("button", { name: "Morceau en cours" }));
    expect(app.screen.queryByRole("button", { name: "Morceau en cours" })).toBeNull();
  });
});

describe("outside the app", () => {
  it("goes nowhere, and « Lire » has no player to ask", async () => {
    vi.resetModules();
    const { render, renderHook } = await import("@testing-library/react");
    const { useNavigation } = await import("../lib/navigation");
    const { PlayAll } = await import("./PlayAll");
    const { result } = renderHook(() => useNavigation());
    const nav = result.current;
    expect(nav.place).toEqual({ page: "tracks", library: null, list: null });
    nav.go({ page: "health" });
    nav.back();
    nav.forward();
    nav.askSearch();
    expect(nav.takeSearch()).toBe(false);
    expect([nav.canBack, nav.canForward, nav.searchAsked, nav.searchSlot]).toEqual([
      false,
      false,
      0,
      null,
    ]);
    const { container } = render(<PlayAll ids={[1]} />);
    expect(container.innerHTML).toBe("");
  });
});
