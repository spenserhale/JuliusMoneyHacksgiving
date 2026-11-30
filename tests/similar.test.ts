import { budgetCheckIns, type BudgetSnapshot } from "@julius-money/core";
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBudgetFileSource } from "@julius-money/adapters";
import { createFixtureSource } from "../src/box";
import { readConfig } from "../src/config";
import { createPineconeIndex } from "../src/pinecone";
import { startServer } from "../src/server";
import { annotatePurchases, receiptOf } from "../src/similar";

const snapshot: BudgetSnapshot = {
  currency: "USD",
  month: "2026-11",
  categories: [
    { id: "transport", name: "Transportation", availableMinor: 5000 },
    { id: "fun", name: "Fun", availableMinor: 2000 },
  ],
  transactions: [
    { id: "chevron-a", date: "2026-11-02", payee: "CHEVRON 0099122", outflowMinor: 4012, categoryId: "transport" },
    { id: "chevron-b", date: "2026-11-08", payee: "CHEVRON #4411 SAN JOSE", outflowMinor: 3890, categoryId: "transport" },
    { id: "shell", date: "2026-11-03", payee: "SHELL 8821", outflowMinor: 3900, categoryId: "transport" },
    { id: "netflix", date: "2026-11-04", payee: "NETFLIX.COM", outflowMinor: 1599, categoryId: "fun" },
    { id: "chevron-new", date: "2026-11-24", payee: "CHEVRON 0203841", outflowMinor: 4288, categoryId: null },
  ],
};

test("a new Chevron matches other Chevron locations and not a different merchant", async () => {
  const prompts = budgetCheckIns(snapshot, "2026-11-25");
  const [card] = await annotatePurchases(snapshot, prompts);
  expect(prompts.map(({ kind }) => kind)).toEqual(["uncategorized"]);
  expect(card?.text).toStartWith("USD 42.88 at CHEVRON 0203841 on 2026-11-24 has no category.");
  expect(card?.text).toContain("Similar categorized purchases:\n- CHEVRON 0099122 on 2026-11-02 was Transportation (");
  expect(card?.text).toContain("CHEVRON #4411 SAN JOSE on 2026-11-08 was Transportation (");
  expect(card?.text).toContain("These look like Transportation.");
  expect(card?.text).not.toContain("SHELL");
  expect(card?.text).not.toContain("NETFLIX");
  expect(receiptOf(card?.text ?? "")).toBe(prompts[0]?.text);
});

test("the bundled register is unchanged when no payee is similar", async () => {
  const register = await createFixtureSource().readRegister();
  const prompts = budgetCheckIns(register.budget!, "2026-11-25");
  expect(await annotatePurchases(register.budget!, prompts)).toEqual(prompts);
});

