import { Database } from "bun:sqlite";
import type {
  RenewalCheckInDecision,
  RenewalCheckInPrompt,
  RenewalMessenger,
} from "@julius-money/adapters";
import type { budgetCheckIns } from "@julius-money/core";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

interface InboxReply {
  id: string;
  personId: string;
}

export interface InboxEntry {
  id: string;
  text: string;
  keptAt: string | null;
}

type BudgetPrompt = ReturnType<typeof budgetCheckIns>[number];

interface BudgetBatch {
  sourceId: string;
  month: string | null;
  prompts: BudgetPrompt[];
}

const maxReachoutAttempts = 3;
// Covers category decisions, phrasing, and one message per card.
const reachoutLeaseMs = 120_000;

export interface BudgetEntry {
  id: string;
  kind: BudgetPrompt["kind"];
  text: string;
  status: "open" | "resolved" | "expired";
  action: BudgetReply["action"] | null;
  rationale: string | null;
  category: string | null;
}

/** Either kind of check-in, as a messenger shows it. */
export interface Card {
  id: string;
  kind: BudgetPrompt["kind"] | "renewal";
  text: string;
  open: boolean;
}

/** Cached model output for a card. It is stale once the card's text changes. */
export interface CardNote {
  spoken: string | null;
  /** Category names in the order offered to the owner. */
  categories: string[];
  /** Probability of the first category when the decision model is confident. */
  confidence: number | null;
  /** The one category Julius puts forward. Absent when nothing clearly fits. */
  suggested?: string;
  /** True once a decision model has ranked `categories`. */
  ranked?: boolean;
}

/** Check-ins that ask for a category. */
export const needsCategory: ReadonlySet<Card["kind"]> = new Set<Card["kind"]>(["uncategorized", "stale"]);

export type BudgetReply =
  | { action: "acknowledge" }
  | { action: "answer"; rationale: string; category: string };

