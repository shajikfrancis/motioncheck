/** The timeline viewer. Runs in the browser and shares core, compare and export code with the CLI. */
import { parseEasing } from "../../core/easing.js";
import { findStagger } from "../../core/stagger.js";
import type { MotionDoc, MotionElement, Provenance, Track } from "../../core/types.js";
import { validateMotion } from "../../core/validate.js";
import { compareMotion } from "../../compare/motion.js";
import type { Report } from "../../compare/report.js";
import { toCss } from "../../export/css.js";
import { toWaapi, waapiSpec } from "../../export/waapi.js";

type Side = "reference" | "candidate";
interface RunData {
  doc: MotionDoc;
  frames: number[];
}
interface Session {
  reference: RunData;
  candidate: RunData | null;
  report: Report | null;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) (node as any)[key] = value;
    else node.setAttribute(key, String(value));
  }
  node.append(...children);
  return node;
}

let session: Session;
let base: Side = "reference";
let edited: MotionDoc;
let selected: { element: string; property: string } | null = null;
let times: number[] = [];
let index = 0;
let playing = false;
let previewAnimations: Animation[] = [];
const images: Record<Side, Map<number, Promise<HTMLImageElement>>> = { reference: new Map(), candidate: new Map() };

const run = (side: Side) => session[side]!;
const clone = <T>(value: T): T => structuredClone(value);

function frameImage(side: Side, i: number): Promise<HTMLImageElement> {
  let cached = images[side].get(i);
  if (!cached) {
    const img = new Image();
    img.src = `/frames/${side}/${i}`;
    cached = img.decode().then(() => img);
    images[side].set(i, cached);
  }
  return cached;
}

/** Index of the frame captured at time t, or -1 when that side has none. */
function frameAt(side: Side, t: number): number {
  return session[side]?.frames.findIndex((x) => Math.abs(x - t) < 0.5) ?? -1;
}

