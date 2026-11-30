/** `analyze` for any supported input: writes frames and motion.json into one directory. */
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { capturePage, type PageCaptureOptions } from "../capture/page-capture.js";
import { fileHash } from "../capture/target.js";
import type { MotionDoc, Rect, SourceInfo } from "../core/types.js";
import { validateMotion } from "../core/validate.js";
import { extractFrames, probe } from "../media/ffmpeg.js";
import { prepareOutput, writeManifest } from "../media/frame-set.js";
import { readPng } from "../media/png.js";
import { analyzeDom } from "./dom.js";
import { analyzePixels } from "./pixel.js";

export interface AnalyzeOptions extends Omit<PageCaptureOptions, "fps" | "endMs"> {
  fps?: number;
  endMs?: number;
}

export const DEFAULT_PAGE_FPS = 60;
export const DEFAULT_PAGE_END_MS = 1500;

export function inputKind(input: string): "page" | "video" | "gif" {
  if (/^https?:\/\//i.test(input)) return "page";
  const ext = extname(input.split("?")[0]).toLowerCase();
  if (ext === ".html" || ext === ".htm") return "page";
  if (ext === ".mp4") return "video";
  if (ext === ".gif") return "gif";
  throw new Error(`Unsupported input "${basename(input)}". Use an .mp4, a .gif, a local .html page or a localhost URL.`);
}

async function analyzeMedia(kind: "video" | "gif", options: AnalyzeOptions): Promise<MotionDoc> {
  const path = resolve(options.input);
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`File not found: ${options.input}`);
  const info = await probe(path, kind);
  const fps = options.fps ?? Math.min(60, Math.round(info.fps * 1000) / 1000);
  const startMs = options.startMs;
  const endMs = options.endMs ?? (info.durationMs ? Math.max(startMs, info.durationMs - 1000 / info.fps) : undefined);
  if (endMs === undefined) throw new Error("The media does not report a duration; pass --end");
  if (endMs <= startMs) throw new Error("--end must be after --start");
  const region: Rect | null = options.region;
  if (region && (region.x + region.width > info.width || region.y + region.height > info.height)) {
    throw new Error(`--region must fit inside the ${info.width}x${info.height} frame`);
  }
  prepareOutput(options.outDir);
  const frames = await extractFrames(path, kind, options.outDir, { fps, startMs, endMs, region });
  const source: SourceInfo = {
    kind,
    name: basename(path),
    sha256: fileHash(path),
    frame: region ? { width: region.width, height: region.height } : { width: info.width, height: info.height },
    fps,
    nativeFps: Math.round(info.fps * 1000) / 1000,
    nativeDurationMs: info.durationMs === null ? null : Math.round(info.durationMs),
    range: { startMs, endMs: Math.round(endMs * 1000) / 1000 },
    region,
    background: null,
    capture: null,
  };
  const doc = analyzePixels({ source, times: frames.map((f) => f.t), load: (i) => readPng(join(options.outDir, frames[i].file)) });
  writeManifest(options.outDir, { source: doc.source, frames });
  if (options.fps && Math.abs(options.fps - info.fps) > 0.01) doc.warnings.push(`Resampled from ${source.nativeFps} fps to ${fps} fps.`);
  return doc;
}

export async function analyze(options: AnalyzeOptions): Promise<MotionDoc> {
  const kind = inputKind(options.input);
  mkdirSync(options.outDir, { recursive: true });
  const doc =
    kind === "page"
      ? analyzeDom(
          await capturePage({
            ...options,
            fps: options.fps ?? DEFAULT_PAGE_FPS,
            endMs: options.endMs ?? DEFAULT_PAGE_END_MS,
          }),
        )
      : await analyzeMedia(kind, options);
  validateMotion(doc);
  writeFileSync(join(options.outDir, "motion.json"), JSON.stringify(doc, null, 2) + "\n");
  return doc;
}
