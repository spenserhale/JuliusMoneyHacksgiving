import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DecisionConfig, Judge } from "./decision";
import type { ChatTurn, OllamaConfig, Voice } from "./ollama";
import { escapeHtml } from "./page";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

export interface ThreadSummary {
  id: string;
  channel: "web" | "telegram";
  title: string;
}

const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxQuestion = 1_000;
const maxStored = 100;

/** Names the Ollama and decision connections without exposing a key or a gateway URL. */
export function connectionLabel(ollama?: OllamaConfig, decision?: DecisionConfig): string {
  const brain = !ollama ? "Ollama is not connected"
    : ollama.baseURL === "https://ollama.com" ? `Ollama Cloud · ${ollama.model}`
    : ollama.baseURL.startsWith("https://api.sprites.dev/v1/gateway/") ? `Ollama connector · ${ollama.model}`
    : `Local Ollama · ${ollama.model}`;
  if (!decision) return brain;
  const judge = decision.baseURL.startsWith("https://api.sprites.dev/v1/gateway/")
    ? `Decision connector · ${decision.model}`
    : decision.provider === "typesafe"
      ? `TypeSafe · ${decision.model}`
      : `Decision · ${decision.model}`;
  return `${brain} · ${judge}`;
}

/** What Julius says when the model is absent, down, or not allowed to answer. */
export function fallbackReply(openCount: number): string {
  const waiting = openCount === 0
    ? "Nothing is waiting on you."
    : openCount === 1
      ? "1 check-in needs your answer."
      : `${openCount} check-ins need your answer.`;
  return `${waiting} I can only read the register from here. The inbox has what is open.`;
}

export async function ownerReply({
  voice, judge, facts, history, question, openCount,
}: {
  voice?: Voice;
  judge?: Judge;
  facts?: string;
  history: ChatTurn[];
  question: string;
  openCount: number;
}): Promise<string> {
  const fallback = fallbackReply(openCount);
  if (!voice || !facts) return fallback;
  try {
    const answer = voice.thread
      ? await voice.thread(question, facts, history)
      : await voice.answer(question, facts);
    if (answer && (!judge || await judge.supports(facts, answer))) return answer;
  } catch {
    console.error("Web chat reply failed. Using the fallback.");
  }
  return fallback;
}

export function chatSession(cookie: string | null): string | undefined {
  if (!cookie) return;
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== "julius_chat") continue;
    try {
      const value = decodeURIComponent(rest.join("=")).toLowerCase();
      return sessionPattern.test(value) ? value : undefined;
    } catch {
      return;
    }
  }
}

export function chatCookie(id: string, secure: boolean): string {
  const base = `julius_chat=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`;
  return secure ? `${base}; Secure` : base;
}

export async function readChatPost(request: Request): Promise<{ message: string } | { error: string; draft: string }> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0];
  if (contentType !== "application/x-www-form-urlencoded") {
    return { error: "Send the question from the chat page.", draft: "" };
  }
  const draft = new URLSearchParams(await request.text()).get("message") ?? "";
  const message = draft.trim();
  if (!message) return { error: "Write a question first.", draft };
  if (message.length > maxQuestion) return { error: "Keep the question under 1000 characters.", draft: message.slice(0, maxQuestion) };
  return { message };
}

