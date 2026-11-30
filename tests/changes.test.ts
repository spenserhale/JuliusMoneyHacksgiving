import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { Approvals, type Change } from "../src/approvals";
import { categoryChange, ChangeOverlay, createYnabWriter, type SavedPlan } from "../src/changes";
import { readConfig } from "../src/config";
import { parseRegister } from "../src/register";
import { amountsIn, formatMoney, parseMoney } from "../src/money";

const budget = parseRegister(await Bun.file(new URL("../fixtures/accounts.json", import.meta.url)).text(), "fixture").budget!;
const file = { ...categoryChange(budget, "bookshop-2026-11-24", "books")!.change };
const move: Extract<Change, { kind: "move" }> = {
  kind: "move", month: "2026-11", currency: "USD", amountMinor: 2345,
  fromCategoryId: "dining", fromCategory: "Dining", toCategoryId: "groceries", toCategory: "Groceries",
};

test("money is read and written without floating point", () => {
  expect(["23.45", "$23.45", "USD 23.45", "23.4", "23", "23.450"].map((text) => parseMoney("USD", text))).toEqual([2345, 2345, 2345, 2340, 2300, 2345]);
  expect(["0", "-5", "23.456", "1e3", "lots", "", undefined].map((text) => parseMoney("USD", text))).toEqual(Array(7).fill(undefined));
  expect(parseMoney("JPY", "500")).toBe(500);
  expect(amountsIn("USD", "Move $1,200.50, not 5, by 2026-11-25")).toEqual([120050, 500]);
  expect(amountsIn("USD", "Cover the Nov 24th charge with 23.45")).toEqual([2345]);
  expect([parseMoney("USD", "$1,450.00"), parseMoney("CAD", "CA$1,450.00")]).toEqual([145000, 145000]);
  expect(formatMoney("USD", -5)).toBe("-$0.05");
});

test("a change is built only from a purchase and category the records hold", () => {
  expect(categoryChange(budget, "bookshop-2026-11-24", "books")).toEqual({
    change: {
      kind: "categorize", month: "2026-11", transactionId: "bookshop-2026-11-24", fromCategoryId: null,
      toCategoryId: "books", toCategory: "Books", purchase: "$18.99 at Juniper Books on Nov 24",
    },
    text: "$18.99 at Juniper Books on Nov 24. File it under Books? Nothing moves until you say so.",
  });
  expect(categoryChange(budget, "bookshop-2026-11-24", "Yachts")).toBeUndefined();
  expect(categoryChange(budget, "missing", "Books")).toBeUndefined();
  expect(categoryChange(budget, "market-2026-11-25", "Groceries")).toBeUndefined();
});

test("the overlay applies approved changes to its own month and source, once", async () => {
  const db = new Database(":memory:", { strict: true });
  const overlay: ChangeOverlay = new ChangeOverlay(db, "fixture", async () => overlay.project(budget));
  expect(overlay.project(budget)).toBe(budget);
  for (let time = 0; time < 2; time += 1) {
    await overlay.apply(file, undefined, "approval-1");
    expect((await overlay.apply(move, undefined, "approval-2")).text)
      .toBe("Moved $23.45 from Dining to Groceries. Saved in Julius. The budget file itself is unchanged.");
  }
  const projected = overlay.project(budget);
  expect(projected.transactions.find(({ id }) => id === "bookshop-2026-11-24")!.categoryId).toBe("books");
  expect(Object.fromEntries(projected.categories.map(({ id, availableMinor }) => [id, availableMinor]))).toEqual({
    groceries: 0, dining: 2155, books: 601,
  });
  expect(budget.categories.find(({ id }) => id === "books")!.availableMinor).toBe(2500);

  // The file's own category wins over an older approval.
  const filed = { ...budget, transactions: budget.transactions.map((row) => row.id === file.transactionId ? { ...row, categoryId: "dining" } : row) };
  expect(overlay.project(filed).transactions.find(({ id }) => id === file.transactionId)!.categoryId).toBe("dining");
  expect(overlay.project({ ...budget, month: "2026-12" }).categories).toEqual(budget.categories);
  expect(new ChangeOverlay(db, "other", async () => budget).project(budget)).toBe(budget);

  // Dining has $21.55 left after the first move, so a second one finds the money gone.
  expect(await overlay.apply(move, undefined, "approval-3")).toEqual({ applied: false, text: "Dining no longer has $23.45. I moved nothing." });
  expect((await overlay.apply(file, undefined, "approval-4")).text).toContain("filed somewhere else");
  expect((await overlay.apply({ ...move, month: "2026-10" }, undefined, "approval-5")).text).toBe("That month has closed. I left it alone.");
});

