import { validateBudgetSnapshot, type BudgetSnapshot } from "@julius-money/core";
import type { BudgetSource } from "./budget-source";
import { relatedPurchases } from "./related-purchases";

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function invalidFile(): never {
  throw new Error("Invalid budget file");
}

/** Read a standard month snapshot or a custom category list for the requested month. */
export function parseBudgetFile(content: string, month: string): BudgetSnapshot {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error("Budget file contains invalid JSON");
  }
  const document = record(data) ?? invalidFile();
  if (document.kind === "standard") {
    const snapshot = validateBudgetSnapshot(data);
    if (snapshot.month !== month) throw new Error("Budget file is for a different month");
    return snapshot;
  }
  if (document.kind !== "custom") throw new Error("Budget file kind must be standard or custom");
  if ("month" in document || "transactions" in document || !Array.isArray(document.categories)) invalidFile();

  const categories = document.categories.map((value) => {
    const category = record(value) ?? invalidFile();
    if ("availableMinor" in category || !Object.hasOwn(category, "monthlyMinor")) invalidFile();
    const { id, name, monthlyMinor } = category;
    if (typeof monthlyMinor !== "number" || !Number.isSafeInteger(monthlyMinor) || monthlyMinor < 0) invalidFile();
    return { id, name, availableMinor: monthlyMinor };
  });
  return validateBudgetSnapshot({ currency: document.currency, month, categories, transactions: [] });
}

/** A budget file the household keeps when no vendor holds the categories. */
export function createBudgetFileSource({ sourceId, readText }: {
  sourceId: string;
  readText: () => Promise<string>;
}): BudgetSource {
  if (!sourceId.trim()) throw new TypeError("Invalid budget source ID");
  const source: BudgetSource = {
    sourceId,
    readBudget(month) {
      return readText().then((content) => parseBudgetFile(content, month));
    },
    async relatedTransactions(month, payee, exceptId) {
      return relatedPurchases(await source.readBudget(month), payee, exceptId);
    },
  };
  return source;
}
