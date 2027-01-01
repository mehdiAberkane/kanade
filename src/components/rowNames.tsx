import { Fragment } from "react";
import type { ReactNode } from "react";
import { namesOf } from "../lib/names";
import { Marked } from "./Marked";

/**
 * The artists or the album of a row, each one a way to its page: Ctrl and a
 * click on it (KAN-217, `wayOf` of useTrackRows.ts). Plain texts, called and not
 * mounted: a list draws them by the hundred as it scrolls.
 */
export function rowNames(text: string, kind: "album" | "artist", words: string[] = []): ReactNode {
  if (text.trim() === "") return text;
  const each = kind === "artist" ? namesOf(text) : [text];
  return each.map((name, i) => (
    <Fragment key={name}>
      {i > 0 && "; "}
      <span data-go={kind} data-name={name}>
        {words.length === 0 ? name : <Marked text={name} words={words} />}
      </span>
    </Fragment>
  ));
}
