import { lstat, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { parseRegister } from "../register";
import { renewalPromptText, renewalWindowDays } from "../renewal-copy";
import { renderPublicDemo } from "./page";

const fixture = new URL("../../fixtures/accounts.json", import.meta.url);
const destination = fileURLToPath(new URL("../../dist/public-demo", import.meta.url));
const sampleDate = "2026-11-25";

export async function buildPublicDemo(output = destination): Promise<void> {
  const { notices, budget } = parseRegister(await Bun.file(fixture).text(), "fixtures/accounts.json");
  if (!budget) throw new Error("The sample register needs a budget.");
  const renewals = selectDueRenewalCheckIns(notices, {
    personId: "visitor",
    sourceId: "sample",
    today: sampleDate,
    windowDays: renewalWindowDays,
  }).map((item) => ({ key: item.key, text: renewalPromptText(item) }));
  const script = await Bun.build({
    entrypoints: [fileURLToPath(new URL("demo.ts", import.meta.url))],
    target: "browser",
    minify: true,
  });
  if (!script.success) throw new Error(script.logs.join("\n"));

  const files = {
    "index.html": renderPublicDemo(sampleDate, renewals, budgetCheckIns(budget, sampleDate), budget.categories),
    "demo.js": script.outputs[0],
    "demo.css": Bun.file(new URL("demo.css", import.meta.url)),
    "julius.png": Bun.file(new URL("brand/julius.png", import.meta.url)),
    "favicon.png": Bun.file(new URL("brand/favicon.png", import.meta.url)),
  };
  await mkdir(output, { recursive: true });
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
