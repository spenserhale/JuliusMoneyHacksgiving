import { expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFixtureSource } from "../src/box";
import { readConfig } from "../src/config";
import { buildPublicDemo } from "../src/public-demo/build";
import * as publicDemo from "../src/public-demo/server";
import worker from "../src/public-demo/worker";

const { startPublicDemoServer } = publicDemo;
type Demo = ReturnType<typeof startPublicDemoServer>;
const uuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** A chat model on this computer. */
function fakeOllama(answer: (body: string) => string | Response | Promise<string | Response>) {
  const asked: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const body = await request.text();
      asked.push(body);
      const reply = await answer(body);
      return reply instanceof Response ? reply : Response.json({ message: { content: reply } });
    },
  });
  return { asked, env: { OLLAMA_MODEL: "qwen", OLLAMA_URL: `http://127.0.0.1:${server.port}` }, stop: () => server.stop(true) };
}

async function unlock(origin: string, password = "Hacksgiving"): Promise<string> {
  const response = await fetch(origin + "/web/login", {
    method: "POST",
    headers: { Origin: origin },
    body: new URLSearchParams({ password }),
    redirect: "manual",
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  if (response.status !== 303 || !cookie.startsWith("demo_session=")) {
    throw new Error(`expected the demo password to open /web, got ${response.status}`);
  }
  return cookie;
}

/** One signed-in browser. */
async function visit(app: Demo, password?: string) {
  const cookie = await unlock(app.origin, password);
  return {
    cookie,
    get: (path: string) => fetch(app.origin + path, { headers: { cookie } }),
    page: (path: string) => fetch(app.origin + path, { headers: { cookie } }).then((response) => response.text()),
    post: (path: string, fields: Record<string, string> = {}, origin = app.origin) => fetch(app.origin + path, {
      method: "POST", redirect: "manual", headers: { Origin: origin, cookie }, body: new URLSearchParams(fields),
    }),
  };
}

const cardId = (html: string, words: string) =>
  html.match(new RegExp(`id="check-in-([a-f\\d-]{36})"(?:(?!id="check-in-)[\\s\\S])*?${words}`))![1]!;

async function withDemo(
  run: (app: Demo, folder: string) => Promise<void>,
  { env = {}, ...options }: { env?: Record<string, string> } & Parameters<typeof startPublicDemoServer>[1] = {},
) {
  const folder = await mkdtemp(join(tmpdir(), "julius-public-web-"));
  const app = startPublicDemoServer(readConfig({ PORT: "0", STATE_DB: join(folder, "do-not-create.sqlite"), ...env }), {
    assetsDirectory: join(folder, "site"), ...options,
  });
  try { await run(app, folder); }
  finally { await app.close(); await rm(folder, { recursive: true, force: true }); }
}

test("the walkthrough and the app at /web work without opening an owner inbox", () => withDemo(async (app, folder) => {
  await buildPublicDemo(join(folder, "site"));
  const landing = await fetch(app.origin).then((response) => response.text());
  expect(landing).toContain('href="/stories/delivery"');
  expect(landing).toContain('href="https://hacksgiving.julius.money/web"');
  const delivery = await fetch(app.origin + "/stories/delivery");
  expect(delivery.status).toBe(200);
  expect(delivery.headers.get("Content-Type")).toContain("text/html");
  const story = await delivery.text();
  expect(story).toContain("$22.00 at DoorDash on Nov 25");
  expect(story).toContain("TypeSafe checks it against your categories.");
  expect((await fetch(app.origin + "/stories/reallocation/")).status).toBe(200);
  expect((await fetch(app.origin + "/stories/streaming")).status).toBe(200);
  expect((await fetch(app.origin + "/stories/goals")).status).toBe(200);
  expect((await fetch(app.origin + "/clips.css")).headers.get("Content-Type")).toContain("text/css");
  expect((await fetch(app.origin + "/julius-pleased.svg")).headers.get("Content-Type")).toContain("image/svg+xml");
  expect((await fetch(app.origin + "/stories/delivery", { method: "POST" })).status).toBe(405);
  expect(landing).toContain("https://github.com/spenserhale/JuliusMoneyHacksgiving");

  const locked = await fetch(app.origin + "/web");
  const gate = await locked.text();
  expect(locked.status).toBe(200);
  expect(gate).toContain('action="/web/login"');
  expect(gate).toContain("Demo password");
  expect(gate).toContain("What is the name of the hackathon?");
  expect(gate).toContain("look at my x.com post for the password");
  for (const path of ["/web", "/web/chat", "/web/catch-up", "/web/demo-data", "/web/activity"]) {
    const page = await fetch(app.origin + path).then((response) => response.text());
    expect(page).toContain("Demo password");
    expect(page).not.toContain("HBO");
  }

  const chris = await visit(app);
  const response = await chris.get("/web");
  const inbox = await response.text();
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Security-Policy")).toContain("form-action 'self'");
  expect(response.headers.get("Content-Security-Policy")).toContain("style-src 'self' 'unsafe-inline'");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(inbox).toContain("Welcome, Chris.");
  expect(inbox).toContain("4 check-ins need your answer.");
  expect(inbox).toContain("HBO");
  expect(inbox).toContain("$18.99 at Juniper Books");
  expect(inbox).toContain("Fictional demo · Nov 25, 2026");
  expect(inbox).not.toContain("AS_OF");
  expect(inbox).not.toContain("manifest");

  // The app's own pages, all of them under /web.
  for (const path of ["/web", "/web/", "/web/chat", "/web/catch-up", "/web/demo-data", "/web/activity"]) {
    const page = await chris.page(path);
    expect(page).not.toMatch(/(?:href|src|action|stylesheet)="\/(?!web\b)/);
  }
  expect(await chris.page("/web/chat")).toContain('data-chat-form method="post" action="/web/chat"');
  expect(await chris.page("/web/catch-up")).toContain("I counted 33 charges at 11 merchants");
  const demoData = await chris.page("/web/demo-data");
  expect(demoData).toContain("Skip to tomorrow");
  expect(demoData).not.toContain("YNAB_TOKEN");
  expect(demoData).not.toContain("Send today&#39;s alert");
  expect(demoData).not.toContain("Send today's alert");
  for (const [path, type] of [
    ["/web/chat-ui.js", "javascript"], ["/web/inbox-ui.js", "javascript"], ["/web/rig/julius-face.js", "javascript"],
    ["/web/rig/rig-core.js", "javascript"], ["/web/rig/traced-base.js", "javascript"], ["/web/rig/julius-face.css", "text/css"],
    ["/web/icon.png", "image/png"], ["/web/favicon.png", "image/png"],
  ] as const) {
    const asset = await fetch(app.origin + path);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("Content-Type")).toContain(type);
  }
  expect(await fetch(app.origin + "/web/chat-ui.js").then((asset) => asset.text())).toContain('import "./rig/julius-face.js"');
  expect(await readdir(folder)).toEqual(["site"]);
}));

test("each visitor answers in their own copy, and reset puts one copy back", () => withDemo(async (app) => {
  const [first, second] = [await visit(app), await visit(app)];
  const inbox = await first.page("/web");
  const books = cardId(inbox, "Juniper Books");
  const hbo = cardId(inbox, "HBO renews");
  const approved = await first.post(`/web/budget/${books}`, { action: "answer", category: "Books" });
  expect(approved.status).toBe(303);
  expect(approved.headers.get("Location")).toBe(`/web/#check-in-${books}`);
  const kept = await first.post(`/web/keep/${hbo}`);
  expect(kept.headers.get("Location")).toBe("/web");

  const after = await first.page("/web");
  expect(after).toContain("2 check-ins need your answer.");
  expect(after).toContain("Filed $18.99 at Juniper Books on Nov 24 under Books.");
  expect(await second.page("/web")).toContain("4 check-ins need your answer.");
  expect((await second.post(`/web/keep/${hbo}`)).status).toBe(404);

  const about = await first.post(`/web/chat/about/${cardId(after, "DoorDash")}`);
  expect(about.headers.get("Location")).toMatch(/^\/web\/chat\?thread=[a-f\d-]{36}#end$/);
  const thread = about.headers.get("Location")!.split("#")[0]!;
  expect(await first.page(thread)).toContain("Talk it over here.");
  expect(await second.page(thread)).not.toContain("Talk it over here.");

  expect((await first.post("/web/catch-up", { action: "start", scope: "all" })).headers.get("Location")).toBe("/web/catch-up");
  const question = await first.page("/web/catch-up");
  expect(question).toContain("Question 1 of 5 today. 0 down, 33 to go.");
  const id = question.match(/name="question" value="([^"]+)"/)![1]!;
  const category = question.match(/name="category" value="([^"]+)"/)![1]!;
  await first.post("/web/catch-up", { action: "answer", question: id, category });
  expect(await first.page("/web/catch-up")).toContain("7 down, 26 to go.");
  await first.post("/web/catch-up", { action: "undo", question: id });
  expect(await first.page("/web/catch-up")).toContain("0 down, 33 to go.");
  expect((await first.post("/web/demo-data", { action: "skip-day" })).headers.get("Location")).toBe("/web/demo-data?done=skipped");
  expect(await first.page("/web/demo-data?done=skipped")).toContain("It is the next day.");
  expect(await second.page("/web/catch-up")).toContain("I counted 33 charges at 11 merchants");

  const reset = await first.post("/web/reset");
  expect(reset.status).toBe(303);
  expect(reset.headers.get("Location")).toBe("/web");
  expect(await first.page("/web")).toContain("4 check-ins need your answer.");
  expect(await first.page("/web/catch-up")).toContain("I counted 33 charges at 11 merchants");
}));

test("a copy outlives the server, and an old or foreign one is never opened", async () => {
  const folder = await mkdtemp(join(tmpdir(), "julius-visitors-"));
  const start = () => startPublicDemoServer(readConfig({ PORT: "0" }), { visitorsPath: folder });
  let app = start();
  try {
    const chris = await visit(app);
    await chris.post(`/web/keep/${cardId(await chris.page("/web"), "HBO renews")}`);
    await app.close();
    app = start();
    const page = (cookie: string) => fetch(app.origin + "/web", { headers: { cookie } }).then((response) => response.text());
    expect(await page(chris.cookie)).toContain("3 check-ins need your answer.");
    // A browser cannot name a copy. The signature belongs to one visitor.
    const [name, value] = chris.cookie.split("=");
    const [, signature] = value!.split(".");
    expect(await page(`${name}=${uuid}.${signature}`)).toContain("Demo password");
    expect(await page(`${name}=${signature}`)).toContain("Demo password");
    expect(await page(`${name}=../../inbox.${signature}`)).toContain("Demo password");
    expect((await readdir(folder)).filter((file) => file.endsWith(".sqlite"))).toHaveLength(1);
  } finally {
    await app.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test("a copy never reaches the owner's plan, phone, or saved answers", async () => {
  const realFetch = globalThis.fetch;
  const outside: string[] = [];
  const send = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: URL | RequestInfo, init?: RequestInit) => {
    if (String(input).startsWith("http://127.0.0.1:")) return realFetch(input, init);
    outside.push(String(input));
    return new Response("Unexpected", { status: 500 });
  }, { preconnect: fetch.preconnect }));
  try {
    await withDemo(async (app, folder) => {
      const chris = await visit(app);
      expect(await chris.page("/web")).toContain("Juniper Books");
      const catchUp = await chris.page("/web/catch-up");
      expect(catchUp).toContain("A fictional YNAB plan of its own");
      await chris.post("/web/catch-up", { action: "start", scope: "all" });
      expect(await chris.page("/web/catch-up")).toContain("Question 1 of 5");
      expect(await chris.page("/web/chat")).not.toContain("push-client.js");
      expect(await readdir(folder)).toEqual([]);
    }, {
      env: {
        YNAB_TOKEN: "owner-token", YNAB_PLAN_ID: uuid, YNAB_WRITE_PLAN_ID: uuid, AS_OF: "2026-11-25",
        TELEGRAM_BOT_TOKEN: "1:owner", TELEGRAM_CHAT_ID: "1", WEB_PUSH_ENABLED: "true", APP_PASSWORD: "owner-password-1",
      },
    });
    expect(outside).toEqual([]);
  } finally { send.mockRestore(); }
});

test("a question goes to the configured model with the visitor's own month", async () => {
  const ollama = fakeOllama(() => "Gas is $38.00 over.");
  try {
    await withDemo(async (app) => {
      const chris = await visit(app);
      const locked = await fetch(app.origin + "/web/chat", {
        method: "POST", headers: { Origin: app.origin }, body: new URLSearchParams({ message: "Where am I over?" }),
      });
      expect(locked.status).toBe(401);
      expect((await chris.post("/web/chat", { message: "Where am I over?" }, "https://elsewhere.example")).status).toBe(403);
      expect((await chris.post("/web/chat", { message: "" })).status).toBe(400);
      expect((await chris.post("/web/chat", { message: "x".repeat(1001) })).status).toBe(400);
      expect(ollama.asked).toHaveLength(0);

      const response = await chris.post("/web/chat", { message: "Where am I over?" });
      expect(response.status).toBe(303);
      expect(response.headers.get("Location")).toBe("/web/chat#end");
      const page = await chris.page("/web/chat");
      expect(page).toContain("Gas is $38.00 over.");
      expect(page).toContain('stylesheet="/web/rig/julius-face.css"');
      // The stronger models can think for minutes on the host's account.
      expect(page).not.toContain('name="effort"');
      expect(ollama.asked).toHaveLength(1);
      expect(ollama.asked[0]).toContain("Where am I over?");
      expect(ollama.asked[0]).toContain("Category Gas: $38.00 over.");
      expect(ollama.asked[0]).toContain("Category Books: $25.00 left.");
      expect(ollama.asked[0]).toContain("HBO");
      expect(ollama.asked[0]).toContain("Chris");

      await chris.post(`/web/budget/${cardId(await chris.page("/web"), "Juniper Books")}`, { action: "answer", category: "Books" });
      await chris.post("/web/chat", { message: "And Books?" });
      expect(ollama.asked[1]).toContain("Category Books: $6.01 left.");
      const second = await visit(app);
      await second.post("/web/chat", { message: "And Books?" });
      expect(ollama.asked[2]).toContain("Category Books: $25.00 left.");
      expect(ollama.asked[2]).not.toContain("Where am I over?");
    }, { env: ollama.env });
  } finally { await ollama.stop(); }
});

test("the web demo never serves owner routes or files", () => withDemo(async (app) => {
  const chris = await visit(app);
  for (const path of [
    "/wake", "/telegram", "/keep/123", `/keep/${uuid}`, "/budget/123", "/chat", "/.env", "/fixtures/accounts.json", "/src/server.ts",
    "/web/wake", "/web/telegram", "/web/login/", "/web/push/config", "/web/push/subscribe", "/web/sw.js", "/web/manifest.webmanifest",
    "/web/dev/reload", "/web/logout", "/web/keep/123", "/web/rig/../server.ts", "/web/%2e%2e/wake", "/web//chat", "/website",
  ]) {
    expect((await chris.get(path)).status).toBe(404);
    expect((await chris.post(path)).status).toBe(404);
  }
  expect((await fetch(app.origin + "/web", { method: "POST" })).status).toBe(405);
  expect((await fetch(app.origin + "/web/login")).status).toBe(405);
  expect((await chris.get("/web/reset")).headers.get("Allow")).toBe("POST");
  expect((await fetch(app.origin + "/web/chat", { method: "PUT" })).headers.get("Allow")).toBe("GET, POST");
  expect((await fetch(app.origin + "/web/reset", { method: "POST", headers: { Origin: app.origin }, body: new URLSearchParams() })).status).toBe(401);
  expect((await chris.post("/web/reset", {}, "https://elsewhere.example")).status).toBe(403);
  expect((await fetch(app.origin + "/web/reset", {
    method: "POST", headers: { Origin: app.origin, cookie: chris.cookie, "Content-Type": "text/plain" }, body: "x",
  })).status).toBe(415);
}));

test("a visitor can ask again after a failure and never sees the provider's error or the host's fixes", async () => {
  const ollama = fakeOllama(() => new Response("private-provider-token", { status: 401 }));
  try {
    const hosted = readConfig({ PORT: "0", ...ollama.env });
    const app = startPublicDemoServer(hosted, { hosted: true });
    try {
      const chris = await visit(app);
      expect((await chris.post("/web/chat", { message: "<script>alert('hello')</script>" })).status).toBe(303);
      const page = await chris.page("/web/chat");
      expect(page).toContain("I could not answer that one.");
      expect(page).toContain("Ask again");
      expect(page).toContain("&lt;script&gt;");
      expect(page).not.toContain("<script>alert");
      for (const leak of ["private-provider-token", "ollama.com", "fly.io", "fix-chat", "API key"]) expect(page).not.toContain(leak);
      expect(page).toContain("Questions go to the host’s Ollama model.");
    } finally { await app.close(); }
    // On your own computer, the notice says what to fix.
    await withDemo(async (local) => {
      const chris = await visit(local);
      await chris.post("/web/chat", { message: "Where am I over?" });
      expect(await chris.page("/web/chat")).toContain("fix-chat");
    }, { env: ollama.env });
  } finally { await ollama.stop(); }
});

test("a hosted register fills the copies without exposing connector identities", async () => {
  const register = await createFixtureSource().readRegister();
  register.notices = [{ ...register.notices[0]!, service: "Demo Film <Club>", evidenceRef: "private-box-id" }];
  let reads = 0;
  const app = startPublicDemoServer(readConfig({ PORT: "0" }), {
    source: { readRegister: async () => { reads += 1; return register; } }, hosted: true,
  });
  try {
    expect(reads).toBe(0);
    const [first, second] = [await visit(app), await visit(app)];
    const [html] = await Promise.all([first.page("/web"), second.page("/web")]);
    expect(html).toContain("Demo Film &lt;Club&gt;");
    expect(html).not.toContain("private-box-id");
    expect(reads).toBe(1);
  } finally { await app.close(); }
});

test("an unreadable register presents a retry without leaking the source error", async () => {
  let broken = true;
  const register = await createFixtureSource().readRegister();
  const app = startPublicDemoServer(readConfig({ PORT: "0" }), {
    hosted: true,
    source: { readRegister: async () => { if (broken) throw new Error("private-box-download-url"); return register; } },
  });
  try {
    const locked = await fetch(app.origin + "/web");
    expect(locked.status).toBe(200);
    expect(await locked.text()).not.toContain("private-box-download-url");
    const chris = await visit(app);
    const response = await chris.get("/web");
    const html = await response.text();
    expect(response.status).toBe(503);
    expect(html).toContain("demo is unavailable");
    expect(html).toContain('href="/web"');
    expect(html).not.toContain("private-box-download-url");
    broken = false;
    expect((await chris.get("/web")).status).toBe(200);
  } finally { await app.close(); }
});

test("three visitors can ask at once, and a fourth keeps their question", async () => {
  const waiting: ((answer: string) => void)[] = [];
  const ollama = fakeOllama(() => new Promise<string>((resolve) => { waiting.push(resolve); }));
  try {
    await withDemo(async (app) => {
      const chris = await visit(app);
      await chris.get("/web");
      const first = [1, 2, 3].map(() => chris.post("/web/chat", { message: "Where am I over?" }));
      const deadline = Date.now() + 2000;
      while (waiting.length < 3) {
        if (Date.now() > deadline) throw new Error("Expected three model calls");
        await Bun.sleep(5);
      }
      const busy = await chris.post("/web/chat", { message: "What about <Books>?" });
      expect(busy.status).toBe(429);
      expect(busy.headers.get("Retry-After")).toBe("60");
      const page = await busy.text();
      expect(page).toContain("Julius is handling a few questions.");
      expect(page).toContain("What about &lt;Books&gt;?</textarea>");
      for (const finish of waiting) finish("Gas is $38.00 over.");
      expect((await Promise.all(first)).map(({ status }) => status)).toEqual([303, 303, 303]);
      expect(ollama.asked).toHaveLength(3);
    }, { env: ollama.env });
  } finally {
    for (const finish of waiting) finish("Gas is $38.00 over.");
    await ollama.stop();
  }
});

test("the shared password can be replaced and each IP gets 20 questions an hour", async () => {
  const ollama = fakeOllama(() => "Gas is $38.00 over.");
  try {
    await withDemo(async (app) => {
      const wrong = await fetch(app.origin + "/web/login", {
        method: "POST", headers: { Origin: app.origin },
        body: new URLSearchParams({ password: "Hacksgiving" }),
        redirect: "manual",
      });
      expect(wrong.status).toBe(401);
      expect(wrong.headers.get("set-cookie")).toBeNull();
      expect(await wrong.text()).not.toContain("HBO");
      const foreign = await fetch(app.origin + "/web/login", {
        method: "POST", headers: { Origin: "https://elsewhere.example" },
        body: new URLSearchParams({ password: "other-pass" }),
      });
      expect(foreign.status).toBe(403);
      const chris = await visit(app, "other-pass");
      for (let sent = 0; sent < 20; sent += 1) expect((await chris.post("/web/chat", { message: "Where am I over?" })).status).toBe(303);
      // Signing in again, or starting over, does not buy more questions.
      const again = await visit(app, "other-pass");
      await chris.post("/web/reset");
      for (const visitor of [chris, again]) {
        const blocked = await visitor.post("/web/chat", { message: "Where am I over?" });
        expect(blocked.status).toBe(429);
        expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(3500);
        expect(await blocked.text()).toContain("20 questions an hour");
      }
      expect(ollama.asked).toHaveLength(20);
    }, { env: ollama.env, password: "  other-pass  " });
  } finally { await ollama.stop(); }
});

test("one address can start 60 copies an hour, and the first keeps its answers", () => withDemo(async (app) => {
  const first = await visit(app);
  await first.post(`/web/keep/${cardId(await first.page("/web"), "HBO renews")}`);
  for (let started = 1; started < 60; started += 1) {
    const next = await visit(app);
    expect((await next.get("/web")).status).toBe(200);
  }
  const refused = await (await visit(app)).get("/web");
  expect(refused.status).toBe(429);
  expect(refused.headers.get("Retry-After")).toBe("3600");
  expect((await first.post("/web/reset")).status).toBe(429);
  expect(await first.page("/web")).toContain("3 check-ins need your answer.");
}), 30_000);

test("a charge every copy has is ranked once", async () => {
  let ranked = 0;
  const judge = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const { questions } = await request.json() as { questions: { category: { criteria: Record<string, string> } } };
      ranked += 1;
      const books = Object.entries(questions.category.criteria).find(([, name]) => name === "Books")![0];
      return Response.json({ answers: {
        category: { probabilities: Object.fromEntries(Object.keys(questions.category.criteria).map((key) => [key, key === books ? 0.97 : 0.006])) },
        fits: { noul: 0.99 },
      } });
    },
  });
  try {
    await withDemo(async (app) => {
      for (let visitor = 0; visitor < 3; visitor += 1) {
        expect(await (await visit(app)).page("/web")).toContain("Julius suggests <strong>Books</strong>");
      }
      expect(ranked).toBe(1);
    }, { env: { DECISION_PROVIDER: "ollama-local", OLLAMA_URL: `http://127.0.0.1:${judge.port}` } });
  } finally { await judge.stop(true); }
});

