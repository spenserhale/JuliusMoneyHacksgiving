import { afterAll, expect, test } from "bun:test";
import { budgetCheckIns } from "@julius-money/core";
import { createYnabCategoryWriter, loadYnabBudgetSnapshot, readYnabBacklog, type YnabBacklog } from "@julius-money/ynab";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CatchUp, createCatchUpSource, type CatchUpSource, type CatchUpView } from "../src/catch-up";
import { readConfig } from "../src/config";
import { Inbox } from "../src/inbox";
import { catchUpNudge } from "../src/reachout";
import { startServer } from "../src/server";
import { createDemoYnab, demoPlanId } from "../src/ynab-demo";

const directory = mkdtempSync(join(tmpdir(), "julius-catch-up-"));
afterAll(() => rm(directory, { recursive: true, force: true }));
let files = 0;
const freshPath = () => join(directory, `state-${files++}.sqlite`);
const planId = "11111111-1111-4111-8111-111111111111";
const otherPlanId = "22222222-2222-4222-8222-222222222222";
const today = "2026-11-25";

function question(view: CatchUpView) {
  if (view.kind !== "question") throw new Error(`Expected a question, got ${view.kind}`);
  return view.question;
}

function demo(path = freshPath(), day = { today }) {
  const source = createCatchUpSource({ demo: true }, path);
  return { path, day, source, catchUp: new CatchUp(path, source, () => day.today) };
}

/** Wraps the demo plan so a test can watch, break, or pre-empt its requests. */
function watched() {
  const path = freshPath();
  const plan = createDemoYnab(path);
  const methods: string[] = [];
  const state = { failBefore: false, failAfter: false, day: today };
  const connection = {
    planId: demoPlanId, token: "demo",
    fetch: (async (url, init) => { methods.push(init.method); return plan.fetch(url, init); }) as typeof plan.fetch,
  };
  const patch: typeof plan.patch = async (url, init) => {
    methods.push(init.method);
    if (state.failBefore) throw new Error("offline");
    const response = await plan.patch(url, init);
    if (state.failAfter) throw new Error("lost reply");
    return response;
  };
  const read = (since: string, until: string) => readYnabBacklog({ ...connection, since, today: until });
  const writer = createYnabCategoryWriter({ ...connection, writePlanId: demoPlanId, patch });
  const make = (withWriter = true) => new CatchUp(path, {
    scope: "watched", demo: false, read, writer: withWriter ? writer : undefined,
  }, () => state.day);
  return { path, plan, methods, state, read, writer, make };
}

const charge = async (read: (since: string, today: string) => Promise<YnabBacklog>, id: string) =>
  (await read("2000-01-01", today)).charges.find((row) => row.id === id)!;

test("the backlog keeps earlier months and only outflows that take one category", async () => {
  const { read } = watched();
  const { charges, categories, leftInYnab, currency } = await read("2000-01-01", today);
  expect(currency).toBe("USD");
  const payees = new Set(charges.map(({ payee }) => payee));
  expect(payees.has("OLD ORCHARD HARDWARE")).toBe(true);
  for (const excluded of ["Payment: Fable Visa", "Brokerage fee", "FICTIONAL PAYROLL", "FUTURE FAIR"]) {
    expect(payees.has(excluded)).toBe(false);
  }
  expect(leftInYnab).toEqual({ deposits: 1, splits: 0 });
  const names = categories.map(({ name }) => name);
  expect(names).toContain("Groceries");
  for (const excluded of ["Fable Visa", "Old Gym", "Uncategorized", "Inflow: Ready to Assign"]) expect(names).not.toContain(excluded);
  expect((await read("2026-11-01", today)).charges.every(({ date }) => date >= "2026-11-01" && date <= today)).toBe(true);
});