function clip(text: string, fallback: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return fallback;
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/**
 * Web chats and Telegram exchanges share the inbox database.
 * Each Telegram check-in is its own thread. A browser cookie still sees only its own web thread.
 */
export class ChatLog {
  private readonly db: Database;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path, { strict: true });
    this.db.run("PRAGMA busy_timeout = 5000");
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA synchronous = FULL");
    this.migrate();
  }

  /** The signed-in browser's web thread, then each Telegram exchange, newest first. */
  threadsFor(sessionId: string): ThreadSummary[] {
    const web = this.db.query<ThreadSummary, [string]>(`
      SELECT id, channel, title FROM chat_thread WHERE id = ? AND channel = 'web'
    `).get(sessionId) ?? { id: sessionId, channel: "web" as const, title: "Chat" };
    const telegram = this.db.query<ThreadSummary, []>(`
      SELECT id, channel, title FROM chat_thread
      WHERE channel = 'telegram'
      ORDER BY COALESCE((SELECT MAX(rowid) FROM chat_message WHERE thread_id = chat_thread.id), 0) DESC, rowid DESC
    `).all();
    return [web, ...telegram];
  }

  list(threadId: string): ChatMessage[] {
    return this.db.query<ChatMessage, [string]>(`
      SELECT id, role, text FROM chat_message WHERE thread_id = ? ORDER BY rowid
    `).all(threadId);
  }

  isTelegram(id: string): boolean {
    if (!sessionPattern.test(id)) return false;
    return this.db.query("SELECT 1 FROM chat_thread WHERE id = ? AND channel = 'telegram'").get(id) !== null;
  }

  append(sessionId: string, role: ChatMessage["role"], text: string): void {
    this.db.transaction(() => {
      this.db.query("INSERT OR IGNORE INTO chat_thread (id, channel, title) VALUES (?, 'web', 'Chat')").run(sessionId);
      if (role === "user") {
        const current = this.db.query<{ title: string }, [string]>("SELECT title FROM chat_thread WHERE id = ?").get(sessionId);
        if (current?.title === "Chat") {
          this.db.query("UPDATE chat_thread SET title = ? WHERE id = ?").run(clip(text, "Chat"), sessionId);
        }
      }
      this.insertMessage(sessionId, role, text);
    }).immediate();
  }

  /** Julius sent a Telegram message. Continues `threadId` when this is his reply in that exchange. */
  rememberTelegram(text: string, messageId: number, threadId?: string): string {
    const key = `tg:${messageId}`;
    return this.db.transaction(() => {
      const existing = this.threadByKey(key);
      if (existing) return existing;
      const continueId = threadId && this.isTelegram(threadId) ? threadId : undefined;
      const id = continueId ?? randomUUID();
      if (!continueId) {
        this.db.query("INSERT INTO chat_thread (id, channel, title) VALUES (?, 'telegram', ?)").run(id, clip(text, "Telegram"));
      }
      this.insertMessage(id, "assistant", text, key);
      return id;
    }).immediate();
  }

  /** The owner answered on Telegram. A reply joins the thread of the message they answered. */
  rememberOwner(text: string, externalKey: string, replyToMessageId?: number): string {
    return this.db.transaction(() => {
      const existing = this.threadByKey(externalKey);
      if (existing) return existing;
      const joined = replyToMessageId !== undefined ? this.threadByKey(`tg:${replyToMessageId}`) : undefined;
      const id = joined ?? randomUUID();
      if (!joined) {
        this.db.query("INSERT INTO chat_thread (id, channel, title) VALUES (?, 'telegram', ?)").run(id, clip(text, "Telegram"));
      }
      this.insertMessage(id, "user", text, externalKey);
      return id;
    }).immediate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS chat_thread (
        id TEXT PRIMARY KEY NOT NULL,
        channel TEXT NOT NULL,
        title TEXT NOT NULL
      )
    `);
    const names = new Set(this.db.query<{ name: string }, []>("PRAGMA table_info(chat_message)").all().map(({ name }) => name));
    if (names.has("thread_id")) {
      this.db.run("CREATE INDEX IF NOT EXISTS chat_message_thread ON chat_message(thread_id)");
      return;
    }
    this.db.transaction(() => {
      this.db.run(`
        CREATE TABLE chat_message_next (
          id TEXT PRIMARY KEY NOT NULL,
          thread_id TEXT NOT NULL,
          role TEXT NOT NULL,
          text TEXT NOT NULL,
          external_key TEXT UNIQUE
        )
      `);
      if (names.has("session_id")) {
        this.db.run(`
          INSERT INTO chat_thread (id, channel, title)
          SELECT session_id, 'web',
            COALESCE((
              SELECT CASE WHEN length(text) > 80 THEN substr(text, 1, 79) || '…' ELSE text END
              FROM chat_message AS earlier
              WHERE earlier.session_id = chat_message.session_id AND earlier.role = 'user'
              ORDER BY earlier.rowid LIMIT 1
            ), 'Chat')
          FROM chat_message
          GROUP BY session_id
        `);
        this.db.run(`
          INSERT INTO chat_message_next (id, thread_id, role, text)
          SELECT id, session_id, role, text FROM chat_message ORDER BY rowid
        `);
        this.db.run("DROP TABLE chat_message");
      }
      this.db.run("ALTER TABLE chat_message_next RENAME TO chat_message");
      this.db.run("CREATE INDEX chat_message_thread ON chat_message(thread_id)");
    }).immediate();
  }

  private threadByKey(externalKey: string): string | undefined {
    return this.db.query<{ thread_id: string }, [string]>(
      "SELECT thread_id FROM chat_message WHERE external_key = ?",
    ).get(externalKey)?.thread_id;
  }

  private insertMessage(threadId: string, role: ChatMessage["role"], text: string, externalKey?: string): void {
    const { changes } = this.db.query(`
      INSERT INTO chat_message (id, thread_id, role, text, external_key) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(external_key) DO NOTHING
    `).run(randomUUID(), threadId, role, text, externalKey ?? null);
    if (!changes) return;
    this.db.query(`
      DELETE FROM chat_message
      WHERE thread_id = ? AND rowid NOT IN (
        SELECT rowid FROM chat_message WHERE thread_id = ? ORDER BY rowid DESC LIMIT ?
      )
    `).run(threadId, threadId, maxStored);
  }
}

function messageRow(message: ChatMessage, anchor: boolean): string {
  const id = anchor ? ' id="end"' : "";
  if (message.role === "user") {
    return `<article data-slot="message" data-align="end"${id}>
      <div data-slot="message-content">
        <div data-slot="bubble" data-variant="muted">
          <p data-slot="bubble-content">${escapeHtml(message.text)}</p>
        </div>
      </div>
    </article>`;
  }
  return `<article data-slot="message" data-align="start"${id}>
    <div data-slot="message-content">
      <p class="who">Julius</p>
      <div data-slot="bubble">
        <p data-slot="bubble-content">${escapeHtml(message.text)}</p>
      </div>
    </div>
  </article>`;
}

function threadNav(threads: ThreadSummary[], activeId: string): string {
  if (!threads.length) return "";
  const web = threads.filter((thread) => thread.channel === "web");
  const telegram = threads.filter((thread) => thread.channel === "telegram");
  const link = (thread: ThreadSummary) => {
    const href = thread.channel === "web" ? "/chat" : `/chat?thread=${thread.id}`;
    const current = thread.id === activeId ? ' aria-current="page"' : "";
    return `<a href="${href}"${current}>${escapeHtml(thread.title)}</a>`;
  };
  return `<nav class="threads" aria-label="Conversations">
    ${web.map(link).join("")}
    ${telegram.length ? `<p class="channel">Telegram</p>${telegram.map(link).join("")}` : ""}
  </nav>`;
}

/** The shadcn chat composition: a message scroller, message rows, bubbles, and a prompt field. */
export function renderChat({
  messages, threads = [], activeId = "", connection, draft = "", error, readOnly = false,
  signedIn = false, pushEnabled = false, devReload = false,
}: {
  messages: ChatMessage[];
  threads?: ThreadSummary[];
  activeId?: string;
  connection: string;
  draft?: string;
  error?: string;
  readOnly?: boolean;
  signedIn?: boolean;
  pushEnabled?: boolean;
  devReload?: boolean;
}): string {
  const thread = messages.length
    ? messages.map((message, index) => messageRow(message, index === messages.length - 1)).join("")
    : `<div class="empty" id="end">
        <p class="who">Julius</p>
        <h2>Ask about the money.</h2>
        <p>I read the register and answer from it. I do not change the budget.</p>
      </div>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#35543f">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Julius">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="apple-touch-icon" href="/icon.png">
  <title>Chat · Julius Money</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; height: 100dvh; display: flex; flex-direction: column; overflow: hidden;
      color: #25251e; background: #f6f2e9; font: 1rem/1.55 system-ui, sans-serif;
    }
    p { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    a { color: #35543f; font-weight: 650; }
    a:focus-visible, button:focus-visible, textarea:focus-visible { outline: 3px solid #ae5c26; outline-offset: 3px; }
    .top {
      display: flex; align-items: center; justify-content: space-between; gap: 1rem;
      padding: .85rem 1rem; background: #fffdfa; border-bottom: 1px solid #ded7ca;
    }
    .top-meta { text-align: right; }
    .top-links { display: flex; align-items: center; justify-content: flex-end; gap: .75rem; margin-top: .15rem; }
    .logout { margin: 0; padding: 0; border: 0; background: transparent; width: auto; display: inline; }
    .link-btn {
      background: transparent; color: #5c5b50; padding: 0; min-height: auto;
      font-weight: 650; text-decoration: underline; border-radius: 0;
    }
    .link-btn:hover { background: transparent; color: #25251e; }
    .push-bar {
      display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap;
      padding: .55rem 1rem; background: #f1ece0; border-bottom: 1px solid #ded7ca;
    }
    .push-status { font-size: .88rem; color: #5c5b50; }
    .push-status[data-error="true"] { color: #922d14; font-weight: 650; }
    .push-actions { display: flex; gap: .45rem; flex-wrap: wrap; }
    .push-actions button { min-height: 34px; padding: .3rem .7rem; font-size: .85rem; border-radius: .5rem; }
    .secondary { background: transparent; color: #35543f; box-shadow: inset 0 0 0 1px #35543f; }
    .secondary:hover { background: #e4efe3; }
    [hidden] { display: none !important; }
    .brand { color: #35543f; font-weight: 700; }
    h1 { margin: .1rem 0 0; font: 500 1.45rem/1.1 Georgia, serif; }
    .muted, .who { color: #5c5b50; }
    .who { margin-bottom: .2rem; font-size: .8rem; font-weight: 700; letter-spacing: .02em; }
    .shell { flex: 1; min-height: 0; display: flex; }
    .threads {
      width: 15rem; flex: none; overflow: auto; padding: .75rem;
      background: #fffdfa; border-right: 1px solid #ded7ca;
    }
    .threads a {
      display: block; margin-top: .25rem; padding: .4rem .55rem; border-radius: .55rem;
      color: inherit; font-weight: 650; text-decoration: none;
    }
    .threads a[aria-current="page"] { background: #e4efe3; }
    .channel { margin: .9rem 0 0; color: #5c5b50; font-size: .75rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
    .message-scroller { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
    .message-scroller-viewport { flex: 1; overflow-y: auto; overscroll-behavior: contain; }
    .message-scroller-content {
      width: min(100% - 2rem, 44rem); min-height: 100%; margin: 0 auto;
      display: flex; flex-direction: column; gap: 1.15rem; padding: 1.25rem 0 1.5rem;
    }
    .empty { margin: auto; text-align: center; }
    .empty h2 { margin: .2rem 0 .4rem; font: 500 2rem/1.15 Georgia, serif; }
    .empty p:last-child { color: #5c5b50; }
    [data-slot="message"][data-align="end"] { display: flex; justify-content: flex-end; }
    [data-slot="bubble"][data-variant="muted"] {
      max-width: min(100%, 32rem); padding: .7rem .95rem;
      color: #1d3326; background: #e4efe3; border-radius: 1rem 1rem .3rem 1rem;
    }
    [data-align="start"] [data-slot="bubble"] { max-width: min(100%, 38rem); }
    .composer { background: #fffdfa; border-top: 1px solid #ded7ca; padding: .75rem 1rem 1rem; }
    .composer form {
      width: min(100%, 44rem); margin: 0 auto; display: flex; align-items: flex-end; gap: .5rem;
      padding: .35rem .35rem .35rem .85rem; background: #fff; border: 1px solid #82796a; border-radius: 1rem;
    }
    textarea {
      flex: 1; width: 100%; min-height: 44px; max-height: 8rem; padding: .55rem 0; resize: vertical;
      border: 0; background: transparent; color: inherit; font: inherit;
    }
    button {
      color: white; background: #35543f; border: 0; border-radius: .7rem;
      min-height: 44px; padding: .55rem 1rem; font: inherit; font-weight: 650; cursor: pointer;
    }
    button:hover { background: #263f2e; }
    .error { width: min(100%, 44rem); margin: .55rem auto 0; color: #922d14; font-weight: 650; }
    .telegram-note { width: min(100%, 44rem); margin: 0 auto; color: #5c5b50; }
    @media (max-width: 720px) {
      .shell { flex-direction: column; }
      .threads { width: auto; max-height: 8.5rem; border-right: 0; border-bottom: 1px solid #ded7ca; }
    }
    .sr-only {
      position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
      overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
    }
  </style>
</head>
<body>
  <header class="top">
    <div>
      <p class="brand">Julius Money</p>
      <h1>Chat</h1>
    </div>
    <div class="top-meta">
      <p class="muted">${escapeHtml(connection)}</p>
      <div class="top-links">
        <a href="/">Inbox</a>
        ${signedIn ? '<form class="logout" method="post" action="/logout"><button class="link-btn" type="submit">Sign out</button></form>' : ""}
      </div>
    </div>
  </header>
  ${pushEnabled ? `<div class="push-bar" data-push-controls>
    <p class="push-status" data-push-status>Checking push alert status…</p>
    <div class="push-actions">
      <button type="button" data-push-enable hidden>Enable push alerts</button>
      <button type="button" class="secondary" data-push-test hidden>Test alert</button>
      <button type="button" class="secondary" data-push-disable hidden>Turn off</button>
    </div>
  </div>` : ""}
  <div class="shell">
    ${threadNav(threads, activeId)}
    <div data-slot="message-scroller" class="message-scroller">
      <div data-slot="message-scroller-viewport" class="message-scroller-viewport" tabindex="0">
        <div data-slot="message-scroller-content" class="message-scroller-content" role="log" aria-live="polite" aria-relevant="additions">
          ${thread}
        </div>
      </div>
    </div>
  </div>
  <div class="composer" data-slot="prompt-input">
    ${readOnly
      ? `<p class="telegram-note">This conversation happened on Telegram.</p><p class="telegram-note"><a href="/chat">Back to your chat</a></p>`
      : `<form method="post" action="/chat">
      <label class="sr-only" for="message">Message</label>
      <textarea id="message" name="message" maxlength="${maxQuestion}" rows="2" required autofocus placeholder="Ask about the budget">${escapeHtml(draft)}</textarea>
      <button type="submit">Send</button>
    </form>
    ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}`}
  </div>
  ${pushEnabled ? '<script src="/push-client.js" defer></script>' : ""}
  ${devReload ? '<script src="/dev-reload.js" defer></script>' : ""}
</body>
</html>`;
}
