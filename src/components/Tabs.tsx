import type { ReactNode } from "react";
import { isCtrlArrow } from "../lib/combos";

interface TabsProps<T extends string> {
  /** What the ids of the tabs start with: one name for each list of tabs. */
  name: string;
  label: string;
  tabs: readonly { id: T; label: string }[];
  current: T;
  onChoose: (tab: T) => void;
  className?: string;
}

/** The tabs of a page: ← and → go from one to the other. TabPanel is under them. */
export function Tabs<T extends string>(props: TabsProps<T>) {
  const { name, tabs, current, onChoose, className } = props;
  return (
    <div
      className={className ? `view-tabs ${className}` : "view-tabs"}
      role="tablist"
      aria-label={props.label}
    >
      {tabs.map((tab, at) => (
        <button
          key={tab.id}
          id={`${name}-tab-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={tab.id === current}
          aria-controls={`${name}-panel`}
          tabIndex={tab.id === current ? 0 : -1}
          onClick={() => {
            onChoose(tab.id);
          }}
          onKeyDown={(event) => {
            const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
            if (step === undefined || isCtrlArrow(event)) return;
            event.preventDefault();
            const next = tabs[(at + step + tabs.length) % tabs.length].id;
            onChoose(next);
            document.getElementById(`${name}-tab-${next}`)?.focus();
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/** What the tab chosen shows; or, `alone`, a page opened from it that has taken their place. */
export function TabPanel(props: {
  name: string;
  tab: string;
  className?: string;
  alone?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id={`${props.name}-panel`}
      className={props.className}
      role={props.alone ? undefined : "tabpanel"}
      aria-labelledby={props.alone ? undefined : `${props.name}-tab-${props.tab}`}
    >
      {props.children}
    </div>
  );
}
