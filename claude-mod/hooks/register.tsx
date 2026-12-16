// Kanade's music in Claude Code (KAN-119): the track, and the buttons previous,
// play or pause, next, on a line above the prompt that /kanade shows or hides.
// Not a pane: the app opens it in a second column, and ignores a mod that asks
// for the small one (`placement: "widget"`).
//
// Kanade itself has no door for this: the mod speaks to Windows' media
// controls, which Kanade feeds (src-tauri/src/media.rs), through media.ps1, a
// PowerShell kept open while the line is shown.
import { atom, read, update } from "claude-code";
import type { Child, EngineInterface, Register, Timer } from "claude-code";

import type { Player } from "../types";
import { linesOf, playerOf, positionAt, timeText } from "./player";

const COMMAND = "kanade";

// Change the tag when Player's fields change: a value outlives a reload.
const ref = { plugin: "kanade", key: "player" } as const;
const player = atom(ref, { kind: "starting" }, { shape: "player-2" });
const now = atom({ plugin: "kanade", key: "now" } as const, 0);
const isBand = atom({ plugin: "kanade", key: "isBand" } as const, false);

type Button = "play" | "pause" | "next" | "previous";

// U+FE0E asks for the plain sign, in the colour of the text, not the emoji.
const SIGNS = {
  previous: "\u23EE\uFE0E",
  play: "\u25B6\uFE0E",
  pause: "\u23F8\uFE0E",
  next: "\u23ED\uFE0E",
} as const;

// The listening under way, one at a time, while the line is shown: its number,
// and its script once started. A reload ends the script and forgets them.
let count = 0;
let current: number | undefined;
let child: Child | undefined;
/** Moves the position on while the music plays. */
let tick: Timer | undefined;

function follow($: EngineInterface, isPlaying: boolean) {
  if (isPlaying && tick === undefined) {
    tick = $.clock.every(1000, () => {
      void $.clock.now().then((time) => update($, now, () => time));
    });
  } else if (!isPlaying && tick !== undefined) {
    tick.cancel();
    tick = undefined;
  }
}

async function show($: EngineInterface, next: Player) {
  const time = await $.clock.now();
  await update($, now, () => time);
  await update($, player, () => next);
}

/** Starts the script and shows what it says, until `stop`. */
async function listen($: EngineInterface) {
  if (current !== undefined) return;
  count += 1;
  const mine = count;
  current = mine;
  try {
    await show($, { kind: "starting" });
    const windows = (await $.env.get("SystemRoot")) ?? "C:\\Windows";
    const { token } = await $.process.open({
      argv: [
        // Windows' own PowerShell by its whole path, never one of the PATH.
        `${windows}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        `${$.plugin.root}/hooks/media.ps1`,
      ],
    });
    // Hidden meanwhile.
    if (current !== mine) return await close($, token);
    child = token;
    let text = "";
    while (current === mine) {
      const piece = await $.process.read({ token });
      if ("exit" in piece) break;
      if (piece.stream !== "stdout" || !("text" in piece)) continue;
      const { lines, rest } = linesOf(text + piece.text);
      text = rest;
      const said = lines.map(playerOf).findLast((one) => one !== undefined);
      if (said === undefined || current !== mine) continue;
      await show($, said);
      if (current === mine) follow($, said.kind === "track" && said.isPlaying);
    }
  } catch (error) {
    $.ui.log(`media.ps1: ${String(error)}`, { to: "debug" });
  }
  // Ended by `stop`, it has nothing to say; by itself, it has.
  if (current !== mine) return;
  await stop($);
  await show($, { kind: "lost" });
}

async function stop($: EngineInterface) {
  const token = child;
  current = undefined;
  child = undefined;
  follow($, false);
  if (token !== undefined) await close($, token);
}

async function close($: EngineInterface, token: Child) {
  // Already ended, it has nothing left to close.
  await $.process.close({ token }).catch(() => undefined);
}

/** What is said when there is no track to show. */
const WITHOUT_TRACK = {
  starting: "Recherche de Kanade…",
  lost: "Impossible d'écouter Windows.",
  closed: "Kanade n'est pas ouvert.",
  empty: "Rien en lecture dans Kanade.",
} as const;

async function press($: EngineInterface, button: Button) {
  if (child !== undefined) await $.process.send({ token: child, text: `${button}\n` });
}

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: "Montrer ou cacher la musique de Kanade, et ses boutons",
      immediate: true,
    });
    // Still shown from before a reload or a restart, it listens again.
    if (await read($, isBand)) void listen($);
    return next(e);
  });

  on("command.run", { command: COMMAND }, async ($) => {
    const wasBand = await read($, isBand);
    // Kept with the conversation: the app restarts a session left alone a while.
    await update($, isBand, () => !wasBand, { lasts: "transcript" });
    if (wasBand) await stop($);
    else void listen($);
    return {
      text: wasBand ? "Musique de Kanade cachée." : "Musique de Kanade au-dessus de la saisie.",
      isTextDisplayOnly: true,
    };
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isBand))) return next(e);
    const { Box, Button, Text } = $.ui.resolve(e);
    const shown = await read($, player);

    if (shown.kind !== "track") {
      return (
        <Box gap={1} alignItems="center">
          <Text dimColor>{WITHOUT_TRACK[shown.kind]}</Text>
          {shown.kind === "lost" && (
            <Button key="retry" label="Réessayer" onPress={() => void listen($)} />
          )}
        </Box>
      );
    }
    const position = timeText(positionAt(shown, await read($, now)));
    const toggle = shown.isPlaying ? "pause" : "play";
    return (
      <Box gap={1} alignItems="center">
        <Button key="previous" label="Précédent" onPress={() => press($, "previous")}>
          {SIGNS.previous}
        </Button>
        <Button
          key="toggle"
          label={shown.isPlaying ? "Pause" : "Lecture"}
          onPress={() => press($, toggle)}
        >
          {SIGNS[toggle]}
        </Button>
        <Button key="next" label="Suivant" onPress={() => press($, "next")}>
          {SIGNS.next}
        </Button>
        <Box flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">
            {shown.title}
            {shown.artist !== "" && <Text dimColor> — {shown.artist}</Text>}
          </Text>
        </Box>
        <Text dimColor tabular>
          {position}
          {shown.durationMs > 0 && ` / ${timeText(shown.durationMs)}`}
        </Text>
      </Box>
    );
  });
};
