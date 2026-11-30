#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyze, inputKind } from "../analysis/run.js";
import { compareRuns, loadRun } from "../compare/report.js";
import type { MotionOptions } from "../compare/motion.js";
import { toCss } from "../export/css.js";
import { toWaapi } from "../export/waapi.js";
import { VERSION } from "../version.js";
import { serveViewer } from "../viewer/server.js";
import { oneOf, parseNumber, parseRegion, parseTime, parseViewport, UsageError } from "./args.js";

const HELP: Record<string, string> = {
  main: `MotionCheck ${VERSION}: find out how UI motion works.

Usage: motioncheck <command> [options]

  analyze <input>                Capture a local page or import an MP4/GIF, and write Motion JSON
  compare <reference> <candidate> Compare two analyses (directories or motion.json files)
  export  <analysis|motion.json>  Write CSS keyframes and Web Animations API code
  view    <reference> [candidate] Open the local timeline viewer

motioncheck <command> --help shows the options of one command.
Exit codes: 0 success or match, 1 compare found differences or was inconclusive, 2 error.`,
  analyze: `motioncheck analyze <input> --out <dir> [options]

<input>: an .mp4 or .gif file, a local .html page, or a localhost URL.

  --out <dir>             where to write motion.json and frames/ (required)
  --start <time>          first time to inspect (default 0)
  --end <time>            last time to inspect (default: 1.5s for pages, the whole file for media)
  --region x,y,w,h        only inspect this rectangle (CSS px for pages, media px otherwise)
  --fps <n>               sampling rate (default: 60 for pages, source rate up to 60 for media)

Pages only:
  --trigger load|hover|click   default load
  --target <selector>     element to hover or click
  --track <selector>      elements to analyse; repeatable (default: [data-motion])
  --viewport WxH          default 960x600
  --scale <n>             device scale factor, default 1
  --color-scheme light|dark
  --reduced-motion no-preference|reduce
  --root <dir>            folder the local server exposes (default: current folder if it holds the page)`,
  compare: `motioncheck compare <reference> <candidate> [options]

  --out <dir>               report folder (default out/compare)
  --timing-tolerance <ms>   default 20, widened by the uncertainty of estimates
  --position-tolerance <px> default 1 (2 for pixel estimates)
  --pixel-tolerance <0-255> per-channel difference that marks a pixel as changed, default 8
  --max-changed <0-1>       share of changed pixels a frame may have, default 0.001
  --motion-only             compare timing and values only; use when your design differs on purpose
  --match <ref>=<candidate> pair two element ids that differ; repeatable
  --json                    print the report as JSON`,
  export: `motioncheck export <analysis dir | motion.json> [options]

  --out <dir>                           default: <analysis dir>/export
  --format css|waapi|all                default all
  --reduced-motion include|only|off     default include
  --scope <class>|none                  ancestor class that starts CSS motion
                                        (default: none for load, motioncheck-play for hover and click)`,
  view: `motioncheck view <reference> [candidate] [--port 4777]

Serves the timeline viewer on 127.0.0.1 only. Press Ctrl+C to stop.`,
};

const string = { type: "string" as const };

function options(command: string): Record<string, { type: "string" | "boolean"; multiple?: boolean }> {
  const help = { help: { type: "boolean" as const } };
  const names: Record<string, string[]> = {
    analyze: ["out", "start", "end", "region", "fps", "trigger", "target", "viewport", "scale", "color-scheme", "reduced-motion", "root"],
    compare: ["out", "timing-tolerance", "position-tolerance", "pixel-tolerance", "max-changed"],
    export: ["out", "format", "reduced-motion", "scope"],
    view: ["port"],
  };
  const out: Record<string, any> = { ...help };
  for (const n of names[command]) out[n] = string;
  if (command === "analyze") out.track = { type: "string", multiple: true };
  if (command === "compare") {
    out.json = { type: "boolean" };
    out["motion-only"] = { type: "boolean" };
    out.match = { type: "string", multiple: true };
  }
  return out;
}

