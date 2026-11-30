# FrameSleuth

**Find out how a piece of UI motion works, with every number labelled as measured, estimated or unavailable.**

FrameSleuth is a command-line tool and a coding-agent skill. It captures a local page or imports an MP4 or GIF, describes the motion (timing, easing, transforms, opacity, stagger) in a versioned [Motion JSON](docs/motion-json.md) file, compares your version with the reference, and exports CSS keyframes or Web Animations API code. Everything runs on your machine.

![The FrameSleuth timeline viewer showing reference, candidate, changed pixels and an edit preview](docs/viewer.png)

## What it can and cannot know

| Source | Timing and values | Easing |
|---|---|---|
| Local page, CSS animation, transition or Web Animation | **measured** from the browser, and checked by replaying it against what was rendered | **measured** (declared) |
| Local page, motion set by script each frame | values **measured**, start and duration **estimated** | **unavailable** |
| MP4 or GIF | **estimated** from pixels, with a ± uncertainty on times | an **estimated** closest curve with a confidence, or **unavailable**. The original easing and CSS are never recoverable from video |

A fourth label, **authored**, marks values you edit by hand.

## Install

Prerequisites:

- Node.js 22 or later
- [FFmpeg](https://ffmpeg.org/download.html) (`ffmpeg` and `ffprobe`) on your `PATH`, needed for MP4 and GIF input. You can set `FRAMESLEUTH_FFMPEG` and `FRAMESLEUTH_FFPROBE` to full paths instead
- About 300 MB of disk space for Playwright's Chromium

```sh
git clone https://github.com/shajikfrancis/framesleuth.git
```

```sh
cd framesleuth
```

```sh
npm ci
npm run setup:browser
npm run build
```

On Linux, if Chromium fails to start, run `npx playwright install --with-deps chromium`.

The package is not published to npm. Run the CLI with `node dist/cli/main.js`, or run `npm link` once to get a `framesleuth` command.

## Quick start

The demo, "Tidepool", is an original three-card panel: the cards enter 90 ms apart, and a button lifts on hover and presses on click. A second copy has two deliberate timing changes.

Capture the reference:

```sh
node dist/cli/main.js analyze demo/reference/index.html --out out/reference --end 900ms
```

Capture the variant, whose third card starts 120 ms late:

```sh
node dist/cli/main.js analyze demo/variant/index.html --out out/variant --end 900ms
```

Compare them. This exits with code 1 because it finds differences:

```sh
node dist/cli/main.js compare out/reference out/variant --out out/compare-variant
```

Scrub, step through frames, and edit values with a live preview:

```sh
node dist/cli/main.js view out/reference out/variant
```

Export CSS and Web Animations API code:

```sh
node dist/cli/main.js export out/reference --out out/export
```

Run the export in the demo markup (with the original motion removed), then check it against the reference:

```sh
node dist/cli/main.js analyze "demo/exported/index.html?css=../../out/export/motion.css" --out out/replay-css --end 900ms
```

```sh
node dist/cli/main.js compare out/reference out/replay-css
```

For the JavaScript export, use `?js=../../out/export/motion.waapi.js`. `npm run demo` runs all of this, plus the MP4 and GIF import.

### Hover and click

```sh
node dist/cli/main.js analyze demo/reference/index.html --trigger click --target "[data-motion=sync-button]" --end 600ms --out out/ref-click
```

```sh
node dist/cli/main.js analyze demo/variant/index.html --trigger click --target "[data-motion=sync-button]" --end 600ms --out out/var-click
```

```sh
node dist/cli/main.js compare out/ref-click out/var-click --out out/compare-click
```

`t = 0` is the moment of the trigger. For `click`, the pointer already rests on the button and hover effects have finished, so only the click is recorded. When replaying a hover or click export, add `&trigger=hover` or `&trigger=click` to the demo URL.

### MP4 and GIF

Make test media from a capture, then import it:

```sh
node scripts/make-demo-media.mjs out/reference out/media/tidepool
```

```sh
node dist/cli/main.js analyze out/media/tidepool.mp4 --out out/from-mp4
```

`--start 100ms --end 800ms` picks a time range and `--region x,y,width,height` picks a rectangle. Both work for pages too, and both are recorded in the Motion JSON and the report.

### Your own pages

Mark the elements you care about with `data-motion="name"`, or pass `--track "<css selector>"` (repeatable). A local `.html` file is served on `127.0.0.1` for the capture; a dev server works as `http://localhost:5173/...`. `framesleuth analyze --help` lists every option.

## Sample output

`analyze` on the demo page (one element shown):

```text
Analysed reference/index.html (dom-sampling), 0 to 900 ms at 60 fps

  card-wind
    translateY 32 → 0 px | delay 260 ms (measured), duration 520 ms | easing cubic-bezier(0.22, 1, 0.36, 1) (measured)
    scale      0.94 → 1 ratio | delay 260 ms (measured), duration 520 ms | easing cubic-bezier(0.22, 1, 0.36, 1) (measured)
    opacity    0 → 1 alpha | delay 260 ms (measured), duration 520 ms | easing cubic-bezier(0.22, 1, 0.36, 1) (measured)
```

The same card imported from an MP4 of that capture. The true values are 260 ms, 520 ms and 32 px:

```text
  el-3
    opacity    0 → 1 alpha | delay 262.5 ±16.7 ms (estimated), duration 512.5 ±175 ms | easing cubic-bezier(0.22, 1, 0.36, 1) (estimated, medium confidence)
    translateY 31.716 → 0 px | delay 262.5 ±16.7 ms (estimated), duration 512.5 ±175 ms | easing cubic-bezier(0.22, 1, 0.36, 1) (estimated, low confidence)
```

This is a favourable case: flat colours, a plain background, clean encoding, and a curve that is on FrameSleuth's candidate list. Expect worse from real recordings.

`compare` on the variant:

```text
Verdict: DIFFERENT
  9 motion difference(s) beyond tolerance.
  30 of 55 frames differ, first at 266.667 ms.

Largest motion differences:
  card-wind opacity is off by up to 0.715 alpha at 383.333 ms (tolerance 0.03).
  card-wind translateY is off by up to 22.883 px at 383.333 ms (tolerance 1).
  card-wind translateY starts 120 ms later (reference 260 ms, candidate 380 ms, tolerance 20 ms).

Timestamps with the largest frame differences:
  400 ms: 7.290% of pixels changed
  416.667 ms: 7.229% of pixels changed
```

## Reading a comparison

`compare` writes `report.md`, `report.json` and diff images of the worst frames. Frames are paired by identical timestamp. FrameSleuth never auto-aligns or resizes, because either would hide the errors you are looking for.

| Metric | What it measures | Default tolerance (pages / pixel estimates) |
|---|---|---|
| Changed pixels | Share of pixels where any channel differs by more than 8/255 | 0.1% of the frame |
| Mean absolute error | Average colour error over the whole frame, 0 to 1 | reported only |
| Delay, duration, end error | Candidate minus reference, per element and property | 20 ms, widened to either side's uncertainty |
| Value error | Largest gap in one property at the same time | 1 px, 0.01 scale, 1°, 0.03 opacity / 2 px, 0.03, 3°, 0.08 |
| Position error | Distance between animated positions (resting box plus translate) | resting offset: 1 px / 2 px |

The report lists the capture settings (viewport, scale, trigger, fps, range, region, color scheme, reduced motion, browser build) and flags any that differ. If frame sizes differ, pixels are not compared at all. Exit codes: `0` match, `1` different or inconclusive, `2` error.

**Comparing an original design with a reference:** your layout and colors are supposed to differ, so use `--motion-only`. It compares timing and values and ignores pixels and resting layout. Elements pair by `data-motion` name between two pages, otherwise by position. Pair others yourself:

```sh
node dist/cli/main.js compare out/from-mp4 out/reference --motion-only --match el-1=card-tide --match el-2=card-water --match el-3=card-wind --match el-4=sync-button
```

On the demo this reports one difference: the small icon inside the button, which pixel analysis cannot separate from the button.

## The viewer

`framesleuth view <reference> [candidate]` serves a local page with:

- reference, candidate and changed-pixel panels driven by one clock, with play, speed, scrubbing and frame stepping (arrow keys);
- a timeline of every track, with the frames that differ marked above the scrubber;
- an editor for delay, duration, easing, and keyframe offsets and values. Edits are marked **authored**;
- a preview that runs the same code as the WAAPI export, with an overlay and a reduced-motion toggle;
- a live "your edit vs reference" list, and buttons to save `motion.edited.json` or download exports.

Edited files work with the CLI: `compare out/reference out/reference/motion.edited.json` and `export out/reference/motion.edited.json`.

## Exports and reduced motion

CSS output uses the individual `translate`, `rotate`, `scale` and `opacity` properties, so each can keep its own timing. Where tracks that share a property differ in timing (say `translateX` and `translateY`), they are resampled into shared keyframes and the file says so. Remove the original animation before applying an export.

Both formats include a reduced-motion variant by default. See [docs/reduced-motion.md](docs/reduced-motion.md).

## Use it as a coding-agent skill

[`skills/framesleuth/SKILL.md`](skills/framesleuth/SKILL.md) teaches an agent to inspect a reference, write a motion spec, build an original animation, and verify it with FrameSleuth.

1. Install FrameSleuth as above.
2. Copy the `skills/framesleuth` folder into your project's `.claude/skills/` (Claude Code), or into the skills folder of another agent that reads `SKILL.md`.
3. Tell the agent where FrameSleuth is if the `framesleuth` command is not on your `PATH`.

Then ask, for example:

```text
/framesleuth Study the card entrance in demo/reference/index.html and give my PricingCards component the same rhythm. Keep our colours and layout.
```

The skill has been written for Claude Code and has not yet been tested with other agents.

## How this differs from reanimate

[reanimate](https://github.com/NiazMorshed2007/reanimate) by Niaz Morshed inspired the capture, specify, build, verify loop. It is an agent skill, run with Bun, for cloning motion from live sites and recordings, including canvas, WebGL and WebGPU tracing, with an agent iterating until the clone matches. FrameSleuth is a separate implementation and shares none of its code or assets.

- **Understanding over cloning.** The output is a motion spec to apply to your own design.
- **Provenance in the data.** Each value is labelled measured, estimated, unavailable or authored, in a versioned, validated format.
- **A tool without an agent.** A Node.js CLI with `analyze`, `compare` and `export`; the skill is a layer on top.
- **An interactive timeline** to edit values and preview them.
- **Estimates from video** of position, scale, rotation and opacity for simple flat-background scenes, with uncertainty.
- **Narrower on purpose.** Local pages only for now; no GPU tracing. reanimate is far more capable for WebGL, canvas and live sites.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Playwright's Chromium is not installed` | `npm run setup:browser`. Rerun it after upgrading Playwright |
| `ffmpeg was not found` | Install FFmpeg and reopen the terminal, or set `FRAMESLEUTH_FFMPEG` and `FRAMESLEUTH_FFPROBE` |
| `Nothing to track` | Add `data-motion="name"` attributes or pass `--track` |
| A hover or click capture shows no motion | Check that `--target` matches the element that receives the event, and that the motion starts within the range |
| `N animation(s) were still running` | Raise `--end` |
| A page with ES modules fails to load assets | The server root is the current folder when the page is inside it; otherwise the page's folder. Use `--root` |
| Remote fonts or images are missing | Requests to other hosts are blocked and listed in the warnings. Use local copies you are allowed to use |
| Video import finds one big element, or too many | Crop with `--region`, trim with `--start` and `--end`, and prefer a flat background |
| `--out` is refused because `frames` exists | FrameSleuth only replaces frame folders it created. Pick another folder |
| Viewer port already in use | `--port 0` picks a free port |
| Frames differ between two machines | Fonts and Chromium builds differ across systems. Capture both sides on the same machine |

## Known limitations

**Page capture**
- Chromium only. Capture depends on its DevTools animation controls.
- The virtual clock covers `setTimeout`, `setInterval`, `requestAnimationFrame`, `requestIdleCallback`, `Date` and `performance.now`. It does not cover Web Workers, iframes' timing, `<video>`, animated GIFs inside the page, SVG SMIL, canvas animations driven by event timestamps, or smooth scrolling. Scroll-driven motion has no trigger yet.
- Pages that wait on real time or the network while loading may behave differently from a normal browser.
- Only 2D translate, scale, rotate and opacity become tracks. 3D and skew are reported as unsupported. Color, size, filter, clip-path and other animations are listed as unavailable. Pseudo-elements are not tracked.
- Opacity is the element's own, not multiplied by its ancestors'. Rotation comes from the rendered matrix, so turns beyond 180° are ambiguous.
- Bounds and the preview assume a centered `transform-origin`, and exports do not carry a custom one.
- Looping, reversed and multiple stacked animations fall back to sampled keyframes with unavailable easing.
- Exported CSS and WAAPI hold their end values (`fill: both`), which overrides later hover styles on the same properties. Exports contain motion only: constant transforms, such as a resting hover lift during a click, must already be in your styles.

**MP4 and GIF**
- Pixel analysis assumes separate, solid shapes over one flat background. Shadows, gradients, photos, overlapping or touching elements, color changes, blur and camera movement will mislead it.
- Elements are anonymous (`el-1`, `el-2`, ...). Nested parts merge into their parent, and static content is left out.
- "Scale 1", "no translation" and "opacity 1" mean the element's most solid frame. A color change can read as opacity.
- Rotation is only estimated for clearly elongated shapes.
- If an element starts invisible, FrameSleuth cannot see its movement start. It assumes the movement shares the fade's timing only when that explains the visible frames, and says so; otherwise that part is unavailable.
- Easing is chosen from 11 candidate curves. Springs and unusual curves become keyframes with unavailable easing.
- GIF timing is limited to whole centiseconds. Variable frame rate video is resampled to a constant rate.
- Limit of 900 frames per run and 24 elements per video.

**General**
- Viewer preview uses rectangular crops of the resting frame, so rounded or nested elements can show edges or a still copy underneath. It leaves out static content.
- Developed and tested on Windows 11. CI is configured for Ubuntu and Windows; see the repository's Actions tab for current results. macOS is untested.

## Privacy, safety and ethics

- Media stays local. There is no telemetry and no upload. During capture, requests to non-local hosts are blocked.
- The capture server and viewer listen only on `127.0.0.1`. While capturing a page inside your current folder, that folder is served locally (dot files excluded) until the capture ends.
- A page you capture runs its scripts in headless Chromium. Capture only pages you trust.
- Motion JSON is validated before export, so a shared file cannot smuggle CSS or JavaScript into the output.
- Study motion from work you made or have permission to use. Timing ideas are for learning; other people's code, fonts, images and brands remain theirs.

## Development

```sh
npm run build
```

```sh
npm test
```

| Path | Role |
|---|---|
| `src/core` | Motion JSON types, validation, easing and evaluation (browser safe) |
| `src/capture` | Playwright capture, virtual clock, local server |
| `src/media` | FFmpeg decoding and PNG frames |
| `src/analysis` | Browser-sampled and pixel-estimated motion |
| `src/compare` | Motion, frame and settings comparison, reports |
| `src/export` | CSS and WAAPI exporters (browser safe) |
| `src/viewer` | Local server and timeline app |
| `src/cli` | The `framesleuth` command |
| `demo` | The original Tidepool demo, its variant, and the export player |

What is planned and not yet built is in the [roadmap](docs/ROADMAP.md).

## License

[MIT](LICENSE).
