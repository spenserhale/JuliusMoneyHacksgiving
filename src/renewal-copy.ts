import { currencyMinorDigits, type RenewalCheckIn } from "@julius-money/core";

export const renewalWindowDays = 7;
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

function displayDate(date: string): string {
  return dateFormat.format(new Date(`${date}T00:00:00Z`));
}

function displayCharge(amountMinor: number, currency: string): string {
  const precision = currencyMinorDigits(currency);
  const format = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 0;
  const divisor = 10n ** BigInt(digits);
  const minor = BigInt(amountMinor);
  // Format the integer part and fill in the exact fraction from the source.
  const fraction = String(minor % divisor).padStart(digits, "0");
  const price = format.formatToParts(minor / divisor)
    .map((part) => part.type === "fraction" ? fraction : part.value).join("");
  return `${price} ${currency}`;
}

export function renewalPromptText({ notice, deadlineDate }: RenewalCheckIn): string {
  const price = displayCharge(notice.amountMinor, notice.currency);
  const deadline = deadlineDate === notice.renewalDate
    ? ""
    : ` If you want to cancel, the deadline is ${displayDate(deadlineDate)}.`;
  // The fictional household budgets $2.50 per taco on taco night.
  const tacoCents = 250;
  const beat = notice.currency === "USD" && notice.amountMinor % tacoCents === tacoCents - 1
    ? ` At $2.50 a taco, that's a penny short of taco number ${Math.floor(notice.amountMinor / tacoCents) + 1}.`
    : ` That is ${price} whether anybody uses it or not.`;
  return `${notice.service} renews for ${price} on ${displayDate(notice.renewalDate)}.${deadline}${beat} Are you still using it? It does not cancel itself.`;
}
