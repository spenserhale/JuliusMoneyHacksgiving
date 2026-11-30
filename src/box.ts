import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createBudgetFileSource, type BudgetSource, type RenewalSource } from "@julius-money/adapters";
import { createYnabBudgetSource, createYnabRenewalSource } from "@julius-money/ynab";
import type { Config } from "./config";
import { demoRegister } from "./demo-household";
import { parseRegister, type Register } from "./register";
import { createDeltaFetch } from "./ynab-delta";

export type { Register } from "./register";

/** `deltaPath` is the database that keeps YNAB's purchases between reads. Without it each read is complete. */
export function createRegisterSource(config: Config, deltaPath?: string): RegisterSource {
  const fetchFile = (url: string, init: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  if (config.mode === "sprite" && config.demoHousehold) {
    return withRenewals("demo-household", async () => demoRegister(config.today()));
  }
  const budget = budgetSource(config, fetchFile, deltaPath);
  if (config.mode === "sprite" && !config.box) return planSource(config, budget, fetchFile);
  const register = config.mode === "local"
    ? createFixtureSource({ path: config.registerPath })
    : createBoxSource({ connectionId: config.box!.connectionId, fileId: config.box!.fileId, fetch: fetchFile });
  if (!budget) return register;
  // Categories live in the budget file. The register keeps renewals only.
  return withRenewals(register.sourceId, async () => {
    const { notices } = await register.readRegister();
    return { notices, budget: await budget.readBudget(config.today().slice(0, 7)) };
  });
}

/** A YNAB plan as the whole register: its scheduled renewals and its month. */
function planSource(
  { ynab, today }: Extract<Config, { mode: "sprite" }>, budget: BudgetSource | undefined, fetchFile: FetchFile,
): RegisterSource {
  if (!ynab || !budget) throw new Error("Set a Box register or a YNAB connector.");
  const renewals = createYnabRenewalSource({
    connectionId: ynab.connectionId, planId: ynab.planId, subscriptionScheduleIds: ynab.scheduleIds ?? [],
    fetch: (url, init) => fetchFile(url, init),
  });
  return withRenewals(budget.sourceId, async () => ({
    notices: await renewals.readUpcoming(),
    budget: await budget.readBudget(today().slice(0, 7)),
  }));
}

function budgetSource(config: Config, fetchFile: FetchFile, deltaPath?: string): BudgetSource | undefined {
  if (config.mode === "local") {
    return config.budgetPath ? createBudgetFixtureSource({ path: config.budgetPath }) : undefined;
  }
  if (config.ynab) {
    const read = (url: string, init: RequestInit) => fetchFile(url, init);
    const { connectionId, planId } = config.ynab;
    return createYnabBudgetSource({ connectionId, planId, fetch: deltaPath ? createDeltaFetch(deltaPath, read) : read });
  }
  return config.box?.budgetFileId
    ? createBoxBudgetSource({ connectionId: config.box.connectionId, fileId: config.box.budgetFileId, fetch: fetchFile })
    : undefined;
}

export interface RegisterSource extends RenewalSource {
  readRegister(): Promise<Register>;
}

type FetchFile = (url: string, init: RequestInit) => Promise<Response>;

interface BoxSourceOptions {
  connectionId: string;
  fileId: string;
  fetch?: FetchFile;
}

const identifier = /^[a-zA-Z0-9_-]+$/;
const bundledFixture = new URL("../fixtures/accounts.json", import.meta.url);

export function createBoxSource({
  connectionId,
  fileId,
  fetch: fetchFile = globalThis.fetch,
}: BoxSourceOptions): RegisterSource {
  requireBoxFile(connectionId, fileId);
  const evidenceFile = `https://app.box.com/file/${fileId}`;
  return withRenewals(`box:${connectionId}:${fileId}`, async () => {
    const content = await downloadBoxFile(fetchFile, connectionId, fileId);
    return parseRegister(content, evidenceFile);
  });
}

/** A standard or custom budget file in Box. The connection is the same Sprite Box connector as the register. */
export function createBoxBudgetSource({
  connectionId,
  fileId,
  fetch: fetchFile = globalThis.fetch,
}: BoxSourceOptions): BudgetSource {
  requireBoxFile(connectionId, fileId);
  return createBudgetFileSource({
    sourceId: `box-budget:${connectionId}:${fileId}`,
    readText: () => downloadBoxFile(fetchFile, connectionId, fileId),
  });
}

export function createBudgetFixtureSource({ path }: { path: string | URL }): BudgetSource {
  const file = typeof path === "string" ? pathToFileURL(resolve(path)) : new URL(path);
  return createBudgetFileSource({
    sourceId: "budget-file:" + file.href,
    async readText() {
      return readFile(file, "utf8").catch(() => {
        throw new Error("Could not read budget file");
      });
    },
  });
}

export function createFixtureSource({ path = bundledFixture }: { path?: string | URL } = {}): RegisterSource {
  const file = typeof path === "string" ? pathToFileURL(resolve(path)) : new URL(path);
  const evidenceFile = file.href === bundledFixture.href ? "fixtures/accounts.json" : file.href;
  return withRenewals("fixture:" + evidenceFile, async () => {
    const content = await readFile(file, "utf8").catch(() => {
      throw new Error("Could not read renewal fixture");
    });
    return parseRegister(content, evidenceFile);
  });
}

function withRenewals(sourceId: string, readRegister: () => Promise<Register>): RegisterSource {
  return {
    sourceId,
    readRegister,
    async readUpcoming() {
      return (await readRegister()).notices;
    },
  };
}

function requireBoxFile(connectionId: string, fileId: string): void {
  if (!identifier.test(connectionId)) throw new TypeError("Invalid Sprites connection ID");
  if (!/^\d+$/.test(fileId)) throw new TypeError("Invalid Box file ID");
}

async function downloadBoxFile(fetchFile: FetchFile, connectionId: string, fileId: string): Promise<string> {
  const gatewayURL = `https://api.sprites.dev/v1/gateway/box/${connectionId}/2.0/files/${fileId}/content`;
  let stage = "Box gateway";
  let response = await requestFile(fetchFile, gatewayURL, stage);
  if (response.status === 302) {
    const location = response.headers.get("location");
    discardBody(response);
    stage = "Box download";
    response = await requestFile(fetchFile, boxDownloadURL(location), stage);
  }
  if (response.status !== 200) {
    discardBody(response);
    throw new Error(`${stage} returned HTTP ${response.status}`);
  }
  return response.text().catch(() => {
    throw new Error(`Could not read ${stage} response`);
  });
}

async function requestFile(fetchFile: FetchFile, url: string, stage: string): Promise<Response> {
  try {
    return await fetchFile(url, { method: "GET", credentials: "omit", redirect: "manual" });
  } catch {
    throw new Error(`${stage} request failed`);
  }
}

function discardBody(response: Response): void {
  void response.body?.cancel().catch(() => {});
}

function boxDownloadURL(location: string | null): string {
  const url = URL.parse(location ?? "");
  if (!url || url.protocol !== "https:" || !url.hostname.endsWith(".boxcloud.com")
    || url.port || url.username || url.password) {
    throw new Error("Box download redirect must target an HTTPS Box download host");
  }
  return url.href;
}
