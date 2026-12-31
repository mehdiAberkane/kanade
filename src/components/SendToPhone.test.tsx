// @vitest-environment jsdom
// « Envoyer vers le téléphone » (KAN-61) as a user meets it: the whole App,
// the fake libraries and the fake phone « Pixel 8 » of the preview. It
// sends at once, without a window; a notice says where it stands, then its
// report; Réglages › Téléphone says what reached the phone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import type { PhoneScenario } from "../dev/mockSend";
import { PHONE_EVENTS, PHONE_TEMPLATE, type PhoneState } from "../lib/phone";
import type { SendReport } from "../lib/send";
import { chooseIn, openSubMenu } from "../dev/testMenus";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function refuse(error: unknown): () => Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side refuses with its own error, not an Error
  return () => Promise.reject(error);
}

function backend(phone: PhoneScenario = "here", overrides: Record<string, Override> = {}) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ scenario: "sample", stepMs: 5, trackScale: 0.0002, phone });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd] as Override | undefined;
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
}

async function renderApp() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { default: App } = await import("../App");
  rtl.render(<App />);
  return { ...rtl, user: userEvent.setup() };
}

type App = Awaited<ReturnType<typeof renderApp>>;

/** The first rows of the list chosen, and the menu opened on them. */
async function menuOn(app: App, rows: number) {
  const grid = await app.screen.findByRole("grid", { name: "Toute la musique" });
  await app.waitFor(() => {
    expect(app.within(grid).getAllByRole("row").length).toBeGreaterThan(rows);
  });
  const all = app.within(grid).getAllByRole("row");
  await app.user.click(all[1]);
  if (rows > 1) {
    await app.user.keyboard("{Shift>}");
    await app.user.click(all[rows]);
    await app.user.keyboard("{/Shift}");
  }
  await app.user.pointer({ keys: "[MouseRight]", target: all[rows] });
  return app.within(app.screen.getByRole("menu"));
}

