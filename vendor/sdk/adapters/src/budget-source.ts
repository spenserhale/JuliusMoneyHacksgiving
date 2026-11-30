import type { BudgetSnapshot } from "@julius-money/core";
import type { RelatedPurchase } from "./related-purchases";

/** A budget source configured for one household. Categories live in the source, not in Julius. */
export interface BudgetSource {
  /** Identifies this connection across runs. */
  readonly sourceId: string;
  /** Read categories and activity for one calendar month (YYYY-MM). */
  readBudget(month: string): Promise<BudgetSnapshot>;
  /**
   * Categorized purchases in that month that look like this payee.
   * The scan reads the month again. A vector index may replace these matches later.
   */
  relatedTransactions(month: string, payee: string, exceptId: string): Promise<RelatedPurchase[]>;
}
