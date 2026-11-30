import type { BudgetSnapshot } from "@julius-money/core";

/** A categorized purchase the budget adapter thinks matches a new payee. */
export interface RelatedPurchase {
  id: string;
  payee: string;
  date: string;
  category: string;
  /** How close the payee spelling is, from 0 to 1. */
  score: number;
}

const scoreFloor = 0.75;
const neighborLimit = 4;
const scanLimit = 400;

/**
 * Scans one loaded month for categorized purchases with a similar payee.
 * This is the match used when no vector index is turned on. It reads only the snapshot.
 */
export function relatedPurchases(snapshot: BudgetSnapshot, payee: string, exceptId: string): RelatedPurchase[] {
  const query = trigrams(payee);
  if (query.size === 0) return [];
  const names = new Map(snapshot.categories.map(({ id, name }) => [id, name]));
  return snapshot.transactions
    .filter(({ id, outflowMinor, payee: name, categoryId }) =>
      id !== exceptId && outflowMinor > 0 && name.trim().length > 0 && categoryId !== null && names.has(categoryId))
    .sort((left, right) => right.date.localeCompare(left.date) || left.id.localeCompare(right.id))
    .slice(0, scanLimit)
    .flatMap(({ id, payee: name, date, categoryId }) => {
      const score = cosine(query, trigrams(name));
      const category = names.get(categoryId ?? "");
      if (!category || score < scoreFloor) return [];
      return [{ id, payee: name.trim(), date, category, score }];
    })
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, neighborLimit);
}

/** Letters before the store number, so CHEVRON 0203841 and CHEVRON #4411 SAN JOSE share a key. */
export function merchantKey(payee: string): string {
  const upper = payee.toUpperCase();
  const digit = upper.search(/\d/u);
  const head = digit === -1 ? upper : upper.slice(0, digit);
  const letters = head.replaceAll(/[^A-Z]+/g, " ").replaceAll(/\s+/g, " ").trim();
  if (letters.length >= 3) return letters;
  return upper.replaceAll(/[^A-Z]+/g, " ").replaceAll(/\s+/g, " ").trim();
}

function trigrams(payee: string): Map<string, number> {
  const text = `  ${merchantKey(payee)}  `;
  const counts = new Map<string, number>();
  for (let index = 0; index < text.length - 2; index += 1) {
    const gram = text.slice(index, index + 3);
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return counts;
}

function cosine(left: Map<string, number>, right: Map<string, number>): number {
  let dot = 0;
  let leftSquare = 0;
  let rightSquare = 0;
  for (const value of left.values()) leftSquare += value * value;
  for (const value of right.values()) rightSquare += value * value;
  const smaller = left.size < right.size ? left : right;
  const larger = smaller === left ? right : left;
  for (const [gram, value] of smaller) {
    const other = larger.get(gram);
    if (other !== undefined) dot += value * other;
  }
  if (leftSquare === 0 || rightSquare === 0) return 0;
  return dot / Math.sqrt(leftSquare * rightSquare);
}
