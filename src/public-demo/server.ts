import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { Database } from "bun:sqlite";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assistantProviders, chatFacts } from "../assistant";
import { demoName } from "../demo-person";
import { createRegisterSource, type Register, type RegisterSource } from "../box";
import { readConfig, type Config } from "../config";
import { createVoice, isGrounded, type OllamaConfig, type Voice } from "../ollama";
import { renewalPromptText, renewalWindowDays } from "../renewal-copy";
import { buildPublicDemo } from "./build";
import { formType, maxFormBytes, proxyAddressHeader, proxySecretHeader, validProxySecret, visitorAddress } from "./proxy";
import { sampleRegister } from "./sample-month";
import { storyRoutes } from "./story-routes";
import { renderWebDemo, renderWebGate, type WebDemoState } from "./web-page";

interface PublicDemoOptions {
  assetsDirectory?: string;
  source?: Pick<RegisterSource, "readRegister">;
  voice?: Voice;
  judge?: ReturnType<typeof assistantProviders>["judge"];
  origin?: string;
  hosted?: boolean;
  /** Shared /web password. Blank or omitted uses Hacksgiving. */
  password?: string;
  proxySecret?: string;
  rateDbPath?: string;
}

interface JudgeConfig extends Pick<Config, "port" | "today"> {
  mode: "judge";
  ollama: OllamaConfig;
}

const chatsPerHour = 20;
const totalChatsPerHour = 120;
const simultaneousChats = 3;
const hourMs = 60 * 60 * 1000;
const sessionLabel = "julius-public-web-demo";

const htmlType = "text/html; charset=utf-8";
const assets = new Map<string, [string, string]>([
  ["/", ["index.html", htmlType]],
  ["/demo.css", ["demo.css", "text/css; charset=utf-8"]],
  ["/clips.css", ["clips.css", "text/css; charset=utf-8"]],
  ["/face.css", ["face.css", "text/css; charset=utf-8"]],
  ["/demo.js", ["demo.js", "text/javascript; charset=utf-8"]],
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
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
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

// Opaque browser keys keep connector and register identifiers out of page markup.
function browserKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function chatQuota(path = ":memory:") {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path);
  db.exec("PRAGMA busy_timeout = 1000");
  db.exec("CREATE TABLE IF NOT EXISTS chat_attempts (visitor TEXT NOT NULL, time INTEGER NOT NULL)");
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
  return { admit: admit.immediate, close: () => db.close() };
}

/** The judge service only uses the bundled sample month and its authorized Ollama connector. */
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
  return startPublicDemoServer({
    mode: "judge", port, today, ollama: { baseURL: gateway, model, timeoutMs: 15_000 },
  }, {
    origin, proxySecret: env.JUDGE_PROXY_SECRET, password: env.PUBLIC_DEMO_PASSWORD,
    rateDbPath: env.PUBLIC_DEMO_RATE_DB?.trim(),
  });
}

