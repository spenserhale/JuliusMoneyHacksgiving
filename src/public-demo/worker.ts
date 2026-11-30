import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { Buffer } from "node:buffer";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import accounts from "../../fixtures/accounts.json";
import { parseRegister } from "../register";
import { renewalPromptText, renewalWindowDays } from "../renewal-copy";
import { formType, judgeOrigin, maxFormBytes, proxyAddressHeader, proxySecretHeader, validProxySecret, visitorAddress } from "./proxy";
import { storyAssetPath } from "./story-routes";
import { renderWebDemo, renderWebGate } from "./web-page";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  PUBLIC_DEMO_PASSWORD?: string;
  PUBLIC_DEMO_UPSTREAM?: string;
  JUDGE_PROXY_SECRET?: string;
}

const assetPaths = new Set(["/", "/demo.css", "/clips.css", "/face.css", "/demo.js", "/landing.js", "/julius.png", "/julius-pleased.svg", "/favicon.png"]);
const proxyMethods = new Map([["/web", "GET"], ["/web/", "GET"], ["/web/login", "POST"], ["/web/chat", "POST"]]);
const securityHeaders = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
const sessionLabel = "julius-hacksgiving-worker";
const sessionSeconds = 12 * 60 * 60;
const maxLoginBytes = 4096;
const sampleDate = "2026-11-25";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function sessionSignature(password: string, expires: string): string {
  return createHmac("sha256", password).update(`${sessionLabel}:${expires}`).digest("base64url");
}

function hasSession(request: Request, password: string): boolean {
  const session = request.headers.get("cookie")?.match(/(?:^|;\s*)demo_session=(\d{1,12})\.([\w-]{43})(?:;|$)/);
  if (!session || Number(session[1]) <= Math.floor(Date.now() / 1000)) return false;
  return timingSafeEqual(Buffer.from(session[2]!), Buffer.from(sessionSignature(password, session[1]!)));
}

function reply(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { ...securityHeaders, "Cache-Control": "no-store", "X-Robots-Tag": "noindex", ...headers },
  });
}

const htmlHeaders = { "Content-Type": "text/html; charset=utf-8" };

function gate(error?: string): Response {
  return reply(renderWebGate(error, false), error ? 401 : 200, htmlHeaders);
}

function fixturePage(): Response {
  const register = parseRegister(JSON.stringify(accounts), "fixtures/accounts.json");
  const renewals = selectDueRenewalCheckIns(register.notices, {
    personId: "visitor",
    sourceId: "web-demo",
    today: sampleDate,
    windowDays: renewalWindowDays,
  }).map((item) => ({ key: digest(item.key).toString("hex"), text: renewalPromptText(item) }));
  const budget = register.budget ? budgetCheckIns(register.budget, sampleDate)
    .map((item) => ({ ...item, key: digest(item.key).toString("hex") })) : [];
  return reply(renderWebDemo(sampleDate, renewals, budget, register.budget?.categories ?? [], {
    mode: "fixture", chatAvailable: false,
  }), 200, htmlHeaders);
}

