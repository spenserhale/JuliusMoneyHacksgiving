import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CatchUp, createCatchUpSource } from "../src/catch-up";
import { readConfig } from "../src/config";
import { createDemoData, NotADemoPlan, sampleCharges } from "../src/demo-data";
import { postDemoData, renderDemoData } from "../src/demo-data-page";
import { startServer } from "../src/server";

const directory = mkdtempSync(join(tmpdir(), "julius-demo-data-"));
afterAll(() => rm(directory, { recursive: true, force: true }));
let files = 0;
const freshPath = () => join(directory, `state-${files++}.sqlite`);
const planId = "11111111-1111-4111-8111-111111111111";
const today = "2026-11-25";

type Row = Record<string, any>;

/** Answers the part of YNAB the demo data uses. New plans start with YNAB's own groups, marked internal. */
function fakeYnab(seed: { accounts?: Row[]; transactions?: Row[] } = {}) {
  const accounts: Row[] = [...seed.accounts ?? []];
  const transactions: Row[] = [...seed.transactions ?? []];
  const category = (id: string, name: string, internal = false) => ({ id, name, internal, hidden: false, deleted: false });
  const groups: Row[] = [
    { id: "g0", name: "Internal Master Category", internal: true, deleted: false, categories: [category("unc", "Uncategorized", true)] },
    { id: "g1", name: "Credit Card Payments", internal: true, deleted: false, categories: [category("cc", "Fable Visa")] },
    { id: "g2", name: "Needs", internal: true, deleted: false, categories: [category("groc", "🛒 Groceries"), category("trans", "🚘 Transportation")] },
    { id: "g3", name: "Bills", internal: true, deleted: false, categories: [category("rent", "🏠 Rent/Mortgage"), category("util", "⚡️ Utilities")] },
  ];
  const calls: string[] = [];
  let next = 0;
  let failPath: string | undefined;
  const send = async (url: string, init: RequestInit) => {
    const { pathname } = new URL(url);
    const path = pathname.replace(`/v1/plans/${planId}`, "");
    const method = init.method ?? "GET";
    calls.push(`${method} ${path}`);
    if (failPath === path && method !== "GET") return new Response("", { status: 500 });
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const json = (data: unknown) => Response.json({ data });
    if (pathname === "/v1/plans") return json({ plans: [{ id: planId, name: "Throwaway" }] });
    if (path === "/accounts" && method === "GET") return json({ accounts });
    if (path === "/accounts") {
      const account = { id: `a${next++}`, transfer_payee_id: `tp${next}`, on_budget: body.account.type !== "otherAsset", deleted: false, ...body.account };
      accounts.push(account);
      return json({ account });
    }
    if (path === "/categories" && method === "GET") return json({ category_groups: groups });
    if (path === "/category_groups") {
      const group = { id: `g${next++}x`, name: body.category_group.name, internal: false, deleted: false, categories: [] };
      groups.push(group);
      return json({ category_group: group });
    }
    if (path === "/categories") {
      const made = category(`c${next++}`, body.category.name);
      groups.find(({ id }) => id === body.category.category_group_id)!.categories.push(made);
      return json({ category: made });
    }
    if (path === "/transactions" && method === "GET") return json({ transactions });
    if (path === "/transactions" && method === "POST") {
      for (const row of body.transactions ?? [body.transaction]) {
        if (transactions.some(({ import_id }) => import_id === row.import_id)) continue;
        transactions.push({ id: `t${next++}`, category_id: null, deleted: false, ...row });
      }
      return json({});
    }
    if (path === "/transactions" && method === "PATCH") {
      for (const change of body.transactions) Object.assign(transactions.find(({ id }) => id === change.id)!, change);
      return json({});
    }
    if (method === "DELETE") {
      transactions.find(({ id }) => path === `/transactions/${id}`)!.deleted = true;
      return json({});
    }
    return new Response("", { status: 404 });
  };
  const writes = () => calls.filter((entry) => !entry.startsWith("GET"));
  const demo = (writePlanId: string | undefined = planId) =>
    createDemoData({ demo: false, planId, token: "t", writePlanId }, freshPath(), () => today, send);
  return { accounts, transactions, groups, calls, writes, send, demo, fail: (path?: string) => { failPath = path; } };
}

const live = (rows: Row[]) => rows.filter(({ deleted }) => !deleted);
const household = { id: "h", name: "Joint Checking", type: "checking", deleted: false };

