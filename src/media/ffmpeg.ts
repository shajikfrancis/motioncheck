import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { Rect } from "../core/types.js";
import { frameName, type FrameRef } from "./frame-set.js";

const run = promisify(execFile);

async function tool(name: "ffmpeg" | "ffprobe", args: string[]): Promise<string> {
  const binary = process.env[`FRAMESLEUTH_${name.toUpperCase()}`] || name;
  try {
    const { stdout } = await run(binary, args, { maxBuffer: 32 * 1024 * 1024, windowsHide: true });
    return stdout;
  } catch (error: any) {
    if (error.code === "ENOENT") {
      throw new Error(`${name} was not found. Install FFmpeg and put it on PATH, or set FRAMESLEUTH_${name.toUpperCase()} to its full path.`);
    }
    const detail = String(error.stderr || error.message).trim().split(/\r?\n/).slice(-4).join("\n");
    throw new Error(`${name} failed:\n${detail}`);
  }
}

/** Only the local file protocol and the two supported containers, so a crafted file cannot pull in remote input. */
function inputArgs(path: string, kind: "video" | "gif"): string[] {
  return ["-protocol_whitelist", "file", "-f", kind === "gif" ? "gif" : "mov", "-i", resolve(path)];
}

export interface MediaInfo {
  width: number;
  height: number;
  fps: number;
  durationMs: number | null;
}

export async function probe(path: string, kind: "video" | "gif"): Promise<MediaInfo> {
  const out = await tool("ffprobe", [
    "-v", "error",
    ...inputArgs(path, kind),
    "-select_streams", "v:0",
    "-show_entries", "stream=width,height,avg_frame_rate,r_frame_rate,duration:format=duration",
    "-of", "json",
  ]);
  const json = JSON.parse(out);
  const stream = json.streams?.[0];
  if (!stream?.width) throw new Error(`${path} has no video stream`);
  const rate = (text: string | undefined) => {
    const [a, b] = String(text ?? "").split("/").map(Number);
    return a > 0 && b > 0 ? a / b : 0;
  };
  const duration = Number(stream.duration ?? json.format?.duration);
  return {
    width: stream.width,
    height: stream.height,
    fps: rate(stream.avg_frame_rate) || rate(stream.r_frame_rate) || 30,
    durationMs: Number.isFinite(duration) && duration > 0 ? duration * 1000 : null,
  };
}

export const MAX_FRAMES = 900;

/** Resamples [startMs, endMs] at a constant rate into <dir>/frames. */
export async function extractFrames(
  path: string,
  kind: "video" | "gif",
  dir: string,
  options: { fps: number; startMs: number; endMs: number; region: Rect | null },
): Promise<FrameRef[]> {
  const { fps, startMs, endMs, region } = options;
  const expected = Math.floor(((endMs - startMs) / 1000) * fps) + 1;
  if (expected > MAX_FRAMES) throw new Error(`That range is about ${expected} frames; the limit is ${MAX_FRAMES}. Shorten --start/--end or lower --fps.`);
  const filters = [
    `fps=${fps}`,
    `trim=start=${(startMs / 1000).toFixed(6)}:end=${((endMs + 500 / fps) / 1000).toFixed(6)}`,
    "setpts=PTS-STARTPTS",
  ];
  if (region) filters.push(`crop=${region.width}:${region.height}:${region.x}:${region.y}:exact=1`);
  filters.push("format=rgba");
  const scratch = mkdtempSync(join(dir, ".decode-"));
  try {
    await tool("ffmpeg", [
      "-v", "error", "-nostdin",
      ...inputArgs(path, kind),
      "-an", "-vf", filters.join(","),
      "-fps_mode", "passthrough", "-frames:v", String(expected),
      join(scratch, "%05d.png"),
    ]);
    const files = readdirSync(scratch).sort();
    if (files.length === 0) throw new Error("No frames were decoded; check that --start is before the end of the media.");
    return files.map((file, i) => {
      const target = frameName(i);
      renameSync(join(scratch, file), join(dir, target));
      return { t: Math.round((startMs + (i * 1000) / fps) * 1000) / 1000, file: target };
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
