/** Compares two Motion JSON documents. Browser safe: the viewer runs it on edited motion. */
import { valueAt } from "../core/evaluate.js";
import { round } from "../core/simplify.js";
import { UNITS, type MotionDoc, type MotionElement, type Property, type Provenance, type Track } from "../core/types.js";

export interface Tolerances {
  timingMs: number;
  positionPx: number;
  scale: number;
  rotateDeg: number;
  opacity: number;
}

export const DEFAULT_TOLERANCES: Tolerances = { timingMs: 20, positionPx: 1, scale: 0.01, rotateDeg: 1, opacity: 0.03 };
/** Floors used when either side was estimated from pixels. */
export const PIXEL_TOLERANCES: Tolerances = { timingMs: 20, positionPx: 2, scale: 0.03, rotateDeg: 3, opacity: 0.08 };

export interface TimingDelta {
  referenceMs: number;
  candidateMs: number;
  /** candidate minus reference */
  deltaMs: number;
  toleranceMs: number;
  exceeds: boolean;
}

export interface TrackComparison {
  property: Property;
  status: "match" | "differs" | "missing-in-candidate" | "extra-in-candidate";
  provenance: { reference: Provenance | null; candidate: Provenance | null };
  delay: TimingDelta | null;
  duration: TimingDelta | null;
  end: TimingDelta | null;
  easing: { reference: string | null; candidate: string | null; note: string } | null;
  value: { maxError: number; atMs: number; rmse: number; tolerance: number; comparedAt: number; basis: "samples" | "curves"; unit: string } | null;
}

export interface ElementComparison {
  referenceId: string;
  candidateId: string;
  matchedBy: "id" | "position" | "explicit";
  tracks: TrackComparison[];
  /** Distance between the two animated positions, translate and resting box together. */
  positionError: { maxPx: number; rmsePx: number; atMs: number } | null;
  restingOffsetPx: number | null;
}

export interface Difference {
  elementId: string;
  property: string;
  kind: "delay" | "duration" | "end" | "value" | "position" | "missing" | "extra" | "unmatched-element";
  atMs: number | null;
  /** Error divided by its tolerance, for ranking. */
  severity: number;
  message: string;
}

export interface MotionOptions extends Partial<Tolerances> {
  /** Compare timing and values only: resting layout and position are expected to differ. */
  ignoreLayout?: boolean;
  /** Explicit pairs, reference id to candidate id. They take priority over automatic matching. */
  matches?: Record<string, string>;
}

export interface MotionComparison {
  tolerances: Tolerances;
  elements: ElementComparison[];
  unmatchedReference: string[];
  unmatchedCandidate: string[];
  differences: Difference[];
  notes: string[];
}

const centre = (e: MotionElement) =>
  e.bounds.value ? { x: e.bounds.value.x + e.bounds.value.width / 2, y: e.bounds.value.y + e.bounds.value.height / 2 } : null;

function matchElements(reference: MotionDoc, candidate: MotionDoc, matches: Record<string, string>) {
  const pairs: { ref: MotionElement; cand: MotionElement; by: "id" | "position" | "explicit" }[] = [];
  const free = new Set(candidate.elements);
  const pending: MotionElement[] = [];
  const explicit = new Set<MotionElement>();
  for (const [referenceId, candidateId] of Object.entries(matches)) {
    const ref = reference.elements.find((e) => e.id === referenceId);
    const cand = [...free].find((e) => e.id === candidateId);
    if (!ref || !cand || explicit.has(ref)) throw new Error(`Cannot match ${referenceId}=${candidateId}: check both ids; each can be used once.`);
    free.delete(cand);
    explicit.add(ref);
    pairs.push({ ref, cand, by: "explicit" });
  }
  // Ids from data-motion are stable; ids numbered by pixel analysis are only reading order.
  const named = (doc: MotionDoc) => doc.generator.method === "dom-sampling";
  for (const ref of reference.elements) {
    if (explicit.has(ref)) continue;
    const same = named(reference) && named(candidate) ? [...free].find((c) => c.id === ref.id) : undefined;
    if (same) {
      free.delete(same);
      pairs.push({ ref, cand: same, by: "id" });
    } else pending.push(ref);
  }
  const options: { ref: MotionElement; cand: MotionElement; distance: number }[] = [];
  for (const ref of pending) {
    for (const cand of free) {
      const a = centre(ref);
      const b = centre(cand);
      if (!a || !b) continue;
      const size = ref.bounds.value!;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance <= Math.max(24, Math.min(size.width, size.height) / 2)) options.push({ ref, cand, distance });
    }
  }
  const taken = new Set<MotionElement>();
  for (const o of options.sort((a, b) => a.distance - b.distance)) {
    if (!free.has(o.cand) || taken.has(o.ref)) continue;
    free.delete(o.cand);
    taken.add(o.ref);
    pairs.push({ ref: o.ref, cand: o.cand, by: "position" });
  }
  return {
    pairs: pairs.sort((a, b) => reference.elements.indexOf(a.ref) - reference.elements.indexOf(b.ref)),
    unmatchedReference: pending.filter((p) => !taken.has(p)),
    unmatchedCandidate: [...free],
  };
}