test("a plan with one account Julius did not make is never changed", async () => {
  for (const accounts of [
    [household],
    [household, { id: "f", name: "Fable Checking", type: "checking", deleted: false }],
    [{ id: "f", name: "Fable Checking", type: "savings", deleted: false }],
  ]) {
    const ynab = fakeYnab({ accounts });
    const demo = ynab.demo();
    expect((await demo.status()).state).toBe("yours");
    await expect(demo.restore()).rejects.toThrow(NotADemoPlan);
    await expect(demo.add({ payee: "X", cents: 1, date: today, categoryId: null })).rejects.toThrow(NotADemoPlan);
    expect(ynab.writes()).toEqual([]);
  }
  const orphan = fakeYnab({ transactions: [{ id: "x", import_id: null, deleted: false }] });
  await expect(orphan.demo().restore()).rejects.toThrow(NotADemoPlan);
  expect(orphan.writes()).toEqual([]);
});

test("without the write plan nothing but GET is sent, even to an empty plan", async () => {
  for (const writePlanId of ["", "22222222-2222-4222-8222-222222222222"]) {
    const ynab = fakeYnab();
    const demo = ynab.demo(writePlanId);
    expect((await demo.status()).state).toBe("read-only");
    await expect(demo.restore()).rejects.toThrow(NotADemoPlan);
    expect(ynab.writes()).toEqual([]);
  }
});

test("filling reuses a new plan's categories, makes the rest, and repeats without duplicates", async () => {
  const ynab = fakeYnab();
  const demo = ynab.demo();
  expect(await demo.status()).toMatchObject({ state: "empty", planName: "Throwaway", charges: 0 });
  expect(await demo.restore()).toBe(0);
  expect(ynab.accounts.map(({ name }) => name)).toEqual(["Fable Checking", "Fable Visa", "Fable Brokerage"]);
  expect(ynab.transactions).toHaveLength(sampleCharges(today).length);
  const gas = ynab.transactions.find(({ payee_name }) => payee_name === "LANTERN FUEL 0203841")!;
  expect(gas).toMatchObject({ category_id: "trans", approved: false, amount: -41_200 });
  expect(ynab.groups.find(({ name }) => name === "Life")!.categories.map(({ name }: Row) => name)).toEqual(
    ["Household", "Dining out", "Books", "Kids", "Fun money", "Gifts"]);

  const size = [ynab.accounts.length, ynab.transactions.length, ynab.groups.length];
  expect(await demo.restore()).toBe(0);
  expect([ynab.accounts.length, ynab.transactions.length, ynab.groups.length]).toEqual(size);
  expect(await demo.status()).toMatchObject({ state: "filled" });
  expect((await demo.status()).categories.map(({ id }) => id)).not.toContain("cc");
});

test("a fill that stops halfway is finished by the next press", async () => {
  const ynab = fakeYnab();
  const demo = ynab.demo();
  ynab.fail("/transactions");
  await expect(demo.restore()).rejects.toThrow("YNAB request failed");
  expect(ynab.accounts).toHaveLength(3);
  ynab.fail();
  expect(await demo.restore()).toBe(0);
  expect(ynab.accounts).toHaveLength(3);
  expect(ynab.transactions).toHaveLength(sampleCharges(today).length);
});

test("starting over puts sample charges back, removes added ones, and leaves your own charge", async () => {
  const ynab = fakeYnab();
  const demo = ynab.demo();
  await demo.restore();
  const market = ynab.transactions.find(({ payee_name }) => payee_name === "CORNER MARKET 0012")!;
  Object.assign(market, { category_id: "groc", approved: true });
  await demo.add({ payee: "PAPER LANTERN CAFE", cents: 1275, date: today, categoryId: "groc" });
  await expect(demo.add({ payee: "X", cents: 1, date: today, categoryId: "cc" })).rejects.toThrow("Unknown category");
  const mine = { id: "mine", import_id: null, payee_name: "Typed in YNAB", amount: -5000, category_id: null, approved: true, deleted: false };
  ynab.transactions.push(mine);

  expect(await demo.restore()).toBe(0);
  expect(market).toMatchObject({ category_id: null, approved: false });
  expect(live(ynab.transactions).some(({ payee_name }) => payee_name === "PAPER LANTERN CAFE")).toBe(false);
  expect(live(ynab.transactions)).toContain(mine);
  expect(ynab.calls.filter((entry) => entry.startsWith("DELETE"))).toHaveLength(1);
});

