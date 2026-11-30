import { millisecondsPerDay, parseCalendarDate } from "./calendar";
import { currencyMinorDigits, isCurrencyCode } from "./currency";

export interface BudgetSnapshot {
  currency: string;
  /** Calendar month (YYYY-MM). */
  month: string;
  transactions: {
    id: string;
    /** Calendar date (YYYY-MM-DD). */
    date: string;
    payee: string;
    /** Positive values are spending. Negative values are credits. */
    outflowMinor: number;
    categoryId: string | null;
  }[];
  categories: {
    id: string;
    name: string;
    availableMinor: number;
    /** False when nobody can file a purchase here, such as a card payment or a hidden category. */
    assignable?: false;
  }[];
}

type CheckInKind = "purchase" | "uncategorized" | "stale" | "overbudget";
type CheckIn = { key: string; kind: CheckInKind; text: string };
type Transaction = BudgetSnapshot["transactions"][number];

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function isNonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isMinorAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function invalid(field: string): never {
  throw new TypeError(`Invalid budget snapshot: ${field}`);
}

/** Validates a snapshot and copies only fields in the public contract. */
export function validateBudgetSnapshot(value: unknown): BudgetSnapshot {
  const { currency, month, transactions, categories } = record(value);
  if (!isCurrencyCode(currency)) invalid("currency must be a recognized currency code");
  if (typeof month !== "string" || month.length !== 7 || !Number.isFinite(parseCalendarDate(`${month}-01`))) {
    invalid("month must be a valid YYYY-MM calendar month");
  }
  if (!Array.isArray(transactions) || !Array.isArray(categories)) {
    invalid("transactions and categories must be arrays");
  }

  const transactionIds = new Set<string>();
  const checkedTransactions = Array.from(transactions as unknown[], (value, index) => {
    const { id, date, payee, outflowMinor, categoryId } = record(value);
    if (!isNonBlank(id) || transactionIds.has(id) || typeof date !== "string"
        || !Number.isFinite(parseCalendarDate(date)) || typeof payee !== "string"
        || !isMinorAmount(outflowMinor) || (categoryId !== null && !isNonBlank(categoryId))) {
      invalid(`invalid fields or duplicate ID in transactions[${index}]`);
    }
    transactionIds.add(id);
    return { id, date, payee, outflowMinor, categoryId };
  });

  const categoryIds = new Set<string>();
  const checkedCategories = Array.from(categories as unknown[], (value, index) => {
    const { id, name, availableMinor, assignable } = record(value);
    if (!isNonBlank(id) || categoryIds.has(id) || !isNonBlank(name) || !isMinorAmount(availableMinor)) {
      invalid(`invalid fields or duplicate ID in categories[${index}]`);
    }
    categoryIds.add(id);
    return { id, name, availableMinor, ...(assignable === false ? { assignable: false as const } : {}) };
  });

  return { currency, month, transactions: checkedTransactions, categories: checkedCategories };
}

function formatMinor(amountMinor: number, currency: string, digits: number): string {
  if (digits === 0) return `${currency} ${amountMinor}`;
  const padded = String(amountMinor).padStart(digits + 1, "0");
  return `${currency} ${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Selects spending check-ins for the current budget month using calendar-day ages. */
export function budgetCheckIns(snapshot: BudgetSnapshot, today: string): CheckIn[] {
  const todayTimestamp = parseCalendarDate(today);
  if (!Number.isFinite(todayTimestamp)) throw new RangeError("today must be a valid YYYY-MM-DD calendar date");

  const { currency, month, transactions, categories } = validateBudgetSnapshot(snapshot);
  if (month !== today.slice(0, 7)) return [];

  const digits = currencyMinorDigits(currency)
    ?? new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits
    ?? 2;
  const money = (amount: number) => formatMinor(amount, currency, digits);
  const spending = transactions
    .filter(({ date, outflowMinor }) => date.startsWith(month) && date <= today && outflowMinor > 0)
    .sort((left, right) => compareText(right.date, left.date) || compareText(left.id, right.id));
  const latestByCategory = new Map<string, Transaction>();
  const checkIns: CheckIn[] = [];

  for (const transaction of spending) {
    const { id, date, payee, outflowMinor, categoryId } = transaction;
    if (categoryId !== null && !latestByCategory.has(categoryId)) {
      latestByCategory.set(categoryId, transaction);
    }
    const ageDays = (todayTimestamp - parseCalendarDate(date)) / millisecondsPerDay;
    const place = payee.trim() || "an unknown payee";
    const amount = money(outflowMinor);
    let kind: CheckInKind;
    let text: string;
    if (categoryId === null && ageDays >= 3) {
      kind = "stale";
      text = `${amount} at ${place} from ${date} is still uncategorized after ${ageDays} days. That receipt will not file itself. What category?`;
    } else if (categoryId === null) {
      kind = "uncategorized";
      text = `${amount} at ${place} on ${date} has no category. Where should this money go?`;
    } else if (ageDays < 3) {
      kind = "purchase";
      text = `${amount} at ${place} on ${date}. Somebody has to answer for this one. Did it fit the plan?`;
    } else {
      continue;
    }
    checkIns.push({ key: JSON.stringify(["budget", kind, id]), kind, text });
  }

  for (const { id, name, availableMinor, assignable } of categories.sort((left, right) => compareText(left.id, right.id))) {
    if (availableMinor >= 0 || assignable === false) continue;

    const latest = latestByCategory.get(id);
    const context = latest
      ? ` Last one I see: ${money(latest.outflowMinor)} at ${latest.payee.trim() || "an unknown payee"} on ${latest.date}.`
      : "";
    checkIns.push({
      key: JSON.stringify(["budget", "overbudget", month, id]),
      kind: "overbudget",
      text: `${name} is over by ${money(-availableMinor)} for ${month}.${context} That does not cover itself. How do we cover it?`,
    });
  }

  return checkIns;
}
