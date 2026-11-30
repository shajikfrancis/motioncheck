# Motion JSON, version 1.0

`motion.json` is FrameSleuth's description of how something moved. A machine-readable
schema is in [`schema/motion.schema.json`](../schema/motion.schema.json). The validator in
`src/core/validate.ts` is stricter than the schema: it also parses every easing and
selector, and checks keyframe order and unique ids.

## Versioning

`format` is always `framesleuth.motion`. `version` is `major.minor`:

- **minor** adds optional fields. Readers of the same major version accept the file.
- **major** changes or removes meaning. Readers refuse a major version they do not know.

This build writes `1.0` and reads `1.x`.

## Provenance

| Label | Meaning |
|---|---|
| `measured` | Read from the source: computed style, a declared animation, or media metadata |
| `estimated` | Inferred from samples or pixels. Times may carry `uncertaintyMs` (a ± bound) |
| `unavailable` | The source cannot support the value. `value` is `null` |
| `authored` | Edited by a person. It is no longer evidence about the source |

The label applies to the object it sits on. `samples.provenance` covers every sample;
each keyframe has its own label, which also covers that keyframe's `easing`.
`uncertaintyMs` on a pixel estimate reflects the sampling step and disagreement between
curves that fit about equally well. It is a heuristic, not a statistical confidence interval.

`measured` is about the capture that was made: this page, browser, viewport and trigger.

## Document

| Field | Meaning |
|---|---|
| `generator` | `name`, `version`, and `method`: `dom-sampling` or `pixel-estimation` |
| `source.kind` | `page`, `video` or `gif` |
| `source.name`, `source.sha256` | File name (never an absolute path) and hash of the input file; for pages, of the HTML entry file only |
| `source.frame` | Frame size in image pixels |
| `source.fps` | Rate the source was sampled at |
| `source.nativeFps`, `source.nativeDurationMs` | From media metadata; `null` for pages |
| `source.range` | `startMs`, `endMs` inspected |
| `source.region` | Inspected rectangle, or `null` for the full frame |
| `source.background` | `#rrggbb` or `null` |
| `source.capture` | Viewport, device scale factor, trigger, target, color scheme, reduced motion, browser build, clock. `null` for imported media |
| `timeline.durationMs` | End of the described timeline |
| `elements[]` | See below |
| `stagger[]` | Three or more elements moving one property over similar values and durations, with increasing delays. `stepsMs`, `meanStepMs`, `uniform` |
| `warnings[]` | Things a reader should know about this run |

## Time and units

All times are milliseconds from `t = 0`: the trigger for pages (navigation for `load`),
or the start of the file for media. `--start` does not move `t = 0`.

`translateX`, `translateY` are in CSS px for pages and media px for video and GIF, and
`bounds` uses the same unit. `rotate` is in degrees. `scale`, `scaleX`, `scaleY` and
`opacity` are ratios. Transforms compose as translate, then rotate, then scale, about
the element's center.

## Element

| Field | Meaning |
|---|---|
| `id` | Letters, digits, `-`, `_`. From `data-motion` or `id` for pages; `el-N` in reading order for media |
| `name`, `selector` | Display name, and the selector exports attach to |
| `bounds` | Resting (untransformed) box relative to the region |
| `tracks[]` | One per property that changed |
| `unavailable[]` | `{ property, reason }` for what could not be analyzed |

## Track

```json
{
  "property": "translateY",
  "unit": "px",
  "delayMs": { "value": 260, "provenance": "measured" },
  "durationMs": { "value": 520, "provenance": "measured" },
  "easing": { "value": "cubic-bezier(0.22, 1, 0.36, 1)", "provenance": "measured", "note": "Declared by the CSSAnimation." },
  "keyframes": [
    { "offset": 0, "value": 32, "provenance": "measured", "easing": "cubic-bezier(0.22, 1, 0.36, 1)" },
    { "offset": 1, "value": 0, "provenance": "measured" }
  ],
  "samples": { "provenance": "measured", "values": [{ "t": 250, "v": 32 }, { "t": 266.667, "v": 30.1589 }] }
}
```

- `offset` runs from 0 (at `delayMs`) to 1 (at `delayMs + durationMs`). Offsets never
  decrease; equal offsets express a jump. The first is 0 and the last is 1.
- A keyframe's `easing` shapes the segment that starts there. Without it, the segment is linear.
- Before the delay a track holds its first value, and after the end its last (`fill: both`).
- `easing` on the track is the single curve that describes it. It is `unavailable` when
  segments use different curves (read the keyframes, which keep their own) or when the
  curve is unknown (keyframes then follow the samples with straight lines).
- Estimated easings include `fit`: normalized `rmse`, a `confidence`, and `alternatives`.
- `samples.values[].v` is `null` where the property could not be observed.
- `notes[]` records caveats and assumptions. Read them.

Supported easings: `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out`,
`cubic-bezier()`, `steps()`, `step-start`, `step-end`, and `linear()`.

## Other files in an analysis folder

`frames.json` (source settings and the timestamp of each frame), `frames/*.png`, and for
pages `samples.json` (raw computed styles and declared animations). These support
`compare` and `view`; only `motion.json` is a stable format.
