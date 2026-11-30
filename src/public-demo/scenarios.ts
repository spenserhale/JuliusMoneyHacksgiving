import { budgetCheckIns, selectDueRenewalCheckIns, type BudgetSnapshot, type RenewalNotice } from "@julius-money/core";
import { demoName } from "../demo-person";
import { renewalWindowDays } from "../renewal-copy";

// These are fictional demo records, not current prices or inferred household facts.
const sampleDate = "2026-11-25";
const doorDash = {
  id: "doordash-2026-11-25", date: sampleDate,
  payee: "DoorDash", outflowMinor: 2200, categoryId: "dining",
};
const gasPlanMinor = 12000;
const gasFills = [
  { id: "gas-2026-11-06", date: "2026-11-06", payee: "Route 9 Gas", outflowMinor: 5400, categoryId: "gas" },
  { id: "gas-2026-11-13", date: "2026-11-13", payee: "Route 9 Gas", outflowMinor: 5200, categoryId: "gas" },
  { id: "gas-2026-11-21", date: "2026-11-21", payee: "Route 9 Gas", outflowMinor: 5200, categoryId: "gas" },
];
const gas = {
  id: "gas", name: "Gas",
  availableMinor: gasPlanMinor - gasFills.reduce((sum, { outflowMinor }) => sum + outflowMinor, 0),
};
// The household says these can give. A budget snapshot does not record which categories are discretionary.
const groceries = { id: "groceries", name: "Groceries", availableMinor: 4500 };
const fun = { id: "fun", name: "Fun money", availableMinor: 6000 };
const dining = { id: "dining", name: "Dining", availableMinor: 4500 };
const netflix = {
  id: "netflix-2026-11-01", date: "2026-11-01",
  payee: "Netflix", outflowMinor: 1549, categoryId: "streaming",
};
const hbo: RenewalNotice = {
  occurrenceId: "fictional-household:hbo-2026-11",
  evidenceRef: "public-demo:hbo-2026-11",
  service: "HBO", amountMinor: 1599, currency: "USD", renewalDate: "2026-11-29",
};
const bookshop = {
  id: "bookshop-2026-11-24", date: "2026-11-24",
  payee: "Juniper Books", outflowMinor: 1899, categoryId: null,
};
const dinner = { meal: "Chicken, rice, and green beans", ingredientCostMinor: 600 };

const snapshot: BudgetSnapshot = {
  currency: "USD", month: "2026-11",
  transactions: [
    doorDash,
    bookshop,
    netflix,
    ...gasFills,
  ],
  categories: [
    groceries,
    dining,
    fun,
    gas,
    { id: "books", name: "Books", availableMinor: 2500 },
    { id: "streaming", name: "Streaming", availableMinor: 2000 },
  ],
};

function usd(minor: number): string {
  return `$${(minor / 100).toFixed(2)}`;
}

const shortfallMinor = -gas.availableMinor;

const closingDate = "2026-11-30";
// What the example answers do to each category by the end of the month.
const closingMoves: Record<string, number> = {
  gas: shortfallMinor, fun: -shortfallMinor, books: -bookshop.outflowMinor, streaming: -hbo.amountMinor,
};
/** The same month after Fun money covers Gas, Juniper Books is filed, and HBO renews. Nothing else was bought. */
const closing: BudgetSnapshot = {
  ...snapshot,
  transactions: [
    ...snapshot.transactions.map((item) => item.id === bookshop.id ? { ...item, categoryId: "books" } : item),
    { id: "hbo-2026-11-29", date: hbo.renewalDate, payee: hbo.service, outflowMinor: hbo.amountMinor, categoryId: "streaming" },
  ],
  categories: snapshot.categories.map((category) => ({
    ...category, availableMinor: category.availableMinor + (closingMoves[category.id] ?? 0),
  })),
};

/** The fictional register behind both the explainer and the connector pages. */
export function sampleFacts() {
  return { sampleDate, snapshot, renewal: hbo, closingDate, closing };
}

/** The finished month. The pleased face is only for a month with nothing below zero. */
function closedMonth() {
  if (closing.categories.some(({ availableMinor }) => availableMinor < 0)) {
    throw new Error("The sample month must finish with every category at zero or better.");
  }
  const left = (id: string) => closing.categories.find((category) => category.id === id)!.availableMinor;
  const total = closing.categories.reduce((sum, { availableMinor }) => sum + availableMinor, 0);
  const count = closing.categories.length;
  return {
    date: closingDate, month: "November", count,
    gasLeft: usd(left(gas.id)), funLeft: usd(left(fun.id)),
    rows: closing.categories.map(({ name, availableMinor }) => ({ name, left: usd(availableMinor) })),
    total: usd(total),
    text: `${count} categories? And none of them over? That's ${usd(total)} worth of still got it, ${demoName}. Where we putting it?`,
  };
}

