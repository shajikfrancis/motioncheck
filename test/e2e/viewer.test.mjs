import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { cli, ok, json, track, OUT, ROOT } from "./cli.mjs";
import { serveViewer } from "../../dist/viewer/server.js";

const dir = `${OUT}/viewer`;

test("viewer: scrub, step, edit, preview, save, then compare the edit", async (t) => {
  rmSync(`${ROOT}${dir}`, { recursive: true, force: true });
  ok("analyze", "demo/reference/index.html", "--out", `${dir}/ref`, "--end", "900ms");
  ok("analyze", "demo/variant/index.html", "--out", `${dir}/var`, "--end", "900ms");
  const server = await serveViewer(join(ROOT, dir, "ref"), join(ROOT, dir, "var"), 0);
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    await server.close();
  });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(server.url);
  await page.waitForSelector("#timeline .row");
  assert.equal(await page.textContent("#verdict"), "DIFFERENT");

  await page.click("#worst li:first-child button");
  await page.waitForFunction(() => /^[1-9][\d.]*%$/.test(document.getElementById("diff-score").textContent));
  const at = await page.textContent("#time");
  await page.click("#step-forward");
  assert.notEqual(await page.textContent("#time"), at);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.textContent("#time"), at);

  const sprite = () => page.$eval('#preview [data-id="card-wind"]', (el) => getComputedStyle(el).translate);
  const before = await sprite();
  await page.click('#timeline .row:has-text("card-wind · translateY")');
  const delay = page.getByRole("spinbutton", { name: "Delay", exact: true });
  await delay.fill("380");
  await delay.press("Tab");
  assert.notEqual(await sprite(), before, "the preview follows the edit");
  assert.match(await page.textContent("#edit-diffs"), /card-wind translateY starts 120 ms later/);

  const duration = page.getByRole("spinbutton", { name: "Duration", exact: true });
  await duration.fill("600");
  await duration.press("Tab");
  const value = page.getByRole("spinbutton", { name: "Keyframe 1 value" });
  await value.fill("48");
  await value.press("Tab");

  // An invalid easing is refused and changes nothing.
  const easing = page.getByRole("textbox", { name: "Easing for every segment" });
  await easing.fill("wobble");
  await easing.press("Tab");
  assert.match(await page.textContent("#status"), /not a CSS easing/);

  await page.click("#save");
  await page.waitForFunction(() => /^Saved /.test(document.getElementById("status").textContent));
  const saved = json(`${dir}/ref/motion.edited.json`);
  const edited = track(saved, "card-wind", "translateY");
  assert.deepEqual([edited.delayMs.value, edited.durationMs.value, edited.keyframes[0].value], [380, 600, 48]);
  assert.deepEqual([edited.delayMs.provenance, edited.keyframes[0].provenance, edited.keyframes[1].provenance], ["authored", "authored", "measured"]);

  const download = page.waitForEvent("download");
  await page.click("#export-css");
  assert.equal((await download).suggestedFilename(), "motion.css");

  // Writes need the custom header, so another web page cannot make them.
  const forged = await fetch(`${server.url}api/save`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
  assert.equal(forged.status, 403);
  assert.equal((await fetch(`${server.url}js/capture/page-capture.js`)).status, 404);
  assert.deepEqual(errors, []);

  // The saved edit works with compare and export.
  const result = cli("compare", `${dir}/ref`, `${dir}/ref/motion.edited.json`, "--out", `${dir}/cmp-edit`);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /card-wind translateY starts 120 ms later/);
  ok("export", `${dir}/ref/motion.edited.json`, "--out", `${dir}/export-edited`);
  ok("analyze", `demo/exported/index.html?css=../../${dir}/export-edited/motion.css`, "--out", `${dir}/rt-edited`, "--end", "1000ms");
  const replayed = track(json(`${dir}/rt-edited/motion.json`), "card-wind", "translateY");
  assert.deepEqual([replayed.delayMs.value, replayed.durationMs.value, replayed.keyframes[0].value], [380, 600, 48]);
});
