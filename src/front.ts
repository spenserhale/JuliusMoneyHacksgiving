import { proxySecretHeader } from "./public-demo/proxy";

/**
 * A Sprite has one address and one HTTP service. This one shares it between the judge demo and the full app.
 * It adds no access of its own: the judge demo still checks its Worker secret, and the app its password and wake token.
 */
export interface FrontConfig {
  port: number;
  judgePort: number;
  appPort: number;
  hostname?: string;
}

// After a cold start, the services behind this one can take a few seconds to listen.
const startupWaitMs = 10_000;
const hopHeaders = ["connection", "keep-alive", "transfer-encoding", "upgrade", "te", "trailer", "proxy-authorization"];
const maxBodyBytes = 65_536;

export function forJudge(request: Request): boolean {
  const { pathname } = new URL(request.url);
  return request.headers.has(proxySecretHeader) || pathname === "/web" || pathname.startsWith("/web/");
}

export function startFront({ port, judgePort, appPort, hostname = "0.0.0.0" }: FrontConfig) {
  return Bun.serve({
    hostname, port, idleTimeout: 130, maxRequestBodySize: maxBodyBytes,
    async fetch(request) {
      const judge = forJudge(request);
      const { pathname, search } = new URL(request.url);
      const headers = new Headers(request.headers);
      for (const name of hopHeaders) headers.delete(name);
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
      const deadline = Date.now() + startupWaitMs;
      for (;;) {
        try {
          const response = await fetch(`http://127.0.0.1:${judge ? judgePort : appPort}${pathname}${search}`, {
            method: request.method, headers, body, redirect: "manual", decompress: false, signal: request.signal,
          });
          return new Response(response.body, { status: response.status, headers: response.headers });
        } catch (error) {
          // Only a refused connection is safe to repeat. Anything later may already have been handled.
          const refused = error instanceof Error && "code" in error && (error.code === "ECONNREFUSED" || error.code === "ConnectionRefused");
          if (!refused || request.signal.aborted || Date.now() > deadline) {
            console.error(`The ${judge ? "judge demo" : "app"} did not answer.`);
            return new Response("Julius is starting. Try again in a moment.", { status: 503, headers: { "Retry-After": "5" } });
          }
          await Bun.sleep(250);
        }
      }
    },
  });
}

if (import.meta.main) {
  const read = (name: string, fallback: number) => {
    const value = Number(process.env[name] ?? fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65_535) throw new Error(`Set ${name} to a valid port number.`);
    return value;
  };
  const front = startFront({ port: read("PORT", 8080), judgePort: read("JUDGE_PORT", 8081), appPort: read("APP_PORT", 8082) });
  console.log(`Sharing port ${front.port} between the judge demo and the app.`);
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { void front.stop().finally(() => process.exit(0)); });
}
