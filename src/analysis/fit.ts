/** Estimating timing and easing from observed samples. */
import { FIT_CANDIDATES, parseEasing } from "../core/easing.js";
import { round, simplify } from "../core/simplify.js";
import { UNITS, type Confidence, type Property, type Sample, type Track } from "../core/types.js";

/** Smallest change that counts as movement, and the error allowed when simplifying. */
export interface Thresholds {
  constant: Record<Property, number>;
  tolerance: Record<Property, number>;
}

export const DOM_THRESHOLDS: Thresholds = {
  constant: { translateX: 0.05, translateY: 0.05, scale: 0.0005, scaleX: 0.0005, scaleY: 0.0005, rotate: 0.05, opacity: 0.002 },
  tolerance: { translateX: 0.35, translateY: 0.35, scale: 0.003, scaleX: 0.003, scaleY: 0.003, rotate: 0.35, opacity: 0.008 },
};

export const PIXEL_THRESHOLDS: Thresholds = {
  constant: { translateX: 1.2, translateY: 1.2, scale: 0.02, scaleX: 0.02, scaleY: 0.02, rotate: 2, opacity: 0.06 },
  tolerance: { translateX: 0.8, translateY: 0.8, scale: 0.012, scaleX: 0.012, scaleY: 0.012, rotate: 1.5, opacity: 0.04 },
};

export function valueRange(values: number[]): number {
  return Math.max(...values) - Math.min(...values);
}

export function isMoving(samples: Sample[], property: Property, thresholds: Thresholds): boolean {
  const values = samples.filter((s) => s.v !== null).map((s) => s.v!);
  return values.length > 1 && valueRange(values) > thresholds.constant[property];
}

interface Window {
  from: number;
  to: number;
}

/** First and last samples that bound the change. */
function changeWindow(observed: { t: number; v: number }[], epsilon: number): Window {
  const first = observed[0].v;
  const last = observed[observed.length - 1].v;
  let from = 0;
  while (from < observed.length - 1 && Math.abs(observed[from + 1].v - first) <= epsilon) from++;
  let to = observed.length - 1;
  while (to > 0 && Math.abs(observed[to - 1].v - last) <= epsilon) to--;
  // A value that returns to where it began (a pulse): `to` can sit before `from`.
  if (to <= from) to = observed.length - 1;
  return { from, to };
}

/**
 * A track whose keyframes are the observed samples, thinned out, joined by straight lines.
 * Nothing is claimed about the original easing.
 */
export function polylineTrack(
  property: Property,
  samples: Sample[],
  thresholds: Thresholds,
  stepMs: number,
  valueProvenance: "measured" | "estimated",
  easingNote: string,
): Track {
  const observed = samples.filter((s): s is { t: number; v: number } => s.v !== null);
  const { from, to } = changeWindow(observed, thresholds.constant[property] / 2);
  const slice = observed.slice(from, to + 1);
  const delay = slice[0].t;
  const duration = slice[slice.length - 1].t - delay;
  const points = simplify(slice.map((s) => ({ x: s.t, y: s.v })), thresholds.tolerance[property]);
  const notes: string[] = [];
  if (from === 0 && observed.length > 1 && Math.abs(observed[1].v - observed[0].v) > thresholds.constant[property] / 2) {
    notes.push("Already changing at the first observed sample, so the real start may be earlier.");
  }
  if (to === observed.length - 1 && Math.abs(observed[to].v - observed[to - 1].v) > thresholds.constant[property] / 2) {
    notes.push("Still changing at the last sample, so the real end may be later.");
  }
  return {
    property,
    unit: UNITS[property],
    delayMs: { value: round(delay), provenance: "estimated", uncertaintyMs: round(stepMs) },
    durationMs: { value: round(duration), provenance: "estimated", uncertaintyMs: round(stepMs * 2) },
    easing: { value: null, provenance: "unavailable", note: easingNote },
    keyframes: points.map((p) => ({
      offset: duration ? round((p.x - delay) / duration, 4) : 1,
      value: round(p.y, 4),
      provenance: valueProvenance,
    })),
    samples: { provenance: valueProvenance, values: samples.map((s) => ({ t: s.t, v: s.v === null ? null : round(s.v, 4) })) },
    ...(notes.length ? { notes } : {}),
  };
}

