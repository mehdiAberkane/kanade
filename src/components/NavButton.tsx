import { formatNumber } from "../lib/libraries";
import { Icon, type IconName } from "./Icon";
import { PlayingMark } from "./PlayingMark";

/** The button of a page, in the bar, the column or the wall's menu. */
export function NavButton(props: {
  /** The page shown is this one. */
  active: boolean;
  icon?: IconName;
  /** A number said beside the name: the favourites'. Not shown at 0. */
  count?: number | null;
  /** The player's queue comes from the page's list: the favourites (KAN-96). */
  playing?: "playing" | "paused" | null;
  onSelect: () => void;
  /** Its picture alone, its name said under the mouse: a window with little room (KAN-192). */
  bare?: boolean;
  children: string;
}) {
  const { active, children: name } = props;
  const count = props.count ?? 0;
  if (props.bare && props.icon)
    return (
      <button
        className={`nav-btn nav-bare${active ? " active" : ""}`}
        aria-label={name}
        aria-current={active ? "page" : undefined}
        title={count > 0 ? `${name} (${formatNumber(count)})` : name}
        onClick={props.onSelect}
      >
        <Icon name={props.icon} />
        {props.playing && <PlayingMark playing={props.playing === "playing"} />}
      </button>
    );
  return (
    <button
      className={`nav-btn${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={props.onSelect}
    >
      {props.icon && <Icon name={props.icon} />}
      {props.icon ? <span>{name}</span> : name}
      {props.playing && <PlayingMark playing={props.playing === "playing"} />}
      {count > 0 && <span className="nav-count">{formatNumber(count)}</span>}
    </button>
  );
}
