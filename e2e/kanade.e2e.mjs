// The real Kanade, built with the e2e feature and driven through
// tauri-driver (e2e/setup.mjs): a library added from the interface, its
// tracks listed as the Rust side read them, and all of it found again after
// a restart, from the database.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, expect, inject, it } from "vitest";
import { Session, waitFor } from "./webdriver.mjs";

const data = inject("data");
const files = inject("files");
const libraryName = inject("library");
const libraryPath = inject("libraryPath");
const screenshots = inject("screenshots");

let kanade = null;

/**
 * Starts Kanade, once sure it is the test build, on the test's database. It
 * opens on « Accueil » (KAN-213): the music next, where the scenarios begin.
 */
async function launch() {
  kanade = await Session.start(inject("driver"), {
    "tauri:options": { application: inject("app") },
  });
  // Another build would open the user's database: stop before any click.
  await waitFor(
    () => existsSync(join(data, "kanade.db")),
    "the database in the test's folder: is kanade.exe the e2e build (npm run build:e2e)?",
    15_000,
  );
  // After a restart the database is there already: the page may still be
  // loading, without Tauri's bridge yet.
  await waitFor(
    () =>
      kanade.run(
        `return document.readyState === "complete" && "__TAURI_INTERNALS__" in window ` +
          `&& document.querySelector(".app") !== null;`,
      ),
    "Kanade's page loaded",
    15_000,
  );
  const page = await kanade.run(`
    const button = document.querySelector('nav[aria-label="Pages"] [aria-current="page"]');
    return button.getAttribute("aria-label") ?? button.textContent;
  `);
  expect(page).toBe("Accueil");
  // In a low window the pages are icons, named but without words (KAN-192).
  await kanade.click(
    `//nav[@aria-label="Pages"]//button[normalize-space()="Musique" or @aria-label="Musique"]`,
  );
  return kanade;
}

/** The rows of the track list, each as { column label: text shown }. */
function rows() {
  return kanade.run(`
    const grid = document.querySelector('[role="grid"]');
    if (!grid) return [];
    const labels = [...grid.querySelectorAll('[role="columnheader"] .sort-btn')].map(
      (button) => button.firstChild.textContent,
    );
    return [...grid.querySelectorAll('.track-body [role="row"]')].map((row) =>
      Object.fromEntries(
        [...row.querySelectorAll('[role="gridcell"]')].map((cell, i) => [
          labels[i],
          cell.textContent,
        ]),
      ),
    );
  `);
}

/** Waits for the list to show every test file, and returns its rows. */
async function allTracks() {
  let seen = [];
  return waitFor(
    async () => {
      seen = await rows();
      return seen.length === files.length && seen;
    },
    () => `${files.length} tracks in the list, ${seen.length} shown`,
  );
}

/**
 * Waits for the list to show the test files, or more: the scenarios share
 * the library, and one copies a file into it.
 */
function listed() {
  let seen = [];
  return waitFor(
    async () => {
      seen = await rows();
      return seen.length >= files.length;
    },
    () => `the tracks in the list, ${seen.length} shown`,
  );
}

/** The names of the libraries in the music page's side panel. */
function sideLibraries() {
  return kanade.run(`
    return [...document.querySelectorAll('nav[aria-label="Bibliothèques suivies"] .side-name')]
      .map((name) => name.textContent);
  `);
}

// A failed test leaves what the window showed (the CI keeps it), then the
// app is closed.
afterEach(async ({ task }) => {
  if (!kanade) return;
  if (task.result?.state === "fail") {
    mkdirSync(screenshots, { recursive: true });
    writeFileSync(join(screenshots, `${task.name}.png`), await kanade.screenshot());
  }
  await kanade.quit();
  kanade = null;
});