test("judge proxy authenticates every route before using canonical forms or trusting visitor IPs", async () => {
  const origin = "https://hacksgiving.julius.money";
  const secret = "s".repeat(32);
  const config = readConfig({ PORT: "0" });
  const app = startPublicDemoServer(config, { origin, proxySecret: secret });
  const endpoint = `http://127.0.0.1:${app.port}`;
  try {
    for (const path of ["/", "/demo.css", "/web", "/web/login", "/web/chat", "/web/catch-up", "/web/chat-ui.js", "/wake"]) {
      expect((await fetch(endpoint + path, { headers: { "X-Judge-Client-IP": "203.0.113.7" } })).status).toBe(403);
      expect((await fetch(endpoint + path, { headers: { "X-Judge-Proxy-Secret": "wrong" } })).status).toBe(403);
    }
    const proxy = { "X-Judge-Proxy-Secret": secret, "X-Judge-Client-IP": "203.0.113.7" };
    const login = (formOrigin: string) => fetch(endpoint + "/web/login", {
      method: "POST", redirect: "manual",
      headers: { ...proxy, Origin: formOrigin },
      body: new URLSearchParams({ password: "Hacksgiving" }),
    });
    expect((await fetch(endpoint + "/web", { headers: proxy })).status).toBe(200);
    expect((await login(endpoint)).status).toBe(403);
    const accepted = await login(origin);
    expect(accepted.status).toBe(303);
    expect(accepted.headers.get("set-cookie")).toContain("Secure");
    const cookie = accepted.headers.get("set-cookie")!.split(";")[0]!;
    // Without a trusted address there is nobody to count a new copy against.
    expect((await fetch(endpoint + "/web", { headers: { "X-Judge-Proxy-Secret": secret, cookie } })).status).toBe(403);
    const inbox = await fetch(endpoint + "/web", { headers: { ...proxy, cookie } }).then((response) => response.text());
    expect(inbox).toContain("Juniper Books");
    expect(inbox).toContain('href="https://hacksgiving.julius.money/"');
    expect((await fetch(endpoint + "/wake", { headers: proxy })).status).toBe(404);
  } finally { await app.close(); }
});

