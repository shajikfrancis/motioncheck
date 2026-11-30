/** The local viewer's server. Loopback only; the single write is an edited motion file. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listen, resolveInside, sendFile } from "../capture/static-server.js";
import { validateMotion } from "../core/validate.js";
import { compareRuns, loadRun, type LoadedRun, type Report } from "../compare/report.js";

const DIST = fileURLToPath(new URL("../", import.meta.url));
const APP = fileURLToPath(new URL("./app/", import.meta.url));
const MAX_BODY = 5 * 1024 * 1024;

const SECURITY = {
  "content-security-policy": "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        fail(new Error("Request is too large"));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

export async function serveViewer(referencePath: string, candidatePath: string | undefined, port: number): Promise<{ url: string; close(): Promise<void> }> {
  const reference = loadRun(referencePath);
  const candidate = candidatePath ? loadRun(candidatePath) : null;
  const scratch = mkdtempSync(join(tmpdir(), "framesleuth-view-"));
  let report: Report | null = null;
  if (candidate) report = compareRuns(referencePath, candidatePath!, scratch);

  const runs: Record<string, LoadedRun | null> = { reference, candidate };
  const describe = (run: LoadedRun | null) => run && { doc: run.doc, frames: (run.frames ?? []).map((f) => f.t) };

  const server = await listen((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    const notFound = () => void res.writeHead(404).end("Not found");

    if (req.method === "POST" && path === "/api/save") {
      // A custom header and JSON content type force a CORS preflight, which is never granted.
      const sameOrigin = !req.headers.origin || req.headers.origin === `http://${req.headers.host}`;
      if (!sameOrigin || req.headers["x-framesleuth"] !== "1" || !String(req.headers["content-type"]).startsWith("application/json")) {
        return void sendJson(res, 403, { error: "Rejected" });
      }
      readBody(req)
        .then((body) => {
          const { base, motion } = JSON.parse(body);
          const run = base === "candidate" ? candidate : base === "reference" ? reference : null;
          if (!run) throw new Error("base must be reference or candidate");
          const file = join(run.dir, "motion.edited.json");
          writeFileSync(file, JSON.stringify(validateMotion(motion), null, 2) + "\n");
          sendJson(res, 200, { saved: file });
        })
        .catch((error) => sendJson(res, 400, { error: error.message }));
      return;
    }
    if (req.method !== "GET") return notFound();

    if (path === "/api/session") {
      return void sendJson(res, 200, { reference: describe(reference), candidate: describe(candidate), report });
    }
    const frame = /^\/frames\/(reference|candidate)\/(\d{1,5})$/.exec(path);
    if (frame) {
      const run = runs[frame[1]];
      const entry = run?.frames?.[Number(frame[2])];
      const file = entry ? resolveInside(run!.dir, entry.file) : null;
      return file ? sendFile(res, file) : notFound();
    }
    if (path === "/" || path === "/styles.css") {
      const file = resolveInside(APP, path === "/" ? "index.html" : "styles.css");
      if (!file) return notFound();
      for (const [name, value] of Object.entries(SECURITY)) res.setHeader(name, value);
      return sendFile(res, file);
    }
    if (path.startsWith("/js/") && path.endsWith(".js")) {
      // Only the browser-safe folders of the build are exposed.
      const rel = path.slice(4);
      const file = /^(core|export|compare|viewer\/app)\//.test(rel) ? resolveInside(DIST, rel) : null;
      return file ? sendFile(res, file) : notFound();
    }
    notFound();
  }, port);

  return {
    url: `${server.origin}/`,
    close: async () => {
      await server.close();
      rmSync(scratch, { recursive: true, force: true });
    },
  };
}
