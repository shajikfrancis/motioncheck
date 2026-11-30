import test from "node:test";
import assert from "node:assert/strict";
import { compareMotion } from "../../dist/compare/motion.js";
import { compareSettings } from "../../dist/compare/settings.js";
import { scoreFrame } from "../../dist/compare/frames.js";
import { toCss, toWaapi, waapiSpec, planMotion, reduceMotion } from "../../dist/export/index.js";
import { makeDoc, makeTrack } from "./helpers.mjs";

test("identical motion has no differences", () => {
  assert.deepEqual(compareMotion(makeDoc(), makeDoc()).differences, []);
});

test("a delayed track is reported with its size and direction", () => {
  const late = makeDoc([makeTrack("translateY", { delay: 220, from: 24, to: 0 })]);
  const result = compareMotion(makeDoc(), late);
  const delay = result.differences.find((d) => d.kind === "delay");
  assert.match(delay.message, /starts 120 ms later/);
  assert.ok(result.elements[0].positionError.maxPx > 5);
});

test("missing tracks and unmatched elements count as differences", () => {
  assert.ok(compareMotion(makeDoc(), makeDoc([])).differences.some((d) => d.kind === "missing"));
  const none = makeDoc();
  none.elements = [];
  assert.ok(compareMotion(makeDoc(), none).differences.some((d) => d.kind === "unmatched-element"));
});

test("motion-only ignores layout, and explicit matches pair renamed elements", () => {
  const moved = makeDoc();
  moved.elements[0].id = "tile";
  moved.elements[0].bounds.value = { x: 300, y: 200, width: 50, height: 50 };
  assert.ok(compareMotion(makeDoc(), moved).differences.some((d) => d.kind === "unmatched-element"));
  const result = compareMotion(makeDoc(), moved, { ignoreLayout: true, matches: { card: "tile" } });
  assert.deepEqual(result.differences, []);
  assert.equal(result.elements[0].matchedBy, "explicit");
  assert.throws(() => compareMotion(makeDoc(), moved, { matches: { card: "nope" } }), /Cannot match/);
});

test("estimate uncertainty widens the timing tolerance", () => {
  const near = makeDoc([makeTrack("opacity", { delay: 130 })]);
  const ref = makeDoc([makeTrack("opacity", { delay: 100 })]);
  assert.ok(compareMotion(ref, near).differences.some((d) => d.kind === "delay"));
  near.elements[0].tracks[0].delayMs = { value: 130, provenance: "estimated", uncertaintyMs: 40 };
  assert.ok(!compareMotion(ref, near).differences.some((d) => d.kind === "delay"));
});

test("frame size mismatch blocks pixel comparison", () => {
  const b = makeDoc();
  b.source.frame = { width: 401, height: 300 };
  assert.equal(compareSettings(makeDoc(), b)[0].effect, "blocks-pixels");
});

test("frame scoring counts changed pixels", () => {
  const image = (v) => ({ width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, v, v, v, 255]) });
  assert.equal(scoreFrame(image(0), image(0), 8).changedRatio, 0);
  assert.equal(scoreFrame(image(0), image(5), 8).changedRatio, 0);
  assert.equal(scoreFrame(image(0), image(200), 8).changedRatio, 0.5);
});

test("CSS export uses individual properties and a reduced-motion override", () => {
  const css = toCss(makeDoc([makeTrack("translateY", { from: 24, to: 0 }), makeTrack("opacity")]));
  assert.match(css, /translate: 0px 24px/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  const reduced = css.slice(css.indexOf("@media"));
  assert.doesNotMatch(reduced, /translate: 0px 24px/);
  assert.match(reduced, /150ms linear 0ms/);
});

test("tracks with different timing are resampled into one property", () => {
  const doc = makeDoc([makeTrack("translateX", { delay: 0, duration: 200, from: 10, to: 0 }), makeTrack("translateY", { delay: 100, duration: 300, from: 20, to: 0 })]);
  const [animation] = planMotion(doc)[0].animations;
  assert.equal(animation.baked, true);
  assert.deepEqual([animation.delayMs, animation.durationMs], [0, 400]);
  assert.equal(animation.keyframes[0].value, "10px 20px");
  assert.equal(animation.keyframes.at(-1).value, "0px 0px");
});

test("movement that returns to rest disappears under reduced motion", () => {
  const pulse = makeTrack("scale", { from: 1, to: 1 });
  pulse.keyframes = [{ offset: 0, value: 1, provenance: "measured" }, { offset: 0.5, value: 0.9, provenance: "measured" }, { offset: 1, value: 1, provenance: "measured" }];
  const [element] = reduceMotion(planMotion(makeDoc([pulse])));
  assert.deepEqual([element.fades, element.hold], [[], []]);
});

test("the WAAPI module is valid JavaScript and honours reducedMotion", async () => {
  const doc = makeDoc([makeTrack("rotate", { from: 90, to: 45 }), makeTrack("opacity")]);
  const { play } = await import(`data:text/javascript,${encodeURIComponent(toWaapi(doc))}`);
  const run = (reducedMotion) => {
    const calls = [];
    const element = { animate: (keyframes, options) => (calls.push({ keyframes, options }), { cancel() {} }) };
    play({ querySelectorAll: () => [element] }, { reducedMotion });
    return calls;
  };
  assert.equal(run("never").length, 2);
  const reduced = run("always");
  assert.ok(reduced.every((c) => c.options.delay === 0 && c.options.duration <= 150));
  assert.ok(reduced.some((c) => c.keyframes[0].rotate === "45deg"), "holds the end rotation");
  assert.equal(waapiSpec(doc).full[0].options.fill, "both");
});

test("exporters refuse hostile documents", () => {
  const doc = makeDoc();
  doc.elements[0].selector = "x{}@import 'http://evil'";
  assert.throws(() => toCss(doc), /Invalid Motion JSON/);
  assert.throws(() => toWaapi(doc), /Invalid Motion JSON/);
  assert.throws(() => toCss(makeDoc(), { scopeClass: "a{}" }), /class name/);
});
