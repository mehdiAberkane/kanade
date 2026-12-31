import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { flushSync } from "react-dom";
import { findRow, JUMP_KEY } from "../lib/jump";
import { LIST_KEY } from "../lib/navigation";
import { searchText } from "../lib/search";

interface Props {
  /** What is gone to: « Aller au titre ». */
  label: string;
  /** How many rows the list has. */
  count: number;
  /** The row the keyboard is on; -1 for none. */
  at: number;
  /** Whether this row starts with what was typed (lib/jump.ts). */
  starts: (index: number, wanted: string) => boolean;
  /** The row's name, said to a screen reader once found. */
  nameOf: (index: number) => string;
  /** The row found: the list puts the keyboard on it, and shows it. */
  onJump: (index: number) => void;
  /** The list, which takes the keyboard back. */
  list: RefObject<HTMLElement | null>;
}

/**
 * Type to jump (KAN-115), over the bottom of a list: « / » opens it, each
 * letter goes to the first row that starts with what is typed, ↓ and ↑ to
 * the next and the one before. Enter or Escape closes it, on the row found.
 */
export function JumpTo({ label, count, at, starts, nameOf, onJump, list }: Props) {
  /** What is typed, and the name found: null when nothing starts so; closed, null. */
  const [box, setBox] = useState<{ typed: string; found: string | null } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const listed = count > 0;

  useEffect(() => {
    if (!listed) return;
    const onAsked = () => {
      // At once, the field focused before « / » is done with: the letter
      // typed right after it would go to the player.
      flushSync(() => {
        setBox({ typed: "", found: "" });
      });
      field.current?.focus();
    };
    window.addEventListener(JUMP_KEY, onAsked);
    return () => {
      window.removeEventListener(JUMP_KEY, onAsked);
    };
  }, [listed]);

  // From the search field (KAN-173): on the row the keyboard was on, else the
  // first. At every render, for the rows and the place of the list as it is.
  useEffect(() => {
    if (!listed) return;
    const onAsked = (event: Event) => {
      event.preventDefault();
      if (at < 0) onJump(0);
      list.current?.focus();
    };
    window.addEventListener(LIST_KEY, onAsked);
    return () => {
      window.removeEventListener(LIST_KEY, onAsked);
    };
  });

  if (box === null) return null;

  function look(typed: string, from: number, step: 1 | -1) {
    const wanted = searchText(typed);
    // Nothing typed, or only punctuation: the list stays where it is.
    if (wanted === "") {
      setBox({ typed, found: "" });
      return;
    }
    const index = findRow(count, (i) => starts(i, wanted), from, step);
    if (index >= 0) onJump(index);
    setBox({ typed, found: index >= 0 ? nameOf(index) : null });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>, typed: string) {
    const step = ({ ArrowDown: 1, ArrowUp: -1 } as const)[event.key];
    if (step !== undefined) {
      event.preventDefault();
      look(typed, at + step, step);
    } else if (event.key === "Enter" || event.key === "Escape") {
      // Handled: not a step back of the page too (an artist's).
      event.preventDefault();
      setBox(null);
      list.current?.focus();
    }
  }

  return (
    <div className="jump-to">
      <label>
        {label}
        <input
          ref={field}
          value={box.typed}
          placeholder="Premières lettres"
          maxLength={100}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={box.found === null}
          onChange={(event) => {
            look(event.target.value, 0, 1);
          }}
          onKeyDown={(event) => {
            onKeyDown(event, box.typed);
          }}
          // A click elsewhere: what is clicked keeps the keyboard.
          onBlur={() => {
            setBox(null);
          }}
        />
      </label>
      <span role="status" className={box.found === null ? "status-error" : "sr-only"}>
        {box.found ?? "Rien ne commence ainsi"}
      </span>
    </div>
  );
}
