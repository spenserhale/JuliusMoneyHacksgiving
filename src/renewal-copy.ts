import { spokenDate, spokenMoney, type RenewalCheckIn } from "@julius-money/core";

export const renewalWindowDays = 7;

export function renewalPromptText({ notice, deadlineDate }: RenewalCheckIn): string {
  const price = spokenMoney(notice.amountMinor, notice.currency);
  const deadline = deadlineDate === notice.renewalDate
    ? ""
    : ` If you want out, the last day is ${spokenDate(deadlineDate)}.`;
  // The fictional household budgets $2.50 per taco on taco night.
  const tacoCents = 250;
  const beat = notice.currency === "USD" && notice.amountMinor % tacoCents === tacoCents - 1
    ? ` At $2.50 a taco, that's a penny short of taco number ${Math.floor(notice.amountMinor / tacoCents) + 1}.`
    : ` That's ${price} whether anybody looks at it or not.`;
  return `${notice.service} renews for ${price} on ${spokenDate(notice.renewalDate)}.${deadline}${beat} You still using it, or is it just sitting there?`;
}
