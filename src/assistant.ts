import type { BudgetSnapshot } from "@julius-money/core";
import type { Register } from "./box";
import type { ChatLog } from "./chat";
import type { Config } from "./config";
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
  /** Same SQLite transcript the web chat reads. Absent in tests that only exercise Telegram. */
  transcript?: ChatLog;
}

export function assistantProviders(config: Config) {
  return {
    judge: config.decision && createJudge(config.decision),
    voice: config.ollama && createVoice(config.ollama),
  };
}

const maxCategoryButtons = 6;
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

export function formatMoney(currency: string, amountMinor: number): string {
  const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const amount = String(Math.abs(amountMinor)).padStart(digits + 1, "0");
  const value = digits ? `${amount.slice(0, -digits)}.${amount.slice(-digits)}` : amount;
  return `${currency} ${value}`;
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

/** The limited budget projection a chat reply may use. */
export function chatFacts(
  { currency, month, categories, transactions }: BudgetSnapshot, today: string, open: Card[], ownerName?: string,
): string {
  const names = new Map(categories.map(({ id, name }) => [id, name]));
  const recent = transactions
    .filter(({ date, outflowMinor }) => date.startsWith(month) && outflowMinor > 0)
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 30);
  return [
    ...(ownerName ? [`You are talking to ${ownerName}.`] : []),
    `Today is ${today}. Budget month ${month}.`,
    ...categories.filter(({ assignable }) => assignable !== false).slice(0, 50).map(({ name, availableMinor }) =>
      `Category ${name}: ${formatMoney(currency, availableMinor)} ${availableMinor < 0 ? "over" : "left"}.`),
    ...recent.map(({ date, payee, outflowMinor, categoryId }) =>
      `${date}: ${formatMoney(currency, outflowMinor)} at ${payee.trim() || "an unknown payee"}, ${
        (categoryId !== null && names.get(categoryId)) || "no category"}.`),
    ...(open.length ? [`Open check-ins: ${open.length}.`] : []),
    ...open.map(({ text }) => `Open check-in: ${text}`),
  ].join("\n");
}

/** Julius on Telegram: sends check-ins, records answers, and talks about the budget. */
export function createAssistant({
  inbox, personId, telegram: { baseURL, chatId }, judge, voice, readRegister, wake, transcript,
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
    const card = sent?.cardId === cardId ? inbox.card(personId, cardId) : undefined;
    let status: string | undefined;
    if (sent && card?.open) {
      status = settle(card, action, sent.categories);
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

  async function replyToCard(card: Card, categories: readonly string[], text: string): Promise<string> {
    if (!card.open) return closedLabel;
    if (card.kind === "renewal") return "Press Keep this month when you decide. I only write down a yes.";
    let category = "";
    if (needsCategory.has(card.kind)) {
      const exact = categories.find((name) => name.toLowerCase() === text.toLowerCase());
      const decision = exact ? undefined : await judge?.decide(card.text, categories, text).catch(() => undefined);
      const picked = exact ? undefined : await namedByBrain(voice, card.text, decision, text);
      category = exact ?? suggestion(decision)?.name ?? picked ?? "";
    }
    inbox.answerBudget(personId, card.id, { action: "answer", rationale: text.slice(0, 1000), category: category.slice(0, 120) });
    return category ? `${savedLabel} Suggested category: ${category}.` : savedLabel;
  }

  async function converse(text: string): Promise<string> {
    const open = inbox.openCards(personId);
    const fallback = `${open.length
      ? `${open.length === 1 ? "1 check-in needs" : `${open.length} check-ins need`} your answer.`
      : "Nothing is waiting on you."} Send /inbox to see what is open, or /check and I will read the register again.`;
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
      if (!result) return "I could not read the register. Send /check again in a minute.";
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

  async function receive({ message, callback_query: press }: TelegramUpdate): Promise<void> {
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
    const reply = text.startsWith("/") ? await command(text.split(/[\s@]/)[0]!)
      : sent && card ? await replyToCard(card, sent.categories, text) : await converse(text);
    // A command that only delivers cards is already one thread per card. A text reply joins its exchange.
    if (reply) {
      const threadId = transcript?.rememberOwner(text, `tg:${message.message_id}`, replyTo);
      await send(reply, [], threadId);
    }
  }

  const active = new Map<number, Promise<void>>();
  return {
    /** Handles each update once, including when Telegram resends it. Rejects so Telegram retries. */
    async handle(update: TelegramUpdate): Promise<void> {
      if (inbox.sawUpdate(update.update_id)) return;
      const running = active.get(update.update_id);
      if (running) return running;
      const work = receive(update).then(() => inbox.recordUpdate(update.update_id));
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
    telegram,
    idle: () => Promise.allSettled(active.values()),
  };
}