async function paint(canvas: HTMLCanvasElement, side: Side, i: number): Promise<ImageData | null> {
  const size = run(side).doc.source.frame;
  if (canvas.width !== size.width || canvas.height !== size.height) {
    canvas.width = size.width;
    canvas.height = size.height;
  }
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (i < 0) {
    context.fillStyle = "#888";
    context.font = "20px system-ui";
    context.fillText("No frame at this time", 20, 40);
    return null;
  }
  const img = await frameImage(side, i);
  context.drawImage(img, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

let renderToken = 0;
async function render(): Promise<void> {
  const token = ++renderToken;
  const t = times[index] ?? 0;
  $<HTMLInputElement>("scrub").value = String(index);
  $("time").textContent = `${t.toFixed(1)} ms · frame ${index + 1} of ${times.length}`;
  seekPreview(t);
  const lane = edited.timeline.durationMs || 1;
  for (const head of document.querySelectorAll<HTMLElement>(".playhead")) head.style.left = `${Math.min(100, (t / lane) * 100)}%`;

  if (!session.reference.frames.length) return;
  const refIndex = frameAt("reference", t);
  const refData = await paint($<HTMLCanvasElement>("ref-canvas"), "reference", refIndex);
  updateGhost(refIndex);
  if (token !== renderToken || !session.candidate?.frames.length) return;
  const candData = await paint($<HTMLCanvasElement>("cand-canvas"), "candidate", frameAt("candidate", t));
  if (token !== renderToken) return;
  drawDiff(refData, candData);
}

function drawDiff(a: ImageData | null, b: ImageData | null): void {
  const canvas = $<HTMLCanvasElement>("diff-canvas");
  const score = $("diff-score");
  if (!a || !b || a.width !== b.width || a.height !== b.height) {
    score.textContent = "not comparable here";
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  canvas.width = a.width;
  canvas.height = a.height;
  const out = new ImageData(a.width, a.height);
  const tolerance = session.report?.frames?.tolerances.pixel ?? 8;
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const max = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    const differs = max > tolerance;
    if (differs) changed++;
    const grey = 180 + (a.data[i] * 0.2126 + a.data[i + 1] * 0.7152 + a.data[i + 2] * 0.0722) * 0.29;
    out.data[i] = differs ? 230 : grey;
    out.data[i + 1] = differs ? 0 : grey;
    out.data[i + 2] = differs ? 150 : grey;
    out.data[i + 3] = 255;
  }
  canvas.getContext("2d")!.putImageData(out, 0, 0);
  score.textContent = `${((changed / (a.width * a.height)) * 100).toFixed(3)}%`;
}

// ---------- edit preview ----------

/** Frame pixels per Motion JSON unit: the device scale factor for pages, 1 for media. */
const pixelScale = (doc: MotionDoc) => doc.source.capture?.deviceScaleFactor ?? 1;

function contains(outer: MotionElement, inner: MotionElement): boolean {
  const a = outer.bounds.value;
  const b = inner.bounds.value;
  return !!a && !!b && outer !== inner && b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height && a.width * a.height > b.width * b.height;
}

function buildPreview(): void {
  const stage = $("preview");
  stage.replaceChildren();
  const source = run(base);
  const doc = source.doc;
  const scale = pixelScale(doc);
  const width = doc.source.frame.width / scale;
  const height = doc.source.frame.height / scale;
  stage.style.width = `${width}px`;
  stage.style.height = `${height}px`;
  const box = $("preview-box");
  box.style.aspectRatio = `${width} / ${height}`;
  box.style.background = doc.source.background ?? "#fff";

  const sprites = new Map<string, HTMLDivElement>();
  // Large boxes first, so that contained elements can be nested inside them, as in a DOM.
  const ordered = [...edited.elements].filter((e) => e.bounds.value).sort((a, b) => b.bounds.value!.width * b.bounds.value!.height - a.bounds.value!.width * a.bounds.value!.height);
  for (const element of ordered) {
    const b = element.bounds.value!;
    const parent = [...ordered].reverse().find((o) => contains(o, element) && sprites.has(o.id));
    const origin = parent ? parent.bounds.value! : { x: 0, y: 0 };
    const sprite = h("div", { className: "sprite" });
    sprite.dataset.id = element.id;
    Object.assign(sprite.style, {
      left: `${b.x - origin.x}px`,
      top: `${b.y - origin.y}px`,
      width: `${b.width}px`,
      height: `${b.height}px`,
      // Pixels come from the last captured frame, where entrances have settled.
      backgroundImage: source.frames.length ? `url(/frames/${base}/${source.frames.length - 1})` : "none",
      backgroundColor: source.frames.length ? "transparent" : "#0b7285",
      backgroundSize: `${width}px ${height}px`,
      backgroundPosition: `${-b.x}px ${-b.y}px`,
    });
    (parent ? sprites.get(parent.id)! : stage).append(sprite);
    sprites.set(element.id, sprite);
  }
  stage.append(h("img", { className: "ghost", alt: "", hidden: true, width, height }));
  fitPreview();
  animatePreview();
}

function animatePreview(): void {
  for (const animation of previewAnimations) animation.cancel();
  previewAnimations = [];
  const spec = waapiSpec(edited);
  const items = $<HTMLInputElement>("reduced").checked ? spec.reduced : spec.full;
  for (const element of edited.elements) {
    const sprite = $("preview").querySelector<HTMLElement>(`[data-id="${CSS.escape(element.id)}"]`);
    if (!sprite) continue;
    for (const item of items.filter((x) => x.selector === element.selector)) {
      const animation = sprite.animate(item.keyframes as Keyframe[], item.options);
      animation.pause();
      previewAnimations.push(animation);
    }
  }
  seekPreview(times[index] ?? 0);
}

function seekPreview(t: number): void {
  for (const animation of previewAnimations) animation.currentTime = t;
}

function fitPreview(): void {
  const stage = $("preview");
  const width = parseFloat(stage.style.width);
  if (width) stage.style.transform = `scale(${$("preview-box").clientWidth / width})`;
}

function updateGhost(refIndex: number): void {
  const ghost = $("preview").querySelector<HTMLImageElement>(".ghost");
  if (!ghost) return;
  ghost.hidden = !$<HTMLInputElement>("onion").checked || refIndex < 0;
  if (!ghost.hidden) ghost.src = `/frames/reference/${refIndex}`;
}

// ---------- timeline and editor ----------

const findTrack = (doc: MotionDoc, element: string, property: string) => doc.elements.find((e) => e.id === element)?.tracks.find((t) => t.property === property);

function badge(provenance: Provenance): HTMLElement {
  return h("span", { className: `badge ${provenance}` }, provenance);
}

function drawTimeline(): void {
  const total = edited.timeline.durationMs || 1;
  const rows: HTMLElement[] = [];
  const bar = (kind: string, track: Track) => {
    const node = h("span", { className: `bar ${kind}` });
    node.style.left = `${Math.min(100, (track.delayMs.value! / total) * 100)}%`;
    node.style.width = `${Math.max(0.4, Math.min(100 - parseFloat(node.style.left), (track.durationMs.value! / total) * 100))}%`;
    return node;
  };
  for (const element of edited.elements) {
    for (const track of element.tracks) {
      const lane = h("span", { className: "lane" });
      // The reference bar is matched by id; unmatched ids simply show no grey bar.
      const original = findTrack(session.reference.doc, element.id, track.property);
      if (original) lane.append(bar("reference", original));
      lane.append(bar("edit", track), h("span", { className: "playhead" }));
      const row = h("button", { type: "button", className: "row" }, h("span", { className: "label" }, `${element.id} · ${track.property}`), lane);
      row.setAttribute("aria-pressed", String(selected?.element === element.id && selected.property === track.property));
      row.title = `delay ${track.delayMs.value} ms, duration ${track.durationMs.value} ms`;
      row.onclick = () => {
        selected = { element: element.id, property: track.property };
        drawTimeline();
        drawEditor();
        void render();
      };
      rows.push(row);
    }
  }
  $("timeline").replaceChildren(...(rows.length ? rows : [h("p", { className: "hint" }, "This motion has no tracks.")]));
}

/** Applies one change to a copy and keeps it only if the result is still valid Motion JSON. */
function apply(change: (track: Track) => void): void {
  const next = clone(edited);
  change(findTrack(next, selected!.element, selected!.property)!);
  const end = Math.max(next.source.range.endMs, ...next.elements.flatMap((e) => e.tracks.map((t) => t.delayMs.value! + t.durationMs.value!)));
  next.timeline.durationMs = end;
  next.stagger = findStagger(next.elements);
  try {
    validateMotion(next);
  } catch (error: any) {
    $("status").textContent = error.message;
    drawEditor();
    return;
  }
  edited = next;
  $("status").textContent = "Edited. The preview and the comparison below are updated; nothing is saved yet.";
  rebuildTimes();
  animatePreview();
  drawTimeline();
  drawEditor();
  drawEditDiffs();
  void render();
}

function drawEditor(): void {
  const form = $("editor");
  const track = selected && findTrack(edited, selected.element, selected.property);
  if (!track) {
    form.replaceChildren(h("p", { className: "hint" }, "Select a track in the timeline."));
    return;
  }
  const authored = { provenance: "authored" as const };
  const numberInput = (label: string, value: number, onChange: (n: number) => void, step = "any") => {
    const input = h("input", { type: "number", step, value: String(value) });
    input.setAttribute("aria-label", label);
    input.onchange = () => {
      if (input.value.trim() !== "" && Number.isFinite(input.valueAsNumber)) onChange(input.valueAsNumber);
      else drawEditor();
    };
    return input;
  };
  const timing = (label: string, key: "delayMs" | "durationMs") =>
    h(
      "label",
      {},
      h("span", {}, `${label} (ms) `, badge(track[key].provenance), track[key].uncertaintyMs ? ` ±${track[key].uncertaintyMs}` : ""),
      numberInput(label, track[key].value!, (n) => apply((t) => (t[key] = { value: n, ...authored }))),
    );

  const easing = h("input", { type: "text", value: track.easing.value ?? "", placeholder: "per keyframe or unavailable" });
  easing.setAttribute("aria-label", "Easing for every segment");
  easing.onchange = () => {
    const value = easing.value.trim();
    if (!parseEasing(value)) {
      $("status").textContent = `"${value}" is not a CSS easing this tool supports.`;
      drawEditor();
      return;
    }
    apply((t) => {
      t.easing = { value, ...authored };
      t.keyframes.forEach((k, i) => (k.easing = i < t.keyframes.length - 1 ? value : undefined));
    });
  };

  const rows = track.keyframes.map((frame, i) =>
    h(
      "tr",
      {},
      h(
        "td",
        {},
        i === 0 || i === track.keyframes.length - 1
          ? String(frame.offset)
          : numberInput(`Keyframe ${i + 1} offset`, frame.offset, (n) => apply((t) => Object.assign(t.keyframes[i], { offset: n, ...authored }))),
      ),
      h("td", {}, numberInput(`Keyframe ${i + 1} value`, frame.value, (n) => apply((t) => Object.assign(t.keyframes[i], { value: n, ...authored })))),
      h("td", {}, frame.easing ?? (i < track.keyframes.length - 1 ? "linear" : "")),
      h("td", {}, badge(frame.provenance)),
    ),
  );
  const notes = [track.easing.note, ...(track.notes ?? [])].filter(Boolean) as string[];
  const fit = track.easing.fit;
  form.replaceChildren(
    h("h2", {}, `${selected!.element} · ${selected!.property} (${track.unit})`),
    h("div", { className: "fields" }, timing("Delay", "delayMs"), timing("Duration", "durationMs"), h("label", {}, h("span", {}, "Easing ", badge(track.easing.provenance)), easing)),
    ...(fit
      ? [h("p", { className: "hint" }, `Fit: ${fit.confidence} confidence, error ${fit.rmse}.${fit.alternatives.length ? ` Also plausible: ${fit.alternatives.map((a) => a.easing).join("; ")}.` : ""}`)]
      : []),
    h("table", {}, h("thead", {}, h("tr", {}, ...["Offset", "Value", "Easing to next", "Source"].map((x) => h("th", {}, x)))), h("tbody", {}, ...rows)),
    ...notes.map((note) => h("p", { className: "hint" }, note)),
  );
  form.onsubmit = (event) => event.preventDefault();
}

// ---------- reports ----------

function jumpTo(t: number): void {
  let best = 0;
  times.forEach((x, i) => {
    if (Math.abs(x - t) < Math.abs(times[best] - t)) best = i;
  });
  index = best;
  void render();
}

function differenceItems(list: { message: string; atMs: number | null }[], empty: string): HTMLElement[] {
  if (!list.length) return [h("li", {}, empty)];
  return list.slice(0, 20).map((d) => {
    if (d.atMs === null) return h("li", {}, d.message);
    return h("li", {}, h("button", { type: "button", onclick: () => jumpTo(d.atMs!) }, d.message));
  });
}

function drawEditDiffs(): void {
  const result = compareMotion(session.reference.doc, edited);
  $("edit-diffs").replaceChildren(...differenceItems(result.differences, "No difference beyond tolerance in timing, values or position."));
}

function drawReport(): void {
  const report = session.report;
  const verdict = $("verdict");
  if (report) {
    verdict.hidden = false;
    verdict.textContent = report.verdict.toUpperCase();
    verdict.className = report.verdict;
  }
  const worst = report?.frames?.worst ?? [];
  $("worst").replaceChildren(
    ...(worst.length
      ? worst.map((w) =>
          h("li", {}, h("button", { type: "button", onclick: () => jumpTo(w.t) }, `${w.t} ms: ${(w.changedRatio * 100).toFixed(3)}% of pixels, mean error ${w.meanAbsoluteError}`)),
        )
      : [h("li", {}, !report ? "Open the viewer with a candidate to compare." : (report.framesSkippedBecause ?? "No frame exceeds the tolerance."))]),
  );
  $("captured-diffs").replaceChildren(...differenceItems(report?.motion.differences ?? [], report ? "No motion difference beyond tolerance." : "No candidate loaded."));
  $("metrics").replaceChildren(...Object.entries(report?.metrics ?? {}).flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
  $("settings").textContent = JSON.stringify(
    { reference: session.reference.doc.source, candidate: session.candidate?.doc.source ?? null, differences: report?.settings.differences ?? [] },
    null,
    2,
  );

  const heat = report?.frames;
  const peak = heat?.maxChangedRatio || 1;
  $("heat").replaceChildren(
    ...times.map((t) => {
      const score = heat?.frames.find((f) => Math.abs(f.t - t) < 0.5);
      const cell = h("span");
      cell.style.opacity = score && score.changedRatio > heat!.tolerances.changedRatio ? String(0.25 + 0.75 * (score.changedRatio / peak)) : "0";
      return cell;
    }),
  );
}

// ---------- transport ----------

function rebuildTimes(): void {
  const current = times[index] ?? 0;
  const { range, fps } = session.reference.doc.source;
  const step = 1000 / fps;
  const set = new Set<number>(session.reference.frames);
  if (!set.size) for (let t = range.startMs; t <= range.endMs + 0.01; t += step) set.add(Math.round(t * 1000) / 1000);
  // An edit may run past the captured range; keep stepping available there.
  for (let t = Math.max(...set) + step; t <= edited.timeline.durationMs + step / 2; t += step) set.add(Math.round(t * 1000) / 1000);
  times = [...set].sort((a, b) => a - b);
  $<HTMLInputElement>("scrub").max = String(times.length - 1);
  index = Math.max(0, times.findIndex((t) => t >= current - 0.5));
}

function setPlaying(next: boolean): void {
  playing = next;
  $("play").textContent = playing ? "Pause" : "Play";
  if (!playing) return;
  if (index >= times.length - 1) index = 0;
  const origin = performance.now();
  const from = times[index];
  // One clock drives every panel, so they cannot drift apart.
  const tick = (now: number) => {
    if (!playing) return;
    const t = from + (now - origin) * Number($<HTMLSelectElement>("speed").value);
    let next = index;
    while (next < times.length - 1 && times[next + 1] <= t) next++;
    if (next !== index) {
      index = next;
      void render();
    }
    if (index >= times.length - 1) setPlaying(false);
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function step(by: number): void {
  setPlaying(false);
  index = Math.min(times.length - 1, Math.max(0, index + by));
  void render();
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadBase(): void {
  edited = clone(run(base).doc);
  selected = null;
  rebuildTimes();
  buildPreview();
  drawTimeline();
  drawEditor();
  drawEditDiffs();
  void render();
}

async function start(): Promise<void> {
  const response = await fetch("/api/session");
  if (!response.ok) throw new Error(`The session could not be loaded (HTTP ${response.status}).`);
  session = await response.json();
  const { doc } = session.reference;
  $("summary").textContent = `${doc.source.fps} fps · ${doc.source.range.startMs}–${doc.source.range.endMs} ms · ${doc.generator.method}`;
  $("ref-name").textContent = doc.source.name;
  if (session.candidate) {
    $("cand-name").textContent = session.candidate.doc.source.name;
    $<HTMLSelectElement>("base").append(h("option", { value: "candidate" }, "candidate motion"));
  }
  $("cand-figure").hidden = !session.candidate?.frames.length;
  $("diff-figure").hidden = !session.candidate?.frames.length;

  $("play").onclick = () => setPlaying(!playing);
  $("step-back").onclick = () => step(-1);
  $("step-forward").onclick = () => step(1);
  $<HTMLInputElement>("scrub").oninput = (event) => {
    setPlaying(false);
    index = Number((event.target as HTMLInputElement).value);
    void render();
  };
  document.addEventListener("keydown", (event) => {
    if ((event.target as HTMLElement).closest("input, select, textarea")) return;
    if (event.key === "ArrowLeft") step(-1);
    else if (event.key === "ArrowRight") step(1);
    else return;
    event.preventDefault();
  });
  $("onion").onchange = () => void render();
  $("reduced").onchange = animatePreview;
  window.addEventListener("resize", fitPreview);
  $<HTMLSelectElement>("base").onchange = (event) => {
    base = (event.target as HTMLSelectElement).value as Side;
    loadBase();
  };
  $("reset").onclick = () => {
    loadBase();
    $("status").textContent = "Edits discarded.";
  };
  $("download").onclick = () => download("motion.edited.json", JSON.stringify(edited, null, 2) + "\n");
  $("export-css").onclick = () => download("motion.css", toCss(edited));
  $("export-js").onclick = () => download("motion.waapi.js", toWaapi(edited));
  $("save").onclick = async () => {
    const result = await fetch("/api/save", {
      method: "POST",
      headers: { "content-type": "application/json", "x-motioncheck": "1" },
      body: JSON.stringify({ base, motion: edited }),
    });
    const body = await result.json();
    $("status").textContent = result.ok ? `Saved ${body.saved}` : `Not saved: ${body.error}`;
  };

  loadBase();
  drawReport();
  fitPreview();
}

start().catch((error) => {
  $("error").hidden = false;
  $("error").textContent = error.message;
});
