import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { RenewalSource } from "@julius-money/adapters";
import type { Config } from "./config";
import { parseRegister, type Register } from "./register";

export type { Register } from "./register";

export function createRegisterSource(config: Config): RegisterSource {
  return config.mode === "local"
    ? createFixtureSource({ path: config.registerPath })
    : createBoxSource({
      ...config.box,
      fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }),
    });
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
  if (!identifier.test(connectionId)) throw new TypeError("Invalid Sprites connection ID");
  if (!/^\d+$/.test(fileId)) throw new TypeError("Invalid Box file ID");

  const gatewayURL = `https://api.sprites.dev/v1/gateway/box/${connectionId}/2.0/files/${fileId}/content`;
  const evidenceFile = `https://app.box.com/file/${fileId}`;
  return withRenewals(`box:${connectionId}:${fileId}`, async () => {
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

    const content = await response.text().catch(() => {
      throw new Error(`Could not read ${stage} response`);
    });
    return parseRegister(content, evidenceFile);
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
