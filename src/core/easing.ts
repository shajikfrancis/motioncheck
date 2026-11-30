/** CSS timing functions, evaluated without a browser. */

export type EasingFn = (x: number) => number;

export const NAMED_EASINGS: Record<string, [number, number, number, number]> = {
  ease: [0.25, 0.1, 0.25, 1],
  "ease-in": [0.42, 0, 1, 1],
  "ease-out": [0, 0, 0.58, 1],
  "ease-in-out": [0.42, 0, 0.58, 1],
};

/** Candidate curves tried when an easing has to be estimated from samples. */
export const FIT_CANDIDATES: string[] = [
  "linear",
  "ease",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "cubic-bezier(0.33, 1, 0.68, 1)",
  "cubic-bezier(0.32, 0, 0.67, 0)",
  "cubic-bezier(0.65, 0, 0.35, 1)",
  "cubic-bezier(0.16, 1, 0.3, 1)",
  "cubic-bezier(0.22, 1, 0.36, 1)",
  "cubic-bezier(0.34, 1.56, 0.64, 1)",
];

export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EasingFn {
  const coord = (t: number, a: number, b: number) => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    // x(t) is monotonic for x1, x2 in [0, 1], so bisection always converges.
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (coord(mid, x1, x2) < x) lo = mid;
      else hi = mid;
    }
    return coord((lo + hi) / 2, y1, y2);
  };
}

const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const BEZIER_RE = new RegExp(`^cubic-bezier\\(\\s*(${NUM})\\s*,\\s*(${NUM})\\s*,\\s*(${NUM})\\s*,\\s*(${NUM})\\s*\\)$`, "i");
const STEPS_RE = /^steps\(\s*(\d+)\s*(?:,\s*(jump-start|jump-end|jump-none|jump-both|start|end)\s*)?\)$/i;
const LINEAR_RE = /^linear\(([-\d.%,\se+]+)\)$/i;

function linearStops(body: string): EasingFn | null {
  const points: { x: number | null; y: number }[] = [];
  for (const part of body.split(",")) {
    const [yText, ...positions] = part.trim().split(/\s+/);
    const y = Number(yText);
    if (!Number.isFinite(y) || positions.length > 2) return null;
    if (positions.length === 0) points.push({ x: null, y });
    for (const p of positions) {
      if (!p.endsWith("%") || !Number.isFinite(Number(p.slice(0, -1)))) return null;
      points.push({ x: Number(p.slice(0, -1)) / 100, y });
    }
  }
  if (points.length < 2) return null;
  points[0].x ??= 0;
  points[points.length - 1].x ??= 1;
  let max = points[0].x!;
  for (const p of points) if (p.x !== null) max = p.x = Math.max(p.x, max);
  for (let i = 1; i < points.length; i++) {
    if (points[i].x !== null) continue;
    let j = i;
    while (points[j].x === null) j++;
    const from = points[i - 1].x!;
    for (let k = i; k < j; k++) points[k].x = from + ((points[j].x! - from) * (k - i + 1)) / (j - i + 1);
  }
  return (x) => {
    let i = 1;
    while (i < points.length - 1 && points[i].x! <= x) i++;
    const a = points[i - 1];
    const b = points[i];
    return b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x!)) / (b.x! - a.x!);
  };
}

/** Returns null when the string is not a supported CSS easing. */
export function parseEasing(css: string): EasingFn | null {
  const text = css.trim().toLowerCase();
  if (text === "linear") return (x) => x;
  if (text === "step-start") return (x) => (x > 0 ? 1 : 0);
  if (text === "step-end") return (x) => (x >= 1 ? 1 : 0);
  const named = Object.hasOwn(NAMED_EASINGS, text) ? NAMED_EASINGS[text] : undefined;
  if (named) return cubicBezier(...named);
  const bezier = BEZIER_RE.exec(text);
  if (bezier) {
    const [x1, y1, x2, y2] = bezier.slice(1, 5).map(Number);
    if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) return null;
    return cubicBezier(x1, y1, x2, y2);
  }
  const steps = STEPS_RE.exec(text);
  if (steps) {
    const n = Number(steps[1]);
    const mode = steps[2] ?? "end";
    const startJump = mode === "start" || mode === "jump-start" || mode === "jump-both";
    const jumps = mode === "jump-none" ? n - 1 : mode === "jump-both" ? n + 1 : n;
    if (n < 1 || jumps < 1) return null;
    return (x) => {
      const clamped = Math.min(1, Math.max(0, x));
      const step = Math.floor(clamped * n) + (startJump ? 1 : 0);
      return Math.min(jumps, step) / jumps;
    };
  }
  const linear = LINEAR_RE.exec(text);
  return linear ? linearStops(linear[1]) : null;
}
