import { budgetCheckIns, selectDueRenewalCheckIns, type BudgetSnapshot, type RenewalNotice } from "@julius-money/core";
import { renewalWindowDays } from "../renewal-copy";

// These are fictional demo records, not current prices or inferred household facts.
const sampleDate = "2026-11-25";
const doorDash = {
  id: "doordash-2026-11-25", date: sampleDate,
  payee: "DoorDash", outflowMinor: 2200, categoryId: "dining",
};
const starbucks = {
  id: "starbucks-2026-11-25", date: sampleDate,
  payee: "Starbucks", outflowMinor: 675, categoryId: "dining",
};
const netflix = {
  id: "netflix-2026-11-01", date: "2026-11-01",
  payee: "Netflix", outflowMinor: 1549, categoryId: "streaming",
};
const hbo: RenewalNotice = {
  occurrenceId: "fictional-household:hbo-2026-11",
  evidenceRef: "public-demo:hbo-2026-11",
  service: "HBO", amountMinor: 1599, currency: "USD", renewalDate: "2026-11-29",
};
const dinner = { meal: "Chicken, rice, and green beans", ingredientCostMinor: 600 };
const homeLatteMinor = 60;

const snapshot: BudgetSnapshot = {
  currency: "USD", month: "2026-11",
  transactions: [
    doorDash,
    starbucks,
    { id: "bookshop-2026-11-24", date: "2026-11-24", payee: "Juniper Books", outflowMinor: 1899, categoryId: null },
    netflix,
  ],
  categories: [
    { id: "groceries", name: "Groceries", availableMinor: 4500 },
    { id: "dining", name: "Dining", availableMinor: -1800 },
    { id: "books", name: "Books", availableMinor: 2500 },
    { id: "streaming", name: "Streaming", availableMinor: 2000 },
  ],
};

function usd(minor: number): string {
  return `$${(minor / 100).toFixed(2)}`;
}

/** The fictional register behind both the explainer and the connector pages. */
export function sampleFacts() {
  return { sampleDate, snapshot, renewal: hbo };
}

/** Curated savings examples for the static walkthrough; live check-ins use the register. */
export function createSavingsDemo() {
  const purchaseCopy = new Map([
    [JSON.stringify(["budget", "purchase", doorDash.id]),
      `${doorDash.payee}. ${usd(doorDash.outflowMinor)}. ${dinner.meal} at home: ${usd(dinner.ingredientCostMinor)}. That's ${usd(doorDash.outflowMinor - dinner.ingredientCostMinor)} we could have kept. Are we using the kitchen next time?`],
    [JSON.stringify(["budget", "purchase", starbucks.id]),
      `${usd(starbucks.outflowMinor)} for a ${starbucks.payee} latte. A latte at home costs ${usd(homeLatteMinor)}. That's ${usd(starbucks.outflowMinor - homeLatteMinor)} we could have kept. Is the coffee maker just a decoration?`],
  ]);
  const budget = budgetCheckIns(snapshot, sampleDate)
    .map((prompt) => ({ ...prompt, text: purchaseCopy.get(prompt.key) ?? prompt.text }));
  const renewals = selectDueRenewalCheckIns([hbo], {
    personId: "visitor", sourceId: "sample", today: sampleDate, windowDays: renewalWindowDays,
  }).map(({ key, notice }) => {
    const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" })
      .format(new Date(`${notice.renewalDate}T00:00:00Z`));
    return {
      key,
      text: `${notice.service} renews for ${usd(notice.amountMinor)} USD on ${date}. ${netflix.payee} already got ${usd(netflix.outflowMinor)} this month. That's ${usd(notice.amountMinor + netflix.outflowMinor)} for television. What are we watching that needs both?`,
    };
  });

  return { sampleDate, renewals, budget, categories: snapshot.categories };
}
