/** Where to wake Julius. The Worker holds both secrets and nothing else. */
export interface HeartbeatEnv {
  SPRITE_ORIGIN?: string;
  WAKE_TOKEN?: string;
  /** Only for a private Sprite URL. A public one is guarded by the wake token alone. */
  SPRITES_TOKEN?: string;
}

type Send = (url: string, init: RequestInit) => Promise<Response>;

const retryDelaysMs = [0, 5_000, 20_000];
// Julius allows a wake two minutes.
const timeoutMs = 110_000;

function wakeURL(origin: string | undefined): string {
  const url = URL.parse(origin ?? "");
  const loopback = url?.protocol === "http:" && url.hostname === "127.0.0.1";
  if (!url || (url.protocol !== "https:" && !loopback) || url.pathname !== "/" || url.search || url.username) {
    throw new Error("Set SPRITE_ORIGIN to the Sprite's HTTPS URL.");
  }
  return `${url.origin}/wake`;
}

/** Sends one wake and returns Julius's counts. A wake is safe to repeat, so an outage gets two more tries. */
export async function heartbeat(
  env: HeartbeatEnv,
  send: Send = (url, init) => fetch(url, init),
  pause: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Record<string, unknown>> {
  const url = wakeURL(env.SPRITE_ORIGIN);
  if (!env.WAKE_TOKEN) throw new Error("Set WAKE_TOKEN.");
  const headers: Record<string, string> = { "X-Wake-Token": env.WAKE_TOKEN };
  if (env.SPRITES_TOKEN) headers.Authorization = `Bearer ${env.SPRITES_TOKEN}`;

  let problem = "Julius did not answer.";
  for (const delay of retryDelaysMs) {
    if (delay) await pause(delay);
    let response: Response;
    try {
      response = await send(url, { method: "POST", headers, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      problem = "Julius did not answer.";
      continue;
    }
    if (response.status === 200) return await response.json().catch(() => ({})) as Record<string, unknown>;
    void response.body?.cancel().catch(() => {});
    problem = `The wake returned HTTP ${response.status}.`;
    if (response.status >= 300 && response.status < 400) throw new Error(`${problem} A private Sprite URL needs SPRITES_TOKEN.`);
    // A wrong token or address stays wrong.
    if (response.status < 500 && response.status !== 429) throw new Error(`${problem} Check WAKE_TOKEN and SPRITE_ORIGIN.`);
  }
  throw new Error(problem);
}

export default {
  /** Cloudflare's clock. It has no web address, so a scheduled run is the only way in. */
  async scheduled(_controller: unknown, env: HeartbeatEnv): Promise<void> {
    // Counts only. Julius's reply names no payee and no amount.
    console.log(JSON.stringify(await heartbeat(env)));
  },
};
