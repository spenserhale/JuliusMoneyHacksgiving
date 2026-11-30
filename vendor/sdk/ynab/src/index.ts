import type { RenewalSource } from "@julius-money/adapters";
import type { RenewalNotice } from "@julius-money/core";
import {
  asRecord, createYnabReader, invalidResponse, isCalendarDate, isSafeInteger, isUuid,
  type YnabConnectionOptions,
} from "./api";

export type { YnabFetch, YnabConnectionOptions } from "./api";
export { readYnabBacklog, type YnabBacklog, type YnabCategory, type YnabCharge } from "./backlog";
export {
  createYnabCategoryWriter, type YnabCategoryChange, type YnabCategoryWriter, type YnabWriteFetch,
} from "./category-writer";
export {
  createYnabBudgetSource, loadYnabBudgetSnapshot, probeYnabTransaction,
  type YnabBudgetSnapshotOptions, type YnabProbe,
} from "./budget-source";

export interface YnabRenewalSourceOptions extends YnabConnectionOptions {
  /** Scheduled transaction UUIDs explicitly designated as subscriptions. */
  subscriptionScheduleIds: readonly string[];
}

const frequencies = new Set([
  "never", "daily", "weekly", "everyOtherWeek", "twiceAMonth", "every4Weeks",
  "monthly", "everyOtherMonth", "every3Months", "every4Months", "twiceAYear", "yearly",
  "everyOtherYear",
]);

export function createYnabRenewalSource(options: YnabRenewalSourceOptions): RenewalSource {
  const { sourceId, planUrl, readData, readCurrency } = createYnabReader(options);
  const { subscriptionScheduleIds } = options;
  if (!Array.isArray(subscriptionScheduleIds)) throw new Error("Invalid YNAB configuration");

  const selectedIds = new Set<string>();
  for (const id of subscriptionScheduleIds) {
    if (!isUuid(id)) throw new Error("Invalid YNAB configuration");
    selectedIds.add(id.toLowerCase());
  }

  const schedulesUrl = `${planUrl}/scheduled_transactions`;

  return {
    sourceId,
    async readUpcoming() {
      if (selectedIds.size === 0) return [];

      const { currency, toMinorUnits } = await readCurrency();

      const { scheduled_transactions, server_knowledge } = await readData(schedulesUrl);
      if (!Array.isArray(scheduled_transactions) || !isSafeInteger(server_knowledge) || server_knowledge < 0) {
        invalidResponse();
      }

      const notices: RenewalNotice[] = [];
      const seenIds = new Set<string>();
      for (const value of scheduled_transactions as unknown[]) {
        const row = asRecord(value) ?? invalidResponse();
        const {
          id, account_id, account_name, amount, date_first, date_next, deleted,
          frequency, payee_name, transfer_account_id, subtransactions,
        } = row;
        if (!isUuid(id) || !isUuid(account_id) || typeof account_name !== "string"
            || !isSafeInteger(amount) || !isCalendarDate(date_first) || !isCalendarDate(date_next)
            || typeof deleted !== "boolean" || typeof frequency !== "string" || !frequencies.has(frequency)
            || (payee_name != null && typeof payee_name !== "string")
            || (transfer_account_id != null && !isUuid(transfer_account_id))
            || !Array.isArray(subtransactions)) {
          invalidResponse();
        }

        const scheduleId = id.toLowerCase();
        if (seenIds.has(scheduleId)) invalidResponse();
        seenIds.add(scheduleId);

        if (!selectedIds.has(scheduleId) || deleted || frequency === "never" || amount >= 0
            || transfer_account_id != null || subtransactions.length !== 0) {
          continue;
        }

        const service = payee_name?.trim();
        if (!service) invalidResponse();

        const amountMinor = toMinorUnits(-amount);

        notices.push({
          occurrenceId: `${sourceId}:${scheduleId}:${date_next}`,
          service,
          amountMinor,
          currency,
          renewalDate: date_next,
          evidenceRef: `${schedulesUrl}/${scheduleId}`,
        });
      }

      return notices;
    },
  };
}
