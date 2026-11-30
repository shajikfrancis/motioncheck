/** Turns user input into a local page URL. Remote pages are deliberately refused in this release. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, relative, resolve, sep, isAbsolute } from "node:path";
import { serveDirectory } from "./static-server.js";

export function isLocalUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:" || parsed.protocol === "about:") return true;
  if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) return false;
  const host = parsed.hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}

export interface PageTarget {
  url: string;
  /** Name stored in Motion JSON. */
  name: string;
  sha256: string | null;
  close(): Promise<void>;
}

export function fileHash(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return !!rel && !rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel);
}

export async function openPageTarget(input: string, root?: string): Promise<PageTarget> {
  if (/^https?:\/\//i.test(input)) {
    if (!isLocalUrl(input)) {
      throw new Error("Only local pages can be captured (localhost, 127.0.0.1, [::1], *.localhost). Approved remote capture is on the roadmap.");
    }
    const url = new URL(input);
    return { url: url.href, name: `${url.host}${url.pathname}`, sha256: null, close: async () => {} };
  }
  const [filePart, query = ""] = input.split("?", 2);
  const file = resolve(filePart);
  if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`Page not found: ${filePart}`);
  // Serve the working directory when the page lives in it, so ../shared assets resolve.
  const base = resolve(root ?? (inside(process.cwd(), file) ? process.cwd() : dirname(file)));
  if (!inside(base, file)) throw new Error("The page must be inside --root");
  const server = await serveDirectory(base);
  const path = relative(base, file).split(sep).map(encodeURIComponent).join("/");
  return {
    url: `${server.origin}/${path}${query ? `?${query}` : ""}`,
    name: `${basename(dirname(file))}/${basename(file)}`,
    sha256: fileHash(file),
    close: () => server.close(),
  };
}
