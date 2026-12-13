// The fake sending of the listens to ListenBrainz (KAN-95), for the browser
// preview and the component tests. Any token connects the account « melomane »,
// but for « faux », refused. What waits is sent a moment later.
// ?listenbrainz=connected starts connected, ?listenbrainz=offline without an
// answer (the listens wait, the account does not connect),
// ?listenbrainz=refused with a token no longer taken.
import { emit } from "@tauri-apps/api/event";
import type { InvokeArgs } from "@tauri-apps/api/core";
import type { LibraryError } from "../lib/libraries";
import {
  LISTENBRAINZ_EVENT,
  type Sending,
  type SendingControl,
  type SendingProblem,
} from "../lib/listenbrainz";

export const NOT_MINE = Symbol("not a ListenBrainz command");

export type ListenBrainzScenario = "none" | "connected" | "offline" | "refused";

export function listenBrainzScenario(search: string): ListenBrainzScenario {
  const value = new URLSearchParams(search).get("listenbrainz");
  return value === "connected" || value === "offline" || value === "refused" ? value : "none";
}

/** The account every token but this one is of. */
const USER = "melomane";
export const REFUSED_TOKEN = "faux";

function refuse(error: LibraryError): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return Promise.reject(error);
}

const OFFLINE: SendingProblem = { kind: "later", error: { kind: "offline" } };

export function createMockListenBrainz(
  /** How many listens the fake history has. */
  listens: () => number,
  /** How long a request takes. */
  stepMs: number,
  scenario: ListenBrainzScenario = "none",
) {
  const connected = scenario !== "none";
  let user = connected ? USER : null;
  let on = connected;
  // As if a few had gone, or waited, before.
  let waiting = scenario === "offline" || scenario === "refused" ? 3 : 0;
  let sent = connected ? 128 : 0;
  /** Those the user asked to send, on top of `waiting` and `sent`. */
  let asked = waiting + sent;
  let problem: SendingProblem | null =
    scenario === "offline" ? OFFLINE : scenario === "refused" ? { kind: "token_refused" } : null;

  const state = (): Sending => ({
    user,
    on,
    waiting,
    sent,
    refused: 0,
    history: Math.max(0, listens() - asked),
    problem,
  });
  const told = () => void emit(LISTENBRAINZ_EVENT, state());

  /** What waits goes, a request later. */
  function send() {
    setTimeout(() => {
      if (!on || waiting === 0 || problem?.kind === "token_refused") return;
      if (scenario === "offline") problem = OFFLINE;
      else {
        sent += waiting;
        waiting = 0;
        problem = null;
      }
      told();
    }, stepMs);
  }

  async function connect(token: string): Promise<Sending> {
    await new Promise((resolve) => setTimeout(resolve, stepMs));
    if (token.trim() === REFUSED_TOKEN) return refuse({ code: "listenbrainz_token" });
    if (scenario === "offline") {
      return refuse({ code: "listenbrainz", error: { kind: "offline" } });
    }
    user = USER;
    on = true;
    problem = null;
    send();
    return state();
  }

  function control(what: SendingControl): Sending {
    switch (what) {
      case "on":
      case "off":
        on = what === "on";
        break;
      case "history": {
        const more = state().history;
        waiting += more;
        asked += more;
        break;
      }
      case "again":
        problem = null;
        break;
      case "disconnect":
        user = null;
        on = false;
        asked -= waiting;
        waiting = 0;
        problem = null;
    }
    send();
    return state();
  }

  return {
    /** The fake player counted a listen: it is to send, or only kept. */
    played: () => {
      if (!on) return;
      waiting += 1;
      asked += 1;
      told();
      send();
    },
    handle(cmd: string, args?: InvokeArgs): unknown {
      switch (cmd) {
        case "listenbrainz_get":
          return state();
        case "listenbrainz_connect":
          return connect((args as { token: string }).token);
        case "listenbrainz_control":
          return control((args as { control: { do: SendingControl } }).control.do);
        default:
          return NOT_MINE;
      }
    },
  };
}
