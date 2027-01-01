import { useEffect, useRef, useState } from "react";

/** A slider moved sends its value once it stops this long. */
const SEND_AFTER_MS = 150;

/**
 * A setting of the built-in player (KAN-63, KAN-92), as its page shows it:
 * what the user just chose until the player says it back, else what the
 * player says. A change is sent once nothing changed for a moment (a slider
 * moves by many steps), and what was not sent yet is sent when the page
 * closes. `send` must stay the same function.
 */
export function usePlayerSetting<T, Said extends T | undefined>(
  said: Said,
  send: (value: T) => void,
  same: (a: T, b: T) => boolean,
): [T | Said, (next: T) => void] {
  const [draft, setDraft] = useState<T | null>(null);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; value: T } | null>(null);
  // Said back: the player's word from now on, even once changed elsewhere.
  if (draft !== null && said !== undefined && same(draft, said)) setDraft(null);
  const shown = draft ?? said;

  // Leaving the page: what was not sent yet is sent.
  useEffect(
    () => () => {
      if (pending.current) {
        clearTimeout(pending.current.timer);
        send(pending.current.value);
      }
    },
    [send],
  );

  function change(next: T) {
    setDraft(next);
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = {
      value: next,
      timer: setTimeout(() => {
        pending.current = null;
        send(next);
      }, SEND_AFTER_MS),
    };
  }

  return [shown, change];
}

/** The time now, again every second while `ticking`: for a countdown. */
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [ticking]);
  return now;
}
