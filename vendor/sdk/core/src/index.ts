/** One upcoming charge as reported by a renewal source. */
export interface RenewalNotice {
  /** Stable across repeated reads of this occurrence from the same source. */
  occurrenceId: string;
  service: string;
  /** Integer in the minor unit of the accompanying ISO 4217 currency. */
  amountMinor: number;
  currency: string;
  /** Calendar date (YYYY-MM-DD) as stated by the source. */
  renewalDate: string;
  cancellationCutoffDate?: string;
  /** Source-specific reference for looking up the original notice. */
  evidenceRef: string;
}

export { isRenewalNotice, renewalCheckInKey, selectDueRenewalCheckIns } from "./renewal-check-ins";
export { callName } from "./call-name";
export { currencyMinorDigits } from "./currency";
export { spokenDate, spokenMoney, spokenMonth } from "./spoken";
export type { RenewalCheckIn, RenewalCheckInOptions } from "./renewal-check-ins";
export { budgetCheckIns, validateBudgetSnapshot } from "./budget-check-ins";
export type { BudgetSnapshot } from "./budget-check-ins";
