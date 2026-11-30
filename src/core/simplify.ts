export interface Point {
  x: number;
  y: number;
}

/**
 * Ramer-Douglas-Peucker for a function of time: distance is measured vertically,
 * so `tolerance` is in the units of y. Always keeps both ends.
 */
export function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length <= 2) return points.slice();
  const a = points[0];
  const b = points[points.length - 1];
  let worst = 0;
  let index = -1;
  for (let i = 1; i < points.length - 1; i++) {
    const t = b.x === a.x ? 0 : (points[i].x - a.x) / (b.x - a.x);
    const distance = Math.abs(points[i].y - (a.y + (b.y - a.y) * t));
    if (distance > worst) {
      worst = distance;
      index = i;
    }
  }
  if (worst <= tolerance || index < 0) return [a, b];
  return [...simplify(points.slice(0, index + 1), tolerance), ...simplify(points.slice(index), tolerance).slice(1)];
}

export function round(value: number, places = 3): number {
  const f = 10 ** places;
  const r = Math.round(value * f) / f;
  return r === 0 ? 0 : r;
}
