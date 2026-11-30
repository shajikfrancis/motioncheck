import { round } from "./simplify.js";
import type { MotionElement, Provenance, Stagger, Track } from "./types.js";

/**
 * A stagger is the same property moving over the same values on several elements,
 * each starting later than the one before.
 */
export function findStagger(elements: MotionElement[]): Stagger[] {
  const groups = new Map<string, { id: string; track: Track }[]>();
  for (const element of elements) {
    for (const track of element.tracks) {
      if (track.delayMs.value === null) continue;
      const first = track.keyframes[0].value;
      const last = track.keyframes[track.keyframes.length - 1].value;
      // Coarse buckets so estimated values from similar elements still group together.
      const bucket = track.unit === "px" ? 4 : track.unit === "deg" ? 3 : 0.1;
      const key = `${track.property}:${Math.round(first / bucket)}:${Math.round(last / bucket)}`;
      const list = groups.get(key) ?? [];
      list.push({ id: element.id, track });
      groups.set(key, list);
    }
  }
  const result: Stagger[] = [];
  // Members of one stagger also last about as long as each other.
  const lists = [...groups.values()].flatMap((all) => {
    const clusters: (typeof all)[] = [];
    for (const item of [...all].sort((a, b) => a.track.durationMs.value! - b.track.durationMs.value!)) {
      const head = clusters[clusters.length - 1]?.[0].track.durationMs;
      const slack = Math.max(head?.value! * 0.15, item.track.durationMs.uncertaintyMs ?? 0);
      if (head && item.track.durationMs.value! - head.value! <= slack) clusters[clusters.length - 1].push(item);
      else clusters.push([item]);
    }
    return clusters;
  });
  for (const list of lists) {
    if (list.length < 3) continue;
    list.sort((a, b) => a.track.delayMs.value! - b.track.delayMs.value!);
    const delays = list.map((x) => x.track.delayMs.value!);
    const steps = delays.slice(1).map((d, i) => round(d - delays[i]));
    if (steps.some((s) => s <= 1)) continue;
    const mean = steps.reduce((s, x) => s + x, 0) / steps.length;
    const slack = Math.max(8, ...list.map((x) => x.track.delayMs.uncertaintyMs ?? 0));
    const provenances = list.map((x) => x.track.delayMs.provenance);
    const provenance: Provenance = provenances.every((p) => p === "measured")
      ? "measured"
      : provenances.includes("authored")
        ? "authored"
        : "estimated";
    result.push({
      property: list[0].track.property,
      elements: list.map((x) => x.id),
      delaysMs: delays,
      stepsMs: steps,
      meanStepMs: round(mean),
      uniform: steps.every((s) => Math.abs(s - mean) <= slack),
      provenance,
    });
  }
  return result;
}