export function isEdited(track: Track): boolean {
  return (
    track.delayMs.provenance === "authored" ||
    track.durationMs.provenance === "authored" ||
    track.easing.provenance === "authored" ||
    track.keyframes.some((k) => k.provenance === "authored")
  );
}

/**
 * Value pairs to compare. Observed samples at identical timestamps are preferred; edited
 * tracks no longer match their samples, so then the curves are evaluated instead.
 */
function pairedValues(ref: Track, cand: Track, grid: number[]) {
  if (!isEdited(ref) && !isEdited(cand) && ref.samples.values.length && cand.samples.values.length) {
    const other = new Map(cand.samples.values.map((s) => [s.t.toFixed(1), s.v]));
    const pairs = ref.samples.values.flatMap((s) => {
      const b = other.get(s.t.toFixed(1));
      return s.v === null || b === null || b === undefined ? [] : [{ t: s.t, a: s.v, b }];
    });
    if (pairs.length) return { basis: "samples" as const, pairs };
  }
  return { basis: "curves" as const, pairs: grid.map((t) => ({ t, a: valueAt(ref, t), b: valueAt(cand, t) })) };
}

function timeGrid(reference: MotionDoc): number[] {
  const { startMs, endMs } = reference.source.range;
  const step = 1000 / reference.source.fps;
  const out: number[] = [];
  for (let k = Math.ceil(startMs / step - 1e-6); k * step <= endMs + 1e-3; k++) out.push(Math.round(k * step * 1000) / 1000);
  return out;
}

function valueTolerance(property: Property, t: Tolerances): number {
  if (property === "opacity") return t.opacity;
  if (property === "rotate") return t.rotateDeg;
  return property.startsWith("translate") ? t.positionPx : t.scale;
}

