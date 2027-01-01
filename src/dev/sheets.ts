// The sheets App.css brings together (KAN-212), in its order, as one text:
// jsdom follows no @import, and the tests read what the page shows.
import index from "../App.css?raw";

const parts = import.meta.glob<string>("../styles/*.css", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The names App.css gives, in the order that decides between two rules. */
export const sheetsShown = [...index.matchAll(/@import "\.\/styles\/(\w+)\.css";/g)].map(
  ([, name]) => name,
);

/** Every sheet there is: one App.css forgets is shown nowhere. */
export const sheetsKept = Object.keys(parts).map((path) => path.replace(/^.*\/|\.css$/g, ""));

export const app = sheetsShown.map((name) => parts[`../styles/${name}.css`]).join("\n");
