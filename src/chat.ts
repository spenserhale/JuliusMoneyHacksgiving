import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DecisionConfig } from "./decision";
import type { EffortTier } from "./effort";
import type { OllamaConfig } from "./ollama";
import { fixChatUrl, renderNotice } from "./chat-reply";
import { renderAssistantContent } from "./chat-rich";
import { escapeHtml } from "./page";
import { gearIconSvg, studioHead, studioRail, studioSettings, studioStyles, type StudioDemo } from "./studio";

export interface ChatMessage {
  id: string;
  /** A notice is a problem code that `renderNotice` turns into a sentence and links. */
  role: "user" | "assistant" | "notice";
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

const starterPrompts = [
  "How is Groceries doing?",
  "What check-ins are open?",
  "Any renewals coming up?",
  "Where did I spend the most?",
];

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

export async function readChatPost(
  request: Request,
): Promise<{ message: string; effort: string | null } | { error: string; draft: string }> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0];
  if (contentType !== "application/x-www-form-urlencoded") {
    return { error: "Send the question from the chat page.", draft: "" };
  }
  const form = new URLSearchParams(await request.text());
  const draft = form.get("message") ?? "";
  const message = draft.trim();
  if (!message) return { error: "Write a question first.", draft };
  if (message.length > maxQuestion) return { error: "Keep the question under 1000 characters.", draft: message.slice(0, maxQuestion) };
  return { message, effort: form.get("effort") };
}

