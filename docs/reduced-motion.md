# Reduced motion

Some people get dizzy or nauseous from movement on screen, and ask their system to
reduce it. Browsers expose that as `prefers-reduced-motion: reduce`.

## What the exported variant does

| In the full motion | In the reduced variant |
|---|---|
| Translate, scale, rotate | No movement. The final value applies at once |
| A fade that changes visibility (start and end opacity differ) | Kept, at most 150 ms, linear, no delay |
| Delay and stagger | Removed |
| Movement or flashing that returns to where it began (a press pulse) | Removed |

This is a starting point, not an accessibility guarantee. If a removed effect carried
information, such as confirming a click, replace it with a still cue: a color, outline
or text change. MotionCheck cannot invent that for you. The demo's own variant does:
hover shows an outline, and click gives one brief dim.

## Applying it to CSS exports

The default `motion.css` already contains the override:

```css
@media (prefers-reduced-motion: reduce) {
  [data-motion="card-tide"] { animation: mc-card-tide-reduced-opacity 150ms linear 0ms 1 normal both; }
}
```

Keep the block with the rules it overrides, and load it after them. Other options:

- `--reduced-motion only` writes `motion.reduced.css` with just the reduced rules, with
  no media query, for apps that have their own setting. Load it instead of the full file.
- `--reduced-motion off` leaves the override out. Only do this if you provide your own.

For hover and click exports, the rules apply under `.motioncheck-play` (change it with
`--scope`), so add that class on the event either way.

## Applying it to WAAPI exports

```js
import { play } from "./motion.waapi.js";

play(document);                               // follows the user's system setting
play(document, { reducedMotion: "always" });  // your own in-app setting
play(document, { reducedMotion: "never" });   // ignores the system setting; use with care
```

`play()` reads the setting each time it runs. If it can change while an animation is
running, listen for `change` on `matchMedia("(prefers-reduced-motion: reduce)")` and
call `play()` again.

CSS media queries cannot stop script-driven animations, so never rely on a CSS override
to calm a WAAPI or `requestAnimationFrame` animation.

## Checking it

Capture both with the setting on:

```sh
node dist/cli/main.js analyze demo/reference/index.html --reduced-motion reduce --end 900ms --out out/reduced
```

The printed tracks should be short `opacity` fades only. The viewer also has a
**reduced motion** checkbox above its preview.
