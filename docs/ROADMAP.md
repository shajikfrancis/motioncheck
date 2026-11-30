# Roadmap

> **Nothing on this page works yet.** These are plans, not features, and their order may change.
> An item moves to the README only once it works and has tests.

## 0.2: more inputs and outputs

- [ ] **Planned: Lottie import.** Read layer transforms, opacity and keyframe easing from
  Lottie JSON as `measured`, and list expressions, masks and shape morphs as `unavailable`.
- [ ] **Planned: Motion for React exporter**, with a reduced-motion path built on its
  reduced-motion hook.
- [ ] **Planned: GSAP exporter**, timelines with a `matchMedia` reduced variant.
  Both exporters must replay in the demo and pass `compare`, like CSS and WAAPI do.

## 0.3: remote pages, with approval

- [ ] **Planned: approved remote-page capture.** Off by default. The user approves each
  origin before anything loads; nothing is uploaded. Needs: an allow list, redirects and
  subresources checked against it, private-network addresses blocked, no reuse of browser
  profiles or credentials, capture settings and approval recorded in the report, and
  clear guidance on permission and site terms. Today's loopback-only rule stays the default.
- [ ] **Planned: scroll trigger.**

## 0.4: at scale

- [ ] **Planned: batch comparisons** from a manifest of reference and candidate pairs,
  with one summary report.
- [ ] **Planned: CI motion regression checks.** Stored baselines, JUnit and annotation
  output, per-project tolerances, and a way to review and accept intended changes.
  (`compare` already sets exit codes; the workflow around it does not exist yet.)

## Later

- [ ] **Planned: a library of reusable patterns.** Original, licensed Motion JSON
  patterns (staggered entrance, press feedback, sheet transitions), each with a
  reduced-motion variant and provenance of `authored`.
- [ ] **Exploring:** spring fitting, tracking overlapping elements and textured
  backgrounds in video, `transform-origin`, color and size tracks, Firefox and WebKit.
