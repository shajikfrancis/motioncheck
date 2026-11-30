/**
 * Runs inside the captured page. `installController` is serialised by Playwright,
 * so it must not reference anything outside its own body.
 */

export interface RawElementSample {
  transform: string;
  translate: string;
  rotate: string;
  scale: string;
  opacity: string;
  /** Untransformed layout size. */
  width: number;
  height: number;
  /** Centre of the transformed bounding box, in viewport CSS pixels. */
  centerX: number;
  centerY: number;
}

export interface RawKeyframe {
  offset: number;
  easing: string;
  /** Computed values read with the animation held at this keyframe. */
  style: RawElementSample | null;
}

export interface RawAnimation {
  elementId: string | null;
  type: string;
  name: string;
  /** Virtual time at which the animation first existed. */
  birthMs: number;
  /** True when it began at the trigger or inside a timer or frame callback, so birthMs is exact. */
  birthExact: boolean;
  delayMs: number;
  durationMs: number;
  endDelayMs: number;
  iterations: number | null;
  iterationStart: number;
  direction: string;
  fill: string;
  playbackRate: number;
  effectEasing: string;
  properties: string[];
  pseudo: string | null;
  keyframes: RawKeyframe[];
}

export interface TrackedElement {
  id: string;
  name: string;
  selector: string;
}

