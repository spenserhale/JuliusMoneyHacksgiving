import type { BudgetSnapshot, RenewalNotice } from "@julius-money/core";

/**
 * Chris's November. The homepage, the connector pages, and /web all use it, so a visitor tries what they watched.
 * The Cloudflare Worker imports this file, so it stays plain data.
 */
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

export const sampleMonth = {
  sampleDate, snapshot, renewal: hbo, closingDate, closing, shortfallMinor, gasPlanMinor,
  doorDash, netflix, bookshop, dinner, gas, fun, dining, groceries,
};

/** The register behind /web. */
export const sampleRegister: { notices: readonly RenewalNotice[]; budget: BudgetSnapshot } = { notices: [hbo], budget: snapshot };
