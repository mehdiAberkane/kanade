import { Fragment } from "react";
import { foundIn } from "../lib/search";

/** A text, the words searched marked in it (KAN-173). */
export function Marked({ text, words }: { text: string; words: string[] }) {
  const ranges = foundIn(text, words);
  if (ranges.length === 0) return text;
  return (
    <>
      {ranges.map(([from, to], i) => (
        <Fragment key={from}>
          {text.slice(i === 0 ? 0 : ranges[i - 1][1], from)}
          <mark>{text.slice(from, to)}</mark>
        </Fragment>
      ))}
      {text.slice(ranges[ranges.length - 1][1])}
    </>
  );
}
