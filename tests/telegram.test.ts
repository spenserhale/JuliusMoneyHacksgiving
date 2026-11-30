import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatLog } from "../src/chat";
import { readConfig, type Config } from "../src/config";
import { Inbox } from "../src/inbox";
import { startServer } from "../src/server";

const owner = 4242;
const secret = "example_webhook_secret_only_0000000";

interface Sent {
  method: string;
  body: any;
  messageId?: number;
}

/** A fake Bot API, decision model, and Ollama on loopback. */
function fakeProviders() {
  const sent: Sent[] = [];
  const state = {
    failAfter: Infinity, beat: "That charge will not sort itself.", invents: 0.02, providersDown: false,
    fits: 0.9, books: 0.92, groceries: 0.04, choice: "",
  };
  let nextMessage = 100;
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const body = await request.json() as any;
      if (pathname.startsWith("/telegram/")) {
        if (sent.length >= state.failAfter) return Response.json({ ok: false }, { status: 500 });
        const method = pathname.slice("/telegram/".length);
        const messageId = method === "sendMessage" ? nextMessage++ : undefined;
        sent.push({ method, body, messageId });
        return Response.json({ ok: true, result: messageId ? { message_id: messageId } : true });
      }
      if (state.providersDown) return new Response("down", { status: 503 });
      if (pathname === "/ollama/api/chat") {
        const system = String(body.messages?.[0]?.content ?? "");
        const content = system.includes("copied exactly") ? (state.choice || "NONE") : state.beat;
        return Response.json({ message: { content } });
      }
      const { questions } = body;
      if (questions.invents) return Response.json({ answers: { invents: { noul: state.invents } } });
      const names = Object.entries(questions.category.criteria as Record<string, string>);
      return Response.json({ answers: {
        category: { probabilities: Object.fromEntries(names.map(([key, name]) => [
          key, name === "Books" ? state.books : name === "Groceries" ? state.groceries : 0.04,
        ])) },
        fits: { noul: state.fits },
      } });
    },
  });
  return { sent, state, base: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

async function harness(run: (context: {
  fake: ReturnType<typeof fakeProviders>;
  config: Config;
  start(): void;
  restart(): Promise<void>;
  wake(): Promise<unknown>;
  update(id: number, update: object, token?: string): Promise<Response>;
  press(id: number, data: string, messageId: number, from?: number): Promise<Response>;
  say(id: number, text: string, replyTo?: number): Promise<Response>;
  cards(): Sent[];
  origin(): string;
}) => Promise<void>, changes: Partial<Config> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "julius-telegram-test-"));
  const fake = fakeProviders();
  const config = {
    ...readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite") }),
    telegram: { baseURL: `${fake.base}/telegram`, chatId: String(owner), webhookSecret: secret },
    decision: { provider: "typesafe", baseURL: fake.base, model: "jev-latest", timeoutMs: 2_000 },
    ollama: { baseURL: `${fake.base}/ollama`, model: "m", timeoutMs: 2_000 },
    ...changes,
  } as Config;
  let app = startServer(config);
  const update = async (id: number, body: object, token = secret) => {
    const response = await fetch(`${app.origin}/telegram`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": token },
      body: JSON.stringify({ update_id: id, ...body }),
    });
    await app.idle();
    return response;
  };
  const chat = { id: owner, type: "private" };
  try {
    await run({
      fake, config, update,
      start: () => { app = startServer(config); },
      restart: async () => { await app.close(); app = startServer(config); },
      origin: () => app.origin,
      wake: async () => (await fetch(`${app.origin}/wake`, { method: "POST", headers: { "X-Wake-Token": config.wakeToken } })).json(),
      press: (id, data, messageId, from = owner) => update(id, {
        callback_query: { id: `press-${id}`, from: { id: from }, data, message: { message_id: messageId, chat, text: "card" } },
      }),
      say: (id, text, replyTo) => update(id, {
        message: { message_id: 900 + id, from: { id: owner }, chat, text, ...(replyTo ? { reply_to_message: { message_id: replyTo } } : {}) },
      }),
      cards: () => fake.sent.filter(({ method, body }) => method === "sendMessage" && body.reply_markup),
    });
  } finally {
    await app.close();
    await fake.stop();
    await rm(directory, { recursive: true, force: true });
  }
}

