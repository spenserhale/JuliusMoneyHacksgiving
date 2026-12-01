import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig, type Config } from "../src/config";
import { startServer } from "../src/server";

const owner = 4242;
const secret = "example_webhook_secret_only_0000000";

interface Sent { method: string; body: any; messageId?: number }

const call = (name: string, args: object) => ({ function: { name, arguments: args } });

/** Telegram, plus an agent model that finds Juniper, proposes Books, or proposes a move. */
function fakeProviders() {
  const sent: Sent[] = [];
  const state = { agentDown: false, agentCalls: 0, telegramDown: false, voiceSaw: "" };
  let nextMessage = 100;
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const body = await request.json() as any;
      if (pathname.startsWith("/telegram/")) {
        if (state.telegramDown) return new Response("down", { status: 500 });
        const method = pathname.slice("/telegram/".length);
        const messageId = method === "sendMessage" ? nextMessage++ : undefined;
        sent.push({ method, body, messageId });
        return Response.json({ ok: true, result: messageId ? { message_id: messageId } : true });
      }
      if (!body.tools) {
        state.voiceSaw = JSON.stringify(body.messages);
        return Response.json({ message: { content: "Dining has $45.00 left." } });
      }
      state.agentCalls += 1;
      if (state.agentDown) return new Response("down", { status: 503 });
      const asked = body.messages.findLast(({ role }: any) => role === "user").content.split("OWNER MESSAGE\n")[1];
      const tool = body.messages.filter(({ role }: any) => role === "tool").at(-1)?.content;
      let message: any = { content: "Dining has $45.00 left." };
      if (/juniper/i.test(asked)) {
        message = !tool ? { content: "", tool_calls: [call("find_purchases", { payee: "Juniper" })] }
          : tool.startsWith("The owner") ? { content: "Filed it." }
          : { content: "", tool_calls: [call("propose_category", { purchase: tool.split(":")[0], category: "Books" })] };
      } else if (/from dining/i.test(asked)) {
        message = tool ? { content: "Moved it." }
          : { content: "", tool_calls: [call("propose_move", { from_category: "Dining", to_category: "Groceries", amount: "23.45" })] };
      }
      return Response.json({ message, prompt_eval_count: 100, eval_count: 10 });
    },
  });
  return { sent, state, base: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

async function harness(run: (context: {
  fake: ReturnType<typeof fakeProviders>;
  app(): ReturnType<typeof startServer>;
  statePath(): string;
  restart(changes?: Partial<Config>): Promise<void>;
  wake(): Promise<any>;
  press(id: number, data: string, messageId: number): Promise<Response>;
  say(id: number, text: string, replyTo?: number): Promise<Response>;
  approvals(): Sent[];
  texts(): string[];
  page(path?: string): Promise<string>;
  post(path: string, form: Record<string, string>, cookie?: string): Promise<Response>;
}) => Promise<void>, changes: Partial<Config> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "julius-agent-app-"));
  const fake = fakeProviders();
  let config = {
    ...readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite"), CHANGES: "approve" }),
    telegram: { baseURL: `${fake.base}/telegram`, chatId: String(owner), webhookSecret: secret },
    agent: { baseURL: `${fake.base}/ollama`, model: "deepseek", timeoutMs: 2_000 },
    ...changes,
  } as Config;
  let app = startServer(config);
  const chat = { id: owner, type: "private" };
  const update = async (id: number, body: object) => {
    const response = await fetch(`${app.origin}/telegram`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
      body: JSON.stringify({ update_id: id, ...body }),
    });
    await app.idle();
    return response;
  };
  try {
    await run({
      fake, app: () => app, statePath: () => config.statePath,
      restart: async (next = {}) => { await app.close(); config = { ...config, ...next } as Config; app = startServer(config); await app.idle(); },
      wake: async () => (await fetch(`${app.origin}/wake`, { method: "POST", headers: { "X-Wake-Token": config.wakeToken } })).json(),
      press: (id, data, messageId) => update(id, {
        callback_query: { id: `press-${id}`, from: { id: owner }, data, message: { message_id: messageId, chat, text: "card" } },
      }),
      say: (id, text, replyTo) => update(id, {
        message: { message_id: 900 + id, from: { id: owner }, chat, text, ...(replyTo ? { reply_to_message: { message_id: replyTo } } : {}) },
      }),
      approvals: () => fake.sent.filter(({ body }) => body.reply_markup?.inline_keyboard?.[0]?.[0]?.text === "Approve"),
      texts: () => fake.sent.filter(({ method }) => method === "sendMessage").map(({ body }) => body.text),
      page: async (path = "/") => (await fetch(app.origin + path)).text(),
      post: (path, form, cookie = "") => fetch(app.origin + path, {
        method: "POST", redirect: "manual", headers: { Origin: app.origin, "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
        body: new URLSearchParams(form).toString(),
      }),
    });
  } finally {
    await app.close();
    await fake.stop();
    await rm(directory, { recursive: true, force: true });
  }
}

