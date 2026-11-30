import { Database } from "bun:sqlite";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assistantProviders } from "../assistant";
import { demoName } from "../demo-person";
import { createRegisterSource, type Register, type RegisterSource } from "../box";
import { readAgentConfig, readConfig, readDecisionConfig, type Config } from "../config";
import { inboxUiJs } from "../inbox-ui";
import type { OllamaConfig } from "../ollama";
import { brandAsset, chatUiJs, rigAsset, type RigAssetName } from "../pwa";
import { buildPublicDemo } from "./build";
import { appPolicy } from "./policy";
import { formType, maxFormBytes, proxyAddressHeader, proxySecretHeader, validProxySecret, visitorAddress } from "./proxy";
import { sampleRegister } from "./sample-month";
import { storyRoutes } from "./story-routes";
import { createVisitors, visitMs } from "./visitors";
import { renderWebGate, renderWebNotice } from "./web-page";
import { webBase, webQuery, webRoute } from "./web-routes";

interface PublicDemoOptions {
  assetsDirectory?: string;
  source?: Pick<RegisterSource, "readRegister">;
  origin?: string;
  hosted?: boolean;
  /** Shared /web password. Blank or omitted uses Hacksgiving. */
  password?: string;
  proxySecret?: string;
  rateDbPath?: string;
  /** Where visitors' copies are kept. Omitted, they last as long as the server. */
  visitorsPath?: string;
}

interface JudgeConfig extends Pick<Config, "port" | "today" | "decision" | "agent"> {
  mode: "judge";
  ollama: OllamaConfig;
}

const chatsPerHour = 20;
const totalChatsPerHour = 120;
const simultaneousChats = 3;
const copiesPerHour = 60;
const hourMs = 60 * 60 * 1000;
const sessionLabel = "julius-public-web-demo";
const sessionCookie = /(?:^|;\s*)demo_session=([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\.([\w-]{43})(?:;|$)/;

const htmlType = "text/html; charset=utf-8";
const scriptType = "text/javascript; charset=utf-8";
const assets = new Map<string, [string, string]>([
  ["/", ["index.html", htmlType]],
  ["/demo.css", ["demo.css", "text/css; charset=utf-8"]],
  ["/clips.css", ["clips.css", "text/css; charset=utf-8"]],
  ["/face.css", ["face.css", "text/css; charset=utf-8"]],
  ["/landing.js", ["landing.js", "text/javascript; charset=utf-8"]],
  ["/julius.png", ["julius.png", "image/png"]],
  ["/julius-pleased.svg", ["julius-pleased.svg", "image/svg+xml"]],
  ["/favicon.png", ["favicon.png", "image/png"]],
]);
for (const route of storyRoutes) {
  const file: [string, string] = [route.file, htmlType];
  assets.set(route.path, file);
  assets.set(`${route.path}/`, file);
}
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": appPolicy,
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

function response(body: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { ...headers, ...extra } });
}

function publicOrigin(value: string): string {
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash
      || (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) {
    throw new Error("PUBLIC_DEMO_ORIGIN must be an HTTPS origin, or loopback HTTP, without a path.");
  }
  return url.origin;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function chatQuota(path = ":memory:") {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path);
  db.exec("PRAGMA busy_timeout = 1000");
  db.exec("CREATE TABLE IF NOT EXISTS chat_attempts (visitor TEXT NOT NULL, time INTEGER NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS copies (visitor TEXT NOT NULL, time INTEGER NOT NULL)");
  const prune = db.query("DELETE FROM chat_attempts WHERE time <= ?");
  const stats = db.query<{ count: number; oldest: number }, [string]>(
    "SELECT count(*) AS count, min(time) AS oldest FROM chat_attempts WHERE visitor = ?",
  );
  const totals = db.query<{ count: number; oldest: number }, []>(
    "SELECT count(*) AS count, min(time) AS oldest FROM chat_attempts",
  );
  const insert = db.query("INSERT INTO chat_attempts (visitor, time) VALUES (?, ?)");
  const admit = db.transaction((visitor: string, now: number, busy: boolean) => {
    prune.run(now - hourMs);
    const perVisitor = stats.get(visitor)!;
    const total = totals.get()!;
    if (perVisitor.count >= chatsPerHour) return { reason: "visitor", retryMs: perVisitor.oldest + hourMs - now };
    if (total.count >= totalChatsPerHour) return { reason: "global", retryMs: total.oldest + hourMs - now };
    if (busy) return { reason: "busy", retryMs: 60_000 };
    insert.run(visitor, now);
  });
  /** One address can only start so many copies of the app. */
  const admitCopy = db.transaction((visitor: string, now: number) => {
    db.query("DELETE FROM copies WHERE time <= ?").run(now - hourMs);
    const { count } = db.query<{ count: number }, [string]>("SELECT count(*) AS count FROM copies WHERE visitor = ?").get(visitor)!;
    if (count >= copiesPerHour) return false;
    db.query("INSERT INTO copies (visitor, time) VALUES (?, ?)").run(visitor, now);
    return true;
  });
  return { admit: admit.immediate, admitCopy: admitCopy.immediate, close: () => db.close() };
}

