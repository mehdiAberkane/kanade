import { useEffect, useRef, useState, type ReactNode } from "react";

interface Props {
  className: string;
  /** What the button shows. */
  content: ReactNode;
  /** Its name, when what it shows is not text. */
  name?: string;
  /** What the popover is, for a screen reader. */
  label: string;
  disabled?: boolean;
  /** What it holds; `close` once done. */
  children: (close: () => void) => ReactNode;
}

/**
 * A button that opens a small dialog under it. Escape or what it holds
 * closes it, the keyboard back on the button; a click outside closes it too.
 */
export function PopoverButton({ className, content, name, label, disabled, children }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    // A menu opened from what it holds is drawn on the page, out of it.
    const inMenu = (event: Event) => (event.target as Element).closest(".track-menu") !== null;
    // In capture, the key marked handled: the page under it does not go back.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || inMenu(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    const outside = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node) && !inMenu(event)) setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", outside);
    };
  }, [open]);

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
      {open && (
        <div className="chooser-popover" role="dialog" aria-label={label}>
          {children(close)}
        </div>
      )}
    </span>
  );
}
