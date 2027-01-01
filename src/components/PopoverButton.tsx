import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { placeUnder, putMenu } from "../lib/menuPlace";

interface Props {
  className: string;
  /** What the button shows. */
  content: ReactNode;
  /** Its name, when what it shows is not text. */
  name?: string;
  /** What the popover is, for a screen reader. */
  label: string;
  disabled?: boolean;
  /**
   * It is drawn on the window itself, under its button or over it, where there
   * is room (KAN-222): what the button is in would cut it, or hold it under
   * the rest.
   */
  floating?: boolean;
  /** What it holds; `close` once done. */
  children: (close: () => void) => ReactNode;
}

/**
 * A button that opens a small dialog under it. Escape or what it holds
 * closes it, the keyboard back on the button; a click outside closes it too.
 */
export function PopoverButton({
  className,
  content,
  name,
  label,
  disabled,
  floating = false,
  children,
}: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  // Before it is drawn. It is the last of the page: the keyboard goes there.
  useLayoutEffect(() => {
    if (!open || !floating) return;
    const shown = popover.current as HTMLDivElement;
    const put = () => {
      putMenu(shown, (size, view) =>
        placeUnder((button.current as HTMLButtonElement).getBoundingClientRect(), size, view),
      );
    };
    put();
    shown.focus();
    window.addEventListener("resize", put);
    return () => {
      window.removeEventListener("resize", put);
    };
  }, [open, floating]);

  useEffect(() => {
    if (!open) return;
    const within = (event: Event, what: string) => (event.target as Element).closest(what) !== null;
    // A menu opened from what it holds is drawn on the page, out of it.
    const inMenu = (event: Event) => within(event, ".track-menu");
    // In capture, the key marked handled: the page under it does not go back.
    const onKey = (event: KeyboardEvent) => {
      // What closes itself first: a name asked in it (KAN-185).
      if (event.key !== "Escape" || inMenu(event) || within(event, "[data-escape]")) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    const outside = (event: MouseEvent) => {
      const inside = [box, popover].some(({ current }) => current?.contains(event.target as Node));
      if (!inside && !inMenu(event)) setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", outside);
    };
  }, [open]);

  const held = open && (
    <div
      ref={popover}
      className={floating ? "chooser-popover floating" : "chooser-popover"}
      role="dialog"
      aria-label={label}
      tabIndex={floating ? -1 : undefined}
    >
      {children(close)}
    </div>
  );
  return (
    <span className="popover-button" ref={box}>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={name}
        title={name}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(!open);
        }}
      >
        {content}
      </button>
      {held && floating ? createPortal(held, document.body) : held}
    </span>
  );
}
