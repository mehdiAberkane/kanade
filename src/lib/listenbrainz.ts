// The sending of the listens to ListenBrainz (KAN-95, listenbrainz.rs): off
// until the user connects an account. The token goes to the Rust side once,
// which gives it to Windows' credential manager; it never comes back here.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { count, errorText, netErrorText, type NetError } from "./libraries";
import { useTauriEvents } from "./useLibraries";

/** Why nothing goes, though it should. */
export type SendingProblem =
  /** Tried again later, on its own. */
  | { kind: "later"; error: NetError }
  /** ListenBrainz no longer takes the token. */
  | { kind: "token_refused" }
  /** Windows no longer has it. */
  | { kind: "token_gone" };

/** Where the sending is (`Sending` of sender.rs). */
export interface Sending {
  /** The account connected. */
  user: string | null;
  on: boolean;
  /** Listens to send, sent, refused by ListenBrainz, and only kept here. */
  waiting: number;
  sent: number;
  refused: number;
  history: number;
  problem: SendingProblem | null;
}

/** What the buttons do (`SendingControl` of commands.rs). */
export type SendingControl = "on" | "off" | "history" | "again" | "disconnect";

/** Told by the Rust side each time the sending moves on. */
export const LISTENBRAINZ_EVENT = "listenbrainz";

/** « 3 écoutes en attente, 128 envoyées, 1 refusée par ListenBrainz. » */
export function sendingLine({ waiting, sent, refused }: Sending): string {
  const parts = [
    { n: waiting, one: "en attente", many: "en attente" },
    { n: sent, one: "envoyée", many: "envoyées" },
    { n: refused, one: "refusée par ListenBrainz", many: "refusées par ListenBrainz" },
  ].filter(({ n }) => n > 0);
  if (parts.length === 0) return "Aucune écoute envoyée pour le moment.";
  // « écoutes » once, with the first.
  const said = parts.map(({ n, one, many }, i) =>
    i === 0 ? count(n, `écoute ${one}`, `écoutes ${many}`) : count(n, one, many),
  );
  return `${said.join(", ")}.`;
}

/** What went wrong, and what happens next. */
export function problemLine(problem: SendingProblem): string {
  switch (problem.kind) {
    case "later":
      return (
        `${netErrorText(problem.error, "ListenBrainz")} Les écoutes attendent ici, et Kanade ` +
        "réessaiera aussi tout seul."
      );
    case "token_refused":
      return (
        "ListenBrainz n'accepte plus le jeton : il a peut-être été renouvelé sur le site. " +
        "Donne le nouveau ; les écoutes attendent ici."
      );
    case "token_gone":
      return (
        "Le gestionnaire d'identifiants de Windows ne donne plus le jeton : donne-le de " +
        "nouveau ; les écoutes attendent ici."
      );
  }
}

export interface ListenBrainzApi {
  /** null until the first answer. */
  state: Sending | null;
  failure: string | null;
  /** An answer is awaited. */
  busy: boolean;
  /** Whether the account of `token` is now connected. */
  connect: (token: string) => Promise<boolean>;
  control: (control: SendingControl) => Promise<boolean>;
}

/** The sending, followed as it moves on. */
export function useListenBrainz(): ListenBrainzApi {
  const [state, setState] = useState<Sending | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** How many states were told: an answer asked for before one is older. */
  const told = useRef(0);

  const ask = useCallback(async (command: string, args?: Record<string, unknown>) => {
    const before = told.current;
    setFailure(null);
    try {
      const next = await invoke<Sending>(command, args);
      if (told.current === before) setState(next);
      return true;
    } catch (e) {
      setFailure(errorText(e));
      return false;
    }
  }, []);

  // Listened to first: what moves on before the answer is not lost.
  useTauriEvents(
    useCallback(
      () => [
        listen<Sending>(LISTENBRAINZ_EVENT, ({ payload }) => {
          told.current += 1;
          setState(payload);
        }),
      ],
      [],
    ),
  );
  useEffect(() => {
    void ask("listenbrainz_get");
  }, [ask]);

  const act = useCallback(
    async (command: string, args: Record<string, unknown>) => {
      setBusy(true);
      const done = await ask(command, args);
      setBusy(false);
      return done;
    },
    [ask],
  );

  return {
    state,
    failure,
    busy,
    connect: (token) => act("listenbrainz_connect", { token }),
    control: (control) => act("listenbrainz_control", { control: { do: control } }),
  };
}