test("card payment and hidden categories stay out of overage questions", async () => {
  const category = { internal: false, deleted: false, balance: -90_000 };
  const data: Record<string, unknown> = {
    settings: { settings: { currency_format: { iso_code: "USD" } } },
    "months/2026-11-01": { month: { month: "2026-11-01", categories: [
      { ...category, id: "visa", name: "Visa", category_group_name: "Credit Card Payments" },
      { ...category, id: "gym", name: "Old Gym", category_group_name: "Home", hidden: true },
      { ...category, id: "food", name: "Groceries", category_group_name: "Food", hidden: false },
    ] } },
    accounts: { accounts: [] },
    "months/2026-11-01/transactions": { transactions: [] },
  };
  const snapshot = await loadYnabBudgetSnapshot({
    planId, token: "t", month: "2026-11",
    fetch: async (url) => ({ ok: true, status: 200, json: async () => ({ data: data[url.split(`${planId}/`)[1]!] }) }),
  });
  expect(snapshot.categories.map(({ id, assignable }) => [id, assignable])).toEqual([["visa", false], ["gym", false], ["food", undefined]]);
  const cards = budgetCheckIns(snapshot, today);
  expect(cards).toHaveLength(1);
  expect(cards[0]!.text).toContain("Groceries is over by $90.00");
});

test("an answered uncategorized card does not return when it ages, and an unanswered one does", () => {
  const snapshot = {
    currency: "USD", month: "2026-11", categories: [],
    transactions: ["a", "b"].map((id) => ({ id, date: "2026-11-22", payee: "Shop", outflowMinor: 100, categoryId: null })),
  };
  const inbox = new Inbox(freshPath());
  const publish = (day: string) => inbox.publish(() => [], "owner", { sourceId: "s", month: "2026-11", prompts: budgetCheckIns(snapshot, day) });
  publish("2026-11-24");
  inbox.answerBudget("owner", inbox.openCards("owner")[0]!.id, { action: "answer", rationale: "", category: "Books" });
  publish("2026-11-25");
  expect(inbox.openCards("owner").map(({ kind }) => kind)).toEqual(["stale"]);
  inbox.close();
});

test("writing needs the plan named twice, and a config without it only reads", async () => {
  const connection = { planId, token: "t", fetch: async () => { throw new Error("unused"); }, patch: async () => { throw new Error("unused"); } };
  expect(() => createYnabCategoryWriter({ ...connection, writePlanId: otherPlanId })).toThrow("writes are off");
  expect(() => createYnabCategoryWriter({ ...connection, writePlanId: "" })).toThrow("writes are off");

  const live = { YNAB_TOKEN: "t", YNAB_PLAN_ID: planId };
  expect(readConfig({}).catchUp).toEqual({ demo: true });
  const config = readConfig(live);
  expect(config.catchUp).toEqual({ demo: false, planId, token: "t" });
  expect(config.today()).not.toBe("2026-11-25");
  expect(createCatchUpSource(config.catchUp!, freshPath()).writer).toBeUndefined();
  expect(createCatchUpSource(readConfig({ ...live, YNAB_WRITE_PLAN_ID: planId }).catchUp!, freshPath()).writer).toBeDefined();
  expect(() => readConfig({ ...live, YNAB_WRITE_PLAN_ID: otherPlanId })).toThrow("YNAB_WRITE_PLAN_ID");
  expect(() => readConfig({ YNAB_TOKEN: "t" })).toThrow("YNAB_PLAN_ID");
  expect(() => readConfig({ YNAB_PLAN_ID: planId })).toThrow("YNAB_TOKEN");

  const { make, methods, read } = watched();
  const catchUp = make(false);
  catchUp.start("all");
  const { id, charges } = question(await catchUp.view());
  expect(await catchUp.answer(id, "c-groc")).toBe(true);
  const after = await catchUp.view();
  expect(after.answered[0]).toMatchObject({ state: "saved", count: charges.length });
  expect(question(after).id).not.toBe(id);
  expect(new Set(methods)).toEqual(new Set(["GET"]));
  expect((await charge(read, charges[0]!.id)).categoryId).toBeNull();
  catchUp.close();
});