it("lists the tracks of a library added, and keeps them after a restart", async () => {
  await launch();
  // The folder picker of the e2e build answers with the test library.
  await waitFor(
    () =>
      kanade.run(`return [...document.querySelectorAll("button")].some(
        (b) => b.textContent === "Ajouter un dossier…",
      );`),
    "the button to add a first library",
  );
  await kanade.click(`//button[normalize-space()="Ajouter un dossier…"]`);

  // The format's column is not shown at first (KAN-189): chosen, it is kept too.
  await allTracks();
  await kanade.click(`//button[normalize-space()="Colonnes"]`);
  await kanade.click(`//*[@aria-label="Colonnes de la liste"]//label[normalize-space()="Format"]`);
  await kanade.click(`//button[normalize-space()="Colonnes"]`);
  await waitFor(
    () =>
      kanade.run(`return window.__TAURI_INTERNALS__.invoke("track_view_get").then(
        (view) => view !== null && view.columns.some((c) => c.id === "format" && c.visible),
      );`),
    "the column kept in the database",
  );

  // Untagged files: the title is the file's name, the rest from the audio.
  const tracks = await allTracks();
  expect(tracks.map((t) => t.Format).sort()).toEqual([
    "FLAC",
    "MP3",
    "MP4",
    "Ogg Vorbis",
    "Opus",
    "WAV",
  ]);
  for (const track of tracks) {
    expect(track.Titre).toBe("tone");
    expect(track.Durée).toMatch(/^0:0[01]$/);
  }
  expect(await sideLibraries()).toEqual(["Toute la musique", libraryName]);

  // A restart: the library and its tracks come back from the database.
  await kanade.quit();
  await launch();
  // The list may show before its columns are read: the one chosen comes then.
  await waitFor(
    async () => (await allTracks()).every((track) => "Format" in track),
    "the column chosen, after a restart",
  );
  expect(await allTracks()).toEqual(tracks);
  expect(await sideLibraries()).toEqual(["Toute la musique", libraryName]);
});

/** The appearance as the page shows it and the window has it. */
function looks() {
  return kanade.run(`
    return window.__TAURI_INTERNALS__.invoke("plugin:window|theme", { label: "main" }).then(
      (window) => ({
        page: document.documentElement.dataset.theme,
        window,
        pixels: devicePixelRatio,
      }),
    );
  `);
}

// What only the real window shows: the title bar's theme and the zoom are
// allowed (capabilities), and the appearance comes back from the database
// (each session starts WebView2 with empty storage).
it("keeps the theme and the zoom chosen, in the window too, after a restart", async () => {
  await launch();
  // It opens on Apparence › Thème (KAN-171).
  await kanade.click(`//button[normalize-space()="Réglages" or @aria-label="Réglages"]`);
  await waitFor(
    () => kanade.run(`return !document.querySelector(".preset").matches(":disabled");`),
    "the appearance read from the database",
  );
  const before = await looks();
  // Dark by default since the médiathèque (KAN-66): the light one is a change.
  await kanade.click(`//button[starts-with(normalize-space(), "Clair ou sombre")]`);
  await kanade.click(`//label[normalize-space()="Clair"]`);
  await kanade.click(`//button[normalize-space()="Confort"]`);
  await kanade.click(`//button[@aria-label="Zoom avant"]`);
  const zoomed = (now) => Math.abs(now.pixels / before.pixels - 1.1) < 0.02;
  let now = before;
  await waitFor(
    async () => {
      now = await looks();
      return now.page === "light" && now.window === "light" && zoomed(now);
    },
    () => `a light window zoomed to 110 %, got ${JSON.stringify({ before, now })}`,
  );
  await waitFor(
    () =>
      kanade.run(`return window.__TAURI_INTERNALS__.invoke("appearance_get").then(
        (kept) => kept.theme === "light" && kept.zoom === 110,
      );`),
    "the appearance kept in the database",
  );

  await kanade.quit();
  await launch();
  await waitFor(
    async () => {
      now = await looks();
      return now.page === "light" && now.window === "light" && zoomed(now);
    },
    () => `the same after a restart, got ${JSON.stringify({ before, now })}`,
  );
});

