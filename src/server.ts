import type { RenewalSource } from "@julius-money/adapters";
import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { renderActivity } from "./activity-page";
import { createAgent, type AgentOutcome } from "./agent";
import { Approvals } from "./approvals";
import { assignableNames, assistantProviders, chatFacts, createAssistant, rankCategories } from "./assistant";
import { CatchUp, createCatchUpSource } from "./catch-up";
import { createDemoData } from "./demo-data";
import { postDemoData, renderDemoData } from "./demo-data-page";
import { postCatchUp, renderCatchUp, renderCatchUpDown } from "./catch-up-page";
import { AppAuth, readLoginPost, renderLogin, safeNextPath, signInVisitor } from "./auth";
import { createRegisterSource, type Register, type RegisterSource } from "./box";
import { createBrain, type AgentMessage } from "./brain";
import { answerInInbox, ChangeOverlay, createYnabWriter } from "./changes";
import {
  ChatLog, chatCookie, chatSession, connectionLabel, readChatPost, renderChat,
} from "./chat";
import { checkInNotice, ownerReply, suggestNotice, type ChatReply } from "./chat-reply";
import { localOllamaURL, readConfig, type Config } from "./config";
import { effortCookie, effortTiers, pickEffort } from "./effort";
import { applyJob, createDesk } from "./desk";
import type { Fetch } from "./http";
import { Inbox, needsCategory, type BudgetReply, type CardNote } from "./inbox";
import { createVoice, discoverLocalModels } from "./ollama";
import { renderInbox } from "./inbox-page";
import { inboxUiJs } from "./inbox-ui";
import { createWebPushReachout, pingCatchUp, PushStore, validatePushSubscription } from "./push";
import {
  brandAsset, chatUiJs, devReloadJs, manifestJson, pushClientJs, rigAsset, serviceWorkerJs,
  type RigAssetName,
} from "./pwa";
import { createReachout, type Reachout } from "./reachout";
import { renewalPromptText, renewalWindowDays } from "./renewal-copy";
import { createPineconeIndex } from "./pinecone";
import { isAwake, momentsDue, OutreachLog, type Clock, type MomentKind } from "./outreach";
import { createWorker, JobQueue } from "./queue";
import { RunLog } from "./runs";
import { annotatePurchases } from "./similar";
import { createSpriteHold } from "./sprite-hold";
import { openState } from "./state";
import type { StudioDemo } from "./studio";
import { pollUpdates, type TelegramUpdate } from "./telegram";

const personId = "owner";
const maxSuggestions = 20;
const suggestionWaitMs = 20_000;
const visitorSuggestionWaitMs = 2_500;
const telegramJob = "telegram";

const responseHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; manifest-src 'self'; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

interface WakeResult {
  created: number;
  /** "held" waits for a better hour. The batch is saved. */
  reachout?: "failed" | "held" | "sent" | "simulated";
  reachoutExhausted?: number;
  /** Why Julius spoke first on this wake, when it was not a new check-in. */
  outreach?: MomentKind | "catch-up";
  /** Jobs that failed every attempt and wait for the owner. */
  deadJobs?: number;
}

/** Why a visitor's question was turned away. Only a web demo copy reads it, from the server in front of it. */
export const chatRefusedHeader = "X-Demo-Chat-Refused";