async function readLoginForm(request: Request): Promise<URLSearchParams | undefined> {
  if (Number(request.headers.get("content-length")) > maxLoginBytes) return undefined;
  if (!request.body) return new URLSearchParams();
  const decoder = new TextDecoder();
  const reader = request.body.getReader();
  let length = 0;
  let form = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new URLSearchParams(form + decoder.decode());
      length += value.byteLength;
      if (length > maxLoginBytes) {
        await reader.cancel();
        return undefined;
      }
      form += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

async function login(request: Request, url: URL, password: string): Promise<Response> {
  if (request.method !== "POST") return reply("Method not allowed.", 405, { Allow: "POST" });
  if (request.headers.get("origin") !== url.origin) return reply("Forbidden.", 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") {
    return reply("Use the password form in the web demo.", 415);
  }
  const form = await readLoginForm(request);
  if (!form) return reply("Password form is too large.", 413);
  const given = form.get("password") ?? "";
  if (!timingSafeEqual(digest(given), digest(password))) return gate("That password does not open the demo.");

  const expires = String(Math.floor(Date.now() / 1000) + sessionSeconds);
  const token = `${expires}.${sessionSignature(password, expires)}`;
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return reply("", 303, {
    Location: "/web",
    "Set-Cookie": `demo_session=${token}; HttpOnly; SameSite=Lax; Path=/web; Max-Age=${sessionSeconds}${secure}`,
  });
}

async function proxy(request: Request, url: URL, env: Env, upstream: string): Promise<Response> {
  const path = url.pathname;
  const method = proxyMethods.get(path);
  if (!method) return reply("Not found.", 404);
  if (request.method !== method) return reply("Method not allowed.", 405, { Allow: method });
  const origin = request.headers.get("Origin");
  if (url.origin !== judgeOrigin || ((method === "POST" || origin !== null) && origin !== judgeOrigin)) {
    return reply("Forbidden.", 403);
  }
  if (method === "POST" && request.headers.get("Content-Type")?.split(";")[0] !== formType) {
    return reply("Use the form in the web demo.", 415);
  }
  if (Number(request.headers.get("Content-Length")) > maxFormBytes) return reply("Form is too large.", 413);
  if (!/^https:\/\/julius-hacksgiving-[a-z0-9](?:[a-z0-9-]{0,43}[a-z0-9])?\.sprites\.app\/?$/.test(upstream)
      || !validProxySecret(env.JUDGE_PROXY_SECRET)) {
    return reply("The live demo is unavailable.", 503);
  }

  const address = request.headers.get("CF-Connecting-IP");
  const trustedAddress = visitorAddress(address);
  if (path === "/web/chat" && !trustedAddress) return reply("Forbidden.", 403);
  const outbound = new Headers({ [proxySecretHeader]: env.JUDGE_PROXY_SECRET });
  if (trustedAddress) outbound.set(proxyAddressHeader, address!);
  for (const name of ["Content-Type", "Cookie", "Origin"]) {
    const value = request.headers.get(name);
    if (value !== null) outbound.set(name, value);
  }

  try {
    const upstreamReply = await fetch(new URL(path, upstream), {
      method, headers: outbound, body: request.body, redirect: "manual", cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    const loginRedirect = path === "/web/login" && upstreamReply.status === 303
      && upstreamReply.headers.get("Location") === "/web";
    if (upstreamReply.status >= 300 && upstreamReply.status < 400 && !loginRedirect) {
      void upstreamReply.body?.cancel().catch(() => {});
      return reply("The live demo returned an unexpected redirect.", 502);
    }
    const headers = new Headers({ ...securityHeaders, "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
    for (const name of ["Allow", "Content-Type", "Retry-After"]) {
      const value = upstreamReply.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    if (loginRedirect) {
      headers.set("Location", "/web");
      const cookie = upstreamReply.headers.getSetCookie().find((value) => value.startsWith("demo_session="));
      if (cookie) headers.set("Set-Cookie", cookie);
    }
    return new Response(upstreamReply.body, { status: upstreamReply.status, headers });
  } catch {
    return reply("The live demo is unavailable.", 502);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const storyFile = storyAssetPath(url.pathname);
    if (storyFile || assetPaths.has(url.pathname)) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return reply("Method not allowed.", 405, { Allow: "GET, HEAD" });
      }
      if (url.pathname === "/") url.pathname = "/index.html";
      else if (storyFile) url.pathname = storyFile;
      const asset = await env.ASSETS.fetch(new Request(url, request));
      const headers = new Headers(asset.headers);
      for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
      return new Response(asset.body, { status: asset.status, headers });
    }

    if (env.PUBLIC_DEMO_UPSTREAM !== undefined) return proxy(request, url, env, env.PUBLIC_DEMO_UPSTREAM);
    const password = env.PUBLIC_DEMO_PASSWORD?.trim() || "Hacksgiving";
    if (url.pathname === "/web/login") return login(request, url, password);
    if (url.pathname === "/web" || url.pathname === "/web/") {
      if (request.method !== "GET") return reply("Method not allowed.", 405, { Allow: "GET" });
      return hasSession(request, password) ? fixturePage() : gate();
    }
    return reply("Not found.", 404);
  },
};