/** The heart and the stars of the row of track `id`, as the list shows them. */
function marksOf(id) {
  return kanade.run(
    `const row = document.getElementById("track-" + arguments[0]);
    return row && {
      favorite: row.querySelector('[aria-label="Favori"]').getAttribute("aria-pressed"),
      stars: row.querySelectorAll('.stars [aria-pressed="true"]').length,
    };`,
    id,
  );
}

// KAN-32: a favourite and a rating set from the list are kept by the Rust
// side, on the track, and shown again after a restart.
it("keeps a favourite and a rating set from the list after a restart", async () => {
  await launch();
  await allTracks();
  const first = '//div[@role="row"][@aria-rowindex="2"]';
  const id = await kanade.run(
    `return document.querySelector('[role="row"][aria-rowindex="2"]').id.replace("track-", "");`,
  );
  // Selected, the row shows its heart; the 4 key rates the selection.
  await kanade.click(`${first}//div[@role="gridcell"][1]`);
  await kanade.type('//div[@role="grid"]', "4");
  await kanade.click(`${first}//button[@aria-label="Favori"]`);
  await waitFor(
    () =>
      kanade.run(
        `return window.__TAURI_INTERNALS__.invoke("tracks_list").then((rows) => {
          const row = rows.find((r) => String(r[0]) === arguments[0]);
          return row[21] === true && row[22] === 4;
        });`,
        id,
      ),
    "the favourite and the rating kept in the database",
  );
  expect(await marksOf(id)).toEqual({ favorite: "true", stars: 4 });

  await kanade.quit();
  await launch();
  await allTracks();
  expect(await marksOf(id)).toEqual({ favorite: "true", stars: 4 });
});

// KAN-27: a file copied into the library's folder while Kanade is open
// comes into the list by itself, through the watch of the folder.
it("shows a file copied into the library while it is open", async () => {
  await launch();
  await allTracks();
  mkdirSync(join(libraryPath, "Ajouts"));
  copyFileSync(join(libraryPath, files[0]), join(libraryPath, "Ajouts", files[0]));
  let seen = [];
  await waitFor(
    async () => {
      seen = await rows();
      return seen.length === files.length + 1;
    },
    () => `${files.length + 1} tracks after the copy, ${seen.length} shown`,
  );
  await said("1 morceau ajouté.");
});

/** What the notices say, line by line (KAN-176). */
function notices() {
  return kanade.run(
    `return [...document.querySelectorAll(".toast-text p")].map((line) => line.textContent);`,
  );
}

/** Waits for a notice whose line starts with `text`. */
function said(text) {
  let seen = [];
  return waitFor(
    async () => {
      seen = await notices();
      return seen.some((line) => line.startsWith(text));
    },
    () => `the notice « ${text} », got ${JSON.stringify(seen)}`,
  );
}

/** Opens the track menu on the first row, as a right click does. */
function menuOnFirstRow() {
  return kanade.run(`
    const row = document.querySelector('[role="row"][aria-rowindex="2"]');
    const box = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, clientX: box.left + 40, clientY: box.top + 5,
    }));
    return row.id.replace("track-", "");
  `);
}

/** Opens a sub-menu of the track menu (KAN-172), by its entry's name. */
function subMenu(name) {
  return kanade.click(`//button[@data-sub="${name}"]`);
}

/** Waits for the window `title` to be the one open. */
function windowOpen(title) {
  let seen = null;
  return waitFor(
    async () => {
      seen = await kanade.run(`return document.querySelector(".dialog h2")?.textContent ?? null;`);
      return seen === title;
    },
    () => `the window « ${title} », got ${JSON.stringify(seen)}`,
  );
}

/** Whether the file holds `text`, in the encodings the tags use. */
function holds(path, text) {
  const bytes = readFileSync(path);
  return (
    bytes.includes(Buffer.from(text, "latin1")) || bytes.includes(Buffer.from(text, "utf16le"))
  );
}

