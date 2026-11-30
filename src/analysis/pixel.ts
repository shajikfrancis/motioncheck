/**
 * Estimates motion from decoded frames. Assumes opaque shapes over a flat background
 * that stay apart from each other. Everything it reports is an estimate.
 */
import { round } from "../core/simplify.js";
import { findStagger } from "../core/stagger.js";
import { MOTION_FORMAT, MOTION_VERSION, type MotionDoc, type MotionElement, type Property, type Sample, type SourceInfo, type Track } from "../core/types.js";
import type { Image } from "../media/png.js";
import { VERSION } from "../version.js";
import { estimatedTrack, isMoving, PIXEL_THRESHOLDS } from "./fit.js";
import { borderColor, components, contrastMap, measureShape, NOISE, principalAxis, type ShapeMeasure } from "./regions.js";

const MAX_ELEMENTS = 24;
const MIN_AREA = 80;

export interface PixelInput {
  source: SourceInfo;
  times: number[];
  load(index: number): Image;
}

export function analyzePixels(input: PixelInput): MotionDoc {
  const { times, source } = input;
  const first = input.load(0);
  const { width, height } = first;
  const warnings: string[] = [
    "Pixel analysis estimates every value. Original easing, CSS values, element names and layering are unavailable from video.",
  ];
  const background = borderColor(input.load(times.length - 1));
  if (background.share < 0.9) {
    warnings.push("The frame border is not one flat colour. Estimates assume a flat background; use --region to choose a cleaner area.");
  }

  // Union of everything that is ever foreground, and the pixels that change at all.
  const union = new Uint8Array(width * height);
  const changed = new Uint8Array(width * height);
  const maps: Uint8Array[] = [];
  for (let f = 0; f < times.length; f++) {
    const map = contrastMap(f === 0 ? first : input.load(f), background.color);
    for (let p = 0; p < map.length; p++) {
      if (map[p] > NOISE) union[p] = 1;
      if (f > 0 && Math.abs(map[p] - maps[0][p]) > NOISE) changed[p] = 1;
    }
    maps.push(map);
  }

  let found = components(union, width, height).filter((c) => c.pixels.length >= MIN_AREA);
  const total = found.length;
  found = found.filter((c) => c.pixels.reduce((n, p) => n + changed[p], 0) >= Math.max(12, c.pixels.length * 0.005));
  if (total > found.length) warnings.push(`${total - found.length} shape(s) did not change and were left out.`);
  if (found.length > MAX_ELEMENTS) {
    warnings.push(`${found.length} changing shapes found; only the ${MAX_ELEMENTS} largest are reported. Use --region to focus.`);
    found = found.sort((a, b) => b.pixels.length - a.pixels.length).slice(0, MAX_ELEMENTS);
  }
  // Reading order: top to bottom in rows, then left to right.
  found.sort((a, b) => {
    const ay = a.rect.y + a.rect.height / 2;
    const by = b.rect.y + b.rect.height / 2;
    return Math.abs(ay - by) > Math.min(a.rect.height, b.rect.height) / 2 ? ay - by : a.rect.x - b.rect.x;
  });
  if (!found.length) warnings.push("No moving shape was found. Check the time range and region.");

  const stepMs = 1000 / source.fps;
  const elements: MotionElement[] = [];
  for (const component of found) {
    const measures = maps.map((map) => measureShape(map, width, component.pixels));
    // The reference is the most solid, fully formed view; later frames win ties (entrances settle at the end).
    let ref = -1;
    let score = 0;
    measures.forEach((m, i) => {
      if (m && m.peak * m.area >= score * 0.995) {
        score = Math.max(score, m.peak * m.area);
        ref = i;
      }
    });
    if (ref < 0) continue;
    // Prefer the final frame whenever the element ends fully visible.
    const lastMeasure = measures[measures.length - 1];
    if (lastMeasure && lastMeasure.peak * lastMeasure.area >= score * 0.93) ref = measures.length - 1;
    const rest = measures[ref] as ShapeMeasure;
    const restSize = rest.mxx + rest.myy;
    const restAxis = principalAxis(rest);
    const rotationUsable = restAxis.elongation > 1.35;

    const series = (pick: (m: ShapeMeasure) => number): Sample[] => times.map((t, i) => ({ t, v: measures[i] ? pick(measures[i]!) : null }));
    const opacity: Sample[] = times.map((t, i) => ({ t, v: measures[i] ? Math.min(1, measures[i]!.peak / rest.peak) : 0 }));
    // Faint outlines are dominated by noise, so geometry is only read when reasonably visible.
    const geometry = (pick: (m: ShapeMeasure) => number): Sample[] =>
      series(pick).map((s, i) => ({ t: s.t, v: measures[i] && measures[i]!.peak / rest.peak > 0.12 ? s.v : null }));

    const candidates: { property: Property; samples: Sample[]; rest: number }[] = [
      { property: "translateX", samples: geometry((m) => m.cx - rest.cx), rest: 0 },
      { property: "translateY", samples: geometry((m) => m.cy - rest.cy), rest: 0 },
      { property: "scale", samples: geometry((m) => Math.sqrt((m.mxx + m.myy) / restSize)), rest: 1 },
      { property: "opacity", samples: opacity, rest: 1 },
    ];
    if (rotationUsable) {
      candidates.push({
        property: "rotate",
        samples: geometry((m) => {
          let delta = principalAxis(m).angle - restAxis.angle;
          while (delta > 90) delta -= 180;
          while (delta < -90) delta += 180;
          return delta;
        }),
        rest: 0,
      });
    }
    const tracks: Track[] = [];
    // The fade is fitted first: it is the only thing observable while an element is still invisible.
    candidates.sort((a, b) => Number(b.property === "opacity") - Number(a.property === "opacity"));
    let fade: Track | undefined;
    for (const c of candidates) {
      if (!isMoving(c.samples, c.property, PIXEL_THRESHOLDS)) continue;
      const track = estimatedTrack(c.property, c.samples, c.rest, stepMs, fade);
      if (c.property === "opacity") fade = track;
      if (c.property === "opacity") {
        track.notes = [...(track.notes ?? []), "Relative to the element's most solid frame, taken to be fully opaque. A colour change would also read as opacity."];
      }
      if (c.property === "rotate") track.notes = [...(track.notes ?? []), "From the shape's principal axis, so turns of more than 90 degrees cannot be told apart."];
      tracks.push(track);
    }
    if (!tracks.length) continue;

    const unavailable: MotionElement["unavailable"] = [
      { property: "css", reason: "Video has no record of the CSS properties, values or easing that produced it." },
    ];
    if (!rotationUsable) unavailable.push({ property: "rotate", reason: "The shape has no clear long axis, so rotation cannot be estimated reliably." });

    const id = `el-${elements.length + 1}`;
    elements.push({
      id,
      name: id,
      selector: `[data-motion="${id}"]`,
      bounds: {
        value: { x: round(rest.box.x, 1), y: round(rest.box.y, 1), width: round(rest.box.width, 1), height: round(rest.box.height, 1) },
        provenance: "estimated",
        note: `Outline measured at ${times[ref]} ms.`,
      },
      tracks,
      unavailable,
    });
  }

  const hex = "#" + background.color.map((n) => n.toString(16).padStart(2, "0")).join("");
  return {
    format: MOTION_FORMAT,
    version: MOTION_VERSION,
    generator: { name: "framesleuth", version: VERSION, method: "pixel-estimation" },
    source: { ...source, background: hex },
    timeline: { durationMs: source.range.endMs },
    elements,
    stagger: findStagger(elements),
    warnings,
  };
}