async function runAnalyze(positionals: string[], v: Record<string, any>): Promise<number> {
  const input = positionals[0];
  if (!input || !v.out) throw new UsageError("analyze needs <input> and --out <dir>");
  const kind = inputKind(input);
  if (kind !== "page") {
    const wrong = ["trigger", "target", "track", "viewport", "scale", "color-scheme", "reduced-motion", "root"].filter((k) => v[k] !== undefined);
    if (wrong.length) throw new UsageError(`--${wrong.join(", --")} only applies to pages`);
  }
  const doc = await analyze({
    input,
    outDir: resolve(v.out),
    root: v.root,
    trigger: oneOf(v.trigger ?? "load", ["load", "hover", "click"], "--trigger"),
    target: v.target,
    track: v.track ?? ["[data-motion]"],
    viewport: parseViewport(v.viewport ?? "960x600"),
    deviceScaleFactor: parseNumber(v.scale ?? "1", "--scale", 0.5, 4),
    colorScheme: oneOf(v["color-scheme"] ?? "light", ["light", "dark"], "--color-scheme"),
    reducedMotion: oneOf(v["reduced-motion"] ?? "no-preference", ["no-preference", "reduce"], "--reduced-motion"),
    fps: v.fps === undefined ? undefined : parseNumber(v.fps, "--fps", 1, 120),
    startMs: parseTime(v.start ?? "0", "--start"),
    endMs: v.end === undefined ? undefined : parseTime(v.end, "--end"),
    region: v.region ? parseRegion(v.region) : null,
  });
  console.log(`Analysed ${doc.source.name} (${doc.generator.method}), ${doc.source.range.startMs} to ${doc.source.range.endMs} ms at ${doc.source.fps} fps`);
  for (const e of doc.elements) {
    console.log(`\n  ${e.id}`);
    if (!e.tracks.length) console.log("    no motion in this range");
    for (const t of e.tracks) {
      const values = t.keyframes.map((k) => k.value);
      const path = values.length <= 5 ? values.join(" → ") : `${values[0]} → … → ${values[values.length - 1]} (${values.length} keyframes)`;
      const perSegment = t.easing.value === null && t.keyframes.some((k) => k.easing);
      const easing = perSegment
        ? `per keyframe: ${t.keyframes.slice(0, -1).map((k) => k.easing ?? "linear").join(" | ")} (${t.keyframes[0].provenance})`
        : `${t.easing.value ?? "-"} (${t.easing.provenance}${t.easing.fit ? `, ${t.easing.fit.confidence} confidence` : ""})`;
      const unc = (x?: number) => (x ? ` ±${x}` : "");
      console.log(
        `    ${t.property.padEnd(10)} ${path} ${t.unit} | delay ${t.delayMs.value}${unc(t.delayMs.uncertaintyMs)} ms (${t.delayMs.provenance}), ` +
          `duration ${t.durationMs.value}${unc(t.durationMs.uncertaintyMs)} ms | easing ${easing}`,
      );
    }
  }
  for (const s of doc.stagger) console.log(`\n  stagger on ${s.property}: ${s.stepsMs.join(", ")} ms (${s.provenance}${s.uniform ? ", uniform" : ""})`);
  for (const w of doc.warnings) console.log(`\n  note: ${w}`);
  console.log(`\nWrote ${join(v.out, "motion.json")}`);
  return 0;
}

