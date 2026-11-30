import { expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFixtureSource } from "../src/box";
import { readConfig } from "../src/config";
import type { Voice } from "../src/ollama";
import { buildPublicDemo } from "../src/public-demo/build";
import * as publicDemo from "../src/public-demo/server";
import worker from "../src/public-demo/worker";

const { startPublicDemoServer } = publicDemo;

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

async function withDemo(run: (app: ReturnType<typeof startPublicDemoServer>, folder: string) => Promise<void>, voice?: Voice) {
  const folder = await mkdtemp(join(tmpdir(), "julius-public-web-"));
  const assetsDirectory = join(folder, "site");
  await buildPublicDemo(assetsDirectory);
  const config = readConfig({ PORT: "0", STATE_DB: join(folder, "do-not-create.sqlite") });
  const app = startPublicDemoServer(config, { assetsDirectory, voice });
  try { await run(app, folder); }
  finally { await app.close(); await rm(folder, { recursive: true, force: true }); }
}

test("submission and web routes work without creating an owner inbox", () => withDemo(async (app, folder) => {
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
  expect(gate).not.toContain("HBO");
  expect(gate).not.toContain('id="demo-reset"');
  expect(gate).not.toContain('action="/web/chat');
  const cookie = await unlock(app.origin);
  const response = await fetch(app.origin + "/web", { headers: { cookie } });
  const web = await response.text();
  expect(response.status).toBe(200);
  expect(web).toContain("Local preview");
  expect(web).toContain("HBO");
  expect(web).toContain("$18.99 at Juniper Books");
  expect(web).toContain("Live replies are not connected");
  expect(web).toContain('id="demo-reset"');
  expect(web).not.toContain('action="/web/chat');
  expect(web).not.toMatch(/action="\/(keep|budget)\//);
  expect(await readdir(folder)).toEqual(["site"]);
  expect(response.headers.get("Content-Security-Policy")).toContain("form-action 'self'");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
}));

test("web questions use the configured voice and register with same-origin validation", async () => {
  const calls: { question: string; facts: string }[] = [];
  await withDemo(async (app) => {
    const cookie = await unlock(app.origin);
    const locked = await fetch(app.origin + "/web/chat", {
      method: "POST", headers: { Origin: app.origin }, body: new URLSearchParams({ question: "Where am I over?" }),
    });
    expect(locked.status).toBe(401);
    expect(calls).toHaveLength(0);
    const ask = (question: string, origin = app.origin) => fetch(app.origin + "/web/chat", {
      method: "POST", headers: { Origin: origin, cookie }, body: new URLSearchParams({ question }),
    });
    expect((await ask("Where am I over?", "https://elsewhere.example")).status).toBe(403);
    expect((await ask("")).status).toBe(400);
    expect((await ask("x".repeat(1001))).status).toBe(400);
    expect(calls).toHaveLength(0);
    const response = await ask("Where am I over?");
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("Gas is $38.00 over.");
    expect(html).toContain('action="/web/chat#conversation"');
    expect(html).toContain('id="chat-face" expression="skeptical" idle stylesheet="/face.css"');
    expect(html).toContain('id="chat-face-status"');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.question).toBe("Where am I over?");
    expect(calls[0]?.facts).toContain("Category Gas: $38.00 over.");
    expect(calls[0]?.facts).toContain("HBO");
  }, { beat: async () => undefined, answer: async (question, facts) => {
    calls.push({ question, facts });
    return "Gas is $38.00 over.";
  } });
});

test("public demo allowlist never serves owner routes or files", () => withDemo(async (app) => {
  for (const path of ["/wake", "/telegram", "/keep/123", "/budget/123", "/.env", "/fixtures/accounts.json", "/src/server.ts"]) {
    expect((await fetch(app.origin + path)).status).toBe(404);
  }
  expect((await fetch(app.origin + "/demo.css")).headers.get("Content-Type")).toContain("text/css");
  expect((await fetch(app.origin + "/face.css")).headers.get("Content-Type")).toContain("text/css");
  expect((await fetch(app.origin + "/demo.js")).headers.get("Content-Type")).toContain("javascript");
  expect((await fetch(app.origin + "/web/chat")).status).toBe(405);
  expect((await fetch(app.origin + "/web", { method: "POST" })).status).toBe(405);
  expect((await fetch(app.origin + "/web/login")).status).toBe(405);
}));

test("model failures are recoverable and never echo provider errors or submitted HTML", () => withDemo(async (app) => {
  const cookie = await unlock(app.origin);
  const response = await fetch(app.origin + "/web/chat", {
    method: "POST", headers: { Origin: app.origin, cookie },
    body: new URLSearchParams({ question: "<script>alert('hello')</script>" }),
  });
  const html = await response.text();
  expect(response.status).toBe(503);
  expect(html).toContain("could not answer");
  expect(html).toContain('href="/web"');
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>alert");
  expect(html).not.toContain("private-provider-token");
}, { beat: async () => undefined, answer: async () => { throw new Error("private-provider-token"); } }));

