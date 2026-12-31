// The windows of Kanade (KAN-177), all made of these three: `Dialog`, what
// it shows and how it closes; `DialogActions`, its buttons, « Annuler » then
// the action at the right; `Confirm`, a question before what cannot be
// taken back. The rules are in docs/interface.md.
import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "../lib/useDialog";

interface DialogProps {
  title: string;
  /** Its own class, for its width and what it holds. */
  className?: string;
  /** What it shows now: at each change, its first answer takes the focus. */
  step?: string;
  /** Files are being written: it cannot be closed until they are. */
  busy?: boolean;
  role?: "dialog" | "alertdialog";
  describedBy?: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A window over the page. It is drawn on the page itself, out of the
 * columns: a panel of glass would place it from its own corner (KAN-136).
 */
export function Dialog({
  title,
  className = "",
  step,
  busy = false,
  role = "dialog",
  describedBy,
  onClose,
  children,
}: DialogProps) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialog(box, { busy, step, onClose });
  return createPortal(
    <div className="dialog-backdrop">
      <div
        ref={box}
        className={`dialog ${className}`.trim()}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

interface Answer {
  text: string;
  onClick: () => void;
  disabled?: boolean;
}

interface Action {
  text: string;
  /** None: it sends the form it is in. */
  onClick?: () => void;
  disabled?: boolean;
  /** It takes something away: in red, and the focus on « Annuler ». */
  destroys?: boolean;
}

interface ActionsProps {
  /** Leaves everything as it is: « Annuler », « Arrêter ». */
  cancel?: Answer;
  /** What the window is for, or « Fermer » once it is done. */
  action?: Action;
  /** Other buttons, before these. */
  children?: ReactNode;
}

/** The buttons of a window, always in this order. */
export function DialogActions({ cancel, action, children }: ActionsProps) {
  const safe = !action || action.destroys === true;
  return (
    <div className="dialog-actions">
      {children}
      {cancel && (
        <button
          type="button"
          className="btn"
          data-first={safe || undefined}
          disabled={cancel.disabled}
          onClick={cancel.onClick}
        >
          {cancel.text}
        </button>
      )}
      {action && (
        <button
          type={action.onClick ? "button" : "submit"}
          className={action.destroys ? "btn btn-primary btn-danger" : "btn btn-primary"}
          data-first={!safe || undefined}
          disabled={action.disabled}
          onClick={action.onClick}
        >
          {action.text}
        </button>
      )}
    </div>
  );
}

interface ConfirmProps {
  title: string;
  /** The button that does it: its verb, never « OK ». */
  action: string;
  destroys?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** What it does, and what it leaves as it is. */
  children: ReactNode;
}

/** Asks before something is done. */
export function Confirm({
  title,
  action,
  destroys = false,
  onConfirm,
  onCancel,
  children,
}: ConfirmProps) {
  const text = useId();
  return (
    <Dialog
      title={title}
      className="confirm-dialog"
      role="alertdialog"
      describedBy={text}
      onClose={onCancel}
    >
      <div id={text}>{children}</div>
      <DialogActions
        cancel={{ text: "Annuler", onClick: onCancel }}
        action={{ text: action, onClick: onConfirm, destroys }}
      />
    </Dialog>
  );
}
