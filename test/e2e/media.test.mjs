import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { cli, ok, json, track, OUT, ROOT } from "./cli.mjs";

const dir = `${OUT}/media`;
const truth = [80, 170, 260];

test.before(() => {
  rmSync(`${ROOT}${dir}`, { recursive: true, force: true });
  for (const [page, name] of [["reference", "ref"], ["variant", "var"]]) {
    ok("analyze", `demo/${page}/index.html`, "--out", `${dir}/page-${name}`, "--end", "900ms");
    execFileSync(process.execPath, ["scripts/make-demo-media.mjs", `${dir}/page-${name}`, `${dir}/${name}`], { cwd: ROOT });
  }
});

for (const [ext, toleranceMs] of [["mp4", 25], ["gif", 45]]) {
  test(`${ext}: import gives labelled estimates close to the known timing`, () => {
    ok("analyze", `${dir}/ref.${ext}`, "--out", `${dir}/${ext}-ref`);
    const doc = json(`${dir}/${ext}-ref/motion.json`);
    assert.equal(doc.generator.method, "pixel-estimation");
    assert.equal(doc.source.capture, null);
    assert.equal(doc.elements.length, 4);
    truth.forEach((delay, i) => {
      const fade = track(doc, `el-${i + 1}`, "opacity");
      assert.ok(Math.abs(fade.delayMs.value - delay) <= toleranceMs, `el-${i + 1} delay ${fade.delayMs.value}`);
      assert.ok(Math.abs(track(doc, `el-${i + 1}`, "translateY").keyframes[0].value - 32) <= 3);
    });
    const provenance = doc.elements.flatMap((e) => e.tracks.flatMap((t) => [t.delayMs.provenance, t.durationMs.provenance, ...t.keyframes.map((k) => k.provenance)]));
    assert.deepEqual([...new Set(provenance)], ["estimated"], "nothing from pixels is labelled measured");
  });

  test(`${ext}: same file matches itself; the late card is detected`, () => {
    ok("analyze", `${dir}/ref.${ext}`, "--out", `${dir}/${ext}-again`);
    assert.equal(cli("compare", `${dir}/${ext}-ref`, `${dir}/${ext}-again`, "--out", `${dir}/${ext}-base`, "--pixel-tolerance", "0", "--max-changed", "0").code, 0);
    ok("analyze", `${dir}/var.${ext}`, "--out", `${dir}/${ext}-var`);
    assert.equal(cli("compare", `${dir}/${ext}-ref`, `${dir}/${ext}-var`, "--out", `${dir}/${ext}-cmp`).code, 1);
    const report = json(`${dir}/${ext}-cmp/report.json`);
    const delays = report.motion.differences.filter((d) => d.kind === "delay");
    assert.ok(delays.length > 0);
    assert.ok(delays.every((d) => d.elementId === "el-3" && /later/.test(d.message)), JSON.stringify(delays));
  });
}

test("a video reference can be checked against a built page by naming the pairs", () => {
  const matches = ["el-1=card-tide", "el-2=card-water", "el-3=card-wind"].flatMap((m) => ["--match", m]);
  const result = cli("compare", `${dir}/mp4-ref`, `${dir}/page-ref`, "--out", `${dir}/cross`, "--motion-only", ...matches, "--timing-tolerance", "40");
  const report = json(`${dir}/cross/report.json`);
  assert.equal(report.frames, null);
  const delays = report.motion.differences.filter((d) => d.kind === "delay" && /card|el-[123] /.test(d.message));
  assert.deepEqual(delays, [], result.stdout);
});

test("media time range and region", () => {
  ok("analyze", `${dir}/ref.mp4`, "--out", `${dir}/crop`, "--start", "100ms", "--end", "800ms", "--region", "60,140,280,260");
  const doc = json(`${dir}/crop/motion.json`);
  assert.deepEqual(doc.source.frame, { width: 280, height: 260 });
  assert.deepEqual(doc.source.range, { startMs: 100, endMs: 800 });
  assert.equal(doc.elements.length, 1);
  assert.equal(json(`${dir}/crop/frames.json`).frames[0].t, 100);
});

test("page-only options are refused for media", () => {
  const result = cli("analyze", `${dir}/ref.mp4`, "--out", `${dir}/x`, "--trigger", "click");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /only applies to pages/);
});
