/**
 * Replaces the page's sources of time with one counter that only moves when told to.
 * Injected before any page script, so it must not reference anything outside its own body.
 *
 * Playwright's own fake clock is not used: while paused, its performance.now() still moves
 * with real load time, which shifts requestAnimationFrame-driven motion between runs.
 */
export function installClock(): void {
  const w = window as any;
  const EPOCH = Date.UTC(2020, 0, 1);
  const FRAME = 1000 / 60;
  const MAX_CALLBACKS = 20000;
  const RealDate = Date;
  const nativeFrame = window.requestAnimationFrame.bind(window);
  let now = 0;
  let nextId = 1;
  let order = 0;
  const timers = new Map<number, { at: number; order: number; every: number | null; fn: Function; args: unknown[] }>();
  const frames = new Map<number, Function>();

  const addTimer = (fn: unknown, delay: unknown, every: boolean, args: unknown[]): number => {
    // String callbacks would need eval; they are ignored.
    if (typeof fn !== "function") return 0;
    const ms = Math.max(1, Number(delay) || 0);
    const id = nextId++;
    timers.set(id, { at: now + ms, order: order++, every: every ? ms : null, fn, args });
    return id;
  };
  const remove = (id: number) => {
    timers.delete(id);
    frames.delete(id);
  };
  w.setTimeout = (fn: unknown, delay?: unknown, ...args: unknown[]) => addTimer(fn, delay, false, args);
  w.setInterval = (fn: unknown, delay?: unknown, ...args: unknown[]) => addTimer(fn, delay, true, args);
  w.clearTimeout = remove;
  w.clearInterval = remove;
  w.requestAnimationFrame = (fn: Function) => {
    const id = nextId++;
    frames.set(id, fn);
    return id;
  };
  w.cancelAnimationFrame = remove;
  w.requestIdleCallback = (fn: Function) => addTimer(() => fn({ didTimeout: false, timeRemaining: () => 10 }), 1, false, []);
  w.cancelIdleCallback = remove;
  Object.defineProperty(performance, "now", { configurable: true, value: () => now });

  function VirtualDate(this: unknown, ...args: any[]): any {
    if (!new.target) return new RealDate(EPOCH + now).toString();
    return Reflect.construct(RealDate, args.length ? args : [EPOCH + now], new.target);
  }
  VirtualDate.prototype = RealDate.prototype;
  Object.setPrototypeOf(VirtualDate, RealDate);
  (VirtualDate as any).now = () => Math.floor(EPOCH + now);
  w.Date = VirtualDate;

  const call = (fn: Function, args: unknown[]) => {
    try {
      fn(...args);
    } catch (error) {
      w.reportError(error);
    }
  };

  w.__motioncheckClock = {
    now: () => now,
    /** Lets the browser run a real rendering step, which is when animation events are delivered. */
    rendered: () => new Promise<void>((done) => nativeFrame(() => nativeFrame(() => done()))),
    /** Runs everything due up to `to`, in time order, calling `after` once each batch has run. */
    async advance(to: number, after?: (time: number) => Promise<void> | void) {
      let calls = 0;
      for (;;) {
        let timer: [number, { at: number; order: number }] | null = null;
        for (const entry of timers) {
          if (!timer || entry[1].at < timer[1].at || (entry[1].at === timer[1].at && entry[1].order < timer[1].order)) timer = entry;
        }
        const frameAt = frames.size ? (Math.floor(now / FRAME + 1e-6) + 1) * FRAME : Infinity;
        const timerAt = timer ? timer[1].at : Infinity;
        const next = Math.min(frameAt, timerAt);
        if (next > to + 1e-6) break;
        if (++calls > MAX_CALLBACKS) throw new Error("The page schedules callbacks without letting time pass.");
        now = Math.max(now, next);
        if (timerAt <= frameAt) {
          const [id] = timer!;
          const item = timers.get(id)!;
          if (item.every === null) timers.delete(id);
          else {
            item.at += item.every;
            item.order = order++;
          }
          call(item.fn, item.args);
        } else {
          const due = [...frames];
          for (const [id, fn] of due) {
            if (!frames.delete(id)) continue;
            call(fn, [now]);
          }
        }
        await null; // let promise callbacks run before time moves again
        if (after) await after(now);
      }
      now = Math.max(now, to);
    },
  };
}
