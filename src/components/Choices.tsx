// What Réglages › Apparence is made of: a block of settings, a box to tick, a
// choice among a few, a part that opens under its name.
import type { ReactNode } from "react";
import { Icon } from "./Icon";

/** A block of settings; none can be changed until they are read. */
export function Section(props: { title: string; disabled: boolean; children: ReactNode }) {
  return (
    <fieldset className="card settings-section" disabled={props.disabled}>
      <legend>
        <h3>{props.title}</h3>
      </legend>
      {props.children}
    </fieldset>
  );
}

export function Check(props: {
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  children: string;
}) {
  return (
    <label className="settings-row">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => {
          props.onChange(event.target.checked);
        }}
      />
      {props.children}
    </label>
  );
}

interface Option<T> {
  id: T;
  label: string;
  /** What it is, beside its name: the choices are then one under the other. */
  detail?: string;
  /** For a font: its name is written in it. */
  family?: string;
}

/** One of a few, all in view. */
export function Radios<T extends string | number>(props: {
  name: string;
  label: string;
  options: readonly Option<T>[];
  value: T;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const detailed = props.options.some((option) => option.detail);
  return (
    <div
      className={detailed ? "font-list" : "choice-row"}
      role="radiogroup"
      aria-label={props.label}
    >
      {props.options.map((option) => (
        <label key={option.id} className={detailed ? "choice font-choice" : "choice"}>
          <input
            type="radio"
            name={props.name}
            checked={props.value === option.id}
            disabled={props.disabled}
            onChange={() => {
              props.onChange(option.id);
            }}
          />
          <span style={{ fontFamily: option.family }}>{option.label}</span>
          {option.detail && <span className="hint">{option.detail}</span>}
        </label>
      ))}
    </div>
  );
}

/**
 * A part closed under its name, with what is chosen in it: read without
 * opening it.
 */
export function Fold(props: {
  id: string;
  title: string;
  value: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { id, open } = props;
  return (
    <div className="fold">
      <h4>
        <button
          type="button"
          className="fold-head"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={props.onToggle}
        >
          <span>{props.title}</span> <span className="fold-value">{props.value}</span>
          <Icon name={open ? "up" : "down"} />
        </button>
      </h4>
      {open && (
        <div id={id} className="fold-body">
          {props.children}
        </div>
      )}
    </div>
  );
}