export interface CurveFit {
  easing: string;
  startMs: number;
  endMs: number;
  from: number;
  to: number;
  /** Normalised by the size of the change. */
  rmse: number;
}

export interface FitOptions {
  /** The start value, when it was observed (a fade that begins at zero). */
  from?: number;
  /** Fixed timing and curve borrowed from another track; only the start value is solved. */
  shared?: { easing: string; startMs: number; endMs: number };
}

/**
 * Fits `value = to + (from - to) * (1 - ease(progress))` with a known end value `to`.
 * Returns one best result per candidate curve, best first.
 */
export function fitCurve(observed: { t: number; v: number }[], to: number, stepMs: number, options: FitOptions = {}): CurveFit[] {
  const range = Math.max(...observed.map((s) => Math.abs(s.v - to)));
  if (observed.length < 4 || range === 0) return [];
  const evaluate = (easing: string, start: number, end: number): CurveFit | null => {
    const ease = parseEasing(easing)!;
    const shape = observed.map((s) => 1 - ease(Math.min(1, Math.max(0, (s.t - start) / (end - start)))));
    let delta: number;
    if (options.from !== undefined) delta = options.from - to;
    else {
      let top = 0;
      let bottom = 0;
      for (let i = 0; i < observed.length; i++) {
        top += (observed[i].v - to) * shape[i];
        bottom += shape[i] * shape[i];
      }
      if (bottom < 1e-9) return null;
      delta = top / bottom;
      if (Math.abs(delta) > range * 2.5) return null;
    }
    let error = 0;
    for (let i = 0; i < observed.length; i++) error += (observed[i].v - to - delta * shape[i]) ** 2;
    return { easing, startMs: start, endMs: end, from: to + delta, to, rmse: Math.sqrt(error / observed.length) / range };
  };
  if (options.shared) {
    const fit = evaluate(options.shared.easing, options.shared.startMs, options.shared.endMs);
    return fit ? [fit] : [];
  }
  const epsilon = range * 0.02;
  let onset = 0;
  while (onset < observed.length - 1 && Math.abs(observed[onset + 1].v - observed[0].v) <= epsilon) onset++;
  let settled = observed.length - 1;
  while (settled > 0 && Math.abs(observed[settled - 1].v - to) <= epsilon) settled--;
  const onsetT = observed[onset].t;
  const endT = observed[settled].t;
  const best: CurveFit[] = [];
  for (const easing of FIT_CANDIDATES) {
    let top: CurveFit | null = null;
    for (let start = Math.max(0, onsetT - stepMs * 3); start <= onsetT + stepMs; start += stepMs / 4) {
      // Slow-finishing curves look settled well before they end.
      for (let end = endT - stepMs; end <= endT + stepMs * 14; end += stepMs / 2) {
        if (end - start < stepMs * 2) continue;
        const fit = evaluate(easing, start, end);
        if (fit && (!top || fit.rmse < top.rmse)) top = fit;
      }
    }
    if (top) best.push(top);
  }
  return best.sort((a, b) => a.rmse - b.rmse);
}

/** Above this normalised error, no single candidate curve is claimed. */
export const MAX_FIT_RMSE = 0.06;

/**
 * An estimated track: a fitted curve when one explains the samples, otherwise a polyline.
 *
 * `fade` is the element's fitted opacity track. When the element is invisible at first,
 * its movement cannot be seen starting. Rather than guess freely, the movement is assumed
 * to share the fade's timing, and only if that explains the visible samples.
 */
