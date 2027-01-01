import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { comboOf, comboText, refusal, type Combo } from "../lib/combos";
import {
  actionOf,
  changedIn,
  doesOf,
  giveKey,
  KEY_SETS,
  MOST_KEYS,
  setIn,
  SETS,
  shortcutsOf,
  takeKey,
  type ActionId,
  type KeyMap,
  type KeySet,
} from "../lib/keys";
import { count, errorText } from "../lib/libraries";
import { say } from "../lib/notices";
import { did, type Gesture } from "../lib/undo";
import { setKeys, useKeys } from "../lib/useKeys";
import { Radios } from "./Choices";
import { Icon } from "./Icon";

/** The key being changed; `old` null for one more. */
interface Asked {
  id: ActionId;
  old: Combo | null;
}

/** What a button of the table is: a key of an action, or its « + ». */
const spotOf = ({ id, old }: Asked) => (old === null ? id : `${id} ${old}`);

/**
 * The keys of the window, each one a button: pressed, it waits for the key to
 * put in its place (KAN-216). A key that is another action's is said so, and
 * taken from it only when asked. Two ready-made sets; they answer at once,
 * here, on the Scène and in the mini player.
 */
export function OwnKeys() {
  const { map } = useKeys();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [error, setError] = useState<string | null>(null);
  const table = useRef<HTMLTableElement>(null);
  /** Where the keyboard goes back once a key is changed. */
  const back = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (back.current === null) return;
    table.current?.querySelector<HTMLElement>(`[data-spot="${back.current}"]`)?.focus();
    back.current = null;
  });

  async function change(next: KeyMap): Promise<boolean> {
    setError(null);
    try {
      await setKeys(next);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }

  function done(next: KeyMap | null, spot: Asked) {
    back.current = spotOf(spot);
    setAsked(null);
    if (next) void change(next);
  }

  const set = setIn(map);
  const changed = Object.keys(changedIn(map)).length;

  async function choose(id: KeySet) {
    setAsked(null);
    const saved = await change(SETS[id]);
    // Another set lost none of the user's own keys.
    if (!saved || set !== null) return;
    const [{ label }] = KEY_SETS.filter((s) => s.id === id);
    const gesture: Gesture = {
      kind: "keys",
      done: `Touches du jeu « ${label} ».`,
      undone: "Tes touches sont revenues.",
      undo: () => setKeys(map),
      redo: () => setKeys(SETS[id]),
    };
    did(gesture);
    say({ text: gesture.done, gesture });
  }

  return (
    <>
      <Radios<KeySet | "own">
        name="key-set"
        label="Jeu de touches"
        options={KEY_SETS}
        value={set ?? "own"}
        onChange={(id) => void choose(id as KeySet)}
      />
      <p className="keys-set">
        <button
          type="button"
          className="btn btn-small"
          disabled={set === "winamp"}
          onClick={() => void choose("winamp")}
        >
          Remettre les touches d'origine
        </button>
        {set === null && (
          <span className="hint">
            {count(changed, "action a ses propres touches", "actions ont leurs propres touches")}.
          </span>
        )}
      </p>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
      <table className="shortcut-table own-keys" aria-label="Raccourcis de la fenêtre" ref={table}>
        <tbody>
          {shortcutsOf(map).map(({ id, does, combos }) => {
            const ask = (old: Combo | null) => (
              <KeyField
                key={old ?? "+"}
                asked={{ id, old }}
                map={map}
                onDone={done}
                onLeave={() => {
                  setAsked(null);
                }}
              />
            );
            const asking = asked?.id === id;
            return (
              <tr key={id}>
                <th scope="row">{does}</th>
                <td>
                  <div className="key-list">
                    {combos.map((combo) =>
                      asking && asked.old === combo ? (
                        ask(combo)
                      ) : (
                        <button
                          key={combo}
                          type="button"
                          className="btn btn-small key-button"
                          data-spot={spotOf({ id, old: combo })}
                          aria-label={`${comboText(combo)} : changer cette touche (${does})`}
                          title="Changer ou retirer cette touche"
                          onClick={() => {
                            setAsked({ id, old: combo });
                          }}
                        >
                          {comboText(combo)}
                        </button>
                      ),
                    )}
                    {asking
                      ? asked.old === null && ask(null)
                      : combos.length < MOST_KEYS && (
                          <button
                            type="button"
                            className="btn btn-small btn-quiet key-more"
                            data-spot={spotOf({ id, old: null })}
                            aria-label={`Ajouter une touche (${does})`}
                            title="Ajouter une touche"
                            onClick={() => {
                              setAsked({ id, old: null });
                            }}
                          >
                            <Icon name="plus" size={16} />
                          </button>
                        )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

/**
 * Waits for a key. Échap gives up, Tab goes on to its buttons; a key that
 * cannot be given, or is another action's, is said so and nothing is changed.
 */
function KeyField({
  asked,
  map,
  onDone,
  onLeave,
}: {
  asked: Asked;
  map: KeyMap;
  /** The keys once changed, null when they are not; what the keyboard goes to. */
  onDone: (next: KeyMap | null, spot: Asked) => void;
  onLeave: () => void;
}) {
  const { id, old } = asked;
  const field = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState<string | null>(null);
  /** A key pressed that is another action's. */
  const [taken, setTaken] = useState<Combo | null>(null);

  useEffect(() => {
    field.current?.focus();
  }, []);

  const give = (combo: Combo) => {
    onDone(giveKey(map, id, combo, old), { id, old: combo });
  };

  function onKeyDown(event: KeyboardEvent) {
    // None of them is the window's, whatever it does there.
    event.stopPropagation();
    if (event.key === "Tab") return;
    event.preventDefault();
    if (event.key === "Escape") {
      onDone(null, asked);
      return;
    }
    const why = refusal(event.nativeEvent);
    const combo = comboOf(event.nativeEvent);
    setTaken(null);
    setSaid(why);
    if (why !== null || combo === null) return;
    const owner = actionOf(map, combo);
    if (owner === null || owner === id) {
      give(combo);
      return;
    }
    setTaken(combo);
    setSaid(`« ${comboText(combo)} » sert déjà : ${doesOf(owner)}.`);
  }

  return (
    // eslint-disable-next-line jsx-a11y-x/no-static-element-interactions -- no key nor click of its own: what it holds loses the focus
    <div
      className="key-field"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onLeave();
      }}
    >
      <input
        ref={field}
        readOnly
        aria-label={`Nouvelle touche : ${doesOf(id)}`}
        placeholder="Appuie sur une touche"
        value={taken === null ? "" : comboText(taken)}
        onKeyDown={onKeyDown}
      />
      {taken !== null && (
        <button
          type="button"
          className="btn btn-small"
          onClick={() => {
            give(taken);
          }}
        >
          La prendre
        </button>
      )}
      {old !== null && (
        <button
          type="button"
          className="btn btn-small btn-danger"
          onClick={() => {
            onDone(takeKey(map, id, old), { id, old: null });
          }}
        >
          Retirer
        </button>
      )}
      <button
        type="button"
        className="btn btn-small btn-quiet"
        onClick={() => {
          onDone(null, asked);
        }}
      >
        Annuler
      </button>
      <p className="hint" role="status">
        {said}
      </p>
    </div>
  );
}
