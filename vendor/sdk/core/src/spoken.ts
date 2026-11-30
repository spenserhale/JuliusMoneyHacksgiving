import { parseCalendarDate } from "./calendar";
import { currencyMinorDigits } from "./currency";

/**
 * Money the way Julius says it: "$14.99", not "USD 14.99". A currency with no symbol of its own keeps its code.
 * The digits come from the minor units, so no amount is rounded.
 */
export function spokenMoney(amountMinor: number | bigint, currency: string): string {
  const precision = currencyMinorDigits(currency);
  const format = new Intl.NumberFormat("en-US", {
    style: "currency", currency, minimumFractionDigits: precision, maximumFractionDigits: precision,
  });
  const divisor = 10n ** BigInt(format.resolvedOptions().maximumFractionDigits ?? 0);
  const minor = BigInt(amountMinor);
  const size = minor < 0n ? -minor : minor;
  const fraction = String(size % divisor).padStart(String(divisor).length - 1, "0");
  const text = format.formatToParts(size / divisor)
    .map((part) => part.type === "fraction" ? fraction : part.value).join("").replace(/\s/g, " ");
  return minor < 0n ? `-${text}` : text;
}

function format(date: string, options: Intl.DateTimeFormatOptions): string {
  const timestamp = parseCalendarDate(date);
  return Number.isFinite(timestamp) ? new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(timestamp) : date;
}

/** A calendar date the way Julius says it: "Nov 24". With `today`, another year is named: "Nov 24, 2025". */
export function spokenDate(date: string, today?: string): string {
  const year = today !== undefined && today.slice(0, 4) !== date.slice(0, 4) ? "numeric" as const : undefined;
  return format(date, { month: "short", day: "numeric", year });
}

/** The month of a date or a YYYY-MM month: "November". */
export function spokenMonth(month: string): string {
  return format(`${month.slice(0, 7)}-01`, { month: "long" });
}
