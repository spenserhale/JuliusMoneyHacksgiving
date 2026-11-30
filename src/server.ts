import type { RenewalSource } from "@julius-money/adapters";
import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { createHash, timingSafeEqual } from "node:crypto";
import { assistantProviders, createAssistant } from "./assistant";
import { createRegisterSource, type Register, type RegisterSource } from "./box";
import { readConfig, type Config } from "./config";
import { Inbox, type BudgetReply } from "./inbox";
import { renderInbox } from "./page";
import { createReachout, type Reachout } from "./reachout";
import { renewalPromptText, renewalWindowDays } from "./renewal-copy";
import { createPineconeIndex } from "./pinecone";
import { annotatePurchases } from "./similar";
import { pollUpdates, type TelegramUpdate } from "./telegram";

const personId = "owner";

const responseHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

interface WakeResult {
  created: number;
  reachout?: "failed" | "sent" | "simulated";
  reachoutExhausted?: number;
}

function textResponse(body: string, status: number, headers?: Record<string, string>): Response {
  return new Response(body, { status, headers: { ...responseHeaders, ...headers } });
}

function digest(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

async function readBudgetReply(request: Request): Promise<BudgetReply | undefined> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0];
  if (contentType !== "application/x-www-form-urlencoded") return;
  const form = new URLSearchParams(await request.text());
  const action = form.get("action");
  if (action === "acknowledge") return { action };
  const rationale = form.get("rationale")?.trim() ?? "";
  const category = form.get("category")?.trim() ?? "";
  if (action === "answer" && (rationale || category) && rationale.length <= 1000 && category.length <= 120) {
    return { action, rationale, category };
  }
}

