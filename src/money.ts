import { currencyMinorDigits } from "@julius-money/core";

export function minorDigits(currency: string): number {
  return currencyMinorDigits(currency)
    ?? new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits
    ?? 2;
}

export function formatMoney(currency: string, amountMinor: number): string {
  const digits = minorDigits(currency);
  const text = String(Math.abs(amountMinor)).padStart(digits + 1, "0");
  const value = digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text;
  return `${currency} ${amountMinor < 0 ? "-" : ""}${value}`;
}

/** Reads a plain positive amount such as 23.45 without floating-point arithmetic. */
export function parseMoney(currency: string, value: unknown): number | undefined {
  const digits = minorDigits(currency);
  const match = String(value ?? "").trim().replace(/^(?:[A-Z]{3}\s*|\$)/, "").match(/^(\d{1,9})(?:\.(\d+))?$/);
  if (!match) return;
  const fraction = match[2] ?? "";
  if (/[1-9]/.test(fraction.slice(digits))) return;
  const amount = Number(match[1] + fraction.slice(0, digits).padEnd(digits, "0"));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
}

/** Amounts a person wrote, leaving out dates. */
export function amountsIn(currency: string, text: string): number[] {
  const numbers = text.replace(/\d{4}-\d{2}(?:-\d{2})?/g, " ").replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? [];
  return numbers.map((value) => parseMoney(currency, value)).filter((amount) => amount !== undefined);
}
