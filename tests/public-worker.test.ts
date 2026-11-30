import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPublicDemo } from "../src/public-demo/build";
import { isWebLocation, webQuery, webRoute } from "../src/public-demo/web-routes";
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

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function form(path: string, fields: Record<string, string> = {}, formOrigin = origin) {
  return request(path, {
    method: "POST",
    headers: { Origin: formOrigin, "CF-Connecting-IP": "203.0.113.4" },
    body: new URLSearchParams(fields),
  });
}

test("the walkthrough links to the hosted demo without naming the host's accounts", async () => {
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
  expect(await (await worker.fetch(request("/landing.js"), env)).text()).toBe("/landing.js");
  expect((await worker.fetch(request("/demo.js"), env)).status).toBe(404);
  expect((await worker.fetch(request("/demo.css", { method: "HEAD" }), env)).status).toBe(200);
  // Cloudflare's analytics script is the only outside source, and the header matches the pages' meta tags.
  for (const path of ["/", "/web"]) {
    expect((await worker.fetch(request(path), env)).headers.get("content-security-policy")).toBe(
      "default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
  }
  expect((await worker.fetch(request("/", { method: "POST" }), env)).status).toBe(405);
});

test("a preview with nothing behind it says so on every demo path", async () => {
  for (const path of ["/web", "/web/", "/web/chat", "/web/catch-up", "/web/login"]) {
    const reply = await worker.fetch(request(path), env);
    expect(reply.status).toBe(503);
    expect(reply.headers.get("cache-control")).toBe("no-store");
    expect(await reply.text()).toContain("bun run demo:web");
  }
  expect((await worker.fetch(form("/web/login", { password: "Hacksgiving" }), env)).headers.has("set-cookie")).toBe(false);
});

test("the Worker exposes only explicitly supported routes", async () => {
  for (const path of [
    "/wake", "/telegram", "/keep/123", "/budget/123", "/chat", "/catch-up", "/.env", "/fixtures/accounts.json", "/src/server.ts",
    "/web/unknown", "/web/wake", "/web/telegram", "/web/push/subscribe", "/web/keep/123", "/web/sw.js", "/website", `/keep/${id}`,
  ]) {
    expect((await worker.fetch(request(path), env)).status).toBe(404);
    expect((await worker.fetch(request(path), proxyEnv)).status).toBe(404);
  }
});

test("routes, queries, and redirects stay inside the web demo", () => {
  expect(webRoute("/web")).toEqual({ path: "/", methods: ["GET"], asset: false });
  expect(webRoute("/web/")).toEqual({ path: "/", methods: ["GET"], asset: false });
  expect(webRoute("/web/chat")).toEqual({ path: "/chat", methods: ["GET", "POST"], asset: false });
  expect(webRoute("/web/catch-up")?.methods).toEqual(["GET", "POST"]);
  expect(webRoute("/web/reset")?.methods).toEqual(["POST"]);
  expect(webRoute(`/web/budget/${id}`)?.methods).toEqual(["POST"]);
  expect(webRoute(`/web/chat/about/${id}`)?.methods).toEqual(["POST"]);
  expect(webRoute("/web/rig/julius-face.css")).toEqual({ path: "/rig/julius-face.css", methods: ["GET"], asset: true });
  for (const path of ["/", "/webs", "/web/rig/other.js", "/web/budget/1", `/web/budget/${id}/x`, "/web/chat/", "/web//chat", "/web/login/x"]) {
    expect(webRoute(path)).toBeUndefined();
  }
  expect(webQuery(`?thread=${id}`)).toBe(`?thread=${id}`);
  expect(webQuery("?done=not-pinged")).toBe("?done=not-pinged");
  for (const search of ["", "?ignore=1", `?thread=${id}&x=1`, "?thread=../x", "?done=<b>"]) expect(webQuery(search)).toBe("");
  for (const location of ["/web", "/web/", "/web/chat#end", `/web/chat?thread=${id}#end`, `/web/#check-in-${id}`]) expect(isWebLocation(location)).toBe(true);
  for (const location of [null, "", "/", "/webs", "//evil.example", "/web//evil.example", "/web/../wake", "https://evil.example/web", "/web/\\evil"]) {
    expect(isWebLocation(location)).toBe(false);
  }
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
    const body = new URLSearchParams({ password: "sample" });
    const reply = await worker.fetch(request("/web/login?ignore=1", {
      method: "POST", body,
      headers: {
        Origin: origin, Cookie: "demo_session=prior", "CF-Connecting-IP": "203.0.113.4",
        "X-Judge-Client-IP": "203.0.113.9", "X-Judge-Proxy-Secret": "spoofed", "X-Demo-Chat-Refused": "spoofed",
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
    expect(await new Response(init?.body).text()).toBe(body.toString());
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
      cookie: "demo_session=prior",
      origin,
      "x-judge-client-ip": "203.0.113.4",
      "x-judge-proxy-secret": proxyEnv.JUDGE_PROXY_SECRET,
    });

    // Only the password form may set the session.
    const kept = await worker.fetch(form(`/web/keep/${id}`), proxyEnv);
    expect(kept.status).toBe(303);
    expect(kept.headers.has("set-cookie")).toBe(false);
    expect(String(send.mock.calls[1]?.[0])).toBe(`${proxyEnv.PUBLIC_DEMO_UPSTREAM}/web/keep/${id}`);
  } finally { send.mockRestore(); }
});

test("the live Worker passes pages with their query and caches only the app's scripts and images", async () => {
  const send = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => new Response("<p>App</p>", {
    headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=300", "Content-Security-Policy": "default-src *" },
  }), { preconnect: fetch.preconnect }));
  try {
    const page = await worker.fetch(request(`/web/chat?thread=${id}`), proxyEnv);
    expect(String(send.mock.calls[0]?.[0])).toBe(`${proxyEnv.PUBLIC_DEMO_UPSTREAM}/web/chat?thread=${id}`);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("content-security-policy")).toBe(
      "default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    await worker.fetch(request("/web/catch-up?next=https://evil.example"), proxyEnv);
    expect(String(send.mock.calls[1]?.[0])).toBe(proxyEnv.PUBLIC_DEMO_UPSTREAM + "/web/catch-up");
    expect((await worker.fetch(request("/web/chat-ui.js"), proxyEnv)).headers.get("cache-control")).toBe("public, max-age=300");
  } finally { send.mockRestore(); }
});