function notice(app: App) {
  return app.screen.findByText(/^Envoi vers le téléphone|^L'envoi vers le téléphone/);
}

async function openSettings(app: App) {
  await app.user.click(await app.screen.findByRole("button", { name: "Réglages" }));
  await app.user.click(app.screen.getByRole("button", { name: "Téléphone et envoi" }));
  const heading = await app.screen.findByRole("heading", { name: "Téléphone" });
  return app.within(heading.closest(".settings-section") as HTMLElement);
}

const STATE: PhoneState = {
  phones: ["Pixel 8", "Fairphone 5"],
  to: { kind: "phone", name: "Pixel 8", here: true, chosen: true },
  template: PHONE_TEMPLATE,
  templates: [PHONE_TEMPLATE, "{titre}"],
  playlists: true,
  following: { sent: 0, arrived: 0, freed: 0, lost: 0 },
};

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("Envoyer vers le téléphone", () => {
  it("sends the tracks chosen at once, and says what reached the phone", async () => {
    const asked = backend();
    const app = await renderApp();
    await menuOn(app, 2);
    await openSubMenu(app, "Envoyer");
    const phone = app.screen.getByRole("menuitem", { name: "Vers le téléphone" });
    await app.waitFor(() => {
      expect(phone.ariaDisabled).toBe("false");
    });
    await app.user.click(phone);
    expect(app.screen.queryByRole("menu")).toBeNull();
    expect(app.screen.queryByRole("dialog")).toBeNull();
    await app.waitFor(async () => {
      expect((await notice(app)).textContent).toMatch(
        /Envoi vers le téléphone terminé : Windows le passe au téléphone\./,
      );
    });
    const [request] = asked("phone_send") as { request: { ids: number[]; playlists: number[] } }[];
    expect(request.request.ids).toHaveLength(2);
    expect(request.request.playlists).toEqual([]);

    await app.user.click(app.screen.getByRole("button", { name: "Voir le bilan" }));
    const report = app.within(
      await app.screen.findByRole("dialog", {
        name: "Envoi vers le téléphone : 2 morceaux",
      }),
    );
    expect(report.getByText(/^2 fichiers copiés \(/)).toBeTruthy();
    expect(report.getByText(/Windows les passe au téléphone/)).toBeTruthy();
    // The keyboard stays inside; Escape closes it, and the notice goes.
    expect(document.activeElement?.textContent).toBe("Fermer");
    await app.user.tab();
    expect(document.activeElement?.textContent).toBe("Réglages › Téléphone");
    await app.user.tab();
    expect(document.activeElement?.textContent).toBe("Fermer");
    await app.user.keyboard("a");
    expect(app.screen.getByRole("dialog")).toBeTruthy();
    await app.user.keyboard("{Escape}");
    expect(app.screen.queryByRole("dialog")).toBeNull();
    expect(app.screen.queryByText(/^Envoi vers le téléphone/)).toBeNull();

    // A few at a time, then all of them, freed on the PC.
    const settings = await openSettings(app);
    expect(
      await settings.findByText("Les 2 fichiers envoyés sont sur le téléphone, libérés sur le PC."),
    ).toBeTruthy();
  });

  it("shows the progress, stops when asked, and says what was not sent", async () => {
    let answer: (report: SendReport) => void = () => undefined;
    const asked = backend("here", {
      phone_send: () =>
        new Promise<SendReport>((resolve) => {
          answer = resolve;
        }),
    });
    const app = await renderApp();
    await menuOn(app, 1);
    await openSubMenu(app, "Envoyer");
    const phone = app.screen.getByRole("menuitem", { name: "Vers le téléphone" });
    await app.waitFor(() => {
      expect(phone.ariaDisabled).toBe("false");
    });
    await app.user.click(phone);
    expect((await notice(app)).textContent).toMatch(/préparation…/);
    await app.act(() => emit(PHONE_EVENTS.progress, { done: 1, total: 4 }));
    expect((await notice(app)).textContent).toMatch(/: 1 sur 4/);
    // It goes on: no cross, only « Arrêter ».
    expect(app.screen.queryByRole("button", { name: "Fermer l'avis" })).toBeNull();

    // While it runs, another waits: greyed, and saying why.
    await menuOn(app, 1);
    await openSubMenu(app, "Envoyer");
    const item = app.screen.getByRole("menuitem", { name: "Vers le téléphone" });
    expect(item.ariaDisabled).toBe("true");
    expect(app.screen.getByText("Un envoi vers le téléphone est déjà en cours.")).toBeTruthy();
    await app.user.click(item);
    expect(asked("phone_send")).toHaveLength(1);
    await app.user.keyboard("{Escape}");

    await app.user.click(app.screen.getByRole("button", { name: "Arrêter" }));
    expect(asked("send_cancel")).toHaveLength(1);
    app.act(() => {
      answer({
        copied: 0,
        copiedBytes: 0,
        there: 3,
        lyrics: 0,
        lyricsLeft: 0,
        playlists: [],
        playlistsTaken: [],
        left: [],
        cancelled: true,
        stopped: null,
      });
    });
    expect(await app.screen.findByText(/^Envoi vers le téléphone arrêté\./)).toBeTruthy();
    await app.user.click(app.screen.getByRole("button", { name: "Fermer l'avis" }));
    expect(app.screen.queryByText(/^Envoi vers le téléphone/)).toBeNull();
  });

  it("says when there was nothing new to copy, or why it failed", async () => {
    let refused = false;
    backend("here", {
      phone_send: () =>
        refused
          ? refuse({ code: "phone_away", name: "Pixel 8" })()
          : Promise.resolve({
              copied: 0,
              copiedBytes: 0,
              there: 1,
              lyrics: 0,
              lyricsLeft: 0,
              playlists: [],
              playlistsTaken: [],
              left: [],
              cancelled: false,
              stopped: null,
            }),
    });
    const app = await renderApp();
    await menuOn(app, 1);
    await openSubMenu(app, "Envoyer");
    const phone = app.screen.getByRole("menuitem", { name: "Vers le téléphone" });
    await app.waitFor(() => {
      expect(phone.ariaDisabled).toBe("false");
    });
    await app.user.click(phone);
    expect((await notice(app)).textContent).toMatch(/rien de nouveau à copier\./);
    await app.user.click(app.screen.getByRole("button", { name: "Voir le bilan" }));
    const report = app.within(await app.screen.findByRole("dialog"));
    expect(report.queryByText(/Windows les passe au téléphone/)).toBeNull();
    await app.user.click(report.getByRole("button", { name: "Fermer" }));

    refused = true;
    await menuOn(app, 1);
    await chooseIn(app, "Envoyer", "Vers le téléphone");
    expect((await notice(app)).textContent).toMatch(/^L'envoi vers le téléphone a échoué\./);
    await app.user.click(app.screen.getByRole("button", { name: "Voir le bilan" }));
    expect((await app.screen.findByRole("alert")).textContent).toBe(
      "« Pixel 8 » n'est plus là : relie de nouveau le téléphone, ou rebranche la carte.",
    );
  });

  it("is on the pages of an album, an artist and a playlist, with the playlist itself", async () => {
    const asked = backend();
    const app = await renderApp();
    await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click((await app.within(albums).findAllByRole("option"))[1]);
    const send = async () => {
      const button = await app.screen.findByRole("button", { name: "Envoyer vers le téléphone" });
      await app.waitFor(() => {
        expect(button).toHaveProperty("disabled", false);
      });
      await app.user.click(button);
      // A file at a time: an artist's take a while in jsdom.
      await app.screen.findByRole("button", { name: "Voir le bilan" }, { timeout: 5000 });
      await app.user.click(app.screen.getByRole("button", { name: "Fermer l'avis" }));
    };
    await send();

    await app.user.click(app.screen.getByRole("button", { name: "Musique" }));
    await app.user.click(await app.screen.findByRole("tab", { name: "Artistes" }));
    const list = await app.screen.findByRole("listbox", { name: /Artistes/ });
    await app.user.click((await app.within(list).findAllByRole("option"))[0]);
    await send();

    await app.user.click(app.screen.getByRole("button", { name: "Listes" }));
    const side = app.within(
      await app.screen.findByRole("navigation", { name: "Listes de lecture" }),
    );
    await app.user.click(await side.findByRole("button", { name: /Apéro jazz/ }));
    await send();
    await app.user.click(side.getByRole("button", { name: /^Top 50/ }));
    await send();

    const sent = asked("phone_send") as { request: { ids: number[]; playlists: number[] } }[];
    expect(sent).toHaveLength(4);
    expect(sent.every((s) => s.request.ids.length > 0)).toBe(true);
    expect(sent.map((s) => s.request.playlists.length)).toEqual([0, 0, 1, 0]);
  });

  it("is greyed and says why when no phone is linked", async () => {
    const asked = backend("none");
    const app = await renderApp();
    await menuOn(app, 1);
    await openSubMenu(app, "Envoyer");
    const item = app.screen.getByRole("menuitem", { name: "Vers le téléphone" });
    await app.waitFor(() => {
      expect(item.getAttribute("aria-describedby")).toBeTruthy();
    });
    const why = document.getElementById(item.getAttribute("aria-describedby") ?? "");
    expect(why?.textContent).toMatch(/^Aucun téléphone relié à Windows/);
    await app.user.click(item);
    expect(asked("phone_send")).toHaveLength(0);
    expect(app.screen.getByRole("menu", { name: "Envoyer" })).toBeTruthy();
    await app.user.keyboard("{Escape}{Escape}");

    await app.user.click(await app.screen.findByRole("tab", { name: "Albums" }));
    const albums = await app.screen.findByRole("listbox", { name: "Albums : Toute la musique" });
    await app.user.click((await app.within(albums).findAllByRole("option"))[1]);
    const button = await app.screen.findByRole("button", { name: "Envoyer vers le téléphone" });
    expect(button).toHaveProperty("disabled", true);
    expect(button.title).toMatch(/^Aucun téléphone relié à Windows/);

    const settings = await openSettings(app);
    expect(settings.getByText(/^Aucun téléphone relié à Windows\. Relie-le/)).toBeTruthy();
    expect(settings.queryByRole("radio")).toBeNull();
  });

  it("chooses the phone, a folder in its place, the names and the playlists", async () => {
    const asked = backend("here", {
      phone_get: () => STATE,
      phone_choose: (args) => ({
        ...STATE,
        to: { kind: "phone", name: (args as { name: string }).name, here: true, chosen: true },
      }),
    });
    const app = await renderApp();
    const settings = await openSettings(app);
    expect(await settings.findByRole("radio", { name: "Pixel 8" })).toHaveProperty("checked", true);
    await app.user.click(settings.getByRole("radio", { name: "Fairphone 5" }));
    expect(asked("phone_choose")).toEqual([{ name: "Fairphone 5" }]);
    await app.waitFor(() => {
      expect(settings.getByRole("radio", { name: "Fairphone 5" })).toHaveProperty("checked", true);
    });

    await app.user.selectOptions(
      settings.getByRole("combobox", { name: "Noms des fichiers" }),
      "{titre}",
    );
    await app.user.click(
      settings.getByRole("checkbox", {
        name: "Avec une liste, écrire aussi son fichier M3U8 dans le dossier",
      }),
    );
    expect(asked("phone_set")).toEqual([
      { template: "{titre}", playlists: true },
      { template: "{titre}", playlists: false },
    ]);

    await app.user.click(settings.getByRole("button", { name: "Choisir un autre dossier…" }));
    expect(await settings.findByRole("radio", { name: "F:\\Musique" })).toHaveProperty(
      "checked",
      true,
    );
  });

  it("says the phone or the folder chosen is away, and a setting refused", async () => {
    let to: PhoneState["to"] = { kind: "phone", name: "Galaxy S21", here: false, chosen: true };
    const asked = backend("here", {
      phone_get: () => ({ ...STATE, to }),
      phone_set: refuse({ code: "invalid_template", problem: "no_title" }),
      phone_pick_folder: () => null,
    });
    const app = await renderApp();
    const settings = await openSettings(app);
    expect(
      await settings.findByRole("radio", {
        name: "Galaxy S21 (pas relié à Windows en ce moment)",
      }),
    ).toHaveProperty("checked", true);
    await app.user.click(settings.getByRole("button", { name: "Choisir un autre dossier…" }));
    expect(asked("phone_pick_folder")).toHaveLength(1);
    await app.user.selectOptions(
      settings.getByRole("combobox", { name: "Noms des fichiers" }),
      "{titre}",
    );
    expect((await settings.findByRole("alert")).textContent).toBe(
      "Ce modèle de nom ne peut pas servir.",
    );

    // A folder taken out; read again when the window comes back.
    to = { kind: "folder", folder: "F:\\Musique", here: false };
    app.act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(
      await settings.findByRole("radio", { name: "F:\\Musique (absent en ce moment)" }),
    ).toBeTruthy();
    expect(settings.queryByText(/^Aucun téléphone relié/)).toBeNull();
    await app.user.click(app.screen.getByRole("button", { name: "Musique" }));
    await menuOn(app, 1);
    const sending = app.within(await openSubMenu(app, "Envoyer"));
    await app.waitFor(() => {
      expect(
        sending.getByText(
          "Le dossier « F:\\Musique » n'est pas là : rebranche la carte ou le disque.",
        ),
      ).toBeTruthy();
    });
  });

  it("is not drawn outside the window, which reads the phone", async () => {
    backend();
    vi.resetModules();
    const rtl = await import("@testing-library/react");
    const { SendToPhoneButton, usePhoneEntry } = await import("./SendToPhone");
    const target = () => ({ tracks: [], title: "Rien" });
    const { container } = rtl.render(<SendToPhoneButton target={target} />);
    expect(container.innerHTML).toBe("");
    expect(rtl.renderHook(() => usePhoneEntry(target)).result.current).toBeNull();
  });

  it("waits for the phone, and sends once while one runs", async () => {
    let state: PhoneState | null = null;
    const asked = backend("here", {
      phone_get: () =>
        state ? Promise.resolve(state) : refuse({ code: "database", message: "x" })(),
    });
    vi.resetModules();
    const rtl = await import("@testing-library/react");
    const { usePhone } = await import("../lib/usePhone");
    let api: ReturnType<typeof usePhone> | undefined;
    function Harness() {
      api = usePhone();
      return null;
    }
    rtl.render(<Harness />);
    await rtl.waitFor(() => {
      expect(asked("phone_get")).toHaveLength(1);
    });
    // Not read: what reaches the phone waits for it.
    await rtl.act(() => emit(PHONE_EVENTS.following, STATE.following));
    expect(api?.phoning.state).toBeNull();
    state = STATE;
    rtl.act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await rtl.waitFor(() => {
      expect(api?.phoning.state).toEqual(STATE);
    });
    await rtl.act(async () => {
      const target = { tracks: [], title: "Rien" };
      api?.phoning.send(target);
      api?.phoning.send(target);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(asked("phone_send")).toHaveLength(1);
  });
});
