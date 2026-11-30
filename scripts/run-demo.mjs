// The README walkthrough, end to end: capture, compare, export, replay and import.
//   npm run build && npm run demo
import { spawnSync } from "node:child_process";

function run(command, args, expected = 0) {
  console.log(`\n$ ${command === process.execPath ? "node" : command} ${args.map((a) => (/[\s?&[\]]/.test(a) ? `"${a}"` : a)).join(" ")}`);
  const { status } = spawnSync(command, args, { stdio: "inherit" });
  if (status !== expected) {
    console.error(`\nExpected exit code ${expected}, got ${status}.`);
    process.exit(1);
  }
}
const framesleuth = (args, expected) => run(process.execPath, ["dist/cli/main.js", ...args], expected);

framesleuth(["analyze", "demo/reference/index.html", "--out", "out/reference", "--end", "900ms"]);
framesleuth(["analyze", "demo/reference/index.html", "--out", "out/reference-again", "--end", "900ms"]);
framesleuth(["compare", "out/reference", "out/reference-again", "--out", "out/compare-baseline", "--pixel-tolerance", "0", "--max-changed", "0"]);
framesleuth(["analyze", "demo/variant/index.html", "--out", "out/variant", "--end", "900ms"]);
// compare exits 1 when it finds differences, which is what should happen here.
framesleuth(["compare", "out/reference", "out/variant", "--out", "out/compare-variant"], 1);
framesleuth(["export", "out/reference", "--out", "out/export"]);
for (const [kind, file] of [["css", "motion.css"], ["js", "motion.waapi.js"]]) {
  framesleuth(["analyze", `demo/exported/index.html?${kind}=../../out/export/${file}`, "--out", `out/replay-${kind}`, "--end", "900ms"]);
  framesleuth(["compare", "out/reference", `out/replay-${kind}`, "--out", `out/compare-replay-${kind}`]);
}
run(process.execPath, ["scripts/make-demo-media.mjs", "out/reference", "out/media/tidepool"]);
framesleuth(["analyze", "out/media/tidepool.mp4", "--out", "out/from-mp4"]);
framesleuth(["analyze", "out/media/tidepool.gif", "--out", "out/from-gif"]);

console.log("\nDemo finished. Open the timeline with:\n  node dist/cli/main.js view out/reference out/variant");
