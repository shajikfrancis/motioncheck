import test from "node:test";
import assert from "node:assert/strict";
import { parseEasing } from "../../dist/core/index.js";
import { fitCurve, estimatedTrack } from "../../dist/analysis/fit.js";
import { analyzePixels } from "../../dist/analysis/pixel.js";

const step = 1000 / 60;
const series = (delay, duration, from, to, easing, end = 900) => {
  const ease = parseEasing(easing);
  return Array.from({ length: Math.floor(end / step) + 1 }, (_, k) => {
    const t = k * step;
    return { t, v: from + (to - from) * ease(Math.min(1, Math.max(0, (t - delay) / duration))) };
  });
};

test("curve fitting recovers known timing", () => {
  const [best] = fitCurve(series(120, 400, 30, 0, "ease-in-out"), 0, step);
  assert.equal(best.easing, "ease-in-out");
  assert.ok(Math.abs(best.startMs - 120) <= step, `start ${best.startMs}`);
  assert.ok(Math.abs(best.endMs - 520) <= step * 2, `end ${best.endMs}`);
});

test("estimated tracks are labelled estimated and never claim the original easing", () => {
  const track = estimatedTrack("translateX", series(100, 300, 50, 0, "ease-out"), 0, step);
  assert.equal(track.delayMs.provenance, "estimated");
  assert.equal(track.easing.provenance, "estimated");
  assert.ok(track.delayMs.uncertaintyMs >= step - 0.1);
  assert.match(track.easing.note, /not the source's original easing/);
});

test("motion hidden at first is not extrapolated without a fade to take timing from", () => {
  const samples = series(100, 400, 40, 0, "linear").map((s) => ({ t: s.t, v: s.t < 200 ? null : s.v }));
  const track = estimatedTrack("translateY", samples, 0, step);
  assert.equal(track.easing.provenance, "unavailable");
  assert.ok(track.keyframes[0].value < 31, "starts at the first visible value");
  assert.ok(track.notes.some((n) => /unavailable/.test(n)));
});

test("pixel analysis follows a moving, fading square", () => {
  const width = 200;
  const height = 120;
  const frame = (k) => {
    const p = Math.min(1, Math.max(0, (k * step - 100) / 300));
    const data = new Uint8Array(width * height * 4).fill(255);
    const x0 = Math.round(40 + p * 60);
    for (let y = 40; y < 80; y++) {
      for (let x = x0; x < x0 + 40; x++) {
        const i = (y * width + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 40;
      }
    }
    return { width, height, data };
  };
  const times = Array.from({ length: 36 }, (_, k) => k * step);
  const source = { kind: "video", name: "s.mp4", sha256: null, frame: { width, height }, fps: 60, nativeFps: 60, nativeDurationMs: 600, range: { startMs: 0, endMs: times.at(-1) }, region: null, background: null, capture: null };
  const doc = analyzePixels({ source, times, load: frame });
  assert.equal(doc.elements.length, 1);
  const x = doc.elements[0].tracks.find((t) => t.property === "translateX");
  assert.ok(Math.abs(x.keyframes[0].value + 60) <= 3, `from ${x.keyframes[0].value}`);
  assert.ok(Math.abs(x.delayMs.value - 100) <= step * 1.5, `delay ${x.delayMs.value}`);
  assert.ok(doc.elements[0].unavailable.some((u) => u.property === "css"));
  assert.ok(doc.elements[0].unavailable.some((u) => u.property === "rotate"), "a square has no usable axis");
});