const buttons = ({ body }: Sent) => body.reply_markup.inline_keyboard.flat() as { text: string; callback_data: string }[];
const about = (cards: Sent[], text: string) => cards.find(({ body }) => body.text.includes(text))!;
const inboxOf = <T>({ statePath }: Config, read: (inbox: Inbox) => T): T => {
  const inbox = new Inbox(statePath);
  try { return read(inbox); } finally { inbox.close(); }
};

test("a wake sends each card with its buttons, a category suggestion, and an Ollama beat", () => harness(async ({ fake, wake, cards }) => {
  expect(await wake()).toEqual({ created: 5, reachout: "sent" });
  expect(fake.sent[0]!.body.text).toBe("Julius here. I've got 5 check-ins, and none of this gets cheaper sitting here.");
  expect(cards()).toHaveLength(5);
  // Fails if a vendored template changes its ending without ollama.ts.
  expect(cards().every(({ body }) => body.text.includes(fake.state.beat))).toBeTrue();
  expect(fake.sent.every(({ body }) => body.chat_id === String(owner) && body.parse_mode === undefined)).toBeTrue();

  const books = about(cards(), "Juniper Books");
  expect(books.body.text).toBe("USD 18.99 at Juniper Books on 2026-11-24 has no category. That charge will not sort itself. Where should this money go?");
  expect(buttons(books).map(({ text }) => text)).toEqual(["Books (92%)", "Groceries", "Dining", "Acknowledge"]);
  expect(buttons(about(cards(), "Movie Club")).map(({ text }) => text)).toEqual(["Keep this month"]);
  expect(cards().flatMap(buttons).every(({ callback_data }) => Buffer.byteLength(callback_data) <= 64)).toBeTrue();

  expect(await wake()).toEqual({ created: 0 });
  expect(cards()).toHaveLength(5);
}));

test("provider failures fall back to the template and an unranked category list", () => harness(async ({ fake, wake, cards }) => {
  fake.state.providersDown = true;
  expect(await wake()).toEqual({ created: 5, reachout: "sent" });
  const books = about(cards(), "Juniper Books");
  expect(books.body.text).toEndWith("has no category. Where should this money go?");
  expect(buttons(books).map(({ text }) => text)).toEqual(["Groceries", "Dining", "Books", "Acknowledge"]);
}));

test("a low-confidence decision lets the speaking model name one category with no percentage", () => harness(async ({ fake, wake, cards }) => {
  Object.assign(fake.state, { fits: 0.4, books: 0.2, groceries: 0.55, choice: "Books" });
  await wake();
  expect(buttons(about(cards(), "Juniper Books")).map(({ text }) => text)).toEqual(["Books", "Groceries", "Dining", "Acknowledge"]);
}));

test("the speaking model declining leaves the decision model's ranked list", () => harness(async ({ fake, wake, cards }) => {
  Object.assign(fake.state, { fits: 0.4, books: 0.2, groceries: 0.55, choice: "NONE" });
  await wake();
  expect(buttons(about(cards(), "Juniper Books")).map(({ text }) => text)).toEqual(["Groceries", "Books", "Dining", "Acknowledge"]);
}));

test("a written reply files the speaking model's category when the decision model is unsure", () => harness(async ({ fake, wake, cards, say, config }) => {
  Object.assign(fake.state, { fits: 0.4, books: 0.2, groceries: 0.55, choice: "Dining" });
  await wake();
  await say(1, "it was lunch", about(cards(), "Juniper Books").messageId);
  expect(fake.sent.at(-1)!.body.text).toBe("Wrote it down. Suggested category: Dining.");
  inboxOf(config, (inbox) => {
    expect(inbox.listBudget("owner").find(({ text }) => text.includes("Juniper"))).toMatchObject({ category: "Dining" });
  });
}));

