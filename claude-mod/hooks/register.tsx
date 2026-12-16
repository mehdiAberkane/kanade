// Kanade's music in a pane beside the conversation (KAN-119): the track, and
// the buttons previous, play or pause, next.
//
// Kanade itself has no door for this: the mod speaks to Windows' media
// controls, which Kanade feeds (src-tauri/src/media.rs), through media.ps1, a
// PowerShell kept open while the pane is.
import { atom, read, update } from "claude-code";
import type { Child, EngineInterface, Register, Timer } from "claude-code";

import type { Player } from "../types";
import { linesOf, playerOf, positionAt, timeText } from "./player";

const PANE = "kanade";

// Change the tag when Player's fields change: a value outlives a reload.
const ref = { plugin: "kanade", key: "player" } as const;
const player = atom(ref, { kind: "starting" }, { shape: "player-1" });
const now = atom({ plugin: "kanade", key: "now" } as const, 0);

type Button = "play" | "pause" | "next" | "previous";

// The listening under way, one at a time, while the pane is open: its number,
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

/** Starts the script and shows what it says, until the pane closes. */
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
    // The pane closed meanwhile.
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
  // Closed with the pane, it has nothing to say; ended by itself, it has.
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

async function press($: EngineInterface, button: Button) {
  if (child !== undefined) await $.process.send({ token: child, text: `${button}\n` });
}

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    await $.command.register({
      name: PANE,
      description: "Ouvrir le panneau de Kanade : le morceau en cours, et ses boutons",
      immediate: true,
    });
    // A pane still open from before a reload listens again.
    const panes = await $.ui.panes();
    if (panes.some((pane) => pane.id === PANE)) void listen($);
    return next(e);
  });

  on("command.run", { command: PANE }, async ($) => {
    const opened = await $.ui.open({ id: PANE, title: "Kanade" });
    void listen($);
    return {
      text: opened.isPlaced
        ? "Panneau de Kanade ouvert."
        : "Le panneau de Kanade s'ouvrira dès que la fenêtre aura la place de le montrer.",
      isTextDisplayOnly: true,
    };
  });

  on("ui.close", { id: PANE }, async ($, e, next) => {
    const closed = await next(e);
    await stop($);
    return closed;
  });

  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const { Box, Button, Progress, Text } = $.ui.resolve(e);
    const shown = await read($, player);

    if (shown.kind === "starting") return <Text dimColor>Recherche de Kanade…</Text>;
    if (shown.kind === "lost") {
      return (
        <Box flexDirection="column" gap={1}>
          <Text>Impossible d'écouter Windows.</Text>
          <Button key="retry" label="Réessayer" onPress={() => void listen($)} />
        </Box>
      );
    }
    if (shown.kind === "closed") {
      return (
        <Box flexDirection="column">
          <Text>Kanade n'est pas ouvert.</Text>
          <Text dimColor>Le morceau s'affichera ici dès qu'il le sera.</Text>
        </Box>
      );
    }
    if (shown.kind === "empty") return <Text>Rien en lecture dans Kanade.</Text>;

    const position = positionAt(shown, await read($, now));
    const state = shown.isPlaying ? "En lecture" : "En pause";
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text weight="semibold" maxLines={2}>
            {shown.title}
          </Text>
          {shown.artist !== "" && <Text maxLines={1}>{shown.artist}</Text>}
          {shown.album !== "" && (
            <Text dimColor maxLines={1}>
              {shown.album}
            </Text>
          )}
        </Box>
        {shown.durationMs > 0 ? (
          <Progress
            label={state}
            value={position}
            max={shown.durationMs}
            valueText={`${timeText(position)} / ${timeText(shown.durationMs)}`}
          />
        ) : (
          <Text dimColor tabular>
            {state} {timeText(position)}
          </Text>
        )}
        {/* Minimized to a widget, it may not take clicks. */}
        {e.props.placement !== "widget" && (
          <Box gap={1}>
            <Button key="previous" label="Précédent" onPress={() => press($, "previous")} />
            <Button
              key="toggle"
              label={shown.isPlaying ? "Pause" : "Lecture"}
              variant="primary"
              onPress={() => press($, shown.isPlaying ? "pause" : "play")}
            />
            <Button key="next" label="Suivant" onPress={() => press($, "next")} />
          </Box>
        )}
      </Box>
    );
  });
};