/** Every copy ranks the same sample charges, so each question is asked once. An owner's reply is never remembered. */
function remember<A extends unknown[], R>(ask: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  const asked = new Map<string, Promise<R>>();
  return (...args) => {
    if (args[2] !== undefined) return ask(...args);
    const key = JSON.stringify(args);
    const known = asked.get(key);
    if (known) return known;
    const answer = ask(...args);
    asked.set(key, answer);
    answer.catch(() => asked.delete(key));
    return answer;
  };
}

function sharedProviders(config: Parameters<typeof assistantProviders>[0]): ReturnType<typeof assistantProviders> {
  const { judge, voice } = assistantProviders(config);
  return {
    judge: judge && { ...judge, decide: remember(judge.decide) },
    voice: voice && { ...voice, choose: voice.choose && remember(voice.choose) },
  };
}

/** The judge service only uses the bundled sample month and the connectors its own settings name. */
export function startJudgeDemoServer(env: Record<string, string | undefined>) {
  if (!validProxySecret(env.JUDGE_PROXY_SECRET)) {
    throw new Error("Set JUDGE_PROXY_SECRET to 32–256 URL-safe characters.");
  }
  const origin = env.PUBLIC_DEMO_ORIGIN?.trim();
  if (!origin || !publicOrigin(origin).startsWith("https:")) throw new Error("Set PUBLIC_DEMO_ORIGIN to the judge site's HTTPS origin.");
  const gateway = env.OLLAMA_GATEWAY_URL?.trim().replace(/\/+$/, "");
  if (!gateway || !/^https:\/\/api\.sprites\.dev\/v1\/gateway\/(?:ollama|ollama-cloud|ollama_cloud|custom_api)\/[A-Za-z0-9_-]+$/.test(gateway)) {
    throw new Error("Set OLLAMA_GATEWAY_URL to the Ollama connector's Sprites gateway base URL.");
  }
  const model = env.OLLAMA_MODEL?.trim().replace(/[:-]cloud$/, "");
  if (!model) throw new Error("Set OLLAMA_MODEL to an Ollama Cloud model.");
  const { port, today } = readConfig({ PORT: env.PORT, AS_OF: env.AS_OF, TIME_ZONE: env.TIME_ZONE });
  const rateDbPath = resolve(env.PUBLIC_DEMO_RATE_DB?.trim() || "state/public-demo-rates.sqlite");
  return startPublicDemoServer({
    mode: "judge", port, today, ollama: { baseURL: gateway, model, timeoutMs: 15_000 },
    decision: readDecisionConfig(env, "sprite"), agent: readAgentConfig(env, "sprite"),
  }, {
    origin, proxySecret: env.JUDGE_PROXY_SECRET, password: env.PUBLIC_DEMO_PASSWORD,
    rateDbPath, visitorsPath: join(dirname(rateDbPath), "visitors"),
  });
}