const buttons = ({ body }: Sent): string[] => body.reply_markup.inline_keyboard.flat().map(({ callback_data }: any) => callback_data);
const about = (sent: Sent[], text: string) => sent.find(({ body }) => body.text?.includes(text) && body.reply_markup)!;

test("chat asks first, waits through a restart, and changes the budget only after Approve", () => harness(async ({ say, approvals, press, restart, texts, fake }) => {
  await say(1, "File Juniper under books");
  expect(approvals()).toHaveLength(1);
  expect(texts()).toEqual(["$18.99 at Juniper Books on Nov 24. File it under Books? Nothing moves until you say so."]);
  const [ask] = approvals();
  expect(buttons(ask!).every((data) => Buffer.byteLength(data) <= 64)).toBeTrue();

  await restart();
  await say(2, "How is dining?");
  expect(texts().at(-1)).toBe("Dining has $45.00 left.");
  await press(3, buttons(ask!)[0]!, ask!.messageId!);
  await restart();
  expect(texts().at(-1)).toBe("Filed $18.99 at Juniper Books on Nov 24 under Books. Saved in Julius. The budget file itself is unchanged.");
  const after = fake.sent.length;
  await press(4, buttons(ask!)[0]!, ask!.messageId!);
  expect(fake.sent.slice(after).map(({ method, body }) => [method, body.text])).toContainEqual(["answerCallbackQuery", "That one is already settled."]);
  expect(texts().filter((text) => text.startsWith("Filed"))).toHaveLength(1);
}));

test("Deny changes nothing, and a button only works on its own message", () => harness(async ({ say, approvals, press, texts, fake }) => {
  await say(1, "Take 23.45 from dining for groceries");
  const [ask] = approvals();
  expect(ask!.body.text).toBe("$23.45 out of Dining and into Groceries. That leaves Dining with $21.55. Do it?");
  await press(2, buttons(ask!)[0]!, 555);
  expect(fake.sent.at(-1)!.body.text).toBe("That one is already settled.");
  await press(3, buttons(ask!)[1]!, ask!.messageId!);
  expect(fake.sent.at(-1)!.body.text).toEndWith("Denied. Nothing changed.");
  await press(4, buttons(ask!)[0]!, ask!.messageId!);
  expect(texts().some((text) => text.startsWith("Moved"))).toBeFalse();
}));

test("a category button files the purchase, and the next wake sees it filed", () => harness(async ({ wake, fake, press, texts }) => {
  await wake();
  const books = about(fake.sent, "Juniper Books");
  await press(1, buttons(books)[2]!, books.messageId!);
  expect(texts().at(-1)).toStartWith("Filed $18.99 at Juniper Books on Nov 24 under Books.");
  expect(fake.sent.find(({ method }) => method === "editMessageText")!.body.text).toBe("card\n\nFiling it under Books");
  await wake();
  expect(texts().some((text) => text.startsWith("$18.99 at Juniper Books on Nov 24. Somebody"))).toBeTrue();
}));

test("a reply to an over-budget card becomes a move the owner approves, and the card then clears", () => harness(async ({ wake, fake, say, approvals, press, texts }) => {
  await wake();
  await say(1, "take it from dining", about(fake.sent, "Groceries is over").messageId);
  expect(texts().at(-1)).toBe("Wrote it down.");
  await press(2, buttons(approvals()[0]!)[0]!, approvals()[0]!.messageId!);
  expect(texts().at(-1)).toStartWith("Moved $23.45 from Dining to Groceries.");
  await say(3, "/check");
  await say(4, "/inbox");
  expect(texts().at(-1)).not.toContain("Groceries is over");
}));

test("an unfinished question is not asked twice when Telegram goes down halfway", () => harness(async ({ fake, say, approvals, restart }) => {
  fake.state.telegramDown = true;
  await say(1, "File Juniper under books");
  expect(fake.state.agentCalls).toBe(3);
  fake.state.telegramDown = false;
  await restart();
  for (let waited = 0; !approvals().length && waited < 4_000; waited += 50) await Bun.sleep(50);
  await Bun.sleep(100);
  expect(approvals()).toHaveLength(1);
  // The saved run already had its answer, so the retry only resends the question.
  expect(fake.state.agentCalls).toBe(3);
}));

test("a model that stays down gets one retry, then a plain answer", () => harness(async ({ fake, say, texts }) => {
  fake.state.agentDown = true;
  await say(1, "How is dining?");
  expect(texts()).toEqual([]);
  for (let waited = 0; !texts().length && waited < 4_000; waited += 50) await Bun.sleep(50);
  expect(texts()).toEqual(["Nothing is waiting on you. Send /inbox to see what is open, or /check and I will read the register again."]);
}));

