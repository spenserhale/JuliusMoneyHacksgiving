import { spokenDate, spokenMoney, spokenMonth, type BudgetSnapshot } from "@julius-money/core";
import type { Agent } from "./agent";
import type { Approval } from "./approvals";
import type { Register } from "./box";
import type { ChatLog } from "./chat";
import type { Config } from "./config";
import type { Desk } from "./desk";
import { createJudge, suggestion, type CategoryDecision, type Judge } from "./decision";
import { needsCategory, type Card, type CardNote, type Inbox } from "./inbox";
import { createVoice, speak, type Voice } from "./ollama";
import { receiptOf } from "./similar";
import { nudge } from "./reachout";
import { createTelegram, type Button, type TelegramConfig, type TelegramUpdate } from "./telegram";

interface AssistantOptions {
  inbox: Inbox;
  personId: string;
  telegram: TelegramConfig;
  judge?: Judge;
  voice?: Voice;
  readRegister(): Promise<Register>;
  /** Runs the same check a scheduler would. Undefined when the register is unavailable. */
  wake(): Promise<{ created: number } | undefined>;
  /** Present when an agent model is configured. Without it, chat answers from the register and nothing else. */
  agent?: Agent;
  /** Present when the owner has turned changes on. */
  desk?: Desk;
  /** Same SQLite transcript the web chat reads. Absent in tests that only exercise Telegram. */
  transcript?: ChatLog;
}

export function assistantProviders(config: Pick<Config, "decision" | "ollama" | "ownerName">) {
  return {
    judge: config.decision && createJudge(config.decision),
    voice: config.ollama && createVoice(config.ollama, undefined, config.ownerName),
  };
}

interface AgentEvent {
  eventId: string;
  lastTry: boolean;
  threadId?: string;
}

const maxCategoryButtons = 6;
const maxFactCategories = 50;
const sendDeadlineMs = 90_000;
const closedLabel = "That one is already settled.";
const savedLabel = "Wrote it down.";

function categoryButtons({ categories, confidence }: CardNote, id: string): Button[][] {
  const buttons = categories.slice(0, maxCategoryButtons).map((name, index) => ({
    text: index === 0 && confidence !== null ? `${name} (${Math.round(confidence * 100)}%)` : name,
    data: `c${index}:${id}`,
  }));
  // Two per row keeps names readable on a phone.
  return Array.from({ length: Math.ceil(buttons.length / 2) }, (_, row) => buttons.slice(row * 2, row * 2 + 2));
}

function cardButtons({ id, kind }: Card, note: CardNote): Button[][] {
  if (kind === "renewal") return [[{ text: "Keep this month", data: `k:${id}` }]];
  const acknowledge = { text: "Acknowledge", data: `a:${id}` };
  if (kind === "purchase") return [[{ text: "Yes, it fit", data: `y:${id}` }, { text: "No", data: `n:${id}` }]];
  if (needsCategory.has(kind)) return [...categoryButtons(note, id), [acknowledge]];
  return [[acknowledge]];
}

/** The size of an amount, without its sign. The sentence says over or left. */
export function formatMoney(currency: string, amountMinor: number): string {
  return spokenMoney(Math.abs(amountMinor), currency);
}

/** The categories a charge may be filed under, as the budget adapter (YNAB, Box, or a file) lists them. */
export function assignableNames(budget: BudgetSnapshot | undefined): string[] {
  return budget?.categories.filter(({ assignable }) => assignable !== false).map(({ name }) => name) ?? [];
}

/** The speaking model names one listed category only after a real decision missed 70%. */
async function namedByBrain(
  voice: Voice | undefined, charge: string, decision: CategoryDecision | undefined | void, ownerReply?: string,
): Promise<string | undefined> {
  if (!decision || suggestion(decision) || !voice?.choose) return undefined;
  try {
    return await voice.choose(charge, decision.ranked.map(({ name }) => name), ownerReply);
  } catch {
    console.error("Category escalation failed. Keeping the decision model's list.");
    return undefined;
  }
}

/** Ranks the budget's own categories for one charge. Either model can be down, and the list still works unranked. */
export async function rankCategories(
  charge: string, names: readonly string[], { judge, voice }: { judge?: Judge; voice?: Voice }, ownerReply?: string,
): Promise<Omit<CardNote, "spoken">> {
  const decision = names.length > 1 ? await judge?.decide(charge, names, ownerReply).catch(() => {
    console.error("Category decision failed. Listing categories without a suggestion.");
  }) : undefined;
  if (!decision) return { categories: [...names], confidence: null };
  const sure = suggestion(decision);
  const suggested = sure?.name ?? await namedByBrain(voice, charge, decision, ownerReply);
  const ranked = decision.ranked.map(({ name }) => name);
  return {
    categories: suggested ? [suggested, ...ranked.filter((name) => name !== suggested)] : ranked,
    confidence: sure?.probability ?? null,
    ...(suggested ? { suggested } : {}),
    ranked: true,
  };
}

