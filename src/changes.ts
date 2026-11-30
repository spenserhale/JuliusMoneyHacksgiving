import type { Database } from "bun:sqlite";
import { spokenDate, type BudgetSnapshot } from "@julius-money/core";
import { createYnabCategoryWriter } from "@julius-money/ynab";
import type { Change } from "./approvals";
import { ProviderError, type Fetch } from "./http";
import { formatMoney, minorDigits } from "./money";

type BudgetChange = Exclude<Change, { kind: "keep" }>;
type Categorize = Extract<Change, { kind: "categorize" }>;
type Move = Extract<Change, { kind: "move" }>;

export interface ChangeResult {
  applied: boolean;
  /** What the owner is told. */
  text: string;
}

/** Makes an approved change in one budget. Throwing means try again. A refusal is final. */
export interface ChangeWriter {
  apply(change: BudgetChange, saved: SavedPlan, approvalId: string): Promise<ChangeResult>;
}

const refused = (text: string): ChangeResult => ({ applied: false, text });

/** Keeps approved changes in Julius's own database, for a budget file he can only read. */
export class ChangeOverlay implements ChangeWriter {
  constructor(
    private readonly db: Database,
    private readonly sourceId: string,
    /** The month as it stands now, with earlier approved changes. */
    private readonly current: () => Promise<BudgetSnapshot | undefined>,
  ) {
    db.run(`
      CREATE TABLE IF NOT EXISTS budget_overlay (
        approval_id TEXT PRIMARY KEY NOT NULL,
        source_id TEXT NOT NULL,
        month TEXT NOT NULL,
        change TEXT NOT NULL
      )
    `);
  }