export function installController(selectors: string[]): { elements: TrackedElement[]; unmatched: string[] } {
  const w = window as any;
  const cssEscape = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const found: { node: Element; id: string; name: string; selector: string }[] = [];
  const unmatched: string[] = [];
  const used = new Set<string>();
  for (const selector of selectors) {
    const nodes = Array.from(document.querySelectorAll(selector));
    if (!nodes.length) unmatched.push(selector);
    for (const node of nodes) {
      if (found.some((f) => f.node === node)) continue;
      const data = node.getAttribute("data-motion") ?? "";
      let id = (data || node.id || `el-${found.length + 1}`).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 80);
      while (used.has(id)) id = `${id.slice(0, 76)}-${found.length + 1}`;
      used.add(id);
      let own: string;
      if (data && document.querySelectorAll(`[data-motion="${cssEscape(data)}"]`).length === 1) own = `[data-motion="${cssEscape(data)}"]`;
      else if (node.id && /^[A-Za-z][\w-]*$/.test(node.id)) own = `#${node.id}`;
      else if (nodes.length === 1) own = selector;
      else {
        const path: string[] = [];
        for (let el: Element | null = node; el && el !== document.documentElement; el = el.parentElement) {
          const siblings = el.parentElement ? Array.from(el.parentElement.children).filter((c) => c.tagName === el!.tagName) : [el];
          path.unshift(`${el.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(el) + 1})`);
        }
        own = path.join(" > ");
      }
      found.push({ node, id, name: node.getAttribute("data-motion-name") ?? id, selector: own });
    }
  }

  const read = (node: Element): any => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    const html = node as HTMLElement;
    return {
      transform: style.transform,
      translate: style.getPropertyValue("translate") || "none",
      rotate: style.getPropertyValue("rotate") || "none",
      scale: style.getPropertyValue("scale") || "none",
      opacity: style.opacity,
      width: typeof html.offsetWidth === "number" ? html.offsetWidth : rect.width,
      height: typeof html.offsetHeight === "number" ? html.offsetHeight : rect.height,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
    };
  };

  const live = new Map<Animation, { birth: number }>();
  const ignored = new Set<Animation>();
  const declared: any[] = [];
  const meta = ["offset", "computedOffset", "easing", "composite"];

  const register = (animation: Animation, now: number, exact: boolean) => {
    live.set(animation, { birth: now });
    animation.pause();
    const effect = animation.effect as KeyframeEffect | null;
    if (!effect || typeof effect.getKeyframes !== "function") return;
    const timing = effect.getComputedTiming();
    const frames = effect.getKeyframes() as any[];
    const target = effect.target;
    const entry = found.find((f) => f.node === target);
    const duration = typeof timing.duration === "number" ? timing.duration : 0;
    const delay = Number(timing.delay ?? 0);
    const record = {
      elementId: entry && !effect.pseudoElement ? entry.id : null,
      type: animation.constructor.name,
      name: (animation as any).animationName ?? (animation as any).transitionProperty ?? animation.id ?? "",
      birthMs: now,
      birthExact: exact,
      delayMs: delay,
      durationMs: duration,
      endDelayMs: Number(timing.endDelay ?? 0),
      iterations: Number.isFinite(timing.iterations) ? (timing.iterations as number) : null,
      iterationStart: timing.iterationStart ?? 0,
      direction: timing.direction ?? "normal",
      fill: timing.fill ?? "none",
      playbackRate: animation.playbackRate,
      effectEasing: timing.easing ?? "linear",
      properties: Array.from(new Set(frames.flatMap((f) => Object.keys(f).filter((k) => !meta.includes(k))))),
      pseudo: effect.pseudoElement ?? null,
      keyframes: [] as any[],
    };
    for (const frame of frames) {
      const offset = frame.computedOffset ?? frame.offset ?? 0;
      let style = null;
      if (entry && duration > 0) {
        // Just inside the active interval, so fill modes do not matter.
        animation.currentTime = delay + Math.min(Math.max(offset * duration, 0), duration - 0.0005);
        style = read(entry.node);
      }
      record.keyframes.push({ offset, easing: frame.easing ?? "linear", style });
    }
    declared.push(record);
  };

  /** Returns true when an animation was completed, so its events are still to be delivered. */
  const sync = (now: number, exact: boolean): boolean => {
    let completed = false;
    for (const animation of document.getAnimations()) {
      if (!live.has(animation) && !ignored.has(animation)) register(animation, now, exact);
    }
    for (const [animation, info] of live) {
      // Cancelled by the page: setting a time would bring it back.
      if (animation.playState === "idle") {
        live.delete(animation);
        ignored.add(animation);
        continue;
      }
      const end = Number(animation.effect?.getComputedTiming().endTime ?? Infinity);
      const local = (now - info.birth) * (animation.playbackRate || 1);
      if (Number.isFinite(end) && local >= end - 1e-6 && animation.playbackRate > 0) {
        // finish() lets pages that chain work from finish or animationend carry on.
        if (animation.playState !== "finished") {
          animation.finish();
          completed = true;
        }
      } else {
        animation.currentTime = local;
      }
    }
    return completed;
  };

  /** Brings animations to `now`, then picks up anything chained from a finish event. */
  const update = async (now: number, exact: boolean) => {
    for (let i = 0; i < 4 && sync(now, exact); i++) await w.__motioncheckClock.rendered();
    if (document.getAnimations().some((a) => !live.has(a) && !ignored.has(a))) sync(now, false);
  };
  let origin = 0;

  w.__motioncheck = {
    /** Marks the current virtual time as t = 0 and registers what the trigger started. */
    begin: async () => {
      origin = w.__motioncheckClock.now();
      await update(0, true);
    },
    /** Moves to t, keeping animations in step after every timer and frame callback on the way. */
    goTo: async (t: number) => {
      await w.__motioncheckClock.advance(origin + t, (time: number) => update(time - origin, true));
      await update(t, false);
    },
    /** Completes everything already running, so only motion caused by the trigger is recorded. */
    settle: () => {
      for (const animation of document.getAnimations()) {
        const end = Number(animation.effect?.getComputedTiming().endTime ?? Infinity);
        if (Number.isFinite(end)) animation.finish();
        else {
          animation.pause();
          animation.currentTime = 0;
        }
        ignored.add(animation);
      }
    },
    sample: () => Object.fromEntries(found.map((f) => [f.id, read(f.node)])),
    declared: () => declared,
    running: () =>
      Array.from(live.keys()).filter((a) => a.playState !== "finished" && a.playState !== "idle").length,
    untracked: () => declared.filter((d) => d.elementId === null).length,
    background: () => {
      for (const node of [document.body, document.documentElement]) {
        const color = getComputedStyle(node).backgroundColor;
        const parts = color.match(/[\d.]+/g)?.map(Number);
        if (parts && (parts.length < 4 || parts[3] > 0)) {
          return "#" + parts.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
        }
      }
      return "#ffffff";
    },
  };

  return { elements: found.map(({ id, name, selector }) => ({ id, name, selector })), unmatched };
}