test("sample dates end today and never reach the future", () => {
  const pinned = sampleCharges("2026-11-25");
  const later = sampleCharges("2027-02-03");
  for (const charges of [pinned, later]) expect(charges.length).toBe(pinned.length);
  expect(pinned.every(({ date }) => date <= "2026-11-25")).toBe(true);
  expect(later.map(({ date }) => date).sort().at(-1)).toBe("2027-02-02");
  expect(pinned.map(({ importId }) => importId)).toEqual(later.map(({ importId }) => importId));
});

test("the page needs the throwaway box, and two presses at once make one set of accounts", async () => {
  const ynab = fakeYnab();
  const demo = ynab.demo();
  const path = freshPath();
  const source = createCatchUpSource({ demo: true }, path);
  const catchUp = new CatchUp(path, source, () => today);
  const context = { demo, catchUp, ping: async () => false };
  const press = (fields: Record<string, string>) =>
    postDemoData(context, new Request("http://x/demo-data", { method: "POST", body: new URLSearchParams(fields) }));
  expect(await renderDemoData(context, null, {})).toContain("Nobody budgets with it");
  expect(await press({ action: "restore" })).toBe("refused");
  expect(ynab.writes()).toEqual([]);
  expect(await Promise.all([1, 2].map(() => press({ action: "restore", throwaway: "yes" })))).toEqual(["restored", "restored"]);
  expect(ynab.accounts).toHaveLength(3);
  expect(await press({ action: "add", payee: "X", amount: "0", date: today })).toBe("invalid");
  expect(await press({ action: "add", payee: "X", amount: "1.005", date: today })).toBe("invalid");
  expect(await press({ action: "add", payee: "X", amount: "1", date: "2026-02-31" })).toBe("invalid");
  expect(await press({ action: "add", payee: "X", amount: "1", date: "2999-01-01" })).toBe("invalid");
  ynab.accounts.push(household);
  expect(await press({ action: "restore", throwaway: "yes" })).toBe("refused");
  expect(await press({ action: "skip-day" })).toBe("refused");
  expect(await renderDemoData(context, "__proto__", {})).toContain("This is not a demo plan");
  catchUp.close();
});

test("the built-in demo adds a charge, skips a day, and starts over from the browser", async () => {
  const config = readConfig({ PORT: "0", STATE_DB: freshPath() });
  const app = startServer(config);
  try {
    const post = (path: string, fields: Record<string, string>, origin = app.origin) => fetch(app.origin + path, {
      method: "POST", redirect: "manual", headers: { Origin: origin }, body: new URLSearchParams(fields),
    });
    const text = async (path: string) => (await fetch(app.origin + path)).text();
    expect(await text("/catch-up")).toContain('href="/demo-data"');
    expect(await text("/demo-data")).toContain("Built-in demo plan");
    expect((await post("/demo-data", { action: "restore" }, "https://evil.example")).status).toBe(403);

    const count = async () => Number(/I counted (\d+) charges/.exec(await text("/catch-up"))![1]);
    const before = await count();
    const added = await post("/demo-data", { action: "add", payee: "PAPER <b>LANTERN", amount: "12.75", date: today, category: "" });
    expect(added.headers.get("Location")).toBe("/demo-data?done=added");
    expect(await count()).toBe(before + 1);
    expect((await post("/demo-data", { action: "add", payee: "X", amount: "1", date: today, category: "c-visa" })).headers.get("Location")).toContain("invalid");

    await post("/catch-up", { action: "start", scope: "quarter" });
    await post("/catch-up", { action: "stop" });
    expect(await text("/catch-up")).toContain("good enough for today");
    expect(await text("/demo-data")).toContain("Catch-up thinks it is 2026-11-25.");
    await post("/demo-data", { action: "skip-day" });
    expect(await text("/demo-data")).toContain("Catch-up thinks it is 2026-11-26.");
    const asked = await text("/catch-up");
    expect(asked).toContain("Question 1 of 5 today.");
    await post("/catch-up", { action: "answer", question: /name="question" value="([a-f\d-]{36})"/.exec(asked)![1]!, category: "c-groc" });

    expect((await post("/demo-data", { action: "restore" })).headers.get("Location")).toBe("/demo-data?done=restored");
    expect(await text("/demo-data")).toContain("Catch-up thinks it is 2026-11-25.");
    expect(await count()).toBe(before);
  } finally {
    await app.close();
  }
});
