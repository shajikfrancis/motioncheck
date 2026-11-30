/** Builds Motion JSON from a page capture. */
import { valueAt } from "../core/evaluate.js";
import { parseEasing } from "../core/easing.js";
import { round } from "../core/simplify.js";
import { findStagger } from "../core/stagger.js";
import { decompose, type Decomposed } from "../core/transform.js";
import { MOTION_FORMAT, MOTION_VERSION, UNITS, type MotionDoc, type MotionElement, type Property, type Sample, type Track } from "../core/types.js";
import type { RawAnimation, RawElementSample } from "../capture/inpage.js";
import type { PageSamples } from "../capture/page-capture.js";
import { VERSION } from "../version.js";
import { DOM_THRESHOLDS, isMoving, polylineTrack } from "./fit.js";

const AFFECTS: Record<Property, string[]> = {
  translateX: ["transform", "translate"],
  translateY: ["transform", "translate"],
  scale: ["transform", "scale"],
  scaleX: ["transform", "scale"],
  scaleY: ["transform", "scale"],
  rotate: ["transform", "rotate"],
  opacity: ["opacity"],
};
const SUPPORTED_CSS = ["transform", "translate", "scale", "rotate", "opacity", "transformOrigin"];

function readValue(property: Property, sample: RawElementSample, parts: Decomposed = decompose(sample)): number {
  if (property === "opacity") return Number(sample.opacity);
  if (property === "scale") return parts.scaleX;
  return parts[property];
}

/**
 * A track taken from the browser's own description of an animation. Returns null when
 * that description cannot be expressed as Motion JSON keyframes.
 */
function declaredTrack(property: Property, animation: RawAnimation, stepMs: number): Track | null {
  if (animation.iterations !== 1 || animation.iterationStart !== 0 || animation.direction !== "normal") return null;
  if (animation.playbackRate !== 1 || !(animation.durationMs > 0)) return null;
  const frames = animation.keyframes;
  if (frames.length < 2 || frames.some((f) => !f.style)) return null;
  if (frames[0].offset !== 0 || frames[frames.length - 1].offset !== 1) return null;
  const linearEffect = animation.effectEasing === "linear";
  // An easing on the whole effect bends time across all keyframes; only the two-keyframe case maps cleanly.
  if (!linearEffect && (frames.length !== 2 || frames[0].easing !== "linear")) return null;
  const segmentEasing = (i: number) => (linearEffect ? frames[i].easing : animation.effectEasing);
  if (frames.slice(0, -1).some((_, i) => !parseEasing(segmentEasing(i)))) return null;
  const delay = animation.birthMs + animation.delayMs;
  if (delay < 0) return null;
  const timing = (value: number, extra: object = {}) => ({ value: round(value), provenance: "measured" as const, ...extra });
  const easings = new Set(frames.slice(0, -1).map((_, i) => segmentEasing(i)));
  return {
    property,
    unit: UNITS[property],
    delayMs: timing(
      delay,
      animation.birthMs === 0
        ? {}
        : {
            note: "A script or style change started this animation; its start time was observed on the virtual clock.",
            ...(animation.birthExact ? {} : { uncertaintyMs: round(stepMs) }),
          },
    ),
    durationMs: timing(animation.durationMs),
    easing:
      easings.size === 1
        ? { value: [...easings][0], provenance: "measured", note: `Declared by the ${animation.type}.` }
        : { value: null, provenance: "unavailable", note: "No single curve: segments use different easings, recorded on each keyframe." },
    keyframes: frames.map((f, i) => ({
      offset: f.offset,
      value: round(readValue(property, f.style!), 4),
      provenance: "measured" as const,
      ...(i < frames.length - 1 ? { easing: segmentEasing(i) } : {}),
    })),
    samples: { provenance: "measured", values: [] },
  };
}

/** Largest difference between the track's curve and what the browser actually rendered. */
function replayError(track: Track, samples: Sample[]): number {
  return Math.max(0, ...samples.map((s) => Math.abs(valueAt(track, s.t) - s.v!)));
}

