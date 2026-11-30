import { expect, test } from "bun:test";
import { startFront } from "../src/front";

function backend(name: string) {
  const seen: Request[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      seen.push(request.clone() as Request);
      const body = request.method === "POST" ? await request.text() : "";
      return new Response(`${name}:${new URL(request.url).pathname}${new URL(request.url).search}:${body}`, {
        status: body === "redirect" ? 303 : 200,
        headers: [["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"], ...(body === "redirect" ? [["Location", "/login"] as [string, string]] : [])],
      });
    },
  });
  return { seen, port: server.port!, stop: () => server.stop(true) };
}

test("one address serves the judge demo and the app without changing either", async () => {
  const judge = backend("judge");
  const app = backend("app");
  const front = startFront({ port: 0, judgePort: judge.port, appPort: app.port, hostname: "127.0.0.1" });
  const base = `http://127.0.0.1:${front.port}`;
  try {
    expect(await (await fetch(`${base}/`)).text()).toBe("app:/:");
    expect(await (await fetch(`${base}/chat?thread=1`)).text()).toBe("app:/chat?thread=1:");
    expect(await (await fetch(`${base}/wake`, { method: "POST", headers: { "X-Wake-Token": "t" }, body: "x" })).text()).toBe("app:/wake:x");
    expect(app.seen.at(-1)!.headers.get("X-Wake-Token")).toBe("t");
    // Without the Worker secret these still reach the judge demo, which refuses them itself.
    for (const path of ["/web", "/web/", "/web/chat"]) expect(await (await fetch(base + path)).text()).toStartWith("judge:");
    expect(await (await fetch(`${base}/webhook`)).text()).toStartWith("app:");
    expect(await (await fetch(`${base}/anything`, { headers: { "X-Judge-Proxy-Secret": "s" } })).text()).toBe("judge:/anything:");
    expect(app.seen.every(({ headers }) => !headers.has("X-Judge-Proxy-Secret"))).toBeTrue();

    const login = await fetch(`${base}/login`, { method: "POST", redirect: "manual", headers: { Origin: "https://julius.example" }, body: "redirect" });
    expect([login.status, login.headers.get("Location"), login.headers.getSetCookie()]).toEqual([303, "/login", ["a=1", "b=2"]]);
    expect(app.seen.at(-1)!.headers.get("Origin")).toBe("https://julius.example");
  } finally {
    await front.stop(true);
    await judge.stop();
    await app.stop();
  }
});

test("a request that arrives during a cold start waits for the service behind it", async () => {
  const placeholder = backend("app");
  const port = placeholder.port;
  await placeholder.stop();
  const front = startFront({ port: 0, judgePort: port, appPort: port, hostname: "127.0.0.1" });
  const waiting = fetch(`http://127.0.0.1:${front.port}/chat`);
  await Bun.sleep(600);
  const late = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("awake") });
  try {
    expect(await (await waiting).text()).toBe("awake");
  } finally {
    await front.stop(true);
    await late.stop(true);
  }
});
