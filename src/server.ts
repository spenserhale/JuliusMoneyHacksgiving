import type { RenewalSource } from "@julius-money/adapters";
import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { renderActivity } from "./activity-page";
import { createAgent, type AgentOutcome } from "./agent";
import { Approvals } from "./approvals";
import { assistantProviders, chatFacts, createAssistant } from "./assistant";
import { AppAuth, readLoginPost, renderLogin, safeNextPath } from "./auth";
import { createRegisterSource, type Register, type RegisterSource } from "./box";
import { createBrain, type AgentMessage } from "./brain";
import { ChangeOverlay, createYnabWriter } from "./changes";
import {
  ChatLog, chatCookie, chatSession, connectionLabel, ownerReply, readChatPost, renderChat,
} from "./chat";
import { renderChatVariant, type ChatVariant } from "./chat-variants";
import { localOllamaURL, readConfig, type Config } from "./config";
import { applyJob, createDesk } from "./desk";
import type { Fetch } from "./http";
import { Inbox, type BudgetReply } from "./inbox";
import { discoverLocalModels } from "./ollama";
import { renderInbox } from "./page";
import { createWebPushReachout, PushStore, validatePushSubscription } from "./push";
import {
  brandAsset, chatUiJs, devReloadJs, manifestJson, pushClientJs, rigAsset, serviceWorkerJs,
  type RigAssetName,
} from "./pwa";
import { createReachout, type Reachout } from "./reachout";
import { renewalPromptText, renewalWindowDays } from "./renewal-copy";
import { createPineconeIndex } from "./pinecone";
import { createWorker, JobQueue } from "./queue";
import { RunLog } from "./runs";
import { annotatePurchases } from "./similar";
import { createSpriteHold } from "./sprite-hold";
import { openState } from "./state";
import { pollUpdates, type TelegramUpdate } from "./telegram";

const personId = "owner";
const telegramJob = "telegram";

const responseHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; manifest-src 'self'; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

interface WakeResult {
  created: number;
  reachout?: "failed" | "sent" | "simulated";
  reachoutExhausted?: number;
  /** Jobs that failed every attempt and wait for the owner. */
  deadJobs?: number;
}

function textResponse(body: string, status: number, headers?: Record<string, string>): Response {
  return new Response(body, { status, headers: { ...responseHeaders, ...headers } });
}

