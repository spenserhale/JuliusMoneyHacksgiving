import { expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("public build emits only static sample assets even with live settings", async () => {
  const folder = await mkdtemp(join(tmpdir(), "julius-public-demo-"));
  try {
    const buildPath = fileURLToPath(new URL("../src/public-demo/build.ts", import.meta.url));
    const output = join(folder, "site");
    const build = () => Bun.spawnSync({
      cmd: [process.execPath, "--no-env-file", "-e", `import { buildPublicDemo } from ${JSON.stringify(buildPath)}; await buildPublicDemo(${JSON.stringify(output)});`],
      cwd: folder,
      env: {
        APP_MODE: "sprite",
        SPRITE_ORIGIN: "https://private.example.invalid",
        REGISTER_PATH: join(folder, "do-not-read.json"),
        STATE_DB: join(folder, "do-not-create.sqlite"),
        BOX_CONNECTION_ID: "private-box-value",
        TELEGRAM_BOT_TOKEN: "private-bot-value",
        SLACK_GATEWAY_URL: "https://private.example.invalid/slack",
        WAKE_TOKEN: "private-wake-value",
        AS_OF: "2040-01-01",
      },
      stderr: "pipe",
    });

    const run = build();
    expect(run.stderr.toString()).toBe("");
    expect(run.exitCode).toBe(0);
    expect(await readdir(folder)).toEqual(["site"]);
    expect((await readdir(output)).sort()).toEqual([
      "demo.css", "demo.js", "favicon.png", "index.html", "julius.png",
    ]);
    const html = await readFile(join(output, "index.html"), "utf8");
    const script = await readFile(join(output, "demo.js"), "utf8");
    expect(html).toContain('rel="canonical" href="https://hacksgiving.julius.money/"');
    expect(html).toContain('href="https://julius.money/"');
    expect(html).toContain('href="https://docs.julius.money/"');
    expect(html).toContain("fictional household");
    expect(html).toContain("Movie Club renews for $14.99 USD");
    expect(html).toContain("USD 18.99 at Juniper Books");
    expect(html).toContain("Groceries is over by USD 23.45");
    expect(html.match(/data-card=/g)).toHaveLength(5);
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain("form-action 'none'");
    expect(html + script).not.toMatch(/private[.-]|\/wake\b|\/keep\/|\/budget\/|api\.sprites\.dev|sqlite|\bfetch\s*\(/i);
    expect(build().exitCode).toBe(0);
    expect(await readFile(join(output, "index.html"), "utf8")).toBe(html);
    await writeFile(join(output, "unrelated.txt"), "Existing data");
    const unsafeOutput = build();
    expect(unsafeOutput.exitCode).not.toBe(0);
    expect(unsafeOutput.stderr.toString()).toContain("output directory contains unexpected files");
    expect(await readFile(join(output, "unrelated.txt"), "utf8")).toBe("Existing data");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("sample decisions survive reload, ignore repeat answers, and reset only demo cards", async () => {
  const { createDemoAnswers } = await import("../src/public-demo/demo");
  const localValues = new Map([["another-app", "untouched"]]);
  const storage = {
    getItem: (key: string) => localValues.get(key) ?? null,
    setItem: (key: string, value: string) => { localValues.set(key, value); },
    removeItem: (key: string) => { localValues.delete(key); },
  };
  const cards = ["movie-club", "juniper-books", "groceries"];
  const visitor = createDemoAnswers(storage);
  expect(visitor.save(cards[0], "keep")).toBe("keep");
  expect(visitor.save(cards[1], "category:books")).toBe("category:books");
  expect(visitor.save(cards[1], "acknowledge")).toBe("category:books");
  expect(visitor.save(cards[2], "acknowledge")).toBe("acknowledge");

  const reloaded = createDemoAnswers(storage);
  expect(cards.map(reloaded.get)).toEqual(["keep", "category:books", "acknowledge"]);
  expect(cards.map(createDemoAnswers().get)).toEqual([null, null, null]);
  reloaded.reset(cards);
  expect(cards.map(reloaded.get)).toEqual([null, null, null]);
  expect([...localValues]).toEqual([["another-app", "untouched"]]);
  expect(reloaded.save(cards[1], "acknowledge")).toBe("acknowledge");
});

test("sample controls can record and reset answers when browser storage is blocked", async () => {
  const { createDemoAnswers } = await import("../src/public-demo/demo");
  const blocked = () => { throw new Error("Storage blocked"); };
  const answers = createDemoAnswers({
    getItem: blocked,
    setItem: blocked,
    removeItem: blocked,
  });
  expect(answers.save("movie-club", "keep")).toBe("keep");
  expect(answers.get("movie-club")).toBe("keep");
  answers.reset(["movie-club"]);
  expect(answers.get("movie-club")).toBeNull();
});
