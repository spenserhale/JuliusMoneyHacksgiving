import type { RenewalNotice } from "./index";
import { millisecondsPerDay, parseCalendarDate } from "./calendar";
import { isCurrencyCode } from "./currency";

function isNonBlankText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Checks a source record before it enters the check-in flow. */
export function isRenewalNotice(value: unknown): value is RenewalNotice {
  if (typeof value !== "object" || value === null) return false;

  const {
    occurrenceId, service, amountMinor, currency, renewalDate, cancellationCutoffDate, evidenceRef,
  } = value as Partial<Record<keyof RenewalNotice, unknown>>;

  return isNonBlankText(occurrenceId)
    && isNonBlankText(service)
    && isNonBlankText(evidenceRef)
    && typeof amountMinor === "number"
    && Number.isSafeInteger(amountMinor)
    && amountMinor >= 0
    && isCurrencyCode(currency)
    && Number.isFinite(parseCalendarDate(renewalDate))
    && (cancellationCutoffDate === undefined || Number.isFinite(parseCalendarDate(cancellationCutoffDate)));
}

/** Stable across source reads and prompt retries for the same person and occurrence. */
export function renewalCheckInKey(personId: string, sourceId: string, occurrenceId: string): string {
  if (!isNonBlankText(personId) || !isNonBlankText(sourceId) || !isNonBlankText(occurrenceId)) {
    throw new TypeError("Renewal check-in IDs must be nonblank strings");
  }

  return JSON.stringify([personId, sourceId, occurrenceId]);
}

export interface RenewalCheckInOptions {
  personId: string;
  sourceId: string;
  /** Current calendar date (YYYY-MM-DD) in the person's timezone. */
  today: string;
  /** Maximum calendar days until the deadline, inclusive. */
  windowDays: number;
  keptKeys?: ReadonlySet<string>;
}

export interface RenewalCheckIn {
  key: string;
  notice: RenewalNotice;
  deadlineDate: string;
}

/** Selects valid, undecided occurrences whose deadline is ahead and within the window. */
export function selectDueRenewalCheckIns(
  notices: readonly unknown[],
  { personId, sourceId, today, windowDays, keptKeys }: RenewalCheckInOptions,
): RenewalCheckIn[] {
  const todayTimestamp = parseCalendarDate(today);
  if (!Number.isFinite(todayTimestamp)) throw new RangeError("today must be a valid YYYY-MM-DD calendar date");
  if (!Number.isSafeInteger(windowDays) || windowDays < 0) {
    throw new RangeError("windowDays must be a nonnegative safe integer");
  }
  if (!isNonBlankText(personId) || !isNonBlankText(sourceId)) {
    throw new TypeError("personId and sourceId must be nonblank strings");
  }

  const due: RenewalCheckIn[] = [];
  const selectedKeys = new Set<string>();
  for (const notice of notices) {
    if (!isRenewalNotice(notice)) continue;

    const { renewalDate, cancellationCutoffDate } = notice;
    const deadlineDate = cancellationCutoffDate && cancellationCutoffDate < renewalDate
      ? cancellationCutoffDate
      : renewalDate;
    const daysUntilDeadline = (parseCalendarDate(deadlineDate) - todayTimestamp) / millisecondsPerDay;
    if (daysUntilDeadline <= 0 || daysUntilDeadline > windowDays) continue;

    const key = renewalCheckInKey(personId, sourceId, notice.occurrenceId);
    if (keptKeys?.has(key) || selectedKeys.has(key)) continue;

    due.push({ key, notice, deadlineDate });
    selectedKeys.add(key);
  }

  return due;
}
