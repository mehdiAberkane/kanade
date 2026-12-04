import { describe, expect, it, vi } from "vitest";
import { BANDS, drawWaves, ease, envelope, LINES, linePoints, WAVE_COLOURS } from "./scope";

const flat = new Array<number>(BANDS).fill(0);

describe("The waves behind the player's bar (KAN-79)", () => {
  it("eases the levels: up fast, down slowly, still at last", () => {
    const loud = new Array<number>(BANDS).fill(255);
    const up = ease(flat, loud);
    expect(up[0]).toBeCloseTo(0.45);
    const higher = ease(up, loud);
    expect(higher[0]).toBeGreaterThan(up[0]);
    // Down: a little each frame.
    const down = ease([1, ...flat.slice(1)], flat);
    expect(down[0]).toBeCloseTo(0.93);
    let level = [1];
    let frames = 0;
    while (level[0] > 0) {
      level = ease(level, [0]);
      frames += 1;
    }
    expect(frames).toBeGreaterThan(30);
    expect(frames).toBeLessThan(120);
    // A frame shorter than the levels: the missing ones are silent.
    expect(ease([0.5, 0.5], [255])[1]).toBeLessThan(0.5);
    // The same pace on a screen twice as fast, and nothing in no time.
    const twice = ease(ease([1], [0], 1000 / 120), [0], 1000 / 120);
    expect(twice[0]).toBeCloseTo(0.93);
    expect(ease([1], [0], 0)).toEqual([1]);
    // A long wait: a few frames' worth, not a jump.
    expect(ease([1], [0], 60_000)[0]).toBeCloseTo(0.93 ** 6);
  });

  it("puts the low bands in the middle and calms both ends", () => {
    const bass = [1, ...new Array<number>(BANDS - 1).fill(0)];
    expect(envelope(bass, 0.5)).toBeCloseTo(1);
    expect(envelope(bass, 0.1)).toBe(0);
    expect(envelope(bass, 0)).toBe(0);
    const treble = [...new Array<number>(BANDS - 1).fill(0), 1];
    expect(envelope(treble, 0.5)).toBe(0);
    expect(envelope(treble, 0.995)).toBeGreaterThan(0);
    expect(envelope(treble, 1)).toBeCloseTo(0);
    // Between two bands: between their levels.
    const between = envelope([0, 1, ...flat.slice(2)], 0.5 + 0.25 / (BANDS - 1));
    expect(between).toBeGreaterThan(0.4);
    expect(between).toBeLessThan(0.6);
    expect(envelope([], 0.5)).toBe(0);
    // Off the bar: nothing.
    expect(envelope(treble, 1.5)).toBe(0);
    expect(envelope(bass, -0.5)).toBe(0);
  });

  it("draws each line across the bar, flat in silence, as high as the sound", () => {
    const [line] = LINES;
    const still = linePoints(flat, line, 600, 60, 0);
    expect(still).toHaveLength(101);
    expect(still[0]).toEqual([0, 30]);
    expect(still[100][0]).toBe(600);
    expect(still.every(([, y]) => y === 30)).toBe(true);
    const loud = linePoints(new Array<number>(BANDS).fill(1), line, 600, 60, 0.3);
    const ys = loud.map(([, y]) => y);
    expect(Math.max(...ys)).toBeGreaterThan(40);
    expect(Math.min(...ys)).toBeLessThan(20);
    expect(ys.every((y) => y >= 30 - 27.01 && y <= 30 + 27.01)).toBe(true);
    // It moves with time.
    expect(linePoints(new Array<number>(BANDS).fill(1), line, 600, 60, 1)).not.toEqual(loud);
    expect(linePoints(flat, line, 0, 60, 0)).toHaveLength(2);
  });

  it("paints the lines with their glow, nothing in silence", () => {
    const stops: [number, string][] = [];
    const context = {
      clearRect: vi.fn(),
      createLinearGradient: vi.fn(() => ({
        addColorStop: (at: number, colour: string) => stops.push([at, colour]),
      })),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      strokeStyle: null as unknown,
      lineJoin: "",
      lineCap: "",
      globalAlpha: 1,
      lineWidth: 1,
    };
    const canvas = context as unknown as CanvasRenderingContext2D;
    const size = { width: 1200, height: 120, ratio: 2 };
    drawWaves(canvas, flat, size, 0);
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 1200, 120);
    expect(context.stroke).not.toHaveBeenCalled();

    drawWaves(canvas, new Array<number>(BANDS).fill(0.1), size, 0);
    expect(stops).toEqual([
      [0, WAVE_COLOURS[0]],
      [0.5, WAVE_COLOURS[1]],
      [1, WAVE_COLOURS[2]],
    ]);
    // Each line twice: its glow, then itself.
    expect(context.stroke).toHaveBeenCalledTimes(LINES.length * 2);
    expect(context.moveTo).toHaveBeenCalledTimes(LINES.length * 2);
    expect(context.lineWidth).toBe(3);
    expect(context.globalAlpha).toBe(1);
  });
});