function runCompare(positionals: string[], v: Record<string, any>): number {
  if (positionals.length !== 2) throw new UsageError("compare needs <reference> and <candidate>");
  const motion: MotionOptions = {};
  if (v["motion-only"]) motion.ignoreLayout = true;
  if (v.match) {
    motion.matches = Object.fromEntries(
      (v.match as string[]).map((pair) => {
        const parts = pair.split("=");
        if (parts.length !== 2 || !parts[0] || !parts[1]) throw new UsageError("--match expects referenceId=candidateId");
        return parts as [string, string];
      }),
    );
  }
  if (v["timing-tolerance"] !== undefined) motion.timingMs = parseNumber(v["timing-tolerance"], "--timing-tolerance");
  if (v["position-tolerance"] !== undefined) motion.positionPx = parseNumber(v["position-tolerance"], "--position-tolerance");
  const frames: Record<string, number> = {};
  if (v["pixel-tolerance"] !== undefined) frames.pixel = parseNumber(v["pixel-tolerance"], "--pixel-tolerance", 0, 255);
  if (v["max-changed"] !== undefined) frames.changedRatio = parseNumber(v["max-changed"], "--max-changed", 0, 1);
  const out = v.out ?? "out/compare";
  const report = compareRuns(positionals[0], positionals[1], resolve(out), { motion, frames });
  if (v.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`Verdict: ${report.verdict.toUpperCase()}`);
    for (const r of report.reasons) console.log(`  ${r}`);
    for (const d of report.settings.differences) console.log(`  setting differs: ${d.setting}`);
    if (report.motion.differences.length) {
      console.log("\nLargest motion differences:");
      for (const d of report.motion.differences.slice(0, 8)) console.log(`  ${d.message}`);
    }
    if (report.frames?.worst.length) {
      console.log("\nTimestamps with the largest frame differences:");
      for (const w of report.frames.worst) console.log(`  ${w.t} ms: ${(w.changedRatio * 100).toFixed(3)}% of pixels changed`);
    } else if (!report.frames) console.log(`\nFrames not compared: ${report.framesSkippedBecause}`);
    console.log(`\nWrote ${join(out, "report.md")} and report.json`);
  }
  return report.verdict === "match" ? 0 : 1;
}

function runExport(positionals: string[], v: Record<string, any>): number {
  if (positionals.length !== 1) throw new UsageError("export needs one analysis directory or motion.json");
  const run = loadRun(positionals[0]);
  const format = oneOf(v.format ?? "all", ["css", "waapi", "all"], "--format");
  const reducedMotion = oneOf(v["reduced-motion"] ?? "include", ["include", "only", "off"], "--reduced-motion");
  const out = v.out ?? join(run.dir, "export");
  mkdirSync(out, { recursive: true });
  const suffix = reducedMotion === "only" ? ".reduced" : "";
  const written: string[] = [];
  const write = (name: string, text: string) => {
    writeFileSync(join(out, name), text);
    written.push(join(out, name));
  };
  if (format !== "waapi") {
    const scopeClass = v.scope === undefined ? undefined : v.scope === "none" ? null : v.scope;
    write(`motion${suffix}.css`, toCss(run.doc, { reducedMotion, scopeClass }));
  }
  if (format !== "css") write(`motion${suffix}.waapi.js`, toWaapi(run.doc, { reducedMotion }));
  for (const file of written) console.log(`Wrote ${file}`);
  if (!run.doc.elements.some((e) => e.tracks.length)) console.log("note: the motion has no tracks, so the output is empty.");
  return 0;
}

async function runView(positionals: string[], v: Record<string, any>): Promise<number> {
  if (positionals.length < 1 || positionals.length > 2) throw new UsageError("view needs <reference> and optionally <candidate>");
  const viewer = await serveViewer(positionals[0], positionals[1], parseNumber(v.port ?? "4777", "--port", 0, 65535));
  console.log(`MotionCheck viewer: ${viewer.url}\nPress Ctrl+C to stop.`);
  await new Promise<void>((done) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => done());
  });
  await viewer.close();
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "help") {
    console.log(HELP.main);
    return 0;
  }
  if (command === "--version") {
    console.log(VERSION);
    return 0;
  }
  try {
    if (!["analyze", "compare", "export", "view"].includes(command)) throw new UsageError(`Unknown command "${command}"`);
    let parsed;
    try {
      parsed = parseArgs({ args: rest, options: options(command), allowPositionals: true, strict: true });
    } catch (error: any) {
      throw new UsageError(error.message);
    }
    const values = parsed.values as Record<string, any>;
    if (values.help) {
      console.log(HELP[command]);
      return 0;
    }
    if (command === "analyze") return await runAnalyze(parsed.positionals, values);
    if (command === "compare") return runCompare(parsed.positionals, values);
    if (command === "export") return runExport(parsed.positionals, values);
    return await runView(parsed.positionals, values);
  } catch (error: any) {
    console.error(`motioncheck: ${error.message}`);
    if (error instanceof UsageError) console.error(`\n${HELP[command] ?? HELP.main}`);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
