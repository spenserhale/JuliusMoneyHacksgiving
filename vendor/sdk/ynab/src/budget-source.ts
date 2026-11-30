import { relatedPurchases, type BudgetSource } from "@julius-money/adapters";
import type { BudgetSnapshot } from "@julius-money/core";
import {
  asRecord, createYnabReader, invalidResponse, isCalendarDate, isSafeInteger,
  type YnabConnectionOptions,
} from "./api";

export interface YnabBudgetSnapshotOptions extends YnabConnectionOptions {
  /** The explicit YNAB plan month (YYYY-MM). */
  month: string;
}

function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) invalidResponse();
  return value.map((row: unknown) => asRecord(row) ?? invalidResponse());
}

function nonblank(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalidResponse();
  return value;
}

function optionalId(value: unknown): string | null {
  return value == null ? null : nonblank(value);
}

function deleted(row: Record<string, unknown>): boolean {
  if (typeof row.deleted !== "boolean") invalidResponse();
  return row.deleted;
}

function payeeName(value: unknown): string {
  if (value != null && typeof value !== "string") invalidResponse();
  return value?.trim() ?? "";
}

/** Read one YNAB plan as a budget source. Julius uses the plan's categories and does not write them back. */
export function createYnabBudgetSource(options: YnabConnectionOptions): BudgetSource {
  const { sourceId } = createYnabReader(options);
  const source: BudgetSource = {
    sourceId,
    readBudget(month) {
      return loadYnabBudgetSnapshot({ ...options, month });
    },
    async relatedTransactions(month, payee, exceptId) {
      return relatedPurchases(await source.readBudget(month), payee, exceptId);
    },
  };
  return source;
}

/** Read monthly available balances and gross budgeted outflows, without writing to YNAB. */
export async function loadYnabBudgetSnapshot(options: YnabBudgetSnapshotOptions): Promise<BudgetSnapshot> {
  const { month } = options;
  const monthDate = `${month}-01`;
  if (!isCalendarDate(monthDate)) throw new Error("Invalid YNAB budget month");

  const { planUrl, readCurrency, readData } = createYnabReader(options);
  const monthUrl = `${planUrl}/months/${monthDate}`;
  const [{ currency, toMinorUnits }, monthData, accountData, transactionData] = await Promise.all([
    readCurrency(),
    readData(monthUrl),
    readData(`${planUrl}/accounts`),
    readData(`${monthUrl}/transactions`),
  ]);
  const planMonth = asRecord(monthData.month);
  if (planMonth?.month !== monthDate) invalidResponse();

  const categories: BudgetSnapshot["categories"] = [];
  const categoryIds = new Set<string>();
  const internalIds = new Set<string>();
  for (const row of rows(planMonth.categories)) {
    if (deleted(row)) continue;
    const id = nonblank(row.id);
    if (categoryIds.has(id) || typeof row.internal !== "boolean") invalidResponse();
    categoryIds.add(id);
    if (row.internal) {
      internalIds.add(id);
      continue;
    }
    categories.push({ id, name: nonblank(row.name), availableMinor: toMinorUnits(row.balance) });
  }

  const accountOnBudget = new Map<string, boolean>();
  for (const row of rows(accountData.accounts)) {
    if (deleted(row)) continue;
    const id = nonblank(row.id);
    if (accountOnBudget.has(id) || typeof row.on_budget !== "boolean") invalidResponse();
    accountOnBudget.set(id, row.on_budget);
  }

  const transactions: BudgetSnapshot["transactions"] = [];
  const transactionIds = new Set<string>();
  for (const row of rows(transactionData.transactions)) {
    if (deleted(row)) continue;
    const { date } = row;
    if (!isCalendarDate(date) || date.slice(0, 7) !== month) invalidResponse();

    const onBudget = accountOnBudget.get(nonblank(row.account_id));
    if (onBudget === undefined) invalidResponse();
    if (!onBudget) continue;

    const splitLines = rows(row.subtransactions);
    const parentPayee = payeeName(row.payee_name) || payeeName(row.import_payee_name) || "Unknown payee";
    for (const line of splitLines.length ? splitLines : [row]) {
      if (deleted(line)) continue;
      const { amount } = line;
      if (!isSafeInteger(amount)) invalidResponse();
      if (amount >= 0) continue;

      const transferId = optionalId(line.transfer_account_id);
      if (transferId !== null) {
        const transferOnBudget = accountOnBudget.get(transferId);
        if (transferOnBudget === undefined) invalidResponse();
        if (transferOnBudget) continue;
      }

      const categoryId = optionalId(line.category_id);
      if (categoryId !== null && internalIds.has(categoryId)) continue;

      const id = nonblank(line.id);
      if (transactionIds.has(id)) invalidResponse();
      transactionIds.add(id);
      transactions.push({
        id, date, payee: line === row ? parentPayee : payeeName(line.payee_name) || parentPayee,
        outflowMinor: toMinorUnits(-amount), categoryId,
      });
    }
  }
  return { currency, month, categories, transactions };
}

export interface YnabProbe {
  currency: string;
  month: string;
  transaction?: {
    date: string;
    payee: string;
    outflowMinor: number;
    category: string;
  };
}

/** Read one plan outflow for the month. An empty month still means the connection answered. */
export async function probeYnabTransaction(options: YnabConnectionOptions, month: string): Promise<YnabProbe> {
  const snapshot = await loadYnabBudgetSnapshot({ ...options, month });
  const transaction = [...snapshot.transactions].sort((left, right) =>
    right.date.localeCompare(left.date) || left.id.localeCompare(right.id))[0];
  if (!transaction) return { currency: snapshot.currency, month: snapshot.month };
  const category = snapshot.categories.find(({ id }) => id === transaction.categoryId)?.name ?? "Uncategorized";
  const { date, payee, outflowMinor } = transaction;
  return { currency: snapshot.currency, month: snapshot.month, transaction: { date, payee, outflowMinor, category } };
}