test("onboarding counts the backlog, then asks by merchant with the largest first", async () => {
  const { catchUp } = demo();
  const welcome = await catchUp.view();
  if (welcome.kind !== "welcome") throw new Error("Expected onboarding");
  const [month, quarter, all] = welcome.choices;
  expect(month!.since).toBe("2026-11-01");
  expect(quarter!.since).toBe("2026-09-01");
  expect(month!.charges).toBeLessThan(quarter!.charges);
  expect(all!.charges).toBe(quarter!.charges + 2);

  catchUp.start("quarter");
  const first = question(await catchUp.view());
  expect(first.merchant).toBe("CORNER MARKET");
  expect(first.charges).toHaveLength(7);
  expect(question(await catchUp.view()).id).toBe(first.id);
  expect(await catchUp.answer(first.id, "c-visa")).toBe(false);
  expect(await catchUp.answer(first.id, "c-groc")).toBe(true);
  expect(await catchUp.answer(first.id, "c-dine")).toBe(false);

  const view = await catchUp.view();
  expect(view.progress).toEqual({ done: 7, left: quarter!.charges - 7 });
  expect(view.answered[0]).toMatchObject({ state: "written", count: 7, category: "Groceries" });
  catchUp.close();
});

test("a guess and its blank siblings are one question, and a mixed store is asked one at a time", async () => {
  const { catchUp } = demo();
  catchUp.start("quarter");
  const seen = new Map<string, { size: number; guess?: string }[]>();
  for (;;) {
    const view = await catchUp.view();
    if (view.kind === "rest") { catchUp.more(); continue; }
    if (view.kind !== "question") break;
    const { id, merchant, charges, guess, likely } = view.question;
    seen.set(merchant, [...seen.get(merchant) ?? [], { size: charges.length, guess: guess?.name }]);
    await catchUp.answer(id, guess?.id ?? likely[0]!.id);
  }
  expect(seen.get("LANTERN FUEL")).toEqual([{ size: 4, guess: "Gas" }]);
  expect(seen.get("AMAZON MKTPL")!.map(({ size }) => size)).toEqual([1, 1, 1]);
  expect(seen.get("COSTCO")).toEqual([{ size: 2, guess: "Groceries" }, { size: 1, guess: undefined }]);
  expect(seen.has("MAPLE COURT RENT")).toBe(false);
  const view = await catchUp.view();
  expect(view.kind).toBe("done");
  expect(view.progress.left).toBe(0);
  catchUp.close();
});

test("five questions end the day, an open question carries over, and the state survives a restart", async () => {
  const { catchUp, path, day } = demo();
  catchUp.start("quarter");
  for (let count = 0; count < 5; count += 1) {
    const view = await catchUp.view();
    if (view.kind !== "question") throw new Error("Expected a question");
    expect(view.number).toBe(count + 1);
    await catchUp.answer(view.question.id, "c-fun");
  }
  expect((await catchUp.view()).kind).toBe("rest");
  catchUp.more();
  const sixth = question(await catchUp.view());
  catchUp.stop();
  expect((await catchUp.view()).kind).toBe("rest");
  catchUp.close();

  const reopened = demo(path, day).catchUp;
  expect((await reopened.view()).kind).toBe("rest");
  day.today = "2026-11-26";
  const next = await reopened.view();
  expect(question(next).id).toBe(sixth.id);
  expect(next.answered).toEqual([]);
  reopened.close();
});

test("not sure returns in a week, and not all the same splits the merchant", async () => {
  const { catchUp, day } = demo();
  catchUp.start("quarter");
  const market = question(await catchUp.view());
  expect(catchUp.skip(market.id)).toBe(true);
  expect(question(await catchUp.view()).merchant).not.toBe("CORNER MARKET");
  day.today = "2026-12-02";
  const open = question(await catchUp.view());
  catchUp.skip(open.id);
  const back = question(await catchUp.view());
  expect(back.merchant).toBe("CORNER MARKET");
  expect(catchUp.apart(back.id)).toBe(true);
  for (let guard = 0; guard < 30; guard += 1) {
    const view = await catchUp.view();
    if (view.kind === "rest") { catchUp.more(); continue; }
    const next = question(view);
    if (next.merchant === "CORNER MARKET") { expect(next.charges).toHaveLength(1); catchUp.close(); return; }
    await catchUp.answer(next.id, "c-fun");
  }
  throw new Error("Corner Market never came back");
});