test("Pinecone is asked by index name and a failed search keeps the local match", async () => {
  const calls: string[] = [];
  const gateway = async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${new URL(href).pathname}`);
    expect(new Headers(init?.headers).get("Authorization")).toBeNull();
    if (method === "GET") return Response.json({ name: "missing" }, { status: 404 });
    if (href.endsWith("/indexes")) {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        name: "julius-hacksgiving",
        schema: { fields: { payee: { type: "string", embed: { model: "llama-text-embed-v2" } } } },
        deployment: { deployment_type: "managed", cloud: "aws", region: "us-east-1" },
      });
      return Response.json({ name: "julius-hacksgiving" });
    }
    if (href.endsWith("/upsert")) return Response.json({ ok: true });
    return Response.json({
      matches: [
        { _id: "chevron-a", score: 0.93, fields: { payee: "CHEVRON 0099122", date: "2026-11-02", category: "Transportation" } },
        { _id: "chevron-new", score: 1, fields: { payee: "CHEVRON 0203841", date: "2026-11-24", category: "Transportation" } },
        { _id: "shell", score: 0.4, fields: { payee: "SHELL 8821", date: "2026-11-03", category: "Transportation" } },
      ],
    });
  };
  const pinecone = createPineconeIndex({
    connectionId: "conn_pine", index: "julius-hacksgiving", cloud: "aws", region: "us-east-1",
  }, gateway);
  const prompts = budgetCheckIns(snapshot, "2026-11-25");
  const [card] = await annotatePurchases(snapshot, prompts, pinecone);
  expect(card?.text).toContain("CHEVRON 0099122 on 2026-11-02 was Transportation (0.93)");
  expect(card?.text).not.toContain("SHELL");
  expect(calls).toEqual([
    "GET /v1/gateway/pinecone/conn_pine/indexes/julius-hacksgiving",
    "POST /v1/gateway/pinecone/conn_pine/indexes",
    "POST /v1/gateway/pinecone/conn_pine/indexes/julius-hacksgiving/namespaces/julius/documents/upsert",
    "POST /v1/gateway/pinecone/conn_pine/indexes/julius-hacksgiving/namespaces/julius/documents/search",
  ]);

  calls.length = 0;
  const down = {
    async remember() { throw new Error("pinecone down"); },
    async similar() { throw new Error("pinecone down"); },
  };
  const [local] = await annotatePurchases(snapshot, prompts, down);
  expect(local?.text).toContain("CHEVRON 0099122");
  expect(local?.text).not.toContain("0.93");

  const quiet = {
    async remember() {},
    async similar() { return []; },
  };
  const [kept] = await annotatePurchases(snapshot, prompts, quiet);
  expect(kept?.text).toContain("CHEVRON 0099122");
  expect(kept?.text).not.toContain("0.93");
});

test("an existing Pinecone index is not created again", async () => {
  let created = 0;
  let upserts = 0;
  const gateway = async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET") return Response.json({ name: "julius-hacksgiving" });
    if (method === "POST" && String(url).endsWith("/indexes")) created += 1;
    if (method === "POST" && String(url).endsWith("/upsert")) upserts += 1;
    return Response.json({ ok: true });
  };
  const index = createPineconeIndex({
    connectionId: "conn_pine", index: "julius-hacksgiving", cloud: "aws", region: "us-east-1",
  }, gateway);
  const purchase = {
    id: "chevron-a", payee: "CHEVRON 0099122", date: "2026-11-02",
    category: "Transportation", amountMinor: 4012, currency: "USD",
  };
  await index.remember([purchase]);
  await index.remember([purchase]);
  expect(created).toBe(0);
  expect(upserts).toBe(1);
});

test("the inbox shows similar Chevron purchases for a new uncategorized charge", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-similar-"));
  const registerPath = join(directory, "accounts.json");
  await writeFile(registerPath, JSON.stringify({
    accounts: [{ id: "household", name: "Household", renewals: [] }],
    budget: snapshot,
  }));
  const config = readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite"), REGISTER_PATH: registerPath });
  const app = startServer(config, createFixtureSource({ path: registerPath }));
  try {
    const woke = await fetch(`${app.origin}/wake`, {
      method: "POST",
      headers: { "X-Wake-Token": config.wakeToken },
    });
    expect(woke.status).toBe(200);
    const page = await (await fetch(app.origin)).text();
    expect(page).toContain("CHEVRON 0203841");
    expect(page).toContain("Similar categorized purchases:");
    expect(page).toContain("These look like Transportation.");
    expect(page).toContain("white-space: pre-line");
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("Pinecone stays off until a Sprite turns it on", () => {
  const sprite = {
    APP_MODE: "sprite",
    SPRITE_ORIGIN: "https://julius-demo.sprites.app",
    WAKE_TOKEN: "example_testing_secret_only_00000000",
    BOX_CONNECTION_ID: "conn_demo",
    BOX_FILE_ID: "123456",
  };
  const off = readConfig({ ...sprite, PINECONE_CONNECTION_ID: "conn_pine" });
  const explicitOff = readConfig({ ...sprite, PINECONE: "off", PINECONE_CONNECTION_ID: "conn_pine" });
  const missingId = readConfig({ ...sprite, PINECONE: "on" });
  expect(off.mode === "sprite" && off.pinecone).toBeUndefined();
  expect(explicitOff.mode === "sprite" && explicitOff.pinecone).toBeUndefined();
  expect(missingId.mode === "sprite" && missingId.pinecone).toBeUndefined();
  const configured = readConfig({ ...sprite, PINECONE: "on", PINECONE_CONNECTION_ID: "conn_pine" });
  expect(configured.mode === "sprite" && configured.pinecone).toEqual({
    connectionId: "conn_pine", index: "julius-hacksgiving", cloud: "aws", region: "us-east-1",
  });
  expect(() => readConfig({ ...sprite, PINECONE: "maybe" })).toThrow("PINECONE must be on or off.");
  expect(() => readConfig({ ...sprite, PINECONE: "on", PINECONE_CONNECTION_ID: "conn_pine", PINECONE_INDEX: "Bad Name" }))
    .toThrow("PINECONE_INDEX");
  expect(readConfig({ PINECONE: "on", PINECONE_CONNECTION_ID: "conn_pine" }).mode).toBe("local");
});

test("the budget file adapter returns the Chevron matches without Pinecone", async () => {
  const source = createBudgetFileSource({
    sourceId: "budget-file:household",
    readText: async () => JSON.stringify({ kind: "standard", ...snapshot }),
  });
  const found = await source.relatedTransactions("2026-11", "CHEVRON 0203841", "chevron-new");
  expect(found.map(({ payee }) => payee)).toEqual(["CHEVRON 0099122", "CHEVRON #4411 SAN JOSE"]);
  expect(found.every(({ category, score }) => category === "Transportation" && score >= 0.75)).toBe(true);
});
