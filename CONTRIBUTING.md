# Contributing

1. `npm ci`, `npm run setup:browser`, `npm run build`. FFmpeg must be on your `PATH`.
2. `npm test` runs unit tests and the end-to-end demo checks.
3. Keep `src/core`, `src/export` and `src/compare/motion.ts` free of Node imports; the viewer runs them in the browser.
4. Never label an inferred value `measured`. New analysis needs a test against a known truth.
5. Examples and assets must be original or licensed for this use. Do not submit recordings or copies of other products' interfaces.
6. Roadmap features stay marked as planned until they work and have tests.