test("a write that fails, or whose reply is lost, is finished once without being repeated", async () => {
  const { make, state, methods, read } = watched();
  const catchUp = make();
  catchUp.start("quarter");
  const { id, charges } = question(await catchUp.view());
  state.failBefore = true;
  await catchUp.answer(id, "c-groc");
  const waiting = await catchUp.view();
  expect(waiting.answered[0]!.state).toBe("waiting");
  expect(question(waiting).merchant).not.toBe("CORNER MARKET");
  expect((await charge(read, charges[0]!.id)).categoryId).toBeNull();

  state.failBefore = false;
  state.failAfter = true;
  expect((await catchUp.view()).answered[0]!.state).toBe("waiting");
  expect(await charge(read, charges[0]!.id)).toMatchObject({ categoryId: "c-groc", approved: true });

  state.failAfter = false;
  const patches = methods.filter((method) => method === "PATCH").length;
  expect((await catchUp.view()).answered[0]!.state).toBe("written");
  expect(methods.filter((method) => method === "PATCH")).toHaveLength(patches);
  catchUp.close();
});

test("a charge someone else settled is never overwritten, before or during an answer", async () => {
  const { make, writer, read } = watched();
  const catchUp = make();
  catchUp.start("quarter");
  const { id, charges } = question(await catchUp.view());
  const [taken, ...others] = charges;
  // The page is cached, so this edit lands between the question and the answer.
  await writer.apply([{ id: taken!.id, date: taken!.date, before: { categoryId: null, approved: false }, after: { categoryId: "c-house", approved: true } }]);
  await catchUp.answer(id, "c-groc");
  expect(await charge(read, taken!.id)).toMatchObject({ categoryId: "c-house" });
  expect(await charge(read, others[0]!.id)).toMatchObject({ categoryId: "c-groc" });
  expect((await catchUp.view()).answered[0]).toMatchObject({ state: "written", count: others.length });
  catchUp.close();
});

test("undo puts back the category and approval YNAB had, and leaves a later edit alone", async () => {
  const { make, writer, read } = watched();
  const catchUp = make();
  catchUp.start("quarter");
  const { id, charges } = question(await catchUp.view());
  await catchUp.answer(id, "c-groc");
  const [edited, untouched] = charges;
  await writer.apply([{ id: edited!.id, date: edited!.date, before: { categoryId: "c-groc", approved: true }, after: { categoryId: "c-house", approved: true } }]);
  expect(await catchUp.undo(id)).toBe(true);
  expect(await catchUp.undo(id)).toBe(false);
  expect(await charge(read, untouched!.id)).toMatchObject({ categoryId: null, approved: false });
  expect(await charge(read, edited!.id)).toMatchObject({ categoryId: "c-house", approved: true });
  expect((await catchUp.view()).progress.done).toBe(0);
  catchUp.close();
});

test("a category YNAB quietly ignores is an error, not a success", async () => {
  const { writer, read } = watched();
  const { id, date } = (await read("2026-11-01", today)).charges.find(({ categoryId }) => categoryId === null)!;
  await expect(writer.apply([{
    id, date, before: { categoryId: null, approved: false }, after: { categoryId: "c-visa", approved: true },
  }])).rejects.toThrow("did not save");
});

