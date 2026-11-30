import type { Rect } from "../core/types.js";

export class UsageError extends Error {}

/** "250", "250ms" or "1.5s" */
export function parseTime(text: string, flag: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s)?$/.exec(text.trim());
  if (!match) throw new UsageError(`${flag} expects a time such as 250, 250ms or 1.5s`);
  return Number(match[1]) * (match[2] === "s" ? 1000 : 1);
}

export function parseNumber(text: string, flag: string, min = 0, max = Infinity): number {
  const n = Number(text);
  if (text.trim() === "" || !Number.isFinite(n) || n < min || n > max) {
    throw new UsageError(`${flag} expects a number${max === Infinity ? ` of at least ${min}` : ` from ${min} to ${max}`}`);
  }
  return n;
}

export function parseRegion(text: string): Rect {
  const parts = text.split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0) || parts[2] < 8 || parts[3] < 8) {
    throw new UsageError("--region expects x,y,width,height in whole pixels, at least 8x8");
  }
  const [x, y, width, height] = parts;
  return { x, y, width, height };
}

export function parseViewport(text: string): { width: number; height: number } {
  const match = /^(\d{2,4})x(\d{2,4})$/i.exec(text);
  if (!match) throw new UsageError("--viewport expects WIDTHxHEIGHT, such as 960x600");
  return { width: Number(match[1]), height: Number(match[2]) };
}

export function oneOf<T extends string>(value: string, allowed: readonly T[], flag: string): T {
  if (!allowed.includes(value as T)) throw new UsageError(`${flag} must be one of: ${allowed.join(", ")}`);
  return value as T;
}