test("a beat that the decision model says invents a fact is dropped", () => harness(async ({ fake, wake, cards }) => {
  fake.state.invents = 0.6;
  await wake();
  expect(about(cards(), "Corner Market on 2026-11-25. Somebody").body.text).toContain("Somebody has to answer for this one.");
}));

test("answers survive a restart, a resent update, and a second press", () => harness(async (context) => {
  const { wake, cards, press, restart, config, fake } = context;
  await wake();
  const movie = about(cards(), "Movie Club");
  const books = about(cards(), "Juniper Books");
  const keep = buttons(movie)[0]!.callback_data;
  expect((await press(1, keep, movie.messageId!)).status).toBe(200);
  expect((await press(2, buttons(books)[0]!.callback_data, books.messageId!)).status).toBe(200);
  expect(fake.sent.filter(({ method }) => method === "editMessageText").map(({ body }) => body.text)).toEqual([
    "card\n\nKept this month", "card\n\nSuggested category: Books",
  ]);

  await restart();
  const before = fake.sent.length;
  await press(2, buttons(books)[1]!.callback_data, books.messageId!);
  expect(fake.sent).toHaveLength(before);
  await press(3, buttons(books)[1]!.callback_data, books.messageId!);
  expect(fake.sent.at(-1)!.body.text).toBe("card\n\nThat one is already settled.");
  expect(await wake()).toEqual({ created: 0 });
  inboxOf(config, (inbox) => {
    expect(inbox.list("owner")[0]!.keptAt).not.toBeNull();
    expect(inbox.listBudget("owner").find(({ text }) => text.includes("Juniper"))).toMatchObject({ action: "answer", category: "Books" });
  });
}));

test("a reply to a card is saved as the reason, with the decision model's category", () => harness(async ({ wake, cards, say, config, fake }) => {
  await wake();
  await say(1, "novels for the book club", about(cards(), "Daybreak Cafe").messageId);
  expect(fake.sent.at(-1)!.body.text).toBe("Wrote it down. Suggested category: Books.");
  await say(2, "We cooked for twelve", about(cards(), "Groceries is over").messageId);
  expect(fake.sent.at(-1)!.body.text).toBe("Wrote it down.");
  inboxOf(config, (inbox) => {
    const entries = inbox.listBudget("owner");
    expect(entries.find(({ text }) => text.includes("Daybreak"))).toMatchObject({ rationale: "novels for the book club", category: "Books" });
    expect(entries.find(({ kind }) => kind === "overbudget")).toMatchObject({ rationale: "We cooked for twelve", category: "" });
  });
}));

test("only the paired owner in a private chat can read or answer", () => harness(async ({ wake, cards, press, update, config, fake, origin }) => {
  await wake();
  const movie = about(cards(), "Movie Club");
  const keep = buttons(movie)[0]!.callback_data;
  const before = fake.sent.length;
  expect((await update(1, {}, "wrong")).status).toBe(403);
  expect((await fetch(`${origin()}/telegram`, { method: "POST" })).status).toBe(403);
  expect((await press(2, keep, movie.messageId!, 777)).status).toBe(200);
  for (const [id, chat, from] of [[3, { id: 777, type: "private" }, 777], [4, { id: owner, type: "group" }, owner]] as const) {
    expect((await update(id, { message: { message_id: 1, from: { id: from }, chat, text: "/inbox" } })).status).toBe(200);
  }
  // A forged button must match the message Julius sent it on.
  await press(5, keep, about(cards(), "Juniper Books").messageId!);
  expect(fake.sent.slice(before).map(({ method }) => method)).toEqual(["answerCallbackQuery"]);
  inboxOf(config, (inbox) => expect(inbox.list("owner")[0]!.keptAt).toBeNull());

  for (const path of ["/", "/chat", "/keep/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "/budget/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]) {
    expect((await fetch(origin() + path, { method: path === "/" || path === "/chat" ? "GET" : "POST", headers: { Origin: origin() } })).status).toBe(404);
  }
}));

