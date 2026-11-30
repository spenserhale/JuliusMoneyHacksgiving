import { currencyMinorDigits, validateBudgetSnapshot, type BudgetSnapshot, type RenewalNotice } from "@julius-money/core";

export interface Register {
  notices: readonly RenewalNotice[];
  budget?: BudgetSnapshot;
}

const identifier = /^[a-zA-Z0-9_-]+$/;
const currencies = new Set(Intl.supportedValuesOf("currency"));

export function parseRegister(content: string, evidenceFile: string): Register {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error("Renewal register contains invalid JSON");
  }

  const { accounts, budget } = requireRecord(data, "register");
  if (!Array.isArray(accounts)) throw new Error("Invalid register.accounts");

  const notices: RenewalNotice[] = [];
  const accountIds = new Set<string>();
  const occurrenceIds = new Set<string>();
  for (const [accountIndex, rawAccount] of accounts.entries()) {
    const accountPath = `accounts[${accountIndex}]`;
    const account = requireRecord(rawAccount, accountPath);
    const accountId = requireId(account.id, `${accountPath}.id`);
    if (accountIds.has(accountId)) throw new Error(`Duplicate account ID at ${accountPath}.id`);
    accountIds.add(accountId);
    if (!Array.isArray(account.renewals)) throw new Error(`Invalid ${accountPath}.renewals`);

    for (const [renewalIndex, rawRenewal] of account.renewals.entries()) {
      const renewalPath = `${accountPath}.renewals[${renewalIndex}]`;
      const renewal = requireRecord(rawRenewal, renewalPath);
      const renewalId = requireId(renewal.id, `${renewalPath}.id`);
      const occurrenceId = `${accountId}:${renewalId}`;
      if (occurrenceIds.has(occurrenceId)) throw new Error(`Duplicate renewal ID at ${renewalPath}.id`);
      occurrenceIds.add(occurrenceId);
      notices.push(toNotice(renewal, renewalPath, occurrenceId, `${evidenceFile}#${occurrenceId}`));
    }
  }
  return budget === undefined ? { notices } : { notices, budget: validateBudgetSnapshot(budget) };
}

function requireRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Invalid ${path}`);
  }
  return value as Record<string, unknown>;
}

function requireId(value: unknown, path: string): string {
  if (typeof value !== "string" || !identifier.test(value)) throw new Error(`Invalid ${path}`);
  return value;
}

function requireDate(value: unknown, path: string): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith("0000")) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
  }
  throw new Error(`Invalid ${path}`);
}

function toNotice(
  renewal: Record<string, unknown>,
  path: string,
  occurrenceId: string,
  evidenceRef: string,
): RenewalNotice {
  const { service, amountMinor, currency, renewalDate, cancellationCutoffDate } = renewal;
  if (typeof service !== "string" || !service.trim()) throw new Error(`Invalid ${path}.service`);
  if (typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new Error(`Invalid ${path}.amountMinor`);
  }
  if (typeof currency !== "string" || (currencyMinorDigits(currency) === undefined && !currencies.has(currency))) {
    throw new Error(`Invalid ${path}.currency`);
  }

  const notice: RenewalNotice = {
    occurrenceId,
    evidenceRef,
    service,
    amountMinor,
    currency,
    renewalDate: requireDate(renewalDate, `${path}.renewalDate`),
  };
  if (cancellationCutoffDate !== undefined) {
    notice.cancellationCutoffDate = requireDate(cancellationCutoffDate, `${path}.cancellationCutoffDate`);
  }
  return notice;
}
