// tsc only emits TypeScript output; copy the viewer's static files next to it.
import { cpSync, mkdirSync } from "node:fs";
const from = new URL("../src/viewer/app/", import.meta.url);
const to = new URL("../dist/viewer/app/", import.meta.url);
mkdirSync(to, { recursive: true });
for (const file of ["index.html", "styles.css"]) cpSync(new URL(file, from), new URL(file, to));
