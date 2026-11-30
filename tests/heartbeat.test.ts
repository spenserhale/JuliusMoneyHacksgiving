import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig } from "../src/config";
import worker, { heartbeat } from "../src/heartbeat";
import { startServer } from "../src/server";

const env = { SPRITE_ORIGIN: "https://julius-example.sprites.app", WAKE_TOKEN: "example_testing_secret_only_00000000" };

async function run(responses: (Response | Error)[], settings = env as Record<string, string>) {
  const asked: { url: string; init: RequestInit }[] = [];
  const pauses: number[] = [];
  const result = await heartbeat(settings, async (url, init) => {
    asked.push({ url, init });
    const next = responses[asked.length - 1]!;
    if (next instanceof Error) throw next;
    return next;
  }, async (ms) => { pauses.push(ms); }).catch((error: Error) => error.message);
  return { result, asked, pauses };
}

test("one wake carries the token, and a private Sprite also gets its sign-in", async () => {
  const open = await run([Response.json({ created: 2, reachout: "sent" })]);
  expect(open.result).toEqual({ created: 2, reachout: "sent" });
  expect(open.asked).toHaveLength(1);
  expect(open.asked[0]!.url).toBe("https://julius-example.sprites.app/wake");
  expect(open.asked[0]!.init).toMatchObject({ method: "POST", redirect: "manual", headers: { "X-Wake-Token": env.WAKE_TOKEN } });
  expect(new Headers(open.asked[0]!.init.headers).get("Authorization")).toBeNull();
  const closed = await run([Response.json({})], { ...env, SPRITES_TOKEN: "org-token" });
  expect(new Headers(closed.asked[0]!.init.headers).get("Authorization")).toBe("Bearer org-token");
});

test("an outage is tried three times, and a wrong setting only once", async () => {
  const recovered = await run([new Error("asleep"), new Response("", { status: 503 }), Response.json({ created: 0 })]);
  expect(recovered).toMatchObject({ result: { created: 0 }, pauses: [5_000, 20_000] });
  expect((await run([new Error(), new Error(), new Response("", { status: 503 })])).result).toBe("The wake returned HTTP 503.");
  for (const [status, said] of [[403, "Check WAKE_TOKEN"], [404, "Check WAKE_TOKEN"], [302, "needs SPRITES_TOKEN"]] as const) {
    const failed = await run([new Response("", { status })]);
    expect(failed.result).toContain(said);
    expect(failed.result).not.toContain(env.WAKE_TOKEN);
    expect(failed.asked).toHaveLength(1);
  }
});

test("a missing or odd setting sends nothing", async () => {
  for (const settings of [
    {}, { SPRITE_ORIGIN: env.SPRITE_ORIGIN }, { ...env, SPRITE_ORIGIN: "http://julius.example" },
    { ...env, SPRITE_ORIGIN: "https://julius.example/elsewhere" }, { ...env, SPRITE_ORIGIN: "https://user@julius.example" },
  ]) {
    const { result, asked } = await run([], settings as Record<string, string>);
    expect(result).toStartWith("Set ");
    expect(asked).toEqual([]);
  }
});

test("the Worker has a clock and no web address", async () => {
  expect(Object.keys(worker)).toEqual(["scheduled"]);
  const config = Bun.TOML.parse(await Bun.file(new URL("../wrangler.heartbeat.toml", import.meta.url)).text()) as any;
  expect(config).toMatchObject({ workers_dev: false, preview_urls: false });
  expect(config.routes).toBeUndefined();
  expect(config.vars).toBeUndefined();
  // 8 a.m. through 9 p.m. Pacific, in both standard time (UTC-8) and daylight time (UTC-7).
  const [, hours] = config.triggers.crons[0].split(" ");
  const fires = new Set(hours.split(",").flatMap((part: string) => {
    const [from, to] = part.split("-").map(Number) as [number, number];
    return Array.from({ length: to - from + 1 }, (_, index) => from + index);
  }));
  for (const offset of [7, 8]) for (let hour = 8; hour <= 21; hour += 1) expect(fires.has((hour + offset) % 24)).toBeTrue();
});

test("the Worker's wake reaches a running Julius and is recorded in the inbox", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-heartbeat-"));
  const config = { ...readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite") }), pinned: false };
  const app = startServer(config);
  try {
    expect(await (await fetch(app.origin)).text()).not.toContain("Last check");
    await worker.scheduled(undefined, { SPRITE_ORIGIN: app.origin, WAKE_TOKEN: config.wakeToken });
    expect(await (await fetch(app.origin)).text()).toContain("Last check: today around 12 p.m.");
    await expect(worker.scheduled(undefined, { SPRITE_ORIGIN: app.origin, WAKE_TOKEN: "wrong" })).rejects.toThrow("HTTP 403");
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
