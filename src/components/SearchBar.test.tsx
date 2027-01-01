// @vitest-environment jsdom
// The search and the filters as a user sees them, above the three tabs of
// the music page, with tracks made by hand.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { openTab, trailOf } from "../dev/testPages";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

let nextId = 1;
function row(fields: {
  title: string;
  artist?: string;
  album?: string;
  genre?: string | null;
  year?: number;
  format?: string;
  bitrate?: number;
  file?: string;
  favorite?: boolean;
  rating?: number;
  plays?: number;
}): TrackRow {
  const id = nextId++;
  const album = fields.album ?? "Album";
  return [
    id,
    1,
    0,
    null,
    `D:\\Musique\\${album}\\${fields.file ?? fields.title}.flac`,
    fields.title,
    fields.artist ?? "Artiste",
    null,
    album,
    id,
    null,
    fields.year ?? 2000,
    fields.genre === undefined ? "Jazz" : fields.genre,
    fields.format ?? "FLAC",
    240_000,
    fields.bitrate ?? 900,
    25_000_000,
    null,
    1_700_000_000_000,
    true,
    false,
    fields.favorite ?? false,
    fields.rating ?? 0,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    fields.plays ?? 0,
    null,
    0,
  ];
}

const SAMPLE = (): TrackRow[] => {
  nextId = 1;
  return [
    row({ title: "Blue in Green", artist: "Miles Davis", album: "Kind of Blue", year: 1959 }),
    row({
      title: "So What",
      artist: "Miles Davis",
      album: "Kind of Blue",
      year: 1959,
      favorite: true,
      rating: 4,
      plays: 12,
    }),
    row({
      title: "Highway to Hell",
      artist: "AC/DC",
      album: "Highway",
      genre: "Rock",
      year: 1979,
      format: "MP3",
      bitrate: 320,
      rating: 2,
    }),
    row({
      title: "01 - piste",
      album: "Inconnus",
      genre: null,
      file: "bootleg_tokyo_1994",
      format: "MP3",
      bitrate: 128,
    }),
  ];
};

function backend(listed: TrackRow[] = SAMPLE()) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "tracks_list") return listed;
      if (cmd === "track_cover") return new Uint8Array(0);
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
  rtl.render(<App />);
  const app = { ...rtl, user: userEvent.setup() };
  await app.screen.findByRole("grid", { name: "Toute la musique" });
  return app;
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** The titles of the list, in order. */
const titles = (app: App) =>
  app.screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.querySelector("[role=gridcell]")?.firstChild?.textContent);

const field = (app: App) =>
  app.screen.getByRole<HTMLInputElement>("searchbox", { name: "Rechercher dans la musique" });

/** Types a search and waits for the list to follow it. */
async function search(app: App, text: string, expected: number) {
  await app.user.type(field(app), text);
  await app.waitFor(() => {
    expect(titles(app)).toHaveLength(expected);
  });
}

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Search", () => {
  it("needs every word, in any field and order, case, accents and punctuation aside", async () => {
    backend();
    const app = await renderApp();
    // « blue » is in the album too: both tracks of Kind of Blue.
    await search(app, "blue miles", 2);
    const searchFor = async (text: string, expected: string[]) => {
      await app.user.clear(field(app));
      await app.user.type(field(app), text);
      await app.waitFor(() => {
        expect(titles(app)).toEqual(expected);
      });
    };
    await searchFor("green miles", ["Blue in Green"]);
    await searchFor("acdc", ["Highway to Hell"]);
    // A word in the file name only.
    await searchFor("tokyo", ["01 - piste"]);
  });

  it("takes any character typed, and says when nothing matches", async () => {
    backend();
    const app = await renderApp();
    await app.user.type(field(app), '"%_*\\{{zzz');
    expect(
      await app.screen.findByText("Rien ne correspond à cette recherche ni à ces filtres."),
    ).toBeTruthy();
    expect(app.screen.getAllByRole("status").map((s) => s.textContent)).toContain("Aucun résultat");
    // « Tout effacer » there empties the field too.
    await app.user.click(app.screen.getByRole("button", { name: "Tout effacer" }));
    expect(field(app).value).toBe("");
    await app.waitFor(() => {
      expect(titles(app)).toHaveLength(4);
    });
  });

  it("empties the field with Escape, and comes to it with Ctrl+F", async () => {
    backend();
    const app = await renderApp();
    await search(app, "so what", 1);
    await app.user.keyboard("{Escape}");
    expect(field(app).value).toBe("");
    await app.waitFor(() => {
      expect(titles(app)).toHaveLength(4);
    });
    // Escape on an empty field leaves it to the page.
    await app.user.keyboard("{Escape}");
    app.screen.getByRole("grid", { name: "Toute la musique" }).focus();
    await app.user.keyboard("{Control>}f{/Control}");
    expect(document.activeElement).toBe(field(app));
  });

  it("keeps the search from tab to tab", async () => {
    backend();
    const app = await renderApp();
    await search(app, "miles", 2);
    await app.user.click(app.screen.getByRole("tab", { name: "Albums" }));
    expect(await app.screen.findByText("1 album")).toBeTruthy();
    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    expect(await app.screen.findByText("1 artiste")).toBeTruthy();
    expect(field(app).value).toBe("miles");
  });
});

