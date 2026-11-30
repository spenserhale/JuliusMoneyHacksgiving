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
      "demo.css", "demo.js", "face.css", "favicon.png", "index.html", "julius.png", "landing.js",
      "story-coffee.html", "story-delivery.html", "story-streaming.html",
    ]);
    const html = await readFile(join(output, "index.html"), "utf8");
    const script = await readFile(join(output, "demo.js"), "utf8") + await readFile(join(output, "landing.js"), "utf8");
    expect(html).toContain('rel="canonical" href="https://hacksgiving.julius.money/"');
    expect(html).toContain('href="https://julius.money/"');
    expect(html).toContain('href="https://docs.julius.money/"');
    expect(html).toContain("fictional household");
    expect(html).toContain("HBO renews for $15.99 USD");
    expect(html).toContain("Netflix already got $15.49 this month");
    expect(html).toContain("$31.48 for television");
    expect(html).toContain("What are we watching that needs both?");
    expect(html).toContain("DoorDash. $22.00");
    expect(html).toContain("Chicken, rice, and green beans at home: $6.00");
    expect(html).toContain("$16.00 we could have kept");
    expect(html).toContain("$6.75 for a Starbucks latte");
    expect(html).toContain("A latte at home costs $0.60");
    expect(html).toContain("$6.15 we could have kept");
    expect(html).toContain("Fictional USD prices");
    expect(html).toContain("sample ingredient estimates per serving");
    expect(html.match(/data-scenario=/g)).toHaveLength(3);
    expect(html).not.toContain("data-card=");
    expect(html).toContain('href="/stories/delivery"');
    expect(html).toContain('href="/stories/coffee"');
    expect(html).toContain('href="/stories/streaming"');
    expect(html).toContain('href="/web"');
    expect(html).toContain('<julius-face expression="skeptical" idle stylesheet="/face.css"');
    expect(html).toContain('href="https://github.com/spenserhale/JuliusMoneyHacksgiving"');
    expect(html).toContain("bun run demo:setup local");
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain("form-action 'none'");
    const delivery = await readFile(join(output, "story-delivery.html"), "utf8");
    const coffee = await readFile(join(output, "story-coffee.html"), "utf8");
    const streaming = await readFile(join(output, "story-streaming.html"), "utf8");
    expect(delivery).toContain("USD 22.00 at DoorDash on 2026-11-25");
    expect(delivery).toContain("Pinecone <span>not called</span>");
    expect(delivery).toContain("Chicken, rice, and green beans at home: $6.00");
    expect(coffee).toContain("USD 6.75 at Starbucks on 2026-11-25");
    expect(coffee).toContain("the card still names DoorDash");
    expect(streaming).toContain("HBO renews for $15.99 USD on November 29, 2026");
    expect(streaming).toContain("The live renewal does not read it.");
    expect(streaming).toContain('href="/stories/delivery"');
    for (const page of [delivery, coffee]) {
      expect(page).toContain("Yes, it fit");
      expect(page).toContain("Pinecone <span>not called</span>");
    }
    for (const page of [delivery, coffee, streaming]) {
      expect(page).toContain("form-action 'none'");
      expect(page).not.toContain("<script");
    }
    expect(streaming).not.toContain("Yes, it fit");
    expect(streaming).toContain("Keep this month");
    expect(html + script + delivery + coffee + streaming).not.toMatch(/private[.-]|\/wake\b|\/keep\/|\/budget\/|api\.sprites\.dev|sqlite|\bfetch\s*\(/i);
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
  const cards = ["hbo-2026-11", "juniper-books", "doordash-2026-11-25", "starbucks-2026-11-25"];
  const visitor = createDemoAnswers(storage);
  expect(visitor.save(cards[0], "keep")).toBe("keep");
  expect(visitor.save(cards[1], "category:books")).toBe("category:books");
  expect(visitor.save(cards[1], "acknowledge")).toBe("category:books");
  expect(visitor.save(cards[2], "acknowledge")).toBe("acknowledge");
  expect(visitor.save(cards[3], "acknowledge")).toBe("acknowledge");

  const reloaded = createDemoAnswers(storage);
  expect(cards.map(reloaded.get)).toEqual(["keep", "category:books", "acknowledge", "acknowledge"]);
  expect(cards.map(createDemoAnswers().get)).toEqual([null, null, null, null]);
  reloaded.reset(cards);
  expect(cards.map(reloaded.get)).toEqual([null, null, null, null]);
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