// KAN-7: a title typed in the tag editor is written into the file itself,
// then the undo takes it out again.
it("writes a title into the file from the tag editor, and undoes it", async () => {
  await launch();
  await listed();
  const id = await menuOnFirstRow();
  const path = await kanade.run(
    `return window.__TAURI_INTERNALS__.invoke("tracks_list").then(
      (rows) => rows.find((r) => String(r[0]) === arguments[0])[4],
    );`,
    id,
  );
  const title = "Written by Kanade";
  expect(holds(path, title)).toBe(false);

  await subMenu("Tags");
  await kanade.click(`//button[normalize-space()="Modifier les tags…"]`);
  await windowOpen("Modifier les tags");
  await kanade.type(`//input[@id="tag-title"]`, title);
  await kanade.click(`//button[normalize-space()="Enregistrer"]`);
  // Written whole: the window gives way to a notice.
  await said("Tags enregistrés : 1 fichier modifié.");
  expect(holds(path, title)).toBe(true);
  await waitFor(
    async () => (await rows()).some((row) => row.Titre === title),
    "the new title in the list",
  );

  await menuOnFirstRow();
  await subMenu("Tags");
  await kanade.click(`//button[normalize-space()="Annuler la dernière modification des tags"]`);
  await said("Modification annulée : 1 fichier rétabli.");
  expect(holds(path, title)).toBe(false);
});

/** The title in the built-in player's bar, and whether it plays. */
function nowPlaying() {
  return kanade.run(`
    const bar = document.querySelector('section[aria-label="Lecteur"]');
    return bar && {
      title: bar.querySelector(".now-title").textContent,
      playing: bar.querySelector('[aria-label="Pause"]') !== null,
    };
  `);
}

// KAN-8: a track double-clicked goes to the built-in player, whose bar shows
// it; its queue is found again, paused, after a restart. A runner of the CI
// has no sound card: the player says so, and keeps its queue all the same.
it("plays a track from the list, and finds it again paused after a restart", async () => {
  await launch();
  await listed();
  const title = await kanade.run(`
    const row = document.querySelector('[role="row"][aria-rowindex="2"]');
    row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    return row.querySelector('[role="gridcell"]').firstChild.textContent;
  `);
  let now = null;
  await waitFor(
    async () => {
      now = await nowPlaying();
      return now?.title === title;
    },
    () => `« ${title} » in the player's bar, got ${JSON.stringify(now)}`,
  );

  await kanade.quit();
  await launch();
  await waitFor(
    async () => {
      now = await nowPlaying();
      return now?.title === title && !now.playing;
    },
    () => `« ${title} » paused after the restart, got ${JSON.stringify(now)}`,
  );
});

/**
 * Clicks the button that says `text`, once it shows and can be clicked: a
 * click finds the button only once. Past the time, tells what the window or
 * the menu showed.
 */
async function clickOnceShown(text) {
  let shown = "";
  await waitFor(
    async () => {
      shown = await kanade.run(
        `return [...document.querySelectorAll('[role="dialog"], [role="menu"]')]
          .map((e) => e.innerText).join(" | ");`,
      );
      return kanade.run(
        `return [...document.querySelectorAll("button")].some(
          (b) => b.textContent.trim() === arguments[0] && !b.disabled,
        );`,
        text,
      );
    },
    () => `the button « ${text} », the window showing: ${shown}`,
  );
  await kanade.click(`//button[normalize-space()="${text}"]`);
}