/** The public walkthrough, and a copy of the app at /web for each visitor. It never opens the owner's inbox or Telegram. */
export function startPublicDemoServer(config: Config | JudgeConfig, options: PublicDemoOptions = {}) {
  const isJudge = config.mode === "judge";
  const proxySecret = options.proxySecret;
  const fixedOrigin = options.origin ? publicOrigin(options.origin) : config.mode === "sprite" ? config.origin : undefined;
  if ((isJudge || proxySecret !== undefined) && (!validProxySecret(proxySecret) || !fixedOrigin?.startsWith("https:"))) {
    throw new Error("Proxy mode requires JUDGE_PROXY_SECRET and a canonical HTTPS demo origin.");
  }
  const proxyDigest = proxySecret ? digest(proxySecret) : undefined;
  // The judge demo, and a local copy with no register of its own, use the month the homepage tells.
  const bundled = config.mode === "local" && !config.registerPath && !config.budgetPath;
  const sample = { readRegister: async (): Promise<Register> => sampleRegister };
  const source = isJudge ? sample : options.source ?? (bundled ? sample : createRegisterSource(config));
  // Everyone at /web is Chris, whoever runs the server.
  const people = { decision: config.decision, ollama: config.ollama, ownerName: demoName };
  const hosted = isJudge || (options.hosted ?? config.mode === "sprite");
  const assetsDirectory = options.assetsDirectory ?? fileURLToPath(new URL("../../dist/public-demo", import.meta.url));
  const password = options.password?.trim() || "Hacksgiving";
  const quota = chatQuota(options.rateDbPath);
  const chats = new Set<Promise<Response>>();
  let cached: { register: Register; expires: number } | undefined;
  let reading: Promise<Register> | undefined;
  let temporary: string | undefined;

  async function readRegister(): Promise<Register> {
    if (cached && cached.expires > Date.now()) return cached.register;
    if (reading) return reading;
    reading = source.readRegister().then((register) => {
      cached = { register, expires: Date.now() + 15_000 };
      return register;
    }).finally(() => { reading = undefined; });
    return reading;
  }

  function visitors(origin: string) {
    return createVisitors({
      directory: options.visitorsPath ?? (temporary ??= mkdtempSync(join(tmpdir(), "julius-web-demo-"))),
      config, source: { readRegister }, providers: sharedProviders(people), demo: { home: `${origin}/`, hosted },
    });
  }

  function signature(visitor: string): string {
    const key = proxySecret ? createHmac("sha256", proxySecret).update(password).digest() : password;
    return createHmac("sha256", key).update(`${sessionLabel}:${visitor}`).digest("base64url");
  }

  /** The visitor this browser signed in as. */
  function visitorOf(request: Request): string | undefined {
    const [, visitor, given] = request.headers.get("cookie")?.match(sessionCookie) ?? [];
    if (visitor && given && timingSafeEqual(Buffer.from(given), Buffer.from(signature(visitor)))) return visitor;
  }

  function html(body: string, status = 200, extra: Record<string, string> = {}): Response {
    return response(body, status, { "Content-Type": htmlType, ...extra });
  }

  function gate(error?: string): Response {
    return html(renderWebGate(error), error ? 401 : 200);
  }

  function passwordMatches(given: string): boolean {
    return timingSafeEqual(digest(given), digest(password));
  }

  /** Hashed, so the database holds no address. */
  function addressKey(request: Request, listener: { requestIP(request: Request): { address: string } | null }): string | undefined {
    const ip = proxyDigest ? visitorAddress(request.headers.get(proxyAddressHeader)) : listener.requestIP(request)?.address ?? "unknown";
    return ip && createHmac("sha256", proxySecret ?? sessionLabel).update(ip).digest("hex");
  }

  /** Why a question is turned away before any model sees it. */
  function refusal(address: string): { error: string; retryMs: number } | undefined {
    const limit = quota.admit(address, Date.now(), chats.size >= simultaneousChats);
    if (!limit) return;
    return {
      retryMs: limit.retryMs,
      error: limit.reason === "visitor" ? "This demo allows 20 questions an hour. Please try again later."
        : limit.reason === "global" ? "The demo has reached its hourly question limit. Please try again later."
          : "Julius is handling a few questions. Please try again in a minute.",
    };
  }

  function appAsset(path: string): Response {
    const [body, type] = path === "/chat-ui.js" ? [chatUiJs, scriptType]
      : path === "/inbox-ui.js" ? [inboxUiJs, scriptType]
      : path === "/icon.png" ? [new Uint8Array(brandAsset("icon")), "image/png"]
      : path === "/favicon.png" ? [new Uint8Array(brandAsset("favicon")), "image/png"]
      : (({ body, contentType }) => [body, contentType])(rigAsset(path.slice("/rig/".length) as RigAssetName));
    return new Response(body, { headers: { ...headers, "Content-Type": type!, "Cache-Control": "public, max-age=300" } });
  }

  async function fromCopy(visitor: string, request: Request, path: string, refused?: string): Promise<Response> {
    let reply: Response | undefined;
    try {
      reply = await copies.request(visitor, request, path, refused);
    } catch {
      console.error("A visitor's copy did not answer.");
    }
    if (!reply) return html(renderWebNotice("The demo is unavailable. Please try again in a moment."), 503);
    for (const [name, value] of Object.entries(headers)) reply.headers.set(name, value);
    return reply;
  }

  const server = Bun.serve({
    hostname: config.mode === "local" ? "127.0.0.1" : "0.0.0.0",
    port: config.port,
    idleTimeout: 30,
    maxRequestBodySize: maxFormBytes,
    async fetch(request, listener) {
      const origin = fixedOrigin ?? `http://127.0.0.1:${listener.port}`;
      if (proxyDigest) {
        const supplied = request.headers.get(proxySecretHeader);
        if (!supplied || !timingSafeEqual(proxyDigest, digest(supplied))) {
          return response("Forbidden.", 403);
        }
      } else if (request.headers.get("Host") !== new URL(origin).host) {
        return response("Unknown host.", 403);
      }
      const url = new URL(request.url);

      const asset = isJudge ? undefined : assets.get(url.pathname);
      if (asset) {
        if (request.method !== "GET" && request.method !== "HEAD") return response("Method not allowed.", 405, { Allow: "GET, HEAD" });
        const file = Bun.file(join(assetsDirectory, asset[0]!));
        if (!await file.exists()) return response("The submission assets are not built yet.", 503);
        return new Response(request.method === "HEAD" ? null : file, {
          headers: { ...headers, "Content-Type": asset[1]! },
        });
      }
      const route = webRoute(url.pathname);
      if (!route) return response("Not found.", 404);
      const method = route.methods.find((allowed) => allowed === request.method);
      if (!method) return response("Method not allowed.", 405, { Allow: route.methods.join(", ") });
      if (route.asset) return appAsset(route.path);
      if (method === "POST") {
        if (request.headers.get("Origin") !== origin) return response("Forbidden.", 403);
        if (request.headers.get("Content-Type")?.split(";")[0] !== formType) return response("Use the form in the web demo.", 415);
      }
      const address = addressKey(request, listener);
      if (route.path === "/login") {
        const given = new URLSearchParams(await request.text()).get("password") ?? "";
        if (!passwordMatches(given)) return gate("That password does not open the demo.");
        const visitor = randomUUID();
        return response("", 303, {
          Location: webBase,
          "Set-Cookie": `demo_session=${visitor}.${signature(visitor)}; HttpOnly; SameSite=Lax; Path=${webBase}; `
            + `Max-Age=${visitMs / 1000}${origin.startsWith("https:") ? "; Secure" : ""}`,
        });
      }
      const visitor = visitorOf(request);
      if (!visitor) return gate(method === "POST" ? "Enter the demo password first." : undefined);
      const starts = route.path === "/reset" || !copies.has(visitor);
      const asks = method === "POST" && route.path === "/chat";
      if ((starts || asks) && !address) return response("Forbidden.", 403);
      if (starts && !quota.admitCopy(address!, Date.now())) {
        return html(renderWebNotice("This address has started a lot of demos. Please try again in an hour."), 429, { "Retry-After": "3600" });
      }
      listener.timeout(request, asks ? 120 : 60);
      if (route.path === "/reset") {
        await copies.reset(visitor);
        return response("", 303, { Location: webBase });
      }
      const path = route.path + webQuery(url.search);
      if (!asks) return fromCopy(visitor, request, path);
      const refused = refusal(address!);
      if (refused) {
        const reply = await fromCopy(visitor, request, path, refused.error);
        reply.headers.set("Retry-After", String(Math.max(1, Math.ceil(refused.retryMs / 1000))));
        return reply;
      }
      const chat = fromCopy(visitor, request, path);
      chats.add(chat);
      try { return await chat; }
      finally { chats.delete(chat); }
    },
    error() { return response("The demo could not load. Please try again.", 500); },
  });

  const origin = fixedOrigin ?? `http://127.0.0.1:${server.port}`;
  const copies = visitors(origin);

  return {
    origin,
    port: server.port,
    async close() {
      await server.stop(true);
      await Promise.allSettled(chats);
      await copies.close();
      if (temporary) rmSync(temporary, { recursive: true, force: true });
      quota.close();
    },
  };
}

if (import.meta.main) {
  try {
    const isJudge = process.env.APP_MODE === "judge";
    if (!isJudge) await buildPublicDemo();
    const app = isJudge ? startJudgeDemoServer(process.env) : startPublicDemoServer(readConfig(process.env), {
      origin: process.env.PUBLIC_DEMO_ORIGIN,
      password: process.env.PUBLIC_DEMO_PASSWORD,
      proxySecret: process.env.JUDGE_PROXY_SECRET,
    });
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { void app.close().finally(() => process.exit(0)); });
    if (!isJudge) console.log(`Submission page ready at ${app.origin}`);
    console.log(`Try Julius at ${app.origin}/web\nPress Ctrl-C to stop.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not start the public demo.");
    process.exitCode = 1;
  }
}
