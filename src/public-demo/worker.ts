import { formType, judgeOrigin, maxFormBytes, proxyAddressHeader, proxySecretHeader, validProxySecret, visitorAddress } from "./proxy";
import { appPolicy, pagePolicy } from "./policy";
import { storyAssetPath } from "./story-routes";
import { renderWebNotice } from "./web-page";
import { isWebLocation, webQuery, webRoute, type WebRoute } from "./web-routes";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  PUBLIC_DEMO_UPSTREAM?: string;
  JUDGE_PROXY_SECRET?: string;
}

const assetPaths = new Set(["/", "/demo.css", "/clips.css", "/face.css", "/landing.js", "/julius.png", "/julius-pleased.svg", "/favicon.png"]);
const securityHeaders = {
  "Content-Security-Policy": `${pagePolicy("'self'")}; frame-ancestors 'none'`,
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
// A question can take several model calls.
const chatTimeoutMs = 120_000;
const pageTimeoutMs = 30_000;

function reply(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { ...securityHeaders, "Cache-Control": "no-store", "X-Robots-Tag": "noindex", ...headers },
  });
}

function notice(text: string, status: number): Response {
  return reply(renderWebNotice(text), status, { "Content-Type": "text/html; charset=utf-8" });
}

async function proxy(request: Request, url: URL, { path, methods, asset }: WebRoute, env: Env, upstream: string): Promise<Response> {
  const { method } = request;
  const origin = request.headers.get("Origin");
  if (url.origin !== judgeOrigin || ((method === "POST" || origin !== null) && origin !== judgeOrigin)) {
    return reply("Forbidden.", 403);
  }
  if (!methods.some((allowed) => allowed === method)) return reply("Method not allowed.", 405, { Allow: methods.join(", ") });
  if (method === "POST" && request.headers.get("Content-Type")?.split(";")[0] !== formType) {
    return reply("Use the form in the web demo.", 415);
  }
  if (Number(request.headers.get("Content-Length")) > maxFormBytes) return reply("Form is too large.", 413);
  if (!/^https:\/\/julius-hacksgiving-[a-z0-9](?:[a-z0-9-]{0,43}[a-z0-9])?\.sprites\.app\/?$/.test(upstream)
      || !validProxySecret(env.JUDGE_PROXY_SECRET)) {
    return notice("The live demo is unavailable.", 503);
  }

  const address = request.headers.get("CF-Connecting-IP");
  const trustedAddress = visitorAddress(address);
  const asks = method === "POST" && path === "/chat";
  if (asks && !trustedAddress) return reply("Forbidden.", 403);
  const outbound = new Headers({ [proxySecretHeader]: env.JUDGE_PROXY_SECRET });
  if (trustedAddress) outbound.set(proxyAddressHeader, address!);
  for (const name of ["Content-Type", "Cookie", "Origin"]) {
    const value = request.headers.get(name);
    if (value !== null) outbound.set(name, value);
  }

  try {
    const upstreamReply = await fetch(new URL(url.pathname + webQuery(url.search), upstream), {
      method, headers: outbound, body: request.body, redirect: "manual", cache: "no-store",
      signal: AbortSignal.timeout(asks ? chatTimeoutMs : pageTimeoutMs),
    });
    const { status } = upstreamReply;
    const location = upstreamReply.headers.get("Location");
    const redirects = method === "POST" && status === 303 && isWebLocation(location);
    if (status >= 300 && status < 400 && !redirects) {
      void upstreamReply.body?.cancel().catch(() => {});
      return notice("The live demo returned an unexpected redirect.", 502);
    }
    const headers = new Headers({
      ...securityHeaders, "Content-Security-Policy": appPolicy, "Cache-Control": "no-store", "X-Robots-Tag": "noindex",
    });
    for (const name of ["Allow", "Content-Type", "Retry-After", ...(asset && status === 200 ? ["Cache-Control"] : [])]) {
      const value = upstreamReply.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    if (redirects) headers.set("Location", location);
    const cookie = redirects && path === "/login"
      ? upstreamReply.headers.getSetCookie().find((value) => value.startsWith("demo_session=")) : undefined;
    if (cookie) headers.set("Set-Cookie", cookie);
    return new Response(upstreamReply.body, { status, headers });
  } catch {
    return notice("The live demo is unavailable.", 502);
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

    const route = webRoute(url.pathname);
    if (!route) return reply("Not found.", 404);
    if (env.PUBLIC_DEMO_UPSTREAM === undefined) {
      return notice("This preview has no live demo behind it. Run bun run demo:web to try the app.", 503);
    }
    return proxy(request, url, route, env, env.PUBLIC_DEMO_UPSTREAM);
  },
};