export function compareMotion(reference: MotionDoc, candidate: MotionDoc, options: MotionOptions = {}): MotionComparison {
  const { ignoreLayout = false, matches = {}, ...overrides } = options;
  const pixel = [reference, candidate].some((d) => d.generator.method === "pixel-estimation");
  const tolerances: Tolerances = { ...(pixel ? PIXEL_TOLERANCES : DEFAULT_TOLERANCES), ...overrides };
  const grid = timeGrid(reference);
  const { pairs, unmatchedReference, unmatchedCandidate } = matchElements(reference, candidate, matches);
  const differences: Difference[] = [];
  const notes: string[] = [];
  if (ignoreLayout) notes.push("Motion only: resting layout, position error and pixels were not compared.");
  if (pixel) notes.push("At least one side is estimated from pixels, so value tolerances are wider and timing allows each estimate's uncertainty.");

  const elements: ElementComparison[] = pairs.map(({ ref, cand, by }) => {
    const properties = [...new Set([...ref.tracks, ...cand.tracks].map((t) => t.property))];
    const tracks: TrackComparison[] = properties.map((property) => {
      const a = ref.tracks.find((t) => t.property === property);
      const b = cand.tracks.find((t) => t.property === property);
      const provenance = { reference: a?.delayMs.provenance ?? null, candidate: b?.delayMs.provenance ?? null };
      if (!a || !b) {
        const status = a ? "missing-in-candidate" : "extra-in-candidate";
        differences.push({
          elementId: ref.id,
          property,
          kind: a ? "missing" : "extra",
          atMs: (a ?? b)!.delayMs.value,
          severity: 100,
          message: `${ref.id} ${property}: ${a ? "animates in the reference but not in the candidate" : "animates in the candidate but not in the reference"}.`,
        });
        return { property, status, provenance, delay: null, duration: null, end: null, easing: null, value: null };
      }
      const timing = (label: "delay" | "duration" | "end", av: number, bv: number, uncertainty: number): TimingDelta => {
        const toleranceMs = round(Math.max(tolerances.timingMs, uncertainty), 1);
        const deltaMs = round(bv - av, 1);
        const exceeds = Math.abs(deltaMs) > toleranceMs;
        if (exceeds) {
          const what = label === "delay" ? "starts" : label === "end" ? "ends" : "lasts";
          const how = label === "duration" ? (deltaMs > 0 ? "longer" : "shorter") : deltaMs > 0 ? "later" : "earlier";
          differences.push({
            elementId: ref.id,
            property,
            kind: label,
            atMs: label === "end" ? av : (a.delayMs.value ?? 0),
            severity: round(Math.abs(deltaMs) / toleranceMs, 2),
            message: `${ref.id} ${property} ${what} ${Math.abs(deltaMs)} ms ${how} (reference ${round(av, 1)} ms, candidate ${round(bv, 1)} ms, tolerance ${toleranceMs} ms).`,
          });
        }
        return { referenceMs: round(av, 1), candidateMs: round(bv, 1), deltaMs, toleranceMs, exceeds };
      };
      const unc = (x: Track, k: "delayMs" | "durationMs") => x[k].uncertaintyMs ?? 0;
      const delay = timing("delay", a.delayMs.value!, b.delayMs.value!, Math.max(unc(a, "delayMs"), unc(b, "delayMs")));
      const durationUnc = Math.max(unc(a, "durationMs"), unc(b, "durationMs"));
      const duration = timing("duration", a.durationMs.value!, b.durationMs.value!, durationUnc);
      const end = timing("end", a.delayMs.value! + a.durationMs.value!, b.delayMs.value! + b.durationMs.value!, durationUnc);

      const { basis, pairs: values } = pairedValues(a, b, grid);
      let maxError = 0;
      let atMs = values[0]?.t ?? 0;
      let squares = 0;
      for (const v of values) {
        const error = Math.abs(v.a - v.b);
        squares += error * error;
        if (error > maxError) {
          maxError = error;
          atMs = v.t;
        }
      }
      const tolerance = valueTolerance(property, tolerances);
      const value = values.length
        ? { maxError: round(maxError, 4), atMs, rmse: round(Math.sqrt(squares / values.length), 4), tolerance, comparedAt: values.length, basis, unit: UNITS[property] }
        : null;
      if (maxError > tolerance) {
        differences.push({
          elementId: ref.id,
          property,
          kind: "value",
          atMs,
          severity: round(maxError / tolerance, 2),
          message: `${ref.id} ${property} is off by up to ${round(maxError, 3)} ${UNITS[property]} at ${atMs} ms (tolerance ${tolerance}).`,
        });
      }
      const easingNote =
        a.easing.value === null || b.easing.value === null
          ? "not comparable: unavailable on one side"
          : a.easing.value === b.easing.value
            ? "same"
            : "different curve names; judge by the value error, since estimated names are not reliable";
      const differs = delay.exceeds || duration.exceeds || end.exceeds || maxError > tolerance;
      return {
        property,
        status: differs ? "differs" : "match",
        provenance,
        delay,
        duration,
        end,
        easing: { reference: a.easing.value, candidate: b.easing.value, note: easingNote },
        value,
      };
    });

    // Position error in pixels, from resting boxes plus translate curves.
    const a = centre(ref);
    const b = centre(cand);
    const restingOffsetPx = a && b ? round(Math.hypot(a.x - b.x, a.y - b.y), 2) : null;
    let positionError: ElementComparison["positionError"] = null;
    const moves = [...ref.tracks, ...cand.tracks].some((t) => t.property.startsWith("translate"));
    if (!ignoreLayout && a && b && moves) {
      const at = (e: MotionElement, property: Property, t: number) => {
        const track = e.tracks.find((x) => x.property === property);
        return track ? valueAt(track, t) : 0;
      };
      let maxPx = 0;
      let atMs = grid[0] ?? 0;
      let squares = 0;
      for (const t of grid) {
        const dx = a.x + at(ref, "translateX", t) - (b.x + at(cand, "translateX", t));
        const dy = a.y + at(ref, "translateY", t) - (b.y + at(cand, "translateY", t));
        const d = Math.hypot(dx, dy);
        squares += d * d;
        if (d > maxPx) {
          maxPx = d;
          atMs = t;
        }
      }
      positionError = { maxPx: round(maxPx, 2), rmsePx: round(Math.sqrt(squares / Math.max(1, grid.length)), 2), atMs };
    }
    if (!ignoreLayout && restingOffsetPx !== null && restingOffsetPx > tolerances.positionPx) {
      differences.push({
        elementId: ref.id,
        property: "position",
        kind: "position",
        atMs: null,
        severity: round(restingOffsetPx / tolerances.positionPx, 2),
        message: `${ref.id} rests ${restingOffsetPx} px away from the reference position.`,
      });
    }
    return { referenceId: ref.id, candidateId: cand.id, matchedBy: by, tracks, positionError, restingOffsetPx: ignoreLayout ? null : restingOffsetPx };
  });

  for (const [list, side] of [[unmatchedReference, "reference"], [unmatchedCandidate, "candidate"]] as const) {
    for (const e of list) {
      differences.push({
        elementId: e.id,
        property: "element",
        kind: "unmatched-element",
        atMs: null,
        severity: 100,
        message: `${e.id} appears only in the ${side}.`,
      });
    }
  }

  return {
    tolerances,
    elements,
    unmatchedReference: unmatchedReference.map((e) => e.id),
    unmatchedCandidate: unmatchedCandidate.map((e) => e.id),
    differences: differences.sort((x, y) => y.severity - x.severity),
    notes,
  };
}