/** What a model would otherwise work out for itself, and get wrong. */
function standing({ currency, month, categories }: BudgetSnapshot, today: string): string[] {
  const listed = categories.filter(({ assignable }) => assignable !== false).slice(0, maxFactCategories);
  if (!listed.length) return [];
  const over = listed.filter(({ availableMinor }) => availableMinor < 0);
  const left = listed.reduce((sum, { availableMinor }) => sum + Math.max(0, availableMinor), 0);
  const [year, number] = month.split("-").map(Number) as [number, number];
  const daysLeft = new Date(Date.UTC(year, number, 0)).getUTCDate() - Number(today.slice(8));
  return [
    ...(today.startsWith(month) ? [daysLeft ? `Days left in ${spokenMonth(month)} after today: ${daysLeft}.` : `Today is the last day of ${spokenMonth(month)}.`] : []),
    `Over budget: ${over.length ? over.map(({ name, availableMinor }) => `${name} by ${formatMoney(currency, availableMinor)}`).join(", ") : "nothing"}.`,
    `Left in the ${over.length ? "other " : ""}categories below, added up: ${formatMoney(currency, left)}.`,
  ];
}

/** The limited budget projection a chat reply may use. */
export function chatFacts(budget: BudgetSnapshot, today: string, open: Card[]): string {
  const { currency, month, categories, transactions } = budget;
  const names = new Map(categories.map(({ id, name }) => [id, name]));
  const recent = transactions
    .filter(({ date, outflowMinor }) => date.startsWith(month) && outflowMinor > 0)
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 30);
  return [
    `Today is ${spokenDate(today)}, ${today.slice(0, 4)}. Budget month ${spokenMonth(month)}.`,
    ...standing(budget, today),
    ...categories.filter(({ assignable }) => assignable !== false).slice(0, maxFactCategories).map(({ name, availableMinor }) =>
      `Category ${name}: ${formatMoney(currency, availableMinor)} ${availableMinor < 0 ? "over" : "left"}.`),
    ...recent.map(({ date, payee, outflowMinor, categoryId }) =>
      `${spokenDate(date)}: ${formatMoney(currency, outflowMinor)} at ${payee.trim() || "an unknown payee"}, ${
        (categoryId !== null && names.get(categoryId)) || "no category"}.`),
    ...(open.length ? [`Open check-ins: ${open.length}.`] : []),
    ...open.map(({ text }) => `Open check-in: ${text}`),
  ].join("\n");
}

