import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPublicDemo } from "../src/public-demo/build";
import worker from "../src/public-demo/worker";

const origin = "https://hacksgiving.julius.money";
const assets = {
  async fetch(request: Request) {
    return new Response(request.method === "HEAD" ? null : new URL(request.url).pathname);
  },
};
const env = { ASSETS: assets };

function request(path: string, init?: RequestInit) {
  return new Request(origin + path, init);
}

function login(password: string, formOrigin = origin) {
  return request("/web/login", {
    method: "POST",
    headers: { Origin: formOrigin },
    body: new URLSearchParams({ password }),
  });
}

test("the walkthrough offers check-ins without promising live chat", async () => {
  const output = await mkdtemp(join(tmpdir(), "julius-worker-build-"));
  try {
    await buildPublicDemo(output);
    const html = await Bun.file(join(output, "index.html")).text();
    expect(html).toContain('href="https://hacksgiving.julius.money/web"');
    expect(html).not.toContain("Use the builder’s demo account, Box register, and Ollama subscription.");
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test("the Worker serves the built walkthrough and browser assets", async () => {
  expect(await (await worker.fetch(request("/"), env)).text()).toBe("/index.html");
  expect(await (await worker.fetch(request("/stories/delivery"), env)).text()).toBe("/story-delivery.html");
  expect(await (await worker.fetch(request("/stories/reallocation/"), env)).text()).toBe("/story-reallocation.html");
  expect(await (await worker.fetch(request("/stories/streaming"), env)).text()).toBe("/story-streaming.html");
  expect(await (await worker.fetch(request("/stories/goals"), env)).text()).toBe("/story-goals.html");
  expect(await (await worker.fetch(request("/stories/data"), env)).text()).toBe("/story-data.html");
  expect(await (await worker.fetch(request("/julius-pleased.svg"), env)).text()).toBe("/julius-pleased.svg");
  expect(await (await worker.fetch(request("/clips.css"), env)).text()).toBe("/clips.css");
  expect((await worker.fetch(request("/stories/delivery", { method: "POST" }), env)).status).toBe(405);
  expect((await worker.fetch(request("/stories/nope"), env)).status).toBe(404);
  expect(await (await worker.fetch(request("/demo.js"), env)).text()).toBe("/demo.js");
  expect((await worker.fetch(request("/demo.css", { method: "HEAD" }), env)).status).toBe(200);
  // Cloudflare's analytics script is the only outside source, and the header matches the pages' meta tags.
  for (const path of ["/", "/web"]) {
    expect((await worker.fetch(request(path), env)).headers.get("content-security-policy")).toBe(
      "default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
  }
  expect((await worker.fetch(request("/", { method: "POST" }), env)).status).toBe(405);
});

test("the Worker gates fixture check-ins and identifies unavailable live replies", async () => {
  const locked = await worker.fetch(request("/web"), env);
  expect(locked.headers.get("cache-control")).toBe("no-store");
  const gate = await locked.text();
  expect(gate).toContain('action="/web/login"');
  expect(gate).not.toContain("Movie Club");
  expect(gate).not.toContain("ask a question");

  const accepted = await worker.fetch(login("Hacksgiving"), env);
  expect(accepted.status).toBe(303);
  expect(accepted.headers.get("location")).toBe("/web");
  const cookie = accepted.headers.get("set-cookie")!;
  expect(cookie).toContain("HttpOnly; SameSite=Lax; Path=/web; Max-Age=43200; Secure");
  const [session] = cookie.split(";");
  const response = await worker.fetch(request("/web/", { headers: { Cookie: session! } }), env);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const html = await response.text();
  expect(html).toContain("Welcome, Chris.");
  expect(html).toContain("Movie Club");
  expect(html).toContain("Juniper Books");
  expect(html).toContain("Live replies are not connected");
  expect(html).toContain('id="demo-reset"');
  expect(html).toContain('src="/demo.js"');
  expect(html).not.toContain('action="/web/chat');

  const tampered = await worker.fetch(request("/web", { headers: { Cookie: session + "x" } }), env);
  expect(await tampered.text()).not.toContain("Movie Club");
});

test("login accepts only a bounded, same-origin password form", async () => {
  const custom = { ...env, PUBLIC_DEMO_PASSWORD: "worker-test-password" };
  const wrong = await worker.fetch(login("Hacksgiving"), custom);
  expect(wrong.status).toBe(401);
  expect(wrong.headers.has("set-cookie")).toBe(false);
  expect((await worker.fetch(login("worker-test-password"), custom)).status).toBe(303);
  expect((await worker.fetch(login("worker-test-password", "https://elsewhere.example"), custom)).status).toBe(403);
  expect((await worker.fetch(request("/web/login", {
    method: "POST", headers: { Origin: origin }, body: "password=worker-test-password",
  }), custom)).status).toBe(415);
  expect((await worker.fetch(login("x".repeat(4096)), custom)).status).toBe(413);
});

test("the Worker exposes only explicitly supported routes", async () => {
  for (const path of ["/wake", "/telegram", "/keep/123", "/budget/123", "/.env", "/fixtures/accounts.json", "/src/server.ts", "/web/chat", "/web/unknown"]) {
    expect((await worker.fetch(request(path), env)).status).toBe(404);
  }
  expect((await worker.fetch(request("/web/chat", { method: "POST" }), env)).status).toBe(404);
  expect((await worker.fetch(request("/web/login"), env)).headers.get("allow")).toBe("POST");
  expect((await worker.fetch(request("/web", { method: "POST" }), env)).headers.get("allow")).toBe("GET");
});

const proxyEnv = {
  ...env,
  PUBLIC_DEMO_UPSTREAM: "https://julius-hacksgiving-judge.sprites.app",
  JUDGE_PROXY_SECRET: "s".repeat(32),
};

test("the live Worker proxies fixed paths with an allowlist of browser and trusted headers", async () => {
  const send = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => new Response(null, {
    status: 303,
    headers: {
      Location: "/web",
      "Set-Cookie": "demo_session=signed; Secure; HttpOnly; Path=/web",
      "X-Internal": "private",
      "Cache-Control": "public",
    },
  }), { preconnect: fetch.preconnect }));
  try {
    const form = new URLSearchParams({ password: "sample" });
    const reply = await worker.fetch(request("/web/login?ignore=1", {
      method: "POST", body: form,
      headers: {
        Origin: origin, Cookie: "demo_session=prior", "CF-Connecting-IP": "203.0.113.4",
        "X-Judge-Client-IP": "203.0.113.9", "X-Judge-Proxy-Secret": "spoofed",
        Authorization: "Bearer browser", Forwarded: "for=203.0.113.9",
        "X-Forwarded-For": "203.0.113.9", "X-Real-IP": "203.0.113.9",
      },
    }), proxyEnv);
    expect(reply.status).toBe(303);
    expect(reply.headers.get("location")).toBe("/web");
    expect(reply.headers.get("set-cookie")).toContain("demo_session=signed");
    expect(reply.headers.get("cache-control")).toBe("no-store");
    expect(reply.headers.has("x-internal")).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    const [target, init] = send.mock.calls[0]!;
    expect(String(target)).toBe(proxyEnv.PUBLIC_DEMO_UPSTREAM + "/web/login");
    expect(init?.redirect).toBe("manual");
    expect(await new Response(init?.body).text()).toBe(form.toString());
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
      cookie: "demo_session=prior",
      origin,
      "x-judge-client-ip": "203.0.113.4",
      "x-judge-proxy-secret": proxyEnv.JUDGE_PROXY_SECRET,
    });
  } finally { send.mockRestore(); }
});

