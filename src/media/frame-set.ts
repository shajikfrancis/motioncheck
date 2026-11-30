/** A directory of numbered PNG frames with their timestamps. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SourceInfo } from "../core/types.js";

export interface FrameRef {
  /** Milliseconds from t = 0. */
  t: number;
  /** Path relative to the analysis directory. */
  file: string;
}

export interface FrameManifest {
  source: SourceInfo;
  frames: FrameRef[];
}

export const MANIFEST = "frames.json";

export function frameName(index: number): string {
  return `frames/${String(index).padStart(5, "0")}.png`;
}

/** Creates (or empties) the frames folder. Only FrameSleuth's own outputs are removed. */
export function prepareOutput(dir: string): void {
  const frames = join(dir, "frames");
  if (existsSync(frames) && !existsSync(join(dir, MANIFEST))) {
    throw new Error(`${frames} already exists but was not written by FrameSleuth; choose another --out directory`);
  }
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  writeManifest(dir, null);
}

export function writeManifest(dir: string, manifest: FrameManifest | null): void {
  writeFileSync(join(dir, MANIFEST), JSON.stringify(manifest ?? { source: null, frames: [] }, null, 2) + "\n");
}

export function readManifest(dir: string): FrameManifest | null {
  const path = join(dir, MANIFEST);
  if (!existsSync(path)) return null;
  const manifest = JSON.parse(readFileSync(path, "utf8")) as FrameManifest;
  const safe = (manifest.frames ?? []).every((f) => /^frames\/\d+\.png$/.test(f.file) && Number.isFinite(f.t));
  if (!safe) throw new Error(`${path} lists a frame outside the frames folder`);
  return manifest;
}
