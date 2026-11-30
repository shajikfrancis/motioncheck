/**
 * Motion JSON, format version 1. See docs/motion-json.md.
 * This file (and all of src/core) must stay browser safe: no Node imports.
 */

export const MOTION_FORMAT = "framesleuth.motion";
export const MOTION_VERSION = "1.0";

/**
 * measured    read directly from the source (browser computed style, declared animation, media metadata)
 * estimated   inferred from samples or pixels; carries uncertainty
 * unavailable the source cannot support this value; the value itself is null
 * authored    typed or changed by a person after analysis; no longer evidence about the source
 */
export type Provenance = "measured" | "estimated" | "unavailable" | "authored";

export type Property = "translateX" | "translateY" | "scale" | "scaleX" | "scaleY" | "rotate" | "opacity";

export const PROPERTIES: Property[] = ["translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity"];

export const UNITS: Record<Property, "px" | "ratio" | "deg" | "alpha"> = {
  translateX: "px",
  translateY: "px",
  scale: "ratio",
  scaleX: "ratio",
  scaleY: "ratio",
  rotate: "deg",
  opacity: "alpha",
};

export type Confidence = "high" | "medium" | "low";

export interface Labelled<T> {
  value: T | null;
  provenance: Provenance;
  /** Plus/minus bound on a time value, in milliseconds. */
  uncertaintyMs?: number;
  note?: string;
}

export interface EasingFit {
  /** Root mean square error of the fit, as a fraction of the value range. */
  rmse: number;
  confidence: Confidence;
  /** Other easings that explain the samples about as well. */
  alternatives: { easing: string; rmse: number }[];
}

export interface Keyframe {
  /** Position inside the track: 0 is delay, 1 is delay + duration. */
  offset: number;
  value: number;
  provenance: Provenance;
  /** CSS easing for the segment that starts at this keyframe. Omitted means linear. */
  easing?: string;
}

export interface Sample {
  /** Milliseconds from t = 0 (the trigger, or the start of the media file). */
  t: number;
  /** null when the value could not be observed at this time. */
  v: number | null;
}

export interface Track {
  property: Property;
  unit: "px" | "ratio" | "deg" | "alpha";
  delayMs: Labelled<number>;
  durationMs: Labelled<number>;
  /** Overall easing when one curve describes the whole track. */
  easing: Labelled<string> & { fit?: EasingFit };
  keyframes: Keyframe[];
  /** Observations the track was built from. Provenance applies to every sample. */
  samples: { provenance: Provenance; values: Sample[] };
  notes?: string[];
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MotionElement {
  id: string;
  name: string;
  /** CSS selector exporters attach the motion to. */
  selector: string;
  /** Resting box relative to the inspected region: CSS px for pages, media px for video and GIF (the unit of translate). */
  bounds: Labelled<Rect>;
  tracks: Track[];
  /** Properties that could not be analysed, with the reason. */
  unavailable: { property: string; reason: string }[];
}

export type SourceKind = "page" | "video" | "gif";
export type Trigger = "load" | "hover" | "click";

export interface CaptureSettings {
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  trigger: Trigger;
  target: string | null;
  colorScheme: "light" | "dark";
  reducedMotion: "no-preference" | "reduce";
  browser: string;
  clock: "virtual-seek";
}

export interface SourceInfo {
  kind: SourceKind;
  /** File or page name only. Absolute paths are never stored. */
  name: string;
  /** SHA-256 of the input file (the HTML entry file for pages). */
  sha256: string | null;
  frame: { width: number; height: number };
  fps: number;
  nativeFps: number | null;
  nativeDurationMs: number | null;
  range: { startMs: number; endMs: number };
  region: Rect | null;
  background: string | null;
  /** null for imported media: its capture conditions are unknown. */
  capture: CaptureSettings | null;
}

export interface Stagger {
  property: Property;
  elements: string[];
  delaysMs: number[];
  stepsMs: number[];
  meanStepMs: number;
  uniform: boolean;
  provenance: Provenance;
}

export interface MotionDoc {
  format: typeof MOTION_FORMAT;
  version: string;
  generator: { name: "framesleuth"; version: string; method: "dom-sampling" | "pixel-estimation" };
  source: SourceInfo;
  timeline: { durationMs: number };
  elements: MotionElement[];
  stagger: Stagger[];
  warnings: string[];
}