test("the live Worker rejects invalid requests, config, and upstream redirects", async () => {
  const send = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => new Response(null, {
    status: 307, headers: { Location: "https://elsewhere.example/web" },
  }), { preconnect: fetch.preconnect }));
  try {
    expect(await (await worker.fetch(request("/"), proxyEnv)).text()).toBe("/index.html");
    for (const path of ["/wake", "/web/unknown", "/web//chat", "/web/%63hat"]) {
      expect((await worker.fetch(request(path), proxyEnv)).status).toBe(404);
    }
    expect((await worker.fetch(request("/web/chat"), proxyEnv)).status).toBe(405);
    expect((await worker.fetch(login("sample", "https://elsewhere.example"), proxyEnv)).status).toBe(403);
    expect((await worker.fetch(request("/web/chat", { method: "POST" }), proxyEnv)).status).toBe(403);
    expect((await worker.fetch(request("/web/chat", {
      method: "POST", headers: { Origin: origin, "X-Judge-Client-IP": "203.0.113.4" },
      body: new URLSearchParams({ question: "Where am I over?" }),
    }), proxyEnv)).status).toBe(403);
    for (const upstream of [
      "http://julius-hacksgiving-judge.sprites.app", "https://owner.sprites.app",
      "https://julius-hacksgiving-judge.sprites.app.evil.example",
      "https://julius-hacksgiving-judge.sprites.app/web", "https://julius-hacksgiving-judge.sprites.app:8080",
    ]) {
      expect((await worker.fetch(request("/web"), { ...proxyEnv, PUBLIC_DEMO_UPSTREAM: upstream })).status).toBe(503);
    }
    expect((await worker.fetch(request("/web"), { ...proxyEnv, JUDGE_PROXY_SECRET: "" })).status).toBe(503);
    expect(send).toHaveBeenCalledTimes(0);
    const redirected = await worker.fetch(request("/web/"), proxyEnv);
    expect(redirected.status).toBe(502);
    expect(redirected.headers.get("location")).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    expect(String(send.mock.calls[0]?.[0])).toBe(proxyEnv.PUBLIC_DEMO_UPSTREAM + "/web/");
  } finally { send.mockRestore(); }
});
