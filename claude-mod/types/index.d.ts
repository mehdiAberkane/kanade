/** Kanade's player, as Windows tells it. */
export type Player =
  /** The script has not answered yet. */
  | { kind: "starting" }
  /** The script could not start, or ended. */
  | { kind: "lost" }
  /** Kanade is closed, or plays with another player. */
  | { kind: "closed" }
  /** Kanade is open, without a track. */
  | { kind: "empty" }
  | Track;

export type Track = {
  kind: "track";
  isPlaying: boolean;
  title: string;
  artist: string;
  /** Where it was at `atMs`, the time Windows was told. */
  positionMs: number;
  /** 0 when not known. */
  durationMs: number;
  atMs: number;
};

declare module "claude-code" {
  interface PluginState {
    kanade: {
      player: Shaped<Player>;
      /** The time, told each second while the music plays. */
      now: number;
      /** The line above the prompt is shown. */
      isBand: boolean;
    };
  }
}