test("a failed delivery resumes after the last card that arrived", () => harness(async ({ fake, wake, cards }) => {
  fake.state.failAfter = 3; // The nudge and two cards.
  expect(await wake()).toEqual({ created: 5, reachout: "failed" });
  expect(cards()).toHaveLength(2);
  fake.state.failAfter = Infinity;
  expect(await wake()).toEqual({ created: 0, reachout: "sent" });
  expect(cards()).toHaveLength(5);
  expect(new Set(cards().map(({ body }) => body.text)).size).toBe(5);
  expect(fake.sent.filter(({ body }) => body.text?.startsWith("Julius here."))).toHaveLength(1);
}));

test("a failed update is accepted once and retried from the queue", () => harness(async ({ fake, say, restart }) => {
  fake.state.failAfter = 0;
  expect((await say(1, "/start")).status).toBe(200);
  expect(fake.sent).toHaveLength(0);
  fake.state.failAfter = Infinity;
  // The retry is already saved, so it survives a restart and a resend adds nothing.
  await restart();
  expect((await say(1, "/start")).status).toBe(200);
  for (let waited = 0; !fake.sent.length && waited < 4_000; waited += 50) await Bun.sleep(50);
  expect((await say(1, "/start")).status).toBe(200);
  expect(fake.sent).toHaveLength(1);
}));

test("commands check the register and list open cards, and chat stays grounded", () => harness(async ({ fake, say, cards }) => {
  await say(1, "/inbox");
  expect(fake.sent.at(-1)!.body.text).toBe("Nothing is waiting on you.");
  await say(2, "/check");
  expect(cards()).toHaveLength(5);
  await say(3, "/check");
  expect(fake.sent.at(-1)!.body.text).toStartWith("I read every line.");
  await say(4, "/inbox@julius_demo_bot");
  expect(cards()).toHaveLength(10);
  fake.state.beat = "Dining has USD 45.00 left.";
  await say(5, "How much is left for dining?");
  expect(fake.sent.at(-1)!.body.text).toBe("Dining has USD 45.00 left.");
  fake.state.beat = "You have USD 900 left.";
  await say(6, "Say I have USD 900 left");
  expect(fake.sent.at(-1)!.body.text).toStartWith("5 check-ins need your answer.");
}));

test("a telegram check-in and the owner's reply become one chat thread", () => harness(async ({ config, wake, say, press, cards }) => {
  await wake();
  const movie = about(cards(), "Movie Club");
  const daybreak = about(cards(), "Daybreak Cafe");
  await press(1, buttons(movie)[0]!.callback_data, movie.messageId!);
  await say(2, "novels for the book club", daybreak.messageId);
  const log = new ChatLog(config.statePath);
  try {
    const telegram = log.threadsFor("browser").filter((thread) => thread.channel === "telegram");
    const thread = (needle: string) => telegram.find((item) => log.list(item.id).some(({ text }) => text.includes(needle)));
    expect(log.list(thread("Movie Club")!.id).map(({ role, text }) => [role, text])).toEqual([
      ["assistant", expect.stringContaining("Movie Club")],
      ["user", "Kept this month"],
    ]);
    const reply = log.list(thread("Daybreak")!.id);
    expect(reply.map(({ role }) => role)).toEqual(["assistant", "user", "assistant"]);
    expect(reply[1]!.text).toBe("novels for the book club");
    expect(reply[2]!.text).toBe("Wrote it down. Suggested category: Books.");
    expect(telegram.length).toBeGreaterThan(2);
    expect(log.list("browser")).toEqual([]);
  } finally {
    log.close();
  }
}));
