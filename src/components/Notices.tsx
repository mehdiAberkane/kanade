// The notices (KAN-176), one above the other over the player's bar: what
// runs in the background, then what was just done, the newest nearest the
// bar. They take no focus. A passing one leaves by itself, but not while the
// mouse or the keyboard is on them, nor while Kanade is behind another
// window: it waits to be read.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { messageOf } from "../lib/libraries";
import { useNavigation, type Navigation } from "../lib/navigation";
import { dismiss, NOTICE_MS, say, useNotices, type NoticeAction, type Shown } from "../lib/notices";
import { useStage } from "../lib/stage";
import { takeBack } from "../lib/undo";
import { Icon } from "./Icon";
import { SettingsLinks } from "./SettingsLinks";

/** Lines of a notice shown; past them, only their count. */
const LINES = 4;

export function Notices() {
  const notices = useNotices();
  const { go } = useNavigation();
  const { leave } = useStage();
  const zone = useRef<HTMLDivElement>(null);
  const held = useHeld(zone, notices);
  return (
    <div ref={zone} className="toasts">
      {notices.map((notice) => (
        <Toast
          key={notice.id}
          notice={notice}
          held={held}
          go={(place) => {
            // From the Scène too: the page comes back first.
            leave(() => {
              go(place);
            });
          }}
        />
      ))}
    </div>
  );
}

/** Whether the time of the notices is stopped. */
function useHeld(zone: React.RefObject<HTMLDivElement | null>, notices: Shown[]): boolean {
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const [away, setAway] = useState(false);
  /** What had the keyboard before a button of theirs took it. */
  const from = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const box = zone.current as HTMLDivElement;
    const enter = () => {
      setOver(true);
    };
    const leave = () => {
      setOver(false);
    };
    const focusIn = (event: FocusEvent) => {
      const before = event.relatedTarget as HTMLElement | null;
      if (!before || !box.contains(before)) from.current = before;
      setFocused(true);
    };
    const focusOut = (event: FocusEvent) => {
      if (!box.contains(event.relatedTarget as Node | null)) setFocused(false);
    };
    const blur = () => {
      setAway(true);
    };
    const back = () => {
      setAway(false);
    };
    box.addEventListener("mouseenter", enter);
    box.addEventListener("mouseleave", leave);
    box.addEventListener("focusin", focusIn);
    box.addEventListener("focusout", focusOut);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", back);
    return () => {
      box.removeEventListener("mouseenter", enter);
      box.removeEventListener("mouseleave", leave);
      box.removeEventListener("focusin", focusIn);
      box.removeEventListener("focusout", focusOut);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", back);
    };
  }, [zone]);

  // The one that had the keyboard left with it: back where it was, so that
  // the keys of a list go on working after « Annuler ». Nothing left: the
  // mouse is over none either.
  useLayoutEffect(() => {
    if (focused && !zone.current?.contains(document.activeElement)) {
      setFocused(false);
      if (document.activeElement === document.body && from.current?.isConnected) {
        from.current.focus({ preventScroll: true });
      }
    }
    if (notices.length === 0) setOver(false);
  }, [zone, notices, focused]);

  return over || focused || away;
}

function Toast({ notice, held, go }: { notice: Shown; held: boolean; go: Navigation["go"] }) {
  const { id, key, error = false, action, gesture, stays, onClose } = notice;
  const [busy, setBusy] = useState(false);
  const leave = useCallback(() => {
    dismiss(id);
  }, [id]);
  useTime(stays || held || busy ? null : leave);
  const close = stays ? onClose : leave;

  /** Does what the button says; a passing notice then leaves. */
  async function act({ run }: NoticeAction) {
    try {
      const doing = run(go);
      if (doing instanceof Promise) {
        setBusy(true);
        await doing;
        setBusy(false);
      }
    } catch (e) {
      setBusy(false);
      say({ key, text: messageOf(e), error: true });
    }
    if (!stays) leave();
  }

  const lines = [notice.text].flat();
  const more = lines.length > LINES ? lines.length - LINES + 1 : 0;
  return (
    <div className={error ? "toast toast-error" : "toast"}>
      {/* Read out alone, without its buttons. */}
      <div className="toast-text" role={error ? "alert" : "status"}>
        {/* Two lines may be the same: their place tells them apart. */}
        {lines.slice(0, lines.length - more).map((line, at) => (
          <p key={at}>
            <SettingsLinks>{line}</SettingsLinks>
          </p>
        ))}
        {more > 0 && <p>Et {more} autres.</p>}
      </div>
      {action && (
        <button
          type="button"
          className={action.primary ? "btn btn-primary" : "btn"}
          disabled={busy || action.disabled}
          onClick={() => void act(action)}
        >
          {action.label}
        </button>
      )}
      {gesture && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void act({ label: "Annuler", run: () => takeBack(gesture) })}
        >
          Annuler
        </button>
      )}
      {close && (
        <button
          type="button"
          className="toast-close"
          aria-label="Fermer l'avis"
          title="Fermer"
          onClick={close}
        >
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}

/** Calls `end` once `NOTICE_MS` went by; null stops the time, which then goes on. */
function useTime(end: (() => void) | null) {
  const left = useRef(NOTICE_MS);
  useEffect(() => {
    if (!end) return;
    const since = Date.now();
    const timer = window.setTimeout(end, left.current);
    return () => {
      window.clearTimeout(timer);
      left.current = Math.max(0, left.current - (Date.now() - since));
    };
  }, [end]);
}