export interface ServerOptions {
  devReload?: boolean;
  /** Set on one visitor's copy of the app at /web. */
  demo?: StudioDemo;
  /** Shared by every visitor's copy, so the same charge is ranked once. */
  providers?: ReturnType<typeof assistantProviders>;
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
  options?: ServerOptions,
) {
  const inbox = new Inbox(config.statePath);
  const chat = new ChatLog(config.statePath);
  const auth = config.appPassword ? new AppAuth(config.statePath, config.appPassword) : undefined;
  const push = config.webPush ? new PushStore(config.statePath, config.webPush) : undefined;
  const catchUp = config.catchUp
    ? new CatchUp(config.statePath, createCatchUpSource(config.catchUp, config.statePath), config.today)
    : undefined;
  const demoData = config.catchUp && createDemoData(config.catchUp, config.statePath, config.today);
  const outreach = new OutreachLog(config.statePath);
  const devReload = config.mode === "local" && Boolean(options?.devReload);
  const bootId = randomUUID();
  const devClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const { judge, voice } = options?.providers ?? assistantProviders(config);
  const demo = options?.demo;
  // A visitor gets the configured model. The stronger ones can think for minutes on the host's account.
  const efforts = demo ? [] : effortTiers(config.ollama);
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
      if (kind === applyJob && desk) {
        await desk.apply(payload, attempts > 1);
        // A change can settle another check-in, such as an overage it covered. The change itself already stands.
        await refreshCheckIns().catch(() => { console.error("Check-ins were not refreshed after a change."); });
        return;
      }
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
  async function actFromWeb(message: string, earlier: readonly { role: string; text: string }[], context?: string): Promise<string | undefined> {
    if (!agent) return;
    try {
      const outcome = await agent.run({
        eventId: `web:${randomUUID()}`, trigger: "web chat", message, context, lastTry: true,
        history: earlier.flatMap(({ role, text }) => role === "user" || role === "assistant" ? [{ role, content: text }] : []),
      });
      if (outcome.kind === "answer") return outcome.acted ? outcome.text : undefined;
      if (outcome.kind === "proposals") {
        const asked = outcome.approvalIds.map((id) => approvals.get(id)?.text).filter(Boolean);
        return [...asked, answerInInbox].join("\n\n");
      }
    } catch {
      console.error("Web chat run failed. Answering without it.");
    }
  }
  const reachout = directReachout ?? assistant?.deliver ?? webPushReachout;
  const allowedOrigin = (port: number) => config.mode === "sprite"
    ? config.origin
    : `http://127.0.0.1:${port}`;
  const pageOptions = { signedIn: Boolean(auth), pushEnabled: Boolean(push), devReload, catchUp: Boolean(catchUp), demo };

  /** When the schedule last woke Julius, for the inbox. A local run that no schedule wakes says nothing. */
  const lastCheck = () => {
    const last = outreach.lastBeat();
    return last || config.mode === "sprite" ? { last, today: config.today(), pinned: config.pinned } : undefined;
  };

  /** Once catch-up has started on the same plan, it asks about categories and the inbox does not. */
  function flagged(prompts: ReturnType<typeof budgetCheckIns>) {
    if (config.mode !== "sprite" || !config.ynab || catchUp?.started === undefined) return prompts;
    return prompts.filter(({ kind }) => kind !== "uncategorized" && kind !== "stale");
  }

  /** What the sidebar and settings need on every page. */
  const shellOptions = () => ({
    ...pageOptions,
    pending: inbox.openCards(personId).length,
    connection: connectionLabel(config.ollama, config.decision),
    ownerName: config.ownerName,
  });

  /** Without a clock the owner asked for the alert, so any hour will do. */
  async function pingForCatchUp(clock?: Clock): Promise<boolean> {
    if (!catchUp || !push || push.count() === 0 || (clock && !isAwake(clock))) return false;
    try {
      const claim = await catchUp.claimPing();
      if (!claim) return false;
      if (await pingCatchUp(push, inbox.openCards(personId).length, pushFetch)) {
        if (clock) outreach.record("catch-up", clock);
        return true;
      }
      catchUp.releasePing(claim);
    } catch {
      console.error("Catch-up ping failed. The question is still open.");
    }
    return false;
  }

  // The budget adapter's own category list, from the latest read.
  let categoryNames: string[] = [];

  /** Ranks the budget's categories for each open charge that has none. Telegram prepares its own cards. */
  async function suggestCategories(): Promise<void> {
    if (assistant || categoryNames.length < 2) return;
    const names = categoryNames;
    const waiting = inbox.openCards(personId).filter((card) => {
      if (!needsCategory.has(card.kind)) return false;
      const note = inbox.note(card);
      const sameList = note?.categories.length === names.length && names.every((name) => note.categories.includes(name));
      return !sameList || Boolean(judge && !note?.ranked);
    }).slice(0, maxSuggestions);
    await Promise.all(waiting.map(async (card) => {
      inbox.saveNote(card, { spoken: null, ...await rankCategories(card.text, names, { judge, voice }) });
    }));
  }

  function inboxPage(status: number, replyErrorId?: string): Response {
    const notes = new Map<string, CardNote>();
    for (const card of inbox.openCards(personId)) {
      const note = inbox.note(card);
      if (note) notes.set(card.id, note);
    }
    return textResponse(renderInbox(inbox.list(personId), inbox.listBudget(personId), replyErrorId, {
      ...shellOptions(), notes, checked: lastCheck(), activity: Boolean(agent || desk),
      changes: desk && { pending: approvals.pending(), recent: approvals.recent(8) },
    }), status, {
      "Content-Type": "text/html; charset=utf-8",
    });
  }

  /** Says the most urgent thing Julius has reason to say first, if this is a decent time for it. */
  async function speakFirst({ notices, budget }: Register, clock: Clock): Promise<MomentKind | undefined> {
    if (!push || push.count() === 0) return;
    const keys = new Map(inbox.openRenewals(personId).map(({ id, key }) => [id, key]));
    const open = inbox.openCards(personId).map(({ id, text }) => ({ id, text, key: keys.get(id) }));
    for (const moment of momentsDue(clock, { notices, budget, open, personId, sourceId: source.sourceId }, outreach)) {
      const id = outreach.claim(moment, clock);
      if (!id) continue;
      const { delivered } = await push.sendAll({
        title: "Julius Money", body: moment.line, url: moment.url ?? `/chat?from=${id}`, tag: "julius-check-in",
      }, pushFetch);
      if (delivered) return moment.kind;
      outreach.release(id);
      console.error("Outreach failed. Julius will try again on the next wake.");
      return;
    }
  }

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
      categoryNames = assignableNames(budget);
      const outboxDestination = destination === "web-push" && (!push || push.count() === 0)
        ? undefined
        : reachout ? destination : undefined;
      const batch = await budgetBatch(budget);
      const published = inbox.publish((keptKeys) =>
        selectDueRenewalCheckIns(notices, { personId, sourceId: source.sourceId, today, windowDays: renewalWindowDays, keptKeys })
          .map((item) => ({ key: item.key, personId, text: renewalPromptText(item) })), personId, batch, outboxDestination);
      return { ...published, register };
    });
    wakeTail = wake.then(() => {}, () => {});
    return wake;
  }

  /** What the budget flags today. A budget from another month flags nothing. */
  async function budgetBatch(budget: Register["budget"]) {
    const today = config.today();
    const month = budget?.month === today.slice(0, 7) ? budget.month : null;
    return {
      sourceId: source.sourceId,
      month,
      prompts: budget && month ? await annotatePurchases(budget, flagged(budgetCheckIns(budget, today)), pinecone) : [],
    };
  }

  /** Settles check-ins that an approved change answered, such as an overage it covered. */
  function refreshCheckIns(): Promise<void> {
    const refresh = wakeTail.then(async () => inbox.refreshBudget(personId, await budgetBatch((await readRegister()).budget)));
    wakeTail = refresh.catch(() => {});
    return refresh;
  }

  /** With a clock, this is the schedule's wake, and phone alerts wait for a decent hour. */
  async function wakeOnce(origin: string, clock?: Clock): Promise<WakeResult | undefined> {
    // Read before anything is sent, so one wake's alerts do not hold each other back.
    const open = !clock || outreach.isOpen(clock);
    const result = await checkRegister();
    if (!result) return;

    const { register, ...published } = result;
    const delivery = await deliver(published, origin, clock, open);
    if (!clock || delivery.reachout === "failed") return delivery;
    const spoke = delivery.reachout === "sent" && destination === "web-push" ? undefined : await speakFirst(register, clock);
    if (spoke) return { ...delivery, outreach: spoke };
    return open && await pingForCatchUp(clock) ? { ...delivery, outreach: "catch-up" } : delivery;
  }

  async function deliver(
    { created, dueRenewalKeys, pendingReachouts }: ReturnType<Inbox["publish"]>, origin: string, clock: Clock | undefined, open: boolean,
  ): Promise<WakeResult> {
    if (!reachout || !destination) return { created };
    if (destination === "web-push" && clock) return deliverPush(created, dueRenewalKeys, pendingReachouts, origin, clock, open);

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

  /** Phone alerts: saved batches go out together as one line. */
  async function deliverPush(
    created: number, dueRenewalKeys: string[], pending: string[], origin: string, clock: Clock, open: boolean,
  ): Promise<WakeResult> {
    if (!open) return pending.length ? { created, reachout: "held" } : { created };
    const claims = pending.flatMap((id) => {
      const claim = inbox.claimReachout(id, personId, dueRenewalKeys);
      return claim ? [{ id, ...claim }] : [];
    });
    const cards = [...new Set(claims.flatMap((claim) => claim.cards))];
    let delivered = false;
    if (cards.length) {
      try {
        await reachout!(cards.length, origin, cards);
        delivered = true;
        outreach.record("check-ins", clock, cards);
      } catch {
        console.error("Check-in reachout failed. Check-ins are saved in the inbox.");
      }
    }
    for (const { id, attempt } of claims) inbox.settleReachout(id, attempt, delivered);
    const reachoutExhausted = inbox.exhaustedReachouts(destination!);
    return {
      created,
      ...(cards.length ? { reachout: delivered ? "sent" as const : "failed" as const } : {}),
      ...(reachoutExhausted ? { reachoutExhausted } : {}),
    };
  }

  async function runWake(origin: string): Promise<Response> {
    // The heartbeat also finishes work an earlier pause or crash left behind.
    desk?.expire();
    void worker.resume();
    const clock = { today: config.today(), hour: config.hour(), pinned: config.pinned };
    outreach.beat(clock);
    const result = await wakeOnce(origin, clock);
    // Suggestions come after the alert. A slow model must not hold up the scheduler, so the rest finishes on its own.
    const suggestions = suggestCategories().catch(() => { console.error("Category suggestions failed. The inbox lists categories unranked."); });
    activeWakes.add(suggestions);
    void suggestions.finally(() => activeWakes.delete(suggestions));
    let timer: Timer | undefined;
    await Promise.race([suggestions, new Promise<void>((resolve) => {
      timer = setTimeout(resolve, demo ? visitorSuggestionWaitMs : suggestionWaitMs);
    })]);
    clearTimeout(timer);
    return result
      ? Response.json(result, { headers: responseHeaders })
      : textResponse("Renewal source unavailable. Try again.", 503);
  }

  function browserSession(request: Request): string {
    return chatSession(request.headers.get("Cookie")) ?? randomUUID();
  }

  function resolveActiveThread(session: string, requestUrl?: string): { threadId: string; readOnly: boolean; explicitWeb: boolean } {
    const requested = requestUrl ? new URL(requestUrl).searchParams.get("thread") : null;
    if (requested && chat.isTelegram(requested)) {
      return { threadId: requested, readOnly: true, explicitWeb: false };
    }
    if (requested && chat.isWebThreadOf(requested, session)) {
      return { threadId: requested, readOnly: false, explicitWeb: requested !== session };
    }
    const latest = chat.latestWebThread(session);
    return { threadId: latest, readOnly: false, explicitWeb: latest !== session };
  }

  function chatPage(
    session: string,
    origin: string,
    status: number,
    error?: string,
    draft?: string,
    requestUrl?: string,
    effort?: string,
  ): Response {
    const { threadId, readOnly, explicitWeb } = resolveActiveThread(session, requestUrl);
    const formAction = explicitWeb ? `/chat?thread=${threadId}` : "/chat";
    return textResponse(renderChat({
      messages: chat.list(threadId),
      threads: chat.threadsFor(session),
      activeId: threadId,
      defaultSessionId: session,
      efforts,
      effort: pickEffort(efforts, effort),
      draft,
      error,
      readOnly,
      formAction,
      changes: Boolean(desk),
      ...shellOptions(),
    }), status, {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": chatCookie(session, origin.startsWith("https://")),
    });
  }

  async function postChat(request: Request, origin: string): Promise<Response> {
    if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
    const session = browserSession(request);
    const parsed = await readChatPost(request);
    if ("error" in parsed) return chatPage(session, origin, 400, parsed.error, parsed.draft, request.url, effortCookie(request.headers.get("Cookie")));
    const refused = demo && request.headers.get(chatRefusedHeader);
    if (refused) return chatPage(session, origin, 429, refused, parsed.message, request.url);

    const requested = new URL(request.url).searchParams.get("thread");
    const targetThread = requested && chat.isWebThreadOf(requested, session)
      ? requested
      : chat.latestWebThread(session);

    const earlier = chat.list(targetThread);
    chat.append(targetThread, "user", parsed.message, session);
    let facts: string | undefined;
    let registerFailed = false;
    let names: string[] = [];
    const open = inbox.openCards(personId);
    try {
      const { budget } = await readRegister();
      names = assignableNames(budget);
      if (budget) facts = chatFacts(budget, config.today(), open);
    } catch {
      registerFailed = true;
      console.error("Register source read failed.");
    }
    // What the owner says about a charge can settle its category, so the decision model reads it too.
    const cardId = chat.cardOf(targetThread);
    const card = cardId ? inbox.card(personId, cardId) : undefined;
    const ranking = card?.open && needsCategory.has(card.kind) && judge
      ? rankCategories(card.text, names, { judge, voice }, parsed.message) : undefined;
    const ollama = efforts[pickEffort(efforts, parsed.effort)]?.ollama ?? config.ollama;
    // A thread about an uncategorized charge already ends in a category to approve.
    const acted = card?.open && needsCategory.has(card.kind) ? undefined
      : await actFromWeb(parsed.message, earlier, card?.open ? card.text : undefined);
    const replies: ChatReply[] = acted ? [{ role: "assistant", text: acted }] : await ownerReply({
      voice: ollama && createVoice(ollama, undefined, config.ownerName), ollama, facts, registerFailed, sprite: config.mode === "sprite", visitor: Boolean(demo?.hosted), question: parsed.message,
      open: open.length,
      // A model that reads its own error messages, or a question code wrote, starts repeating them.
      history: earlier.flatMap(({ role, text }) =>
        role === "notice" || (role === "assistant" && text.endsWith(answerInInbox)) ? [] : [{ role, content: text }]),
    });
    const ranked = await ranking;
    if (card && ranked?.suggested) {
      inbox.saveNote(card, { spoken: inbox.note(card)?.spoken ?? null, ...ranked });
      const offer = suggestNotice(card.id, ranked.suggested);
      // Offered once per category. The button stays in the thread.
      if (!earlier.some(({ role, text }) => role === offer.role && text === offer.text)) replies.push(offer);
    }
    for (const { role, text } of replies) chat.append(targetThread, role, text, session);
    const location = targetThread === session ? "/chat#end" : `/chat?thread=${targetThread}#end`;
    return textResponse("", 303, {
      Location: location,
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

        if (url.pathname === "/inbox-ui.js") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return textResponse(inboxUiJs, 200, { "Content-Type": "application/javascript; charset=utf-8" });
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
            return textResponse(renderLogin({ next, devReload, ownerName: config.ownerName }), 200, { "Content-Type": "text/html; charset=utf-8" });
          }
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          const parsed = await readLoginPost(request);
          if ("error" in parsed) {
            return textResponse(renderLogin({ next: parsed.next, error: parsed.error, devReload, ownerName: config.ownerName }), 400, {
              "Content-Type": "text/html; charset=utf-8",
            });
          }
          const verdict = auth.verifyPassword(parsed.password, signInVisitor(request, config.mode === "sprite"));
          if (verdict === "locked") {
            return textResponse(renderLogin({
              next: parsed.next,
              error: "Too many failed attempts. Wait a few minutes and try again.",
              devReload,
              ownerName: config.ownerName,
            }), 429, { "Content-Type": "text/html; charset=utf-8" });
          }
          if (verdict === "invalid") {
            return textResponse(renderLogin({
              next: parsed.next,
              error: "That password did not match.",
              devReload,
              ownerName: config.ownerName,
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

        if (url.pathname === "/demo-data" && catchUp && demoData) {
          const context = { demo: demoData, catchUp, ping: () => pingForCatchUp() };
          // Filling a plan is several YNAB requests in a row.
          listener.timeout(request, 120);
          if (request.method === "POST") {
            if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
            const done = await postDemoData(context, request);
            return textResponse("", 303, { Location: `/demo-data?done=${done}` });
          }
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
          return textResponse(await renderDemoData(context, url.searchParams.get("done"), shellOptions()), 200, {
            "Content-Type": "text/html; charset=utf-8",
          });
        }

        if (url.pathname === "/catch-up" && catchUp) {
          const html = { "Content-Type": "text/html; charset=utf-8" };
          if (request.method === "POST") {
            if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
            listener.timeout(request, 60);
            try {
              const status = await postCatchUp(catchUp, request);
              if (status !== 303) return textResponse("Invalid reply.", status);
            } catch {
              return textResponse(renderCatchUpDown(shellOptions()), 503, html);
            }
            return textResponse("", 303, { Location: "/catch-up" });
          }
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
          listener.timeout(request, 60);
          try {
            return textResponse(renderCatchUp(await catchUp.view(), shellOptions()), 200, html);
          } catch {
            console.error("YNAB read failed.");
            return textResponse(renderCatchUpDown(shellOptions()), 503, html);
          }
        }

        if (url.pathname === "/") {
          if (request.method !== "GET") return textResponse("Method not allowed.", 405, { Allow: "GET" });
          return inboxPage(200);
        }

        const about = url.pathname.match(/^\/chat\/about\/([a-f\d-]{36})$/);
        if (about) {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          const card = inbox.card(personId, about[1]!);
          if (!card) return textResponse("Check-in not found.", 404);
          const session = browserSession(request);
          const suggested = inbox.note(card)?.suggested;
          const threadId = chat.openCard(card.id, session,
            suggested ? `${card.text}\n\nI would file it under ${suggested}.` : card.text, checkInNotice(card.id).text);
          return textResponse("", 303, {
            Location: `/chat?thread=${threadId}#end`,
            "Set-Cookie": chatCookie(session, origin.startsWith("https://")),
          });
        }

        if (url.pathname === "/chat/new") {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          const session = browserSession(request);
          const threadId = chat.createWebThread(session);
          return textResponse("", 303, {
            Location: `/chat?thread=${threadId}`,
            "Set-Cookie": chatCookie(session, origin.startsWith("https://")),
          });
        }

        if (url.pathname === "/chat") {
          const said = request.method === "GET" ? outreach.get(url.searchParams.get("from") ?? "") : undefined;
          if (said?.message) {
            const session = browserSession(request);
            return textResponse("", 303, {
              Location: `/chat?thread=${chat.openOutreach(session, said.id, said.message)}#end`,
              "Set-Cookie": chatCookie(session, origin.startsWith("https://")),
            });
          }
          if (request.method === "GET") {
            return chatPage(browserSession(request), origin, 200, undefined, undefined, request.url, effortCookie(request.headers.get("Cookie")));
          }
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
          // Longer than the slowest effort may take.
          listener.timeout(request, 240);
          return postChat(request, origin);
        }

        const budgetReply = url.pathname.match(/^\/budget\/([a-f\d-]{36})$/);
        if (budgetReply) {
          if (request.method !== "POST") return textResponse("Method not allowed.", 405, { Allow: "POST" });
          if (!isSameOriginPost(request, origin)) return textResponse("Forbidden.", 403);
          const decision = await readBudgetReply(request);
          if (!decision) {
            return inboxPage(400, budgetReply[1]);
          }
          const card = inbox.card(personId, budgetReply[1]!);
          // The answer is kept first, because filing the purchase closes a check-in nobody answered.
          if (!inbox.answerBudget(personId, budgetReply[1], decision)) {
            return textResponse("Check-in not found.", 404);
          }
          // The owner typed this category, so it is their decision. A name the budget lacks stays a suggestion.
          if (desk && card?.open && decision.action === "answer" && decision.category) {
            await desk.file(card.id, decision.category, "web").catch(() => { console.error("Register source read failed."); });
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
    catchUp?.close();
    demoData?.close?.();
    outreach.close();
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
      catchUp?.close();
      demoData?.close?.();
      outreach.close();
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