/** A small YNAB behind the connector. `failNext` drops one reply after the write has landed. */
function fakeYnab() {
  const transaction: Record<string, unknown> = {
    id: file.transactionId, date: "2026-11-24", account_id: "a1", amount: -18_990, payee_id: "p1", memo: null, cleared: "cleared",
    category_id: null, approved: false, deleted: false, subtransactions: [],
  };
  const categories: Record<string, { budgeted: number; balance: number }> = {
    dining: { budgeted: 100_000, balance: 45_000 }, groceries: { budgeted: 50_000, balance: -23_450 },
  };
  const state = { status: 200, failAfterWrite: 0, ignoreWrites: false, writes: [] as [string, string, unknown][], urls: [] as string[] };
  const writer = createYnabWriter({
    connectionId: "conn", planId: "11111111-1111-4111-8111-111111111111", writePlanId: "11111111-1111-4111-8111-111111111111",
    async fetch(url, init) {
      state.urls.push(url);
      expect(init).toMatchObject({ credentials: "omit", redirect: "error" });
      expect(new Headers(init.headers).get("Authorization")).toBeNull();
      const path = url.split("/plans/11111111-1111-4111-8111-111111111111")[1]!;
      if (state.status !== 200) return Response.json({ error: {} }, { status: state.status });
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      const id = path.split("/").at(-1)!;
      if (body) {
        state.writes.push([init.method!, path, body]);
        if (!state.ignoreWrites) {
          if (path === "/transactions") {
            const { id: _id, ...edit } = body.transactions[0];
            Object.assign(transaction, edit);
          } else categories[id]!.budgeted = body.category.budgeted;
        }
        if (state.failAfterWrite && state.writes.length === state.failAfterWrite) throw new Error("reply lost");
      }
      if (path.startsWith("/transactions/")) return Response.json({ data: { transaction } });
      if (path.startsWith("/transactions")) return Response.json({ data: { transactions: [transaction], server_knowledge: 1 } });
      return Response.json({ data: { category: { id, ...categories[id] } } });
    },
  });
  const saved = { plan: undefined as unknown, save(plan: unknown) { saved.plan = structuredClone(plan); } } satisfies SavedPlan;
  return { writer, transaction, categories, state, saved };
}

test("YNAB files one purchase and marks it approved", async () => {
  const { writer, state, saved } = fakeYnab();
  expect(await writer.apply(file, saved, "a")).toEqual({
    applied: true, text: "Filed $18.99 at Juniper Books on Nov 24 under Books. Saved in YNAB.",
  });
  expect(state.writes).toEqual([["PATCH", "/transactions", { transactions: [{ id: file.transactionId, category_id: "books", approved: true }] }]]);
  expect(state.urls.every((url) => url.startsWith("https://api.sprites.dev/v1/gateway/custom_api/conn/v1/plans/"))).toBeTrue();
  expect((await writer.apply(file, saved, "a")).applied).toBeTrue();
  expect(state.writes).toHaveLength(1);
});

test("a 200 that saved nothing is not reported as done", async () => {
  for (const change of [file, move]) {
    const { writer, state, saved } = fakeYnab();
    state.ignoreWrites = true;
    await expect(writer.apply(change, saved, "a")).rejects.toThrow("YNAB did not save");
  }
});

test("YNAB is written only when its plan is named twice", () => {
  const planId = "11111111-1111-4111-8111-111111111111";
  expect(() => createYnabWriter({ connectionId: "conn", planId, writePlanId: "22222222-2222-4222-8222-222222222222" })).toThrow("YNAB writes are off");
  const sprite = {
    APP_MODE: "sprite", SPRITE_ORIGIN: "https://julius-demo.sprites.app", WAKE_TOKEN: "example_testing_secret_only_00000000",
    BOX_CONNECTION_ID: "conn_demo", BOX_FILE_ID: "123456", YNAB_CONNECTION_ID: "conn", YNAB_PLAN_ID: planId, CHANGES: "approve",
  };
  expect(readConfig(sprite)).toMatchObject({ changes: true, ynab: { planId } });
  expect((readConfig(sprite) as any).ynab.writePlanId).toBeUndefined();
  expect((readConfig({ ...sprite, YNAB_WRITE_PLAN_ID: planId }) as any).ynab.writePlanId).toBe(planId);
  expect(() => readConfig({ ...sprite, YNAB_WRITE_PLAN_ID: "22222222-2222-4222-8222-222222222222" })).toThrow("YNAB_WRITE_PLAN_ID");
});

