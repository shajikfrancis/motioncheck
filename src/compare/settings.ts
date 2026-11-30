/** Differences in how two inputs were captured. Browser safe. */
import type { MotionDoc } from "../core/types.js";

export interface SettingDifference {
  setting: string;
  reference: unknown;
  candidate: unknown;
  /** blocks-pixels: frame comparison is meaningless. warning: results may reflect the setup. */
  effect: "blocks-pixels" | "warning";
}

export function compareSettings(a: MotionDoc, b: MotionDoc): SettingDifference[] {
  const out: SettingDifference[] = [];
  const check = (setting: string, x: unknown, y: unknown, effect: SettingDifference["effect"] = "warning") => {
    if (JSON.stringify(x ?? null) !== JSON.stringify(y ?? null)) out.push({ setting, reference: x ?? null, candidate: y ?? null, effect });
  };
  check("frame size", a.source.frame, b.source.frame, "blocks-pixels");
  check("source kind", a.source.kind, b.source.kind);
  check("fps", a.source.fps, b.source.fps);
  check("time range", a.source.range, b.source.range);
  check("region", a.source.region, b.source.region);
  const x = a.source.capture;
  const y = b.source.capture;
  if (x && y) {
    for (const k of ["viewport", "deviceScaleFactor", "trigger", "target", "colorScheme", "reducedMotion", "browser", "clock"] as const) {
      check(k, x[k], y[k]);
    }
  } else if (x || y) {
    check("capture settings", x ? "recorded" : "unknown", y ? "recorded" : "unknown");
  }
  return out;
}