export class Inbox implements RenewalMessenger<InboxReply> {
  private readonly db: Database;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path, { strict: true });
    this.db.run("PRAGMA busy_timeout = 5000");
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA synchronous = FULL");
    this.db.run(`
      CREATE TABLE IF NOT EXISTS inbox (
        person_id TEXT NOT NULL,
        check_in_key TEXT NOT NULL,
        id TEXT NOT NULL UNIQUE,
        text TEXT NOT NULL,
        received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        kept_at TEXT,
        PRIMARY KEY (person_id, check_in_key)
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS budget_inbox (
        person_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        month TEXT NOT NULL,
        check_in_key TEXT NOT NULL,
        id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        action TEXT,
        rationale TEXT,
        category TEXT,
        PRIMARY KEY (person_id, source_id, month, check_in_key)
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS reachout_outbox (
        id TEXT PRIMARY KEY NOT NULL,
        destination TEXT NOT NULL,
        card_ids TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        claimed_until INTEGER NOT NULL DEFAULT 0
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS card_notes (
        card_id TEXT PRIMARY KEY NOT NULL,
        source_text TEXT NOT NULL,
        note TEXT NOT NULL
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS telegram_messages (
        chat_id TEXT NOT NULL,
        message_id INTEGER NOT NULL,
        card_id TEXT NOT NULL,
        categories TEXT NOT NULL,
        PRIMARY KEY (chat_id, message_id)
      )
    `);
    this.db.run("CREATE TABLE IF NOT EXISTS telegram_updates (update_id INTEGER PRIMARY KEY NOT NULL)");
  }

  private insert(prompt: RenewalCheckInPrompt): string | null {
    const id = randomUUID();
    const { changes } = this.db.query(`
      INSERT INTO inbox (person_id, check_in_key, id, text)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (person_id, check_in_key) DO NOTHING
    `).run(prompt.personId, prompt.key, id, prompt.text);
    return changes ? id : null;
  }

  async deliver(prompt: RenewalCheckInPrompt): Promise<void> {
    this.insert(prompt);
  }

  publish(
    select: (keptKeys: ReadonlySet<string>) => RenewalCheckInPrompt[],
    personId: string,
    budget: BudgetBatch,
    destination?: string,
  ): { created: number; dueRenewalKeys: string[]; pendingReachouts: string[] } {
    // The source read has completed. Cards and their notification commit together.
    return this.db.transaction(() => {
      const kept = this.db.query<{ key: string }, [string]>(`
        SELECT check_in_key AS key FROM inbox WHERE person_id = ? AND kept_at IS NOT NULL
      `).all(personId);
      const prompts = select(new Set(kept.map(({ key }) => key)));
      const renewalIds = prompts.map((prompt) => this.insert(prompt)).filter((id) => id !== null);
      const cardIds = renewalIds.concat(this.reconcileBudget(personId, budget));
      if (destination && cardIds.length) {
        this.db.query("INSERT INTO reachout_outbox (id, destination, card_ids) VALUES (?, ?, ?)")
          .run(randomUUID(), destination, JSON.stringify(cardIds));
      }
      return {
        created: cardIds.length,
        dueRenewalKeys: prompts.map(({ key }) => key),
        // A wake must only evaluate batches that exist in its register snapshot.
        pendingReachouts: destination ? this.pendingReachouts(destination) : [],
      };
    }).immediate();
  }

  private pendingReachouts(destination: string): string[] {
    return this.db.query<{ id: string }, [string, number, number]>(`
      SELECT id FROM reachout_outbox
      WHERE destination = ? AND attempts < ? AND claimed_until <= ?
      ORDER BY rowid
    `).all(destination, maxReachoutAttempts, Date.now()).map(({ id }) => id);
  }

  claimReachout(id: string, personId: string, dueRenewalKeys: string[]): { attempt: number; cards: string[] } | undefined {
    return this.db.transaction(() => {
      const now = Date.now();
      const batch = this.db.query<{ card_ids: string; attempts: number }, [string, number, number]>(`
        SELECT card_ids, attempts FROM reachout_outbox
        WHERE id = ? AND attempts < ? AND claimed_until <= ?
      `).get(id, maxReachoutAttempts, now);
      if (!batch) return;

      const cards = this.db.query<{ id: string }, [string, string, string, string]>(`
        WITH cards AS (SELECT value FROM json_each(?))
        SELECT id FROM inbox
        WHERE person_id = ? AND kept_at IS NULL AND id IN cards
          AND check_in_key IN (SELECT value FROM json_each(?))
        UNION ALL
        SELECT id FROM budget_inbox
        WHERE person_id = ? AND status = 'open' AND id IN cards
      `).all(batch.card_ids, personId, JSON.stringify(dueRenewalKeys), personId).map(({ id }) => id);
      if (!cards.length) {
        this.db.query("DELETE FROM reachout_outbox WHERE id = ?").run(id);
        return;
      }

      const attempt = batch.attempts + 1;
      this.db.query("UPDATE reachout_outbox SET attempts = ?, claimed_until = ? WHERE id = ?")
        .run(attempt, now + reachoutLeaseMs, id);
      return { attempt, cards };
    }).immediate();
  }

  settleReachout(id: string, attempt: number, delivered: boolean): void {
    // A late result from an expired claim cannot overwrite a newer attempt.
    this.db.query(delivered
      ? "DELETE FROM reachout_outbox WHERE id = ? AND attempts = ?"
      : "UPDATE reachout_outbox SET claimed_until = 0 WHERE id = ? AND attempts = ?"
    ).run(id, attempt);
  }

  exhaustedReachouts(destination: string): number {
    return this.db.query<{ count: number }, [string, number, number]>(`
      SELECT count(*) AS count FROM reachout_outbox
      WHERE destination = ? AND attempts >= ? AND claimed_until <= ?
    `).get(destination, maxReachoutAttempts, Date.now())!.count;
  }

  /** Closes and rewords open check-ins after the owner's own change. New ones wait for the next wake. */
  refreshBudget(personId: string, budget: BudgetBatch): void {
    this.db.transaction(() => { this.reconcileBudget(personId, budget, false); }).immediate();
  }

  private reconcileBudget(personId: string, { sourceId, month, prompts }: BudgetBatch, create = true): string[] {
    this.db.query(`
      UPDATE budget_inbox SET status = 'expired'
      WHERE person_id = ? AND status = 'open' AND (source_id <> ? OR month IS NOT ?)
    `).run(personId, sourceId, month);
    if (month === null) return [];

    const stillFlagged = new Set(prompts.map(({ key }) => key));
    const open = this.db.query<{ key: string; kind: BudgetPrompt["kind"] }, [string, string, string]>(`
      SELECT check_in_key AS key, kind FROM budget_inbox
      WHERE person_id = ? AND source_id = ? AND month = ? AND status = 'open'
    `).all(personId, sourceId, month);
    const close = this.db.query(`
      UPDATE budget_inbox SET status = ?
      WHERE person_id = ? AND source_id = ? AND month = ? AND check_in_key = ?
    `);
    for (const { key, kind } of open) {
      if (!stillFlagged.has(key)) close.run(kind === "purchase" ? "expired" : "resolved", personId, sourceId, month, key);
    }

    const insert = this.db.query(`
      INSERT INTO budget_inbox (person_id, source_id, month, check_in_key, id, kind, text)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (person_id, source_id, month, check_in_key) DO NOTHING
    `);
    const refresh = this.db.query(`
      UPDATE budget_inbox SET status = 'open', text = ?
      WHERE person_id = ? AND source_id = ? AND month = ? AND check_in_key = ?
        AND action IS NULL AND (status <> 'open' OR text <> ?)
    `);
    const answered = this.db.query(`
      SELECT 1 FROM budget_inbox
      WHERE person_id = ? AND source_id = ? AND month = ? AND check_in_key = ? AND action = 'answer'
    `);
    const created: string[] = [];
    for (const { key, kind, text } of prompts) {
      // An answered charge does not come back when it ages. Only an unanswered one earns a reminder.
      if (kind === "stale" && answered.get(personId, sourceId, month, key.replace('"stale"', '"uncategorized"'))) continue;
      const id = randomUUID();
      const inserted = create && insert.run(personId, sourceId, month, key, id, kind, text).changes;
      if (inserted) created.push(id);
      else refresh.run(text, personId, sourceId, month, key, text);
    }
    return created;
  }

  answerBudget(personId: string, id: string, reply: BudgetReply): boolean {
    return this.db.transaction(() => {
      const exists = this.db.query("SELECT 1 FROM budget_inbox WHERE person_id = ? AND id = ?").get(personId, id);
      if (!exists) return false;
      this.db.query(`
        UPDATE budget_inbox SET status = 'resolved', action = ?, rationale = ?, category = ?
        WHERE person_id = ? AND id = ? AND status = 'open'
      `).run(reply.action, reply.action === "answer" ? reply.rationale : null,
        reply.action === "answer" ? reply.category : null, personId, id);
      return true;
    }).immediate();
  }

  listBudget(personId: string): BudgetEntry[] {
    return this.db.query<BudgetEntry, [string]>(`
      SELECT id, kind, text, status, action, rationale, category
      FROM budget_inbox WHERE person_id = ?
      ORDER BY status <> 'open', rowid DESC
    `).all(personId);
  }

  async correlateDecision(reply: InboxReply): Promise<RenewalCheckInDecision | undefined> {
    const match = this.db.query<{ key: string }, [string, string]>(
      "SELECT check_in_key AS key FROM inbox WHERE id = ? AND person_id = ?",
    ).get(reply.id, reply.personId);
    if (match) return { key: match.key, personId: reply.personId, decision: "keep" };
  }

  keep({ key, personId }: RenewalCheckInDecision): void {
    this.db.query(`
      UPDATE inbox
      SET kept_at = ?
      WHERE person_id = ? AND check_in_key = ? AND kept_at IS NULL
    `).run(new Date().toISOString(), personId, key);
  }

  list(personId: string): InboxEntry[] {
    return this.db.query<InboxEntry, [string]>(`
      SELECT id, text, kept_at AS keptAt
      FROM inbox WHERE person_id = ?
      ORDER BY kept_at IS NOT NULL, received_at DESC, id
    `).all(personId);
  }

  card(personId: string, id: string): Card | undefined {
    const renewal = this.db.query<{ text: string; keptAt: string | null }, [string, string]>(
      "SELECT text, kept_at AS keptAt FROM inbox WHERE person_id = ? AND id = ?",
    ).get(personId, id);
    if (renewal) return { id, kind: "renewal", text: renewal.text, open: renewal.keptAt === null };
    const budget = this.db.query<Pick<BudgetEntry, "kind" | "text" | "status">, [string, string]>(
      "SELECT kind, text, status FROM budget_inbox WHERE person_id = ? AND id = ?",
    ).get(personId, id);
    if (budget) return { id, kind: budget.kind, text: budget.text, open: budget.status === "open" };
  }

  /** Unanswered renewals with the key their register occurrence is known by. */
  openRenewals(personId: string): { id: string; key: string }[] {
    return this.db.query<{ id: string; key: string }, [string]>(
      "SELECT id, check_in_key AS key FROM inbox WHERE person_id = ? AND kept_at IS NULL",
    ).all(personId);
  }

  /** The transaction a purchase card asks about. */
  purchaseId(personId: string, id: string): string | undefined {
    const row = this.db.query<{ key: string }, [string, string]>(
      "SELECT check_in_key AS key FROM budget_inbox WHERE person_id = ? AND id = ? AND kind <> 'overbudget'",
    ).get(personId, id);
    const parts: unknown = row && JSON.parse(row.key);
    return Array.isArray(parts) && typeof parts[2] === "string" ? parts[2] : undefined;
  }

  openCards(personId: string): Card[] {
    const ids = [
      ...this.list(personId).filter(({ keptAt }) => keptAt === null),
      ...this.listBudget(personId).filter(({ status }) => status === "open"),
    ].map(({ id }) => id);
    return ids.map((id) => this.card(personId, id)).filter((card) => card !== undefined);
  }

  note({ id, text }: Card): CardNote | undefined {
    const row = this.db.query<{ note: string }, [string, string]>(
      "SELECT note FROM card_notes WHERE card_id = ? AND source_text = ?",
    ).get(id, text);
    return row ? JSON.parse(row.note) as CardNote : undefined;
  }

  saveNote({ id, text }: Card, note: CardNote): void {
    this.db.query(`
      INSERT INTO card_notes (card_id, source_text, note) VALUES (?, ?, ?)
      ON CONFLICT (card_id) DO UPDATE SET source_text = excluded.source_text, note = excluded.note
    `).run(id, text, JSON.stringify(note));
  }

  /** Keeps the categories a message offered, since its buttons refer to them by position. */
  recordMessage(chatId: string, messageId: number, cardId: string, categories: readonly string[]): void {
    this.db.query("INSERT OR REPLACE INTO telegram_messages (chat_id, message_id, card_id, categories) VALUES (?, ?, ?, ?)")
      .run(chatId, messageId, cardId, JSON.stringify(categories));
  }

  wasMessaged(chatId: string, cardId: string): boolean {
    return this.db.query("SELECT 1 FROM telegram_messages WHERE chat_id = ? AND card_id = ?").get(chatId, cardId) !== null;
  }

  message(chatId: string, messageId: number): { cardId: string; categories: string[] } | undefined {
    const row = this.db.query<{ cardId: string; categories: string }, [string, number]>(
      "SELECT card_id AS cardId, categories FROM telegram_messages WHERE chat_id = ? AND message_id = ?",
    ).get(chatId, messageId);
    return row ? { cardId: row.cardId, categories: JSON.parse(row.categories) as string[] } : undefined;
  }

  sawUpdate(updateId: number): boolean {
    return this.db.query("SELECT 1 FROM telegram_updates WHERE update_id = ?").get(updateId) !== null;
  }

  recordUpdate(updateId: number): void {
    this.db.query("INSERT OR IGNORE INTO telegram_updates (update_id) VALUES (?)").run(updateId);
  }

  close(): void {
    this.db.close();
  }
}
