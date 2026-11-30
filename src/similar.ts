import { relatedPurchases, type RelatedPurchase } from "@julius-money/adapters";
import { spokenDate, type BudgetSnapshot } from "@julius-money/core";

/** One spending row stored for similarity. Category is the display name. */
export interface Purchase {
  id: string;
  payee: string;
  date: string;
  category: string | null;
  amountMinor: number;
  currency: string;
}

/** Optional vector index. Absent means the budget adapter's scan is the only match. */
export interface PurchaseIndex {
  remember(purchases: readonly Purchase[]): Promise<void>;
  /** Categorized purchases nearest to this payee, excluding the charge being categorized. */
  similar(payee: string, exceptId: string): Promise<RelatedPurchase[]>;
}

interface Prompt {
  key: string;
  kind: string;
  text: string;
}

/** Splits the evidence block off a check-in so the receipt still ends with its question. */
export const similarHeading = "\n\nSimilar categorized purchases:\n";

const memoryLimit = 400;

export function receiptOf(text: string): string {
  const index = text.indexOf(similarHeading);
  return index === -1 ? text : text.slice(0, index);
}

/** Positive outflows, newest first, capped so a month cannot grow the index without bound. */
export function purchasesFrom(snapshot: BudgetSnapshot): Purchase[] {
  const names = new Map(snapshot.categories.map(({ id, name }) => [id, name]));
  return snapshot.transactions
    .filter(({ outflowMinor, payee }) => outflowMinor > 0 && payee.trim().length > 0)
    .sort((left, right) => right.date.localeCompare(left.date) || left.id.localeCompare(right.id))
    .slice(0, memoryLimit)
    .map(({ id, payee, date, outflowMinor, categoryId }) => ({
      id,
      payee: payee.trim(),
      date,
      category: categoryId === null ? null : names.get(categoryId) ?? null,
      amountMinor: outflowMinor,
      currency: snapshot.currency,
    }));
}

function purchaseId(key: string, kind: string): string | undefined {
  if (kind !== "uncategorized" && kind !== "stale") return;
  try {
    const parsed = JSON.parse(key) as unknown;
    if (!Array.isArray(parsed) || parsed[0] !== "budget" || parsed[1] !== kind || typeof parsed[2] !== "string") return;
    return parsed[2];
  } catch {
    return;
  }
}

function oneLine(value: string): string {
  return value.replaceAll(/[\r\n]+/g, " ").trim();
}

function evidence(neighbors: readonly RelatedPurchase[]): string {
  if (!neighbors.length) return "";
  const lines = neighbors.map(({ payee, date, category, score }) =>
    `- ${oneLine(payee)} on ${spokenDate(date)} was ${oneLine(category)} (${score.toFixed(2)})`);
  const [first] = neighbors;
  const agreed = neighbors.length >= 2 && first && neighbors.every(({ category }) => category === first.category)
    ? `\nThese look like ${oneLine(first.category)}.`
    : "";
  return `${similarHeading}${lines.join("\n")}${agreed}`;
}

/**
 * Adds the budget adapter's related purchases under uncategorized check-ins.
 * A Pinecone index, when passed, may replace those matches. Any Pinecone failure
 * keeps the adapter's matches. Other check-ins stay exact.
 */
export async function annotatePurchases<T extends Prompt>(
  snapshot: BudgetSnapshot,
  prompts: readonly T[],
  pinecone?: PurchaseIndex,
): Promise<T[]> {
  if (pinecone) {
    try {
      await pinecone.remember(purchasesFrom(snapshot));
    } catch {
      console.error("Pinecone upsert failed. The budget adapter will match payees.");
    }
  }
  const payees = new Map(snapshot.transactions.map(({ id, payee }) => [id, payee.trim()]));
  return Promise.all(prompts.map(async (prompt) => {
    const id = purchaseId(prompt.key, prompt.kind);
    const payee = id ? payees.get(id) : undefined;
    if (!id || !payee) return prompt;
    const extra = evidence(await matches(snapshot, payee, id, pinecone));
    return extra ? { ...prompt, text: prompt.text + extra } : prompt;
  }));
}

/** Pinecone hits when the index is on and answers. Otherwise the budget adapter's scan. */
async function matches(
  snapshot: BudgetSnapshot,
  payee: string,
  exceptId: string,
  pinecone: PurchaseIndex | undefined,
): Promise<RelatedPurchase[]> {
  const scanned = relatedPurchases(snapshot, payee, exceptId);
  if (!pinecone) return scanned;
  try {
    const found = await pinecone.similar(payee, exceptId);
    if (found.length) return found;
    if (scanned.length) console.error("Pinecone returned no similar purchases. Using the budget adapter.");
  } catch {
    console.error("Pinecone search failed. Using the budget adapter.");
  }
  return scanned;
}
