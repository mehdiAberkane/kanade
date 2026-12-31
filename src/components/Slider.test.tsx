// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Slider } from "./Slider";

afterEach(cleanup);

/** Where the filled part starts and ends, from 0 to 1. */
function filled() {
  const { style } = screen.getByRole("slider");
  return ["--fill-from", "--fill-to"].map((name) => Number(style.getPropertyValue(name)));
}

const slider = (value: number, from?: number) => (
  <Slider aria-label="Gain" min={-12} max={12} value={value} from={from} readOnly />
);

describe("the slider (KAN-197)", () => {
  it("is the browser's own, its keyboard with it, and keeps what it is given", () => {
    render(
      <Slider
        className="now-volume"
        aria-label="Volume"
        aria-valuetext="moitié"
        min={0}
        max={100}
        step={5}
        value={50}
        disabled
        readOnly
      />,
    );
    const input = screen.getByRole<HTMLInputElement>("slider", { name: "Volume" });
    expect([input.type, input.min, input.max, input.step, input.value]).toEqual([
      "range",
      "0",
      "100",
      "5",
      "50",
    ]);
    expect(input.className).toBe("slider now-volume");
    expect(input.disabled).toBe(true);
    expect(input.getAttribute("aria-valuetext")).toBe("moitié");
    expect(filled()).toEqual([0, 0.5]);
  });

  it("is filled from its least value, or from the one said, on either side", () => {
    const { rerender } = render(slider(-6));
    expect(screen.getByRole("slider").className).toBe("slider");
    expect(filled()).toEqual([0, 0.25]);
    rerender(slider(6, 0));
    expect(filled()).toEqual([0.5, 0.75]);
    rerender(slider(-6, 0));
    expect(filled()).toEqual([0.25, 0.5]);
    rerender(slider(0, 0));
    expect(filled()).toEqual([0.5, 0.5]);
  });

  it("is never filled past its ends", () => {
    const { rerender } = render(slider(40, 0));
    expect(filled()).toEqual([0.5, 1]);
    rerender(slider(-40, 0));
    expect(filled()).toEqual([0, 0.5]);
  });
});
