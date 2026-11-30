// Encodes captured demo frames as MP4 and GIF, to try the media import path.
//   node scripts/make-demo-media.mjs <analysis dir> <output name without extension>
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const [dir, name] = process.argv.slice(2);
if (!dir || !name) {
  console.error("usage: node scripts/make-demo-media.mjs <analysis dir> <out/name>");
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(join(dir, "frames.json"), "utf8"));
mkdirSync(dirname(name), { recursive: true });
const ffmpeg = process.env.FRAMESLEUTH_FFMPEG || "ffmpeg";
const input = ["-v", "error", "-y", "-framerate", String(manifest.source.fps), "-i", join(dir, "frames", "%05d.png")];

execFileSync(ffmpeg, [...input, "-c:v", "libx264", "-crf", "14", "-pix_fmt", "yuv420p", `${name}.mp4`], { stdio: "inherit" });
// GIF delays are whole centiseconds, so 25 fps is encoded exactly and 60 fps cannot be.
const palette = "fps=25,split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none";
execFileSync(ffmpeg, [...input, "-vf", palette, "-loop", "0", `${name}.gif`], { stdio: "inherit" });
console.log(`Wrote ${name}.mp4 and ${name}.gif`);
