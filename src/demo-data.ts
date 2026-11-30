import { randomUUID } from "node:crypto";
import plan from "../fixtures/ynab-demo.json";
import type { CatchUpConfig } from "./config";
import { createDemoYnab, fixtureMonth } from "./ynab-demo";

export interface DemoStatus {
  /** "yours" means the plan holds an account Julius did not make, so nothing here may touch it. */
  state: "empty" | "filled" | "yours" | "read-only";
  planName: string;
  url?: string;
  charges: number;
  categories: { id: string; name: string }[];
}

export interface NewCharge {
  payee: string;
  cents: number;
  date: string;
  categoryId: string | null;
}

/** Fictional data for trying catch-up. */
export interface DemoData {
  builtIn: boolean;
  status(): Promise<DemoStatus>;
  /** Fills the plan, or puts every sample charge and assigned amount back. Returns how many could not be put back. */
  restore(): Promise<number>;
  add(charge: NewCharge): Promise<void>;
  close?(): void;
}

export class NotADemoPlan extends Error {}
export class BadCharge extends Error {}

type Row = Record<string, unknown>;
interface Account { id: string; name: string; type: string; transfer_payee_id: string | null; deleted: boolean }
interface Transaction {
  id: string; import_id: string | null; amount: number; category_id: string | null; approved: boolean; deleted: boolean;
  account_id: string; date: string; payee_name: string | null;
}
interface Group { id: string; name: string; internal: boolean; deleted: boolean; categories: (Row & { id: string; name: string })[] }

const seedPrefix = "JULIUS:";
const addedPrefix = "JULIUS:add:";
const sampleGroup = "Life";
/** Account keys in the fixture, as they are named and typed in YNAB. */
const sampleAccounts: Record<string, { name: string; type: string; balance: number }> = {
  checking: { name: "Fable Checking", type: "checking", balance: 9_000_000 },
  visa: { name: "Fable Visa", type: "creditCard", balance: 0 },
  brokerage: { name: "Fable Brokerage", type: "otherAsset", balance: 5_000_000 },
};
/** A new YNAB plan already has these under its own names. */
const aliases: Record<string, string> = { rent: "rent/mortgage", gas: "transportation", transit: "transportation" };

function plainName(name: string): string {
  return name.replaceAll(/[^\p{L}\p{N}/ ]/gu, "").trim().toLowerCase();
}

function shiftMonths(date: string, months: number): string {
  const first = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  first.setUTCMonth(first.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(Number(date.slice(8)), lastDay));
  return first.toISOString().slice(0, 10);
}

/** Whole months to move the fixture, so its last month is the month of `today`. It never moves back. */
function monthsAhead(today: string): number {
  const index = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  return Math.max(0, index(today) - index(fixtureMonth));
}

/** The earlier of the UTC and local dates. YNAB does not accept a date it considers the future. */
export function calendarToday(): string {
  const now = new Date();
  return [now.toISOString().slice(0, 10), now.toLocaleDateString("sv-SE")].sort()[0]!;
}

/** Every fixture charge on its moved date. `ready` is false while YNAB would call that date the future. */
export function sampleCharges(today: string, realToday: string) {
  const months = monthsAhead(today);
  const latest = [today, realToday].sort()[0]!;
  return plan.transactions.map(([date, payee, cents, categoryId, approved, account, transfer], index) => {
    const moved = shiftMonths(date as string, months);
    return {
      importId: `${seedPrefix}${index}`, date: moved, ready: moved <= latest, payee: payee as string, amount: (cents as number) * 10,
      categoryId: categoryId as string | null, approved: approved as boolean,
      account: (account ?? "checking") as string, transfer: (transfer ?? null) as string | null,
    };
  });
}

/**
 * What the sample budget assigns, as YNAB month to fixture category to cents. The month that just ended and the one
 * that just began get the same round amounts, so the first can come up short and the second is funded and unspent.
 * An earlier month gets what its charges need once they are filed, in whole dollars.
 */
export function sampleBudget(today: string): Map<string, Map<string, number>> {
  const began = shiftMonths(fixtureMonth, monthsAhead(today));
  const ended = shiftMonths(began, -1);
  const spent = new Map<string, number>();
  for (const { date, payee, amount, categoryId } of sampleCharges(today, today)) {
    const category = categoryId ?? (plan.payees as Record<string, string>)[payee];
    if (amount < 0 && category) spent.set(`${date.slice(0, 7)}-01 ${category}`, (spent.get(`${date.slice(0, 7)}-01 ${category}`) ?? 0) - amount / 10);
  }
  // Starting from the unmoved fixture clears what an earlier fill assigned to months that are now too old.
  const first = `${plan.transactions.map(([date]) => date as string).sort()[0]!.slice(0, 7)}-01`;
  const budget = new Map<string, Map<string, number>>();
  for (let month = first; month <= began; month = shiftMonths(month, 1)) {
    budget.set(month, new Map(Object.entries(plan.monthly).map(([category, cents]) =>
      [category, month >= ended ? cents : Math.ceil((spent.get(`${month} ${category}`) ?? 0) / 100) * 100])));
  }
  return budget;
}

