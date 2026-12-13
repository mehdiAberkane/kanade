// @vitest-environment jsdom
// Réglages › Envoi des écoutes à ListenBrainz (KAN-95) as a user meets it:
// off until an account is connected, what waits, what went wrong.
import { afterEach, describe, expect, it, vi } from "vitest";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";
import { REFUSED_TOKEN, type ListenBrainzScenario } from "../dev/mockListenBrainz";
import { LISTENBRAINZ_EVENT, type Sending } from "../lib/listenbrainz";
import type { TrackRow } from "../lib/tracks";

let libraries: MockLibraries | undefined;

type Override = (args: InvokeArgs | undefined) => unknown;

function backend(
  listenBrainz: ListenBrainzScenario = "none",
  overrides: Partial<Record<string, Override>> = {},
) {
  const calls: { cmd: string; args: InvokeArgs | undefined }[] = [];
  libraries = createMockLibraries({ stepMs: 20, trackScale: 0.0002, listenBrainz });
  const mock = libraries;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      const override = overrides[cmd];
      if (override) return override(args);
      return handleMockCommand(cmd, args, { libraries: mock });
    },
    { shouldMockEvents: true },
  );
  return (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
}

async function renderSettings() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const { ListenBrainzSettings } = await import("./ListenBrainzSettings");
  rtl.render(<ListenBrainzSettings />);
  return { ...rtl, user: userEvent.setup() };
}

const SENDING: Sending = {
  user: "melomane",
  on: true,
  waiting: 2,
  sent: 5,
  refused: 0,
  history: 0,
  problem: null,
};

afterEach(() => {
  libraries?.handle("audio_control", { control: { action: "clear" } });
  libraries = undefined;
  clearMocks();
  document.body.innerHTML = "";
});

