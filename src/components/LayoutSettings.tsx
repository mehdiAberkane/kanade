// Réglages › Apparence › Disposition (KAN-66, KAN-179): how the window is laid
// out, each way drawn in small, in the colours shown. The player is in the main
// colour in all of them: where it goes is what changes most.
import { useEffect, useRef, type ReactNode } from "react";
import { LAYOUTS, type Layout } from "../lib/appearance";
import { useAppearance } from "../lib/useAppearance";
import { ArrangementSettings } from "./ArrangementSettings";
import { Section } from "./Choices";

/** A layout just chosen: the page may be another one by the time it shows. */
let layoutChosen = false;

export function LayoutSettings() {
  const { appearance, loaded, update } = useAppearance();
  const { layout } = appearance;
  const list = useRef<HTMLDivElement>(null);

  // Some layouts draw the page anew (Modules, the wall, the classic one): the choice
  // comes back in view, with the keyboard, as in the layouts that keep it.
  // Once AppearanceProvider has applied the layout: it scrolls to its place.
  useEffect(() => {
    if (!layoutChosen) return;
    layoutChosen = false;
    list.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, [layout]);

  return (
    <>
      <Section title="Choisir une disposition" disabled={!loaded}>
        <div ref={list} className="layout-grid" role="radiogroup" aria-label="Disposition">
          {LAYOUTS.map((l) => (
            <label key={l.id} className="layout-choice">
              <input
                type="radio"
                name="layout"
                className="sr-only"
                checked={layout === l.id}
                onChange={() => {
                  layoutChosen = true;
                  update({ layout: l.id });
                }}
              />
              <svg className="layout-picture" viewBox="0 0 120 72" aria-hidden="true">
                {PICTURES[l.id]}
              </svg>
              <span className="choice-name">{l.label}</span>
              <span className="choice-detail">{l.detail}</span>
            </label>
          ))}
        </div>
        {layout === "wall" && (
          <p className="hint">
            Les pochettes tiennent lieu de fond : l'image, le néon et Mica reviennent avec une autre
            disposition.
          </p>
        )}
      </Section>
      {layout === "library" && (
        <Section title="Place des blocs" disabled={!loaded}>
          <ArrangementSettings
            arrangement={appearance.arrangement}
            onChange={(arrangement) => {
              update({ arrangement });
            }}
          />
        </Section>
      )}
    </>
  );
}

/** Lines of text: a list, a menu. */
function Lines(props: { x: number; y: number; w: number; n: number; gap?: number }) {
  const { x, y, w, n, gap = 7 } = props;
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <rect
          key={i}
          className="picture-line"
          x={x}
          y={y + i * gap}
          width={i % 3 === 2 ? w * 0.7 : w}
          height={2}
          rx={1}
        />
      ))}
    </>
  );
}

function Block(props: { x: number; y: number; w: number; h: number; player?: boolean }) {
  const { x, y, w, h, player } = props;
  return (
    <rect
      className={player ? "picture-block picture-played" : "picture-block"}
      x={x}
      y={y}
      width={w}
      height={h}
      rx={2.5}
    />
  );
}

/** A cover, the one playing or one of the library's. */
const cover = (x: number, y: number, size: number) => (
  <rect className="picture-cover" x={x} y={y} width={size} height={size} rx={1.5} />
);

/** The player as a bar: its cover, its button, the track's length. */
function Bar(props: { x: number; y: number; w: number; h: number }) {
  const { x, y, w, h } = props;
  return (
    <>
      <Block {...props} player />
      {cover(x + 2, y + 2, h - 4)}
      <circle className="picture-cover" cx={x + w / 2} cy={y + h / 2} r={h / 4} />
      <Lines x={x + h + 1} y={y + h / 2 - 1} w={w / 5} n={1} />
    </>
  );
}

const PICTURES: Record<Layout, ReactNode> = {
  library: (
    <>
      <Lines x={42} y={4} w={36} n={1} />
      <Block x={3} y={9} w={23} h={46} />
      <Lines x={6} y={13} w={17} n={6} />
      <Block x={29} y={9} w={60} h={46} />
      <Lines x={33} y={14} w={52} n={6} />
      <Block x={92} y={9} w={25} h={46} />
      {cover(95, 12, 19)}
      <Lines x={95} y={36} w={19} n={3} gap={5} />
      <Bar x={3} y={58} w={114} h={11} />
    </>
  ),
  deck: (
    <>
      <Block x={3} y={3} w={41} h={66} player />
      {cover(8, 8, 31)}
      <Lines x={8} y={43} w={22} n={1} />
      <circle className="picture-cover" cx={23.5} cy={52} r={4} />
      <Lines x={8} y={60} w={31} n={2} gap={4} />
      <Lines x={49} y={5} w={64} n={1} />
      <Block x={47} y={11} w={70} h={58} />
      <Lines x={51} y={17} w={62} n={7} />
    </>
  ),
  modules: (
    <>
      <Block x={3} y={3} w={35} h={36} player />
      <Lines x={6} y={6} w={14} n={1} />
      {cover(12, 12, 17)}
      <Lines x={9} y={33} w={23} n={1} />
      <Block x={3} y={42} w={35} h={27} />
      <Lines x={6} y={45} w={14} n={1} />
      {[9, 14, 7, 11, 5, 8].map((h, i) => (
        <rect
          key={i}
          className="picture-line"
          x={7 + i * 5}
          y={66 - h}
          width={2}
          height={h}
          rx={1}
        />
      ))}
      <Block x={41} y={3} w={44} h={66} />
      <Lines x={44} y={6} w={14} n={1} />
      <Lines x={44} y={14} w={38} n={7} />
      <Block x={88} y={3} w={29} h={66} />
      <Lines x={91} y={6} w={14} n={1} />
      <Lines x={91} y={14} w={23} n={7} />
    </>
  ),
  wall: (
    <>
      {Array.from({ length: 40 }, (_, i) => [i % 8, Math.floor(i / 8)]).map(([x, y]) => (
        <rect
          key={`${String(x)}-${String(y)}`}
          className={`picture-tile picture-tile-${String((x * 3 + y * 2 + ((x * y) % 3)) % 4)}`}
          x={x * 15 + 0.5}
          y={y * 15 + 0.5}
          width={14}
          height={14}
        />
      ))}
      <Block x={3} y={3} w={26} h={8} />
      <Lines x={6} y={6} w={12} n={1} />
      <Bar x={28} y={56} w={64} h={12} />
    </>
  ),
  classic: (
    <>
      <Block x={0} y={0} w={120} h={9} />
      {[0, 1, 2, 3, 4].map((i) => (
        <Lines key={i} x={4 + i * 15} y={3.5} w={11} n={1} />
      ))}
      <Block x={3} y={13} w={25} h={40} />
      <Lines x={6} y={17} w={19} n={5} />
      <Lines x={33} y={15} w={84} n={6} />
      <Bar x={0} y={58} w={120} h={14} />
    </>
  ),
};
