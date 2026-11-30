/**
 * Motion JSON may come from anywhere, and exporters turn it into CSS and JavaScript,
 * so selectors, ids and easing strings are checked strictly here.
 */
import { parseEasing } from "./easing.js";
import { MOTION_FORMAT, PROPERTIES, type MotionDoc } from "./types.js";

const PROVENANCE = ["measured", "estimated", "unavailable", "authored"];
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
// No braces, semicolons, angle brackets (other than the child combinator), comments, escapes or newlines.
const SELECTOR_RE = /^[A-Za-z0-9_\-#.\s>+~*:,()\[\]="'^$|]{1,300}$/;

export function isSafeSelector(selector: string): boolean {
  if (!SELECTOR_RE.test(selector) || /[\r\n\f]/.test(selector)) return false;
  let depth = 0;
  let quote = "";
  for (const ch of selector) {
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (depth < 0) return false;
  }
  return depth === 0 && !quote;
}

export class MotionValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid Motion JSON:\n  - ${problems.slice(0, 20).join("\n  - ")}`);
    this.name = "MotionValidationError";
  }
}

export function validateMotion(input: unknown): MotionDoc {
  const problems: string[] = [];
  const fail = (message: string) => {
    problems.push(message);
  };
  const isObject = (x: unknown): x is Record<string, any> => typeof x === "object" && x !== null && !Array.isArray(x);
  const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

  if (!isObject(input)) throw new MotionValidationError(["document is not an object"]);
  const doc = input as Record<string, any>;
  if (doc.format !== MOTION_FORMAT) fail(`format must be "${MOTION_FORMAT}"`);
  if (typeof doc.version !== "string" || !/^1\.\d+$/.test(doc.version)) fail(`unsupported version ${JSON.stringify(doc.version)}; this build reads 1.x`);
  if (!isObject(doc.generator) || !["dom-sampling", "pixel-estimation"].includes(doc.generator.method)) fail("generator.method must be dom-sampling or pixel-estimation");
  if (!isObject(doc.source)) fail("source is required");
  else {
    const s = doc.source;
    if (typeof s.name !== "string" || s.name.length > 500) fail("source.name must be a short string");
    if (!["page", "video", "gif"].includes(s.kind)) fail("source.kind must be page, video or gif");
    if (!isObject(s.frame) || !finite(s.frame.width) || !finite(s.frame.height)) fail("source.frame needs width and height");
    if (!finite(s.fps) || s.fps <= 0) fail("source.fps must be positive");
    if (!isObject(s.range) || !finite(s.range.startMs) || !finite(s.range.endMs)) fail("source.range needs startMs and endMs");
    if (s.background !== null && !(typeof s.background === "string" && /^#[0-9a-f]{6}$/i.test(s.background))) fail("source.background must be null or #rrggbb");
  }
  if (!isObject(doc.timeline) || !finite(doc.timeline.durationMs) || doc.timeline.durationMs < 0) fail("timeline.durationMs must be a non-negative number");
  if (!Array.isArray(doc.stagger)) fail("stagger must be an array");
  if (!Array.isArray(doc.warnings)) fail("warnings must be an array");
  if (!Array.isArray(doc.elements)) fail("elements must be an array");

  const labelled = (x: unknown, path: string, check: (v: unknown) => boolean) => {
    if (!isObject(x) || !PROVENANCE.includes(x.provenance)) return fail(`${path} needs a provenance of ${PROVENANCE.join(", ")}`);
    if (x.provenance === "unavailable") {
      if (x.value !== null) fail(`${path} is unavailable, so its value must be null`);
    } else if (!check(x.value)) fail(`${path} has an invalid value`);
  };

  const ids = new Set<string>();
  for (const [i, element] of (Array.isArray(doc.elements) ? doc.elements : []).entries()) {
    const at = `elements[${i}]`;
    if (!isObject(element)) {
      fail(`${at} is not an object`);
      continue;
    }
    if (typeof element.id !== "string" || !ID_RE.test(element.id)) fail(`${at}.id must match ${ID_RE.source}`);
    else if (ids.has(element.id)) fail(`${at}.id is duplicated`);
    else ids.add(element.id);
    if (typeof element.name !== "string") fail(`${at}.name must be a string`);
    if (typeof element.selector !== "string" || !isSafeSelector(element.selector)) fail(`${at}.selector is not an allowed CSS selector`);
    labelled(element.bounds, `${at}.bounds`, (v) => isObject(v) && ["x", "y", "width", "height"].every((k) => finite(v[k])));
    if (!Array.isArray(element.unavailable)) fail(`${at}.unavailable must be an array`);
    if (!Array.isArray(element.tracks)) {
      fail(`${at}.tracks must be an array`);
      continue;
    }
    const seen = new Set<string>();
    for (const [j, track] of element.tracks.entries()) {
      const tp = `${at}.tracks[${j}]`;
      if (!isObject(track) || !PROPERTIES.includes(track.property)) {
        fail(`${tp}.property must be one of ${PROPERTIES.join(", ")}`);
        continue;
      }
      if (seen.has(track.property)) fail(`${tp}.property is duplicated on this element`);
      seen.add(track.property);
      // A playable track needs concrete timing; "unavailable" belongs in element.unavailable or easing.
      for (const key of ["delayMs", "durationMs"] as const) {
        const timing = track[key];
        if (!isObject(timing) || !PROVENANCE.includes(timing.provenance) || !finite(timing.value) || timing.value < 0 || timing.value > 600000)
          fail(`${tp}.${key} needs a provenance and a number from 0 to 600000`);
      }
      labelled(track.easing, `${tp}.easing`, (v) => typeof v === "string" && parseEasing(v) !== null);
      const frames = track.keyframes;
      if (!Array.isArray(frames) || frames.length < 2 || frames.length > 2000) {
        fail(`${tp}.keyframes needs 2 to 2000 entries`);
        continue;
      }
      let previous = 0;
      for (const [k, frame] of frames.entries()) {
        const kp = `${tp}.keyframes[${k}]`;
        if (!isObject(frame) || !finite(frame.offset) || !finite(frame.value) || Math.abs(frame.value) > 1e6) {
          fail(`${kp} needs a numeric offset and value`);
          continue;
        }
        if (!PROVENANCE.includes(frame.provenance)) fail(`${kp}.provenance is invalid`);
        if (frame.offset < previous || frame.offset > 1) fail(`${kp}.offset must not decrease and must be within 0 to 1`);
        previous = frame.offset;
        if (frame.easing !== undefined && (typeof frame.easing !== "string" || !parseEasing(frame.easing))) fail(`${kp}.easing is not a supported CSS easing`);
      }
      if (frames[0]?.offset !== 0 || frames[frames.length - 1]?.offset !== 1) fail(`${tp}.keyframes must start at offset 0 and end at offset 1`);
      if (!isObject(track.samples) || !Array.isArray(track.samples.values)) fail(`${tp}.samples.values must be an array`);
      else if (!track.samples.values.every((s: any) => isObject(s) && finite(s.t) && (s.v === null || finite(s.v)))) fail(`${tp}.samples.values has an invalid sample`);
    }
  }
  if (problems.length) throw new MotionValidationError(problems);
  return input as unknown as MotionDoc;
}
