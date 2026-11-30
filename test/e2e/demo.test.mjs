import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { cli, ok, json, track, OUT, ROOT, BUTTON } from "./cli.mjs";

const dir = `${OUT}/demo`;
const analyze = (page, name, ...extra) => ok("analyze", page, "--out", `${dir}/${name}`, ...extra);
/** Zero pixel tolerance: identical inputs must give identical frames. */
const strict = ["--pixel-tolerance", "0", "--max-changed", "0"];

test.before(() => {
  rmSync(`${ROOT}${dir}`, { recursive: true, force: true });
  analyze("demo/reference/index.html", "ref", "--end", "900ms");
});

test("declared entrance motion is read as measured", () => {
  const doc = json(`${dir}/ref/motion.json`);
  for (const [element, delay] of [["card-tide", 80], ["card-water", 170], ["card-wind", 260]]) {
    const t = track(doc, element, "translateY");
    assert.deepEqual([t.delayMs.value, t.durationMs.value, t.easing.value, t.delayMs.provenance], [delay, 520, "cubic-bezier(0.22, 1, 0.36, 1)", "measured"]);
    assert.deepEqual(t.keyframes.map((k) => k.value), [32, 0]);
    assert.deepEqual(track(doc, element, "scale").keyframes.map((k) => k.value), [0.94, 1]);
  }
  assert.deepEqual(doc.stagger.find((s) => s.property === "opacity").stepsMs, [90, 90]);
});

test("identical inputs give identical Motion JSON and a baseline match", () => {
  analyze("demo/reference/index.html", "ref-again", "--end", "900ms");
  assert.deepEqual(json(`${dir}/ref-again/motion.json`), json(`${dir}/ref/motion.json`));
  const result = cli("compare", `${dir}/ref`, `${dir}/ref-again`, "--out", `${dir}/cmp-base`, ...strict);
  assert.equal(result.code, 0, result.stdout);
  const report = json(`${dir}/cmp-base/report.json`);
  assert.equal(report.verdict, "match");
  assert.deepEqual([report.frames.compared, report.frames.differing, report.frames.maxChangedRatio, report.motion.differences.length], [55, 0, 0, 0]);
  assert.deepEqual(report.settings.differences, []);
});

test("the intentionally late card is detected, and only that card", () => {
  analyze("demo/variant/index.html", "variant", "--end", "900ms");
  const result = cli("compare", `${dir}/ref`, `${dir}/variant`, "--out", `${dir}/cmp-variant`);
  assert.equal(result.code, 1);
  const report = json(`${dir}/cmp-variant/report.json`);
  assert.equal(report.verdict, "different");
  assert.deepEqual([...new Set(report.motion.differences.map((d) => d.elementId))], ["card-wind"]);
  const delay = report.motion.elements.find((e) => e.referenceId === "card-wind").tracks.find((t) => t.property === "translateY").delay;
  assert.equal(delay.deltaMs, 120);
  assert.ok(report.frames.worst.length === 5 && report.frames.worst[0].changedRatio > 0.05);
  // Nothing differs before the reference card begins at 260 ms.
  assert.ok(report.frames.firstDifferenceMs > 260);
});

for (const [trigger, end] of [["load", "900ms"], ["hover", "600ms"], ["click", "600ms"]]) {
  test(`${trigger}: CSS and WAAPI exports replay in the demo and match`, () => {
    const target = trigger === "load" ? [] : ["--trigger", trigger, "--target", BUTTON];
    const reference = trigger === "load" ? `${dir}/ref` : `${dir}/ref-${trigger}`;
    if (trigger !== "load") analyze("demo/reference/index.html", `ref-${trigger}`, ...target, "--end", end);
    ok("export", reference, "--out", `${dir}/export-${trigger}`);
    for (const [kind, file] of [["css", "motion.css"], ["js", "motion.waapi.js"]]) {
      const page = `demo/exported/index.html?${kind}=../../${dir}/export-${trigger}/${file}&trigger=${trigger}`;
      analyze(page, `rt-${trigger}-${kind}`, ...target, "--end", end);
      const result = cli("compare", reference, `${dir}/rt-${trigger}-${kind}`, "--out", `${dir}/cmp-rt-${trigger}-${kind}`);
      assert.equal(result.code, 0, `${kind}\n${result.stdout}`);
    }
  });
}

