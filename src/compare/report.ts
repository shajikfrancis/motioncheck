/** `compare`: motion, pixels and capture settings in one report. */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { MotionDoc } from "../core/types.js";
import { validateMotion } from "../core/validate.js";
import { readManifest, type FrameRef } from "../media/frame-set.js";
import { compareFrames, DEFAULT_FRAME_TOLERANCES, type FrameComparison, type FrameTolerances } from "./frames.js";
import { compareMotion, type MotionComparison, type MotionOptions } from "./motion.js";
import { compareSettings, type SettingDifference } from "./settings.js";

export const METRICS: Record<string, string> = {
  "Changed pixels": "Share of pixels where any colour channel differs by more than the pixel tolerance. Shows how much of the picture is wrong, not how it moved.",
  "Mean absolute error": "Average colour difference over every pixel, 0 to 1. Small moving elements give small numbers even when clearly wrong.",
  "Delay, duration and end error": "Candidate minus reference, in ms, per element and property. The tolerance is the larger of the timing tolerance and either side's uncertainty.",
  "Value error": "Largest gap between the two values of one property at the same timestamp, in that property's unit. 'samples' compares observations; 'curves' evaluates keyframes.",
  "Position error": "Distance in px between the two elements' animated positions (resting box plus translate) at the same timestamp.",
};

export interface Report {
  format: "motioncheck.report";
  version: "1.0";
  verdict: "match" | "different" | "inconclusive";
  reasons: string[];
  reference: { name: string; method: string };
  candidate: { name: string; method: string };
  settings: { reference: MotionDoc["source"]; candidate: MotionDoc["source"]; differences: SettingDifference[] };
  metrics: Record<string, string>;
  motion: MotionComparison;
  frames: FrameComparison | null;
  framesSkippedBecause: string | null;
}

export interface LoadedRun {
  dir: string;
  doc: MotionDoc;
  frames: FrameRef[] | null;
}

/** Accepts an analysis directory or a motion JSON file. */
export function loadRun(path: string): LoadedRun {
  const full = resolve(path);
  if (!existsSync(full)) throw new Error(`Not found: ${path}`);
  const isDir = statSync(full).isDirectory();
  const file = isDir ? join(full, "motion.json") : full;
  if (!existsSync(file)) throw new Error(`No motion.json in ${path}; run analyze first`);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (error: any) {
    throw new Error(`${file} is not valid JSON: ${error.message}`);
  }
  const doc = validateMotion(json);
  const dir = isDir ? full : dirname(full);
  // Frames belong to the analysed motion only, not to an edited copy beside them.
  const frames = basename(file) === "motion.json" ? (readManifest(dir)?.frames ?? null) : null;
  return { dir, doc, frames: frames?.length ? frames : null };
}

export function compareRuns(
  referencePath: string,
  candidatePath: string,
  outDir: string,
  options: { motion?: MotionOptions; frames?: Partial<FrameTolerances> } = {},
): Report {
  const reference = loadRun(referencePath);
  const candidate = loadRun(candidatePath);
  mkdirSync(outDir, { recursive: true });
  const differences = compareSettings(reference.doc, candidate.doc);
  const motion = compareMotion(reference.doc, candidate.doc, options.motion);
  let frames: FrameComparison | null = null;
  let skipped: string | null = null;
  if (options.motion?.ignoreLayout) skipped = "Motion-only comparison was requested.";
  else if (differences.some((d) => d.effect === "blocks-pixels")) skipped = "The frame sizes differ. MotionCheck does not resize frames to force a comparison.";
  else if (!reference.frames || !candidate.frames) skipped = "One side is a Motion JSON file without captured frames.";
  else {
    frames = compareFrames(
      { dir: reference.dir, frames: reference.frames },
      { dir: candidate.dir, frames: candidate.frames },
      outDir,
      { ...DEFAULT_FRAME_TOLERANCES, ...options.frames },
    );
    if (!frames.compared) {
      skipped = "The two runs share no timestamps; use the same --fps, --start and --end.";
      frames = null;
    }
  }

  const reasons: string[] = [];
  if (motion.differences.length) reasons.push(`${motion.differences.length} motion difference(s) beyond tolerance.`);
  if (frames?.differing) reasons.push(`${frames.differing} of ${frames.compared} frames differ, first at ${frames.firstDifferenceMs} ms.`);
  let verdict: Report["verdict"] = reasons.length ? "different" : "match";
  if (verdict === "match") {
    const missing = frames ? frames.onlyInReference.length + frames.onlyInCandidate.length : 0;
    if (missing) {
      verdict = "inconclusive";
      reasons.push(`${missing} frame(s) have no counterpart at the same timestamp.`);
    } else if (!frames && !motion.elements.some((e) => e.tracks.length)) {
      verdict = "inconclusive";
      reasons.push("There were no frames and no motion tracks to compare.");
    } else reasons.push("No difference beyond tolerance in what could be compared.");
  }

  const report: Report = {
    format: "motioncheck.report",
    version: "1.0",
    verdict,
    reasons,
    reference: { name: reference.doc.source.name, method: reference.doc.generator.method },
    candidate: { name: candidate.doc.source.name, method: candidate.doc.generator.method },
    settings: { reference: reference.doc.source, candidate: candidate.doc.source, differences },
    metrics: METRICS,
    motion,
    frames,
    framesSkippedBecause: skipped,
  };
  writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  writeFileSync(join(outDir, "report.md"), toMarkdown(report));
  return report;
}