function digest(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

/** Accepts exact same-origin requests, plus browsers that mask Origin as "null" when Sec-Fetch-Site confirms same-origin. */
function isSameOriginPost(request: Request, origin: string): boolean {
  const supplied = request.headers.get("Origin");
  if (supplied === origin) return true;
  if ((supplied === null || supplied === "null") && request.headers.get("Sec-Fetch-Site") === "same-origin") {
    return true;
  }
  return false;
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
  source: RenewalSource & Partial<Pick<RegisterSource, "readRegister">> = createRegisterSource(config, config.statePath),
  directReachout: Reachout | undefined = createReachout(config),
  pushFetch?: Fetch,
  options?: { devReload?: boolean },
) {
  const inbox = new Inbox(config.statePath);
  const chat = new ChatLog(config.statePath);
  const auth = config.appPassword ? new AppAuth(config.statePath, config.appPassword) : undefined;
  const push = config.webPush ? new PushStore(config.statePath, config.webPush) : undefined;
  const devReload = config.mode === "local" && Boolean(options?.devReload);
  const bootId = randomUUID();
  const devClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const { judge, voice } = assistantProviders(config);
  const wakeToken = digest(config.wakeToken);
  const webhookSecret = config.telegram?.webhookSecret ? digest(config.telegram.webhookSecret) : undefined;
  const webPushReachout = push && !config.telegram && !(config.mode === "sprite" && config.slack)
    ? createWebPushReachout(push, pushFetch)
    : undefined;
  const destination = config.telegram ? digest(JSON.stringify(["telegram", config.telegram.chatId])).toString("hex")
    : config.mode === "sprite" && config.slack
      ? digest(JSON.stringify([config.slack.gatewayURL, config.slack.dmId])).toString("hex")
      : webPushReachout ? "web-push"
      : config.mode === "local" ? "local" : undefined;
  const state = openState(config.statePath);
  const queue = new JobQueue(state);
  const runs = new RunLog<AgentMessage, AgentOutcome>(state);
  const approvals = new Approvals(state);
  // YNAB takes approved changes only when its plan is named twice. Any other budget stays as it is, so Julius keeps them beside it.
  const ynab = config.mode === "sprite" ? config.ynab : undefined;
  const ynabWriter = config.changes && ynab?.writePlanId
    ? createYnabWriter({ ...ynab, writePlanId: ynab.writePlanId }) : undefined;
  const overlay: ChangeOverlay | undefined = config.changes && !ynabWriter ? new ChangeOverlay(state, source.sourceId, async () => (await readRegister()).budget) : undefined;
  const readRegister = async (): Promise<Register> => {
    const register = source.readRegister ? await source.readRegister() : { notices: await source.readUpcoming() };
    return overlay && register.budget ? { ...register, budget: overlay.project(register.budget) } : register;
  };
  const pinecone = config.mode === "sprite" && config.pinecone ? createPineconeIndex(config.pinecone) : undefined;
  const wakeFromChat = () => wakeOnce(allowedOrigin(server?.port ?? config.port));
  const writer = ynabWriter ?? overlay;
  const desk = writer && createDesk({
    approvals, queue, runs, inbox, personId, writer, readRegister,
    kick: () => { void worker.kick(); },
    async notify(_approval, result, late) {
      if (assistant) await assistant.tell(result);
      // The page already shows a prompt result. The lock screen gets no payee and no amount.
      else if (late && push?.count()) {
        await push.sendAll({
          title: "Julius Money", body: "Julius here. That change you approved is settled. Come see what happened to it.", url: "/", tag: "julius-check-in",
        }, pushFetch);
      }
    },
  });
  const agent = config.agent && createAgent({
    brain: createBrain(config.ollama && config.ollama.model !== config.agent.model ? [config.agent, config.ollama] : [config.agent]),
    runs, approvals, inbox, personId, judge, readRegister, today: config.today, wake: wakeFromChat, canChange: Boolean(desk),
  });
  const assistant = config.telegram && createAssistant({
    inbox, personId, telegram: config.telegram, judge, voice, readRegister, transcript: chat, agent, desk, wake: wakeFromChat,
  }, config.today);
  const worker = createWorker({
    queue,
    awake: config.mode === "sprite" ? createSpriteHold() : undefined,
    async handle({ kind, payload, attempts }) {
      // A model that stays down gets one quiet retry. Then the owner hears back without it.
      if (kind === telegramJob && assistant) return assistant.handle(payload as TelegramUpdate, attempts > 1);
      if (kind === applyJob && desk) return desk.apply(payload, attempts > 1);
      throw new Error("Nothing is set up to handle this job.");
    },
    async onDead({ kind, payload }) {
      if (kind === applyJob) await desk?.abandon(payload);
    },
  });
  /** Accepts a Telegram update once. The worker handles it after Telegram has its answer. */
  function acceptUpdate(update: TelegramUpdate): void {
    queue.enqueue(telegramJob, `telegram:${update.update_id}`, update);
    void worker.kick();
  }
  /**
   * What Julius did about a web message, or undefined when he only has to answer it.
   * Web chat holds its connection open, so the run happens inside the request.
   */
  async function actFromWeb(message: string, earlier: readonly { role: string; text: string }[]): Promise<string | undefined> {
    if (!agent) return;
    try {
      const outcome = await agent.run({
        eventId: `web:${randomUUID()}`, trigger: "web chat", message, lastTry: true,
        history: earlier.flatMap(({ role, text }) => role === "user" || role === "assistant" ? [{ role, content: text }] : []),
      });
      if (outcome.kind === "answer") return outcome.acted ? outcome.text : undefined;
      if (outcome.kind === "proposals") {
        const asked = outcome.approvalIds.map((id) => approvals.get(id)?.text).filter(Boolean);
        return [...asked, "Approve or deny it in the inbox."].join("\n\n");
      }
    } catch {
      console.error("Web chat run failed. Answering without it.");
    }
  }
  const reachout = directReachout ?? assistant?.deliver ?? webPushReachout;
  const allowedOrigin = (port: number) => config.mode === "sprite"
    ? config.origin
    : `http://127.0.0.1:${port}`;
  const pageOptions = { signedIn: Boolean(auth), pushEnabled: Boolean(push), devReload };
  const inboxOptions = () => ({
    ...pageOptions,
    activity: Boolean(agent || desk),
    changes: desk && { pending: approvals.pending(), recent: approvals.recent(8) },
  });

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
      const outboxDestination = destination === "web-push" && (!push || push.count() === 0)
        ? undefined
        : reachout ? destination : undefined;
      return inbox.publish((keptKeys) =>
        selectDueRenewalCheckIns(notices, { personId, sourceId: source.sourceId, today, windowDays: renewalWindowDays, keptKeys })
          .map((item) => ({ key: item.key, personId, text: renewalPromptText(item) })), personId, {
        sourceId: source.sourceId,
        month,
        prompts: budget && month ? await annotatePurchases(budget, budgetCheckIns(budget, today), pinecone) : [],
      }, outboxDestination);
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
    const deadJobs = queue.deadCount();
    return {
      created,
      reachout: failed ? "failed" : delivery,
      ...(reachoutExhausted ? { reachoutExhausted } : {}),
      ...(deadJobs ? { deadJobs } : {}),
    };
  }

  async function runWake(origin: string): Promise<Response> {
    // The heartbeat also finishes work an earlier pause or crash left behind.
    desk?.expire();
    void worker.resume();
    const result = await wakeOnce(origin);
    return result
      ? Response.json(result, { headers: responseHeaders })
      : textResponse("Renewal source unavailable. Try again.", 503);
  }

  function browserSession(request: Request): string {
    return chatSession(request.headers.get("Cookie")) ?? randomUUID();
  }

  function chatPage(
    session: string,
    origin: string,
    status: number,
    error?: string,
    draft?: string,
    requestUrl?: string,
    variant?: ChatVariant,
    actionPath = "/chat",
  ): Response {
    const requested = requestUrl ? new URL(requestUrl).searchParams.get("thread") : null;
    const active = requested && chat.isTelegram(requested) ? requested : session;
    const shared = {
      messages: chat.list(active),
      threads: chat.threadsFor(session),
      activeId: active,
      connection: connectionLabel(config.ollama, config.decision),
      draft,
      error,
      readOnly: active !== session,
      ...pageOptions,
    };
    const html = variant
      ? renderChatVariant({ ...shared, variant, actionPath })
      : renderChat(shared);
    return textResponse(html, status, {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": chatCookie(session, origin.startsWith("https://")),
    });
  }

  async function postChat(request: Request, origin: string, variant?: ChatVariant, actionPath = "/chat"): Promise<Response> {
    if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
    const session = browserSession(request);
    const parsed = await readChatPost(request);
    if ("error" in parsed) return chatPage(session, origin, 400, parsed.error, parsed.draft, undefined, variant, actionPath);

    const earlier = chat.list(session);
    chat.append(session, "user", parsed.message);
    let facts: string | undefined;
    let openCount = 0;
    try {
      const { budget } = await readRegister();
      const open = inbox.openCards(personId);
      openCount = open.length;
      if (budget) facts = chatFacts(budget, config.today(), open);
    } catch {
      console.error("Register source read failed.");
    }
    const reply = await actFromWeb(parsed.message, earlier) ?? await ownerReply({
      voice, judge, facts, openCount, question: parsed.message,
      history: earlier.map(({ role, text }) => ({ role, content: text })),
    });
    chat.append(session, "assistant", reply);
    return textResponse("", 303, {
      Location: `${actionPath}#end`,
      "Set-Cookie": chatCookie(session, origin.startsWith("https://")),
    });
  }

  async function receiveUpdate(request: Request): Promise<Response> {
    const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (!assistant || !webhookSecret || !supplied || !timingSafeEqual(digest(supplied), webhookSecret)) {
      return textResponse("Forbidden.", 403);
    }
    const update = await request.json().catch(() => undefined) as TelegramUpdate | undefined;
    if (!Number.isSafeInteger(update?.update_id)) return textResponse("Invalid update.", 400);
    acceptUpdate(update!);
    return textResponse("", 200);
  }

  function binaryResponse(body: Uint8Array, contentType: string): Response {
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        ...responseHeaders,
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=3600",
      },
    });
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
          return receiveUpdate(request);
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

        // Telegram needs a public Sprite URL; without App Login, keep the web inbox closed.
        if (webhookSecret && !auth) return textResponse("Not found.", 404);

        if (url.pathname === "/manifest.webmanifest") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(manifestJson(), 200, { "Content-Type": "application/manifest+json; charset=utf-8" });
        }

        if (url.pathname === "/sw.js") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(serviceWorkerJs, 200, {
            "Content-Type": "application/javascript; charset=utf-8",
            "Service-Worker-Allowed": "/",
          });
        }

        if (url.pathname === "/push-client.js") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(pushClientJs, 200, { "Content-Type": "application/javascript; charset=utf-8" });
        }

        if (url.pathname === "/chat-ui.js") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(chatUiJs, 200, { "Content-Type": "application/javascript; charset=utf-8" });
        }

        const rigMatch = url.pathname.match(/^\/rig\/(julius-face\.js|rig-core\.js|traced-base\.js|julius-face\.css)$/);
        if (rigMatch) {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          const asset = rigAsset(rigMatch[1] as RigAssetName);
          return textResponse(asset.body, 200, { "Content-Type": asset.contentType });
        }

        if (devReload && url.pathname === "/dev-reload.js") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(devReloadJs, 200, { "Content-Type": "application/javascript; charset=utf-8" });
        }

        if (devReload && url.pathname === "/dev/reload") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          listener.timeout(request, 0);
          const encoder = new TextEncoder();
          let activeController: ReadableStreamDefaultController<Uint8Array> | undefined;
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              activeController = controller;
              devClients.add(controller);
              controller.enqueue(encoder.encode(`retry: 400\ndata: ${bootId}\n\n`));
              request.signal.addEventListener("abort", () => {
                devClients.delete(controller);
                try { controller.close(); } catch {}
              }, { once: true });
            },
            cancel() {
              if (activeController) devClients.delete(activeController);
            },
          });
          return new Response(stream, {
            status: 200,
            headers: {
              ...responseHeaders,
              "Content-Type": "text/event-stream; charset=utf-8",
              Connection: "keep-alive",
            },
          });
        }

        if (url.pathname === "/icon.png") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return binaryResponse(brandAsset("icon"), "image/png");
        }

        if (url.pathname === "/favicon.png") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return binaryResponse(brandAsset("favicon"), "image/png");
        }

        if (url.pathname === "/login") {
          if (!auth) {
            if (request.method !== "GET") return textResponse("Not found.", 404);
            return textResponse("", 303, { Location: "/" });
          }
          if (request.method === "GET") {
            const next = safeNextPath(url.searchParams.get("next"), "/chat");
            if (auth.isAuthenticated(request)) return textResponse("", 303, { Location: next });
            return textResponse(renderLogin({ next, devReload }), 200, { "Content-Type": "text/html; charset=utf-8" });
          }
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          const parsed = await readLoginPost(request);
          if ("error" in parsed) {
            return textResponse(renderLogin({ next: parsed.next, error: parsed.error, devReload }), 400, {
              "Content-Type": "text/html; charset=utf-8",
            });
          }
          const verdict = auth.verifyPassword(parsed.password);
          if (verdict === "locked") {
            return textResponse(renderLogin({
              next: parsed.next,
              error: "Too many failed attempts. Wait a few minutes and try again.",
              devReload,
            }), 429, { "Content-Type": "text/html; charset=utf-8" });
          }
          if (verdict === "invalid") {
            return textResponse(renderLogin({
              next: parsed.next,
              error: "That password did not match.",
              devReload,
            }), 401, { "Content-Type": "text/html; charset=utf-8" });
          }
          return textResponse("", 303, {
            Location: parsed.next,
            "Set-Cookie": auth.issueCookie(origin.startsWith("https://")),
          });
        }

        if (auth && !auth.isAuthenticated(request)) {
          if (url.pathname.startsWith("/push/")) {
            return Response.json({ error: "Sign in required." }, { status: 401, headers: responseHeaders });
          }
          if (request.method === "GET") {
            const next = encodeURIComponent(safeNextPath(url.pathname + url.search, "/chat"));
            return textResponse("", 303, { Location: `/login?next=${next}` });
          }
          return textResponse("Sign in required.", 401);
        }

        if (url.pathname === "/logout") {
          if (!auth) return textResponse("Not found.", 404);
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          return textResponse("", 303, {
            Location: "/login",
            "Set-Cookie": auth.clearCookie(origin.startsWith("https://")),
          });
        }

        if (url.pathname === "/push/config") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return Response.json({
            enabled: Boolean(push),
            publicKey: push?.keys.publicKey ?? null,
            subscriptionCount: push?.count() ?? 0,
          }, { headers: responseHeaders });
        }

        if (url.pathname === "/push/subscribe") {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          if (!push) return Response.json({ error: "Web Push is not enabled." }, { status: 404, headers: responseHeaders });
          const raw = await request.json().catch(() => undefined);
          const subscription = validatePushSubscription(raw, {
            allowLoopback: Boolean(pushFetch) || config.mode === "local",
          });
          if (!subscription) {
            return Response.json({ error: "Invalid push subscription." }, { status: 400, headers: responseHeaders });
          }
          push.save(subscription);
          return Response.json({ ok: true, subscriptionCount: push.count() }, { headers: responseHeaders });
        }

        if (url.pathname === "/push/unsubscribe") {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          if (!push) return Response.json({ error: "Web Push is not enabled." }, { status: 404, headers: responseHeaders });
          const raw = await request.json().catch(() => undefined) as { endpoint?: unknown } | undefined;
          if (typeof raw?.endpoint !== "string" || !raw.endpoint) {
            return Response.json({ error: "Provide an endpoint to unsubscribe." }, { status: 400, headers: responseHeaders });
          }
          push.remove(raw.endpoint);
          return Response.json({ ok: true, subscriptionCount: push.count() }, { headers: responseHeaders });
        }

        if (url.pathname === "/push/test") {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          if (!push) return Response.json({ error: "Web Push is not enabled." }, { status: 404, headers: responseHeaders });
          const result = await push.sendAll({
            title: "Julius Money",
            body: "Push alerts are live. Tap to open chat.",
            url: "/chat",
            tag: "julius-test",
          }, pushFetch);
          return Response.json({ ok: true, ...result }, { headers: responseHeaders });
        }

        if (url.pathname === "/") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(renderInbox(inbox.list(personId), inbox.listBudget(personId), undefined, inboxOptions()), 200, {
            "Content-Type": "text/html; charset=utf-8",
          });
        }

        if (url.pathname === "/chat") {
          if (request.method === "GET") return chatPage(browserSession(request), origin, 200, undefined, undefined, request.url);
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
          listener.timeout(request, 120);
          return postChat(request, origin);
        }

        const chatVariantMatch = url.pathname.match(/^\/chat-?([123])$/);
        if (chatVariantMatch) {
          const variant = Number(chatVariantMatch[1]) as ChatVariant;
          const canonicalPath = `/chat-${variant}`;
          if (request.method === "GET") {
            return chatPage(browserSession(request), origin, 200, undefined, undefined, request.url, variant, canonicalPath);
          }
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
          listener.timeout(request, 120);
          return postChat(request, origin, variant, canonicalPath);
        }

        const budgetReply = url.pathname.match(/^\/budget\/([a-f\d-]{36})$/);
        if (budgetReply) {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          const decision = await readBudgetReply(request);
          if (!decision) {
            return textResponse(renderInbox(inbox.list(personId), inbox.listBudget(personId), budgetReply[1], inboxOptions()), 400, {
              "Content-Type": "text/html; charset=utf-8",
            });
          }
          const card = inbox.card(personId, budgetReply[1]!);
          // The owner typed this category, so it is their decision. A name the budget lacks stays a suggestion.
          if (desk && card?.open && decision.action === "answer" && decision.category) {
            await desk.file(card.id, decision.category, "web").catch(() => { console.error("Register source read failed."); });
          }
          if (!inbox.answerBudget(personId, budgetReply[1], decision)) {
            return textResponse("Check-in not found.", 404);
          }
          return textResponse("", 303, { Location: "/#check-in-" + budgetReply[1] });
        }

        if (url.pathname === "/activity") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(renderActivity({
            runs: runs.recent().map((run) => ({ ...run, steps: runs.steps(run.id) })),
            dead: queue.dead(),
          }), 200, { "Content-Type": "text/html; charset=utf-8" });
        }

        const retry = url.pathname.match(/^\/activity\/retry\/(\d{1,15})$/);
        if (retry) {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          if (!queue.revive(Number(retry[1]))) return textResponse("Job not found.", 404);
          void worker.kick();
          return textResponse("", 303, { Location: "/activity" });
        }

        const approval = url.pathname.match(/^\/approvals\/([a-f\d-]{36})$/);
        if (approval) {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          const decision = new URLSearchParams(await request.text()).get("decision");
          if (decision !== "approve" && decision !== "deny") return textResponse("Choose approve or deny.", 400);
          if (!desk?.get(approval[1]!)) return textResponse("Approval not found.", 404);
          // A second press on a settled question changes nothing. The page shows what happened.
          desk.decide(approval[1]!, decision === "approve", "web");
          await worker.kick();
          return textResponse("", 303, { Location: `/#approval-${approval[1]}` });
        }

        const reply = url.pathname.match(/^\/keep\/([a-f\d-]{36})$/);
        if (reply) {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);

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
    push?.close();
    chat.close();
    inbox.close();
    state.close();
    throw error;
  }

  const running = server;
  const stopPolling = assistant && !webhookSecret
    ? pollUpdates(assistant.telegram, async (update) => acceptUpdate(update))
    : undefined;
  void worker.resume(true);

  return {
    origin: allowedOrigin(running.port ?? config.port),
    async close() {
      for (const controller of devClients) {
        try { controller.close(); } catch {}
      }
      devClients.clear();
      await running.stop(true);
      await stopPolling?.();
      await worker.stop();
      await assistant?.idle();
      await Promise.allSettled(activeWakes);
      push?.close();
      chat.close();
      inbox.close();
      state.close();
    },
    /** Waits until no queued job is due. */
    idle: () => worker.kick(),
  };
}

