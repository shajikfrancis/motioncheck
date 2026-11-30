// Shared helpers: run the real CLI from the repository root, writing into out/test.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const OUT = "out/test";
export const BUTTON = "[data-motion=sync-button]";

export function cli(...args) {
  const result = spawnSync(process.execPath, ["dist/cli/main.js", ...args], { cwd: ROOT, encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function ok(...args) {
  const result = cli(...args);
  if (result.code !== 0) throw new Error(`motioncheck ${args.join(" ")} exited ${result.code}\n${result.stdout}\n${result.stderr}`);
  return result;
}

export const json = (path) => JSON.parse(readFileSync(`${ROOT}${path}`, "utf8"));
export const track = (doc, element, property) => doc.elements.find((e) => e.id === element)?.tracks.find((t) => t.property === property);