/** Julius on Telegram: sends check-ins, records answers, and talks about the budget. */
export function createAssistant({
  inbox, personId, telegram: { baseURL, chatId }, judge, voice, readRegister, wake, transcript, agent, desk,
}: AssistantOptions, today: () => string, telegram = createTelegram(baseURL)) {
  /** Ollama writes the spoken sentence and the decision model, when configured, rejects one that invents a fact. */
  async function phrase({ kind, text }: Card): Promise<string | null> {
    try {
      const receipt = receiptOf(text);
      const beat = await voice?.beat(receipt);
      if (!beat || (judge && !await judge.supports(receipt, beat))) return null;
      return speak(kind, text, beat) ?? null;
    } catch {
      console.error("Phrasing failed. Using the template.");
      return null;
    }
  }

  async function prepare(card: Card, categoryNames: string[]): Promise<CardNote> {
    const saved = inbox.note(card);
    if (saved) return saved;

    const [spoken, ranking] = await Promise.all([
      phrase(card),
      needsCategory.has(card.kind)
        ? rankCategories(card.text, categoryNames, { judge, voice })
        : { categories: categoryNames, confidence: null },
    ]);
    const note: CardNote = { spoken, ...ranking };
    inbox.saveNote(card, note);
    return note;
  }

  async function send(text: string, buttons: Button[][] = [], threadId?: string): Promise<number> {
    const messageId = await telegram.send(chatId, text, buttons);
    transcript?.rememberTelegram(text, messageId, threadId);
    return messageId;
  }

  async function sendCard(card: Card, note: CardNote) {
    const messageId = await send(note.spoken ?? card.text, cardButtons(card, note));
    inbox.recordMessage(chatId, messageId, card.id, note.categories);
  }

  /** Asks for a yes or no. The buttons carry the approval's ID and only work on this message. */
  async function sendApproval({ id, text, status }: Approval, threadId?: string) {
    if (status !== "pending" || inbox.wasMessaged(chatId, id)) return;
    const messageId = await send(text, [[{ text: "Approve", data: `ok:${id}` }, { text: "Deny", data: `no:${id}` }]], threadId);
    inbox.recordMessage(chatId, messageId, id, []);
  }

  async function sendCards(cards: Card[]) {
    const deadline = Date.now() + sendDeadlineMs;
    const { budget } = await readRegister();
    const categoryNames = assignableNames(budget);
    const notes = await Promise.all(cards.map((card) => prepare(card, categoryNames)));
    for (const [index, card] of cards.entries()) {
      if (Date.now() > deadline) throw new Error("Telegram delivery ran out of time.");
      await sendCard(card, notes[index]!);
    }
  }

  function settle(card: Card, action: string, categories: readonly string[]): string | undefined {
    const answer = (rationale: string, category = "") =>
      inbox.answerBudget(personId, card.id, { action: "answer", rationale, category });
    if (card.kind === "renewal") return action === "k" ? "Kept this month" : undefined;
    if (action === "a") {
      inbox.answerBudget(personId, card.id, { action: "acknowledge" });
      return "Acknowledged";
    }
    if (card.kind === "purchase" && action === "y") {
      answer("It fit the plan.");
      return "Answer saved: it fit the plan";
    }
    if (card.kind === "purchase" && action === "n") {
      answer("It did not fit the plan.");
      return "Answer saved: it did not fit the plan";
    }
    const index = /^c\d$/.test(action) ? Number(action.slice(1)) : -1;
    const category = needsCategory.has(card.kind) ? categories[index] : undefined;
    if (category) {
      answer("", category);
      return `Suggested category: ${category}`;
    }
  }

  async function pressButton({ id, message, data }: NonNullable<TelegramUpdate["callback_query"]>) {
    const sent = message && inbox.message(chatId, message.message_id);
    const [action = "", cardId = ""] = data?.split(":") ?? [];
    if (action === "ok" || action === "no") return pressApproval(id, message, sent?.cardId === cardId ? cardId : undefined, action === "ok");
    const card = sent?.cardId === cardId ? inbox.card(personId, cardId) : undefined;
    let status: string | undefined;
    if (sent && card?.open) {
      // Filing comes first, so a press that Telegram resends after a failure still reaches the budget.
      const named = desk && needsCategory.has(card.kind) && /^c\d$/.test(action) ? sent.categories[Number(action.slice(1))] : undefined;
      const filing = Boolean(named && await desk!.file(card.id, named, "telegram"));
      status = settle(card, action, sent.categories);
      if (filing && status) status = `Filing it under ${named}`;
      if (status && card.kind === "renewal") {
        const decision = await inbox.correlateDecision({ id: card.id, personId });
        if (decision) inbox.keep(decision);
      }
    }
    if (status && message) transcript?.rememberOwner(status, `cb:${id}`, message.message_id);
    // The answer is saved. A late acknowledgement or edit must not make Telegram resend it.
    await telegram.acknowledge(id, status ? savedLabel : closedLabel).catch(() => {});
    if (message && card) {
      await telegram.edit(chatId, message.message_id, `${message.text ?? card.text}\n\n${status ?? closedLabel}`).catch(() => {});
    }
  }

  async function pressApproval(
    pressId: string, message: NonNullable<TelegramUpdate["callback_query"]>["message"], approvalId: string | undefined, approved: boolean,
  ) {
    const decided = approvalId ? desk?.decide(approvalId, approved, "telegram") : undefined;
    const status = decided ? approved ? "Approved." : "Denied. Nothing changed." : closedLabel;
    if (decided && message) transcript?.rememberOwner(status, `cb:${pressId}`, message.message_id);
    await telegram.acknowledge(pressId, status).catch(() => {});
    const asked = approvalId && desk?.get(approvalId);
    if (message && asked) {
      await telegram.edit(chatId, message.message_id, `${asked.text}\n\n${status}`).catch(() => {});
    }
  }

  async function replyToCard(card: Card, categories: readonly string[], text: string, event: AgentEvent): Promise<string> {
    if (!card.open) return closedLabel;
    if (card.kind === "renewal") return "Press Keep this month when you decide. I only write down a yes.";
    let category = "";
    if (needsCategory.has(card.kind)) {
      const exact = categories.find((name) => name.toLowerCase() === text.toLowerCase());
      const decision = exact ? undefined : await judge?.decide(card.text, categories, text).catch(() => undefined);
      const picked = exact ? undefined : await namedByBrain(voice, card.text, decision, text);
      category = exact ?? suggestion(decision)?.name ?? picked ?? "";
      // A category the owner typed is their decision. One that a model read into the reply needs a yes.
      if (desk && exact) await desk.file(card.id, exact, "telegram");
      const asked = desk && category && !exact ? await desk.ask(card.id, category) : undefined;
      if (asked) await sendApproval(asked, event.threadId);
    }
    // Before the answer is saved, because a saved answer closes the card and a retry would stop there.
    if (card.kind === "overbudget" && desk && agent) await act(text, event, card.text);
    inbox.answerBudget(personId, card.id, { action: "answer", rationale: text.slice(0, 1000), category: category.slice(0, 120) });
    return category ? `${savedLabel} Suggested category: ${category}.` : savedLabel;
  }

  /** Runs the agent. Returns "asked" once every approval it made has been sent. */
  async function act(message: string, { eventId, lastTry, threadId }: AgentEvent, context?: string): Promise<"asked" | { answer: string } | undefined> {
    const outcome = await agent!.run({ eventId, trigger: "telegram", message, context, lastTry });
    if (outcome.kind === "answer") return { answer: outcome.text };
    if (outcome.kind !== "proposals") return;
    for (const id of outcome.approvalIds) {
      const approval = desk?.get(id);
      if (approval) await sendApproval(approval, threadId);
    }
    return "asked";
  }

  async function converse(text: string, event: AgentEvent): Promise<string | undefined> {
    const open = inbox.openCards(personId);
    const fallback = `${open.length
      ? `${open.length === 1 ? "1 check-in needs" : `${open.length} check-ins need`} your answer.`
      : "Nothing is waiting on you."} Send /inbox to see what is open, or /check and I will read the register again.`;
    if (agent) {
      const result = await act(text, event);
      return result === "asked" ? undefined : result?.answer ?? fallback;
    }
    if (!voice) return fallback;
    try {
      const { budget } = await readRegister();
      if (!budget) return fallback;
      const facts = chatFacts(budget, today(), open);
      const answer = await voice.answer(text.slice(0, 1000), facts);
      return answer && (!judge || await judge.supports(facts, answer)) ? answer : fallback;
    } catch {
      console.error("Telegram chat reply failed. Using the fallback.");
      return fallback;
    }
  }

  async function command(name: string): Promise<string | undefined> {
    if (name === "/check") {
      const result = await wake();
      if (!result) return "I couldn't read the register. Send /check again in a minute.";
      return result.created ? undefined : "I read every line. Nothing new. Send /inbox to see what is still open.";
    }
    if (name === "/inbox") {
      const open = inbox.openCards(personId);
      if (!open.length) return "Nothing is waiting on you.";
      await sendCards(open);
      return;
    }
    return "Julius here. I read the register and ask before the money is gone. Send /check and I will look now, or /inbox to see what needs your answer. Reply to a check-in to tell me why.";
  }

  async function receive({ message, callback_query: press }: TelegramUpdate, event: AgentEvent): Promise<void> {
    const from = press?.from ?? message?.from;
    const chat = press?.message?.chat ?? message?.chat;
    // Only the paired owner, in their private chat, can read or answer.
    if (chat?.type !== "private" || String(chat.id) !== chatId || String(from?.id) !== chatId) return;
    if (press) return pressButton(press);

    const text = message?.text?.trim();
    if (!message || !text) return;
    const replyTo = message.reply_to_message?.message_id;
    const sent = replyTo !== undefined && inbox.message(chatId, replyTo);
    const card = sent && inbox.card(personId, sent.cardId);
    const remember = () => transcript?.rememberOwner(text, `tg:${message.message_id}`, replyTo);
    if (text.startsWith("/")) {
      const reply = await command(text.split(/[\s@]/)[0]!);
      // A command that only delivers cards is already one thread per card.
      if (reply) await send(reply, [], remember());
      return;
    }
    // What Julius says back joins the owner's exchange, whether it is an answer or a question to approve.
    const threadId = remember();
    const reply = sent && card
      ? await replyToCard(card, sent.categories, text, { ...event, threadId })
      : await converse(text, { ...event, threadId });
    if (reply) await send(reply, [], threadId);
  }

  const active = new Map<number, Promise<void>>();
  return {
    /** Handles each update once, including when Telegram resends it. Rejects so the queue tries again. */
    async handle(update: TelegramUpdate, lastTry = true): Promise<void> {
      if (inbox.sawUpdate(update.update_id)) return;
      const running = active.get(update.update_id);
      if (running) return running;
      const work = receive(update, { eventId: `telegram:${update.update_id}`, lastTry }).then(() => inbox.recordUpdate(update.update_id));
      active.set(update.update_id, work);
      try {
        await work;
      } finally {
        active.delete(update.update_id);
      }
    },
    async deliver(count: number, _origin: string, cardIds: readonly string[]): Promise<"sent"> {
      const fresh = cardIds.filter((id) => !inbox.wasMessaged(chatId, id));
      // A retry resumes after the last card that reached the owner.
      if (fresh.length === cardIds.length) await send(`${nudge(count)}.`);
      await sendCards(fresh.map((id) => inbox.card(personId, id)).filter((card) => card !== undefined));
      return "sent";
    },
    /** A plain message from Julius, such as what became of an approved change. */
    tell: (text: string) => send(text),
    telegram,
    idle: () => Promise.allSettled(active.values()),
  };
}