export function createDemoData(
  config: CatchUpConfig, statePath: string, today: () => string,
  send: (url: string, init: RequestInit) => Promise<Response> = globalThis.fetch,
  realToday: () => string = calendarToday,
): DemoData {
  return config.demo ? builtInDemo(statePath) : ynabDemo(config, today, send, realToday);
}

function builtInDemo(statePath: string): DemoData {
  const demo = createDemoYnab(statePath);
  const categories = plan.groups.filter(({ internal, name }) => !internal || name === "Food")
    .flatMap(({ categories: rows }) => rows.filter(([, , state]) => !state).map(([id, name]) => ({ id: id!, name: name! })));
  return {
    builtIn: true,
    status: async () => ({ state: "filled", planName: "Built-in demo plan", charges: demo.count(), categories }),
    async restore() {
      demo.reset();
      return 0;
    },
    async add(charge) {
      if (charge.categoryId !== null && !categories.some(({ id }) => id === charge.categoryId)) throw new BadCharge("Unknown category");
      demo.add(charge);
    },
    close: demo.close,
  };
}

function ynabDemo(
  { planId, token, connectionId, writePlanId }: Extract<CatchUpConfig, { demo: false }>,
  today: () => string,
  send: (url: string, init: RequestInit) => Promise<Response>,
  realToday: () => string,
): DemoData {
  const origin = connectionId ? `https://api.sprites.dev/v1/gateway/custom_api/${connectionId}` : "https://api.ynab.com";
  const writable = writePlanId !== undefined && writePlanId.toLowerCase() === planId.toLowerCase();

  async function call(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<Row> {
    if (method !== "GET" && !writable) throw new NotADemoPlan("YNAB writes are off for this plan");
    const response = await send(`${origin}/v1/plans/${planId.toLowerCase()}${path}`, {
      method, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(20_000),
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(() => undefined);
    if (!response?.ok) throw new Error("YNAB request failed");
    return ((await response.json()) as { data: Row }).data;
  }

  const accounts = async () => ((await call("GET", "/accounts")).accounts as Account[]).filter(({ deleted }) => !deleted);
  const transactions = async () =>
    ((await call("GET", "/transactions?since_date=2000-01-01")).transactions as Transaction[]).filter(({ deleted }) => !deleted);
  const groups = async () => ((await call("GET", "/categories")).category_groups as Group[]).filter(({ deleted }) => !deleted);

  function isSample({ name, type }: Account): boolean {
    return Object.values(sampleAccounts).some((sample) => sample.name === name && sample.type === type);
  }

  /** The check every change runs first. One account Julius did not make is enough to refuse. */
  async function requireDemoPlan(): Promise<{ accounts: Account[]; transactions: Transaction[] }> {
    const [held, rows] = await Promise.all([accounts(), transactions()]);
    if (!held.every(isSample) || (!held.length && rows.length)) throw new NotADemoPlan("This plan has accounts Julius did not make");
    return { accounts: held, transactions: rows };
  }

  function fileable(all: Group[]) {
    return all.filter(({ name, internal }) => !(internal && ["Internal Master Category", "Credit Card Payments", "Hidden Categories"].includes(name)))
      .flatMap(({ categories }) => categories.filter((row) => row.deleted !== true && row.hidden !== true && row.internal !== true));
  }

  /** Finds each fixture category in the plan by name, and makes the ones that are missing. */
  async function categoryIds(): Promise<Map<string, string>> {
    const all = await groups();
    const byName = new Map(fileable(all).map(({ id, name }) => [plainName(name), id]));
    const wanted = plan.groups.flatMap(({ categories }) => categories.filter(([id, , state]) => !state && id !== "c-visa"));
    const ids = new Map<string, string>();
    let groupId = all.find(({ name }) => name === sampleGroup)?.id;
    for (const [id, name] of wanted) {
      const key = plainName(name!);
      let found = byName.get(key) ?? byName.get(aliases[key] ?? "");
      if (!found) {
        groupId ??= ((await call("POST", "/category_groups", { category_group: { name: sampleGroup } })).category_group as Group).id;
        found = ((await call("POST", "/categories", { category: { name, category_group_id: groupId } })).category as { id: string }).id;
      }
      ids.set(id!, found);
    }
    return ids;
  }

  /** Assigns the sample budget, sending only the amounts that differ. Returns how many YNAB did not keep. */
  async function restoreBudget(ids: Map<string, string>, checking: Account): Promise<number> {
    const budget = sampleBudget(today());
    // The opening money has to arrive before the first month that spends it.
    const first = [...budget.keys()][0]!;
    const opening = (await transactions()).find(({ account_id, payee_name, date }) =>
      account_id === checking.id && payee_name === "Starting Balance" && date > first);
    if (opening) await call("PATCH", "/transactions", { transactions: [{ id: opening.id, date: first, approved: opening.approved }] });

    let wrong = 0;
    for (const [month, amounts] of budget) {
      // Two fixture categories can share one category in a new YNAB plan.
      const targets = new Map<string, number>();
      for (const [key, cents] of amounts) {
        const id = ids.get(key)!;
        targets.set(id, (targets.get(id) ?? 0) + cents * 10);
      }
      const differing = async () => {
        const { categories } = (await call("GET", `/months/${month}`)).month as { categories: { id: string; budgeted: number }[] };
        const held = new Map(categories.map(({ id, budgeted }) => [id, budgeted]));
        return [...targets].filter(([id, amount]) => (held.get(id) ?? 0) !== amount);
      };
      const changes = await differing();
      for (const [id, budgeted] of changes) await call("PATCH", `/months/${month}/categories/${id}`, { category: { budgeted } });
      if (changes.length) wrong += (await differing()).length;
    }
    return wrong;
  }

  return {
    builtIn: false,
    async status() {
      const [held, rows, all, name] = await Promise.all([accounts(), transactions(), groups(), planName()]);
      const state = !held.length && !rows.length ? "empty" : held.length && held.every(isSample) ? "filled" : "yours";
      return {
        state: state === "yours" || writable ? state : "read-only",
        planName: name, url: `https://app.ynab.com/${planId.toLowerCase()}/budget`, charges: rows.length,
        categories: fileable(all).map(({ id, name: label }) => ({ id, name: label })),
      };
    },
    async restore() {
      const held = new Map((await requireDemoPlan()).accounts.map((account) => [account.name, account]));
      for (const sample of Object.values(sampleAccounts)) {
        if (!held.has(sample.name)) held.set(sample.name, (await call("POST", "/accounts", { account: sample })).account as Account);
      }
      const ids = await categoryIds();
      const charges = sampleCharges(today(), realToday());
      const account = (key: string) => held.get(sampleAccounts[key]!.name)!;
      const category = (id: string | null) => id === null ? null : ids.get(id)!;

      const before = new Map((await transactions()).flatMap((row) => row.import_id ? [[row.import_id, row] as const] : []));
      const missing = charges.filter(({ importId, ready }) => ready && !before.has(importId));
      if (missing.length) {
        await call("POST", "/transactions", { transactions: missing.map(({ importId, date, payee, amount, categoryId, approved, account: from, transfer }) => ({
          account_id: account(from).id, date, amount, approved, cleared: "cleared", import_id: importId,
          ...(transfer ? { payee_id: account(transfer).transfer_payee_id } : { payee_name: payee, category_id: category(categoryId) }),
        })) });
      }
      for (const row of before.values()) {
        if (row.import_id!.startsWith(addedPrefix)) await call("DELETE", `/transactions/${row.id}`);
      }

      const wrong = async () => {
        const now = new Map((await transactions()).flatMap((row) => row.import_id ? [[row.import_id, row] as const] : []));
        return charges.flatMap(({ importId, date, ready, amount, categoryId, approved, transfer }) => {
          const row = now.get(importId);
          // The amount has to match too, so a reordered fixture cannot relabel somebody's charge.
          if (!row || transfer || row.amount !== amount) return [];
          const target = { id: row.id, category_id: category(categoryId), approved, date: ready ? date : row.date };
          return row.category_id === target.category_id && row.approved === approved && row.date === target.date ? [] : [target];
        });
      };
      const changes = await wrong();
      if (changes.length) await call("PATCH", "/transactions", { transactions: changes });
      const unfiled = changes.length ? (await wrong()).length : 0;
      return unfiled + await restoreBudget(ids, account("checking"));
    },
    async add({ payee, cents, date, categoryId }) {
      const visa = (await requireDemoPlan()).accounts.find(({ name }) => name === sampleAccounts.visa!.name);
      if (!visa) throw new NotADemoPlan("Fill the plan first");
      if (categoryId !== null && !fileable(await groups()).some(({ id }) => id === categoryId)) throw new BadCharge("Unknown category");
      await call("POST", "/transactions", { transaction: {
        account_id: visa.id, date, amount: -cents * 10, payee_name: payee, category_id: categoryId, approved: false,
        cleared: "cleared", import_id: `${addedPrefix}${randomUUID().slice(0, 8)}`,
      } });
    },
  };

  async function planName(): Promise<string> {
    const response = await send(`${origin}/v1/plans`, {
      method: "GET", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(20_000),
      headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    }).catch(() => undefined);
    const plans = response?.ok ? ((await response.json()) as { data: { plans: { id: string; name: string }[] } }).data.plans : [];
    return plans.find(({ id }) => id.toLowerCase() === planId.toLowerCase())?.name ?? "Connected YNAB plan";
  }
}