test("configured source supplies the hosted web demo without exposing connector identities", async () => {
  const config = readConfig({ PORT: "0" });
  const register = await createFixtureSource().readRegister();
  register.notices = [{ ...register.notices[0]!, service: "Demo Film <Club>", evidenceRef: "private-box-id" }];
  const app = startPublicDemoServer(config, { source: { readRegister: async () => register }, hosted: true });
  try {
    const cookie = await unlock(app.origin);
    const html = await fetch(app.origin + "/web", { headers: { cookie } }).then((response) => response.text());
    expect(html).toContain("Hosted demo");
    expect(html).toContain("Box register");
    expect(html).toContain("Demo Film &lt;Club&gt;");
    expect(html).not.toContain("private-box-id");
  } finally { await app.close(); }
});

test("an unreadable hosted register presents a retry without leaking the source error", async () => {
  const app = startPublicDemoServer(readConfig({ PORT: "0" }), {
    hosted: true,
    source: { readRegister: async () => { throw new Error("private-box-download-url"); } },
  });
  try {
    const locked = await fetch(app.origin + "/web");
    expect(locked.status).toBe(200);
    expect(await locked.text()).not.toContain("private-box-download-url");
    const cookie = await unlock(app.origin);
    const response = await fetch(app.origin + "/web", { headers: { cookie } });
    const html = await response.text();
    expect(response.status).toBe(503);
    expect(html).toContain("demo register is unavailable");
    expect(html).toContain('href="/web"');
    expect(html).not.toContain("private-box-download-url");
    expect(html).not.toContain('action="/web/chat');
  } finally { await app.close(); }
});

test("a model cannot introduce amounts missing from the register", () => withDemo(async (app) => {
  const cookie = await unlock(app.origin);
  const response = await fetch(app.origin + "/web/chat", {
    method: "POST", headers: { Origin: app.origin, cookie }, body: new URLSearchParams({ question: "How much is left?" }),
  });
  const html = await response.text();
  expect(response.status).toBe(503);
  expect(html).not.toContain("USD 987.65");
  expect(html).toContain("could not answer");
}, { beat: async () => undefined, answer: async () => "You have USD 987.65 left." }));

test("public model calls are bounded and concurrent page loads share a register read", async () => {
  const register = await createFixtureSource().readRegister();
  const replies: ((answer: string) => void)[] = [];
  let reads = 0;
  const app = startPublicDemoServer(readConfig({ PORT: "0" }), {
    source: { readRegister: async () => { reads += 1; return register; } },
    voice: {
      beat: async () => undefined,
      answer: () => new Promise<string>((resolve) => { replies.push(resolve); }),
    },
  });
  try {
    const cookie = await unlock(app.origin);
    expect(reads).toBe(0);
    await Promise.all([
      fetch(app.origin + "/web", { headers: { cookie } }),
      fetch(app.origin + "/web", { headers: { cookie } }),
    ]);
    expect(reads).toBe(1);
    const ask = () => fetch(app.origin + "/web/chat", {
      method: "POST", headers: { Origin: app.origin, cookie }, body: new URLSearchParams({ question: "Where am I over?" }),
    });
    const first = [ask(), ask(), ask()];
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 1000;
      const check = () => replies.length === 3 ? resolve()
        : Date.now() > deadline ? reject(new Error("Expected three model calls")) : setTimeout(check, 1);
      check();
    });
    const busy = await ask();
    expect(busy.status).toBe(429);
    expect(busy.headers.get("Retry-After")).toBe("60");
    for (const finish of replies) finish("Groceries is USD 23.45 over.");
    expect((await Promise.all(first)).map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(reads).toBe(1);
  } finally {
    for (const finish of replies) finish("Groceries is USD 23.45 over.");
    await app.close();
  }
});

test("the shared password can be replaced from the environment and each IP gets 20 questions an hour", async () => {
  let calls = 0;
  const app = startPublicDemoServer(readConfig({ PORT: "0" }), {
    password: "  other-pass  ",
    voice: { beat: async () => undefined, answer: async () => { calls += 1; return "Gas is $38.00 over."; } },
  });
  try {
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
    const cookie = await unlock(app.origin, "other-pass");
    const ask = () => fetch(app.origin + "/web/chat", {
      method: "POST", headers: { Origin: app.origin, cookie },
      body: new URLSearchParams({ question: "Where am I over?" }),
    });
    for (let sent = 0; sent < 20; sent += 1) expect((await ask()).status).toBe(200);
    const blocked = await ask();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(3500);
    expect(await blocked.text()).toContain("20 questions an hour");
    expect(calls).toBe(20);
  } finally { await app.close(); }
});