describe("What a search finds (KAN-173)", () => {
  /** The artists and albums above the tracks. */
  const named = (app: App) =>
    app.screen.queryByRole("region", { name: "Artistes et albums trouvés" });
  const cards = (app: App) =>
    [...(named(app)?.querySelectorAll(".found-card") ?? [])].map((card) =>
      [...card.children].slice(1).map((part) => part.textContent),
    );
  const said = (app: App) => field(app).parentElement?.querySelector("[role=status]")?.textContent;

  it("shows the artists and the albums above the tracks, and how many there are", async () => {
    backend();
    const app = await renderApp();
    expect(named(app)).toBeNull();
    expect(said(app)).toBe("");
    await search(app, "miles", 2);
    expect(cards(app)).toEqual([
      ["Miles Davis", "Artiste · 1 album"],
      ["Kind of Blue", "Album · Miles Davis · 1959"],
    ]);
    expect(said(app)).toBe("2 morceaux");
    // Nothing appears on the page but them: no line of its own over the tabs.
    expect(app.screen.queryByRole("button", { name: "Tout effacer" })).toBeNull();
    // The words are marked, wherever the rows have them.
    const marks = () =>
      [...document.querySelectorAll("[role=grid] mark, .found-groups mark")].map(
        (m) => m.textContent,
      );
    expect(marks()).toEqual(["Miles", "Miles", "Miles"]);
    await app.user.type(field(app), " gre");
    await app.waitFor(() => {
      expect(marks()).toEqual(["Miles", "Gre", "Miles"]);
    });
    expect(said(app)).toBe("1 morceau");
    // By its track: its artist and its album.
    expect(cards(app).map(([name]) => name)).toEqual(["Miles Davis", "Kind of Blue"]);
    // Filters alone are no words: no artist to propose.
    await app.user.clear(field(app));
    await app.waitFor(() => {
      expect(named(app)).toBeNull();
    });
  });

  it("opens an artist's page in one click, all of it, and comes back to the results", async () => {
    backend();
    const app = await renderApp();
    await search(app, "blue green", 1);
    await app.user.click(app.screen.getByRole("button", { name: /^Miles Davis/ }));
    const page = app.screen.getByRole("article", { name: "Miles Davis" });
    // Their two tracks, not the only one found; the search is let go.
    expect(app.within(page).getAllByRole("row")).toHaveLength(3);
    expect(field(app).value).toBe("");
    expect(named(app)).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Page précédente" }));
    expect(field(app).value).toBe("blue green");
    await app.user.click(app.screen.getByRole("button", { name: /^Kind of Blue/ }));
    expect(app.screen.getByRole("article", { name: "Kind of Blue" })).toBeTruthy();
  });

  it("plays what it finds, and files it, as any album", async () => {
    const { calls } = backend();
    const app = await renderApp();
    await search(app, "miles", 2);
    const added = () => calls.filter((c) => c.cmd === "audio_add").map((c) => c.args);
    await app.user.click(app.screen.getByRole("button", { name: "Lire « Miles Davis »" }));
    expect(added()).toEqual([
      expect.objectContaining({ ids: [1, 2], origin: { kind: "artist", name: "Miles Davis" } }),
    ]);
    await app.user.pointer({
      keys: "[MouseRight]",
      target: app.screen.getByRole("button", { name: /^Kind of Blue/ }),
    });
    const menu = app.screen.getByRole("menu", { name: "Actions sur « Kind of Blue »" });
    await app.user.click(app.within(menu).getByRole("menuitem", { name: "Lire ensuite" }));
    expect(added()[1]).toMatchObject({ ids: [1, 2], mode: "next" });
    expect(app.screen.queryByRole("menu")).toBeNull();
  });

  it("proposes on each tab what the tab does not list", async () => {
    backend();
    const app = await renderApp();
    await search(app, "miles", 2);
    const tab = (name: string) => app.user.click(app.screen.getByRole("tab", { name }));
    await tab("Albums");
    expect(cards(app).map(([name]) => name)).toEqual(["Miles Davis"]);
    await tab("Artistes");
    expect(cards(app).map(([name]) => name)).toEqual(["Kind of Blue"]);
    // Marked in the list of names too; gone from an artist's own page.
    const list = app.screen.getByRole("listbox");
    expect(list.querySelector("mark")?.textContent).toBe("Miles");
    await app.user.click(app.within(list).getByRole("option"));
    expect(app.screen.getByRole("article", { name: "Miles Davis" })).toBeTruthy();
    expect(named(app)).toBeNull();
  });

  it("goes to the list with Enter or ↓, then plays with Enter", async () => {
    const { calls } = backend();
    const app = await renderApp();
    const list = () => app.screen.getByRole("grid", { name: "Toute la musique" });
    const row = () => list().getAttribute("aria-activedescendant");
    // At once, without waiting for the pause of the typing.
    await app.user.type(field(app), "miles{Enter}");
    expect(titles(app)).toEqual(["Blue in Green", "So What"]);
    expect(document.activeElement).toBe(list());
    expect(row()).toBe("track-1");
    await app.user.keyboard("{Enter}");
    expect(calls.find((c) => c.cmd === "audio_add")?.args).toMatchObject({ ids: [1, 2], start: 0 });
    // Back to the field, and to the row it was on.
    await app.user.keyboard("{ArrowDown}{Control>}f{/Control}");
    expect(document.activeElement).toBe(field(app));
    await app.user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(list());
    expect(row()).toBe("track-2");
  });

  it("goes to whatever a tab lists", async () => {
    backend();
    const app = await renderApp();
    const tab = (name: string) => openTab(app, name);
    for (const name of ["Albums", "Artistes"]) {
      await tab(name);
      field(app).focus();
      await app.user.keyboard("{ArrowDown}");
      expect(document.activeElement).toBe(app.screen.getByRole("listbox"));
    }
    // An album open: its tracks.
    await tab("Albums");
    await app.user.click(app.screen.getByText("Kind of Blue"));
    field(app).focus();
    await app.user.keyboard("{ArrowDown}");
    expect(document.activeElement?.getAttribute("role")).toBe("grid");
    // Folders are buttons: the first of them.
    await tab("Dossiers");
    field(app).focus();
    await app.user.keyboard("{Enter}");
    expect(document.activeElement?.classList.contains("folder-row")).toBe(true);
    // In one that is open too, past what goes back or plays it.
    await app.user.click(document.activeElement as HTMLElement);
    expect(trailOf(app)).toHaveLength(3);
    field(app).focus();
    await app.user.keyboard("{Enter}");
    expect(document.activeElement?.classList.contains("folder-row")).toBe(true);
    // Nothing found: what empties the search.
    await app.user.type(field(app), "zzz{Enter}");
    expect(document.activeElement?.textContent).toBe("Tout effacer");
    await app.user.click(document.activeElement as HTMLElement);
    // Alt+↓ is not for the field.
    field(app).focus();
    await app.user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(document.activeElement).toBe(field(app));
  });
});

