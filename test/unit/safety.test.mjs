import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isLocalUrl, openPageTarget } from "../../dist/capture/target.js";
import { resolveInside, serveDirectory } from "../../dist/capture/static-server.js";
import { prepareOutput } from "../../dist/media/frame-set.js";
import { parseTime, parseRegion } from "../../dist/cli/args.js";

test("only loopback hosts count as local", async () => {
  for (const url of ["http://localhost:3000/a", "http://127.0.0.1/", "http://[::1]:8/", "http://app.localhost/"]) assert.ok(isLocalUrl(url), url);
  for (const url of ["https://example.com", "http://127.0.0.1.example.com/", "http://localhost.example.com/", "http://10.0.0.1/", "file:///etc/passwd", "http://localhost@example.com/"]) {
    assert.ok(!isLocalUrl(url), url);
  }
  await assert.rejects(openPageTarget("https://example.com/"), /roadmap/);
});

test("the static server stays inside its root and checks the Host header", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "fs-root-"));
  mkdirSync(join(root, "site"));
  writeFileSync(join(root, "secret.txt"), "no");
  writeFileSync(join(root, "site", "a.html"), "yes");
  writeFileSync(join(root, "site", ".env"), "no");
  const site = join(root, "site");
  assert.ok(resolveInside(site, "/a.html"));
  for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%5csecret.txt", "/.env", "/%00", "/%zz", "/C:%5cWindows%5cwin.ini"]) {
    assert.equal(resolveInside(site, path), null, path);
  }
  const server = await serveDirectory(site);
  t.after(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });
  const status = (host) =>
    new Promise((done, fail) => {
      const url = new URL(`${server.origin}/a.html`);
      request({ host: url.hostname, port: url.port, path: url.pathname, headers: host ? { host } : {} }, (res) => (res.resume(), done(res.statusCode))).on("error", fail).end();
    });
  assert.equal(await status(), 200);
  assert.equal(await status("attacker.example"), 403);
});

test("an existing frames folder MotionCheck did not write is left alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "fs-out-"));
  mkdirSync(join(dir, "frames"));
  writeFileSync(join(dir, "frames", "holiday.png"), "x");
  assert.throws(() => prepareOutput(dir), /not written by MotionCheck/);
  assert.ok(existsSync(join(dir, "frames", "holiday.png")));
  rmSync(dir, { recursive: true, force: true });
});

test("CLI value parsing", () => {
  assert.equal(parseTime("1.5s", "--end"), 1500);
  assert.equal(parseTime("250", "--end"), 250);
  assert.throws(() => parseTime("soon", "--end"));
  assert.deepEqual(parseRegion("0,0,100,50"), { x: 0, y: 0, width: 100, height: 50 });
  assert.throws(() => parseRegion("1,2,3"));
});
