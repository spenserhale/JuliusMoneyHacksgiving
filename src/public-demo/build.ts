import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPublicDemo } from "./page";
import { createSavingsDemo } from "./scenarios";
import { renderStoryPages } from "./stories";

const destination = fileURLToPath(new URL("../../dist/public-demo", import.meta.url));

export async function buildPublicDemo(output = destination): Promise<void> {
  const demo = createSavingsDemo();
  const script = await Bun.build({
    entrypoints: [fileURLToPath(new URL("landing.ts", import.meta.url))],
    target: "browser",
    minify: true,
  });
  if (!script.success) throw new Error(script.logs.join("\n"));
  const scripts = Object.fromEntries(script.outputs.map((output) => [basename(output.path), output]));

  const files = {
    "index.html": renderPublicDemo(demo),
    ...renderStoryPages(),
    "landing.js": scripts["landing.js"],
    "demo.css": Bun.file(new URL("demo.css", import.meta.url)),
    "clips.css": Bun.file(new URL("clips.css", import.meta.url)),
    "face.css": Bun.file(new URL("brand/rig/julius-face.css", import.meta.url)),
    "julius.png": Bun.file(new URL("brand/julius.png", import.meta.url)),
    "julius-pleased.svg": Bun.file(new URL("brand/julius-pleased.svg", import.meta.url)),
    "favicon.png": Bun.file(new URL("brand/favicon.png", import.meta.url)),
  };
  await mkdir(output, { recursive: true });
  // An earlier build made this. /web no longer has a page of its own.
  await rm(join(output, "demo.js"), { force: true });
  if (!(await lstat(output)).isDirectory() || (await readdir(output, { withFileTypes: true }))
    .some((entry) => !entry.isFile() || !Object.hasOwn(files, entry.name))) {
    throw new Error("The public demo output directory contains unexpected files. Move them before rebuilding.");
  }
  await Promise.all(Object.entries(files).map(([name, content]) => Bun.write(join(output, name), content)));
}

if (import.meta.main) {
  await buildPublicDemo();
  console.log(`Built public demo at ${destination}`);
}
