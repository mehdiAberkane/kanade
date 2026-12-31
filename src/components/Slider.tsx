import type { ComponentProps, CSSProperties } from "react";

interface Props extends Omit<ComponentProps<"input">, "type" | "value" | "min" | "max"> {
  value: number;
  min: number;
  max: number;
  /** Where its filled part starts: its least value, unless said (0 dB for a gain). */
  from?: number;
}

/**
 * A slider, the same everywhere (KAN-197): the browser's own, its keyboard
 * with it, drawn by App.css with what is behind the thumb filled. The browser
 * does not say how far that is: the style does.
 */
export function Slider({ value, min, max, from = min, className, ...rest }: Props) {
  const part = (at: number) => Math.max(0, Math.min(1, (at - min) / (max - min)));
  const ends = [part(from), part(value)];
  const style = {
    "--fill-from": Math.min(...ends),
    "--fill-to": Math.max(...ends),
  } as CSSProperties;
  return (
    <input
      {...rest}
      type="range"
      className={className ? `slider ${className}` : "slider"}
      min={min}
      max={max}
      value={value}
      style={style}
    />
  );
}
