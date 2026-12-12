// The waves behind the player's bar (KAN-79). The Rust side measures the
// sound the built-in player plays, only while the window shows the waves
// (`audio_scope`), and tells its BANDS levels (0 to 255, from the low
// frequencies to the high ones) 30 times a second as `player-scope`, then
// one flat frame once the sound stops. Here: those levels eased as a meter
// moves, and the glowing lines drawn from them.

/** Told by the Rust side (audio/scope.rs), 30 times a second. */
export const SCOPE_EVENT = "player-scope";
/** The levels in each frame told. */
export const BANDS = 48;

/** A frame at 60 Hz, in ms: the pace the easing is given for. */
const FRAME_MS = 1000 / 60;
/** How much of the way to a louder level a frame goes, and to a quieter one. */
const RISE = 0.45;
const FALL = 0.07;
/** Below this, a level is still. */
const STILL = 0.002;

/**
 * The levels drawn, moved toward those `heard` (0 to 255) in `ms`: up
 * fast, down slowly, as a meter's needle, at the same pace whatever the
 * screen's rate. Each between 0 and 1.
 */
export function ease(shown: readonly number[], heard: readonly number[], ms = FRAME_MS): number[] {
  // A long wait (the window was hidden) moves as a few frames, no more.
  const frames = Math.min(6, Math.max(0, ms) / FRAME_MS);
  const rise = 1 - (1 - RISE) ** frames;
  const fall = 1 - (1 - FALL) ** frames;
  return shown.map((level, band) => {
    const target = (heard[band] ?? 0) / 255;
    const next = level + (target - level) * (target > level ? rise : fall);
    return next < STILL ? 0 : next;
  });
}

/**
 * How loud the sound is at `x`, from 0 (the bar's left) to 1 (its right):
 * the low bands in the middle, the high ones toward both ends, which stay
 * calm. Read between the bands.
 */
export function envelope(levels: readonly number[], x: number): number {
  if (levels.length === 0) return 0;
  const from = Math.abs(x - 0.5) * 2 * (levels.length - 1);
  const below = Math.floor(from);
  const past = from - below;
  const low = levels[below] ?? 0;
  const high = levels[below + 1] ?? low;
  return (low + (high - low) * past) * Math.sin(Math.PI * Math.min(1, Math.max(0, x)));
}

/** A line of the waves: how many times it crosses the bar, how fast it moves, where it starts, how high it goes. */
export interface Line {
  cycles: number;
  speed: number;
  phase: number;
  height: number;
}

/** The lines, from the back to the front: they cross each other as they move. */
export const LINES: readonly Line[] = [
  { cycles: 1.5, speed: 0.9, phase: 0, height: 1 },
  { cycles: 2.2, speed: -1.3, phase: 1.7, height: 0.8 },
  { cycles: 1.1, speed: 0.6, phase: 3.1, height: 0.65 },
  { cycles: 2.8, speed: 1.7, phase: 4.4, height: 0.5 },
  { cycles: 1.8, speed: -0.8, phase: 5.6, height: 0.9 },
];

/**
 * The points of `line` across a bar of `width` × `height` pixels, `step`
 * apart, at `seconds`: around the middle, as high as the sound at each
 * point.
 */
export function linePoints(
  levels: readonly number[],
  line: Line,
  width: number,
  height: number,
  seconds: number,
  step = 6,
): [number, number][] {
  const middle = height / 2;
  const points: [number, number][] = [];
  const count = Math.max(1, Math.ceil(width / step));
  for (let i = 0; i <= count; i++) {
    const x = i / count;
    const wave = Math.sin(2 * Math.PI * line.cycles * x + line.phase + seconds * line.speed);
    points.push([x * width, middle + wave * envelope(levels, x) * line.height * middle * 0.9]);
  }
  return points;
}

/** The waves' colours, from left to right: cyan, violet, pink. */
export const WAVE_COLOURS = ["#22d3ee", "#a855f7", "#ec4899"] as const;

/**
 * The waves of `levels` on `context`, a canvas of `width` × `height`
 * device pixels (`ratio` per CSS pixel), at `seconds`: each line twice,
 * wide and faint for its glow, then thin. As faint as the sound is quiet;
 * nothing at all in silence. In `colours`, the palette's (KAN-117).
 */
export function drawWaves(
  context: CanvasRenderingContext2D,
  levels: readonly number[],
  size: { width: number; height: number; ratio: number },
  seconds: number,
  colours: readonly string[] = WAVE_COLOURS,
): void {
  const { width, height, ratio } = size;
  context.clearRect(0, 0, width, height);
  const loudest = Math.max(0, ...levels);
  if (loudest === 0) return;
  const gradient = context.createLinearGradient(0, 0, width, 0);
  colours.forEach((colour, i) => {
    gradient.addColorStop(i / Math.max(1, colours.length - 1), colour);
  });
  context.strokeStyle = gradient;
  context.lineJoin = "round";
  context.lineCap = "round";
  const strength = Math.min(1, loudest * 2.5);
  for (const line of LINES) {
    const points = linePoints(levels, line, width, height, seconds, 6 * ratio);
    for (const [lineWidth, alpha] of [
      [6, 0.14],
      [1.5, 0.6],
    ] as const) {
      context.globalAlpha = alpha * strength;
      context.lineWidth = lineWidth * ratio;
      context.beginPath();
      points.forEach(([x, y], i) => {
        if (i === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
    }
  }
  context.globalAlpha = 1;
}
