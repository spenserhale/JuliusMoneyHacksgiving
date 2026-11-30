import { currencyMinorDigits } from "@julius-money/core";

/** The subset of fetch required by this read-only adapter. */
export type YnabFetch = (
  url: string,
  init: {
    method: "GET";
    headers: Record<string, string>;
    redirect: "error";
    credentials?: "omit";
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface YnabConnectionOptions {
  /** The UUID of one plan. */
  planId: string;
  fetch: YnabFetch;
  /** Personal access token for a direct read. Omit when a Sprite connector holds it. */
  token?: string;
  /** Sprites custom API connector whose base URL is https://api.ynab.com. Omit for a direct read. */
  connectionId?: string;
}

const apiOrigin = "https://api.ynab.com";
const apiBase = `${apiOrigin}/v1`;
const connectionPattern = /^[a-zA-Z0-9_-]+$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function invalidResponse(): never {
  throw new Error("Invalid YNAB response");
}

export function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) invalidResponse();
  return value.map((row: unknown) => asRecord(row) ?? invalidResponse());
}

export function nonblank(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalidResponse();
  return value;
}

export function optionalId(value: unknown): string | null {
  return value == null ? null : nonblank(value);
}

export function deleted(row: Record<string, unknown>): boolean {
  if (typeof row.deleted !== "boolean") invalidResponse();
  return row.deleted;
}

export function payeeName(value: unknown): string {
  if (value != null && typeof value !== "string") invalidResponse();
  return value?.trim() ?? "";
}

export function transport(options: Pick<YnabConnectionOptions, "token" | "connectionId">): {
  headers: Record<string, string>;
  credentials?: "omit";
  locate: (url: string) => string;
} {
  const { token, connectionId } = options;
  if ((token === undefined) === (connectionId === undefined)) throw new Error("Invalid YNAB configuration");
  if (connectionId !== undefined) {
    if (!connectionPattern.test(connectionId)) throw new Error("Invalid YNAB configuration");
    const gateway = `https://api.sprites.dev/v1/gateway/custom_api/${connectionId}`;
    return {
      headers: { Accept: "application/json" },
      credentials: "omit",
      locate: (url) => {
        if (!url.startsWith(`${apiOrigin}/`)) throw new Error("YNAB request failed");
        return gateway + url.slice(apiOrigin.length);
      },
    };
  }
  if (!/^[A-Za-z0-9._~+/-]+=*$/.test(token ?? "")) throw new Error("Invalid YNAB configuration");
  return {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    locate: (url) => url,
  };
}

export function createYnabReader(options: YnabConnectionOptions) {
  const { planId, fetch } = options;
  if (!isUuid(planId) || typeof fetch !== "function") throw new Error("Invalid YNAB configuration");
  const normalizedPlanId = planId.toLowerCase();
  const planUrl = `${apiBase}/plans/${normalizedPlanId}`;
  const { headers, credentials, locate } = transport(options);

  async function readData(url: string): Promise<Record<string, unknown>> {
    let response: Awaited<ReturnType<YnabFetch>>;
    try {
      response = await fetch(locate(url), {
        method: "GET",
        headers,
        redirect: "error",
        ...(credentials ? { credentials } : {}),
      });
      if (response.ok !== true || response.status !== 200) throw new Error();
    } catch {
      throw new Error("YNAB request failed");
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      invalidResponse();
    }
    const envelope = asRecord(body);
    if (envelope && "error" in envelope) throw new Error("YNAB request failed");
    return asRecord(envelope?.data) ?? invalidResponse();
  }

  async function readCurrency() {
    const settingsData = await readData(`${planUrl}/settings`);
    const settings = asRecord(settingsData.settings);
    const format = asRecord(settings?.currency_format);
    const currency = format?.iso_code;
    if (typeof currency !== "string") invalidResponse();
    const minorDigits = currencyMinorDigits(currency);
    if (minorDigits === undefined) invalidResponse();
    const scale = 10 ** Math.abs(3 - minorDigits);

    return {
      currency,
      toMinorUnits(amount: unknown): number {
        if (!isSafeInteger(amount)) invalidResponse();
        const minorUnits = minorDigits <= 3 ? amount / scale : amount * scale;
        if (!isSafeInteger(minorUnits)) invalidResponse();
        return minorUnits;
      },
    };
  }

  return {
    sourceId: `ynab:${normalizedPlanId}`,
    planUrl,
    readData,
    readCurrency,
  };
}
