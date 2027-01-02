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
import { createOrImport } from "../dev/testMenus";
import { openPage, playerLoaded } from "../dev/testPages";
import {
  cacheAppearance,
  DEFAULT_APPEARANCE,
  type Appearance,
  type Layout,
} from "../lib/appearance";
import { lowWindow, narrowWindow, type Arrangement } from "../lib/arrangement";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

/** The fake Rust side, the appearance in `layout`. */
function backend(
  options: {
    layout?: Layout;
    arrangement?: Partial<Arrangement>;
    appearance?: Partial<Appearance>;
    overrides?: Partial<Record<string, Override>>;
  } = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  const appearance = {
    ...DEFAULT_APPEARANCE,
    ...options.appearance,
    layout: options.layout ?? "library",
    arrangement: { ...DEFAULT_APPEARANCE.arrangement, ...options.arrangement },
  };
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
    await openPage(app, "Santé");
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

    await app.user.click(libs.getByRole("button", { name: /^Toute la musique/ }));
    expect(heading(app)).toBe("Toute la musique");
    await app.user.click(back);
    await app.user.click(back);
    await app.user.click(back);
    expect(heading(app)).toBe("Toute la musique");
    expect(back).toHaveProperty("disabled", true);
  });

  it("has the pages in three places: the music, its lists, and what is for now and then (KAN-171)", async () => {
    backend();
    const app = await renderApp();
    await rows(app);
    const names = (nav: string) =>
      side(app, nav)
        .getAllByRole("button")
        .map((b) => b.textContent.replace(/[\d\s]+$/, ""));
    expect(names("Pages")).toEqual(["Accueil", "Musique", "Favoris"]);
    expect(names("Entretien et réglages")).toEqual(["Entretien", "Réglages"]);
    const foot = side(app, "Entretien et réglages");
    const upkeep = foot.getByRole("button", { name: "Entretien" });
    expect(upkeep.getAttribute("aria-expanded")).toBe("false");
    // By the keyboard: unfolded, its pages come next.
    upkeep.focus();
    await app.user.keyboard("{Enter}{Tab}");
    expect(upkeep.getAttribute("aria-expanded")).toBe("true");
    const pages = app.within(foot.getByRole("group", { name: "Entretien" }));
    expect(pages.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Santé",
      "Doublons",
      "Statistiques",
    ]);
    expect(document.activeElement?.textContent).toBe("Santé");
    await app.user.keyboard("{Enter}");
    expect(heading(app)).toBe("Santé");
    expect(pages.getByRole("button", { current: "page" }).textContent).toBe("Santé");
    // Folded, « Entretien » says that the page shown is under it.
    expect(upkeep.className).not.toContain("active");
    await app.user.click(upkeep);
    expect(foot.queryByRole("group")).toBeNull();
    expect(upkeep.className).toContain("active");
    await app.user.click(foot.getByRole("button", { name: "Réglages" }));
    expect(heading(app)).toBe("Réglages");
    expect(upkeep.className).not.toContain("active");
  });

  it("opens the libraries' and the playlists' pages from their names, and folds them (KAN-171)", async () => {
    backend();
    const app = await renderApp();
    await rows(app);
    const libs = side(app, "Bibliothèques suivies");
    const lists = side(app, "Listes de lecture");
    await lists.findByRole("button", { name: /^Apéro jazz/ });
    const title = (name: string) => app.screen.getByRole("button", { name });
    await app.user.click(title("Bibliothèques"));
    expect(heading(app)).toBe("Bibliothèques");
    expect(title("Bibliothèques").getAttribute("aria-current")).toBe("page");
    await app.user.click(title("Listes"));
    expect(heading(app)).toBe("Apéro jazz");
    expect(title("Bibliothèques").getAttribute("aria-current")).toBeNull();
    // On its page already, it stays on the playlist shown.
    await app.user.click(lists.getByRole("button", { name: /^Dîner/ }));
    await app.user.click(title("Listes"));
    expect(heading(app)).toBe("Dîner");

    await app.user.click(app.screen.getByRole("button", { name: "Replier les bibliothèques" }));
    expect(libs.queryByRole("button", { name: /^Toute la musique/ })).toBeNull();
    expect(title("Bibliothèques")).toBeTruthy();
    expect(lists.getByRole("button", { name: /^Dîner/ })).toBeTruthy();
    // Kept from one launch to the next, one apart from the other.
    app.cleanup();
    const again = await renderApp();
    await side(again, "Listes de lecture").findByRole("button", { name: /^Dîner/ });
    expect(
      side(again, "Bibliothèques suivies").queryByRole("button", { name: /^Toute la musique/ }),
    ).toBeNull();
    await again.user.click(again.screen.getByRole("button", { name: "Déplier les bibliothèques" }));
    expect(
      side(again, "Bibliothèques suivies").getByRole("button", { name: /^Toute la musique/ }),
    ).toBeTruthy();
    await again.user.click(again.screen.getByRole("button", { name: "Replier les listes" }));
    expect(side(again, "Listes de lecture").queryByRole("button", { name: /^Dîner/ })).toBeNull();
    // Folded, a playlist is still made from there.
    expect(again.screen.getByRole("button", { name: "Créer ou importer" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it("folds as at first when the window's storage holds something else, or refuses", async () => {
    for (const kept of ['{"libraries":"oui"}', "null", "[", "true"]) {
      localStorage.setItem("kanade.folds", kept);
      backend();
      const app = await renderApp();
      await rows(app);
      expect(app.screen.getByRole("button", { name: "Replier les bibliothèques" })).toBeTruthy();
      expect(app.screen.getByRole("button", { name: "Entretien", expanded: false })).toBeTruthy();
      app.cleanup();
    }
    backend();
    const app = await renderApp();
    await rows(app);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refused");
    });
    await app.user.click(app.screen.getByRole("button", { name: "Entretien" }));
    expect(app.screen.getByRole("button", { name: "Santé" })).toBeTruthy();
  });

  it("keeps the way to their pages when neither can be read", async () => {
    const refuse = () => Promise.reject(new Error("fermée"));
    backend({ overrides: { libraries_list: refuse, playlists_get: refuse } });
    const app = await renderApp();
    expect(app.screen.getByRole("button", { name: "Créer ou importer" })).toHaveProperty(
      "disabled",
      true,
    );
    await app.user.click(app.screen.getByRole("button", { name: "Bibliothèques" }));
    expect(heading(app)).toBe("Bibliothèques");
    expect(await app.screen.findByRole("alert")).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Listes" }));
    expect(await app.screen.findByRole("alert")).toBeTruthy();
  });

  it("searches the music from any page, in the top bar", async () => {
    backend();
    const app = await renderApp();
    await rows(app);
    // On the music's page, its field is in the top bar; its filters' chips stay on the page.
    const field = await app.within(app.screen.getByRole("banner")).findByRole("searchbox", {
      name: "Rechercher dans la musique",
    });
    expect(field.getAttribute("placeholder")).toBe("Titre, artiste, album, genre, compositeur…");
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
    ).toHaveLength(1);

    await openPage(app, "Statistiques");
    expect(app.screen.queryByRole("searchbox")).toBeNull();
    // Any other page has the same words, and the same key.
    await app.user.click(
      app.screen.getByRole("button", {
        name: /^Rechercher dans la musique : ?Titre, artiste, album, genre, compositeur… ?Ctrl\+F$/,
      }),
    );
    const again = await app.screen.findByRole("searchbox", { name: "Rechercher dans la musique" });
    await app.waitFor(() => {
      expect(document.activeElement).toBe(again);
    });
    expect(heading(app)).toBe("Toute la musique");
  });

  it("lists the libraries and the playlists, and opens them", async () => {
    backend();
    const app = await renderApp();
    await rows(app);
    const lists = await app.screen.findByRole("navigation", { name: "Listes de lecture" });
    const playlist = await app.within(lists).findByRole("button", { name: /^Apéro jazz/ });
    expect(playlist.textContent).toMatch(/^Apéro jazzListe · \d+ morceaux$/);
    expect(playlist.querySelector(".side-thumb")).toBeTruthy();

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
    // Its page starts with its picture: « + » of the column makes them (KAN-186).
    expect(
      app.within(app.screen.getByRole("main")).queryByRole("button", { name: "Créer ou importer" }),
    ).toBeNull();
    await createOrImport(app, "Nouvelle liste…");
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
    const plus = await app.screen.findByRole("button", { name: "Créer ou importer" });
    await app.user.click(plus);
    expect(plus.getAttribute("aria-expanded")).toBe("true");
    await app.user.keyboard("{Escape}");
    expect(document.activeElement).toBe(plus);
    await createOrImport(app, "Nouvelle liste…");
    await app.user.click(app.screen.getByRole("button", { name: "Annuler" }));
    expect(app.screen.queryByRole("textbox", { name: "Nom de la nouvelle liste" })).toBeNull();

    await createOrImport(app, "Nouvelle liste…");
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

  it("scrolls under a playlist dragged near its foot (KAN-186)", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await rows(app);
    const lists = side(app, "Listes de lecture");
    const voiture = lists.getByRole("button", { name: /^Voiture/ });
    // jsdom has no layout: 300 px of a column of 900.
    const column = voiture.closest("nav")?.parentElement as HTMLElement;
    column.style.overflowY = "auto";
    Object.defineProperty(column, "scrollHeight", { value: 900 });
    Object.defineProperty(column, "clientHeight", { value: 300 });
    column.getBoundingClientRect = () => new DOMRect(0, 0, 200, 300);
    document.elementFromPoint = vi.fn(() => null);
    app.fireEvent.pointerDown(voiture, { button: 0, clientY: 200 });
    app.fireEvent.pointerMove(window, { clientY: 290 });
    expect(column.scrollTop).toBeGreaterThan(0);
    app.fireEvent.pointerUp(window);
    // Over nothing: it stays where it is.
    expect(calls.some((c) => c.cmd === "playlists_edit")).toBe(false);
  });

  it("says that the playlists are being read", async () => {
    backend({ overrides: { playlists_get: () => new Promise(() => undefined) } });
    const app = await renderApp();
    await app.user.click(app.screen.getByRole("button", { name: "Listes" }));
    expect(app.within(app.screen.getByRole("main")).getByText("Chargement…")).toBeTruthy();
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

    // Hidden, it stays hidden.
    await app.user.click(inColumn.getByRole("button", { name: "Masquer la colonne En cours" }));
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
    expect(localStorage.getItem("kanade.nowColumn")).toBe("hidden");
    const toggle = app.screen.getByRole("button", { name: "Colonne En cours" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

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
    await playerLoaded(app);
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
  });

  it("says nothing of what comes next when the queue cannot be read", async () => {
    backend({ overrides: { audio_coming: () => Promise.reject(new Error("no queue")) } });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    const column = await app.screen.findByRole("complementary", { name: "En cours" });
    expect(app.within(column).getByRole("heading", { level: 2, name: "En cours" })).toBeTruthy();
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

/** The blocks as the keyboard and a screen reader meet them. */
const blocks = (app: App) =>
  [...(app.view.container.querySelector(".app-library")?.children ?? [])].flatMap((element) => {
    if (element.matches(".topbar")) return ["top"];
    if (element.matches("main, .center-column")) return ["page"];
    const label = element.getAttribute("aria-label");
    if (element.matches(".library-side")) return ["menu"];
    return element.matches(".now-column, .now-playing, .column-edge") && label ? [label] : [];
  });

/** The window's answer to this media query, changed as its width would. */
function windowMatching(asked: string) {
  const real = window.matchMedia.bind(window);
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = real(query);
    if (query === asked)
      list.addEventListener = ((_: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      }) as typeof list.addEventListener;
    return list;
  });
  return (app: App, matches: boolean) => {
    app.act(() => {
      for (const listener of listeners) listener({ matches } as MediaQueryListEvent);
    });
  };
}

describe("a window with little room (KAN-192)", () => {
  const names = (app: App, list: string) =>
    side(app, list)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
  const PAGES = ["Accueil", "Musique", "Favoris", "Santé", "Doublons", "Statistiques", "Réglages"];

  it("has the pages on a row of pictures when it is low", async () => {
    const low = windowMatching(lowWindow(100));
    backend({ overrides: { favorites_count: () => 12 } });
    const app = await renderApp();
    await rows(app);
    expect(names(app, "Pages")).toEqual([null, null, null]);
    low(app, true);
    expect(names(app, "Pages")).toEqual(PAGES);
    // Nothing is folded any more: each is a click away.
    expect(app.screen.queryByRole("button", { name: "Entretien" })).toBeNull();
    const favorites = side(app, "Pages").getByRole("button", { name: "Favoris" });
    await app.waitFor(() => {
      expect(favorites.title).toBe("Favoris (12)");
    });
    await openPage(app, "Santé");
    expect(heading(app)).toBe("Santé");
    const health = side(app, "Pages").getByRole("button", { name: "Santé" });
    expect([health.title, health.getAttribute("aria-current")]).toEqual(["Santé", "page"]);
    // The médiathèque is still there, and has the rest of the height.
    expect(
      side(app, "Bibliothèques suivies").getByRole("button", { name: /^Musique/ }),
    ).toBeTruthy();
    expect(blocks(app)).toContain("Largeur du menu");
    low(app, false);
    expect(names(app, "Pages")).toEqual([null, null, null]);
  });

  it("has a rail when it is narrow, which opens the médiathèque beside it", async () => {
    const narrow = windowMatching(narrowWindow(100));
    backend();
    const app = await renderApp();
    await rows(app);
    narrow(app, true);
    expect([...names(app, "Pages"), ...names(app, "Entretien et réglages")]).toEqual(PAGES);
    // Too narrow for its width to be chosen.
    expect(blocks(app)).toEqual(["top", "menu", "page", "Lecteur"]);
    expect(app.screen.queryByRole("navigation", { name: "Listes de lecture" })).toBeNull();

    const open = app.screen.getByRole("button", {
      name: "Toute la musique : choisir une bibliothèque ou une liste",
    });
    await app.user.click(open);
    await app.user.click(
      await side(app, "Listes de lecture").findByRole("button", { name: /^Apéro jazz/ }),
    );
    expect(heading(app)).toBe("Apéro jazz");
    expect(app.screen.queryByRole("dialog")).toBeNull();
  });

  it("marks the favourites' picture when what plays comes from them", async () => {
    const { NavButton } = await import("./NavButton");
    const { render, screen } = await import("@testing-library/react");
    render(
      <NavButton active={false} icon="heart" bare playing="paused" onSelect={vi.fn()}>
        Favoris
      </NavButton>,
    );
    expect(screen.getByRole("button", { name: "Favoris" }).textContent).toBe("En pause");
  });
});

describe("its blocks where they are chosen (KAN-155)", () => {
  const EDGE = "Largeur du menu";
  const NOW_EDGE = "Largeur de la colonne En cours";
  const PLAYER_EDGE = "Largeur du lecteur";

  it.each<[Partial<Arrangement>, string[]]>([
    [{}, ["top", "menu", EDGE, "page", NOW_EDGE, "En cours", "Lecteur"]],
    [{ menu: "right" }, ["top", "En cours", NOW_EDGE, "page", EDGE, "menu", "Lecteur"]],
    [{ player: "top" }, ["top", "Lecteur", "menu", EDGE, "page", NOW_EDGE, "En cours"]],
    [{ player: "left" }, ["top", "Lecteur", PLAYER_EDGE, "menu", EDGE, "page"]],
    [{ player: "right" }, ["top", "menu", EDGE, "page", PLAYER_EDGE, "Lecteur"]],
    [{ player: "right", menu: "right" }, ["top", "page", EDGE, "menu", PLAYER_EDGE, "Lecteur"]],
  ])("come in the order they are seen: %o", async (arrangement, order) => {
    backend({ arrangement });
    const app = await renderApp();
    const list = await rows(app);
    // Nothing plays: no « En cours », the player is at its place.
    expect(blocks(app)).toEqual(
      order.filter((block) => block !== "En cours" && block !== NOW_EDGE),
    );
    await app.user.dblClick(list[0]);
    await playerLoaded(app);
    expect(blocks(app)).toEqual(order);
  });

  it("makes the player a column, with the cover and what comes next in it", async () => {
    backend({ arrangement: { player: "right" } });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[1]);
    const player = await playerLoaded(app);
    // Files dropped on it play at once, as on the bar.
    expect(player.dataset.drop).toBe("play");
    const inPlayer = app.within(player);
    const next = await inPlayer.findByRole("region", { name: "Ensuite" });
    expect(app.within(next).getAllByRole("listitem")).toHaveLength(3);
    expect(player.querySelector(".now-column-cover")).toBeTruthy();
    expect(inPlayer.getByText(/^Depuis/)).toBeTruthy();
    for (const name of ["Précédent", "Pause", "Suivant", "Couper le son", "Mini-lecteur"])
      expect(inPlayer.getByRole("button", { name })).toBeTruthy();
    expect(inPlayer.getByRole("slider", { name: "Position dans le morceau" })).toBeTruthy();
    // « En cours » says nothing more: neither it nor its button.
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
    expect(inPlayer.queryByRole("button", { name: "Colonne En cours" })).toBeNull();

    // The queue opens from it.
    await app.user.click(inPlayer.getByRole("button", { name: "File d'attente" }));
    const queue = await inPlayer.findByRole("dialog", { name: "File d'attente" });
    await app.user.click(app.within(queue).getByRole("button", { name: "Fermer" }));
    expect(inPlayer.queryByRole("dialog", { name: "File d'attente" })).toBeNull();
  });

  it("makes it a bar again in a window with no room for its column", async () => {
    const narrower = windowMatching("(width < 960px)");
    backend({ arrangement: { player: "left" } });
    const app = await renderApp();
    const list = await rows(app);
    await app.user.dblClick(list[0]);
    await playerLoaded(app);
    expect(blocks(app)).toEqual(["top", "Lecteur", PLAYER_EDGE, "menu", EDGE, "page"]);
    /** Where its heart is: at the end of the title's line, or with the fixed
        buttons of the bar (KAN-227). */
    const heartIn = (part: string) => document.querySelector(`${part} .now-heart`) !== null;
    expect([heartIn(".now-track"), heartIn(".now-side")]).toEqual([true, false]);
    narrower(app, true);
    // Moved, the player asks again what it plays.
    await app.waitFor(() => {
      expect(blocks(app)).toEqual(["top", "menu", EDGE, "page", NOW_EDGE, "En cours", "Lecteur"]);
    });
    expect([heartIn(".now-track"), heartIn(".now-side")]).toEqual([false, true]);
    // Wide again: at the side chosen.
    narrower(app, false);
    await app.waitFor(() => {
      expect(blocks(app)).toEqual(["top", "Lecteur", PLAYER_EDGE, "menu", EDGE, "page"]);
    });
  });
});

describe("Platine (KAN-156)", () => {
  /** The button that names what the page shows, and its panel. */
  const button = (app: App, name: string | RegExp) => app.screen.getByRole("button", { name });
  const CHOOSE = " : choisir une bibliothèque ou une liste";
  const panel = (app: App) => app.screen.queryByRole("dialog", { name: "Bibliothèques et listes" });

  it("has the player in a large column at the left, before the pages", async () => {
    const { calls } = backend({ layout: "deck" });
    const app = await renderApp();
    expect(document.documentElement.dataset.layout).toBe("deck");
    const list = await rows(app);
    // Its place is kept while nothing plays, and files dropped there play.
    const empty = await app.screen.findByRole("region", { name: "Lecteur" });
    expect(await app.within(empty).findByText("Rien en cours")).toBeTruthy();
    expect(empty.dataset.drop).toBe("play");
    expect(empty.querySelector(".now-column-cover")).toBeTruthy();
    expect(blocks(app)).toEqual(["Lecteur", "top", "page"]);

    await app.user.dblClick(list[1]);
    const player = await playerLoaded(app);
    const inPlayer = app.within(player);
    expect(player.querySelector(".now-column-cover")).toBeTruthy();
    for (const name of [
      "Lecture aléatoire",
      "Précédent",
      "Pause",
      "Suivant",
      /^Répéter/,
      "Couper le son",
      "Minuterie de mise en veille",
      "Mini-lecteur",
      "File d'attente",
    ])
      expect(inPlayer.getByRole("button", { name })).toBeTruthy();
    expect(inPlayer.getByRole("slider", { name: "Position dans le morceau" })).toBeTruthy();
    // As many of the next tracks as a tall window shows.
    await inPlayer.findByRole("region", { name: "Ensuite" });
    expect(calls.find((c) => c.cmd === "audio_coming")?.args).toMatchObject({ count: 12 });
    // Nothing to widen, no « En cours » column, one player.
    expect(blocks(app)).toEqual(["Lecteur", "top", "page"]);
    expect(inPlayer.queryByRole("button", { name: "Colonne En cours" })).toBeNull();
    expect(app.screen.queryByRole("separator")).toBeNull();
  });

  it("has the pages as tabs over the page", async () => {
    backend({ layout: "deck" });
    const app = await renderApp();
    await rows(app);
    const pages = side(app, "Pages");
    expect(pages.getAllByRole("button").map((b) => b.textContent.replace(/[\d\s]+$/, ""))).toEqual([
      "Accueil",
      "Musique",
      "Favoris",
      "Listes",
      "Bibliothèques",
      "Santé",
      "Doublons",
      "Statistiques",
      "Réglages",
    ]);
    await app.user.click(pages.getByRole("button", { name: "Santé" }));
    expect(heading(app)).toBe("Santé");
    expect(pages.getByRole("button", { name: "Santé" }).getAttribute("aria-current")).toBe("page");
    // No library nor playlist there: the button says what it is for.
    expect(button(app, "Bibliothèques et listes").textContent).toBe("Bibliothèques et listes");
    await app.user.click(button(app, "Page précédente"));
    expect(heading(app)).toBe("Toute la musique");
    expect(button(app, `Toute la musique${CHOOSE}`)).toBeTruthy();
  });

  it("opens the libraries and the playlists from its button, by the keyboard too", async () => {
    backend({ layout: "deck" });
    const app = await renderApp();
    await rows(app);
    const all = button(app, `Toute la musique${CHOOSE}`);
    expect(panel(app)).toBeNull();
    all.focus();
    await app.user.keyboard("{Enter}");
    expect(all.getAttribute("aria-expanded")).toBe("true");
    const libs = side(app, "Bibliothèques suivies");
    await libs.findByRole("button", { name: /^Musique/ });
    // Escape: closed, the focus back on it, the page as it was.
    await app.user.keyboard("{Escape}");
    expect(panel(app)).toBeNull();
    expect(document.activeElement).toBe(all);
    expect(heading(app)).toBe("Toute la musique");

    // A library.
    await app.user.click(all);
    await app.user.click(
      await side(app, "Bibliothèques suivies").findByRole("button", { name: /^Musique/ }),
    );
    expect(panel(app)).toBeNull();
    await rows(app, "Musique");
    expect(heading(app)).toBe("Musique");

    // A playlist, a folder of playlists and an automatic one: each named.
    for (const [choice, name] of [
      [/^Dîner/, "Dîner"],
      [/^Soirées/, "Soirées"],
      [/^Top /, "Top 50"],
    ] as const) {
      await app.user.click(app.view.container.querySelector(".mediatheque-btn") as Element);
      await app.user.click(
        await side(app, "Listes de lecture").findByRole("button", { name: choice }),
      );
      expect(panel(app)).toBeNull();
      expect(heading(app)).toBe(name);
      expect(button(app, `${name}${CHOOSE}`)).toBeTruthy();
    }
    // The Listes page with none chosen: its first one.
    await app.user.click(side(app, "Pages").getByRole("button", { name: "Listes" }));
    expect(button(app, `${heading(app)}${CHOOSE}`)).toBeTruthy();
  });

  it("makes a playlist from there, and opens it", async () => {
    backend({ layout: "deck" });
    const app = await renderApp();
    await rows(app);
    await app.user.click(button(app, `Toute la musique${CHOOSE}`));
    // Its menu is drawn out of the panel, which stays: Escape closes the one, then the other.
    await app.user.click(await app.screen.findByRole("button", { name: "Créer ou importer" }));
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(panel(app)).toBeTruthy();
    await createOrImport(app, "Nouvelle liste…");
    await app.user.type(app.screen.getByRole("textbox", { name: /Nom/ }), "Soir de neige{Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Soir de neige");
    });
    expect(panel(app)).toBeNull();
    expect(button(app, `Soir de neige${CHOOSE}`)).toBeTruthy();
  });

  it("opens the editor of a playlist by rule from there, and goes back to where it was", async () => {
    const { calls } = backend({ layout: "deck" });
    const app = await renderApp();
    await rows(app);
    await app.user.click(button(app, `Toute la musique${CHOOSE}`));
    await createOrImport(app, "Nouvelle liste par règle…");
    const form = () =>
      app.within(app.screen.getByRole("form", { name: "Nouvelle liste par règle" }));
    expect(panel(app)).toBeNull();
    await app.user.click(form().getByRole("button", { name: "Annuler" }));
    await rows(app);
    expect(button(app, `Toute la musique${CHOOSE}`)).toBeTruthy();

    // Made from the music: in no folder, as no playlist was shown.
    await app.user.click(button(app, `Toute la musique${CHOOSE}`));
    await createOrImport(app, "Nouvelle liste par règle…");
    await app.user.click(form().getByRole("checkbox", { name: "Au plus" }));
    await app.user.type(form().getByRole("textbox", { name: "Nom de la liste" }), "Courte{Enter}");
    await app.waitFor(() => {
      expect(heading(app)).toBe("Courte");
    });
    expect(calls.filter((c) => c.cmd === "playlists_edit").slice(-1)[0].args).toMatchObject({
      edit: { kind: "createRule", name: "Courte", folder: null },
    });
  });

  it("leaves the room to the page with another player", async () => {
    backend({
      layout: "deck",
      overrides: {
        players_list: () => ({
          detected: [],
          chosen: { kind: "default", opensWith: null },
        }),
      },
    });
    const app = await renderApp();
    await rows(app);
    await app.waitFor(() => {
      expect(blocks(app)).toEqual(["top", "page"]);
    });
  });

  it.each([
    [100, 860],
    [130, 1118],
  ])(
    "makes it a bar at the bottom with no room for it, the text at %i %",
    async (textSize, limit) => {
      const narrower = windowMatching(`(width < ${String(limit)}px)`);
      backend({ layout: "deck", appearance: { textSize } });
      const app = await renderApp();
      const list = await rows(app);
      await app.user.dblClick(list[0]);
      await app.screen.findByRole("button", { name: "File d'attente" });
      const page = app.view.container.querySelector(".center-column");
      narrower(app, true);
      await app.waitFor(() => {
        expect(blocks(app)).toEqual(["top", "page", "Lecteur"]);
      });
      // There is no « En cours » column to show or hide.
      expect(app.screen.queryByRole("button", { name: "Colonne En cours" })).toBeNull();
      // The page is the same one: its scroll and the focus are kept.
      expect(app.view.container.querySelector(".center-column")).toBe(page);
      narrower(app, false);
      await app.waitFor(() => {
        expect(blocks(app)).toEqual(["Lecteur", "top", "page"]);
      });
    },
  );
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
    expect(names[0]).toBe("Créer ou importer");
    expect(names.slice(1).map((n) => n.replace(/\d+$/, "#"))).toEqual([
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
    // An automatic playlist, then one by hand.
    await app.user.click(lists.getByRole("button", { name: /^Top / }));
    expect(heading(app)).toBe("Top 50");
    await app.user.click(lists.getByRole("button", { name: /^Apéro jazz/ }));
    expect(heading(app)).toBe("Apéro jazz");
    // « Lire » says its word, and plays.
    const play = app.screen.getByRole("button", { name: "Lire" });
    expect(play.textContent).toBe("Lire");
    await app.user.click(play);
    const bar = app.within(await playerLoaded(app));
    // The same icons (KAN-206), no « En cours » column.
    const shuffle = bar.getByRole("button", { name: "Lecture aléatoire" });
    expect(shuffle.querySelector(".icon-shuffle")).not.toBeNull();
    expect(bar.queryByRole("button", { name: "Colonne En cours" })).toBeNull();
    expect(app.screen.queryByRole("complementary", { name: "En cours" })).toBeNull();
  });
});

describe("outside the app", () => {
  it("goes nowhere, and « Lire » has no player to ask", async () => {
    vi.resetModules();
    const { render, renderHook } = await import("@testing-library/react");
    const { MUSIC, useNavigation } = await import("../lib/navigation");
    const { PlayAll } = await import("./PlayAll");
    const { result } = renderHook(() => useNavigation());
    const nav = result.current;
    expect(nav.place).toBe(MUSIC);
    nav.go({ page: "health" });
    nav.open("health");
    for (const change of [nav.turn, nav.close, nav.search, nav.amend]) change({ query: "air" });
    nav.keep("scroll", 12);
    expect(nav.kept("scroll")).toBeUndefined();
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
    // A row of the queue has no menu to open (KAN-175).
    const { useQueueMenu } = await import("../lib/queue");
    const row = { position: 0, id: 1 };
    const asked = { x: 0, y: 0, rows: [row], focus: row, title: "", length: 1, under: true };
    renderHook(useQueueMenu).result.current(asked);
    expect(document.querySelector("[role=menu]")).toBeNull();
  });
});
