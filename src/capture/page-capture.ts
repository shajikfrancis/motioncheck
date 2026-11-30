/**
 * Repeatable page capture. The page runs on a virtual clock (timers, requestAnimationFrame,
 * Date, performance.now) while every CSS animation, CSS transition and Web Animation is
 * held and seeked to the exact requested time.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import type { CaptureSettings, Rect, SourceInfo, Trigger } from "../core/types.js";
import { frameName, prepareOutput, writeManifest, type FrameRef } from "../media/frame-set.js";
import { MAX_FRAMES } from "../media/ffmpeg.js";
import { installController, type RawAnimation, type RawElementSample, type TrackedElement } from "./inpage.js";
import { isLocalUrl, openPageTarget } from "./target.js";
import { installClock } from "./virtual-clock.js";

export interface PageCaptureOptions {
  input: string;
  outDir: string;
  root?: string;
  trigger: Trigger;
  /** Element to hover or click. */
  target?: string;
  track: string[];
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  colorScheme: "light" | "dark";
  reducedMotion: "no-preference" | "reduce";
  fps: number;
  startMs: number;
  endMs: number;
  region: Rect | null;
}

export interface PageSamples {
  source: SourceInfo;
  elements: TrackedElement[];
  samples: { t: number; elements: Record<string, RawElementSample> }[];
  animations: RawAnimation[];
  warnings: string[];
}

const SETTLE_MS = 3000;

async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({
      args: ["--force-color-profile=srgb", "--disable-gpu", "--font-render-hinting=none", "--disable-lcd-text"],
    });
  } catch (error: any) {
    if (/Executable doesn't exist|playwright install/i.test(error.message)) {
      throw new Error("Playwright's Chromium is not installed. Run: npm run setup:browser");
    }
    throw error;
  }
}

const advance = (page: Page, ms: number) =>
  page.evaluate(async (by) => {
    const clock = (window as any).__framesleuthClock;
    await clock.advance(clock.now() + by);
    await clock.rendered();
  }, ms);

async function settle(page: Page): Promise<void> {
  await advance(page, SETTLE_MS);
  // Twice: finishing one animation may start the next.
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => (window as any).__framesleuth.settle());
    await advance(page, 100);
  }
}

export async function capturePage(options: PageCaptureOptions): Promise<PageSamples> {
  const { trigger, fps, startMs, endMs, viewport, deviceScaleFactor, region } = options;
  if (trigger !== "load" && !options.target) throw new Error(`--trigger ${trigger} needs --target <css selector>`);
  const total = Math.floor((endMs * fps) / 1000 + 1e-6);
  const first = Math.ceil((startMs * fps) / 1000 - 1e-6);
  if (total - first + 1 > MAX_FRAMES) throw new Error(`That range is more than ${MAX_FRAMES} frames. Shorten it or lower --fps.`);
  if (total < first) throw new Error("The time range contains no frames");
  if (region && (region.x + region.width > viewport.width || region.y + region.height > viewport.height)) {
    throw new Error(`--region must fit inside the ${viewport.width}x${viewport.height} viewport`);
  }

  const target = await openPageTarget(options.input, options.root);
  let browser: Browser | null = null;
  try {
    prepareOutput(options.outDir);
    browser = await launch();
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor,
      colorScheme: options.colorScheme,
      reducedMotion: options.reducedMotion,
      locale: "en-US",
      timezoneId: "UTC",
      serviceWorkers: "block",
    });
    const blocked = new Set<string>();
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (isLocalUrl(url)) return route.continue();
      blocked.add(new URL(url).host || url.slice(0, 40));
      return route.abort();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      if (isLocalUrl(socket.url())) socket.connectToServer();
      else socket.close();
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.addInitScript(installClock);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Animation.enable");
    // Freeze the document timeline so nothing advances on wall-clock time while we set up.
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });

    const response = await page.goto(target.url, { waitUntil: "load" });
    if (response && !response.ok()) throw new Error(`The page answered HTTP ${response.status()}`);
    if (!isLocalUrl(page.url())) throw new Error("The page redirected away from localhost");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    const setup = await page.evaluate(installController, options.track);
    const warnings: string[] = setup.unmatched.map((s) => `No element matched --track ${s}`);
    if (!setup.elements.length) {
      throw new Error(`Nothing to track. Add data-motion="name" attributes or pass --track <css selector>. Tried: ${options.track.join(", ")}`);
    }

    if (trigger !== "load") {
      await page.mouse.move(0, 0);
      await settle(page);
      const locator = page.locator(options.target!).first();
      const box = (await locator.count()) ? await locator.boundingBox() : null;
      if (!box) throw new Error(`--target ${options.target} did not match a visible element`);
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (trigger === "click") {
        // Let hover effects finish first, so only the click is recorded.
        await page.mouse.move(point.x, point.y);
        await settle(page);
        await page.mouse.down();
        await page.mouse.up();
      } else {
        await page.mouse.move(point.x, point.y);
      }
    }

    const samples: PageSamples["samples"] = [];
    const frames: FrameRef[] = [];
    await page.evaluate(() => (window as any).__framesleuth.begin() as Promise<void>);
    for (let k = 0; k <= total; k++) {
      const t = Math.round((k * 1_000_000) / fps) / 1000;
      if (k > 0) await page.evaluate((to) => (window as any).__framesleuth.goTo(to) as Promise<void>, t);
      if (k < first) continue;
      const raw = await page.evaluate(() => (window as any).__framesleuth.sample() as Record<string, RawElementSample>);
      if (region) {
        for (const sample of Object.values(raw)) {
          sample.centerX -= region.x;
          sample.centerY -= region.y;
        }
      }
      samples.push({ t, elements: raw });
      const file = frameName(frames.length);
      await page.screenshot({ path: join(options.outDir, file), clip: region ?? undefined, animations: "allow", caret: "hide" });
      frames.push({ t, file });
    }

    const result = await page.evaluate(() => {
      const c = (window as any).__framesleuth;
      return { animations: c.declared() as RawAnimation[], running: c.running() as number, untracked: c.untracked() as number, background: c.background() as string };
    });
    if (result.running) warnings.push(`${result.running} animation(s) were still running at ${endMs} ms; raise --end to see them finish.`);
    if (result.untracked) warnings.push(`${result.untracked} animation(s) target elements or pseudo-elements that are not tracked.`);
    for (const host of blocked) warnings.push(`Blocked a non-local request to ${host}; capture stays on this machine.`);
    for (const message of pageErrors.slice(0, 5)) warnings.push(`Page error: ${message}`);

    const capture: CaptureSettings = {
      viewport,
      deviceScaleFactor,
      trigger,
      target: options.target ?? null,
      colorScheme: options.colorScheme,
      reducedMotion: options.reducedMotion,
      browser: `chromium ${browser.version()}`,
      clock: "virtual-seek",
    };
    const frame = region ?? { x: 0, y: 0, ...viewport };
    const source: SourceInfo = {
      kind: "page",
      name: target.name,
      sha256: target.sha256,
      frame: { width: Math.round(frame.width * deviceScaleFactor), height: Math.round(frame.height * deviceScaleFactor) },
      fps,
      nativeFps: null,
      nativeDurationMs: null,
      range: { startMs, endMs },
      region,
      background: result.background,
      capture,
    };
    const output: PageSamples = { source, elements: setup.elements, samples, animations: result.animations, warnings };
    writeManifest(options.outDir, { source, frames });
    writeFileSync(join(options.outDir, "samples.json"), JSON.stringify(output) + "\n");
    return output;
  } finally {
    await browser?.close();
    await target.close();
  }
}
