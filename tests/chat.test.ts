import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatLog, connectionLabel, renderChat } from "../src/chat";
import { renderAssistantContent } from "../src/chat-rich";
import { readConfig } from "../src/config";
import { createVoice, isGroundedThread } from "../src/ollama";
import { resolveLocalOllamaEnv, startServer } from "../src/server";

test("the chat page uses the message scroller and escapes the transcript", () => {
  const page = renderChat({
    messages: [{ id: "1", role: "user", text: "<script>alert(1)</script>" }],
    connection: "Ollama Cloud · gemma",
    error: "<b>no</b>",
  });
  expect(page).toContain('data-slot="message-scroller"');
  expect(page).toContain('data-slot="bubble"');
  expect(page).toContain('data-slot="prompt-input"');
  expect(page).toContain("Ollama Cloud · gemma");
  expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(page).toContain("&lt;b&gt;no&lt;/b&gt;");
  expect(page).not.toContain("<script>");
  expect(connectionLabel({ baseURL: "https://ollama.com", apiKey: "secret", model: "gemma", timeoutMs: 1 }))
    .toBe("Ollama Cloud · gemma");
  expect(connectionLabel({ baseURL: "https://api.sprites.dev/v1/gateway/ollama/conn_ol", model: "gemma", timeoutMs: 1 }))
    .toBe("Ollama connector · gemma");
  expect(connectionLabel(undefined)).toBe("Ollama is not connected");
});

test("a web chat thread sends earlier turns and the facts", async () => {
  const facts = "Category Dining: USD 45.00 left.";
  const voice = createVoice({ baseURL: "https://ollama.com", apiKey: "cloud-key", model: "gemma", timeoutMs: 100 }, async (url, init) => {
    expect(url).toBe("https://ollama.com/api/chat");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer cloud-key");
    const messages = JSON.parse(String(init.body)).messages as { role: string; content: string }[];
    expect(messages.map(({ role }) => role)).toEqual(["system", "user", "assistant", "user"]);
    expect(messages[1]?.content).toBe("How much is dining?");
    expect(messages.at(-1)?.content).toContain("OWNER MESSAGE\nAnd now?");
    expect(messages.at(-1)?.content).toContain("FACTS");
    return Response.json({ message: { content: "Dining has USD 45.00 left." } });
  });
  expect(await voice.thread("And now?", facts, [
    { role: "user", content: "How much is dining?" },
    { role: "assistant", content: "Dining has USD 45.00 left." },
  ])).toBe("Dining has USD 45.00 left.");
});

