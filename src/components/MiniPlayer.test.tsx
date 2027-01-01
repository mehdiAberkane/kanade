// @vitest-environment jsdom
// The mini player (KAN-78) as a user meets it in its own window: the track
// playing over its cover, the player's buttons, its heart, its pin, and
// « Ouvrir Kanade ». The fake backend plays the fake tracks; some tests
// answer by hand instead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { createMockMini, type MockMini } from "../dev/mockMini";
import { cacheAppearance, DEFAULT_APPEARANCE } from "../lib/appearance";
import { PLAYER_EVENTS, type PlayerState } from "../lib/audio";
import { TRACKS_MARKED, type Marked } from "../lib/marks";
import { fromRow, type Track, type TrackRow } from "../lib/tracks";
import { FLAT_EQUALIZER } from "../lib/equalizer";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

interface Backend {
  calls: { cmd: string; args: InvokeArgs | undefined }[];
  mini: MockMini;
  tracks: Track[];
}

/**
 * The fake backend in the mini player's window; `playing`, the tracks of
 * the sample that play from the first with a cover.
 */
function backend(overrides: Partial<Record<string, Override>> = {}, playing = true): Backend {
  const calls: Backend["calls"] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 400, trackScale: 0.0002 });
  const mock = libraries;
  const mini = createMockMini();
  mockWindows("mini", "main");
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock, mini });
    },
    { shouldMockEvents: true },
  );
  const tracks = (mock.handle("tracks_list") as TrackRow[])
    .map(fromRow)
    .filter((t) => t.status === "present");
  const first = tracks.findIndex((t) => t.hasCover);
  const ids = tracks.slice(first).map((t) => t.id);
  if (playing) mock.handle("audio_add", { ids, start: 0, mode: "play", allowOnline: true });
  return { calls, mini, tracks: tracks.slice(first) };
}

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return () => Promise.reject(error);
}

async function renderMini() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { MiniPlayer } = await import("./MiniPlayer");
  rtl.render(<MiniPlayer />);
  return { ...rtl, user: userEvent.setup() };
}

type Mini = Awaited<ReturnType<typeof renderMini>>;

const button = (mini: Mini, name: string) => mini.screen.getByRole("button", { name });

/** The track the mini player shows. */
async function shown(mini: Mini, track: Track) {
  await mini.screen.findByText(track.title);
}

