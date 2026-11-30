import {
  asRecord, createYnabReader, deleted, invalidResponse, isCalendarDate, isSafeInteger, nonblank, optionalId,
  payeeName, rows, type YnabConnectionOptions,
} from "./api";
import { cardPaymentGroup } from "./budget-source";

export interface YnabCategory {
  id: string;
  name: string;
  group: string;
}

/** One posted outflow from a budget account that takes a single category. */
export interface YnabCharge {
  id: string;
  date: string;
  payee: string;
  outflowMinor: number;
  categoryId: string | null;
  /** False while a category is only YNAB's guess. */
  approved: boolean;
}

export interface YnabBacklog {
  currency: string;
  /** Categories a person may file a purchase under. */
  categories: YnabCategory[];
  charges: YnabCharge[];
  /** Uncategorized rows that need YNAB itself. */
  leftInYnab: { deposits: number; splits: number };
}

/** Card payment categories are not marked internal themselves, so their group has to be named. */
const systemGroups = new Set(["Internal Master Category", cardPaymentGroup, "Hidden Categories"]);

/**
 * Reads a plan's outflows over a date range with GET requests only. `since` is always sent, because
 * YNAB stops at one year when it is missing. Transfers, tracking accounts, and zero amounts cannot take a category.
 */
export async function readYnabBacklog(
  options: YnabConnectionOptions & { since: string; today: string },
): Promise<YnabBacklog> {
  const { since, today } = options;
  if (!isCalendarDate(since) || !isCalendarDate(today)) throw new Error("Invalid YNAB backlog dates");
  const { planUrl, readCurrency, readData } = createYnabReader(options);
  const [{ currency, toMinorUnits }, categoryData, accountData, transactionData] = await Promise.all([
    readCurrency(),
    readData(`${planUrl}/categories`),
    readData(`${planUrl}/accounts`),
    readData(`${planUrl}/transactions?since_date=${since}&until_date=${today}`),
  ]);

  const categories: YnabCategory[] = [];
  const systemIds = new Set<string>();
  for (const group of rows(categoryData.category_groups)) {
    // YNAB also marks the groups a new plan starts with as internal, so the flag alone is not enough.
    const system = group.internal === true && systemGroups.has(nonblank(group.name));
    for (const row of rows(group.categories)) {
      const id = nonblank(row.id);
      if (system || row.internal === true) systemIds.add(id);
      else if (!deleted(row) && !deleted(group) && row.hidden !== true && group.hidden !== true) {
        categories.push({ id, name: nonblank(row.name), group: nonblank(group.name) });
      }
    }
  }

  const budgetAccounts = new Set<string>();
  for (const row of rows(accountData.accounts)) {
    if (!deleted(row) && row.on_budget === true) budgetAccounts.add(nonblank(row.id));
  }

  const charges: YnabCharge[] = [];
  const leftInYnab = { deposits: 0, splits: 0 };
  const seen = new Set<string>();
  for (const row of rows(transactionData.transactions)) {
    if (deleted(row)) continue;
    const id = nonblank(row.id);
    const { date, amount, approved } = row;
    if (seen.has(id) || !isCalendarDate(date) || !isSafeInteger(amount) || typeof approved !== "boolean") invalidResponse();
    seen.add(id);
    if (date < since || date > today || amount === 0) continue;
    if (!budgetAccounts.has(nonblank(row.account_id)) || optionalId(row.transfer_account_id) !== null) continue;

    const categoryId = optionalId(row.category_id);
    const splitLines = rows(row.subtransactions).filter((line) => !deleted(line));
    if (splitLines.length) {
      // YNAB does not accept a change to an existing split.
      if (splitLines.some((line) => optionalId(line.category_id) === null && optionalId(line.transfer_account_id) === null)) {
        leftInYnab.splits += 1;
      }
      continue;
    }
    if (amount > 0) {
      if (categoryId === null) leftInYnab.deposits += 1;
      continue;
    }
    if (categoryId !== null && systemIds.has(categoryId)) continue;
    charges.push({
      id, date, approved, categoryId, outflowMinor: toMinorUnits(-amount),
      payee: payeeName(row.payee_name) || payeeName(row.import_payee_name) || "Unknown payee",
    });
  }
  return { currency, categories, charges, leftInYnab };
}

/** Compares the fields a category change must leave alone. */
export function untouchedFields(row: Record<string, unknown>): string {
  return JSON.stringify([row.account_id, row.date, row.amount, row.payee_id ?? null, row.memo ?? null, row.cleared ?? null]);
}

export function rowsById(data: Record<string, unknown>): Map<string, Record<string, unknown>> {
  return new Map(rows(data.transactions).flatMap((row) => {
    const id = asRecord(row)?.id;
    return typeof id === "string" ? [[id, row] as const] : [];
  }));
}
