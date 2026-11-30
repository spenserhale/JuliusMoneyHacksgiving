import type { AwakeHold } from "./queue";

const socket = "/.sprite/api.sock";
const task = "julius-queue";

/**
 * A Sprite pauses when nothing is connected to it, even with work in flight.
 * A task hold keeps it running, and expires on its own if this process dies.
 * https://docs.fly.io/sprites/keeping-sprites-running
 */
export function createSpriteHold(
  send: (url: string, init: RequestInit & { unix: string }) => Promise<Response> = globalThis.fetch,
): AwakeHold {
  async function call(method: "PUT" | "DELETE", path: string, body?: unknown): Promise<void> {
    try {
      const response = await send(`http://sprite/v1/${path}`, {
        method,
        unix: socket,
        signal: AbortSignal.timeout(2_000),
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      void response.body?.cancel().catch(() => {});
    } catch {
      // Without a hold the Sprite may pause. The job is durable, so the next wake finishes it.
      console.error("Sprite keep-awake request failed.");
    }
  }
  return {
    hold: () => call("PUT", "tasks", { name: task, expire: "5m" }),
    release: () => call("DELETE", `tasks/${task}`),
  };
}