describe("the sending of the listens to ListenBrainz", () => {
  it("says what leaves, and to whom, before an account is connected", async () => {
    backend();
    const { screen, user } = await renderSettings();
    const token = await screen.findByLabelText<HTMLInputElement>("Jeton d'utilisateur");
    expect(token.type).toBe("password");
    expect(token).toHaveProperty("autocomplete", "off");
    expect(screen.getByText(/l'artiste, le titre, l'album et l'heure de l'écoute/)).toBeTruthy();
    expect(screen.getByText(/tes écoutes y sont publiques/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Connecter" })).toHaveProperty("disabled", true);
    await user.type(token, "   ");
    expect(screen.getByRole("button", { name: "Connecter" })).toHaveProperty("disabled", true);
  });

  it("connects an account with its token, kept nowhere here", async () => {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const sent = backend("none", {
      listenbrainz_connect: async (args) => {
        // The second token waits for the test.
        if ((args as { token: string }).token !== REFUSED_TOKEN) await answered;
        return libraries?.handle("listenbrainz_connect", args);
      },
    });
    const { screen, user } = await renderSettings();
    const token = await screen.findByLabelText<HTMLInputElement>("Jeton d'utilisateur");
    await user.type(token, `${REFUSED_TOKEN}{Enter}`);
    expect((await screen.findByRole("alert")).textContent).toContain("ne connaît pas ce jeton");
    expect(token.value).toBe(REFUSED_TOKEN);

    await user.clear(token);
    await user.type(token, "un-jeton");
    await user.click(screen.getByRole("button", { name: "Connecter" }));
    expect(screen.getByRole("button", { name: "Vérification…" })).toHaveProperty("disabled", true);
    answer();
    expect(await screen.findByText("melomane")).toBeTruthy();
    expect(sent("listenbrainz_connect")).toEqual([{ token: REFUSED_TOKEN }, { token: "un-jeton" }]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByLabelText("Jeton d'utilisateur")).toBeNull();
    const stored = Array.from({ length: localStorage.length }, (_, i) =>
      localStorage.getItem(localStorage.key(i) ?? ""),
    );
    expect(stored.join()).not.toContain("un-jeton");
    expect(screen.getByRole("status").textContent).toBe("Aucune écoute envoyée pour le moment.");
  });

  it("sends the history only when asked, and stops when turned off", async () => {
    const sent = backend("connected");
    const { screen, user, waitFor } = await renderSettings();
    const history = await screen.findByRole("button", { name: /^Envoyer l'historique existant/ });
    expect(screen.getByRole("status").textContent).toBe("128 écoutes envoyées.");
    await user.click(history);
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toMatch(/^\d\s\d+ écoutes envoyées\.$/);
    });
    expect(screen.queryByRole("button", { name: /^Envoyer l'historique/ })).toBeNull();

    const box = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Envoyer mes écoutes à ListenBrainz",
    });
    expect(box.checked).toBe(true);
    await user.click(box);
    expect(box.checked).toBe(false);
    await user.click(box);
    expect(box.checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "Déconnecter" }));
    expect(await screen.findByLabelText("Jeton d'utilisateur")).toBeTruthy();
    expect(sent("listenbrainz_control")).toEqual(
      ["history", "off", "on", "disconnect"].map((what) => ({ control: { do: what } })),
    );
  });

  it("follows what the built-in player plays", async () => {
    backend("connected");
    const { screen } = await renderSettings();
    expect(await screen.findByText("128 écoutes envoyées.")).toBeTruthy();
    const tracks = libraries?.handle("tracks_list") as TrackRow[];
    const id = tracks.find((row) => row[2] === 0)?.[0];
    libraries?.handle("audio_add", { ids: [id], start: 0, mode: "play" });
    expect(await screen.findByText("129 écoutes envoyées.", {}, { timeout: 10_000 })).toBeTruthy();
  });

  it("says it has no answer, and tries again when asked", async () => {
    const sent = backend("offline");
    const { screen, user, waitFor } = await renderSettings();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "ListenBrainz ne répond pas : vérifie la connexion à Internet, puis réessaie. Les écoutes " +
        "attendent ici, et Kanade réessaiera aussi tout seul.",
    );
    expect(screen.getByRole("status").textContent).toBe("3 écoutes en attente, 128 envoyées.");
    await user.click(screen.getByRole("button", { name: "Réessayer maintenant" }));
    expect(sent("listenbrainz_control")).toEqual([{ control: { do: "again" } }]);
    // No answer again.
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("ne répond pas");
    });
    // Off: nothing to say nor to try.
    await user.click(screen.getByRole("checkbox"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Réessayer maintenant" })).toBeNull();
  });

  it("asks for another token when this one is no longer taken", async () => {
    backend("refused");
    const { screen, user } = await renderSettings();
    expect((await screen.findByRole("alert")).textContent).toContain("n'accepte plus le jeton");
    expect(screen.queryByRole("button", { name: "Réessayer maintenant" })).toBeNull();
    await user.type(screen.getByLabelText("Jeton d'utilisateur"), "un-nouveau");
    await user.click(screen.getByRole("button", { name: "Reconnecter" }));
    expect(await screen.findByText("131 écoutes envoyées.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the last state told, not an answer older than it", async () => {
    let answer: (state: Sending) => void = () => undefined;
    backend("connected", {
      listenbrainz_get: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    const { screen, act } = await renderSettings();
    await act(() => emit(LISTENBRAINZ_EVENT, SENDING));
    expect(await screen.findByText("2 écoutes en attente, 5 envoyées.")).toBeTruthy();
    await act(async () => {
      answer({ ...SENDING, waiting: 7, sent: 0 });
      await Promise.resolve();
    });
    expect(screen.getByRole("status").textContent).toBe("2 écoutes en attente, 5 envoyées.");
  });

  it("says the database is not there", async () => {
    backend("none", {
      listenbrainz_get: () =>
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
        Promise.reject({ code: "database", message: "the database is not open" }),
    });
    const { screen } = await renderSettings();
    expect((await screen.findByRole("alert")).textContent).toContain("base de Kanade");
    expect(screen.queryByLabelText("Jeton d'utilisateur")).toBeNull();
  });
});