test("one ping a day until three go unanswered, then one a week", async () => {
  const { catchUp, day } = demo();
  expect(await catchUp.claimPing()).toBeUndefined();
  catchUp.start("quarter");
  const pinged: string[] = [];
  for (let offset = 0; offset < 14; offset += 1) {
    day.today = new Date(Date.parse("2026-11-25T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10);
    if (await catchUp.claimPing()) pinged.push(day.today);
    expect(await catchUp.claimPing()).toBeUndefined();
  }
  expect(pinged).toEqual(["2026-11-25", "2026-11-26", "2026-11-27", "2026-12-04"]);

  await catchUp.answer(question(await catchUp.view()).id, "c-groc");
  expect(await catchUp.claimPing()).toBeUndefined();
  day.today = "2026-12-09";
  const claim = await catchUp.claimPing();
  expect(claim).toBeDefined();
  catchUp.releasePing(claim!);
  expect(await catchUp.claimPing()).toBeDefined();
  catchUp.close();
  expect(catchUpNudge(0)).toBe("Julius here. I got one question. It doesn't get cheaper.");
  expect(catchUpNudge(2)).toEndWith(" And 2 check-ins.");
});

test("a read failure shows a retry page and keeps the question", async () => {
  let down = true;
  const source: CatchUpSource = { scope: "down", demo: false, read: async () => {
    if (down) throw new Error("YNAB request failed");
    return { currency: "USD", categories: [{ id: "a", name: "A", group: "G" }], leftInYnab: { deposits: 0, splits: 0 },
      charges: [{ id: "x", date: today, payee: "Shop", outflowMinor: 100, categoryId: null, approved: false }] };
  } };
  const catchUp = new CatchUp(freshPath(), source, () => today);
  catchUp.start("month");
  await expect(catchUp.view()).rejects.toThrow("YNAB");
  down = false;
  expect(question(await catchUp.view()).payee).toBe("Shop");
  catchUp.close();
});

test("the page onboards, files an answer, and pings an accepted device once", async () => {
  const deliveries: string[] = [];
  const config = readConfig({ PORT: "0", STATE_DB: freshPath(), WEB_PUSH_ENABLED: "true" });
  const app = startServer(config, undefined, undefined, async (url) => {
    deliveries.push(String(url));
    return new Response("", { status: 201 });
  });
  try {
    const post = (fields: Record<string, string>, origin = app.origin) => fetch(`${app.origin}/catch-up`, {
      method: "POST", redirect: "manual", headers: { Origin: origin }, body: new URLSearchParams(fields),
    });
    const page = async () => (await fetch(`${app.origin}/catch-up`)).text();
    expect(await (await fetch(app.origin)).text()).toContain('href="/catch-up"');
    const welcome = await page();
    expect(welcome).toContain("How far back do I go?");
    expect(welcome).toContain("Fictional demo plan");
    expect(welcome).toContain("data-push-controls");
    expect((await post({ action: "start", scope: "quarter" }, "https://evil.example")).status).toBe(403);
    expect((await post({ action: "start", scope: "forever" })).status).toBe(400);
    expect((await post({ action: "start", scope: "quarter" })).status).toBe(303);

    const asked = await page();
    expect(asked).toContain("7 charges at CORNER MARKET 0012? That's $434.20 worth of no category. Where's it go?");
    expect(asked).toContain('<button class="secondary" name="category" value="c-groc">Groceries</button>');
    expect(asked).not.toContain('<button name="category"');
    const id = /name="question" value="([a-f\d-]{36})"/.exec(asked)![1]!;

    const { generateKeyPairSync, randomBytes } = await import("node:crypto");
    const jwk = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({ format: "jwk" });
    const p256dh = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]).toString("base64url");
    expect((await fetch(`${app.origin}/push/subscribe`, {
      method: "POST", headers: { Origin: app.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: "https://push.example/phone", keys: { p256dh, auth: randomBytes(16).toString("base64url") } }),
    })).status).toBe(200);
    const wake = () => fetch(`${app.origin}/wake`, { method: "POST", headers: { "X-Wake-Token": config.wakeToken } });
    expect((await wake()).status).toBe(200);
    expect(deliveries.length).toBeGreaterThan(0);
    const afterFirst = deliveries.length;
    await wake();
    expect(deliveries).toHaveLength(afterFirst);

    expect((await post({ action: "answer", question: id, category: "c-groc" })).status).toBe(303);
    const filed = await page();
    expect(filed).toContain("Filed 7 charges at CORNER MARKET 0012 under Groceries.");
    expect(filed).toContain('<button name="category" value="c-gas">Yes, Gas</button>');
    expect(filed).toContain("Question 2 of 5 today. 7 down,");
    expect((await post({ action: "stop" })).status).toBe(303);
    expect(await page()).toContain("All right, that's good enough for today. 7 down,");
  } finally {
    await app.close();
  }
});