test("standalone judge mode uses only the sample month and its own connectors, with durable quotas", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-judge-"));
  const origin = "https://hacksgiving.julius.money";
  const gateway = "https://api.sprites.dev/v1/gateway/ollama/conn_judge";
  const typesafe = "https://api.sprites.dev/v1/gateway/typesafe/conn_rank";
  const secret = "s".repeat(32);
  const judgeEnv = {
    PORT: "0", PUBLIC_DEMO_ORIGIN: origin, JUDGE_PROXY_SECRET: secret, PUBLIC_DEMO_PASSWORD: "judge-pass",
    PUBLIC_DEMO_RATE_DB: join(directory, "judge.sqlite"), OLLAMA_GATEWAY_URL: gateway, OLLAMA_MODEL: "clef:cloud",
    AGENT_MODEL: "mimo:cloud", DECISION_PROVIDER: "typesafe", TYPESAFE_GATEWAY_URL: typesafe,
    REGISTER_PATH: "/not/a/register", BUDGET_PATH: "/not/a/budget", YNAB_CONNECTION_ID: "ignore-me", YNAB_PLAN_ID: "ignore-me",
    BOX_FILE_ID: "ignore-me", OLLAMA_API_KEY: "ignore-me", STATE_DB: join(directory, "owner.sqlite"),
  };
  const realFetch = globalThis.fetch;
  const upstream = "https://julius-hacksgiving-judge.sprites.app";
  const workerEnv = {
    ASSETS: { fetch: async () => new Response("Unexpected asset", { status: 500 }) },
    PUBLIC_DEMO_UPSTREAM: upstream,
    JUDGE_PROXY_SECRET: secret,
  };
  let app: ReturnType<typeof publicDemo.startJudgeDemoServer> | undefined;
  const endpoint = () => `http://127.0.0.1:${app!.port}`;
  const models: string[] = [];
  let ranked = 0;
  const send = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: URL | RequestInfo, init?: RequestInit) => {
    if (String(input).startsWith("http://127.0.0.1:")) return realFetch(input, init);
    const url = new URL(String(input));
    if (url.origin === upstream) return realFetch(endpoint() + url.pathname + url.search, init);
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    if (String(input) === typesafe + "/v1/systemone") {
      ranked += 1;
      return Response.json({ answers: { category: { probabilities: { c0: 0.9 } }, fits: { noul: 0.9 } } });
    }
    expect(String(input)).toBe(gateway + "/api/chat");
    const body = JSON.parse(String(init?.body));
    models.push(body.model);
    expect(JSON.stringify(body.messages)).toContain("Category Gas: $38.00 over.");
    return Response.json({ message: { role: "assistant", content: "Gas is $38.00 over." } });
  }, { preconnect: fetch.preconnect }));
  try {
    expect(() => publicDemo.startJudgeDemoServer({ ...judgeEnv, JUDGE_PROXY_SECRET: "" })).toThrow("JUDGE_PROXY_SECRET");
    expect(() => publicDemo.startJudgeDemoServer({ ...judgeEnv, OLLAMA_GATEWAY_URL: "https://ollama.com" })).toThrow("OLLAMA_GATEWAY_URL");
    expect(() => publicDemo.startJudgeDemoServer({ ...judgeEnv, TYPESAFE_GATEWAY_URL: "" })).toThrow("TYPESAFE_GATEWAY_URL");
    app = publicDemo.startJudgeDemoServer(judgeEnv);
    const headers = { Origin: origin, "X-Judge-Proxy-Secret": secret, "X-Judge-Client-IP": "2001:db8::7" };
    expect((await fetch(endpoint(), { headers })).status).toBe(404);
    const browser = { Origin: origin, "CF-Connecting-IP": "2001:db8::7" };
    const login = await worker.fetch(new Request(origin + "/web/login", {
      method: "POST", headers: browser, body: new URLSearchParams({ password: "judge-pass" }),
    }), workerEnv);
    expect(login.status).toBe(303);
    const Cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const through = (path: string, init: RequestInit = {}) =>
      worker.fetch(new Request(origin + path, { ...init, headers: { ...browser, Cookie } }), workerEnv);

    // The whole app, through the Worker.
    const inbox = await through("/web").then((response) => response.text());
    expect(inbox).toContain("Juniper Books");
    expect(inbox).not.toContain("ignore-me");
    const about = await through(`/web/chat/about/${cardId(inbox, "Juniper Books")}`, { method: "POST", body: new URLSearchParams() });
    expect(about.status).toBe(303);
    const thread = await through(about.headers.get("Location")!.split("#")[0]!);
    expect(await thread.text()).toContain("Talk it over here.");
    expect((await through("/web/catch-up", { method: "POST", body: new URLSearchParams({ action: "start", scope: "all" }) })).headers.get("Location")).toBe("/web/catch-up");
    expect(await through("/web/catch-up").then((response) => response.text())).toContain("Question 1 of 5 today.");
    expect((await through("/web/rig/julius-face.js")).headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(ranked).toBe(1);

    const ask = (ip = "2001:db8::7") => fetch(endpoint() + "/web/chat", {
      method: "POST", redirect: "manual", headers: { ...headers, Cookie, "X-Judge-Client-IP": ip, "X-Forwarded-For": "203.0.113.31" },
      body: new URLSearchParams({ message: "Where am I over?" }),
    });
    const first = await through("/web/chat?thread=" + Cookie.slice("demo_session=".length).split(".")[0], {
      method: "POST", body: new URLSearchParams({ message: "Where am I over?" }),
    });
    expect(first.status).toBe(303);
    const chat = await through("/web/chat").then((response) => response.text());
    expect(chat).toContain("Gas is $38.00 over.");
    expect(chat).not.toContain('name="effort"');
    // The agent looks first, then the speaking model answers.
    expect([...new Set(models)]).toEqual(["mimo", "clef"]);
    expect(models.at(-1)).toBe("clef");
    for (let count = 1; count < 20; count += 1) expect((await ask()).status).toBe(303);
    const calls = models.length;
    await app.close();
    app = undefined;
    app = publicDemo.startJudgeDemoServer(judgeEnv);
    const blocked = await ask("2001:0db8:0:0:0:0:0:7");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(models).toHaveLength(calls);
    // The copy came back with the conversation in it.
    expect(await through("/web/chat").then((response) => response.text())).toContain("Gas is $38.00 over.");
    for (let count = 0; count < 100; count += 1) {
      expect((await ask(`2001:db8::${count + 10}`)).status).toBe(303);
    }
    expect((await ask("2001:db8::999")).status).toBe(429);
    expect((await readdir(directory)).some((file) => file.startsWith("owner"))).toBe(false);
  } finally {
    await app?.close();
    send.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