function clip(text: string, fallback: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return fallback;
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/**
 * Web chats and Telegram exchanges share the inbox database.
 * Each browser cookie can own multiple web threads (via "New chat") while keeping other browsers private.
 * Each Telegram check-in is its own read-only thread.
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

  /** The signed-in browser's web threads (newest first, with an empty new chat at top), then Telegram exchanges. */
  threadsFor(sessionId: string): ThreadSummary[] {
    const web = this.db.query<ThreadSummary, [string]>(`
      SELECT id, channel, title FROM chat_thread
      WHERE channel = 'web' AND owner_session = ?
      ORDER BY
        CASE WHEN (SELECT MAX(rowid) FROM chat_message WHERE thread_id = chat_thread.id) IS NULL THEN 1 ELSE 0 END DESC,
        COALESCE((SELECT MAX(rowid) FROM chat_message WHERE thread_id = chat_thread.id), 0) DESC,
        rowid DESC
    `).all(sessionId);
    const webList = web.length ? web : [{ id: sessionId, channel: "web" as const, title: "New chat" }];
    const telegram = this.db.query<ThreadSummary, []>(`
      SELECT id, channel, title FROM chat_thread
      WHERE channel = 'telegram'
      ORDER BY COALESCE((SELECT MAX(rowid) FROM chat_message WHERE thread_id = chat_thread.id), 0) DESC, rowid DESC
    `).all();
    return [...webList, ...telegram];
  }

  /** Returns the browser's most recently active web thread, or its default session thread if none exist. */
  latestWebThread(sessionId: string): string {
    const latest = this.db.query<{ id: string }, [string]>(`
      SELECT id FROM chat_thread
      WHERE channel = 'web' AND owner_session = ?
      ORDER BY
        CASE WHEN (SELECT MAX(rowid) FROM chat_message WHERE thread_id = chat_thread.id) IS NULL THEN 1 ELSE 0 END DESC,
        COALESCE((SELECT MAX(rowid) FROM chat_message WHERE thread_id = chat_thread.id), 0) DESC,
        rowid DESC
      LIMIT 1
    `).get(sessionId);
    return latest?.id ?? sessionId;
  }

  /** Starts a fresh web thread for this browser (reusing an existing empty newest thread if already blank). */
  createWebThread(sessionId: string): string {
    return this.db.transaction(() => {
      const existingEmpty = this.db.query<{ id: string }, [string]>(`
        SELECT t.id FROM chat_thread t
        WHERE t.channel = 'web' AND t.owner_session = ?
          AND NOT EXISTS (SELECT 1 FROM chat_message m WHERE m.thread_id = t.id)
        ORDER BY t.rowid DESC
        LIMIT 1
      `).get(sessionId);
      if (existingEmpty) return existingEmpty.id;
      const id = randomUUID();
      this.db.query(
        "INSERT INTO chat_thread (id, channel, title, owner_session) VALUES (?, 'web', 'New chat', ?)",
      ).run(id, sessionId);
      return id;
    }).immediate();
  }

  /** One thread per check-in and browser, opened with Julius's question already in it. */
  openCard(cardId: string, sessionId: string, text: string, notice: string): string {
    const key = `card:${cardId}:${sessionId}`;
    return this.db.transaction(() => {
      const existing = this.threadByKey(key);
      if (existing) return existing;
      const id = randomUUID();
      this.db.query("INSERT INTO chat_thread (id, channel, title, owner_session) VALUES (?, 'web', ?, ?)")
        .run(id, clip(text, "Check-in"), sessionId);
      this.insertMessage(id, "assistant", text, key);
      this.insertMessage(id, "notice", notice);
      return id;
    }).immediate();
  }

  /** The check-in a thread was opened for. */
  cardOf(threadId: string): string | undefined {
    return this.db.query<{ key: string }, [string]>(
      "SELECT external_key AS key FROM chat_message WHERE thread_id = ? AND external_key LIKE 'card:%'",
    ).get(threadId)?.key.split(":")[1];
  }

  isWebThreadOf(threadId: string, sessionId: string): boolean {
    if (threadId === sessionId) return true;
    if (!sessionPattern.test(threadId)) return false;
    return this.db.query(
      "SELECT 1 FROM chat_thread WHERE id = ? AND channel = 'web' AND owner_session = ?",
    ).get(threadId, sessionId) !== null;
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

  append(threadId: string, role: ChatMessage["role"], text: string, ownerSession = threadId): void {
    this.db.transaction(() => {
      this.db.query(
        "INSERT OR IGNORE INTO chat_thread (id, channel, title, owner_session) VALUES (?, 'web', 'New chat', ?)",
      ).run(threadId, ownerSession);
      if (role === "user") {
        const current = this.db.query<{ title: string }, [string]>("SELECT title FROM chat_thread WHERE id = ?").get(threadId);
        if (current?.title === "Chat" || current?.title === "New chat") {
          this.db.query("UPDATE chat_thread SET title = ? WHERE id = ?").run(clip(text, "New chat"), threadId);
        }
      }
      this.insertMessage(threadId, role, text);
    }).immediate();
  }

  /** Julius spoke first. Each browser that opens the alert gets the message as a chat it can answer, once. */
  openOutreach(sessionId: string, outreachId: string, text: string): string {
    const key = `outreach:${outreachId}:${sessionId}`;
    return this.db.transaction(() => {
      const existing = this.threadByKey(key);
      if (existing) return existing;
      const id = randomUUID();
      this.db.query("INSERT INTO chat_thread (id, channel, title, owner_session) VALUES (?, 'web', ?, ?)")
        .run(id, clip(text, "Julius"), sessionId);
      this.insertMessage(id, "assistant", text, key);
      return id;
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
        title TEXT NOT NULL,
        owner_session TEXT
      )
    `);
    const threadCols = new Set(
      this.db.query<{ name: string }, []>("PRAGMA table_info(chat_thread)").all().map(({ name }) => name),
    );
    if (!threadCols.has("owner_session")) {
      this.db.run("ALTER TABLE chat_thread ADD COLUMN owner_session TEXT");
    }
    this.db.run("UPDATE chat_thread SET owner_session = id WHERE channel = 'web' AND owner_session IS NULL");
    this.db.run("CREATE INDEX IF NOT EXISTS chat_thread_owner ON chat_thread(owner_session)");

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
          INSERT INTO chat_thread (id, channel, title, owner_session)
          SELECT session_id, 'web',
            COALESCE((
              SELECT CASE WHEN length(text) > 80 THEN substr(text, 1, 79) || '…' ELSE text END
              FROM chat_message AS earlier
              WHERE earlier.session_id = chat_message.session_id AND earlier.role = 'user'
              ORDER BY earlier.rowid LIMIT 1
            ), 'Chat'),
            session_id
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

const plusIconSvg = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 5v14"></path><path d="M5 12h14"></path>
</svg>`;

const brainIconSvg = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"></path>
  <path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"></path>
  <path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"></path>
  <path d="M17.599 6.5a3 3 0 0 0 .399-1.375"></path><path d="M6.003 5.125A3 3 0 0 0 6.401 6.5"></path>
  <path d="M3.477 10.896a4 4 0 0 1 .585-.396"></path><path d="M19.938 10.5a4 4 0 0 1 .585.396"></path>
  <path d="M6 18a4 4 0 0 1-1.967-.516"></path><path d="M19.967 17.484A4 4 0 0 1 18 18"></path>
</svg>`;

/** The brain button and its slider. The slider is a form field, so each question carries its own effort. */
function effortSlider(tiers: readonly EffortTier[], index: number): string {
  const tier = tiers[index];
  if (!tier) return "";
  const attr = (text: string) => escapeHtml(text).replaceAll('"', "&quot;");
  const top = tiers.length - 1;
  return `<details class="effort" data-effort data-level="${index}">
              <summary aria-label="Effort: ${attr(tier.label)}" title="Effort">${brainIconSvg}</summary>
              <div class="effort-panel">
                <p class="effort-label" data-effort-label>${escapeHtml(tier.label)}</p>
                <p class="effort-name" data-effort-name>${escapeHtml(tier.name)}</p>
                <div class="effort-track" style="--at:${index / top}">
                  <span class="effort-stops" aria-hidden="true">${tiers.map(({ label, name }) =>
                    `<i data-label="${attr(label)}" data-name="${attr(name)}"></i>`).join("")}</span>
                  <input type="range" name="effort" min="0" max="${top}" step="1" value="${index}" autocomplete="off" aria-label="Effort" aria-valuetext="${attr(`${tier.label}, ${tier.name}`)}">
                </div>
              </div>
            </details>`;
}

function messageRow(message: ChatMessage, index: number, isLast: boolean, question?: string): string {
  const id = isLast ? ' id="end"' : "";
  const delay = Math.min(index, 8) * 35;
  if (message.role === "user") {
    return `<article class="msg-row" style="--delay:${delay}ms" data-slot="message" data-align="end"${id}>
      <div data-slot="message-content">
        <div data-slot="bubble" data-variant="muted">
          <p data-slot="bubble-content">${escapeHtml(message.text)}</p>
        </div>
      </div>
    </article>`;
  }
  return `<article class="msg-row" style="--delay:${delay}ms" data-slot="message" data-align="start"${id}>
    <div data-slot="message-content">
      <div data-slot="bubble">
        ${message.role === "notice" ? renderNotice(message.text, question) : renderAssistantContent(message.text)}
      </div>
    </div>
  </article>`;
}

function threadHref(thread: ThreadSummary, defaultSessionId?: string): string {
  if (thread.channel === "web" && thread.id === defaultSessionId) return "/chat";
  return `/chat?thread=${thread.id}`;
}

function promptChips(): string {
  return `<div class="prompt-chips" aria-label="Suggested questions">
    ${starterPrompts.map((prompt) =>
      `<button type="button" class="chip" data-prompt-chip="${escapeHtml(prompt)}">${escapeHtml(prompt)}</button>`).join("")}
  </div>`;
}

/** Studio Stage chat layout with live <julius-face> rig, New chat support, and Settings modal. */
export function renderChat({
  messages, threads = [], activeId = "", defaultSessionId = "", connection, draft = "", error, readOnly = false,
  signedIn = false, pushEnabled = false, devReload = false, formAction = "/chat", efforts = [], effort = 0,
  pending = 0, catchUp = false, ownerName, changes = false, demo,
}: {
  messages: ChatMessage[];
  threads?: ThreadSummary[];
  activeId?: string;
  defaultSessionId?: string;
  connection: string;
  draft?: string;
  error?: string;
  readOnly?: boolean;
  signedIn?: boolean;
  pushEnabled?: boolean;
  devReload?: boolean;
  formAction?: string;
  efforts?: readonly EffortTier[];
  /** Index into efforts. */
  effort?: number;
  /** Check-ins waiting in the inbox, for the sidebar. */
  pending?: number;
  catchUp?: boolean;
  ownerName?: string;
  /** The owner has turned changes on, so he can ask to make one. */
  changes?: boolean;
  demo?: StudioDemo;
}): string {
  const isEmpty = messages.length === 0;
  const initialMood = isEmpty ? "welcome" : "skeptical";
  const initialCopy = isEmpty ? "Ready when you are" : "Keeping an eye on the ledger";
  const webThreads = threads.filter((t) => t.channel === "web");
  const telegramThreads = threads.filter((t) => t.channel === "telegram");

  const threadMarkup = isEmpty
    ? `<section class="stage-empty" data-empty-state id="end">
        <h2>${ownerName ? `Welcome, ${escapeHtml(ownerName)}.` : "Ask about the money."}</h2>
        <p>${ownerName ? "Ask about the money. " : ""}I read the register and answer from it.${changes ? "" : " I don't change the budget."}</p>
      </section>`
    : messages.map((message, index) => {
      const isLast = index === messages.length - 1;
      return messageRow(message, index, isLast, isLast ? messages.filter(({ role }) => role === "user").at(-1)?.text : undefined);
    }).join("");

  return `<!doctype html>
<html lang="en">
<head>
${studioHead("Chat")}  <style>
${studioStyles}    .message-scroller { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .message-scroller-viewport { flex: 1; overflow-y: auto; overscroll-behavior: contain; }
    .message-scroller-content {
      width: min(100% - 2.5rem, 54rem); min-height: 100%; margin: 0 auto;
      display: flex; flex-direction: column; gap: 1.15rem; padding: 1.75rem 0 2rem;
    }
    .stage-empty { margin: auto; max-width: 34rem; text-align: center; display: grid; gap: .5rem; }
    .stage-empty h2 { margin: 0; font: 500 2.15rem/1.12 var(--font-serif); color: var(--forest-deep); }
    .stage-empty p { color: var(--muted); }

    /* Full-width uncluttered messages (no repeated face or title) */
    [data-slot="message"][data-align="end"] { display: flex; justify-content: flex-end; }
    [data-slot="message"][data-align="end"] [data-slot="bubble"] {
      max-width: min(85%, 38rem); padding: .8rem 1.15rem;
      background: var(--sage); color: var(--sage-ink); border: 1px solid var(--sage-border);
      border-radius: 1.35rem 1.35rem .3rem 1.35rem; box-shadow: 0 2px 10px rgba(36, 59, 44, .07);
    }
    [data-slot="message"][data-align="start"] [data-slot="message-content"] { width: 100%; }
    [data-slot="message"][data-align="start"] [data-slot="bubble"] {
      width: 100%; padding: 1.05rem 1.3rem;
      background: var(--surface); border: 1px solid rgba(222, 215, 202, .85);
      border-radius: 1.15rem; box-shadow: 0 4px 18px rgba(37, 37, 30, .04);
      font-size: 1.02rem; line-height: 1.64;
    }

    /* Shadcn-inspired rich assistant UI blocks (tables, charts, tidbits, callouts) */
    .ui-rich { display: grid; gap: .95rem; }
    .ui-rich .ui-p { margin: 0; white-space: normal; }
    .ui-rich strong { font-weight: 700; color: var(--forest-deep); }
    .ui-heading {
      margin: .15rem 0 -.25rem; font: 600 1.04rem/1.25 var(--font-serif);
      color: var(--forest-deep); letter-spacing: -.005em;
    }
    .ui-list { margin: 0; padding-left: 1.25rem; display: grid; gap: .32rem; }
    .ui-list li::marker { color: var(--copper); }
    [data-slot="inline-code"] {
      font: 500 .86em/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
      padding: .12rem .38rem; border-radius: .38rem;
      background: var(--paper); border: 1px solid var(--rule); color: var(--forest-deep);
    }
    .ui-code {
      margin: 0; padding: .8rem .95rem; border-radius: .78rem; overflow-x: auto;
      background: var(--paper); border: 1px solid var(--rule);
      font: .84rem/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--ink);
    }

    .ui-card {
      background: var(--paper); border: 1px solid var(--rule); border-radius: .9rem;
      overflow: hidden; box-shadow: 0 1px 2px rgba(37, 37, 30, .04);
    }
    .ui-card-head {
      display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: .5rem .8rem;
      padding: .78rem 1rem .65rem; border-bottom: 1px solid rgba(222, 215, 202, .75);
      background: rgba(255, 253, 250, .65);
    }
    .ui-card-titles { display: grid; gap: .12rem; }
    .ui-card-kicker {
      font-size: .68rem; font-weight: 750; letter-spacing: .09em; text-transform: uppercase;
      color: var(--muted);
    }
    .ui-card-title { margin: 0; font: 600 .98rem/1.25 var(--font-serif); color: var(--forest-deep); }
    .ui-card-sub { margin: 0; font-size: .8rem; color: var(--muted); white-space: normal; }

    /* Table */
    .ui-table-wrap { overflow-x: auto; }
    .ui-table {
      width: 100%; border-collapse: collapse; font-size: .92rem; line-height: 1.45;
      font-variant-numeric: tabular-nums;
    }
    .ui-table thead th {
      padding: .62rem .9rem; text-align: left; font-size: .74rem; font-weight: 700;
      letter-spacing: .06em; text-transform: uppercase; color: var(--muted);
      background: rgba(236, 228, 211, .55); border-bottom: 1px solid var(--rule);
      white-space: nowrap;
    }
    .ui-table tbody td {
      padding: .62rem .9rem; border-bottom: 1px solid rgba(222, 215, 202, .62);
      color: var(--ink); vertical-align: middle;
    }
    .ui-table tbody tr:last-child td { border-bottom: 0; }
    .ui-table tbody tr:hover td { background: rgba(255, 253, 250, .75); }
    .ui-table [data-align="right"] { text-align: right; font-weight: 600; white-space: nowrap; }
    .ui-table [data-align="center"] { text-align: center; }

    /* Status badges */
    .ui-badge {
      display: inline-flex; align-items: center; padding: .14rem .5rem; border-radius: 999px;
      font-size: .72rem; font-weight: 700; letter-spacing: .02em; line-height: 1.3;
      white-space: nowrap; vertical-align: middle;
    }
    .ui-badge[data-tone="over"] { background: rgba(174, 92, 38, .15); color: #8b3c10; border: 1px solid rgba(174, 92, 38, .32); }
    .ui-badge[data-tone="left"] { background: var(--sage); color: var(--sage-ink); border: 1px solid var(--sage-border); }
    .ui-badge[data-tone="neutral"] { background: rgba(92, 91, 80, .1); color: var(--muted); border: 1px solid rgba(92, 91, 80, .2); }

    /* Chart */
    .ui-chart-legend { display: inline-flex; align-items: center; gap: .75rem; font-size: .74rem; color: var(--muted); }
    .ui-legend-item { display: inline-flex; align-items: center; gap: .32rem; font-weight: 600; }
    .ui-legend-item i { display: inline-block; width: 8px; height: 8px; border-radius: 999px; background: var(--forest); }
    .ui-legend-item[data-tone="over"] i { background: var(--copper); }
    .ui-chart-rows { display: grid; gap: .72rem; padding: .88rem 1rem 1rem; }
    .ui-chart-row { display: grid; gap: .32rem; }
    .ui-chart-meta { display: flex; align-items: center; justify-content: space-between; gap: .6rem; font-size: .88rem; }
    .ui-chart-label {
      display: inline-flex; align-items: center; flex-wrap: wrap; gap: .4rem;
      font-weight: 600; color: var(--ink); min-width: 0;
    }
    .ui-chart-val { font-weight: 700; color: var(--forest-deep); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .ui-chart-row[data-tone="over"] .ui-chart-val { color: var(--copper); }
    .ui-chart-track {
      height: 11px; border-radius: 999px; background: var(--paper-deep);
      overflow: hidden; position: relative;
    }
    .ui-chart-bar {
      display: block; height: 100%; width: var(--pct, 0%); border-radius: 999px;
      background: linear-gradient(90deg, var(--forest), #4a7457);
      transform-origin: left center;
      animation: barGrow .58s cubic-bezier(.22, 1, .36, 1) backwards;
      animation-delay: calc(var(--i, 0) * 65ms + 80ms);
    }
    .ui-chart-row[data-tone="over"] .ui-chart-bar {
      background: linear-gradient(90deg, var(--copper), #cf7438);
    }
    .ui-chart-row[data-tone="neutral"][data-peak="true"] .ui-chart-bar {
      background: linear-gradient(90deg, var(--forest-deep), var(--forest));
    }

    /* Tidbits / KPI stat strip */
    .ui-tidbits {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: .6rem;
    }
    .ui-tidbit {
      display: grid; gap: .18rem; align-content: start;
      padding: .75rem .9rem; border-radius: .85rem;
      background: var(--paper); border: 1px solid var(--rule);
      transition: transform .18s ease, border-color .18s ease, box-shadow .18s ease;
    }
    .ui-tidbit:hover { transform: translateY(-1px); border-color: #cfc6b6; box-shadow: 0 4px 12px rgba(37, 37, 30, .06); }
    .ui-tidbit[data-tone="over"] { background: #fbf4ee; border-color: rgba(174, 92, 38, .35); }
    .ui-tidbit[data-tone="left"] { background: #f2f7f1; border-color: var(--sage-border); }
    .ui-tidbit-label {
      font-size: .7rem; font-weight: 750; letter-spacing: .07em; text-transform: uppercase;
      color: var(--muted);
    }
    .ui-tidbit-value {
      font: 700 1.18rem/1.2 var(--font-serif); color: var(--forest-deep);
      font-variant-numeric: tabular-nums;
    }
    .ui-tidbit[data-tone="over"] .ui-tidbit-value { color: #8b3c10; }
    .ui-tidbit-detail { font-size: .8rem; color: var(--muted); line-height: 1.35; }

    /* Callout / alert tidbit */
    .ui-callout {
      display: grid; grid-template-columns: 4px minmax(0, 1fr); gap: .78rem; align-items: stretch;
      padding: .72rem .92rem .72rem .75rem; border-radius: .82rem;
      background: #f4f7f3; border: 1px solid var(--sage-border); color: var(--sage-ink);
      font-size: .94rem; line-height: 1.52;
    }
    .ui-callout-bar { border-radius: 999px; background: var(--forest); }
    .ui-callout[data-tone="over"] {
      background: #fbf4ee; border-color: rgba(174, 92, 38, .35); color: #5b290d;
    }
    .ui-callout[data-tone="over"] .ui-callout-bar { background: var(--copper); }
    .ui-callout-body { display: grid; gap: .3rem; }
    .ui-callout-body p { margin: 0; white-space: normal; }
    .notice-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem .9rem; }
    .notice-actions a { text-decoration: underline; }
    .notice-actions form { margin: 0; }

    .thinking-bubble {
      display: inline-flex !important; width: auto !important; align-items: center; gap: .65rem;
      padding: .75rem 1.05rem !important; color: var(--muted); font-size: .94rem !important;
    }
    .thinking-dots { display: inline-flex; gap: .26rem; align-items: center; }
    .thinking-dots i {
      display: block; width: 6px; height: 6px; border-radius: 999px; background: var(--copper);
      animation: dotBounce 1.1s infinite ease-in-out;
    }
    .thinking-dots i:nth-child(2) { animation-delay: .16s; }
    .thinking-dots i:nth-child(3) { animation-delay: .32s; }

    /* Floating Pill Dock */
    .dock {
      flex: none; padding: .5rem 1.5rem 1.15rem;
      background: linear-gradient(to top, var(--paper) 78%, rgba(246, 242, 233, 0));
    }
    .dock-inner { width: min(100%, 54rem); margin: 0 auto; display: grid; gap: .6rem; }
    .prompt-chips { display: flex; flex-wrap: wrap; gap: .45rem; }
    .chip {
      border: 1px solid var(--rule); background: var(--surface); color: var(--ink);
      padding: .42rem .8rem; border-radius: 999px; font: inherit; font-size: .86rem; font-weight: 550;
      cursor: pointer; transition: transform .18s cubic-bezier(.22,1,.36,1), border-color .18s ease, background .18s ease, box-shadow .18s ease;
    }
    .chip:hover {
      border-color: var(--forest); background: var(--sage); color: var(--sage-ink);
      transform: translateY(-2px); box-shadow: 0 4px 12px rgba(53, 84, 63, .12);
    }
    .composer-form {
      position: relative; display: flex; align-items: flex-end; gap: .6rem; min-width: 0;
      padding: .5rem .55rem .5rem 1.1rem; background: var(--surface);
      border: 1.5px solid #cfc6b6; border-radius: 1.4rem;
      box-shadow: 0 10px 30px rgba(37, 37, 30, .09);
      transition: border-color .2s ease, box-shadow .2s ease, transform .2s ease;
    }
    .composer-form:focus-within {
      border-color: var(--copper);
      box-shadow: 0 12px 32px rgba(174, 92, 38, .15), 0 0 0 3px rgba(174, 92, 38, .12);
      transform: translateY(-1px);
    }
    .composer-form textarea {
      flex: 1; min-width: 0; min-height: 28px; max-height: 150px; padding: .4rem 0;
      border: 0; background: transparent; color: var(--ink); font: inherit; resize: none; outline: none;
    }
    .char-count { font-size: .75rem; color: var(--muted); }
    .send-btn {
      width: 42px; height: 42px; flex: none; border: 0; border-radius: 999px;
      display: grid; place-items: center; background: var(--forest); color: #fffdfa; cursor: pointer;
      transition: background .18s ease, transform .18s cubic-bezier(.22,1,.36,1), box-shadow .18s ease;
    }
    .send-btn:hover:not(:disabled) {
      background: var(--forest-deep); transform: translateY(-2px); box-shadow: 0 6px 14px rgba(36, 59, 44, .26);
    }
    .send-btn:disabled { opacity: .6; cursor: wait; }
    .send-btn svg { width: 18px; height: 18px; }
    .dock-note { margin-top: .5rem; color: var(--muted); font-size: .8rem; text-align: center; }

    /* Effort: brain button and slider */
    .effort { flex: none; }
    .effort summary {
      width: 42px; height: 42px; border-radius: 999px; display: grid; place-items: center;
      color: var(--muted); cursor: pointer; list-style: none; transition: background .18s ease, color .18s ease;
    }
    .effort summary::-webkit-details-marker { display: none; }
    .effort summary:hover, .effort[open] summary { background: var(--sage); }
    .effort summary:focus-visible, .effort input:focus-visible { outline: 2.5px solid var(--copper); outline-offset: 2px; }
    .effort[data-level="1"] summary { color: var(--forest); }
    .effort[data-level="2"] summary { color: var(--copper); }
    .effort-panel {
      position: absolute; z-index: 20; right: 0; bottom: calc(100% + .6rem); width: min(17rem, 100%);
      padding: .95rem 1.1rem 1.1rem; text-align: center;
      background: var(--surface); border: 1px solid var(--rule); border-radius: 1.25rem;
      box-shadow: 0 16px 40px rgba(37, 37, 30, .18); animation: msgRise .22s cubic-bezier(.22, 1, .36, 1) both;
    }
    .effort-label { font: 600 1.15rem/1.2 var(--font-serif); color: var(--forest-deep); }
    .effort-name { margin-top: .1rem; font-size: .84rem; color: var(--muted); }
    .effort-track {
      --thumb: 34px; position: relative; height: 26px; margin-top: 1rem; border-radius: 999px;
      border: 1px solid var(--rule);
      background: linear-gradient(var(--forest), var(--forest)) no-repeat left / calc(var(--thumb) / 2 + var(--at) * (100% - var(--thumb))) 100%, var(--paper-deep);
      transition: background-size .18s ease;
    }
    .effort-stops {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: space-between;
      padding: 0 calc(var(--thumb) / 2 - 3px); pointer-events: none;
    }
    .effort-stops i { width: 6px; height: 6px; border-radius: 999px; background: #a89f8d; }
    .effort-track input {
      -webkit-appearance: none; appearance: none; position: absolute; left: 0; top: 50%; width: 100%; height: 44px;
      margin: 0; transform: translateY(-50%); background: transparent; border-radius: 999px; cursor: pointer;
    }
    .effort-track input::-webkit-slider-runnable-track { height: var(--thumb); background: transparent; }
    .effort-track input::-moz-range-track { height: var(--thumb); background: transparent; }
    .effort-track input::-webkit-slider-thumb {
      -webkit-appearance: none; width: var(--thumb); height: var(--thumb); border-radius: 999px;
      background: #fff; border: 1px solid #cfc6b6; box-shadow: 0 2px 8px rgba(37, 37, 30, .22);
    }
    .effort-track input::-moz-range-thumb {
      box-sizing: border-box; width: var(--thumb); height: var(--thumb); border-radius: 999px;
      background: #fff; border: 1px solid #cfc6b6; box-shadow: 0 2px 8px rgba(37, 37, 30, .22);
    }
    .error-banner { margin: .35rem 0 0; color: var(--danger); font-size: .88rem; font-weight: 650; }
    .readonly-note {
      padding: .75rem 1rem; border-radius: .9rem; background: var(--surface); border: 1px solid var(--rule);
      color: var(--muted); font-size: .9rem; display: flex; justify-content: space-between; align-items: center; gap: 1rem;
    }

    @media (max-width: 860px) {
      [data-chat-root][data-focused="true"] .arch { width: 92px; height: 92px; }
      [data-chat-root][data-focused="true"] .arch julius-face { --julius-size: 82px !important; }
      .message-scroller-content { width: min(100% - 1.5rem, 54rem); padding: 1.1rem 0 1.4rem; }
      .dock { padding: .45rem .85rem .85rem; }
      .dock .prompt-chips { flex-wrap: nowrap; overflow-x: auto; padding-bottom: .15rem; }
      .dock .chip { flex: none; }
    }
  </style>
</head>
<body data-chat-root data-omit-who="true" data-empty="${isEmpty}" data-mood="${initialMood}" data-typing="false">
${studioRail({
    active: "chat", mood: initialMood, moodLabel: initialCopy, pending, catchUp, demo,
    mobileAction: `<form class="new-chat-form mobile-only" method="post" action="/chat/new">
          <button type="submit" class="new-chat-btn new-chat-btn--compact" aria-label="New chat">${plusIconSvg}<span>New</span></button>
        </form>`,
    lower: `<form class="new-chat-form rail-new-chat" method="post" action="/chat/new">
      <button type="submit" class="new-chat-btn">${plusIconSvg}<span>New chat</span></button>
    </form>
    <nav class="threads" aria-label="Conversations">
      <p class="threads-label">Your chats</p>
      <div class="thread-list">
        ${webThreads.map((t) => `<a href="${threadHref(t, defaultSessionId)}"${t.id === activeId ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`).join("")}
      </div>
      ${telegramThreads.length ? `<p class="threads-label">Telegram</p>
      <div class="thread-list">
        ${telegramThreads.map((t) => `<a href="${threadHref(t, defaultSessionId)}"${t.id === activeId ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`).join("")}
      </div>` : ""}
    </nav>`,
  })}
  <section class="canvas">
    <header class="canvas-head">
      <h1>Chat</h1>
      <div class="head-actions">
        <button type="button" class="settings-trigger settings-trigger--icon" data-settings-toggle aria-expanded="false" aria-label="Open settings">${gearIconSvg}</button>
      </div>
    </header>
    <div data-slot="message-scroller" class="message-scroller">
      <div data-slot="message-scroller-viewport" class="message-scroller-viewport" tabindex="0">
        <div data-slot="message-scroller-content" class="message-scroller-content" role="log" aria-live="polite" aria-relevant="additions">
          ${threadMarkup}
        </div>
      </div>
    </div>
    <div class="dock" data-slot="prompt-input">
      <div class="dock-inner">
        ${!readOnly && isEmpty ? promptChips() : ""}
        ${readOnly
          ? `<div class="readonly-note"><span>This conversation happened on Telegram.</span><a href="/chat">Back to your chat</a></div>`
          : `<form class="composer-form" data-chat-form method="post" action="${escapeHtml(formAction)}">
              <label class="sr-only" for="message">Message</label>
              <textarea id="message" name="message" maxlength="${maxQuestion}" rows="1" required autofocus placeholder="Ask Julius anything about your budget…">${escapeHtml(draft)}</textarea>
              <span class="char-count" data-char-count></span>
              ${effortSlider(efforts, effort)}
              <button class="send-btn" type="submit" aria-label="Send message">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M12 19V5"></path><path d="m5 12 7-7 7 7"></path>
                </svg>
              </button>
            </form>
            ${error ? `<p class="error-banner" role="alert">${escapeHtml(error)}</p>` : ""}
            ${demo?.hosted ? '<p class="dock-note">Questions go to the host’s Ollama model. Keep your own money out of it.</p>' : ""}`}
      </div>
    </div>
  </section>
${studioSettings({
    connection, signedIn, demo,
    push: pushEnabled,
    conversations: threads.length > 0 ? `<section class="settings-section">
          <p class="settings-label">Conversations</p>
          <div class="settings-links">
            ${webThreads.map((t) => `<a href="${threadHref(t, defaultSessionId)}"${t.id === activeId ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`).join("")}
            ${telegramThreads.map((t) => `<a href="${threadHref(t, defaultSessionId)}"${t.id === activeId ? ' aria-current="page"' : ""}>Telegram · ${escapeHtml(t.title)}</a>`).join("")}
          </div>
        </section>` : "",
    help: demo?.hosted ? "" : `<a href="${fixChatUrl}" target="_blank" rel="noreferrer">Fix a chat problem <span aria-hidden="true">↗</span></a>`,
  })}
  <script type="module" src="/chat-ui.js"></script>
  ${pushEnabled ? '<script src="/push-client.js" defer></script>' : ""}
  ${devReload ? '<script src="/dev-reload.js" defer></script>' : ""}
</body>
</html>`;
}