// KAN-29: a file tidied from its menu moves on the disk, under its library's
// folder; the undo, after a restart, puts it back and removes the folders
// the tidying made.
it("tidies a file from its menu, and puts it back after a restart", async () => {
  await launch();
  await listed();
  const id = await menuOnFirstRow();
  const path = () =>
    kanade.run(
      `return window.__TAURI_INTERNALS__.invoke("tracks_list").then(
        (rows) => rows.find((r) => String(r[0]) === arguments[0])[4],
      );`,
      id,
    );
  const before = await path();
  await subMenu("Fichier");
  await kanade.click(`//button[normalize-space()="Ranger le fichier…"]`);
  await windowOpen("Ranger les fichiers");
  // The preview comes a moment after the window, and the button says how
  // many files it moves only then.
  // The test files have no tags: their artist and album are unknown.
  await clickOnceShown("Ranger 1 fichier");
  await said("Fichiers rangés : ");
  const name = before.slice(before.lastIndexOf("\\") + 1);
  const tidied = join(libraryPath, "Artiste inconnu", "Album inconnu", name);
  expect(existsSync(tidied)).toBe(true);
  expect(existsSync(before)).toBe(false);
  // The same track, at its new path.
  // Compared from the library on: on GitHub, the temporary folder has a
  // short name (RUNNER~1) that the index does not keep.
  const under = join("Artiste inconnu", "Album inconnu", name);
  await waitFor(async () => (await path()).endsWith(`\\${under}`), "its new path");

  await kanade.quit();
  await launch();
  await listed();
  await menuOnFirstRow();
  await subMenu("Fichier");
  // The menu offers it once the last tidying is read, a moment after launch.
  await clickOnceShown("Annuler le dernier rangement");
  await said("Rangement annulé : ");
  expect(existsSync(before)).toBe(true);
  expect(existsSync(join(libraryPath, "Artiste inconnu"))).toBe(false);
  expect(await path()).toBe(before);
});

/** The playlists as the Rust side keeps them: name and track ids. */
function playlists() {
  return kanade.run(
    `return window.__TAURI_INTERNALS__.invoke("playlists_get").then((all) =>
      all.playlists.map((p) => ({ name: p.name, tracks: p.tracks.map(String) })),
    );`,
  );
}

// KAN-31: a track added to a new playlist from its menu is held by its id:
// the « Listes » page shows it, and the playlist comes back after a restart,
// from the database.
it("adds a track to a new playlist from its menu, and keeps it after a restart", async () => {
  await launch();
  await listed();
  const id = await menuOnFirstRow();
  await kanade.click(`//button[normalize-space()="Ajouter à une liste…"]`);
  await clickOnceShown("Nouvelle liste…");
  await kanade.type(`//form[contains(@class, "name-form")]//input`, "Soirée de test");
  await kanade.click(`//button[normalize-space()="Créer"]`);
  const made = [{ name: "Soirée de test", tracks: [id] }];
  let seen = [];
  await waitFor(
    async () => {
      seen = await playlists();
      return JSON.stringify(seen) === JSON.stringify(made);
    },
    () => `the new playlist kept, got ${JSON.stringify(seen)}`,
  );

  await kanade.click(`//button[normalize-space()="Listes"]`);
  await waitFor(
    async () => (await rows()).length === 1,
    "the playlist's track on the « Listes » page",
  );

  await kanade.quit();
  await launch();
  expect(await playlists()).toEqual(made);
  await kanade.click(`//button[normalize-space()="Listes"]`);
  await waitFor(async () => (await rows()).length === 1, "the playlist's track after the restart");
});

/**
 * Opens « De passage.flac », out of every library, as the Explorer does while
 * Kanade is open: kanade.exe again with the file as its argument, which hands
 * it to the open Kanade and ends.
 */
function openFromExplorer() {
  const elsewhere = join(data, "..", "Ailleurs");
  mkdirSync(elsewhere, { recursive: true });
  const flac = files.find((name) => name.endsWith(".flac"));
  copyFileSync(join(libraryPath, flac), join(elsewhere, "De passage.flac"));

  // A path relative to the folder it was started in, as a command line may give.
  const second = spawnSync(inject("app"), ["De passage.flac"], {
    cwd: elsewhere,
    env: { ...process.env, KANADE_E2E_DATA: data, KANADE_E2E_LIBRARY: libraryPath },
    timeout: 15_000,
  });
  expect(second.status).toBe(0);
}

