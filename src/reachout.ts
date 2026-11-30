import type { Config, SlackConfig } from "./config";

export type Reachout = (count: number, origin: string, cardIds: readonly string[]) => Promise<"simulated" | "sent">;

/** Telegram and Web Push need server-managed state, so the server creates those. */
export function createReachout(config: Config): Reachout | undefined {
  if (config.telegram) return;
  if (config.mode === "sprite" && config.slack) return createSlackReachout(config.slack);
  if (config.webPush) return;
  if (config.mode === "local") {
    return async (count, origin) => {
      console.info(`[Simulated reachout] ${inboxNudge(count, origin)}`);
      return "simulated";
    };
  }
}

export function nudge(count: number): string {
  const message = count === 1
    ? "I've got 1 check-in, and it does not get cheaper sitting here"
    : `I've got ${count} check-ins, and none of this gets cheaper sitting here`;
  return `Julius here. ${message}`;
}

/** Shares the check-in notification's tag, so the phone shows one line. */
export function catchUpNudge(openCheckIns: number): string {
  const also = openCheckIns === 0 ? "" : openCheckIns === 1 ? " And 1 check-in." : ` And ${openCheckIns} check-ins.`;
  return `Julius here. I've got one question, and it does not get cheaper sitting here.${also}`;
}

function inboxNudge(count: number, origin: string): string {
  return `${nudge(count)}: ${origin}/`;
}

export function createSlackReachout(
  { gatewayURL, dmId }: SlackConfig,
  send: (url: string, init: RequestInit) => Promise<Response> = globalThis.fetch,
): (count: number, origin: string) => Promise<"sent"> {
  return async (count, origin) => {
    const response = await send(gatewayURL, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channel: dmId,
        text: inboxNudge(count, origin),
        unfurl_links: false,
        unfurl_media: false,
      }),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new Error("Slack gateway rejected the request.");
    }
    const body = await response.json() as { ok?: boolean } | null;
    if (body?.ok !== true) throw new Error("Slack did not accept the message.");
    return "sent";
  };
}