test("the chat log keeps one browser's thread", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-chat-log-"));
  const log = new ChatLog(join(directory, "inbox.sqlite"));
  try {
    log.append("owner-a", "user", "first");
    log.append("owner-a", "assistant", "second");
    log.append("owner-b", "user", "other");
    expect(log.list("owner-a").map(({ role, text }) => [role, text])).toEqual([["user", "first"], ["assistant", "second"]]);
    expect(log.list("missing")).toEqual([]);
    expect(log.threadsFor("owner-a").map(({ channel, title }) => [channel, title])).toEqual([["web", "first"]]);
  } finally {
    log.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("a telegram exchange is its own thread, and a reply does not start another", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-chat-telegram-"));
  const log = new ChatLog(join(directory, "inbox.sqlite"));
  try {
    const books = log.rememberTelegram("USD 18.99 at Juniper Books has no category.", 41);
    const groceries = log.rememberTelegram("Groceries is over.", 42);
    log.rememberOwner("novels for the book club", "tg:90", 41);
    log.rememberTelegram("Wrote it down.", 91, books);
    log.rememberOwner("novels for the book club", "tg:90", 41);
    expect(log.list(books).map(({ role, text }) => [role, text])).toEqual([
      ["assistant", "USD 18.99 at Juniper Books has no category."],
      ["user", "novels for the book club"],
      ["assistant", "Wrote it down."],
    ]);
    expect(log.list(groceries).map(({ role }) => role)).toEqual(["assistant"]);
    expect(log.threadsFor("browser").filter(({ channel }) => channel === "telegram")).toHaveLength(2);
    expect(log.list("browser")).toEqual([]);
  } finally {
    log.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("an existing browser transcript stays one thread", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-chat-migrate-"));
  const path = join(directory, "inbox.sqlite");
  const db = new Database(path);
  db.run(`
    CREATE TABLE chat_message (
      id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      PRIMARY KEY (session_id, id)
    )
  `);
  db.run("INSERT INTO chat_message (id, session_id, role, text) VALUES ('a', 'sess', 'user', 'first'), ('b', 'sess', 'assistant', 'second')");
  db.close();
  const log = new ChatLog(path);
  try {
    expect(log.list("sess").map(({ text }) => text)).toEqual(["first", "second"]);
    log.append("sess", "user", "third");
    expect(log.threadsFor("sess")[0]).toMatchObject({ channel: "web", title: "first" });
    expect(log.list("sess").map(({ text }) => text)).toEqual(["first", "second", "third"]);
  } finally {
    log.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("web chat answers through Ollama and flags an amount that is not in the register", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-chat-app-"));
  const seen: { messages: { role: string; content: string }[] }[] = [];
  const ollama = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body = await request.json() as { messages: { role: string; content: string }[] };
      seen.push(body);
      const question = body.messages.at(-1)?.content ?? "";
      const content = question.includes("invent a number") ? "You have USD 900.00 left." : "Groceries is USD 23.45 over.";
      return Response.json({ message: { content } });
    },
  });
  const config = readConfig({
    PORT: "0",
    STATE_DB: join(directory, "inbox.sqlite"),
    OLLAMA_MODEL: "gemma",
    OLLAMA_URL: `http://127.0.0.1:${ollama.port}`,
  });
  const app = startServer(config);
  try {
    const chat = `${app.origin}/chat`;
    const opened = await fetch(chat);
    const firstCookie = opened.headers.get("Set-Cookie")?.split(";")[0];
    expect(opened.status).toBe(200);
    const empty = await opened.text();
    expect(empty).toContain("Local Ollama · gemma");
    expect(empty).toContain("Ask about the money.");
    expect(empty).toContain('data-slot="message-scroller"');
    expect(await (await fetch(app.origin)).text()).toContain('href="/chat"');

    const send = (message: string, cookie = firstCookie, origin = app.origin) => fetch(chat, {
      method: "POST",
      redirect: "manual",
      headers: {
        Origin: origin,
        "Content-Type": "application/x-www-form-urlencoded",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: new URLSearchParams({ message }),
    });

    expect((await send("Hello", firstCookie, "https://unrelated.example")).status).toBe(403);
    expect((await fetch(chat, { method: "PUT" })).status).toBe(405);
    const blank = await send("   ");
    expect(blank.status).toBe(400);
    expect(await blank.text()).toContain("Write a question first.");
    expect(seen).toHaveLength(0);

    const posted = await send("How is Groceries?");
    expect(posted.status).toBe(303);
    expect(posted.headers.get("Location")).toBe("/chat#end");
    const cookie = posted.headers.get("Set-Cookie")?.split(";")[0];
    expect(cookie).toBe(firstCookie);
    const page = await (await fetch(chat, { headers: { Cookie: cookie! } })).text();
    expect(page).toContain("How is Groceries?");
    expect(page).toContain("Groceries is USD 23.45 over.");
    expect(page).toContain('id="end"');
    expect(seen[0]?.messages.at(-1)?.content).toContain("FACTS");
    expect(seen[0]?.messages.at(-1)?.content).toContain("USD 23.45");

    const invented = await send("Please invent a number", cookie);
    expect(invented.status).toBe(303);
    const after = await (await fetch(chat, { headers: { Cookie: cookie! } })).text();
    expect(after).toContain("Please invent a number");
    expect(after).toContain("Groceries is USD 23.45 over.");
    expect(after).toContain("You have USD 900.00 left.");
    expect(after).toContain("I could not find USD 900.00 in your register.");
    expect(after).toContain('href="https://docs.julius.money/operate/fix-chat/#an-amount-is-not-in-the-register"');
    expect(seen[1]?.messages.map(({ role }) => role)).toEqual(["system", "user", "assistant", "user"]);

    const stranger = await (await fetch(chat)).text();
    expect(stranger).not.toContain("How is Groceries?");
  } finally {
    await app.close();
    ollama.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
});

test("the chat page shows a telegram exchange as its own thread", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-chat-thread-page-"));
  const path = join(directory, "inbox.sqlite");
  const log = new ChatLog(path);
  const threadId = log.rememberTelegram("USD 18.99 at Juniper Books has no category.", 41);
  log.rememberOwner("novels for the book club", "tg:42", 41);
  log.append("other-browser", "user", "secret budget note");
  log.close();
  const app = startServer(readConfig({ PORT: "0", STATE_DB: path }));
  try {
    const opened = await fetch(`${app.origin}/chat`);
    const cookie = opened.headers.get("Set-Cookie")?.split(";")[0];
    const html = await opened.text();
    const href = `/chat?thread=${threadId}`;
    expect(html).toContain("Juniper Books");
    expect(html).toContain(">Telegram<");
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain("<textarea");
    expect(html).not.toContain("novels for the book club");
    expect(html).not.toContain("secret budget note");

    const viewed = await (await fetch(app.origin + href, { headers: { Cookie: cookie! } })).text();
    expect(viewed).toContain("novels for the book club");
    expect(viewed).toContain("USD 18.99 at Juniper Books has no category.");
    expect(viewed).toContain("This conversation happened on Telegram.");
    expect(viewed).not.toContain("<textarea");
    expect(viewed).not.toContain("secret budget note");

    const hidden = await (await fetch(`${app.origin}/chat?thread=other-browser`)).text();
    expect(hidden).not.toContain("secret budget note");

    const posted = await fetch(`${app.origin}/chat?thread=${threadId}`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie! },
      body: new URLSearchParams({ message: "What about groceries?" }),
    });
    expect(posted.status).toBe(303);
    const telegram = await (await fetch(app.origin + href, { headers: { Cookie: cookie! } })).text();
    const web = await (await fetch(`${app.origin}/chat`, { headers: { Cookie: cookie! } })).text();
    expect(telegram).not.toContain('bubble-content">What about groceries?');
    expect(telegram).toContain(">What about groceries?</a>");
    expect(web).toContain('bubble-content">What about groceries?');
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("local dev auto-connects to Qwen 27B for brain and Clef for decision when installed", async () => {
  const withQwenAndClef = async () => Response.json({
    models: [
      { name: "embed-tiny", size: 100, capabilities: ["embedding"] },
      { name: "clef:latest", size: 18_100, capabilities: ["decision", "vision"] },
      { name: "granite4.2:8b", size: 5_000, capabilities: ["completion", "tools"] },
      { name: "qwen3.8-uncensored:27b-q4_K_M", size: 16_800, capabilities: ["completion"] },
      { name: "qwen3.8:27b-mlx", size: 18_200, capabilities: ["completion", "vision", "tools"] },
    ],
  });

  const autoEnv = await resolveLocalOllamaEnv({}, withQwenAndClef);
  const autoConfig = readConfig(autoEnv);
  expect(autoConfig.ollama).toEqual({
    baseURL: "http://127.0.0.1:11434",
    model: "qwen3.8:27b-mlx",
    timeoutMs: 45_000,
  });
  expect(autoConfig.decision).toEqual({
    provider: "ollama-local",
    baseURL: "http://127.0.0.1:11434",
    model: "clef:latest",
    timeoutMs: 45_000,
  });
  expect(connectionLabel(autoConfig.ollama, autoConfig.decision))
    .toBe("Local Ollama · qwen3.8:27b-mlx · Decision · clef:latest");

  // Falls back to smallest completion model when Qwen 27B is not installed.
  const withoutQwen = async () => Response.json({
    models: [
      { name: "embed-tiny", size: 100, capabilities: ["embedding"] },
      { name: "big-chat:70b", size: 40_000, capabilities: ["completion"] },
      { name: "fast-chat:8b", size: 5_000, capabilities: ["completion"] },
    ],
  });
  expect(readConfig(await resolveLocalOllamaEnv({}, withoutQwen)).ollama?.model).toBe("fast-chat:8b");

  // Respects explicit OLLAMA_MODEL, OLLAMA_MODE=off, and DECISION_PROVIDER=off.
  expect((await resolveLocalOllamaEnv({ OLLAMA_MODEL: "custom:1b" }, withQwenAndClef)).OLLAMA_MODEL).toBe("custom:1b");
  expect(readConfig(await resolveLocalOllamaEnv({ OLLAMA_MODE: "off" }, withQwenAndClef)).ollama).toBeUndefined();
  expect(readConfig(await resolveLocalOllamaEnv({ OLLAMA_MODE: "off" }, withQwenAndClef)).decision).toBeUndefined();
  expect(readConfig(await resolveLocalOllamaEnv({ DECISION_PROVIDER: "off" }, withQwenAndClef)).decision).toBeUndefined();

  // Gracefully stays unconnected when local Ollama is down.
  const downEnv = await resolveLocalOllamaEnv({}, async () => { throw new Error("ECONNREFUSED"); });
  expect(readConfig(downEnv).ollama).toBeUndefined();
  expect(readConfig(downEnv).decision).toBeUndefined();
});

test("default /chat uses Studio Stage with Julius face rig, Settings modal, and New chat threads", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-new-chat-"));
  const app = startServer(readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite") }));
  try {
    // Rig assets and interactive UI script serve cleanly; temporary mockup routes are removed.
    for (const path of ["/chat-ui.js", "/rig/julius-face.js", "/rig/rig-core.js", "/rig/traced-base.js", "/rig/julius-face.css"]) {
      expect((await fetch(`${app.origin}${path}`)).status).toBe(200);
    }
    for (const removed of ["/chat-1", "/chat-2", "/chat-6", "/chat1"]) {
      expect((await fetch(`${app.origin}${removed}`)).status).toBe(404);
    }

    // Default /chat renders Studio Stage with <julius-face>, Settings modal, and New chat button.
    const opened = await fetch(`${app.origin}/chat`);
    expect(opened.status).toBe(200);
    const cookie = opened.headers.get("Set-Cookie")!.split(";")[0]!;
    const initialHtml = await opened.text();
    expect(initialHtml).toContain("<julius-face");
    expect(initialHtml).toContain('src="/chat-ui.js"');
    expect(initialHtml).toContain('data-omit-who="true"');
    expect(initialHtml).toContain("data-settings-modal");
    expect(initialHtml).toContain('action="/chat/new"');

    // Send a message in the first thread.
    const firstPost = await fetch(`${app.origin}/chat`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ message: "First thread about Groceries" }),
    });
    expect(firstPost.status).toBe(303);
    expect(firstPost.headers.get("Location")).toBe("/chat#end");

    // Start a brand-new chat via POST /chat/new.
    expect((await fetch(`${app.origin}/chat/new`, { method: "GET" })).status).toBe(405);
    expect((await fetch(`${app.origin}/chat/new`, {
      method: "POST",
      headers: { Origin: "https://evil.example", Cookie: cookie },
    })).status).toBe(403);

    const created = await fetch(`${app.origin}/chat/new`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, Cookie: cookie },
    });
    expect(created.status).toBe(303);
    const secondHref = created.headers.get("Location")!;
    expect(secondHref).toMatch(/^\/chat\?thread=[0-9a-f-]{36}$/);

    // Clicking New chat again while the newest thread is still empty reuses it rather than spamming blanks.
    const createdAgain = await fetch(`${app.origin}/chat/new`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, Cookie: cookie },
    });
    expect(createdAgain.headers.get("Location")).toBe(secondHref);

    // The new chat starts clean, lists the previous thread in the sidebar, and posts to its own thread URL.
    const emptySecond = await (await fetch(`${app.origin}${secondHref}`, { headers: { Cookie: cookie } })).text();
    expect(emptySecond).toContain("Ask about the money.");
    expect(emptySecond).toContain("First thread about Groceries");
    expect(emptySecond).toContain(`action="${secondHref}"`);

    const secondPost = await fetch(`${app.origin}${secondHref}`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ message: "Second thread about Dining" }),
    });
    expect(secondPost.status).toBe(303);
    expect(secondPost.headers.get("Location")).toBe(`${secondHref}#end`);

    const afterSecond = await (await fetch(`${app.origin}${secondHref}`, { headers: { Cookie: cookie } })).text();
    expect(afterSecond).toContain("Second thread about Dining");
    expect(afterSecond).not.toContain('bubble-content">First thread about Groceries');
    expect(afterSecond).not.toContain('<p class="who">Julius</p>');
    expect(afterSecond).not.toContain('class="msg-avatar"');

    // Another browser cannot read this browser's new web thread.
    const stranger = await (await fetch(`${app.origin}${secondHref}`)).text();
    expect(stranger).not.toContain("Second thread about Dining");
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("chat page has no duplicate desktop New chat button and renders rich shadcn UI elements safely", () => {
  const richReply = [
    "Corner Market is the biggest charge on the register.",
    "",
    "```tidbits",
    "Top charge | USD 58.40 | Corner Market",
    "Over budget | USD 23.45 | Groceries",
    "Most room left | USD 45.00 | Dining",
    "```",
    "",
    "| Payee | Date | Amount | Status |",
    "| --- | --- | ---: | --- |",
    "| Corner Market | 2026-11-25 | USD 58.40 | Over |",
    "| Juniper Books | 2026-11-24 | USD 18.99 | No category |",
    "",
    "```chart",
    "title: November spending",
    "Corner Market | USD 58.40 | over",
    "Juniper Books | USD 18.99 | neutral",
    "Daybreak Cafe | USD 12.75 | neutral",
    "```",
    "",
    "> **Groceries** is over by USD 23.45.",
  ].join("\n");

  const page = renderChat({
    messages: [
      { id: "1", role: "user", text: "Where did I spend the most?" },
      { id: "2", role: "assistant", text: richReply },
    ],
    connection: "Local Ollama · mimo-v2.6:9b",
  });

  // Only one desktop rail button + one mobile-only button; none inside .canvas-head.
  const canvasHead = page.slice(page.indexOf('<header class="canvas-head">'), page.indexOf("</header>") + 9);
  expect(canvasHead).not.toContain("/chat/new");
  expect(page.match(/action="\/chat\/new"/g)?.length).toBe(2);

  // Rich shadcn UI slots render properly.
  expect(page).toContain('data-slot="tidbits"');
  expect(page).toContain('data-slot="tidbit-value">USD 58.40<');
  expect(page).toContain('data-slot="table-wrap"');
  expect(page).toContain('data-slot="table"');
  expect(page).toContain('data-slot="badge" data-tone="over">Over<');
  expect(page).toContain('data-slot="badge" data-tone="neutral">No category<');
  expect(page).toContain('data-slot="chart"');
  expect(page).toContain('data-slot="chart-bar"');
  expect(page).toContain('data-slot="callout" data-tone="over"');
  expect(page).toContain("<strong>Groceries</strong>");
  expect(page).not.toContain("<script>");

  // XSS inside tables, charts, tidbits, and callouts is always escaped.
  const hostile = renderAssistantContent([
    "| Item | Amount |",
    "| --- | --- |",
    "| <script>alert(1)</script> | USD 10.00 |",
    "",
    "```chart",
    'title: <img src=x onerror=alert(1)>',
    '<b>Bad</b> | USD 10.00 | over',
    "```",
    "",
    "> <svg onload=alert(1)>",
  ].join("\n"));
  expect(hostile).not.toContain("<script>");
  expect(hostile).not.toContain("<img");
  expect(hostile).not.toContain("<svg");
  expect(hostile).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(hostile).toContain("&lt;img src=x onerror=alert(1)&gt;");

  // Unfenced chart/tidbits blocks emitted by smaller local models also render cleanly.
  const unfenced = renderAssistantContent([
    "chart",
    "title: November categories",
    "Groceries | $23.45 | over",
    "Dining | $45.00 | left",
    "",
    "tidbits",
    "Top charge | $58.40 | Corner Market",
  ].join("\n"));
  expect(unfenced).toContain('data-slot="chart"');
  expect(unfenced).toContain("November categories");
  expect(unfenced).toContain('data-slot="tidbits"');
  expect(unfenced).toContain("Corner Market");

  // Grounding for web chat allows rich blocks with verbatim FACTS numbers and rejects links, HTML, or invented numbers.
  const facts = [
    "Today is 2026-11-30. Budget month 2026-11.",
    "Category Groceries: USD 23.45 over.",
    "Category Dining: USD 45.00 left.",
    "2026-11-25: USD 58.40 at Corner Market, Groceries.",
    "2026-11-24: USD 18.99 at Juniper Books, no category.",
    "2026-11-20: USD 12.75 at Daybreak Cafe, no category.",
  ].join("\n");
  expect(isGroundedThread(richReply, facts)).toBeTrue();
  expect(isGroundedThread(`${richReply}\nTotal: USD 90.14`, facts)).toBeFalse();
  expect(isGroundedThread("See https://example.com.", facts)).toBeFalse();
  expect(isGroundedThread("<b>Groceries</b> is USD 23.45 over.", facts)).toBeFalse();
});
