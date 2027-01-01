import { useRef, useState, type ReactNode, type RefObject } from "react";
import { useGiveBack } from "../lib/useGiveBack";
import { Menu, MenuGroups, type MenuGroup } from "./Menu";

interface MenuProps {
  /** What the menu is, for a screen reader. */
  label: string;
  groups: MenuGroup[];
}

/**
 * A button that opens a menu under it (KAN-170): the same as those of a
 * right click, with their keys. Pressed again, it closes it; closed, the
 * button has the keyboard back.
 */
export function MenuButton({
  className,
  title,
  name,
  disabled,
  children,
  ...menu
}: MenuProps & {
  className: string;
  title?: string;
  /** Its name, when what it shows is not text. */
  name?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        title={title ?? name}
        aria-label={name}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {children}
      </button>
      {open && (
        <UnderButton
          {...menu}
          from={button}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function UnderButton({
  from,
  label,
  groups,
  onClose,
}: MenuProps & { from: RefObject<HTMLElement | null>; onClose: () => void }) {
  const close = useGiveBack(onClose);
  return (
    <Menu from={from} label={label} onClose={close}>
      <MenuGroups groups={groups} />
    </Menu>
  );
}
