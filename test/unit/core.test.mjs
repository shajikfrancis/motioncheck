import test from "node:test";
import assert from "node:assert/strict";
import { cubicBezier, parseEasing, decompose, valueAt, validateMotion, findStagger, isSafeSelector, simplify } from "../../dist/core/index.js";
import { makeDoc, makeTrack } from "./helpers.mjs";

const close = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);

test("easing parser handles the CSS forms and rejects anything else", () => {
  close(parseEasing("linear")(0.25), 0.25);
  close(parseEasing("ease")(0.5), 0.8024, 1e-3);
  close(cubicBezier(0.42, 0, 0.58, 1)(0.5), 0.5);
  close(parseEasing("steps(4)")(0.6), 0.5);
  close(parseEasing("steps(4, jump-start)")(0.6), 0.75);
  close(parseEasing("linear(0, 0.8 25%, 1)")(0.25), 0.8);
  for (const bad of ["bounce", "toString", "cubic-bezier(2,0,1,1)", "linear; } body {", "url(x)", "steps(0)"]) {
    assert.equal(parseEasing(bad), null, bad);
  }
});

test("transform decomposition composes the individual properties with matrix()", () => {
  const d = decompose({ transform: "matrix(0.5, 0, 0, 0.5, 10, 20)", translate: "5px 50%", rotate: "none", scale: "2", width: 100, height: 40 });
  close(d.translateX, 25);
  close(d.translateY, 60);
  close(d.scaleX, 1);
  assert.equal(d.unsupported, null);
  const r = decompose({ transform: "none", translate: "none", rotate: "90deg", scale: "none", width: 1, height: 1 });
  close(r.rotate, 90);
  assert.match(decompose({ transform: "matrix(1, 0, 0.5, 1, 0, 0)", translate: "none", rotate: "none", scale: "none", width: 1, height: 1 }).unsupported, /skew/);
});

test("track evaluation holds the end values like fill: both", () => {
  const track = makeTrack("translateY", { delay: 100, duration: 200, from: 20, to: 0 });
  assert.equal(valueAt(track, 0), 20);
  close(valueAt(track, 200), 10);
  assert.equal(valueAt(track, 999), 0);
});

test("validation accepts a good document and rejects code-injection attempts", () => {
  assert.ok(validateMotion(makeDoc()));
  const attacks = [
    (d) => (d.elements[0].selector = "a{} body{background:url(//x)}"),
    (d) => (d.elements[0].selector = "a */ x"),
    (d) => (d.elements[0].id = "x; alert(1)"),
    (d) => (d.elements[0].tracks[0].keyframes[0].easing = "ease; } * { display:none"),
    (d) => (d.elements[0].tracks[0].keyframes[0].value = "1px)"),
    (d) => (d.elements[0].tracks[0].delayMs.value = -1),
    (d) => (d.source.background = "url(x)"),
    (d) => (d.version = "2.0"),
    // Both end up in comments inside exported code.
    (d) => (d.generator.method = "x)\nglobalThis.INJECTED = 1; //"),
    (d) => (d.source.name = { replace: 1 }),
  ];
  for (const attack of attacks) {
    const doc = makeDoc();
    attack(doc);
    assert.throws(() => validateMotion(doc), /Invalid Motion JSON/, attack.toString());
  }
});

test("selector allow list", () => {
  for (const ok of ['[data-motion="card-1"]', "#a", "body:nth-of-type(1) > div:nth-of-type(2)", ".card.a"]) assert.ok(isSafeSelector(ok), ok);
  for (const bad of ["a{", "a}", "a;b", "a<b", 'a["', "a)(", "a/**/", "a\\7d", "a\nb"]) assert.ok(!isSafeSelector(bad), JSON.stringify(bad));
});

test("stagger needs the same motion with increasing delays and similar durations", () => {
  const element = (id, delay, duration = 400) => ({ id, tracks: [makeTrack("opacity", { delay, duration, from: 0, to: 1 })] });
  const [stagger] = findStagger([element("c", 180), element("a", 0), element("b", 90), element("other", 400, 150)]);
  assert.deepEqual(stagger.elements, ["a", "b", "c"]);
  assert.equal(stagger.meanStepMs, 90);
  assert.ok(stagger.uniform);
});

test("polyline simplification keeps ends and corners", () => {
  const points = [0, 1, 2, 3, 4, 5, 6].map((x) => ({ x, y: x <= 3 ? x : 3 }));
  assert.deepEqual(simplify(points, 0.01).map((p) => p.x), [0, 3, 6]);
});