test("the slower click press is detected", () => {
  analyze("demo/variant/index.html", "variant-click", "--trigger", "click", "--target", BUTTON, "--end", "600ms");
  const result = cli("compare", `${dir}/ref-click`, `${dir}/variant-click`, "--out", `${dir}/cmp-click`);
  assert.equal(result.code, 1);
  const d = json(`${dir}/cmp-click/report.json`).motion.differences.find((x) => x.kind === "duration");
  assert.match(d.message, /sync-button scale lasts 120 ms longer/);
});

test("reduced motion: demo variant and reduced export are both fade only, and agree", () => {
  const flags = ["--reduced-motion", "reduce", "--end", "900ms"];
  analyze("demo/reference/index.html", "reduced", ...flags);
  const doc = json(`${dir}/reduced/motion.json`);
  assert.deepEqual([...new Set(doc.elements.flatMap((e) => e.tracks.map((t) => t.property)))], ["opacity"]);
  assert.ok(doc.elements.every((e) => e.tracks.every((t) => t.delayMs.value === 0 && t.durationMs.value <= 150)));
  // The default export carries the override; under reduced motion it must remove all movement.
  ok("export", `${dir}/ref`, "--out", `${dir}/export-both`);
  analyze("demo/exported/index.html?css=../../out/test/demo/export-both/motion.css", "rt-reduced", ...flags);
  assert.deepEqual([...new Set(json(`${dir}/rt-reduced/motion.json`).elements.flatMap((e) => e.tracks.map((t) => t.property)))], ["opacity"]);
});

test("time range and region are applied and recorded", () => {
  analyze("demo/reference/index.html", "cropped", "--start", "300ms", "--end", "500ms", "--region", "80,160,540,240", "--fps", "30");
  const doc = json(`${dir}/cropped/motion.json`);
  assert.deepEqual(doc.source.region, { x: 80, y: 160, width: 540, height: 240 });
  assert.deepEqual(doc.source.frame, { width: 540, height: 240 });
  const frames = json(`${dir}/cropped/frames.json`).frames;
  assert.equal(frames[0].t, 300);
  assert.equal(frames.at(-1).t, 500);
  assert.equal(doc.elements.find((e) => e.id === "card-tide").bounds.value.x, 10);
});

test("timer-started and requestAnimationFrame motion repeat exactly; remote requests are blocked", () => {
  const flags = ["--end", "500ms", "--viewport", "400x300"];
  analyze("test/fixtures/scripted.html", "scripted-a", ...flags);
  analyze("test/fixtures/scripted.html", "scripted-b", ...flags);
  const a = json(`${dir}/scripted-a/motion.json`);
  assert.deepEqual(json(`${dir}/scripted-b/motion.json`), a);
  assert.equal(cli("compare", `${dir}/scripted-a`, `${dir}/scripted-b`, "--out", `${dir}/cmp-scripted`, ...strict).code, 0);
  const timer = track(a, "timer", "translateX");
  assert.equal(timer.delayMs.value, 100);
  assert.equal(timer.delayMs.uncertaintyMs, undefined);
  const chain = track(a, "chain", "opacity");
  assert.ok(chain.delayMs.value >= 300 && chain.delayMs.value <= 300 + 1000 / 60, `chained delay ${chain.delayMs.value}`);
  const raf = track(a, "raf", "translateX");
  assert.equal(raf.easing.provenance, "unavailable");
  assert.equal(raf.delayMs.provenance, "estimated");
  assert.ok(Math.abs(raf.durationMs.value - 300) <= 40, `raf duration ${raf.durationMs.value}`);
  assert.ok(a.warnings.some((w) => /Blocked a non-local request to example\.invalid/.test(w)));
});

test("errors exit with code 2 and say what to do", () => {
  for (const [args, message] of [
    [["analyze", "https://example.com/", "--out", `${dir}/x`], /roadmap/],
    [["analyze", "clip.mov", "--out", `${dir}/x`], /Unsupported input/],
    [["analyze", "demo/reference/index.html", "--out", `${dir}/x`, "--trigger", "hover"], /needs --target/],
    [["compare", `${dir}/ref`], /needs <reference> and <candidate>/],
    [["nope"], /Unknown command/],
  ]) {
    const result = cli(...args);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.stderr, message);
  }
});