/** Curated savings examples for the static walkthrough; live check-ins use the register. */
export function createSavingsDemo() {
  const budgetCopy = new Map([
    [JSON.stringify(["budget", "purchase", doorDash.id]),
      `${doorDash.payee}? ${usd(doorDash.outflowMinor)}? ${dinner.meal} at home is ${usd(dinner.ingredientCostMinor)}. That's ${usd(doorDash.outflowMinor - dinner.ingredientCostMinor)} worth of doorbell. We using the kitchen next time, ${demoName}?`],
    [JSON.stringify(["budget", "overbudget", snapshot.month, gas.id]),
      `${gas.name} is over by ${usd(shortfallMinor)}? That's ${usd(shortfallMinor)} worth of driving and no gas money. ${fun.name} has ${usd(fun.availableMinor)}. ${dining.name} has ${usd(dining.availableMinor)}. Somebody's buying this gas. Which one, ${demoName}?`],
  ]);
  const budget = budgetCheckIns(snapshot, sampleDate)
    .map((prompt) => ({ ...prompt, text: budgetCopy.get(prompt.key) ?? prompt.text }));
  const renewals = selectDueRenewalCheckIns([hbo], {
    personId: "visitor", sourceId: "sample", today: sampleDate, windowDays: renewalWindowDays,
  }).map(({ key, notice }) => {
    const date = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" })
      .format(new Date(`${notice.renewalDate}T00:00:00Z`));
    return {
      key,
      text: `${notice.service}? ${usd(notice.amountMinor)} on ${date}? ${netflix.payee} already got ${usd(netflix.outflowMinor)} this month. That's ${usd(notice.amountMinor + netflix.outflowMinor)} worth of looking at the TV. What you trying to do, ${demoName}, watch a show or buy the station?`,
    };
  });

  const delivery = {
    payee: doorDash.payee, spent: usd(doorDash.outflowMinor), home: usd(dinner.ingredientCostMinor),
    kept: usd(doorDash.outflowMinor - dinner.ingredientCostMinor),
  };
  const subscriptions = {
    rows: [
      { service: netflix.payee, when: "paid Nov 1", amount: usd(netflix.outflowMinor) },
      { service: hbo.service, when: "due Nov 29", amount: usd(hbo.amountMinor) },
    ],
    total: usd(netflix.outflowMinor + hbo.amountMinor),
  };
  const percent = (part: number, whole: number) => Math.round(part / whole * 1000) / 10;
  const largest = Math.max(fun.availableMinor, dining.availableMinor);
  const reallocation = {
    over: {
      name: gas.name, amount: usd(shortfallMinor), plan: usd(gasPlanMinor), spent: usd(gasPlanMinor + shortfallMinor),
      planShare: percent(gasPlanMinor, gasPlanMinor + shortfallMinor),
    },
    /** The example reply takes the whole shortfall from Fun money. Shares are percents of the largest source. */
    sources: [fun, dining].map((source) => {
      const after = source.availableMinor - (source === fun ? shortfallMinor : 0);
      return {
        name: source.name, left: usd(source.availableMinor),
        share: percent(source.availableMinor, largest), keptShare: percent(after, largest),
        ...(source === fun ? { remaining: usd(after) } : {}),
      };
    }),
    chosen: { name: fun.name, remaining: usd(fun.availableMinor - shortfallMinor) },
  };

  // Four balances, in the syntax the chat model is told to use. src/chat-rich.ts draws it.
  const balances = [gas, fun, dining, groceries].map(({ name, availableMinor }) => ({
    name, amount: usd(Math.abs(availableMinor)), over: availableMinor < 0,
  }));
  const topCharge = [...snapshot.transactions].sort((left, right) => right.outflowMinor - left.outflowMinor)[0]!;
  const data = {
    question: "What do we have left?",
    over: { name: gas.name, amount: usd(shortfallMinor) },
    answer: [
      `Left? Not in ${gas.name.toLowerCase()}, ${demoName}. ${gas.name} is over by ${usd(shortfallMinor)}. Everything else still got money in it. Keep it in there.`,
      ["| Item | Amount | Status |", "| --- | --- | --- |",
        ...balances.map(({ name, amount, over }) => `| ${name} | ${amount} | ${over ? "over budget" : "left"} |`)].join("\n"),
      ["```chart", "title: Category balances",
        ...balances.map(({ name, amount, over }) => `${name} | ${amount} | ${over ? "over" : "left"}`), "```"].join("\n"),
      ["```tidbits", `Top charge | ${usd(topCharge.outflowMinor)} | ${topCharge.payee}`,
        `No category | ${usd(bookshop.outflowMinor)} | ${bookshop.payee}`, "```"].join("\n"),
    ].join("\n\n"),
  };

  return {
    sampleDate, renewals, budget, categories: snapshot.categories,
    delivery, subscriptions, reallocation, goals: closedMonth(), data,
  };
}