export function startServer(
  config: Config,
  source: RenewalSource & Partial<Pick<RegisterSource, "readRegister">> = createRegisterSource(config),
  directReachout: Reachout | undefined = createReachout(config),
) {
  const inbox = new Inbox(config.statePath);
  const wakeToken = digest(config.wakeToken);
  const webhookSecret = config.telegram?.webhookSecret ? digest(config.telegram.webhookSecret) : undefined;
  const destination = config.telegram ? digest(JSON.stringify(["telegram", config.telegram.chatId])).toString("hex")
    : config.mode === "local" ? "local" : config.slack &&
      digest(JSON.stringify([config.slack.gatewayURL, config.slack.dmId])).toString("hex");
  const readRegister = async (): Promise<Register> =>
    source.readRegister ? source.readRegister() : { notices: await source.readUpcoming() };
  const pinecone = config.mode === "sprite" && config.pinecone ? createPineconeIndex(config.pinecone) : undefined;
  const assistant = config.telegram && createAssistant({
    inbox, personId, telegram: config.telegram, ...assistantProviders(config), readRegister,
    wake: () => wakeOnce(allowedOrigin(server?.port ?? config.port)),
  }, config.today);
  const reachout = directReachout ?? assistant?.deliver;
  const allowedOrigin = (port: number) => config.mode === "sprite"
    ? config.origin
    : `http://127.0.0.1:${port}`;

  // Process snapshots in read order, even if scheduler requests overlap.
  let wakeTail = Promise.resolve();
  const activeWakes = new Set<Promise<unknown>>();
  function checkRegister() {
    const wake = wakeTail.then(async () => {
      let register: Register;
      try {
        register = await readRegister();
      } catch {
        console.error("Register source read failed.");
        return;
      }

      const today = config.today();
      const { budget, notices } = register;
      const month = budget?.month === today.slice(0, 7) ? budget.month : null;
      return inbox.publish((keptKeys) =>
        selectDueRenewalCheckIns(notices, { personId, sourceId: source.sourceId, today, windowDays: renewalWindowDays, keptKeys })
          .map((item) => ({ key: item.key, personId, text: renewalPromptText(item) })), personId, {
        sourceId: source.sourceId,
        month,
        prompts: budget && month ? await annotatePurchases(budget, budgetCheckIns(budget, today), pinecone) : [],
      }, reachout ? destination : undefined);
    });
    wakeTail = wake.then(() => {}, () => {});
    return wake;
  }

  async function wakeOnce(origin: string): Promise<WakeResult | undefined> {
    const result = await checkRegister();
    if (!result) return;

    const { created, dueRenewalKeys, pendingReachouts } = result;
    if (!reachout || !destination) return { created };

    let delivery: "sent" | "simulated" | undefined;
    let failed = false;
    for (const id of pendingReachouts) {
      const claim = inbox.claimReachout(id, personId, dueRenewalKeys);
      if (!claim) continue;
      let delivered = false;
      try {
        delivery = await reachout(claim.cards.length, origin, claim.cards);
        delivered = true;
      } catch {
        console.error("Check-in reachout failed. Check-ins are saved in the inbox.");
        failed = true;
      }
      inbox.settleReachout(id, claim.attempt, delivered);
    }

    const reachoutExhausted = inbox.exhaustedReachouts(destination);
    return {
      created,
      reachout: failed ? "failed" : delivery,
      ...(reachoutExhausted ? { reachoutExhausted } : {}),
    };
  }

  async function runWake(origin: string): Promise<Response> {
    const result = await wakeOnce(origin);
    return result
      ? Response.json(result, { headers: responseHeaders })
      : textResponse("Renewal source unavailable. Try again.", 503);
  }

  async function receiveUpdate(request: Request): Promise<Response> {
    const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (!assistant || !webhookSecret || !supplied || !timingSafeEqual(digest(supplied), webhookSecret)) {
      return textResponse("Forbidden.", 403);
    }
    const update = await request.json().catch(() => undefined) as TelegramUpdate | undefined;
    if (!Number.isSafeInteger(update?.update_id)) return textResponse("Invalid update.", 400);
    await assistant.handle(update!);
    return textResponse("", 200);
  }

  let server: ReturnType<typeof Bun.serve> | undefined;
  try {
    server = Bun.serve({
      hostname: config.mode === "sprite" ? "0.0.0.0" : "127.0.0.1",
      port: config.port,
      idleTimeout: 30,
      maxRequestBodySize: 65_536,
      async fetch(request, listener) {
        const url = new URL(request.url);
        const origin = allowedOrigin(listener.port ?? config.port);

        if (config.mode === "local" && request.headers.get("Host") !== new URL(origin).host) {
          return textResponse("Unknown host.", 403);
        }

        if (url.pathname === "/telegram") {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          listener.timeout(request, 120);
          return receiveUpdate(request);
        }

        // Telegram needs a public Sprite URL, so the web inbox cannot rely on Sprite sign-in.
        if (webhookSecret && url.pathname !== "/wake") return textResponse("Not found.", 404);

        if (url.pathname === "/") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(renderInbox(inbox.list(personId), inbox.listBudget(personId)), 200, {
            "Content-Type": "text/html; charset=utf-8",
          });
        }

        if (url.pathname === "/wake") {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          const supplied = request.headers.get("X-Wake-Token");
          if (!supplied || !timingSafeEqual(digest(supplied), wakeToken)) {
            return textResponse("Forbidden.", 403);
          }

          listener.timeout(request, 120);
          const wake = runWake(origin);
          activeWakes.add(wake);
          try {
            return await wake;
          } finally {
            activeWakes.delete(wake);
          }
        }

        const budgetReply = url.pathname.match(/^\/budget\/([a-f\d-]{36})$/);
        if (budgetReply) {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (request.headers.get("Origin") !== origin) return textResponse("Forbidden.", 403);
          const decision = await readBudgetReply(request);
          if (!decision) {
            return textResponse(renderInbox(inbox.list(personId), inbox.listBudget(personId), budgetReply[1]), 400, {
              "Content-Type": "text/html; charset=utf-8",
            });
          }
          if (!inbox.answerBudget(personId, budgetReply[1], decision)) {
            return textResponse("Check-in not found.", 404);
          }
          return textResponse("", 303, { Location: "/#check-in-" + budgetReply[1] });
        }

        const reply = url.pathname.match(/^\/keep\/([a-f\d-]{36})$/);
        if (reply) {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (request.headers.get("Origin") !== origin) return textResponse("Forbidden.", 403);

          // The exact browser origin and private Sprite edge (or loopback)
          // identify the sole inbox owner. The URL identifies their prompt.
          const decision = await inbox.correlateDecision({ id: reply[1], personId });
          if (!decision) return textResponse("Check-in not found.", 404);
          inbox.keep(decision);
          return textResponse("", 303, { Location: "/" });
        }

        return textResponse("Not found.", 404);
      },
      error() {
        console.error("Inbox request failed.");
        return textResponse("Something went wrong. Try again.", 500);
      },
    });
  } catch (error) {
    inbox.close();
    throw error;
  }

  const running = server;
  const stopPolling = assistant && !webhookSecret
    ? pollUpdates(assistant.telegram, (update) =>
      assistant.handle(update).catch(() => { console.error("Telegram update failed."); }))
    : undefined;

  return {
    origin: allowedOrigin(running.port ?? config.port),
    async close() {
      await running.stop(true);
      await stopPolling?.();
      await assistant?.idle();
      await Promise.allSettled(activeWakes);
      inbox.close();
    },
  };
}

const defaultPort = 8080;
const portAttempts = 10;

function isPortInUse(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EADDRINUSE";
}

/** Bind `start` on PORT. When PORT is unset, try 8080 through 8089. An explicit PORT is never moved. */
export function startOnOpenPort<T>(
  env: Record<string, string | undefined>,
  start: (env: Record<string, string | undefined>) => T,
): T {
  const attempts = env.PORT === undefined ? portAttempts : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const port = env.PORT ?? String(defaultPort + attempt);
    try {
      return start({ ...env, PORT: port });
    } catch (error) {
      if (!isPortInUse(error)) throw error;
    }
  }
  throw new Error(env.PORT === undefined
    ? `Ports ${defaultPort}-${defaultPort + portAttempts - 1} are in use. Set PORT to an open port.`
    : `Port ${env.PORT} is in use. Set PORT to an open port.`);
}

if (import.meta.main) {
  try {
    const app = startOnOpenPort(process.env, (env) => startServer(readConfig(env)));
    console.log(`Julius inbox ready at ${app.origin}`);
  } catch (error) {
    // Configuration messages name fields only. Avoid printing stack traces.
    console.error(error instanceof Error ? error.message : "Could not start the renewal inbox.");
    process.exitCode = 1;
  }
}