// KAN-74: out of every library, it plays in passing: in no list, so its title
// in the player's bar leads nowhere. It plays: the corner of the window has
// nothing to say (KAN-142).
it("plays a file opened from the Explorer while it is open, in passing", async () => {
  await launch();
  openFromExplorer();

  let now = null;
  await waitFor(
    async () => {
      now = await nowPlaying();
      return now?.title === "De passage";
    },
    () => `« De passage » in the player's bar, got ${JSON.stringify(now)}`,
  );
  const title = await kanade.run(
    `return document.querySelector('section[aria-label="Lecteur"] .now-title').tagName;`,
  );
  expect(title).toBe("SPAN");
  // Rust tells the window the files opened just after the player plays them.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  expect(await notices()).toEqual([]);
});

/** What the mini player shows: its title, once its page is there. */
function miniTitle() {
  return kanade.run(`return document.querySelector(".mini-title")?.textContent ?? null;`);
}

/** Whether the main window shows, as Tauri says (a hidden page may not know). */
function mainShown() {
  return kanade.run(
    `return window.__TAURI_INTERNALS__.invoke("plugin:window|is_visible", { label: "main" });`,
  );
}

/** The height the mini player has, and where it is on its screen (KAN-219). */
function miniBox() {
  return kanade.run(`
    return {
      height: window.innerHeight,
      top: window.screenY,
      next: document.querySelector(".mini").dataset.next ?? null,
      room: window.screen.availTop + window.screen.availHeight,
    };
  `);
}

// KAN-78: the mini player is a second window, with its own page and only
// its own commands. Opened from the player's bar, it takes Kanade's place
// and shows the track playing, then a file opened from the Explorer, which
// leaves the main window hidden (KAN-121); « Ouvrir Kanade » closes it and
// brings the main window back.
it("opens the mini player in Kanade's place, and brings Kanade back from it", async () => {
  await launch();
  await listed();
  const title = await kanade.run(`
    const row = document.querySelector('[role="row"][aria-rowindex="2"]');
    row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    return row.querySelector('[role="gridcell"]').firstChild.textContent;
  `);
  await waitFor(async () => (await nowPlaying())?.title === title, `« ${title} » playing`);
  const main = await kanade.handle();

  await kanade.run(
    `document.querySelector('section[aria-label="Lecteur"] [aria-label="Mini-lecteur"]').click();`,
  );
  // Hidden once the mini player is made (mini_open).
  await waitFor(async () => !(await mainShown()), "the main window hidden");
  let open = [];
  const mini = await waitFor(
    async () => {
      open = await kanade.handles();
      return open.find((handle) => handle !== main);
    },
    () => `the mini player's window, got ${JSON.stringify(open)}`,
  );
  await kanade.switchTo(mini);
  let shown = null;
  await waitFor(
    async () => {
      shown = await miniTitle();
      return shown === title;
    },
    () => `« ${title} » in the mini player, got ${JSON.stringify(shown)}`,
  );

  // What comes next (KAN-219): the window grows for it, up at the foot of the
  // screen, where it first opens, and comes back to its place.
  const folded = await miniBox();
  const turn = () =>
    kanade.run(`document.querySelector('[aria-label="Morceaux suivants"]').click();`);
  await turn();
  let box = null;
  await waitFor(
    async () => {
      box = await miniBox();
      return box.next !== null && box.height > folded.height + 150;
    },
    () => `the mini player grown from ${JSON.stringify(folded)}, got ${JSON.stringify(box)}`,
  );
  const up = box.next === "above";
  expect(up).toBe(folded.top + box.height > folded.room);
  expect(Math.abs(folded.top - box.top - (up ? box.height - folded.height : 0))).toBeLessThan(3);
  await turn();
  await waitFor(
    async () => {
      box = await miniBox();
      return box.next === null && Math.abs(box.top - folded.top) < 3;
    },
    () => `the mini player back to ${JSON.stringify(folded)}, got ${JSON.stringify(box)}`,
  );
  expect(box.height).toBe(folded.height);

  openFromExplorer();
  await waitFor(
    async () => {
      shown = await miniTitle();
      return shown === "De passage";
    },
    () => `« De passage » in the mini player, got ${JSON.stringify(shown)}`,
  );
  await kanade.switchTo(main);
  expect(await mainShown()).toBe(false);
  await kanade.switchTo(mini);

  await kanade.run(`document.querySelector('[aria-label="Ouvrir Kanade"]').click();`);
  await kanade.switchTo(main);
  await waitFor(
    async () => {
      open = await kanade.handles();
      return open.length === 1;
    },
    () => `the mini player closed, got ${JSON.stringify(open)}`,
  );
  await waitFor(mainShown, "the main window shown again");
});

