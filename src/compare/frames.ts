/** Pixel comparison of two frame sets at identical timestamps. No resizing and no auto-alignment. */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { FrameRef } from "../media/frame-set.js";
import { readPng, writePng, type Image } from "../media/png.js";
import { round } from "../core/simplify.js";

export interface FrameTolerances {
  /** A pixel counts as changed when any channel differs by more than this (0 to 255). */
  pixel: number;
  /** A frame differs when more than this fraction of its pixels changed. */
  changedRatio: number;
}

export const DEFAULT_FRAME_TOLERANCES: FrameTolerances = { pixel: 8, changedRatio: 0.001 };

export interface FrameScore {
  t: number;
  /** Mean absolute colour error over all pixels, 0 to 1. */
  meanAbsoluteError: number;
  /** Fraction of pixels that changed by more than the pixel tolerance, 0 to 1. */
  changedRatio: number;
}

export interface FrameComparison {
  tolerances: FrameTolerances;
  compared: number;
  differing: number;
  firstDifferenceMs: number | null;
  maxChangedRatio: number;
  meanAbsoluteError: number;
  onlyInReference: number[];
  onlyInCandidate: number[];
  worst: (FrameScore & { diffImage: string })[];
  frames: FrameScore[];
}

export function scoreFrame(a: Image, b: Image, pixelTolerance: number, diff?: Uint8Array): Omit<FrameScore, "t"> {
  if (a.width !== b.width || a.height !== b.height) throw new Error("Frame sizes differ");
  let total = 0;
  let changed = 0;
  const pixels = a.width * a.height;
  for (let i = 0; i < pixels * 4; i += 4) {
    const r = Math.abs(a.data[i] - b.data[i]);
    const g = Math.abs(a.data[i + 1] - b.data[i + 1]);
    const blue = Math.abs(a.data[i + 2] - b.data[i + 2]);
    total += r + g + blue;
    const differs = Math.max(r, g, blue) > pixelTolerance;
    if (differs) changed++;
    if (diff) {
      // Faded reference underneath, changed pixels in magenta.
      const grey = 180 + (a.data[i] * 0.2126 + a.data[i + 1] * 0.7152 + a.data[i + 2] * 0.0722) * 0.29;
      diff[i] = differs ? 230 : grey;
      diff[i + 1] = differs ? 0 : grey;
      diff[i + 2] = differs ? 150 : grey;
      diff[i + 3] = 255;
    }
  }
  return { meanAbsoluteError: round(total / (pixels * 3 * 255), 6), changedRatio: round(changed / pixels, 6) };
}

export function compareFrames(
  reference: { dir: string; frames: FrameRef[] },
  candidate: { dir: string; frames: FrameRef[] },
  outDir: string,
  tolerances: FrameTolerances = DEFAULT_FRAME_TOLERANCES,
  worstCount = 5,
): FrameComparison {
  const key = (t: number) => t.toFixed(1);
  const others = new Map(candidate.frames.map((f) => [key(f.t), f]));
  const pairs = reference.frames.flatMap((a) => {
    const b = others.get(key(a.t));
    return b ? [{ t: a.t, a, b }] : [];
  });
  const matched = new Set(pairs.map((p) => key(p.t)));
  const frames: FrameScore[] = pairs.map((p) => ({
    t: p.t,
    ...scoreFrame(readPng(join(reference.dir, p.a.file)), readPng(join(candidate.dir, p.b.file)), tolerances.pixel),
  }));
  const bad = frames.filter((f) => f.changedRatio > tolerances.changedRatio);

  const diffDir = join(outDir, "diff");
  rmSync(diffDir, { recursive: true, force: true });
  const ranked = [...bad].sort((x, y) => y.changedRatio - x.changedRatio || y.meanAbsoluteError - x.meanAbsoluteError || x.t - y.t).slice(0, worstCount);
  if (ranked.length) mkdirSync(diffDir, { recursive: true });
  const worst = ranked.map((score, i) => {
    const pair = pairs.find((p) => p.t === score.t)!;
    const a = readPng(join(reference.dir, pair.a.file));
    const data = new Uint8Array(a.width * a.height * 4);
    scoreFrame(a, readPng(join(candidate.dir, pair.b.file)), tolerances.pixel, data);
    const diffImage = `diff/${i + 1}-${Math.round(score.t)}ms.png`;
    writePng(join(outDir, diffImage), { width: a.width, height: a.height, data });
    return { ...score, diffImage };
  });

  return {
    tolerances,
    compared: frames.length,
    differing: bad.length,
    firstDifferenceMs: bad.length ? bad[0].t : null,
    maxChangedRatio: Math.max(0, ...frames.map((f) => f.changedRatio)),
    meanAbsoluteError: frames.length ? round(frames.reduce((s, f) => s + f.meanAbsoluteError, 0) / frames.length, 6) : 0,
    onlyInReference: reference.frames.filter((f) => !matched.has(key(f.t))).map((f) => f.t),
    onlyInCandidate: candidate.frames.filter((f) => !matched.has(key(f.t))).map((f) => f.t),
    worst,
    frames,
  };
}