const defaultPort = 8080;
const localPortAttempts = 10;

export function isPortInUse(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && error.code === "EADDRINUSE") return true;
  return /port \d+ in use/i.test(error.message);
}

/** Bind `start` on PORT. When PORT is unset, try 8080 through 8089. An explicit PORT is never moved. */
export function startOnOpenPort<T>(
  env: Record<string, string | undefined>,
  start: (env: Record<string, string | undefined>) => T,
): T {
  const attempts = env.PORT === undefined ? localPortAttempts : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const port = env.PORT ?? String(defaultPort + attempt);
    try {
      return start({ ...env, PORT: port });
    } catch (error) {
      if (!isPortInUse(error)) throw error;
    }
  }
  throw new Error(env.PORT === undefined
    ? `Ports ${defaultPort}-${defaultPort + localPortAttempts - 1} are in use. Set PORT to an open port.`
    : `Port ${env.PORT} is in use. Set PORT to an open port.`);
}

/**
 * Starts the server from env. In local mode without an explicit PORT, catches
 * port-in-use errors and tries the next open port through 8089.
 */
export function startServerFromEnv(
  env: Record<string, string | undefined>,
  options?: { startPort?: number; attempts?: number; devReload?: boolean },
) {
  const baseConfig = readConfig(env);
  const explicitPort = env.PORT !== undefined && env.PORT.trim() !== "";
  const startPort = options?.startPort ?? (explicitPort ? baseConfig.port : defaultPort);
  const attempts = baseConfig.mode === "local" && !explicitPort
    ? (options?.attempts ?? localPortAttempts)
    : 1;
  const devReload = options?.devReload ?? (env.JULIUS_DEV_RELOAD === "1");

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const port = startPort + attempt;
    try {
      return {
        app: startServer({ ...baseConfig, port }, undefined, undefined, undefined, { devReload }),
        config: { ...baseConfig, port },
        fallbackFrom: attempt > 0 ? startPort : undefined,
      };
    } catch (error) {
      if (!isPortInUse(error)) throw error;
    }
  }

  throw new Error(attempts > 1
    ? `Ports ${startPort}-${startPort + attempts - 1} are in use. Set PORT to an open port.`
    : `Port ${startPort} is in use. Set PORT to an open port.`);
}