test("the web inbox approves, shows the result, and the activity page shows the run", () => harness(async ({ post, page }) => {
  const ask = await post("/chat", { message: "Take 23.45 from dining" });
  expect(ask.status).toBe(303);
  expect(await page()).toContain("$23.45 out of Dining and into Groceries.");
  const id = (await page()).match(/action="\/approvals\/([a-f\d-]{36})"/)![1]!;
  expect((await post(`/approvals/${id}`, { decision: "maybe" })).status).toBe(400);
  expect((await post("/approvals/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", { decision: "approve" })).status).toBe(404);
  expect((await post(`/approvals/${id}`, { decision: "approve" })).status).toBe(303);
  const inbox = await page();
  expect(inbox).toContain("Moved $23.45 from Dining to Groceries. Saved in Julius.");
  expect(inbox).not.toContain(`action="/approvals/${id}"`);
  const activity = await page("/activity");
  for (const text of ["web chat", "propose_move", "asked the owner", "change made", "220 tokens"]) expect(activity).toContain(text);
}, { telegram: undefined }));

test("an approved move closes the overage it covered, and filing from a card keeps the answer", () => harness(async ({ post, page, wake }) => {
  await wake();
  expect(await page()).toContain("Groceries is over by $23.45");
  await post("/chat", { message: "Take 23.45 from dining" });
  const id = (await page()).match(/action="\/approvals\/([a-f\d-]{36})"/)![1]!;
  await post(`/approvals/${id}`, { decision: "approve" });
  expect((await page()).match(/action="\/budget\/[^"]+"/g)?.length).toBeGreaterThan(0);
  expect((await page()).split('id="settled"')[0]).not.toContain("Groceries is over by");

  const card = (await page()).match(/Juniper Books[\s\S]*?action="\/budget\/([a-f\d-]{36})"/)![1]!;
  await post(`/budget/${card}`, { action: "answer", rationale: "A gift.", category: "Books" });
  await Bun.sleep(200);
  const settled = (await page()).split('id="settled"')[1]!;
  for (const text of ["A gift.", "Filed $18.99 at Juniper Books"]) expect(settled).toContain(text);
}, { telegram: undefined }));

test("after a question, a plain chat reply is not shown the question code wrote", () => harness(async ({ fake, post, restart }) => {
  await restart({ ollama: { baseURL: `${fake.base}/ollama`, model: "gemma", timeoutMs: 2_000 } });
  const first = await post("/chat", { message: "Take 23.45 from dining" });
  await post("/chat", { message: "How is dining?" }, first.headers.get("Set-Cookie")!.split(";")[0]!);
  for (const text of ["Take 23.45 from dining", "How is dining?"]) expect(fake.state.voiceSaw).toContain(text);
  expect(fake.state.voiceSaw).not.toContain("Approve or deny it");
}, { telegram: undefined }));

test("a cross-site page cannot approve", () => harness(async ({ post, page, app }) => {
  await post("/chat", { message: "Take 23.45 from dining" });
  const id = (await page()).match(/action="\/approvals\/([a-f\d-]{36})"/)![1]!;
  const forged = await fetch(`${app().origin}/approvals/${id}`, {
    method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/x-www-form-urlencoded" }, body: "decision=approve",
  });
  expect(forged.status).toBe(403);
  expect(await page()).toContain(`action="/approvals/${id}"`);
}, { telegram: undefined }));

test("a job that was running when the process was killed is finished at the next start", () => harness(async ({ restart, approvals, statePath }) => {
  const chat = { id: owner, type: "private" };
  const db = new Database(statePath());
  db.query("INSERT INTO jobs (event_id, kind, payload, status, attempts, available_at, leased_until) VALUES (?, 'telegram', ?, 'running', 1, 0, ?)").run(
    "telegram:77",
    JSON.stringify({ update_id: 77, message: { message_id: 977, from: { id: owner }, chat, text: "File Juniper under books" } }),
    Date.now() + 300_000,
  );
  db.close();
  await restart();
  expect(approvals()).toHaveLength(1);
}));

test("a job that fails every time reaches the dead letters and the next wake says so", () => harness(async ({ fake, say, restart, wake, page, statePath }) => {
  // Telegram stays down through four tries. The clock is moved by editing the queue's due time.
  fake.state.telegramDown = true;
  await say(1, "How is dining?");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const db = new Database(statePath());
    db.run("UPDATE jobs SET available_at = 0 WHERE status = 'queued'");
    db.close();
    await restart();
  }
  expect(await wake()).toMatchObject({ deadJobs: 1 });
  await restart({ telegram: undefined });
  expect(await page("/activity")).toContain("Could not finish");
}));
