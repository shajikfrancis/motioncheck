/**
 * Decomposes the 2D transform a browser reports into translate, rotate and scale,
 * composed in the order CSS applies them: translate, rotate, scale, transform.
 */

/** [a, b, c, d, e, f], as in CSS matrix(). */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export interface RawStyle {
  transform: string;
  translate: string;
  rotate: string;
  scale: string;
  /** Border box size in layout pixels, used to resolve percentage translates. */
  width: number;
  height: number;
}

export interface Decomposed {
  translateX: number;
  translateY: number;
  scaleX: number;
  scaleY: number;
  rotate: number;
  /** Reason when the transform cannot be represented, such as 3D or skew. */
  unsupported: string | null;
}

function length(token: string, base: number): number {
  const n = parseFloat(token);
  return token.trim().endsWith("%") ? (n / 100) * base : n;
}

function angle(token: string): number {
  const n = parseFloat(token);
  if (token.endsWith("turn")) return n * 360;
  if (token.endsWith("grad")) return n * 0.9;
  if (token.endsWith("rad")) return (n * 180) / Math.PI;
  return n;
}

export function decompose(style: RawStyle): Decomposed {
  let unsupported: string | null = null;
  let m: Matrix = IDENTITY_MATRIX;
  if (style.translate && style.translate !== "none") {
    const parts = style.translate.split(/\s+/);
    if (parts.length > 2 && parseFloat(parts[2]) !== 0) unsupported = "3D translate";
    m = multiply(m, [1, 0, 0, 1, length(parts[0], style.width), parts[1] ? length(parts[1], style.height) : 0]);
  }
  if (style.rotate && style.rotate !== "none") {
    const parts = style.rotate.split(/\s+/);
    if (parts.length > 1) unsupported = "rotation about a 3D axis";
    const r = (angle(parts[parts.length - 1]) * Math.PI) / 180;
    m = multiply(m, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]);
  }
  if (style.scale && style.scale !== "none") {
    const parts = style.scale.split(/\s+/).map((p) => (p.endsWith("%") ? parseFloat(p) / 100 : parseFloat(p)));
    m = multiply(m, [parts[0], 0, 0, parts[1] ?? parts[0], 0, 0]);
  }
  if (style.transform && style.transform !== "none") {
    const match = /^matrix(3d)?\(([^)]*)\)$/.exec(style.transform);
    const v = match ? match[2].split(",").map(Number) : [];
    if (match && !match[1] && v.length === 6) {
      m = multiply(m, v as Matrix);
    } else if (match && match[1] && v.length === 16) {
      const flat = [v[2], v[3], v[6], v[7], v[8], v[9], v[11], v[14]].every((x) => Math.abs(x) < 1e-6);
      if (!flat) unsupported = "3D transform";
      m = multiply(m, [v[0], v[1], v[4], v[5], v[12], v[13]]);
    } else {
      unsupported = "unrecognised transform";
    }
  }
  const [a, b, c, d, e, f] = m;
  const scaleX = Math.hypot(a, b);
  const det = a * d - b * c;
  const scaleY = scaleX === 0 ? Math.hypot(c, d) : det / scaleX;
  const shear = scaleX === 0 || scaleY === 0 ? 0 : (a * c + b * d) / (scaleX * Math.abs(scaleY));
  if (Math.abs(shear) > 1e-3) unsupported = "skewed transform";
  return {
    translateX: e,
    translateY: f,
    scaleX,
    scaleY,
    rotate: scaleX === 0 ? 0 : (Math.atan2(b, a) * 180) / Math.PI,
    unsupported,
  };
}