test("YNAB is left alone when the purchase is split, gone, or filed since", async () => {
  for (const [change, said] of [
    [{ category_id: "dining" }, "filed somewhere else"],
    [{ subtransactions: [{ id: "line" }] }, "split in YNAB"],
    [{ deleted: true }, "no longer has that purchase"],
  ] as const) {
    const { writer, transaction, state, saved } = fakeYnab();
    Object.assign(transaction, change);
    const result = await writer.apply(file, saved, "a");
    expect(result.applied).toBeFalse();
    expect(result.text).toContain(said);
    expect(state.writes).toEqual([]);
  }
});

test("a refusal YNAB will repeat is final, and an outage is worth another try", async () => {
  for (const [status, said] of [[403, "write access"], [404, "no longer has that record"], [400, "rejected"]] as const) {
    const { writer, state, saved } = fakeYnab();
    state.status = status;
    expect((await writer.apply(file, saved, "a")).text).toContain(said);
  }
  for (const status of [429, 500, 503]) {
    const { writer, state, saved } = fakeYnab();
    state.status = status;
    await expect(writer.apply(file, saved, "a")).rejects.toThrow(`YNAB returned HTTP ${status}.`);
  }
});

test("a move whose reply is lost finishes once, whichever write it was", async () => {
  for (const failAfterWrite of [1, 2]) {
    const { writer, categories, state, saved } = fakeYnab();
    state.failAfterWrite = failAfterWrite;
    await expect(writer.apply(move, saved, "a")).rejects.toThrow("YNAB request failed.");
    expect((await writer.apply(move, { ...saved, plan: saved.plan }, "a")).applied).toBeTrue();
    expect([categories.dining!.budgeted, categories.groceries!.budgeted]).toEqual([76_550, 73_450]);
    expect(state.writes).toHaveLength(2);
  }
});

test("a move refuses money that is gone, and reports a half-finished one", async () => {
  const short = fakeYnab();
  short.categories.dining!.balance = 1_000;
  expect((await short.writer.apply(move, short.saved, "a")).text).toBe("Dining no longer has $23.45. I moved nothing.");
  expect(short.state.writes).toEqual([]);

  const half = fakeYnab();
  half.state.failAfterWrite = 1;
  await expect(half.writer.apply(move, half.saved, "a")).rejects.toThrow();
  half.categories.groceries!.budgeted = 99_000;
  expect((await half.writer.apply(move, half.saved, "a")).text)
    .toBe("Dining gave up $23.45, but Groceries was changed in YNAB before it arrived. Finish that one in YNAB.");
  expect(half.state.writes).toHaveLength(1);
});

test("an approval is asked once, replaced by a newer one, decided once, and expires", () => {
  const clock = { now: 1_000 };
  const approvals = new Approvals(new Database(":memory:", { strict: true }), () => clock.now);
  const first = approvals.propose("run-1", file, "File it?", "run-1");
  expect(approvals.propose("run-1", file, "File it?", "run-1").id).toBe(first.id);
  const second = approvals.propose("run-2", file, "File it?", "run-2");
  expect(approvals.get(first.id)!.status).toBe("expired");
  expect(approvals.decide(first.id, true, "web")).toBeUndefined();
  let jobs = 0;
  expect(approvals.decide(second.id, true, "web", () => { jobs += 1; })).toMatchObject({ status: "approved", decidedBy: "web" });
  expect(approvals.decide(second.id, false, "telegram", () => { jobs += 1; })).toBeUndefined();
  expect(jobs).toBe(1);

  const third = approvals.propose("run-3", move, "Move it?");
  expect(approvals.expire(5_000)).toEqual([]);
  clock.now += 5_000;
  expect(approvals.expire(5_000).map(({ id }) => id)).toEqual([third.id]);
  // An approval whose job could not be saved was never approved.
  const fourth = approvals.propose("run-4", move, "Move it?");
  expect(() => approvals.decide(fourth.id, true, "web", () => { throw new Error("disk full"); })).toThrow("disk full");
  expect(approvals.get(fourth.id)!.status).toBe("pending");
});