export function analyzeDom(capture: PageSamples): MotionDoc {
  const stepMs = 1000 / capture.source.fps;
  const warnings = [...capture.warnings];
  const elements: MotionElement[] = capture.elements.map((entry) => {
    const rows = capture.samples.map((s) => ({ t: s.t, raw: s.elements[entry.id] }));
    const parts = rows.map((r) => decompose(r.raw));
    const unavailable: MotionElement["unavailable"] = [];
    const problem = parts.find((p) => p.unsupported)?.unsupported;
    if (problem) unavailable.push({ property: "transform", reason: `${problem}: translate, scale and rotate cannot describe it, so transform values here are incomplete.` });

    const uniform = parts.every((p) => Math.abs(p.scaleX - p.scaleY) < 0.001);
    const properties: Property[] = ["translateX", "translateY", ...((uniform ? ["scale"] : ["scaleX", "scaleY"]) as Property[]), "rotate", "opacity"];
    const own = capture.animations.filter((a) => a.elementId === entry.id);
    const tracks: Track[] = [];
    for (const property of properties) {
      const samples: Sample[] = rows.map((r, i) => ({ t: r.t, v: readValue(property, r.raw, parts[i]) }));
      if (!isMoving(samples, property, DOM_THRESHOLDS)) continue;
      const candidates = own.filter((a) => a.properties.some((p) => AFFECTS[property].includes(p)));
      let track = candidates.length === 1 ? declaredTrack(property, candidates[0], stepMs) : null;
      if (track && replayError(track, samples) > DOM_THRESHOLDS.tolerance[property]) track = null;
      if (track) {
        track.samples.values = samples.map((s) => ({ t: s.t, v: round(s.v!, 4) }));
        if (property === "rotate") track.notes = ["Rotation is read from the rendered matrix, so whole turns and angles beyond 180 degrees cannot be told apart."];
      } else {
        const why = candidates.length === 0
          ? "No declared CSS or Web Animation drives this property (it is probably set by script each frame)."
          : candidates.length > 1
            ? "Several animations drive this property, so no single declared easing applies."
            : "The declared animation (iterations, direction or effect easing) does not reduce to plain keyframes.";
        track = polylineTrack(property, samples, DOM_THRESHOLDS, stepMs, "measured", why);
      }
      tracks.push(track);
    }

    // Movement through layout properties (top, margin...) is real but not represented by transforms.
    const layout = (key: "width" | "height") => Math.max(...rows.map((r) => r.raw[key])) - Math.min(...rows.map((r) => r.raw[key]));
    const centres = rows.map((r, i) => ({ x: r.raw.centerX - parts[i].translateX, y: r.raw.centerY - parts[i].translateY }));
    const drift = (key: "x" | "y") => Math.max(...centres.map((c) => c[key])) - Math.min(...centres.map((c) => c[key]));
    const scaled = tracks.some((t) => t.property.startsWith("scale") || t.property === "rotate");
    if (layout("width") > 0.5 || layout("height") > 0.5) unavailable.push({ property: "size", reason: "Layout size changes over time; width and height are not Motion JSON tracks." });
    if (!scaled && (drift("x") > 1 || drift("y") > 1)) unavailable.push({ property: "layout-position", reason: "The element also moves through layout; exports will not reproduce that part." });
    const others = [...new Set(own.flatMap((a) => a.properties))].filter((p) => !SUPPORTED_CSS.includes(p));
    for (const property of others) unavailable.push({ property, reason: "Animated by the source but outside what FrameSleuth analyses." });

    const rest = rows[rows.length - 1].raw;
    const last = parts[parts.length - 1];
    return {
      ...entry,
      bounds: {
        value: {
          x: round(rest.centerX - last.translateX - rest.width / 2, 2),
          y: round(rest.centerY - last.translateY - rest.height / 2, 2),
          width: round(rest.width, 2),
          height: round(rest.height, 2),
        },
        provenance: "measured",
        note: "Untransformed layout box at the last sample, assuming a centred transform origin.",
      },
      tracks,
      unavailable,
    };
  });

  if (elements.every((e) => !e.tracks.length)) warnings.push("No tracked element moved in this time range.");

  return {
    format: MOTION_FORMAT,
    version: MOTION_VERSION,
    generator: { name: "framesleuth", version: VERSION, method: "dom-sampling" },
    source: capture.source,
    timeline: { durationMs: capture.source.range.endMs },
    elements,
    stagger: findStagger(elements),
    warnings,
  };
}
