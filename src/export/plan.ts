/**
 * Turns Motion JSON tracks into per-CSS-property animations. Uses the individual
 * `translate`, `rotate` and `scale` properties so each can keep its own timing.
 */
import { valueAt, trackEndMs, IDENTITY } from "../core/evaluate.js";
import { round, simplify } from "../core/simplify.js";
import type { MotionDoc, MotionElement, Property, Track } from "../core/types.js";
import { validateMotion } from "../core/validate.js";

export type CssProperty = "translate" | "rotate" | "scale" | "opacity";

export interface PlannedKeyframe {
  offset: number;
  value: string;
  easing: string;
}

export interface PlannedAnimation {
  property: CssProperty;
  delayMs: number;
  durationMs: number;
  keyframes: PlannedKeyframe[];
  /** True when separate tracks had to be resampled to share one timeline. */
  baked: boolean;
}

export interface PlannedElement {
  id: string;
  selector: string;
  animations: PlannedAnimation[];
}

const GROUPS: { css: CssProperty; properties: Property[] }[] = [
  { css: "translate", properties: ["translateX", "translateY"] },
  { css: "rotate", properties: ["rotate"] },
  { css: "scale", properties: ["scale", "scaleX", "scaleY"] },
  { css: "opacity", properties: ["opacity"] },
];

const BAKE_STEP_MS = 1000 / 60;
const BAKE_TOLERANCE: Record<CssProperty, number> = { translate: 0.15, rotate: 0.15, scale: 0.001, opacity: 0.003 };

function formatValue(css: CssProperty, read: (p: Property) => number | undefined): string {
  const get = (p: Property) => round(read(p) ?? IDENTITY[p], 4);
  if (css === "translate") return `${get("translateX")}px ${get("translateY")}px`;
  if (css === "rotate") return `${get("rotate")}deg`;
  if (css === "opacity") return String(Math.min(1, Math.max(0, get("opacity"))));
  const uniform = read("scale");
  return uniform === undefined ? `${get("scaleX")} ${get("scaleY")}` : String(get("scale"));
}

function sameShape(a: Track, b: Track): boolean {
  return (
    a.delayMs.value === b.delayMs.value &&
    a.durationMs.value === b.durationMs.value &&
    a.keyframes.length === b.keyframes.length &&
    a.keyframes.every((k, i) => k.offset === b.keyframes[i].offset && (k.easing ?? "linear") === (b.keyframes[i].easing ?? "linear"))
  );
}

function planGroup(css: CssProperty, tracks: Track[]): PlannedAnimation {
  const [head] = tracks;
  if (tracks.every((t) => sameShape(head, t))) {
    return {
      property: css,
      delayMs: round(head.delayMs.value!),
      durationMs: round(head.durationMs.value!),
      baked: false,
      keyframes: head.keyframes.map((k, i) => ({
        offset: k.offset,
        easing: k.easing ?? "linear",
        value: formatValue(css, (p) => tracks.find((t) => t.property === p)?.keyframes[i].value),
      })),
    };
  }
  const delay = Math.min(...tracks.map((t) => t.delayMs.value!));
  const end = Math.max(...tracks.map(trackEndMs));
  const times = new Set<number>([delay, end]);
  for (let t = delay; t < end; t += BAKE_STEP_MS) times.add(round(t));
  for (const track of tracks) for (const k of track.keyframes) times.add(round(track.delayMs.value! + k.offset * track.durationMs.value!));
  const sorted = [...times].filter((t) => t >= delay && t <= end).sort((a, b) => a - b);
  // Keep every time that any one component needs.
  const keep = new Set<number>();
  for (const track of tracks) {
    for (const p of simplify(sorted.map((t) => ({ x: t, y: valueAt(track, t) })), BAKE_TOLERANCE[css])) keep.add(p.x);
  }
  const duration = end - delay;
  return {
    property: css,
    delayMs: round(delay),
    durationMs: round(duration),
    baked: true,
    keyframes: [...keep]
      .sort((a, b) => a - b)
      .map((t) => ({
        offset: duration ? round((t - delay) / duration, 5) : 1,
        easing: "linear",
        value: formatValue(css, (p) => {
          const track = tracks.find((x) => x.property === p);
          return track ? valueAt(track, t) : undefined;
        }),
      })),
  };
}

function planElement(element: MotionElement): PlannedElement {
  const animations = GROUPS.flatMap(({ css, properties }) => {
    const tracks = element.tracks.filter((t) => properties.includes(t.property));
    return tracks.length ? [planGroup(css, tracks)] : [];
  });
  return { id: element.id, selector: element.selector, animations };
}

export function planMotion(input: MotionDoc): PlannedElement[] {
  // Exporters write strings from the document into code, so validate here as well as at load.
  return validateMotion(input).elements.map(planElement).filter((e) => e.animations.length);
}

/** Longest fade kept by the reduced-motion variant. */
export const REDUCED_FADE_MS = 150;

export interface ReducedElement {
  selector: string;
  id: string;
  /** Opacity fades that survive, shortened and without delay. */
  fades: PlannedAnimation[];
  /** Resting values applied at once instead of moving there. */
  hold: { property: CssProperty; value: string }[];
}

const RESTING: Record<CssProperty, string[]> = {
  translate: ["0px 0px"],
  rotate: ["0deg"],
  scale: ["1", "1 1"],
  opacity: ["1"],
};

/**
 * Reduced motion: no travel, scaling, rotation, delay or stagger. A fade that changes
 * visibility is kept, shortened. Movement that returns to where it began disappears.
 */
export function reduceMotion(plan: PlannedElement[]): ReducedElement[] {
  return plan.map((element) => {
    const fades: PlannedAnimation[] = [];
    const hold: ReducedElement["hold"] = [];
    for (const animation of element.animations) {
      const first = animation.keyframes[0].value;
      const last = animation.keyframes[animation.keyframes.length - 1].value;
      if (animation.property === "opacity" && first !== last) {
        fades.push({
          property: "opacity",
          delayMs: 0,
          durationMs: Math.min(REDUCED_FADE_MS, animation.durationMs),
          baked: false,
          keyframes: [
            { offset: 0, value: first, easing: "linear" },
            { offset: 1, value: last, easing: "linear" },
          ],
        });
      } else if (!RESTING[animation.property].includes(last)) {
        hold.push({ property: animation.property, value: last });
      }
    }
    return { id: element.id, selector: element.selector, fades, hold };
  });
}
