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
      "clips.css", "demo.css", "demo.js", "face.css", "favicon.png", "index.html", "julius-pleased.svg", "julius.png", "landing.js",
      "story-data.html", "story-delivery.html", "story-goals.html", "story-reallocation.html", "story-streaming.html",
    ]);
    const html = await readFile(join(output, "index.html"), "utf8");
    const script = await readFile(join(output, "demo.js"), "utf8") + await readFile(join(output, "landing.js"), "utf8");
    expect(html).toContain('rel="canonical" href="https://hacksgiving.julius.money/"');
    expect(html).toContain('href="https://julius.money/"');
    expect(html).toContain('href="https://docs.julius.money/"');
    expect(html).toContain("Chris, a fictional person");
    expect(html).toContain("Chris’s month with Julius");
    expect(html).toContain("<b>Welcome, Chris.</b>");
    for (const line of ["DoorDash? $22.00?", "We using the kitchen next time, Chris?", "Somebody's buying this gas. Which one, Chris?", "Left? Not in gas, Chris. Gas is over by $38.00."]) expect(html).toContain(line);
    expect(html).toContain("HBO? $15.99 on November 29?");
    expect(html).toContain("Netflix already got $15.49 this month");
    expect(html).toContain("$31.48 worth of looking at the TV");
    expect(html).toContain("What you trying to do, Chris, watch a show or buy the station?");
    expect(html).toContain("Chicken, rice, and green beans at home is $6.00");
    expect(html).toContain("$16.00 worth of doorbell");
    expect(html).toContain("Gas is over by $38.00? That's $38.00 worth of driving and no gas money.");
    expect(html).toContain("$158.00 of a $120.00 gas budget");
    expect(html).toContain("Fun money has $60.00. Dining has $45.00.");
    expect(html).toContain("<strong>$22.00</strong>");
    expect(html).toContain("Fictional USD prices");
    expect(html).toContain("sample ingredient estimate per serving");
    expect([...html.matchAll(/data-scenario="([^"]+)"/g)].map(([, scenario]) => scenario))
      .toEqual(["doordash", "streaming", "reallocation", "goals", "data"]);
    expect(html).toContain("6 categories? And none of them over? That's $122.02 worth of still got it, Chris. Where we putting it?");
    expect(html).toContain("<strong>$122.02</strong>");
    expect(html.match(/expression="pleased"/g)).toHaveLength(1);
    expect(html.match(/data-clip /g)).toHaveLength(5);
    expect(html.match(/data-motion-toggle/g)).toHaveLength(6);
    // Every face is one the rig can make, in order, and a clip rests on its last one.
    const rig = await readFile(new URL("../src/public-demo/brand/rig/rig-core.js", import.meta.url), "utf8");
    const poses = [...rig.matchAll(/^  (\w+): \{$/gm)].map(([, name]) => name!);
    const playlists = [...html.matchAll(/data-cues="([^"]+)"/g)].map(([, cues]) => cues!.split(",").map((cue) => cue.split(" ")));
    expect(playlists).toHaveLength(9);
    for (const cues of playlists) {
      const times = cues.map(([at]) => Number(at));
      expect(times).toEqual([...times].sort((left, right) => left - right));
      expect(times[0]).toBe(0);
    }
    expect([...new Set(playlists.flat().map(([, expression]) => expression))].sort()).toEqual(poses.sort());
    for (const [, cues, resting] of html.matchAll(/data-clip data-cues="([^"]+)"[\s\S]*?<julius-face expression="([a-z]+)"/g)) expect(cues!.endsWith(` ${resting}`)).toBe(true);
    for (const line of ["HBO renews for $15.99", "Gas is over by $38.00", "On budget, $122.02 left"]) expect(html).toContain(`<span class="small-label">${line}</span>`);
    expect(html.match(/class="quote-line"[^>]* data-current>/g)).toHaveLength(1);
    // The chat saves nothing. A decision ends in the app's own question and its result in the inbox.
    expect(html).not.toContain("Wrote it down.");
    const { keepQuestion, keptResult, moveQuestion, describe, answerInInbox } = await import("../src/changes");
    const { sampleMonth } = await import("../src/public-demo/sample-month");
    const move = { kind: "move" as const, month: "2026-11", currency: "USD", amountMinor: 3800, fromCategoryId: "fun", fromCategory: "Fun money", toCategoryId: "gas", toCategory: "Gas" };
    for (const closer of [
      "Make enough for lunch.", `${keepQuestion("HBO")} ${answerInInbox}`, `${moveQuestion(move, sampleMonth.fun.availableMinor)} ${answerInInbox}`,
      "6 categories? And none of them over? That's $122.02 worth of still got it, Chris. Where we putting it?",
    ]) expect(html).toContain(`<p class="clip-julius in-74">${closer}</p>`);
    for (const result of ["Answer saved.", keptResult("HBO"), describe(move)]) expect(html).toContain(`<i class="clip-check">✓</i> ${result}</span>`);
    expect(html.match(/ clip-decides"/g)).toHaveLength(3);
    const { monthEndMoment } = await import("../src/public-demo/moments");
    expect(monthEndMoment()).toMatchObject({
      line: "Julius here. Last day of the month. Come see how it ends.",
      message: "Last day of November, and nothing is over. That's how you finish a month. Don't go celebrating with it.",
    });
    expect(html).toContain(`<p class="clip-julius in-20">${monthEndMoment().message}</p>`);
    for (const line of ["That's $16.00 worth of doorbell.", "What you trying to do, Chris, watch a show or buy the station?", "Somebody's buying this gas. Which one, Chris?", "Where we putting it?"]) expect(html).toContain(`<p>“${line}”</p>`);
    // A notification opens the chat on a phone: the check-ins from the lock screen, the month's end from the home screen.
    const phones = [...html.matchAll(/<figure class="clip clip-(\w+) clip-phone clip-on-(\w+)[\s\S]*?<\/figure>/g)];
    expect(phones.map(([, id, screen]) => [id, screen])).toEqual([["delivery", "lock"], ["goals", "home"]]);
    for (const [index, push] of ["Julius here. Who left 4 check-ins laying out here? None of this gets cheaper.", monthEndMoment().line].entries()) {
      expect(phones[index]![0]).toContain(`<span class="phone-push">${push}</span>`);
      expect(phones[index]![0]).toMatch(new RegExp(`aria-label="A notification lands on the \\w+ screen of Chris’s phone. ${push.replaceAll(/[.?]/g, "\\$&")}`));
    }
    expect(phones[0]![0]).toContain('<p class="phone-date">Wednesday, November 25</p>');
    expect(html.match(/class="clip-app"/g)).toHaveLength(3);
    expect(html).not.toMatch(/<(?:[a-z-]+)[^>]*\sstyle=/i);
    expect(html).toContain('<link rel="stylesheet" href="/clips.css">');
    // Gas is past its plan by 38 of 158. Fun money drains from 60 to 22.
    expect(html).toContain('<rect class="clip-kept" width="75.9" height="6"/>');
    expect(html).toContain('<rect class="clip-moved" x="36.7" width="63.3" height="6"/>');
    // The chat's own renderer draws the answer, with Gas as the only bar over budget.
    expect(html).toContain('<td data-align="left">Gas</td><td data-align="right">$38.00</td><td data-align="left"><span class="ui-badge" data-slot="badge" data-tone="over">over budget</span>');
    expect(html.match(/<svg class="ui-chart-bar"/g)).toHaveLength(4);
    expect(html).toContain('<rect width="63.3" height="6"/>');
    expect(html.match(/data-slot="chart-row" data-tone="over"/g)).toHaveLength(1);
    expect(html).toContain("Top charge");
    expect(html).toContain('href="/stories/data"');
    const clips = await readFile(join(output, "clips.css"), "utf8");
    for (const [, name] of html.matchAll(/\bd-(ready|typing|checking|ledger)\b/g)) expect(clips).toContain(`@keyframes data-w-${name} `);
    for (const [, name] of html.matchAll(/\b((?:in|w)-\d+(?:-\d+)?)\b/g)) expect(clips).toContain(`@keyframes clip-${name} `);
    for (const [, name] of html.matchAll(/class="(phone-[\w-]+)/g)) expect(clips).toContain(`.${name}`);
    for (const [, name] of clips.matchAll(/animation(?:-name)?: ((?:clip|data|phone)-[\w-]+)/g)) expect(clips).toContain(`@keyframes ${name} `);
    for (const [, name] of clips.matchAll(/@keyframes ([\w-]+)/g)) expect(clips.match(new RegExp(`animation(?:-name)?: ${name}[ ;]`)), name).not.toBeNull();
    expect(clips).toContain("prefers-reduced-motion: reduce");
    expect(html.indexOf('expression="pleased"')).toBeGreaterThan(html.indexOf('data-scenario="goals"'));
    expect(await readFile(join(output, "julius-pleased.svg"), "utf8")).not.toMatch(/<script|<style|<image|href=/i);
    expect(html).not.toMatch(/starbucks|latte|coffee/i);
    expect(html).not.toContain("data-card=");
    expect(html).toContain('href="/stories/delivery"');
    expect(html).toContain('href="/stories/streaming"');
    expect(html).toContain('href="/stories/reallocation"');
    expect(html).toContain('href="/stories/goals"');
    expect(html).toContain('href="https://hacksgiving.julius.money/web"');
    expect(html).toContain('<julius-face expression="skeptical" idle stylesheet="/face.css"');
    expect(html).toContain('href="https://github.com/spenserhale/JuliusMoneyHacksgiving"');
    expect(html).toContain("bun run demo:setup local");
    expect(html).toContain("script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self'; connect-src 'self'");
    expect(html).toContain("form-action 'none'");
    const delivery = await readFile(join(output, "story-delivery.html"), "utf8");
    const reallocation = await readFile(join(output, "story-reallocation.html"), "utf8");
    const streaming = await readFile(join(output, "story-streaming.html"), "utf8");
    expect(delivery).toContain("$22.00 at DoorDash on Nov 25");
    expect(delivery).toContain("Chicken, rice, and green beans at home is $6.00");
    expect(delivery).toContain("$22.00 at DoorDash on Nov 25 has no category. Who left this one laying out here? What category?");
    expect(reallocation).toContain("Gas is over by $38.00 for November. Last one I see: $52.00 at Route 9 Gas on Nov 21. We got one plan. Where's it coming from?");
    expect(reallocation).toContain("Gas is $38.00 short, Fun money has $60.00 left, and Dining has $45.00 left.");
    expect(reallocation).toContain("$38.00 out of Fun money and into Gas. That leaves Fun money with $22.00. Do it?");
    expect(reallocation).toContain("Approvals are off until an owner turns them on.");
    expect(reallocation).toContain("<li>Acknowledge</li>");
    expect(streaming).toContain("HBO renews for $15.99 on Nov 29");
    expect(streaming).toContain("The live renewal does not read it.");
    expect(streaming).toContain('href="/stories/delivery"');
    const goals = await readFile(join(output, "story-goals.html"), "utf8");
    const data = await readFile(join(output, "story-data.html"), "utf8");
    const chat = await readFile(new URL("../src/chat.ts", import.meta.url), "utf8");
    for (const [, prompt] of data.slice(data.indexOf("path-answers")).matchAll(/<li>([^<]+\?)<\/li>/g)) expect(chat).toContain(`"${prompt}"`);
    expect(data).toContain("the chat says so underneath");
    expect(goals).toContain(monthEndMoment().message);
    const { renderInbox } = await import("../src/inbox-page");
    const { renderStoryPages } = await import("../src/public-demo/stories");
    expect(Object.keys(renderStoryPages())).toHaveLength(5);
    // What the pages say about the inbox: its buttons, and a pleased face once nothing waits.
    const card = { id: "1", kind: "purchase", text: "HBO", status: "open", action: null, rationale: null, category: null } as const;
    const inbox = renderInbox([{ id: "2", text: "HBO", keptAt: null } as Parameters<typeof renderInbox>[0][number]], [card]);
    for (const label of ["Acknowledge", "Chat about this", "Save answer", "Keep this month"]) expect(inbox).toContain(label);
    expect(inbox).toContain('expression="skeptical"');
    expect(renderInbox([], [])).toContain('expression="pleased"');
    expect(streaming).toContain("Julius here. Something renews tomorrow, and you haven't said a word.");
    expect(streaming).toContain("<li>Keep this month</li><li>Chat about this</li>");
    for (const page of [delivery, streaming, reallocation, goals]) expect(page).toContain('<span class="technology">TypeSafe</span>');
    for (const page of [delivery, streaming, reallocation, goals]) expect(page).toContain("Cloudflare Worker");
    expect(html + delivery + streaming + reallocation + goals + data).not.toMatch(/pinecone/i);
    for (const page of [delivery, streaming, reallocation]) {
      expect(page).toContain("“Julius here. Who left 4 check-ins laying out here? None of this gets cheaper.”");
      expect(page).toContain("Web Push");
      expect(page).toContain("Web chat");
    }
    expect(html + script + delivery + streaming + reallocation + goals + data).not.toMatch(/telegram|decision model/i);
    expect(goals).toContain("November 30, 2026");
    expect(goals).not.toContain("path-answers");
    expect(delivery).toContain("<li>Acknowledge</li><li>Chat about this</li><li>Save answer</li>");
    for (const page of [data]) {
      expect(page).toContain("form-action 'none'");
      expect(page).not.toContain("<script");
    }
    for (const page of [delivery, streaming, reallocation, goals]) {
      expect(page).toContain("form-action 'none'");
      expect(page).not.toContain("<script");
    }
    expect(streaming).not.toContain("Acknowledge");
    expect(streaming).toContain("Keep this month");
    expect(html + script + delivery + streaming + reallocation + goals + data).not.toMatch(/private[.-]|\/wake\b|\/keep\/|\/budget\/|api\.sprites\.dev|sqlite|\bfetch\s*\(/i);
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

test("the finished sample month has nothing over budget and matches what the page says is left", async () => {
  const { budgetCheckIns } = await import("@julius-money/core");
  const { createSavingsDemo, sampleFacts } = await import("../src/public-demo/scenarios");
  const { closing, closingDate } = sampleFacts();
  expect(budgetCheckIns(closing, closingDate).map(({ kind, text }) => [kind, text])).toEqual([
    ["purchase", "$15.99 at HBO on Nov 29. Somebody's paying for this one. Did it fit the plan, or did it just walk in?"],
  ]);
  expect(Object.fromEntries(closing.categories.map(({ id, availableMinor }) => [id, availableMinor])))
    .toEqual({ groceries: 4500, dining: 4500, fun: 2200, gas: 0, books: 601, streaming: 401 });
  expect(createSavingsDemo().goals).toMatchObject({ gasLeft: "$0.00", funLeft: "$22.00", total: "$122.02" });
});

test("sample decisions survive reload, ignore repeat answers, and reset only demo cards", async () => {
  const { createDemoAnswers } = await import("../src/public-demo/demo");
  const localValues = new Map([["another-app", "untouched"]]);
  const storage = {
    getItem: (key: string) => localValues.get(key) ?? null,
    setItem: (key: string, value: string) => { localValues.set(key, value); },
    removeItem: (key: string) => { localValues.delete(key); },
  };
  const cards = ["hbo-2026-11", "juniper-books", "doordash-2026-11-25", "gas-2026-11"];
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