const marks = (calls: Backend["calls"]) =>
  calls.filter((c) => c.cmd === "tracks_mark").map((c) => c.args);

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Mini player (KAN-78)", () => {
  it("shows the track playing over its cover, and drives the player", async () => {
    let made = 0;
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:cover-${++made}` }));
    const { tracks } = backend();
    const mini = await renderMini();
    const [first, second] = tracks;
    await shown(mini, first);
    expect(
      mini.screen.getByText([first.artist, first.album].filter(Boolean).join(" · ")),
    ).toBeTruthy();
    await mini.waitFor(() => {
      expect(document.querySelector("img.mini-cover")?.getAttribute("src")).toMatch(/^blob:/);
    });
    // The window moves by what is not a button.
    expect(mini.screen.getByRole("main", { name: "Mini-lecteur Kanade" }).dataset).toHaveProperty(
      "tauriDragRegion",
    );
    expect(mini.screen.getByRole("slider", { name: "Position dans le morceau" })).toBeTruthy();

    await mini.user.click(button(mini, "Pause"));
    expect(button(mini, "Lecture")).toBeTruthy();
    await mini.user.click(button(mini, "Lecture"));
    await mini.user.click(button(mini, "Suivant"));
    await shown(mini, second);
    await mini.user.click(button(mini, "Précédent"));
    await shown(mini, first);

    const shuffle = button(mini, "Lecture aléatoire");
    await mini.user.click(shuffle);
    expect(shuffle.getAttribute("aria-pressed")).toBe("true");
    await mini.user.click(button(mini, "Répéter : non"));
    await mini.user.click(button(mini, "Répéter : toute la file"));
    const once = button(mini, "Répéter : ce morceau");
    expect(once.getAttribute("aria-pressed")).toBe("true");
    expect(once.querySelector(".icon-repeatOne")).toBeTruthy();
  });

  it("answers the player's keys, and only those it can (KAN-89)", async () => {
    const { calls, tracks } = backend();
    const mini = await renderMini();
    await shown(mini, tracks[0]);
    const sent = () =>
      calls
        .filter((c) => c.cmd === "audio_control")
        .map((c) => (c.args as { control: { action: string } }).control.action);
    await mini.user.keyboard("b");
    await shown(mini, tracks[1]);
    await mini.user.keyboard("z");
    await shown(mini, tracks[0]);
    await mini.user.keyboard("c");
    await mini.user.keyboard("{ArrowUp}");
    expect(sent()).toEqual(["next", "previous", "toggle", "volume"]);
    // L opens files, J the search, Ctrl+J a time: the mini does none.
    await mini.user.keyboard("lj{Control>}j{/Control}{F1}");
    expect(calls.filter((c) => c.cmd === "files_open")).toEqual([]);
    expect(sent()).toHaveLength(4);
    // Each button says its key, its clock too, which needs no command (KAN-181).
    const tips = ["Lecture aléatoire", "Précédent", "Lecture", "Suivant"].map(
      (name) => button(mini, name).title,
    );
    expect(tips).toEqual([
      "Lecture aléatoire (S)",
      "Précédent (Z)",
      "Lecture (Espace)",
      "Suivant (B)",
    ]);
    expect(button(mini, "Répéter : non").title).toBe("Répéter : non (R)");
    const clock = mini.screen.getByRole("button", { name: /afficher la durée$/ });
    expect(clock.title).toBe("Temps restant ou durée (Ctrl+T)");
    await mini.user.keyboard("{Control>}t{/Control}");
    expect(mini.screen.getByRole("button", { name: /afficher le temps restant$/ })).toBe(clock);
    // And its heart (KAN-182).
    const heart = button(mini, "Favori");
    await mini.waitFor(() => {
      expect(heart).toHaveProperty("disabled", false);
    });
    await mini.user.keyboard("f");
    expect(marks(calls)).toHaveLength(1);
  });

  it("answers the keys the user chose, and keeps the others from the page (KAN-216)", async () => {
    localStorage.setItem("kanade.keys", JSON.stringify({ next: ["ctrl+arrowright"] }));
    const { calls } = backend();
    const mini = await renderMini();
    await mini.screen.findByRole("button", { name: "Pause" });
    const sent = () => calls.filter((c) => c.cmd === "audio_control").length;
    await mini.user.keyboard("b");
    expect(sent()).toBe(0);
    const press = (more = {}) =>
      mini.fireEvent.keyDown(document.body, { key: "ArrowRight", ctrlKey: true, ...more });
    // false: kept from the page, held too.
    expect([press(), press({ repeat: true })]).toEqual([false, false]);
    expect(sent()).toBe(1);
  });

  it("says when nothing plays", async () => {
    const { calls } = backend({}, false);
    const mini = await renderMini();
    await mini.screen.findByText("Rien en cours");
    await mini.waitFor(() => {
      expect(calls.some((c) => c.cmd === "audio_state")).toBe(true);
    });
    for (const name of ["Lecture aléatoire", "Précédent", "Lecture", "Suivant", "Favori"]) {
      expect(button(mini, name).hasAttribute("disabled")).toBe(true);
    }
    // Only the volume is left to set (KAN-219).
    expect(mini.screen.getAllByRole("slider")).toEqual([
      mini.screen.getByRole("slider", { name: "Volume" }),
    ]);
    // A heart set in the main window: nothing here to show it on.
    await mini.act(() => emit<Marked>(TRACKS_MARKED, { ids: [1], favorite: true, rating: null }));
    expect(button(mini, "Favori").hasAttribute("disabled")).toBe(true);
    expect(calls.some((c) => c.cmd === "track_favorite")).toBe(false);
  });

  it("starts the tracks that wait in the queue (KAN-183)", async () => {
    const { tracks } = backend({}, false);
    libraries?.handle("audio_add", { ids: [tracks[0].id], mode: "last", allowOnline: true });
    const mini = await renderMini();
    await mini.screen.findByText("Rien en cours");
    await mini.waitFor(() => {
      expect(button(mini, "Lecture").hasAttribute("disabled")).toBe(false);
    });
    expect(button(mini, "Suivant").hasAttribute("disabled")).toBe(true);
    await mini.user.click(button(mini, "Lecture"));
    await mini.screen.findByRole("button", { name: "Pause" });
  });

  it("names a track gone from Kanade, and leaves a track read in passing without a heart", async () => {
    const state = (id: number, title: string): PlayerState => ({
      current: {
        id,
        title,
        artist: null,
        album: null,
        durationMs: 1000,
        hasCover: false,
        skip: null,
      },
      playing: false,
      positionMs: 0,
      volume: 1,
      muted: false,
      repeat: "off",
      shuffle: false,
      queueLength: 1,
      queueVersion: 1,
      at: 0,
      notice: null,
      leveling: { mode: "auto", preampDb: 0, fallbackDb: -6 },
      gain: null,
      stopAfter: false,
      endless: false,
      alwaysPrevious: false,
      canRefill: false,
      ended: false,
      origin: null,
      crossfade: { seconds: 2, albumsGapless: true },
      equalizer: FLAT_EQUALIZER,
      sleep: null,
    });
    const { calls } = backend({ audio_state: () => state(-1, "") });
    const mini = await renderMini();
    await mini.screen.findByText("Morceau introuvable");
    expect(button(mini, "Favori").hasAttribute("disabled")).toBe(true);
    expect(document.querySelector("img.mini-cover")).toBeNull();
    expect(calls.some((c) => c.cmd === "track_favorite")).toBe(false);
    // Marked elsewhere: nothing to show for it.
    await mini.act(() => emit<Marked>(TRACKS_MARKED, { ids: [-1], favorite: true, rating: null }));
    expect(button(mini, "Favori").hasAttribute("disabled")).toBe(true);
  });

  it("sets the track's favourite, and follows it set from the main window", async () => {
    const { calls, tracks } = backend();
    const mini = await renderMini();
    const [first, second] = tracks;
    await shown(mini, first);
    const heart = button(mini, "Favori");
    await mini.waitFor(() => {
      expect(heart.hasAttribute("disabled")).toBe(false);
    });
    const was = heart.getAttribute("aria-pressed") === "true";

    await mini.user.click(heart);
    expect(heart.getAttribute("aria-pressed")).toBe(String(!was));
    expect(heart.getAttribute("title")).toBe(
      was ? "Ajouter aux favoris (F)" : "Retirer des favoris (F)",
    );
    expect(marks(calls)).toEqual([{ ids: [first.id], favorite: !was, rating: null }]);

    // From the main window: its heart, then a rating only, then another track.
    await mini.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [first.id], favorite: was, rating: null }),
    );
    expect(heart.getAttribute("aria-pressed")).toBe(String(was));
    await mini.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [first.id], favorite: null, rating: 4 }),
    );
    await mini.act(() =>
      emit<Marked>(TRACKS_MARKED, { ids: [second.id], favorite: !was, rating: null }),
    );
    expect(heart.getAttribute("aria-pressed")).toBe(String(was));

    // The next track has its own heart.
    await mini.user.click(button(mini, "Suivant"));
    await shown(mini, second);
    await mini.waitFor(() => {
      expect(
        calls.filter((c) => c.cmd === "track_favorite").map((c) => (c.args as { id: number }).id),
      ).toEqual([first.id, second.id]);
    });
  });

  it("leaves the heart of a track gone on before it was read", async () => {
    const pending: ((on: boolean) => void)[] = [];
    const { tracks } = backend({
      track_favorite: () =>
        new Promise<boolean>((resolve) => {
          pending.push(resolve);
        }),
    });
    const mini = await renderMini();
    await shown(mini, tracks[0]);
    await mini.user.click(button(mini, "Suivant"));
    await shown(mini, tracks[1]);
    await mini.waitFor(() => {
      expect(pending).toHaveLength(2);
    });
    // The second track's answer, then the first's, late: the second's stays.
    await mini.act(async () => {
      pending[1](false);
      await Promise.resolve();
    });
    await mini.act(async () => {
      pending[0](true);
      await Promise.resolve();
    });
    const heart = button(mini, "Favori");
    expect(heart.hasAttribute("disabled")).toBe(false);
    expect(heart.getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the heart as it was when the favourite is refused, and has none without a database", async () => {
    const closed = { code: "database", message: "fermée" };
    backend({ tracks_mark: refuse(closed) });
    let mini = await renderMini();
    const heart = button(mini, "Favori");
    await mini.waitFor(() => {
      expect(heart.hasAttribute("disabled")).toBe(false);
    });
    const was = heart.getAttribute("aria-pressed");
    await mini.user.click(heart);
    await mini.waitFor(() => {
      expect(heart.getAttribute("aria-pressed")).toBe(was);
    });

    mini.cleanup();
    libraries?.dispose();
    clearMocks();
    const { tracks } = backend({ track_favorite: refuse(closed) });
    mini = await renderMini();
    await shown(mini, tracks[0]);
    // Nothing more comes: the heart stays off.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(button(mini, "Favori").hasAttribute("disabled")).toBe(true);
  });

  it("stays above the other windows unless unpinned, the next time too", async () => {
    const { mini: windows } = backend();
    let mini = await renderMini();
    const pin = button(mini, "Garder au-dessus des autres fenêtres");
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    expect(pin.getAttribute("title")).toBe("Ne plus garder au-dessus");
    await mini.user.click(pin);
    expect(pin.getAttribute("aria-pressed")).toBe("false");
    expect(pin.getAttribute("title")).toBe("Garder au-dessus des autres fenêtres");
    await mini.waitFor(() => {
      expect(windows.window.onTop).toBe(false);
    });
    expect(localStorage.getItem("kanade.miniOnTop")).toBe("false");

    mini.cleanup();
    mini = await renderMini();
    expect(button(mini, "Garder au-dessus des autres fenêtres").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("keeps the pin as it was when the window will not", async () => {
    backend({ "plugin:window|set_always_on_top": refuse("not allowed") });
    const mini = await renderMini();
    const pin = button(mini, "Garder au-dessus des autres fenêtres");
    await mini.user.click(pin);
    await mini.waitFor(() => {
      expect(pin.getAttribute("aria-pressed")).toBe("true");
    });
  });

  it("changes the volume, by its slider or a wheel turned anywhere (KAN-219)", async () => {
    const { calls, tracks } = backend();
    const mini = await renderMini();
    await shown(mini, tracks[0]);
    const volumes = () =>
      calls
        .filter((c) => c.cmd === "audio_control")
        .map((c) => (c.args as { control: { action: string; volume?: number } }).control)
        .filter((sent) => sent.action === "volume")
        .map((sent) => sent.volume);
    const slider = mini.screen.getByRole<HTMLInputElement>("slider", { name: "Volume" });
    const open = () => slider.closest(".mini-volume")?.hasAttribute("data-open");
    mini.fireEvent.change(slider, { target: { value: "60" } });
    await mini.waitFor(() => {
      expect(slider.value).toBe("60");
    });
    expect(open()).toBe(false);

    // Two notches at once, before the player answers, then back.
    const main = mini.screen.getByRole("main");
    mini.fireEvent.wheel(main, { deltaY: 100 });
    mini.fireEvent.wheel(mini.screen.getByText(tracks[0].title), { deltaY: 100 });
    expect(open()).toBe(true);
    mini.fireEvent.wheel(main, { deltaY: -100 });
    expect(volumes()).toEqual([0.6, 0.55, 0.5, 0.55]);
    // A zoom is not the volume's, nor what a touchpad slides across.
    mini.fireEvent.wheel(main, { deltaY: 100, ctrlKey: true });
    mini.fireEvent.wheel(main, { deltaX: 100 });
    expect(volumes()).toHaveLength(4);
    // Seen a moment, then gone.
    await mini.waitFor(
      () => {
        expect(open()).toBe(false);
      },
      { timeout: 3000 },
    );

    await mini.user.click(button(mini, "Couper le son"));
    expect(button(mini, "Remettre le son").getAttribute("aria-pressed")).toBe("true");
  });

  it("stops at either end of the volume, and adds up what a touchpad turns (KAN-219)", async () => {
    const { calls, tracks } = backend();
    const mini = await renderMini();
    await shown(mini, tracks[0]);
    const main = mini.screen.getByRole("main");
    const slider = mini.screen.getByRole<HTMLInputElement>("slider", { name: "Volume" });
    const volumes = () => calls.filter((c) => c.cmd === "audio_control").length;
    expect(slider.value).toBe("100");
    mini.fireEvent.wheel(main, { deltaY: -100 });
    expect(volumes()).toBe(0);
    // A tenth of a notch: half a hundredth, said once it makes one.
    mini.fireEvent.wheel(main, { deltaY: 8 });
    expect(volumes()).toBe(0);
    mini.fireEvent.wheel(main, { deltaY: 8 });
    expect(volumes()).toBe(1);
    await mini.waitFor(() => {
      expect(slider.value).toBe("99");
    });
    for (let turn = 0; turn < 8; turn += 1) mini.fireEvent.wheel(main, { deltaY: 900 });
    await mini.waitFor(() => {
      expect(slider.value).toBe("0");
    });
  });

  it("shows the five tracks that come next, and plays the one clicked (KAN-219)", async () => {
    const { mini: windows, tracks } = backend();
    let mini = await renderMini();
    await shown(mini, tracks[0]);
    const more = button(mini, "Morceaux suivants");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(mini.screen.queryByRole("region", { name: "Ensuite" })).toBeNull();
    // Two clicks at once ask the window once.
    mini.fireEvent.click(more);
    mini.fireEvent.click(more);
    const next = await mini.screen.findByRole("region", { name: "Ensuite" });
    expect(windows.window.next).toBe(true);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const names = () =>
      mini
        .within(next)
        .getAllByRole("button")
        .map((row) => row.textContent.split(" · ")[0]);
    await mini.waitFor(() => {
      expect(names()).toEqual(tracks.slice(1, 6).map((t) => t.title));
    });
    await mini.user.click(mini.within(next).getAllByRole("button")[2]);
    await mini.waitFor(() => {
      expect(names()).toEqual(tracks.slice(4, 9).map((t) => t.title));
    });
    expect(document.querySelector(".mini-title")?.textContent).toBe(tracks[3].title);

    // Kept for the next time the window opens; folded again on a click.
    mini.cleanup();
    mini = await renderMini();
    await mini.screen.findByRole("region", { name: "Ensuite" });
    await mini.user.click(button(mini, "Morceaux suivants"));
    await mini.waitFor(() => {
      expect(mini.screen.queryByRole("region", { name: "Ensuite" })).toBeNull();
    });
    expect(windows.window.next).toBe(false);
  });

  it("says when nothing comes next, and names a track gone from Kanade (KAN-219)", async () => {
    localStorage.setItem("kanade.miniNext", "above");
    let coming: unknown[] = [];
    const { tracks } = backend({ audio_coming: () => coming });
    let mini = await renderMini();
    await shown(mini, tracks[0]);
    await mini.screen.findByText("Rien à la suite.");
    expect(mini.screen.getByRole("main").dataset.next).toBe("above");
    mini.cleanup();
    coming = [{ ...tracks[1], title: "", artist: "", position: 1 }];
    mini = await renderMini();
    await mini.screen.findByRole("button", { name: "Morceau introuvable" });
  });

  it("stays folded when the window will not grow (KAN-219)", async () => {
    const asked = vi.fn();
    const { tracks } = backend({
      mini_next: () => {
        asked();
        return refuse("not allowed")();
      },
    });
    const mini = await renderMini();
    await shown(mini, tracks[0]);
    const more = button(mini, "Morceaux suivants");
    for (const times of [1, 2]) {
      await mini.user.click(more);
      await mini.waitFor(() => {
        expect(asked).toHaveBeenCalledTimes(times);
      });
      expect(more.getAttribute("aria-expanded")).toBe("false");
    }
  });

  it("closes to bring Kanade back", async () => {
    const { mini: windows } = backend();
    const mini = await renderMini();
    await mini.user.click(button(mini, "Ouvrir Kanade"));
    await mini.waitFor(() => {
      expect(windows.window.closed).toBe(1);
    });
  });

  it("says what the player says, in place of the artist", async () => {
    const { tracks } = backend({
      audio_control: refuse({ code: "database", message: "fermée" }),
    });
    const mini = await renderMini();
    await shown(mini, tracks[0]);
    const { invoke } = await import("@tauri-apps/api/core");
    const state = await invoke<PlayerState>("audio_state");
    await mini.act(() =>
      emit<PlayerState>(PLAYER_EVENTS.state, { ...state, notice: { kind: "output_gone" } }),
    );
    const notice = mini.screen.getByRole("status");
    expect(notice.textContent).toBe("Sortie audio débranchée : lecture en pause.");
    expect(notice.getAttribute("title")).toBe(notice.textContent);

    await mini.user.click(button(mini, "Pause"));
    await mini.waitFor(() => {
      expect(mini.screen.getByRole("status").textContent).toMatch(/fermée/);
    });
  });

  it("shows the sleep timer set, counted down (KAN-92)", async () => {
    const { tracks } = backend();
    const mini = await renderMini();
    await shown(mini, tracks[0]);
    expect(document.querySelector(".mini-sleep")).toBeNull();
    const { invoke } = await import("@tauri-apps/api/core");
    await mini.act(() =>
      invoke("audio_control", {
        control: { action: "sleep", sleep: { kind: "minutes", minutes: 30 } },
      }),
    );
    const sleep = await mini.screen.findByTitle("Minuterie de mise en veille");
    expect(sleep.textContent).toMatch(/^ Arrêt dans (30:00|29:5\d)$/);
    expect(sleep.querySelector(".icon-sleep")).toBeTruthy();
    await mini.act(() =>
      invoke("audio_control", { control: { action: "sleep", sleep: { kind: "queue" } } }),
    );
    await mini.waitFor(() => {
      expect(mini.screen.getByTitle("Minuterie de mise en veille").textContent).toBe(
        " Arrêt à la fin de la file",
      );
    });
  });

  it("shows the sound's waves, unless animations are fewer", async () => {
    backend();
    let mini = await renderMini();
    // Around the position, where the window has no word (KAN-211).
    await mini.waitFor(() => {
      expect(document.querySelector(".now-waves")?.parentElement?.className).toBe("now-reach");
    });

    mini.cleanup();
    cacheAppearance({ ...DEFAULT_APPEARANCE, reduceMotion: true });
    mini = await renderMini();
    expect(mini.screen.getByRole("main")).toBeTruthy();
    expect(document.querySelector(".now-waves")).toBeNull();
  });
});
