/** Pixel utilities for finding and measuring moving shapes on a flat background. */
import type { Rect } from "../core/types.js";
import type { Image } from "../media/png.js";

export type Rgb = [number, number, number];

/** Differences below this are treated as compression noise or dithering. */
export const NOISE = 10;

/** Most common colour along the frame border, plus the share of the border that matches it. */
export function borderColor(image: Image): { color: Rgb; share: number } {
  const { width, height, data } = image;
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  const border: number[] = [];
  for (let x = 0; x < width; x++) border.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) border.push(y * width, y * width + width - 1);
  for (const p of border) {
    const [r, g, b] = [data[p * 4], data[p * 4 + 1], data[p * 4 + 2]];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bucket.n++;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
  }
  const top = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
  const color: Rgb = [Math.round(top.r / top.n), Math.round(top.g / top.n), Math.round(top.b / top.n)];
  let matching = 0;
  for (const p of border) {
    if (Math.max(Math.abs(data[p * 4] - color[0]), Math.abs(data[p * 4 + 1] - color[1]), Math.abs(data[p * 4 + 2] - color[2])) <= NOISE) matching++;
  }
  return { color, share: matching / border.length };
}

/** Per pixel distance from the background colour (largest channel difference). */
export function contrastMap(image: Image, background: Rgb): Uint8Array {
  const out = new Uint8Array(image.width * image.height);
  const d = image.data;
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    out[p] = Math.max(Math.abs(d[i] - background[0]), Math.abs(d[i + 1] - background[1]), Math.abs(d[i + 2] - background[2]));
  }
  return out;
}

/** Connected components (8 neighbours) of a binary mask, as bounding boxes. */
export function components(mask: Uint8Array, width: number, height: number): { rect: Rect; pixels: number[] }[] {
  const seen = new Uint8Array(mask.length);
  const found: { rect: Rect; pixels: number[] }[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    seen[start] = 1;
    const pixels = [start];
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    for (let head = 0; head < pixels.length; head++) {
      const p = pixels[head];
      const x = p % width;
      const y = (p / width) | 0;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (mask[n] && !seen[n]) {
            seen[n] = 1;
            pixels.push(n);
          }
        }
      }
    }
    found.push({ rect: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, pixels });
  }
  return found;
}

export interface ShapeMeasure {
  /** Robust peak contrast; scales with opacity over a flat background. */
  peak: number;
  area: number;
  cx: number;
  cy: number;
  /** Second central moments of the thresholded shape. */
  mxx: number;
  myy: number;
  mxy: number;
  box: Rect;
}

/**
 * Measures the shape inside a component. The threshold is half of this frame's own peak
 * contrast, so the outline stays put while the element fades.
 */
export function measureShape(contrast: Uint8Array, width: number, pixels: number[]): ShapeMeasure | null {
  const histogram = new Int32Array(256);
  let visible = 0;
  for (const p of pixels) {
    if (contrast[p] > NOISE) {
      histogram[contrast[p]]++;
      visible++;
    }
  }
  if (visible < 24) return null;
  let above = 0;
  let peak = 255;
  // 90th percentile of the visible pixels: ignores a few specular or ringing pixels.
  while (peak > 0 && (above += histogram[peak]) < visible * 0.1) peak--;
  if (peak < NOISE + 4) return null;
  const cut = peak * 0.5;
  let area = 0;
  let sx = 0;
  let sy = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pixels) {
    if (contrast[p] < cut) continue;
    const x = (p % width) + 0.5;
    const y = ((p / width) | 0) + 0.5;
    area++;
    sx += x;
    sy += y;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  if (area < 24) return null;
  const cx = sx / area;
  const cy = sy / area;
  let mxx = 0;
  let myy = 0;
  let mxy = 0;
  for (const p of pixels) {
    if (contrast[p] < cut) continue;
    const dx = (p % width) + 0.5 - cx;
    const dy = ((p / width) | 0) + 0.5 - cy;
    mxx += dx * dx;
    myy += dy * dy;
    mxy += dx * dy;
  }
  return {
    peak,
    area,
    cx,
    cy,
    mxx: mxx / area,
    myy: myy / area,
    mxy: mxy / area,
    box: { x: minX - 0.5, y: minY - 0.5, width: maxX - minX + 1, height: maxY - minY + 1 },
  };
}

/** Principal axis in degrees and how elongated the shape is (1 means no preferred axis). */
export function principalAxis(m: ShapeMeasure): { angle: number; elongation: number } {
  const half = Math.hypot((m.mxx - m.myy) / 2, m.mxy);
  const mean = (m.mxx + m.myy) / 2;
  return {
    angle: (Math.atan2(2 * m.mxy, m.mxx - m.myy) / 2) * (180 / Math.PI),
    elongation: Math.sqrt((mean + half) / Math.max(1e-9, mean - half)),
  };
}
