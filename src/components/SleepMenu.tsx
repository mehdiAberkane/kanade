import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { isSleep, SLEEP_CHOICES, sleepText, type Control, type Sleeping } from "../lib/audio";
import { placeMenu } from "../lib/menuPlace";
import { useNow } from "../lib/usePlayerSetting";
import { Icon } from "./Icon";

const ITEMS = "[role=menuitem], [role=menuitemradio]";
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

/**
 * The sleep timer of the player's bar (KAN-92): a button that opens its
 * choices (minutes, the end of the track, of the album, of the queue).
 */
export function SleepMenu({
  sleep,
  control,
  floating = false,
}: {
  sleep: Sleeping | null;
  control: (sent: Control) => void;
  /**
   * Its choices are drawn on the window itself, where there is room under or
   * over the button: a block (KAN-157) would cut them at its edges.
   */
  floating?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // Before the focus goes to it: the page scrolls to nothing.
  useLayoutEffect(() => {
    if (!open || !floating || !menu.current || !button.current) return;
    const { left, bottom } = button.current.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height, style } = menu.current;
    const view = { width: window.innerWidth, height: window.innerHeight };
    const at = placeMenu(left, bottom, { width, height }, view);
    style.left = `${String(at.left)}px`;
    style.top = `${String(at.top)}px`;
    style.maxHeight = `${String(at.maxHeight)}px`;
  }, [open, floating]);

  useEffect(() => {
    if (!open) return;
    // Opened: on the timer set, else the first choice.
    const items = menu.current?.querySelectorAll<HTMLElement>(ITEMS);
    const checked = menu.current?.querySelector<HTMLElement>("[aria-checked=true]");
    (checked ?? items?.[0])?.focus();
    const outside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("mousedown", outside);
    };
  }, [open]);

  function choose(sent: Control) {
    control(sent);
    setOpen(false);
    button.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape" || event.key === "Tab") {
      // The menu only: neither the page behind nor the player's keys.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    } else if (event.key in STEPS) {
      event.preventDefault();
      items[(at + STEPS[event.key] + items.length) % items.length].focus();
    }
  }

  const choices = open && (
    <div
      ref={menu}
      className={floating ? "sleep-choices floating" : "sleep-choices"}
      role="menu"
      tabIndex={-1}
      aria-label="Arrêter la lecture"
      onKeyDown={onKeyDown}
    >
      {SLEEP_CHOICES.map((choice) => (
        <button
          key={choice.label}
          type="button"
          role="menuitemradio"
          className="menu-entry"
          aria-checked={isSleep(sleep, choice.sleep)}
          tabIndex={-1}
          onClick={() => {
            choose({ action: "sleep", sleep: choice.sleep });
          }}
        >
          {choice.label}
          {isSleep(sleep, choice.sleep) && <Icon name="check" size={16} />}
        </button>
      ))}
      {sleep && (
        <button
          type="button"
          role="menuitem"
          className="menu-entry"
          tabIndex={-1}
          onClick={() => {
            choose({ action: "sleep", sleep: null });
          }}
        >
          Désactiver la minuterie
        </button>
      )}
    </div>
  );
  return (
    <div className="sleep-menu">
      <button
        ref={button}
        type="button"
        className={`now-btn${sleep ? " now-on" : ""}`}
        aria-label="Minuterie de mise en veille"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Minuterie de mise en veille"
        onClick={() => {
          setOpen(!open);
        }}
      >
        <Icon name="sleep" />
      </button>
      {choices && floating ? createPortal(choices, document.body) : choices}
    </div>
  );
}

/**
 * What is left of the sleep timer set (KAN-92), « Arrêt dans 12:04 »,
 * counted down every second: clicked, it turns the timer off.
 */
export function SleepLeft({
  sleep,
  control,
}: {
  sleep: Sleeping;
  control: (sent: Control) => void;
}) {
  const now = useNow(sleep.kind === "minutes");
  return (
    <button
      type="button"
      className="chip now-stop-after"
      title="Désactiver la minuterie"
      onClick={() => {
        control({ action: "sleep", sleep: null });
      }}
    >
      {sleepText(sleep, now)}
      <Icon name="close" size={16} />
    </button>
  );
}
