export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

interface PostOptions {
  /** Names the provider in errors. URLs can hold a bot token, so errors never include them. */
  provider: string;
  fetch?: Fetch;
  headers?: Record<string, string>;
  timeoutMs: number;
}

export class ProviderError extends Error {
  constructor(provider: string, readonly status?: number, readonly body?: unknown) {
    super(status === undefined ? `${provider} request failed.` : `${provider} returned HTTP ${status}.`);
  }
}

/** Sends JSON without cookies or redirects and returns the decoded reply. */
export async function postJson(url: string, body: unknown, options: PostOptions): Promise<unknown> {
  const { provider, fetch: send = globalThis.fetch, headers, timeoutMs } = options;
  let response: Response;
  let decoded: unknown;
  try {
    response = await send(url, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    decoded = await response.json().catch(() => undefined);
  } catch {
    throw new ProviderError(provider);
  }
  if (!response.ok || decoded === undefined) throw new ProviderError(provider, response.status, decoded);
  return decoded;
}

export function bearer(apiKey: string | undefined): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}