test("judge proxy authenticates every route before using canonical forms or trusting visitor IPs", async () => {
  const origin = "https://hacksgiving.julius.money";
  const secret = "s".repeat(32);
  const config = readConfig({ PORT: "0" });
  const app = startPublicDemoServer(config, { origin, proxySecret: secret });
  const endpoint = `http://127.0.0.1:${app.port}`;
  try {
    for (const path of ["/", "/demo.css", "/web", "/web/login", "/web/chat", "/wake"]) {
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
    expect((await fetch(endpoint + "/wake", { headers: proxy })).status).toBe(404);
  } finally { await app.close(); }
});

test("standalone judge mode uses only the fixture and Sprites Ollama gateway, with durable quotas", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-judge-"));
  const origin = "https://hacksgiving.julius.money";
  const gateway = "https://api.sprites.dev/v1/gateway/ollama/conn_judge";
  const secret = "s".repeat(32);
  const judgeEnv = {
    PORT: "0", PUBLIC_DEMO_ORIGIN: origin, JUDGE_PROXY_SECRET: secret, PUBLIC_DEMO_PASSWORD: "judge-pass",
    PUBLIC_DEMO_RATE_DB: join(directory, "judge.sqlite"), OLLAMA_GATEWAY_URL: gateway, OLLAMA_MODEL: "clef:cloud",
    REGISTER_PATH: "/not/a/register", BUDGET_PATH: "/not/a/budget", YNAB_CONNECTION_ID: "ignore-me",
    DECISION_PROVIDER: "typesafe", BOX_FILE_ID: "ignore-me", OLLAMA_API_KEY: "ignore-me",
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
  let calls = 0;
  const send = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: URL | RequestInfo, init?: RequestInit) => {
    if (String(input).startsWith("http://127.0.0.1:")) return realFetch(input, init);
    const url = new URL(String(input));
    if (url.origin === upstream) return realFetch(endpoint() + url.pathname, init);
    expect(String(input)).toBe(gateway + "/api/chat");
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("clef");
    expect(body.messages[1]?.content).toContain("Category Gas: $38.00 over.");
    calls += 1;
    return Response.json({ message: { content: "Gas is $38.00 over." } });
  }, { preconnect: fetch.preconnect }));
  try {
    expect(() => publicDemo.startJudgeDemoServer({ ...judgeEnv, JUDGE_PROXY_SECRET: "" })).toThrow("JUDGE_PROXY_SECRET");
    expect(() => publicDemo.startJudgeDemoServer({ ...judgeEnv, OLLAMA_GATEWAY_URL: "https://ollama.com" })).toThrow("OLLAMA_GATEWAY_URL");
    app = publicDemo.startJudgeDemoServer(judgeEnv);
    const headers = { Origin: origin, "X-Judge-Proxy-Secret": secret, "X-Judge-Client-IP": "2001:db8::7" };
    expect((await fetch(endpoint(), { headers })).status).toBe(404);
    const login = await worker.fetch(new Request(origin + "/web/login", {
      method: "POST", headers: { Origin: origin, "CF-Connecting-IP": "2001:db8::7" },
      body: new URLSearchParams({ password: "judge-pass" }),
    }), workerEnv);
    expect(login.status).toBe(303);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const ask = (ip = "2001:db8::7", question = "Where am I over?") => fetch(endpoint() + "/web/chat", {
      method: "POST", headers: { ...headers, Cookie: cookie, "X-Judge-Client-IP": ip, "X-Forwarded-For": "203.0.113.31" },
      body: new URLSearchParams({ question }),
    });
    expect((await ask("2001:db8::7", "x".repeat(1001))).status).toBe(400);
    const first = await worker.fetch(new Request(origin + "/web/chat", {
      method: "POST", headers: { Origin: origin, Cookie: cookie, "CF-Connecting-IP": "2001:db8::7" },
      body: new URLSearchParams({ question: "Where am I over?" }),
    }), workerEnv);
    expect(first.status).toBe(200);
    expect(await first.text()).toContain("Fictional person");
    for (let count = 2; count < 20; count += 1) expect((await ask()).status).toBe(200);
    await app.close();
    app = undefined;
    app = publicDemo.startJudgeDemoServer(judgeEnv);
    const blocked = await ask("2001:0db8:0:0:0:0:0:7");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(calls).toBe(19);
    expect((await ask("2001:db8::8")).status).toBe(200);
    expect(calls).toBe(20);
    for (let count = 0; count < 99; count += 1) {
      expect((await ask(`2001:db8::${count + 10}`)).status).toBe(200);
    }
    expect((await ask("2001:db8::999")).status).toBe(429);
    expect(calls).toBe(119);
  } finally {
    await app?.close();
    send.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
});
