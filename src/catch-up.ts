import { Database } from "bun:sqlite";
import { merchantKey } from "@julius-money/adapters";
import {
  createYnabCategoryWriter, readYnabBacklog,
  type YnabBacklog, type YnabCategory, type YnabCategoryWriter, type YnabCharge, type YnabWriteFetch,
} from "@julius-money/ynab";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { CatchUpConfig } from "./config";
import { createDemoYnab, demoPlanId } from "./ynab-demo";

export interface CatchUpSource {
  /** Keeps one plan's questions and answers apart from another's. */
  scope: string;
  demo: boolean;
  read(since: string, today: string): Promise<YnabBacklog>;
  /** Absent means answers stay in Julius and YNAB receives nothing but reads. */
  writer?: YnabCategoryWriter;
  close?(): void;
}

export interface Question {
  id: string;
  merchant: string;
  payee: string;
  charges: YnabCharge[];
  /** The category YNAB guessed for some or all of these charges. */
  guess?: YnabCategory;
  /** Likely categories first, then the rest by group. */
  likely: YnabCategory[];
  rest: YnabCategory[];
}

export interface Answered {
  id: string;
  payee: string;
  category: string;
  count: number;
  state: "written" | "saved" | "waiting" | "changed";
}

export type ScopeChoice = "month" | "quarter" | "all";

export interface Progress {
  done: number;
  left: number;
}

export type CatchUpView = {
  demo: boolean;
  writes: boolean;
  currency: string;
  today: string;
  progress: Progress;
  answered: Answered[];
  leftInYnab: YnabBacklog["leftInYnab"];
} & (
  | { kind: "welcome"; choices: { choice: ScopeChoice; since: string; charges: number; merchants: number }[] }
  | { kind: "question"; question: Question; number: number; allowance: number }
  | { kind: "rest" | "done" }
);

interface QuestionRow { id: string; merchant: string; charges: string }
interface WriteRow {
  questionId: string; chargeId: string; date: string; status: "pending" | "undoing";
  beforeCategory: string | null; beforeApproved: number; afterCategory: string;
}

const questionsPerDay = 5;
const chargesPerQuestion = 25;
const likelyCount = 5;
const snoozeDays = 7;
const silentDays = 3;
const cacheMs = 60_000;
/** Stores and payment services where one payee says little about what was bought. */
const mixedStore = /^(AMAZON|AMZN|COSTCO|WAL ?MART|WM SUPERCENTER|TARGET|SAMS ?CLUB|PAYPAL|VENMO|ZELLE|CASH APP|APPLE|GOOGLE|CHECK|ATM|UNKNOWN PAYEE)\b/;

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function sinceFor(choice: ScopeChoice, today: string): string {
  if (choice === "all") return "2000-01-01";
  const month = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  if (choice === "quarter") month.setUTCMonth(month.getUTCMonth() - 2);
  return month.toISOString().slice(0, 10);
}

function merchantOf(payee: string): string {
  return merchantKey(payee) || payee.trim().toUpperCase();
}

function isPending({ categoryId, approved }: YnabCharge): boolean {
  return categoryId === null || !approved;
}

export function createCatchUpSource(config: CatchUpConfig, statePath: string): CatchUpSource {
  if (config.demo) {
    const demo = createDemoYnab(statePath);
    const connection = { planId: demoPlanId, token: "demo", fetch: demo.fetch };
    return {
      scope: "ynab-demo", demo: true, close: demo.close,
      read: (since, today) => readYnabBacklog({ ...connection, since, today }),
      writer: createYnabCategoryWriter({ ...connection, writePlanId: demoPlanId, patch: demo.patch }),
    };
  }
  const { planId, token, connectionId, writePlanId } = config;
  const connection = {
    planId, token, connectionId,
    fetch: (url: string, init: RequestInit) => fetch(url, { ...init, method: "GET", signal: AbortSignal.timeout(20_000) }),
  };
  const patch: YnabWriteFetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  return {
    scope: `ynab:${planId.toLowerCase()}`, demo: false,
    read: (since, today) => readYnabBacklog({ ...connection, since, today }),
    writer: writePlanId === undefined ? undefined : createYnabCategoryWriter({ ...connection, writePlanId, patch }),
  };
}