test("the live Worker rejects invalid requests, config, and upstream redirects", async () => {
  let location = "https://elsewhere.example/web";
  let status = 307;
  const send = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => new Response(null, {
    status, headers: { Location: location },
  }), { preconnect: fetch.preconnect }));
  try {
    expect(await (await worker.fetch(request("/"), proxyEnv)).text()).toBe("/index.html");
    for (const path of ["/wake", "/web/unknown", "/web//chat", "/web/%63hat"]) {
      expect((await worker.fetch(request(path), proxyEnv)).status).toBe(404);
    }
    expect((await worker.fetch(request("/web/login"), proxyEnv)).headers.get("allow")).toBe("POST");
    expect((await worker.fetch(form("/web"), proxyEnv)).headers.get("allow")).toBe("GET");
    expect((await worker.fetch(request("/web/chat", { method: "PUT" }), proxyEnv)).headers.get("allow")).toBe("GET, POST");
    expect((await worker.fetch(form("/web/login", { password: "sample" }, "https://elsewhere.example"), proxyEnv)).status).toBe(403);
    expect((await worker.fetch(request("/web/chat", { method: "POST" }), proxyEnv)).status).toBe(403);
    expect((await worker.fetch(request("/web/chat", {
      method: "POST", headers: { Origin: origin, "X-Judge-Client-IP": "203.0.113.4" },
      body: new URLSearchParams({ message: "Where am I over?" }),
    }), proxyEnv)).status).toBe(403);
    expect((await worker.fetch(request("/web/reset", {
      method: "POST", headers: { Origin: origin, "Content-Type": "text/plain" }, body: "x",
    }), proxyEnv)).status).toBe(415);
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
    // A form may only send the browser back into the demo, and a page may not redirect at all.
    status = 303;
    for (location of ["https://elsewhere.example/web", "//elsewhere.example", "/wake"]) {
      expect((await worker.fetch(form("/web/reset"), proxyEnv)).status).toBe(502);
    }
    location = "/web/chat#end";
    expect((await worker.fetch(form("/web/chat", { message: "Hi" }), proxyEnv)).headers.get("location")).toBe("/web/chat#end");
    expect((await worker.fetch(request("/web/chat"), proxyEnv)).status).toBe(502);
  } finally { send.mockRestore(); }
});