export function toMarkdown(r: Report): string {
  const lines: string[] = [`# MotionCheck comparison: ${r.verdict.toUpperCase()}`, "", ...r.reasons.map((x) => `- ${x}`), ""];
  const src = r.settings.reference;
  const cap = src.capture;
  lines.push(
    "## Capture settings",
    "",
    `- Reference: \`${r.reference.name}\` (${r.reference.method})`,
    `- Candidate: \`${r.candidate.name}\` (${r.candidate.method})`,
    `- Frame ${src.frame.width}x${src.frame.height}, ${src.fps} fps, ${src.range.startMs} to ${src.range.endMs} ms, region ${src.region ? JSON.stringify(src.region) : "full frame"}`,
    cap
      ? `- Viewport ${cap.viewport.width}x${cap.viewport.height} @${cap.deviceScaleFactor}x, trigger ${cap.trigger}${cap.target ? ` on \`${cap.target}\`` : ""}, ${cap.colorScheme}, reduced motion ${cap.reducedMotion}, ${cap.browser}`
      : "- Imported media: original viewport and capture conditions are unknown.",
    "",
  );
  if (r.settings.differences.length) {
    lines.push("**Settings differ**, so some differences may come from the setup:", "");
    for (const d of r.settings.differences) lines.push(`- ${d.setting}: reference \`${JSON.stringify(d.reference)}\`, candidate \`${JSON.stringify(d.candidate)}\``);
    lines.push("");
  } else lines.push("Settings match.", "");

  lines.push("## Largest motion differences", "");
  if (!r.motion.differences.length) lines.push("None beyond tolerance.", "");
  else {
    for (const d of r.motion.differences.slice(0, 15)) lines.push(`- ${d.message}`);
    if (r.motion.differences.length > 15) lines.push(`- and ${r.motion.differences.length - 15} more in report.json`);
    lines.push("");
  }

  lines.push("## Frames with the largest differences", "");
  if (!r.frames) lines.push(`Not compared: ${r.framesSkippedBecause}`, "");
  else {
    lines.push(
      `${r.frames.differing} of ${r.frames.compared} frames exceed ${(r.frames.tolerances.changedRatio * 100).toFixed(2)}% changed pixels (pixel tolerance ${r.frames.tolerances.pixel}/255).`,
      "",
    );
    if (r.frames.worst.length) {
      lines.push("| time (ms) | changed pixels | mean absolute error | diff image |", "|---:|---:|---:|---|");
      for (const w of r.frames.worst) lines.push(`| ${w.t} | ${(w.changedRatio * 100).toFixed(3)}% | ${w.meanAbsoluteError} | [${w.diffImage}](${w.diffImage}) |`);
      lines.push("");
    }
  }

  lines.push("## Per element", "", "| element | property | status | delay Δ ms | duration Δ ms | max value error | max position error |", "|---|---|---|---:|---:|---:|---:|");
  for (const e of r.motion.elements) {
    for (const t of e.tracks) {
      lines.push(
        `| ${e.referenceId} | ${t.property} | ${t.status} | ${t.delay?.deltaMs ?? "n/a"} | ${t.duration?.deltaMs ?? "n/a"} | ${t.value ? `${t.value.maxError} ${t.value.unit} @ ${t.value.atMs} ms` : "n/a"} | ${e.positionError ? `${e.positionError.maxPx} px` : "n/a"} |`,
      );
    }
  }
  lines.push("", "## What the metrics measure", "");
  for (const [name, text] of Object.entries(r.metrics)) lines.push(`- **${name}**: ${text}`);
  for (const note of r.motion.notes) lines.push(`- ${note}`);
  return lines.join("\n") + "\n";
}