describe("Filters", () => {
  /** The filters panel, opened. */
  async function openPanel(app: App) {
    await app.user.click(app.screen.getByRole("button", { name: /^Filtres/ }));
    return app.within(app.screen.getByRole("group", { name: "Filtres" }));
  }

  it("shows what each choice would leave, and the tags of the choices made", async () => {
    backend();
    const app = await renderApp();
    const panel = await openPanel(app);
    const genre = app.within(panel.getByRole("group", { name: "Genre" }));
    expect(genre.getAllByRole("checkbox").map((b) => b.parentElement?.textContent.trim())).toEqual([
      "Jazz 2",
      "Rock 1",
      "Sans genre 1",
    ]);
    await app.user.click(genre.getByRole("checkbox", { name: /^Jazz/ }));
    expect(titles(app)).toEqual(["Blue in Green", "So What"]);
    // The other groups follow; the genres keep their own counts.
    const decades = app.within(panel.getByRole("group", { name: "Décennie" }));
    expect(
      decades.getAllByRole("checkbox").map((b) => b.parentElement?.textContent.trim()),
    ).toEqual(["Années 1950 2"]);
    expect(genre.getByRole("checkbox", { name: /^Rock/ }).parentElement?.textContent.trim()).toBe(
      "Rock 1",
    );
    await app.user.click(genre.getByRole("checkbox", { name: /^Rock/ }));
    expect(titles(app)).toHaveLength(3);
    expect(app.screen.getByRole("button", { name: "Filtres (2)" })).toBeTruthy();
    await app.user.click(genre.getByRole("checkbox", { name: /^Rock/ }));
    expect(titles(app)).toHaveLength(2);
    expect(
      app
        .within(app.screen.getByRole("list", { name: "Filtres actifs" }))
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Retirer le filtre Jazz"]);
  });

  it("picks one minimal bitrate, or all", async () => {
    backend();
    const app = await renderApp();
    const panel = await openPanel(app);
    const bitrate = app.within(panel.getByRole("group", { name: "Débit minimal" }));
    await app.user.click(bitrate.getByRole("radio", { name: /^320 kb\/s/ }));
    // In the list's own order: AC/DC first.
    expect(titles(app)).toEqual(["Highway to Hell", "Blue in Green", "So What"]);
    await app.user.click(bitrate.getByRole("radio", { name: "Tous" }));
    expect(titles(app)).toHaveLength(4);
    // The other groups: quality, duration, date added, what to complete.
    await app.user.click(panel.getByRole("checkbox", { name: /^Avec perte/ }));
    expect(titles(app)).toEqual(["Highway to Hell", "01 - piste"]);
    await app.user.click(panel.getByRole("checkbox", { name: /^Avec perte/ }));
    await app.user.click(panel.getByRole("checkbox", { name: /^Sans pochette/ }));
    expect(
      await app.screen.findByText("Rien ne correspond à cette recherche ni à ces filtres."),
    ).toBeTruthy();
    await app.user.click(panel.getByRole("checkbox", { name: /^Sans pochette/ }));
    await app.user.click(panel.getByRole("checkbox", { name: /^Tags incomplets/ }));
    await app.user.click(panel.getByRole("checkbox", { name: /^2 à 5 min/ }));
    await app.user.click(panel.getByRole("radio", { name: /^30 derniers jours/ }));
    expect(
      app
        .within(app.screen.getByRole("list", { name: "Filtres actifs" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["2 à 5 min ×", "Ajoutés : 30 derniers jours ×", "Tags incomplets ×"]);
  });

  it("keeps the favourites, or the tracks rated so many stars or more", async () => {
    backend();
    const app = await renderApp();
    const panel = await openPanel(app);
    await app.user.click(panel.getByRole("checkbox", { name: /^Seulement les favoris/ }));
    expect(titles(app)).toEqual(["So What"]);
    await app.user.click(panel.getByRole("checkbox", { name: /^Seulement les favoris/ }));
    // KAN-50: the tracks never played.
    await app.user.click(panel.getByRole("checkbox", { name: /^Jamais écoutés/ }));
    expect(titles(app)).not.toContain("So What");
    expect(titles(app)).toHaveLength(3);
    await app.user.click(panel.getByRole("checkbox", { name: /^Jamais écoutés/ }));
    const rating = app.within(panel.getByRole("group", { name: "Note" }));
    expect(rating.getByRole("radio", { name: /^5 étoiles/ }).parentElement?.textContent).toMatch(
      /0$/,
    );
    await app.user.click(rating.getByRole("radio", { name: /^2 étoiles ou plus/ }));
    expect(titles(app).sort()).toEqual(["Highway to Hell", "So What"]);
    await app.user.click(rating.getByRole("radio", { name: /^3 étoiles ou plus/ }));
    expect(titles(app)).toEqual(["So What"]);
    expect(
      app
        .within(app.screen.getByRole("list", { name: "Filtres actifs" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["3 étoiles ou plus ×"]);
  });

  it("finds a genre by its name among many (KAN-188)", async () => {
    const names = ["Électro", "Folk", "Rock", "Pop", "Soul", "Funk", "Blues", "Rap", "Ska", "Dub"];
    // The most used first: « Électro » twelve times, « Folk » eleven…
    const many = [...names, "Zouk", "Zydeco"].flatMap((genre, i) =>
      Array.from({ length: 12 - i }, () => row({ title: "Piste", genre })),
    );
    backend(many);
    const app = await renderApp();
    const panel = await openPanel(app);
    const genre = app.within(panel.getByRole("group", { name: "Genre" }));
    const offered = () =>
      genre.queryAllByRole("checkbox").map((b) => b.parentElement?.textContent.trim());
    expect(offered()).toHaveLength(10);
    expect(offered()[0]).toBe("Électro 12");
    expect(genre.getByRole("status").textContent).toBe("Et 2 autres.");
    const field = genre.getByRole("searchbox", { name: "Chercher un genre" });
    await app.user.type(field, "zou");
    expect(offered()).toEqual(["Zouk 2"]);
    expect(genre.getByRole("status").textContent).toBe("");
    await app.user.click(genre.getByRole("checkbox", { name: /^Zouk/ }));
    await app.user.type(field, "x");
    expect(offered()).toEqual([]);
    expect(genre.getByRole("status").textContent).toBe("Aucun genre de ce nom.");
    // One chosen stays in sight, whatever its rank.
    await app.user.clear(field);
    expect(offered()).toHaveLength(11);
    expect(offered()[10]).toBe("Zouk 2");
    expect(genre.getByRole("status").textContent).toBe("Et 1 autre.");
  });

  it("empties the filters alone from the panel (KAN-188)", async () => {
    backend();
    const app = await renderApp();
    await search(app, "miles", 2);
    const panel = await openPanel(app);
    const reset = panel.getByRole("button", { name: "Réinitialiser" });
    expect(reset).toHaveProperty("disabled", true);
    await app.user.click(panel.getByRole("checkbox", { name: /^FLAC/ }));
    await app.user.click(reset);
    expect(app.screen.getByRole("button", { name: "Filtres" })).toBeTruthy();
    expect(titles(app)).toHaveLength(2);
    expect(field(app)).toHaveProperty("value", "miles");
  });

  it("makes a playlist by rule of the filters (KAN-188)", async () => {
    backend();
    const app = await renderApp();
    await search(app, "miles", 2);
    const panel = await openPanel(app);
    const save = panel.getByRole("button", { name: "Enregistrer comme liste par règle…" });
    expect(save).toHaveProperty("disabled", true);
    expect(save.title).toBe("Choisis d'abord un filtre.");
    await app.user.click(panel.getByRole("checkbox", { name: /^Sans ReplayGain/ }));
    expect(save.title).toBe("Une règle ne sait dire aucun de ces filtres.");
    await app.user.click(panel.getByRole("checkbox", { name: /^Jazz/ }));
    expect(save.title).toBe("");
    await app.user.click(save);
    const form = app.within(app.screen.getByRole("form", { name: "Nouvelle liste par règle" }));
    expect(form.getByRole("combobox", { name: "Genre" })).toHaveProperty("value", "Jazz");
    expect(
      form.getByText(
        "Une règle ne sait pas dire : Sans ReplayGain, la recherche « miles ». La liste prendra donc plus de morceaux.",
      ),
    ).toBeTruthy();
    // Given up: the music, as it was searched and filtered.
    await app.user.click(form.getByRole("button", { name: "Annuler" }));
    expect(await app.screen.findByRole("button", { name: "Filtres (2)" })).toBeTruthy();
    expect(field(app)).toHaveProperty("value", "miles");
  });

  it("removes a tag, or all of them with the search", async () => {
    backend();
    const app = await renderApp();
    await search(app, "miles", 2);
    const panel = await openPanel(app);
    await app.user.click(panel.getByRole("checkbox", { name: /^Années 1950/ }));
    await app.user.click(panel.getByRole("checkbox", { name: /^FLAC/ }));
    await app.user.click(app.screen.getByRole("button", { name: "Retirer le filtre FLAC" }));
    expect(app.screen.queryByRole("button", { name: "Retirer le filtre FLAC" })).toBeNull();
    expect(app.screen.getByRole("button", { name: "Filtres (1)" })).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Tout effacer" }));
    expect(field(app).value).toBe("");
    expect(app.screen.queryByRole("list", { name: "Filtres actifs" })).toBeNull();
    expect(app.screen.getByRole("button", { name: "Filtres" })).toBeTruthy();
    await app.waitFor(() => {
      expect(titles(app)).toHaveLength(4);
    });
  });

  it("closes the panel with Escape or a click elsewhere, the artist page staying", async () => {
    backend();
    const app = await renderApp();
    await app.user.click(app.screen.getByRole("tab", { name: "Artistes" }));
    await app.user.click(await app.screen.findByText("Miles Davis"));
    await openPanel(app);
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("group", { name: "Filtres" })).toBeNull();
    expect(app.screen.getByRole("article", { name: "Miles Davis" })).toBeTruthy();
    // The columns menu does the same.
    await app.user.click(app.screen.getByRole("button", { name: "Colonnes" }));
    await app.user.keyboard("{Escape}");
    expect(app.screen.getByRole("article", { name: "Miles Davis" })).toBeTruthy();
    const panel = await openPanel(app);
    // A click inside keeps it, a click outside closes it.
    await app.user.click(panel.getByRole("checkbox", { name: /^Jazz/ }));
    expect(app.screen.getByRole("group", { name: "Filtres" })).toBeTruthy();
    await app.user.click(app.screen.getByRole("heading", { name: "Miles Davis" }));
    expect(app.screen.queryByRole("group", { name: "Filtres" })).toBeNull();
  });
});