/** Public, read-only judge demo. It never starts the owner inbox or Telegram. */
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
  const providers = isJudge
    ? { voice: createVoice(config.ollama, undefined, demoName), judge: undefined }
    : assistantProviders({ ...config, ownerName: demoName });
  const voice = options.voice ?? providers.voice;
  const judge = options.judge ?? providers.judge;
  const mode = isJudge ? "fixture" : (options.hosted ?? config.mode === "sprite") ? "hosted" : "local";
  const assetsDirectory = options.assetsDirectory ?? fileURLToPath(new URL("../../dist/public-demo", import.meta.url));
  const password = options.password?.trim() || "Hacksgiving";
  const quota = chatQuota(isJudge ? resolve(options.rateDbPath || "state/public-demo-rates.sqlite") : options.rateDbPath);
  const chats = new Set<Promise<Response>>();
  let cached: { register: Register; expires: number } | undefined;
  let reading: Promise<Register> | undefined;

  async function readRegister(): Promise<Register> {
    if (cached && cached.expires > Date.now()) return cached.register;
    if (reading) return reading;
    reading = source.readRegister().then((register) => {
      cached = { register, expires: Date.now() + 15_000 };
      return register;
    }).finally(() => { reading = undefined; });
    return reading;
  }

  function prompts(register: Register) {
    const today = config.today();
    const renewals = selectDueRenewalCheckIns(register.notices, {
      personId: "visitor", sourceId: "web-demo", today, windowDays: renewalWindowDays,
    }).map((item) => ({ key: browserKey(item.key), text: renewalPromptText(item) }));
    const budget = register.budget ? budgetCheckIns(register.budget, today)
      .map((prompt) => ({ ...prompt, key: browserKey(prompt.key) })) : [];
    return { today, renewals, budget, categories: register.budget?.categories ?? [] };
  }

  function page(register: Register, state: Partial<WebDemoState> = {}, status = 200): Response {
    const { today, renewals, budget, categories } = prompts(register);
    return response(renderWebDemo(today, renewals, budget, categories, {
      mode, chatAvailable: Boolean(voice && register.budget), ...state,
    }), status, { "Content-Type": "text/html; charset=utf-8" });
  }

  function sessionToken(): string {
    const key = proxySecret ? createHmac("sha256", proxySecret).update(password).digest() : password;
    return createHmac("sha256", key).update(sessionLabel).digest("base64url");
  }

  function hasSession(request: Request): boolean {
    const expected = Buffer.from(sessionToken());
    for (const part of request.headers.get("cookie")?.split(";") ?? []) {
      const [name, ...rest] = part.trim().split("=");
      if (name !== "demo_session") continue;
      const given = Buffer.from(rest.join("="));
      if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
    }
    return false;
  }

  function gate(error?: string): Response {
    return response(renderWebGate(error), error ? 401 : 200, { "Content-Type": "text/html; charset=utf-8" });
  }

  function passwordMatches(given: string): boolean {
    return timingSafeEqual(digest(given), digest(password));
  }

  function unavailable(): Response {
    return response(renderWebDemo(config.today(), [], [], [], {
      mode, chatAvailable: false, error: "The demo register is unavailable. Please try again in a moment.",
    }), 503, { "Content-Type": "text/html; charset=utf-8" });
  }

  async function ask(request: Request): Promise<Response> {
    const form = new URLSearchParams(await request.text());
    const question = form.get("question")?.trim() ?? "";
    let register: Register;
    try { register = await readRegister(); }
    catch { return unavailable(); }
    if (!question || question.length > 1000) {
      return page(register, { question: question.slice(0, 1000), error: "Enter a question between 1 and 1,000 characters." }, 400);
    }
    if (!voice || !register.budget) {
      return page(register, { question, error: "Live replies are not connected for this demo. You can still review the check-ins." }, 503);
    }
    const { renewals, budget } = prompts(register);
    const facts = [chatFacts(register.budget, config.today(), []),
      ...renewals.map(({ text }) => `Upcoming renewal: ${text}`),
      ...budget.map(({ text }) => `Open check-in: ${text}`),
    ].join("\n");
    try {
      const answer = await voice.answer(question, facts);
      if (answer && isGrounded(answer, facts) && (!judge || await judge.supports(facts, answer))) {
        return page(register, { question, answer });
      }
    } catch {
      // Provider errors can contain credentials or download URLs. Never echo them.
    }
    return page(register, { question, error: "Julius could not answer that one from the register. Try a different question or review the check-ins below." }, 503);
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
      if (url.pathname === "/web/login") {
        if (request.method !== "POST") return response("Method not allowed.", 405, { Allow: "POST" });
        if (request.headers.get("Origin") !== origin) return response("Forbidden.", 403);
        if (request.headers.get("Content-Type")?.split(";")[0] !== formType) {
          return response("Use the password form in the web demo.", 415);
        }
        const given = new URLSearchParams(await request.text()).get("password") ?? "";
        if (!passwordMatches(given)) return gate("That password does not open the demo.");
        const secure = origin.startsWith("https:") ? "; Secure" : "";
        return response("", 303, {
          Location: "/web",
          "Set-Cookie": `demo_session=${sessionToken()}; HttpOnly; SameSite=Lax; Path=/web; Max-Age=43200${secure}`,
        });
      }
      if (url.pathname === "/web" || url.pathname === "/web/") {
        if (request.method !== "GET") return response("Method not allowed.", 405, { Allow: "GET" });
        if (!hasSession(request)) return gate();
        try { return page(await readRegister()); }
        catch { return unavailable(); }
      }
      if (url.pathname === "/web/chat") {
        if (request.method !== "POST") return response("Method not allowed.", 405, { Allow: "POST" });
        if (request.headers.get("Origin") !== origin) return response("Forbidden.", 403);
        if (!hasSession(request)) return gate("Enter the demo password before asking Julius.");
        if (request.headers.get("Content-Type")?.split(";")[0] !== formType) {
          return response("Use the question form in the web demo.", 415);
        }
        const ip = proxyDigest ? visitorAddress(request.headers.get(proxyAddressHeader)) : listener.requestIP(request)?.address;
        if (proxyDigest && !ip) return response("Forbidden.", 403);
        const visitor = createHmac("sha256", proxySecret ?? sessionLabel).update(ip ?? "unknown").digest("hex");
        const limit = quota.admit(visitor, Date.now(), chats.size >= simultaneousChats);
        if (limit) {
          const state = limit.reason === "visitor"
            ? { error: "This demo allows 20 questions an hour. Please try again later." }
            : { error: limit.reason === "global"
              ? "The demo has reached its hourly question limit. Please try again later."
              : "Julius is handling a few questions. Please try again in a minute." };
          const limited = cached ? page(cached.register, state, 429) : response(renderWebDemo(config.today(), [], [], [], {
            mode, chatAvailable: false, ...state,
          }), 429, { "Content-Type": "text/html; charset=utf-8" });
          limited.headers.set("Retry-After", String(Math.max(1, Math.ceil(limit.retryMs / 1000))));
          return limited;
        }
        listener.timeout(request, 120);
        const chat = ask(request);
        chats.add(chat);
        try { return await chat; }
        finally { chats.delete(chat); }
      }
      return response("Not found.", 404);
    },
    error() { return response("The demo could not load. Please try again.", 500); },
  });

  return {
    origin: fixedOrigin ?? `http://127.0.0.1:${server.port}`,
    port: server.port,
    async close() {
      await server.stop(true);
      await Promise.allSettled(chats);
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
    if (!isJudge) console.log(`Submission page ready at ${app.origin}`);
    console.log(`Try Julius at ${app.origin}/web\nPress Ctrl-C to stop.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not start the public demo.");
    process.exitCode = 1;
  }
}
