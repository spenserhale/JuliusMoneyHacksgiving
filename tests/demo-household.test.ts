import { budgetCheckIns, selectDueRenewalCheckIns, validateBudgetSnapshot } from "@julius-money/core";
import { expect, test } from "bun:test";
import { createRegisterSource } from "../src/box";
import { readConfig } from "../src/config";
import { demoRegister } from "../src/demo-household";

const base = { APP_MODE: "sprite", SPRITE_ORIGIN: "https://julius-demo.sprites.app", WAKE_TOKEN: "example_testing_secret_only_00000000" };
const days = (from: string, count: number) => Array.from({ length: count }, (_, index) =>
  new Date(Date.parse(`${from}T00:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10));

test("the demo household is valid every day, steady within a day, and never shows a later one", () => {
  for (const day of days("2027-12-01", 120)) {
    const { budget, notices } = demoRegister(day);
    validateBudgetSnapshot(budget);
    expect(demoRegister(day)).toEqual({ budget, notices });
    expect(budget!.month).toBe(day.slice(0, 7));
    expect(budget!.transactions.every(({ date }) => date <= day)).toBeTrue();
    expect(new Set(budget!.transactions.map(({ id }) => id)).size).toBe(budget!.transactions.length);
    expect(notices.length).toBeGreaterThanOrEqual(4);
    expect(notices.every(({ renewalDate }) => renewalDate >= day)).toBeTrue();
  }
});

test("a month of it gives Julius every kind of check-in, and an overage near the end", () => {
  const kinds = new Set<string>();
  const renewals = new Set<string>();
  for (const day of days("2026-12-01", 31)) {
    const { budget, notices } = demoRegister(day);
    for (const { kind } of budgetCheckIns(budget!, day)) kinds.add(kind);
    for (const { notice } of selectDueRenewalCheckIns(notices, { personId: "o", sourceId: "s", today: day, windowDays: 1 })) renewals.add(notice.service);
  }
  expect(kinds).toEqual(new Set(["purchase", "uncategorized", "stale", "overbudget"]));
  expect(renewals).toEqual(new Set(["Storybook Cinema", "Fable Fitness", "Cloud Attic", "Movie Club"]));
  const over = (day: string) => demoRegister(day).budget!.categories.filter(({ availableMinor }) => availableMinor < 0).map(({ name }) => name);
  expect(over("2026-12-20")).toEqual([]);
  expect(over("2026-12-31")).toContain("Dining");
  expect(demoRegister("2027-02-28").notices.find(({ service }) => service === "Movie Club")!.renewalDate).toBe("2027-02-28");
});

test("a hosted demo needs no account, and refuses a second source", async () => {
  const config = readConfig({ ...base, DEMO_HOUSEHOLD: "on" });
  expect(config).toMatchObject({ demoHousehold: true, catchUp: { demo: true } });
  expect((config as any).box).toBeUndefined();
  const { budget, notices } = await createRegisterSource(config).readRegister();
  expect(budget!.categories.length).toBe(6);
  expect(notices.length).toBeGreaterThan(0);
  expect(() => readConfig({ ...base, DEMO_HOUSEHOLD: "on", BOX_FILE_ID: "1" })).toThrow("not both");
  expect(() => readConfig({ ...base, DEMO_HOUSEHOLD: "on", YNAB_CONNECTION_ID: "c", YNAB_PLAN_ID: "11111111-1111-4111-8111-111111111111" })).toThrow("not both");
  expect(() => readConfig({ ...base, DEMO_HOUSEHOLD: "yes" })).toThrow("DEMO_HOUSEHOLD");
  expect(() => readConfig(base)).toThrow("BOX_CONNECTION_ID");
});

test("a YNAB plan can be the whole register, read-only", async () => {
  const planId = "11111111-1111-4111-8111-111111111111";
  const schedule = "22222222-2222-4222-8222-222222222222";
  const config = readConfig({ ...base, YNAB_CONNECTION_ID: "conn", YNAB_PLAN_ID: planId, YNAB_SCHEDULE_IDS: schedule, AS_OF: "2026-11-25" });
  expect((config as any).box).toBeUndefined();
  expect((config as any).catchUp.writePlanId).toBeUndefined();
  const asked: [string, string][] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked.push([init.method!, url.replace(`https://api.sprites.dev/v1/gateway/custom_api/conn/v1/plans/${planId}`, "")]);
    if (url.endsWith("/settings")) return Response.json({ data: { settings: { currency_format: { iso_code: "USD" } } } });
    if (url.endsWith("/accounts")) return Response.json({ data: { accounts: [] } });
    if (url.endsWith("/transactions") && url.includes("/months/")) return Response.json({ data: { transactions: [], server_knowledge: 1 } });
    if (url.endsWith("/scheduled_transactions")) {
      return Response.json({ data: { server_knowledge: 1, scheduled_transactions: [{
        id: schedule, account_id: planId, account_name: "Checking", amount: -14_990, date_first: "2026-11-29", date_next: "2026-11-29",
        deleted: false, frequency: "monthly", payee_name: "Movie Club", transfer_account_id: null, subtransactions: [],
      }] } });
    }
    return Response.json({ data: { month: { month: "2026-11-01", categories: [] } } });
  }) as unknown as typeof fetch;
  try {
    const register = await createRegisterSource(config).readRegister();
    expect(register.notices).toMatchObject([{ service: "Movie Club", amountMinor: 1499, renewalDate: "2026-11-29" }]);
    expect(register.budget).toMatchObject({ month: "2026-11" });
    expect(asked.length).toBeGreaterThan(4);
    expect(asked.every(([method]) => method === "GET")).toBeTrue();
  } finally {
    globalThis.fetch = original;
  }
  expect(() => readConfig({ ...base, YNAB_CONNECTION_ID: "conn", YNAB_PLAN_ID: planId, YNAB_SCHEDULE_IDS: "nope" })).toThrow("YNAB_SCHEDULE_IDS");
});
