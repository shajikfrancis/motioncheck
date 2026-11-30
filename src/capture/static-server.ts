/** Minimal static file server bound to the loopback interface. */
import { createReadStream, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export function isLoopbackHostHeader(host: string | undefined): boolean {
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host ?? "");
}

/** Resolves a URL path inside root, refusing traversal, dot files and links that leave root. */
export function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const parts = decoded.split(/[\\/]+/).filter(Boolean);
  if (parts.some((p) => p.startsWith(".") || p.includes("\0") || p.includes(":"))) return null;
  try {
    const base = realpathSync(resolve(root));
    let file = realpathSync(join(base, ...parts));
    if (statSync(file).isDirectory()) file = realpathSync(join(file, "index.html"));
    return file.startsWith(base.endsWith(sep) ? base : base + sep) ? file : null;
  } catch {
    return null;
  }
}

export function sendFile(res: ServerResponse, file: string): void {
  res.writeHead(200, {
    "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
}

export function listen(handler: (req: IncomingMessage, res: ServerResponse) => void, port = 0): Promise<{ origin: string; close(): Promise<void>; server: Server }> {
  const server = createServer((req, res) => {
    // Rejects DNS rebinding: a hostile site resolving to 127.0.0.1 sends its own Host header.
    if (!isLoopbackHostHeader(req.headers.host)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    handler(req, res);
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address() as { port: number };
      done({
        server,
        origin: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise<void>((closed) => {
            server.closeAllConnections();
            server.close(() => closed());
          }),
      });
    });
  });
}

export function serveDirectory(root: string, port = 0) {
  return listen((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const file = req.method === "GET" || req.method === "HEAD" ? resolveInside(root, url.pathname) : null;
    if (!file) {
      res.writeHead(404).end("Not found");
      return;
    }
    sendFile(res, file);
  }, port);
}