/** Works through a YNAB backlog a few questions a day. */
export class CatchUp {
  private readonly db: Database;
  private cached?: { at: number; key: string; backlog: Promise<YnabBacklog> };
  private flushing: Promise<unknown> = Promise.resolve();

  constructor(path: string, private readonly source: CatchUpSource, private readonly calendar: () => string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path, { strict: true });
    this.db.run("PRAGMA busy_timeout = 5000");
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA synchronous = FULL");
    this.db.run("CREATE TABLE IF NOT EXISTS catch_up_skipped_days (scope TEXT PRIMARY KEY NOT NULL, days INTEGER NOT NULL)");
    this.db.run("CREATE TABLE IF NOT EXISTS catch_up (scope TEXT PRIMARY KEY NOT NULL, since TEXT NOT NULL)");
    this.db.run(`
      CREATE TABLE IF NOT EXISTS catch_up_day (
        scope TEXT NOT NULL, day TEXT NOT NULL,
        allowance INTEGER NOT NULL DEFAULT ${questionsPerDay},
        stopped INTEGER NOT NULL DEFAULT 0,
        pinged INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (scope, day)
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS catch_up_question (
        id TEXT PRIMARY KEY NOT NULL, scope TEXT NOT NULL, merchant TEXT NOT NULL, charges TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', day TEXT, category TEXT
      )
    `);
    // One open question at a time, even when two pages load together.
    this.db.run("CREATE UNIQUE INDEX IF NOT EXISTS catch_up_open ON catch_up_question (scope) WHERE status = 'open'");
    this.db.run(`
      CREATE TABLE IF NOT EXISTS catch_up_write (
        question_id TEXT NOT NULL, charge_id TEXT NOT NULL, scope TEXT NOT NULL, date TEXT NOT NULL,
        before_category TEXT, before_approved INTEGER NOT NULL, after_category TEXT NOT NULL, status TEXT NOT NULL,
        PRIMARY KEY (question_id, charge_id)
      )
    `);
    this.db.run("CREATE TABLE IF NOT EXISTS catch_up_apart (scope TEXT NOT NULL, merchant TEXT NOT NULL, PRIMARY KEY (scope, merchant))");
  }

  private get scope(): string {
    return this.source.scope;
  }

  /** The calendar day, plus any days a demo skipped. */
  today(): string {
    const skipped = this.db.query<{ days: number }, [string]>("SELECT days FROM catch_up_skipped_days WHERE scope = ?").get(this.scope);
    return skipped ? shiftDate(this.calendar(), skipped.days) : this.calendar();
  }

  /** Moves a demo to the next day. The page that calls this has checked that the plan is a demo. */
  skipDay(): void {
    this.db.query("INSERT INTO catch_up_skipped_days (scope, days) VALUES (?, 1) ON CONFLICT (scope) DO UPDATE SET days = days + 1").run(this.scope);
  }

  /** The plan changed outside of an answer. */
  refresh(): void {
    this.cached = undefined;
  }

  /** Forgets this plan's questions, answers, and unsent writes, so onboarding starts over. */
  async startOver(): Promise<void> {
    await this.flushing;
    this.db.transaction(() => {
      for (const table of ["catch_up", "catch_up_day", "catch_up_question", "catch_up_write", "catch_up_apart", "catch_up_skipped_days"]) {
        this.db.query(`DELETE FROM ${table} WHERE scope = ?`).run(this.scope);
      }
    }).immediate();
    this.cached = undefined;
  }

  get started(): string | undefined {
    return this.db.query<{ since: string }, [string]>("SELECT since FROM catch_up WHERE scope = ?").get(this.scope)?.since;
  }

  start(choice: ScopeChoice): void {
    this.db.query("INSERT INTO catch_up (scope, since) VALUES (?, ?) ON CONFLICT (scope) DO UPDATE SET since = excluded.since")
      .run(this.scope, sinceFor(choice, this.today()));
  }

  /** YNAB allows 200 requests an hour, and a read takes four. */
  private async read(): Promise<YnabBacklog> {
    const today = this.today();
    // A year of history tells which merchants already mix categories.
    const since = [this.started ?? sinceFor("all", today), shiftDate(today, -365)].sort()[0]!;
    const key = `${since}:${today}`;
    if (!this.cached || this.cached.key !== key || Date.now() - this.cached.at > cacheMs) {
      const backlog = this.source.read(since, today);
      this.cached = { at: Date.now(), key, backlog };
      backlog.catch(() => { this.cached = undefined; });
    }
    return this.cached.backlog;
  }

  private ids(sql: string, ...values: string[]): Set<string> {
    return new Set(this.db.query<{ id: string }, string[]>(sql).all(this.scope, ...values).map(({ id }) => id));
  }

  /** Charges the owner has not settled, leaving out answers on their way to YNAB. */
  private pending({ charges }: YnabBacklog, since: string): YnabCharge[] {
    const held = this.ids("SELECT charge_id AS id FROM catch_up_write WHERE scope = ? AND status IN ('pending', 'undoing', 'saved')");
    return charges.filter((charge) => charge.date >= since && isPending(charge) && !held.has(charge.id));
  }

  private nextGroup(backlog: YnabBacklog, pending: YnabCharge[]): YnabCharge[] | undefined {
    const snoozed = this.ids(`
      SELECT json_extract(json_each.value, '$.id') AS id FROM catch_up_question, json_each(catch_up_question.charges)
      WHERE scope = ? AND status = 'skipped' AND day > ?
    `, shiftDate(this.today(), -snoozeDays));
    const apart = this.ids("SELECT merchant AS id FROM catch_up_apart WHERE scope = ?");
    const known = new Map<string, Set<string>>();
    for (const { payee, categoryId } of backlog.charges) {
      if (categoryId === null) continue;
      const merchant = merchantOf(payee);
      known.set(merchant, (known.get(merchant) ?? new Set()).add(categoryId));
    }

    const groups = new Map<string, YnabCharge[]>();
    for (const charge of pending) {
      if (snoozed.has(charge.id)) continue;
      const merchant = merchantOf(charge.payee);
      // A mixed store's blank charges say nothing about each other. Ones YNAB guessed alike can be confirmed together.
      const alone = apart.has(merchant) || (known.get(merchant)?.size ?? 0) > 1
        || (charge.categoryId === null && mixedStore.test(merchant));
      const key = alone ? `${merchant}\n${charge.id}` : merchant;
      groups.set(key, [...groups.get(key) ?? [], charge]);
    }
    const newest = (group: YnabCharge[]) => group[0]!.date;
    return [...groups.values()]
      .map((group) => group.sort((left, right) => right.date.localeCompare(left.date) || left.id.localeCompare(right.id)))
      .sort((left, right) => right.length - left.length || newest(right).localeCompare(newest(left))
        || left[0]!.id.localeCompare(right[0]!.id))[0]?.slice(0, chargesPerQuestion);
  }

  private openRow(): QuestionRow | undefined {
    return this.db.query<QuestionRow, [string]>(
      "SELECT id, merchant, charges FROM catch_up_question WHERE scope = ? AND status = 'open'",
    ).get(this.scope) ?? undefined;
  }

  /** The open question, trimmed to charges nobody else has settled, or the next one. */
  private current(backlog: YnabBacklog, pending: YnabCharge[]): { id: string; merchant: string; charges: YnabCharge[] } | undefined {
    return this.db.transaction(() => {
      const row = this.openRow();
      if (row) {
        const live = new Map(pending.map((charge) => [charge.id, charge]));
        const charges = (JSON.parse(row.charges) as YnabCharge[]).filter((charge) => {
          const now = live.get(charge.id);
          return now && now.categoryId === charge.categoryId && now.approved === charge.approved;
        });
        if (charges.length) {
          this.db.query("UPDATE catch_up_question SET charges = ? WHERE id = ?").run(JSON.stringify(charges), row.id);
          return { id: row.id, merchant: row.merchant, charges };
        }
        this.db.query("UPDATE catch_up_question SET status = 'settled' WHERE id = ?").run(row.id);
      }
      const charges = this.nextGroup(backlog, pending);
      if (!charges) return;
      const id = randomUUID();
      const merchant = merchantOf(charges[0]!.payee);
      this.db.query("INSERT INTO catch_up_question (id, scope, merchant, charges) VALUES (?, ?, ?, ?)")
        .run(id, this.scope, merchant, JSON.stringify(charges));
      return { id, merchant, charges };
    }).immediate();
  }

  private describe(backlog: YnabBacklog, { id, merchant, charges }: { id: string; merchant: string; charges: YnabCharge[] }): Question {
    const byId = new Map(backlog.categories.map((category) => [category.id, category]));
    const score = new Map<string, number>();
    for (const { payee, categoryId, approved } of backlog.charges) {
      if (categoryId === null || !byId.has(categoryId)) continue;
      // This merchant outranks any amount of other history, and an approved answer outranks a guess.
      const weight = merchantOf(payee) !== merchant ? 1 : approved ? 2_000_000 : 1_000_000;
      score.set(categoryId, (score.get(categoryId) ?? 0) + weight);
    }
    const ranked = [...backlog.categories].sort((left, right) => (score.get(right.id) ?? 0) - (score.get(left.id) ?? 0));
    const likely = ranked.slice(0, likelyCount);
    const guesses = new Set(charges.flatMap(({ categoryId }) => categoryId ?? []));
    return {
      id, merchant, charges, payee: charges[0]!.payee, likely,
      guess: guesses.size === 1 ? byId.get([...guesses][0]!) : undefined,
      rest: backlog.categories.filter((category) => !likely.includes(category)),
    };
  }

  private day(): { allowance: number; stopped: boolean; used: number } {
    const today = this.today();
    const row = this.db.query<{ allowance: number; stopped: number }, [string, string]>(
      "SELECT allowance, stopped FROM catch_up_day WHERE scope = ? AND day = ?",
    ).get(this.scope, today);
    const { used } = this.db.query<{ used: number }, [string, string]>(`
      SELECT count(*) AS used FROM catch_up_question WHERE scope = ? AND day = ? AND status IN ('answered', 'skipped')
    `).get(this.scope, today)!;
    return { allowance: row?.allowance ?? questionsPerDay, stopped: row?.stopped === 1, used };
  }

  private setDay(change: string): void {
    const today = this.today();
    this.db.query("INSERT OR IGNORE INTO catch_up_day (scope, day) VALUES (?, ?)").run(this.scope, today);
    this.db.query(`UPDATE catch_up_day SET ${change} WHERE scope = ? AND day = ?`).run(this.scope, today);
  }

  private answered(backlog: YnabBacklog): Answered[] {
    const names = new Map(backlog.categories.map(({ id, name }) => [id, name]));
    return this.db.query<QuestionRow & { category: string; statuses: string }, [string, string]>(`
      SELECT q.id, q.merchant, q.charges, q.category, json_group_array(w.status) AS statuses
      FROM catch_up_question q JOIN catch_up_write w ON w.question_id = q.id
      WHERE q.scope = ? AND q.day = ? AND q.status = 'answered' GROUP BY q.id ORDER BY q.rowid DESC
    `).all(this.scope, this.today()).map(({ id, charges, category, statuses }) => {
      const all = JSON.parse(statuses) as string[];
      const count = (status: string) => all.filter((value) => value === status).length;
      const state = count("pending") ? "waiting" : count("written") ? "written" : count("saved") ? "saved" : "changed";
      return {
        id, state, category: names.get(category) ?? "a category YNAB no longer lists",
        payee: (JSON.parse(charges) as YnabCharge[])[0]!.payee,
        count: state === "written" ? count("written") : all.length,
      };
    });
  }

  async view(): Promise<CatchUpView> {
    await this.flush();
    const backlog = await this.read();
    const today = this.today();
    const since = this.started;
    const pending = this.pending(backlog, since ?? sinceFor("all", today));
    const { done } = this.db.query<{ done: number }, [string]>(
      "SELECT count(DISTINCT charge_id) AS done FROM catch_up_write WHERE scope = ? AND status IN ('written', 'saved')",
    ).get(this.scope)!;
    const shared = {
      demo: this.source.demo, writes: this.source.writer !== undefined, currency: backlog.currency, today,
      progress: { done, left: pending.length }, answered: this.answered(backlog), leftInYnab: backlog.leftInYnab,
    };
    if (since === undefined) {
      const choices = (["month", "quarter", "all"] as const).map((choice) => {
        const from = sinceFor(choice, today);
        const charges = pending.filter(({ date }) => date >= from);
        return { choice, since: from, charges: charges.length, merchants: new Set(charges.map(({ payee }) => merchantOf(payee))).size };
      });
      return { ...shared, kind: "welcome", choices };
    }
    const { allowance, stopped, used } = this.day();
    if (stopped || used >= allowance) return { ...shared, kind: pending.length ? "rest" : "done" };
    const open = this.current(backlog, pending);
    if (!open) return { ...shared, kind: pending.length ? "rest" : "done" };
    return { ...shared, kind: "question", question: this.describe(backlog, open), number: used + 1, allowance };
  }

  /** Saves the approval before YNAB hears about it, so a failure cannot lose or repeat it. */
  async answer(questionId: string, categoryId: string): Promise<boolean> {
    const { categories } = await this.read();
    if (!categories.some(({ id }) => id === categoryId)) return false;
    const status = this.source.writer ? "pending" : "saved";
    const saved = this.db.transaction(() => {
      const row = this.openRow();
      if (row?.id !== questionId) return false;
      const insert = this.db.query(`
        INSERT INTO catch_up_write (question_id, charge_id, scope, date, before_category, before_approved, after_category, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const { id, date, categoryId: before, approved } of JSON.parse(row.charges) as YnabCharge[]) {
        insert.run(questionId, id, this.scope, date, before, approved ? 1 : 0, categoryId, status);
      }
      this.db.query("UPDATE catch_up_question SET status = 'answered', day = ?, category = ? WHERE id = ?")
        .run(this.today(), categoryId, questionId);
      return true;
    }).immediate();
    if (saved) await this.flush();
    return saved;
  }

  async undo(questionId: string): Promise<boolean> {
    const found = this.db.transaction(() => {
      const { changes } = this.db.query("UPDATE catch_up_question SET status = 'undone' WHERE id = ? AND scope = ? AND status = 'answered'")
        .run(questionId, this.scope);
      if (!changes) return false;
      this.db.query("UPDATE catch_up_write SET status = 'undone' WHERE question_id = ? AND status = 'saved'").run(questionId);
      // A pending write may already have reached YNAB, so it is undone there too.
      this.db.query("UPDATE catch_up_write SET status = 'undoing' WHERE question_id = ? AND status IN ('pending', 'written')").run(questionId);
      return true;
    }).immediate();
    if (found) await this.flush();
    return found;
  }

  skip(questionId: string): boolean {
    return this.db.query("UPDATE catch_up_question SET status = 'skipped', day = ? WHERE id = ? AND scope = ? AND status = 'open'")
      .run(this.today(), questionId, this.scope).changes === 1;
  }

  /** These charges are not all one thing, so ask about them one at a time. */
  apart(questionId: string): boolean {
    return this.db.transaction(() => {
      const row = this.openRow();
      if (row?.id !== questionId) return false;
      this.db.query("INSERT OR IGNORE INTO catch_up_apart (scope, merchant) VALUES (?, ?)").run(this.scope, row.merchant);
      this.db.query("UPDATE catch_up_question SET status = 'settled' WHERE id = ?").run(questionId);
      return true;
    }).immediate();
  }

  stop(): void {
    this.setDay("stopped = 1");
  }

  more(): void {
    const { used } = this.day();
    this.setDay(`stopped = 0, allowance = max(allowance, ${used}) + ${questionsPerDay}`);
  }

  /** Sends saved approvals and undos. A failure leaves them for the next call. */
  private flush(): Promise<void> {
    const run = this.flushing.then(async () => {
      const { writer } = this.source;
      if (!writer) return;
      const rows = this.db.query<WriteRow, [string]>(`
        SELECT question_id AS questionId, charge_id AS chargeId, date, status, before_category AS beforeCategory,
          before_approved AS beforeApproved, after_category AS afterCategory
        FROM catch_up_write WHERE scope = ? AND status IN ('pending', 'undoing')
      `).all(this.scope);
      if (!rows.length) return;
      this.cached = undefined;
      try {
        for (const status of ["undoing", "pending"] as const) {
          const batch = rows.filter((row) => row.status === status);
          const outcomes = await writer.apply(batch.map((row) => {
            const original = { categoryId: row.beforeCategory, approved: row.beforeApproved === 1 };
            const approved = { categoryId: row.afterCategory, approved: true };
            return {
              id: row.chargeId, date: row.date,
              ...(status === "pending" ? { before: original, after: approved } : { before: approved, after: original }),
            };
          }));
          const settle = this.db.query("UPDATE catch_up_write SET status = ? WHERE question_id = ? AND charge_id = ? AND status = ?");
          for (const { questionId, chargeId } of batch) {
            const outcome = outcomes.get(chargeId);
            if (outcome) settle.run(outcome === "changed" ? "changed" : status === "pending" ? "written" : "undone", questionId, chargeId, status);
          }
        }
      } catch {
        console.error("YNAB did not take a category. Julius will try again.");
      } finally {
        this.cached = undefined;
      }
    });
    this.flushing = run;
    return run;
  }

  /** Reserves today's ping. Undefined when there is nothing to ask, or he has already asked. */
  async claimPing(): Promise<{ day: string } | undefined> {
    const day = this.today();
    if (this.started === undefined || (await this.view()).kind !== "question" || this.day().used > 0) return;
    return this.db.transaction(() => {
      const pinged = this.ids("SELECT day AS id FROM catch_up_day WHERE scope = ? AND pinged = 1 AND day = ?", day);
      if (pinged.size) return;
      const lastReply = this.db.query<{ day: string | null }, [string]>(
        "SELECT max(day) AS day FROM catch_up_question WHERE scope = ? AND status <> 'open'",
      ).get(this.scope)!.day ?? "";
      const silent = this.db.query<{ day: string }, [string, string]>(
        "SELECT day FROM catch_up_day WHERE scope = ? AND pinged = 1 AND day > ? ORDER BY day DESC",
      ).all(this.scope, lastReply);
      const last = silent[0]?.day;
      if (last && silent.length >= silentDays && last > shiftDate(day, -snoozeDays)) return;
      this.setDay("pinged = 1");
      return { day };
    }).immediate();
  }

  releasePing({ day }: { day: string }): void {
    this.db.query("UPDATE catch_up_day SET pinged = 0 WHERE scope = ? AND day = ?").run(this.scope, day);
  }

  close(): void {
    this.source.close?.();
    this.db.close();
  }
}
