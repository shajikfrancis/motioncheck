import { parseEasing } from "./easing.js";
import type { Property, Track } from "./types.js";

export const IDENTITY: Record<Property, number> = {
  translateX: 0,
  translateY: 0,
  scale: 1,
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
  opacity: 1,
};

/**
 * Value of a track at time t (ms from t = 0), holding the first value before the
 * delay and the last value after the end (the same as CSS `animation-fill-mode: both`).
 */
export function valueAt(track: Track, t: number): number {
  const delay = track.delayMs.value ?? 0;
  const duration = track.durationMs.value ?? 0;
  const frames = track.keyframes;
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (t < delay) return first.value;
  if (duration <= 0 || t >= delay + duration) return last.value;
  const p = (t - delay) / duration;
  let i = 0;
  while (i < frames.length - 2 && p >= frames[i + 1].offset) i++;
  const a = frames[i];
  const b = frames[i + 1];
  const span = b.offset - a.offset;
  if (span <= 0) return b.value;
  const ease = parseEasing(a.easing ?? "linear") ?? ((x: number) => x);
  return a.value + (b.value - a.value) * ease(Math.min(1, Math.max(0, (p - a.offset) / span)));
}

export function trackEndMs(track: Track): number {
  return (track.delayMs.value ?? 0) + (track.durationMs.value ?? 0);
}
