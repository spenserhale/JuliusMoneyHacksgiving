import type { RenewalNotice } from "@julius-money/core";
import type { Register } from "./register";

/** Monthly amounts in cents. Nothing here is a real person, store, or bill. */
const categories = [
  { id: "groceries", name: "Groceries", monthly: 42_000 },
  { id: "dining", name: "Dining", monthly: 12_000 },
  { id: "gas", name: "Gas", monthly: 11_000 },
  { id: "home", name: "Home", monthly: 9_000 },
  { id: "books", name: "Books", monthly: 4_000 },
  { id: "fun", name: "Fun", monthly: 8_000 },
] as const;

type CategoryId = typeof categories[number]["id"];

/** One month of fictional shopping: day, payee, cents, and category when the store made it obvious. */
const purchases: readonly [number, string, number, CategoryId | null][] = [
  [1, "Corner Market", 6_140, "groceries"], [2, "Daybreak Cafe", 1_275, "dining"], [3, "Juniper Books", 1_899, null],
  [4, "Copper Star Fuel", 4_210, "gas"], [6, "Corner Market", 5_840, "groceries"], [7, "Fable Noodle Shop", 2_460, "dining"],
  [9, "Lantern Hardware", 3_375, null], [10, "Paper Moon Cinema", 2_800, "fun"], [11, "Corner Market", 7_215, "groceries"],
  [13, "Daybreak Cafe", 1_840, "dining"], [14, "Copper Star Fuel", 4_485, "gas"], [16, "Juniper Books", 1_450, null],
  [17, "Corner Market", 6_930, "groceries"], [18, "Fable Noodle Shop", 3_120, "dining"], [20, "Lantern Hardware", 2_290, "home"],
  [21, "Paper Moon Cinema", 2_800, "fun"], [22, "Corner Market", 8_105, "groceries"], [23, "Copper Star Fuel", 4_050, "gas"],
  [24, "Fable Noodle Shop", 4_375, "dining"], [25, "Windowsill Garden", 1_795, null], [27, "Corner Market", 6_480, "groceries"],
  [28, "Daybreak Cafe", 1_560, "dining"], [29, "Juniper Books", 2_150, "books"], [30, "Corner Market", 4_390, "groceries"],
];

const renewals = [
  { id: "storybook-cinema", service: "Storybook Cinema", cents: 1_099, day: 5 },
  { id: "fable-fitness", service: "Fable Fitness", cents: 3_900, day: 13, cutoffDays: 3 },
  { id: "cloud-attic", service: "Cloud Attic", cents: 299, day: 21 },
  { id: "movie-club", service: "Movie Club", cents: 1_499, day: 29 },
] as const;

const iso = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);

/**
 * A fictional household that lives through the real calendar, so a schedule has something new to say each day.
 * The same day always reads the same, and nothing from a later day shows early.
 */
export function demoRegister(today: string): Register {
  const [year, number] = today.split("-").map(Number) as [number, number];
  const month = today.slice(0, 7);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const transactions = purchases.flatMap(([day, payee, outflowMinor, categoryId], index) => {
    const date = `${month}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
    return date <= today ? [{ id: `demo-${month}-${index}`, date, payee, outflowMinor, categoryId }] : [];
  });
  const spent = (id: CategoryId) => transactions.reduce((sum, row) => row.categoryId === id ? sum + row.outflowMinor : sum, 0);

  const notices: RenewalNotice[] = [0, 1].flatMap((ahead) => renewals.map(({ id, service, cents, day, ...rest }) => {
    const monthDays = new Date(Date.UTC(year, number + ahead, 0)).getUTCDate();
    const renewalDate = iso(year, number - 1 + ahead, Math.min(day, monthDays));
    return {
      occurrenceId: `demo:${id}-${renewalDate.slice(0, 7)}`, service, amountMinor: cents, currency: "USD", renewalDate,
      evidenceRef: `demo-household#${id}`,
      ...("cutoffDays" in rest
        ? { cancellationCutoffDate: new Date(Date.parse(renewalDate) - rest.cutoffDays * 86_400_000).toISOString().slice(0, 10) } : {}),
    };
  })).filter(({ renewalDate }) => renewalDate >= today);

  return {
    notices,
    budget: {
      currency: "USD", month, transactions,
      categories: categories.map(({ id, name, monthly }) => ({ id, name, availableMinor: monthly - spent(id) })),
    },
  };
}