  async apply(change: BudgetChange, _saved: unknown, approvalId: string): Promise<ChangeResult> {
    const made = this.db.query("SELECT 1 FROM budget_overlay WHERE approval_id = ?").get(approvalId);
    if (!made) {
      const budget = await this.current();
      if (budget?.month !== change.month) return refused("That month has closed. I left it alone.");
      if (change.kind === "categorize") {
        const row = budget.transactions.find(({ id }) => id === change.transactionId);
        if (!row) return refused("The budget no longer has that purchase.");
        if (row.categoryId !== change.fromCategoryId) return refused("That purchase was filed somewhere else since I asked. I left it alone.");
      } else {
        const from = budget.categories.find(({ id }) => id === change.fromCategoryId);
        if (!from || from.availableMinor < change.amountMinor) {
          return refused(`${change.fromCategory} no longer has ${formatMoney(change.currency, change.amountMinor)}. I moved nothing.`);
        }
      }
    }
    this.db.query("INSERT INTO budget_overlay (approval_id, source_id, month, change) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .run(approvalId, this.sourceId, change.month, JSON.stringify(change));
    return { applied: true, text: `${describe(change)} Saved in Julius. The budget file itself is unchanged.` };
  }

  /** The snapshot with this month's approved changes. A category the file already has wins. */
  project(snapshot: BudgetSnapshot): BudgetSnapshot {
    const changes = this.db.query<{ change: string }, [string, string]>(
      "SELECT change FROM budget_overlay WHERE source_id = ? AND month = ? ORDER BY rowid",
    ).all(this.sourceId, snapshot.month).map(({ change }) => JSON.parse(change) as BudgetChange);
    if (!changes.length) return snapshot;

    const transactions = snapshot.transactions.map((row) => ({ ...row }));
    const categories = snapshot.categories.map((row) => ({ ...row }));
    const category = (id: string) => categories.find((row) => row.id === id);
    for (const change of changes) {
      const to = category(change.toCategoryId);
      if (!to) continue;
      if (change.kind === "categorize") {
        const row = transactions.find(({ id }) => id === change.transactionId);
        if (!row || row.categoryId !== change.fromCategoryId) continue;
        const from = row.categoryId === null ? undefined : category(row.categoryId);
        if (from) from.availableMinor += row.outflowMinor;
        row.categoryId = to.id;
        to.availableMinor -= row.outflowMinor;
      } else {
        const from = category(change.fromCategoryId);
        if (!from) continue;
        from.availableMinor -= change.amountMinor;
        to.availableMinor += change.amountMinor;
      }
    }
    return { ...snapshot, transactions, categories };
  }
}

export function sameName(left: string, right: unknown): boolean {
  return typeof right === "string" && left.trim().toLowerCase() === right.trim().toLowerCase();
}

export function purchaseLabel(currency: string, row: BudgetSnapshot["transactions"][number]): string {
  return `${formatMoney(currency, row.outflowMinor)} at ${row.payee.trim() || "an unknown payee"} on ${spokenDate(row.date)}`;
}

/** The change and the question for a purchase and category the records hold. */
export function categoryChange(
  budget: BudgetSnapshot, transactionId: string, category: string,
): { change: Categorize; text: string } | undefined {
  const row = budget.transactions.find(({ id }) => id === transactionId);
  const to = budget.categories.find(({ name }) => sameName(name, category));
  if (!row || !to || row.categoryId === to.id) return;
  const purchase = purchaseLabel(budget.currency, row);
  return {
    change: {
      kind: "categorize", month: budget.month, transactionId: row.id, fromCategoryId: row.categoryId,
      toCategoryId: to.id, toCategory: to.name, purchase,
    },
    text: `${purchase}. File it under ${to.name}? Nothing moves until you say so.`,
  };
}

/** What Julius asks before he moves money. `availableMinor` is what the paying category has now. */
export function moveQuestion({ amountMinor, currency, fromCategory, toCategory }: Pick<Move, "amountMinor" | "currency" | "fromCategory" | "toCategory">, availableMinor: number): string {
  return `${formatMoney(currency, amountMinor)} out of ${fromCategory} and into ${toCategory}. That leaves ${fromCategory} with ${
    formatMoney(currency, availableMinor - amountMinor)}. Do it?`;
}

export function keepQuestion(service: string): string {
  return `Keep ${service} this month? I only write down a yes.`;
}

export function keptResult(service: string): string {
  return `${service} stays this month.`;
}

/** Ends a web chat reply that is a question to approve. */
export const answerInInbox = "Approve or deny it in the inbox.";

export function describe(change: BudgetChange): string {
  return change.kind === "categorize"
    ? `Filed ${change.purchase} under ${change.toCategory}.`
    : `Moved ${formatMoney(change.currency, change.amountMinor)} from ${change.fromCategory} to ${change.toCategory}.`;
}

interface MovePlan {
  fromBefore: number;
  fromAfter: number;
  toBefore: number;
  toAfter: number;
  /** Set before the first write, because a write can land even when its reply is lost. */
  began: boolean;
}

/** A writer's saved plan for one approval. */
export interface SavedPlan {
  plan: unknown;
  save(plan: unknown): void;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/**
 * Two narrow YNAB edits through the Sprite connector: one purchase's category, and money between two categories.
 * Each reads the current value first, so a change made elsewhere is never overwritten.
 */
export function createYnabWriter({ connectionId, planId, writePlanId, fetch: send = globalThis.fetch }: {
  connectionId: string;
  planId: string;
  /** Has to repeat the plan, so a connection alone cannot write. */
  writePlanId: string;
  fetch?: Fetch;
}): ChangeWriter {
  // The same writer catch-up uses, so one piece of code files every category. It refuses any plan not named twice.
  const request = (url: string, init: RequestInit) => send(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const filer = createYnabCategoryWriter({ connectionId, planId, writePlanId, fetch: request, patch: request });
  const base = `https://api.sprites.dev/v1/gateway/custom_api/${connectionId}/v1/plans/${planId.toLowerCase()}`;

  async function call(method: "GET" | "PUT" | "PATCH", path: string, body?: unknown): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await send(base + path, {
        method,
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ProviderError("YNAB");
    }
    const decoded = record(await response.json().catch(() => undefined));
    if (!response.ok) throw new ProviderError("YNAB", response.status);
    return record(decoded.data);
  }

  /** A refusal for an answer that retrying cannot change. Anything else is worth another try. */
  function final(error: unknown): ChangeResult | undefined {
    if (!(error instanceof ProviderError)) return;
    if (error.status === 401 || error.status === 403) return refused("YNAB refused the change. The connector's token needs write access.");
    if (error.status === 404) return refused("YNAB no longer has that record. A line inside a split purchase cannot be filed from here.");
    if (error.status === 400) return refused("YNAB rejected the change. Make it in YNAB.");
  }

  async function categorize(change: Categorize): Promise<ChangeResult> {
    const path = `/transactions/${encodeURIComponent(change.transactionId)}`;
    const current = record((await call("GET", path)).transaction);
    if (current.deleted === true) return refused("YNAB no longer has that purchase.");
    if (Array.isArray(current.subtransactions) && current.subtransactions.length) {
      return refused("That purchase is split in YNAB, so its category cannot be changed from here.");
    }
    const held = current.category_id ?? null;
    if (held !== change.toCategoryId && held !== change.fromCategoryId) {
      return refused("That purchase was filed somewhere else since I asked. I left it alone.");
    }
    if (typeof current.date !== "string" || typeof current.approved !== "boolean") throw new Error("YNAB returned an unexpected purchase.");
    const outcome = (await filer.apply([{
      id: change.transactionId, date: current.date,
      before: { categoryId: held as string | null, approved: current.approved },
      // The owner's yes is also YNAB's approval.
      after: { categoryId: change.toCategoryId, approved: true },
    }])).get(change.transactionId);
    if (outcome !== "written") return refused("That purchase changed in YNAB while I was filing it. I left it alone.");
    return { applied: true, text: `${describe(change)} Saved in YNAB.` };
  }

  async function assigned(month: string, categoryId: string): Promise<{ budgeted: number; balance: number }> {
    const { budgeted, balance } = record((await call("GET", `/months/${month}-01/categories/${encodeURIComponent(categoryId)}`)).category);
    if (!Number.isSafeInteger(budgeted) || !Number.isSafeInteger(balance)) throw new Error("YNAB returned an unexpected category.");
    return { budgeted: budgeted as number, balance: balance as number };
  }

  async function move(change: Move, saved: SavedPlan): Promise<ChangeResult> {
    const { month, fromCategoryId, toCategoryId } = change;
    const digits = minorDigits(change.currency);
    const amount = change.amountMinor * 10 ** (3 - digits);
    if (digits > 3 || !Number.isSafeInteger(amount)) return refused("Julius cannot move that currency in YNAB.");

    const amountText = formatMoney(change.currency, change.amountMinor);
    let plan = saved.plan as MovePlan | undefined;
    if (!plan) {
      const [from, to] = [await assigned(month, fromCategoryId), await assigned(month, toCategoryId)];
      if (from.balance < amount) {
        return refused(`${change.fromCategory} no longer has ${amountText}. I moved nothing.`);
      }
      plan = {
        fromBefore: from.budgeted, fromAfter: from.budgeted - amount,
        toBefore: to.budgeted, toAfter: to.budgeted + amount, began: false,
      };
    }
    const keep = (next: MovePlan) => {
      plan = saved.plan = next;
      saved.save(next);
    };

    const sides = [
      { id: fromCategoryId, name: change.fromCategory, before: plan.fromBefore, after: plan.fromAfter },
      { id: toCategoryId, name: change.toCategory, before: plan.toBefore, after: plan.toAfter },
    ];
    for (const [index, { id, name, before, after }] of sides.entries()) {
      const { budgeted } = await assigned(month, id);
      if (budgeted === after) continue;
      if (budgeted !== before) {
        if (!plan.began) return refused(`${name} was changed in YNAB while I was moving the money. I moved nothing.`);
        return refused(index === 0
          ? `${name} was changed in YNAB while I was moving ${amountText}. Check ${name} and ${change.toCategory} in YNAB.`
          : `${change.fromCategory} gave up ${amountText}, but ${name} was changed in YNAB before it arrived. Finish that one in YNAB.`);
      }
      // Saved before the first write, so a retry sets the same totals instead of moving the money twice.
      if (!plan.began) keep({ ...plan, began: true });
      const written = record((await call("PATCH", `/months/${month}-01/categories/${encodeURIComponent(id)}`, { category: { budgeted: after } })).category);
      if (written.budgeted !== after) throw new Error("YNAB did not save the amount.");
    }
    return { applied: true, text: `${describe(change)} Saved in YNAB.` };
  }

  return {
    async apply(change, saved) {
      try {
        return change.kind === "categorize" ? await categorize(change) : await move(change, saved);
      } catch (error) {
        const answer = final(error);
        // A refused second half of a move needs a person, so say that the first half landed.
        if (answer && change.kind === "move" && (saved.plan as MovePlan | undefined)?.began) {
          return refused(`${answer.text} Check ${change.fromCategory} and ${change.toCategory} in YNAB before you try again.`);
        }
        if (answer) return answer;
        throw error;
      }
    },
  };
}