export function estimatedTrack(property: Property, samples: Sample[], restValue: number, stepMs: number, fade?: Track): Track {
  const observed = samples.filter((s): s is { t: number; v: number } => s.v !== null);
  const hiddenBefore = samples.length > 0 && samples[0].v === null;
  const hiddenFade = property === "opacity" && observed[0].v <= PIXEL_THRESHOLDS.constant.opacity;
  const endsAtRest = Math.abs(observed[observed.length - 1].v - restValue) <= PIXEL_THRESHOLDS.constant[property];
  const unfitted = (why: string) => {
    const track = polylineTrack(property, samples, PIXEL_THRESHOLDS, stepMs, "estimated", why);
    if (hiddenBefore) {
      track.notes = [...(track.notes ?? []), "Invisible at first: movement before the element appeared is unavailable, so this starts at the first visible value."];
    }
    return track;
  };
  const none = "No single candidate curve explains the samples; keyframes follow the estimated values with straight lines.";

  let fits: CurveFit[] = [];
  let borrowed = false;
  if (endsAtRest && hiddenBefore) {
    const easing = fade?.easing.value;
    if (!easing) return unfitted("The element was invisible at first and has no fitted fade to take timing from.");
    const startMs = fade.delayMs.value!;
    fits = fitCurve(observed, restValue, stepMs, { shared: { easing, startMs, endMs: startMs + fade.durationMs.value! } });
    const absolute = fits[0] ? fits[0].rmse * Math.max(...observed.map((s) => Math.abs(s.v - restValue))) : Infinity;
    if (!fits[0] || absolute > PIXEL_THRESHOLDS.tolerance[property]) {
      return unfitted("The visible samples do not share the fade's timing, and the hidden part cannot be estimated.");
    }
    borrowed = true;
  } else if (endsAtRest) {
    fits = fitCurve(observed, restValue, stepMs, hiddenFade ? { from: 0 } : {});
  }
  const best = fits[0];
  if (!best || (!borrowed && best.rmse > MAX_FIT_RMSE)) return unfitted(none);

  const alternatives = fits
    .slice(1)
    .filter((f) => f.rmse <= best.rmse * 1.5 + 0.006)
    .slice(0, 3)
    .map((f) => ({ easing: f.easing, rmse: round(f.rmse, 4) }));
  const confidence: Confidence = borrowed
    ? "low"
    : best.rmse < 0.02 && alternatives.length === 0
      ? "high"
      : best.rmse < 0.035 && alternatives.length <= 2
        ? "medium"
        : "low";
  // Rival curves that disagree on timing widen the uncertainty beyond one frame.
  const rivals = fits.filter((f) => f.rmse <= best.rmse * 1.5 + 0.006);
  const spread = (pick: (f: CurveFit) => number) => Math.max(0, ...rivals.map((f) => Math.abs(pick(f) - pick(best))));
  const delayUncertainty = borrowed ? fade!.delayMs.uncertaintyMs! : Math.max(stepMs, spread((f) => f.startMs));
  const durationUncertainty = borrowed ? fade!.durationMs.uncertaintyMs! : Math.max(stepMs * 2, spread((f) => f.endMs - f.startMs));
  return {
    property,
    unit: UNITS[property],
    delayMs: { value: round(best.startMs, 1), provenance: "estimated", uncertaintyMs: round(delayUncertainty, 1) },
    durationMs: { value: round(best.endMs - best.startMs, 1), provenance: "estimated", uncertaintyMs: round(durationUncertainty, 1) },
    easing: {
      value: best.easing,
      provenance: "estimated",
      note: "Closest of a fixed candidate list. This is not the source's original easing, which pixels cannot reveal.",
      fit: { rmse: round(best.rmse, 4), confidence, alternatives },
    },
    keyframes: [
      { offset: 0, value: round(best.from, 3), provenance: "estimated", easing: best.easing },
      { offset: 1, value: round(best.to, 3), provenance: "estimated" },
    ],
    samples: { provenance: "estimated", values: samples.map((s) => ({ t: s.t, v: s.v === null ? null : round(s.v, 4) })) },
    ...(borrowed
      ? { notes: ["Invisible at first: timing and curve are ASSUMED to match this element's fade, and the start value is extrapolated on that assumption."] }
      : {}),
  };
}
