import { currencyMinorDigits, spokenMoney } from "@julius-money/core";

/** A date such as "Nov 24", for code that must not read its day as an amount. */
export const spokenDay = String.raw`\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) \d{1,2}(?!\d)`;

const writtenDay = new RegExp(`${spokenDay}(?:st|nd|rd|th)?`, "gi");

export function minorDigits(currency: string): number {
  return currencyMinorDigits(currency)
    ?? new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits
    ?? 2;
}

export function formatMoney(currency: string, amountMinor: number): string {
  return spokenMoney(amountMinor, currency);
}

/** Reads a plain positive amount such as 23.45 or $1,450.00 without floating-point arithmetic. */
export function parseMoney(currency: string, value: unknown): number | undefined {
  const digits = minorDigits(currency);
  const plain = String(value ?? "").trim().replace(/^(?:[A-Z]{3}\s*|[A-Z]{0,3}\p{Sc})/u, "").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const match = plain.match(/^(\d{1,9})(?:\.(\d+))?$/);
  if (!match) return;
  const fraction = match[2] ?? "";
  if (/[1-9]/.test(fraction.slice(digits))) return;
  const amount = Number(match[1] + fraction.slice(0, digits).padEnd(digits, "0"));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
}

/** Amounts a person wrote, leaving out dates. */
export function amountsIn(currency: string, text: string): number[] {
  const numbers = text.replace(/\d{4}-\d{2}(?:-\d{2})?/g, " ").replace(writtenDay, " ").replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? [];
  return numbers.map((value) => parseMoney(currency, value)).filter((amount) => amount !== undefined);
}
