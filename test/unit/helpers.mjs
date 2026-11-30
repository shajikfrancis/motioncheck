export function makeTrack(property, { delay = 0, duration = 300, from = 0, to = 1, easing = "linear" } = {}) {
  const timing = (value) => ({ value, provenance: "measured" });
  return {
    property,
    unit: property.startsWith("translate") ? "px" : property === "rotate" ? "deg" : property === "opacity" ? "alpha" : "ratio",
    delayMs: timing(delay),
    durationMs: timing(duration),
    easing: { value: easing, provenance: "measured" },
    keyframes: [
      { offset: 0, value: from, provenance: "measured", easing },
      { offset: 1, value: to, provenance: "measured" },
    ],
    samples: { provenance: "measured", values: [] },
  };
}

export function makeDoc(tracks = [makeTrack("translateY", { delay: 100, from: 24, to: 0 })]) {
  return {
    format: "framesleuth.motion",
    version: "1.0",
    generator: { name: "framesleuth", version: "0.1.0", method: "dom-sampling" },
    source: {
      kind: "page", name: "x/index.html", sha256: null, frame: { width: 400, height: 300 }, fps: 60, nativeFps: null,
      nativeDurationMs: null, range: { startMs: 0, endMs: 800 }, region: null, background: "#ffffff", capture: null,
    },
    timeline: { durationMs: 800 },
    elements: [
      { id: "card", name: "card", selector: '[data-motion="card"]', bounds: { value: { x: 10, y: 10, width: 100, height: 80 }, provenance: "measured" }, tracks, unavailable: [] },
    ],
    stagger: [],
    warnings: [],
  };
}
