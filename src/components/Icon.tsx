// The médiathèque's icons (KAN-66): drawn here, in the text's colour, so a
// theme or the high contrast changes them too. Each is shown beside its
// words, never alone without a name.
const PATHS = {
  home: "M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5M10 20v-6h4v6",
  music: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  playlists: "M3 6h12M3 12h12M3 18h8M17 18V8l4-1M17 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  libraries: "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
  health: "M3 12h4l2-5 4 10 2-5h6",
  duplicates: "M8 8h11v11H8ZM5 16V5h11",
  stats: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  appearance:
    "M12 3a9 9 0 1 0 0 18c1.1 0 1.7-.9 1.4-1.9-.4-1.2.4-2.1 1.6-2.1H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10ZM7.5 11.5h.01M9.5 7.5h.01M14.5 7.5h.01",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-1.7-1L15 3h-4l-.3 2.9a7.5 7.5 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 1.7 1L11 21h4l.3-2.9a7.5 7.5 0 0 0 1.7-1l2.4 1 2-3.4Z",
  back: "M15 5l-7 7 7 7",
  columns: "M4 4h16v16H4ZM9.5 4v16M15 4v16",
  /** How a list of tracks is shown (KAN-202): a table, or rows with covers. */
  table: "M3 5h18M3 9.7h18M3 14.4h18M3 19h18",
  covers: "M3 4h6v6H3ZM13 5.5h8M13 8.8h5M3 14h6v6H3ZM13 15.5h8M13 18.8h5",
  forward: "M9 5l7 7-7 7",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM21 21l-5-5",
  locate:
    "M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM12 2v3M12 19v3M2 12h3M19 12h3M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z",
  down: "M6 9l6 6 6-6",
  up: "M6 15l6-6 6 6",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  panel: "M4 4h16v16H4ZM15 4v16",
  folder: "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
  play: "M8 5v14l11-7Z",
  pause: "M7 5h3v14H7ZM14 5h3v14h-3Z",
  previous: "M19 19 9 12l10-7ZM5 5v14",
  next: "M5 5l10 7-10 7ZM19 5v14",
  shuffle: "M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5",
  repeat: "M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3",
  repeatOne:
    "M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3M11 10l1-1v6",
  volume: "M11 5 6 9H2v6h4l5 4ZM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14",
  /** Three sliders: how the sound is set. */
  sound: "M5 4v8M5 16v4M3 14h4M12 4v2M12 10v10M10 8h4M19 4v10M19 18v2M17 16h4",
  mute: "M11 5 6 9H2v6h4l5 4ZM23 9l-6 6M17 9l6 6",
  queue: "M3 6h18M3 12h18M3 18h11",
  /** The queue kept as a playlist, and emptied (KAN-175). */
  save: "M3 6h18M3 12h9M3 18h9M18 12v8M14 16h8",
  empty: "M3 6h18M3 12h9M3 18h9M15 13l6 6M21 13l-6 6",
  /** What a menu does to tracks (KAN-172). */
  playNext: "M3 6h8M3 12h18M3 18h18M15 2.5l6 3.5-6 3.5Z",
  mix: "M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM8 16a5.7 5.7 0 0 1 0-8M16 8a5.7 5.7 0 0 1 0 8M5 19a9.9 9.9 0 0 1 0-14M19 5a9.9 9.9 0 0 1 0 14",
  refresh: "M20 12a8 8 0 1 1-2.5-5.8L20 8.5M20 3.5v5h-5",
  rest: "M3 6h18M9 12l7 7M16 12l-7 7",
  album: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  artist: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0",
  tag: "M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9ZM7.5 7.5h.01",
  picture: "M4 4h16v16H4ZM4 16l5-5 5 5 2-2 4 4M15.5 9h.01",
  file: "M6 3h8l5 5v13H6ZM14 3v5h5",
  send: "M21 3 10 14M21 3l-7 18-4-7-7-4Z",
  /** What Kanade leaves as it is, and the keys (KAN-193). */
  lock: "M5 11h14v10H5ZM8 11V7a4 4 0 0 1 8 0v4",
  keyboard: "M2 6h20v12H2ZM6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  heart: "M12 20s-7.5-4.6-9.3-9.2A5 5 0 0 1 12 6.1a5 5 0 0 1 9.3 4.7C19.5 15.4 12 20 12 20Z",
  /** The mini player (KAN-78): a small window in a big one. */
  mini: "M3 5h18v14H3ZM12 11h7v6h-7Z",
  /** Kept above the other windows. */
  pin: "M12 17v5M9 3h6l-1 6 4 4H6l4-4Z",
  /** The sleep timer (KAN-92): a crescent moon. */
  sleep: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z",
  /** The blocks of the Modules layout (KAN-157), and what moves one. */
  modules: "M4 4h7v7H4ZM4 15h7v5H4ZM15 4h5v16h-5Z",
  /** The wall of covers (KAN-159), and what opens its menu. */
  wall: "M4 4h7v7H4ZM13 4h7v7h-7ZM4 13h7v7H4ZM13 13h7v7h-7Z",
  menu: "M4 6h16M4 12h16M4 18h16",
  /* A spanner. */
  upkeep:
    "M20.5 7.5a5 5 0 0 1-6.8 4.7l-7.5 7.5a2 2 0 0 1-2.9-2.9l7.5-7.5a5 5 0 0 1 6.1-6.6L14 5.6l.6 3.8 3.8.6Z",
  grip: "M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01",
  /** « Plus »: what else can be done (KAN-170). */
  more: "M5 12.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1ZM12 12.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1ZM19 12.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1Z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  warning: "M12 4 2.5 20h19ZM12 10v4M12 17h.01",
  /** The way a column is sorted (KAN-206). */
  ascending: "M12 19V5M6.5 10.5 12 5l5.5 5.5",
  descending: "M12 5v14M6.5 13.5 12 19l5.5-5.5",
  /** From one name to the next, and back as it was. */
  becomes: "M4 12h16M14 6l6 6-6 6",
  undo: "M9 4 4 9l5 5M4 9h10a5.5 5.5 0 0 1 0 11h-3",
  redo: "M15 4l5 5-5 5M20 9H10a5.5 5.5 0 0 0 0 11h3",
  pencil: "M4 20l1-4L16.5 4.5l3 3L8 19ZM14 7l3 3",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9L12 16.8l-5.3 2.9 1.1-5.9L3.5 9.7l5.9-.8Z",
  /** A playlist's rule. */
  rule: "M4 5h16l-6 7.5V18l-4 2v-7.5Z",
  /** Pictures made lighter. */
  shrink: "M4 9h5V4M15 4v5h5M20 15h-5v5M9 20v-5H4",
  /** A file made from it. */
  export: "M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v5h16v-5",
  import: "M12 4v11M7.5 10.5 12 15l4.5-4.5M4 15v5h16v-5",
  phone: "M7 3h10v18H7ZM11 18h2",
  /** How loud it is. */
  loudness: "M4 14v-4M8 18V6M12 21V3M16 17V7M20 14v-4",
  /** The Scène (KAN-158): the corners of the whole screen. */
  stage: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  /** Back to the main window. */
  expand: "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7",
} as const;

/** Drawn full rather than in outline. */
const FILLED = new Set<string>(["play", "pause", "previous", "next"]);

export type IconName = keyof typeof PATHS;

/**
 * An icon, hidden from screen readers: its button or link says what it
 * does. `filled`: drawn full (a favourite's heart). Its size, in pixels at
 * the usual « Taille du texte », which it follows: 16 beside words, 20 in a
 * button of its own, 24 in a large one (KAN-206). In the place of a cover,
 * the sheet sizes it.
 */
export function Icon({
  name,
  size = 20,
  filled = FILLED.has(name),
}: {
  name: IconName;
  size?: 16 | 20 | 24;
  filled?: boolean;
}) {
  const side = `${String(size / 16)}rem`;
  return (
    <svg
      className={`icon icon-${name}`}
      width={side}
      height={side}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
