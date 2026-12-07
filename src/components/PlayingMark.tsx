// The mark of what the built-in player plays (KAN-96): a speaker beside the
// track it has, in the lists, and beside the list its queue comes from, in
// the columns. Said to a screen reader too; dimmer while it is paused.
import { Icon } from "./Icon";

export function PlayingMark({ playing }: { playing: boolean }) {
  const text = playing ? "En lecture" : "En pause";
  return (
    <span className={`playing-mark${playing ? "" : " paused"}`} title={text}>
      <Icon name="volume" size={14} />
      <span className="sr-only">{text}</span>
    </span>
  );
}
