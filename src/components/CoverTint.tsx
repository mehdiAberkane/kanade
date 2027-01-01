import { useEffect, useLayoutEffect, useState } from "react";
import { coverColour, tintOf } from "../lib/coverTint";
import { useCover } from "../lib/covers";
import { useAppearance } from "../lib/useAppearance";

interface Props {
  /** What takes the colour: the page, or the column of the track playing. */
  place: "page" | "now";
  /** The track whose cover it is, as its picture asks for it (useCover). */
  id: number;
  version?: number;
}

/**
 * The colour of a cover on the page or on the « En cours » column (KAN-221),
 * while this is there: nothing of its own to see. Off unless Apparence asks
 * for it, and in high contrast.
 */
export function CoverTint(props: Props) {
  const { appearance } = useAppearance();
  return appearance.coverTint && !appearance.highContrast && <Tint {...props} />;
}

function Tint({ place, id, version = 0 }: Props) {
  const { appearance, theme } = useAppearance();
  const url = useCover(id, version, "large");
  const [colour, setColour] = useState<string | null>(null);

  // From one track to the next, the last colour stays until the new one is
  // known: the one fades into the other.
  useEffect(() => {
    if (url === undefined) return;
    let live = true;
    void (url === null ? Promise.resolve(null) : coverColour(url)).then((found) => {
      if (live) setColour(found);
    });
    return () => {
      live = false;
    };
  }, [url]);

  const name = `--${place}-tint`;
  useLayoutEffect(() => {
    const { style } = document.documentElement;
    if (colour === null) style.removeProperty(name);
    else style.setProperty(name, tintOf(colour, appearance, theme));
  }, [name, colour, appearance, theme]);
  useLayoutEffect(
    () => () => {
      document.documentElement.style.removeProperty(name);
    },
    [name],
  );
  return null;
}