/** The main window as Tauri sees it: its size, and whether it covers the screen. */
function place() {
  return kanade.run(`
    const ask = (what) =>
      window.__TAURI_INTERNALS__.invoke("plugin:window|" + what, { label: "main" });
    return Promise.all([ask("inner_size"), ask("is_fullscreen")]).then(([size, full]) => ({
      width: size.width,
      height: size.height,
      full,
    }));
  `);
}

/** Waits for the window to be this one, and says what it was otherwise. */
async function placed(expected, what) {
  let seen = null;
  await waitFor(
    async () => {
      seen = await place();
      return Object.entries(expected).every(([name, value]) => seen[name] === value);
    },
    () => `${what}: ${JSON.stringify(expected)}, got ${JSON.stringify(seen)}`,
  );
}

/** Closes Kanade as its title bar or Alt+F4 does, and waits for its end. */
function closeWindow() {
  const script =
    "Get-Process kanade | Where-Object Path -eq $env:KANADE_APP | " +
    "ForEach-Object { $_.CloseMainWindow(); $_.WaitForExit(15000) }";
  const closed = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
    env: { ...process.env, KANADE_APP: resolve(inject("app")) },
    encoding: "utf8",
    timeout: 30_000,
  });
  expect(closed.stdout.trim().split(/\s+/)).toEqual(["True", "True"]);
}

// KAN-158: the Scène covers the whole screen, which only a real window does,
// and gives the window its size back; so does Kanade closed from the Scène,
// at its next launch.
it("covers the screen with the Scène, and finds the window's size again", async () => {
  await launch();
  await listed();
  const before = await place();
  expect(before.full).toBe(false);
  const stage = () =>
    kanade.run(`return document.querySelector(".stage .stage-title")?.textContent ?? null;`);
  const press = (key) =>
    kanade.run(
      `document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", { key: arguments[0], bubbles: true, cancelable: true }),
      );`,
      key,
    );

  const title = await kanade.run(`
    const row = document.querySelector('[role="row"][aria-rowindex="2"]');
    row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    return row.querySelector('[role="gridcell"]').firstChild.textContent;
  `);
  await waitFor(async () => (await nowPlaying())?.title === title, `« ${title} » playing`);
  await kanade.run(
    `document.querySelector('section[aria-label="Lecteur"] [aria-label="Scène"]').click();`,
  );
  await placed({ full: true }, "the window over the whole screen");
  expect(await stage()).toBe(title);

  await press("Escape");
  await placed(before, "the window back at its size");
  await waitFor(async () => (await stage()) === null, "the page shown again");

  await press("F11");
  await placed({ full: true }, "the window over the whole screen again");
  closeWindow();
  // The app is gone already: nothing is left to end but the driver's session.
  await kanade.quit().catch(() => undefined);
  kanade = null;
  await launch();
  await listed();
  await placed(before, "the window at its size after a restart");
  expect(await stage()).toBeNull();
});