/** In local dev without explicit models, auto-connect to local Ollama brain (Qwen 27B) and decision (Clef). */
export async function resolveLocalOllamaEnv(
  env: Record<string, string | undefined>,
  fetchImpl: Fetch = globalThis.fetch,
): Promise<Record<string, string | undefined>> {
  const mode = env.APP_MODE ?? "local";
  const ollamaMode = env.OLLAMA_MODE?.trim() || "local";
  if (mode !== "local" || ollamaMode === "off") return env;

  const needsChat = !env.OLLAMA_MODEL?.trim() && ollamaMode === "local";
  const needsDecision = !env.DECISION_PROVIDER?.trim();
  if (!needsChat && !needsDecision) return env;

  const discovered = await discoverLocalModels(localOllamaURL(env), fetchImpl);
  const next = { ...env };
  if (needsChat && discovered.chat) {
    next.OLLAMA_MODEL = discovered.chat.model;
  }
  if (needsDecision && discovered.decision) {
    next.DECISION_PROVIDER = "ollama-local";
    next.DECISION_MODEL = discovered.decision.model;
  }
  return next;
}

if (import.meta.main) {
  try {
    const env = await resolveLocalOllamaEnv(process.env);
    const { app, config, fallbackFrom } = startServerFromEnv(env);
    const devReload = config.mode === "local" && env.JULIUS_DEV_RELOAD === "1";
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      void app.close().finally(() => process.exit(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    if (fallbackFrom !== undefined) {
      console.log(`Port ${fallbackFrom} is in use; using ${config.port}.`);
    }
    const autoParts: string[] = [];
    if (config.ollama && !process.env.OLLAMA_MODEL?.trim()) autoParts.push(`brain: ${config.ollama.model}`);
    if (config.decision && !process.env.DECISION_PROVIDER?.trim()) {
      autoParts.push(`decision: ${config.decision.model}`);
    }
    if (autoParts.length) {
      console.log(`Connected to local Ollama (${autoParts.join(", ")}).`);
    }
    console.log(`Julius inbox ready at ${app.origin}${devReload ? " (hot reload on)" : ""}`);
  } catch (error) {
    // Configuration messages name fields only. Avoid printing stack traces.
    console.error(error instanceof Error ? error.message : "Could not start the renewal inbox.");
    process.exitCode = 1;
  }
}
