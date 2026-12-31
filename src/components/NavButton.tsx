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
  children: string;
}) {
  const { active } = props;
  const count = props.count ?? 0;
  return (
    <button
      className={`nav-btn${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={props.onSelect}
    >
      {props.icon && <Icon name={props.icon} />}
      {props.icon ? <span>{props.children}</span> : props.children}
      {props.playing && <PlayingMark playing={props.playing === "playing"} />}
      {count > 0 && <span className="nav-count">{formatNumber(count)}</span>}
    </button>
  );
}
