import { expect, test } from "bun:test";
import { loadYnabBudgetSnapshot } from "@julius-money/ynab";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDeltaFetch } from "../src/ynab-delta";

const planId = "11111111-1111-4111-8111-111111111111";
const base = `https://api.sprites.dev/v1/gateway/custom_api/conn/v1/plans/${planId}`;
const monthUrl = `${base}/months/2026-11-01/transactions`;
const init = { method: "GET" as const, headers: {}, redirect: "error" as const };
const row = (id: string, date: string, more: object = {}) => ({
  id, date, amount: -5000, account_id: "a1", category_id: null, payee_name: id, deleted: false, subtransactions: [], ...more,
});

async function harness(run: (context: {
  read(): Promise<string[]>;
  status(): Promise<number>;
  asked: string[];
  answers: Record<"full" | "delta" | "month", () => Response>;
  clock: { now: number };
}) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "julius-delta-test-"));
  const asked: string[] = [];
  const clock = { now: 1_000_000 };
  const body = (knowledge: number, ...transactions: object[]) => () =>
    Response.json({ data: { transactions, server_knowledge: knowledge } });
  const answers = {
    full: body(10, row("market", "2026-11-20"), row("october", "2026-10-30")),
    delta: body(10),
    month: body(1, row("whole-month", "2026-11-01")),
  };
  const fetch = createDeltaFetch(join(directory, "state.sqlite"), async (url) => {
    asked.push(url.slice(base.length));
    return url.includes("last_knowledge") ? answers.delta() : url.includes("since_date") ? answers.full() : answers.month();
  }, () => clock.now);
  const call = async () => fetch(monthUrl, init);
  try {
    await run({
      asked, answers, clock,
      read: async () => ((await (await call()).json()) as any).data.transactions.map(({ id }: { id: string }) => id).sort(),
      status: async () => (await call()).status,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const changed = (knowledge: number, ...transactions: object[]) => () =>
  Response.json({ data: { transactions, server_knowledge: knowledge } });

test("the first read is complete and later reads ask only for changes", () => harness(async ({ read, asked, answers }) => {
  expect(await read()).toEqual(["market"]);
  expect(await read()).toEqual(["market"]);
  answers.delta = changed(12, row("cafe", "2026-11-21"), row("market", "2026-11-20", { deleted: true }));
  expect(await read()).toEqual(["cafe"]);
  answers.delta = changed(13, row("cafe", "2026-10-21"), row("october", "2026-11-02"));
  expect(await read()).toEqual(["october"]);
  expect(asked).toEqual([
    "/transactions?since_date=2026-10-01",
    "/transactions?since_date=2026-10-01&last_knowledge_of_server=10",
    "/transactions?since_date=2026-10-01&last_knowledge_of_server=10",
    "/transactions?since_date=2026-10-01&last_knowledge_of_server=12",
  ]);
}));

test("a split change, a day-old copy, and an odd delta are each read in full", () => harness(async ({ read, asked, answers, clock }) => {
  await read();
  answers.delta = changed(11, row("market", "2026-11-20", { subtransactions: [{ id: "line" }] }));
  await read();
  answers.delta = () => Response.json({ data: {} });
  await read();
  answers.delta = () => new Response("", { status: 500 });
  expect(await read()).toEqual(["market"]);
  clock.now += 86_400_000;
  const before = asked.length;
  await read();
  expect(asked.slice(before)).toEqual(["/transactions?since_date=2026-10-01"]);
}));

test("a failing list falls back to the original month read, and a rate limit is not retried", () => harness(async ({ read, status, asked, answers }) => {
  answers.full = () => new Response("", { status: 500 });
  expect(await read()).toEqual(["whole-month"]);
  answers.full = () => new Response("", { status: 429 });
  const before = asked.length;
  expect(await status()).toBe(429);
  expect(asked.length - before).toBe(1);
}));

test("the SDK reads a month through the copy without noticing", () => harness(async ({ answers }) => {
  const directory = await mkdtemp(join(tmpdir(), "julius-delta-sdk-"));
  let lists = 0;
  const fetch = createDeltaFetch(join(directory, "state.sqlite"), async (url) => {
    if (url.endsWith("/settings")) return Response.json({ data: { settings: { currency_format: { iso_code: "USD" } } } });
    if (url.endsWith("/accounts")) return Response.json({ data: { accounts: [{ id: "a1", on_budget: true, deleted: false }] } });
    if (url.endsWith("/months/2026-11-01")) {
      return Response.json({ data: { month: { month: "2026-11-01", categories: [{ id: "c1", name: "Food", balance: 1000, internal: false, deleted: false }] } } });
    }
    lists += 1;
    return url.includes("last_knowledge") ? answers.delta() : answers.full();
  });
  try {
    const options = { planId, connectionId: "conn", fetch, month: "2026-11" };
    const first = await loadYnabBudgetSnapshot(options);
    expect(first.transactions).toEqual([{ id: "market", date: "2026-11-20", payee: "market", outflowMinor: 500, categoryId: null }]);
    expect(await loadYnabBudgetSnapshot(options)).toEqual(first);
    expect(lists).toBe(2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}));
