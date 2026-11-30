import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFixtureSource } from "../src/box";
import { readConfig } from "../src/config";
import { createSlackReachout } from "../src/reachout";
import { startServer } from "../src/server";

const gatewayURL = "https://api.sprites.dev/v1/gateway/slack-bot/conn_demo/api/chat.postMessage";
const dmId = "D123DEMO";
const sprite = {
  APP_MODE: "sprite",
  SPRITE_ORIGIN: "https://julius-demo.sprites.app",
  WAKE_TOKEN: "example_testing_secret_only_00000000",
  BOX_CONNECTION_ID: "conn_demo",
  BOX_FILE_ID: "123456",
  SLACK_GATEWAY_URL: gatewayURL,
  SLACK_DM_ID: dmId,
};

test("Slack connector requires an authenticated gateway endpoint and a direct conversation", () => {
  expect(readConfig(sprite)).toMatchObject({ slack: { gatewayURL, dmId } });
  expect(() => readConfig({ ...sprite, SLACK_GATEWAY_URL: "https://slack.com/api/chat.postMessage" })).toThrow("SLACK_GATEWAY_URL");
  expect(() => readConfig({ ...sprite, SLACK_DM_ID: "C123" })).toThrow("SLACK_DM_ID");
  expect(readConfig({ ...sprite, APP_MODE: "local" })).not.toHaveProperty("slack");
});

test("Slack nudge uses the configured DM and sends only a count and private inbox URL", async () => {
  let calls = 0;
  const notify = createSlackReachout({ gatewayURL, dmId }, async (url, init) => {
    calls += 1;
    expect(url).toBe(gatewayURL);
    expect(init).toMatchObject({ method: "POST", redirect: "error", credentials: "omit" });
    expect(new Headers(init?.headers).get("Authorization")).toBeNull();
    expect(JSON.parse(String(init?.body))).toEqual({
      channel: dmId,
      text: "Julius here. I've got 4 check-ins, and none of this gets cheaper sitting here: "
        + sprite.SPRITE_ORIGIN + "/",
      unfurl_links: false,
      unfurl_media: false,
    });
    return Response.json({ ok: calls === 1 });
  });
  expect(await notify(4, sprite.SPRITE_ORIGIN)).toBe("sent");
  await expect(notify(4, sprite.SPRITE_ORIGIN)).rejects.toThrow("Slack did not accept");
});

async function testConfig() {
  const directory = await mkdtemp(join(tmpdir(), "julius-reachout-test-"));
  const config = readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite") });
  return { config, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

function wake(origin: string, token: string) {
  return fetch(origin + "/wake", { method: "POST", headers: { "X-Wake-Token": token } });
}

test("a failed notification retries after restart without recreating check-ins", async () => {
  const { config, cleanup } = await testConfig();
  const counts: number[] = [];
  let app = startServer(config, undefined, async (count) => {
    counts.push(count);
    throw new Error("Fake notification failure");
  });
  try {
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 5, reachout: "failed" });
    const html = await (await fetch(app.origin)).text();
    expect(html).toContain("Movie Club");
    expect(html).toContain("5 check-ins need your answer");
    await app.close();
    app = startServer(config, undefined, async (count) => {
      counts.push(count);
      return "simulated";
    });
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 0, reachout: "simulated" });
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 0 });
    expect(counts).toEqual([5, 5]);
  } finally {
    await app.close();
    await cleanup();
  }
});

test("concurrent renewal-only wakes on separate connections share one delivery claim", async () => {
  const { config, cleanup } = await testConfig();
  const { sourceId, readUpcoming } = createFixtureSource();
  const source = { sourceId, readUpcoming };
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const counts: number[] = [];
  const app = startServer(config, source, async (count) => {
    counts.push(count);
    started.resolve();
    await release.promise;
    return "simulated";
  });
  const overlap = startServer(config, source, async (count) => {
    counts.push(count);
    return "simulated";
  });
  const first = wake(app.origin, config.wakeToken);
  try {
    // If the first wake fails to notify, observe its result instead of waiting forever.
    await Promise.race([started.promise, first]);
    expect(await (await wake(overlap.origin, config.wakeToken)).json()).toEqual({ created: 0 });
    release.resolve();
    expect(await (await first).json()).toEqual({ created: 1, reachout: "simulated" });
    expect(counts).toEqual([1]);
  } finally {
    release.resolve();
    await Promise.all([app.close(), overlap.close()]);
    await cleanup();
  }
});

test("a crash after claiming a batch is recoverable once the lease expires", async () => {
  const { config, cleanup } = await testConfig();
  let app = startServer(config, undefined, async () => { throw new Error("Fake notification failure"); });
  try {
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 5, reachout: "failed" });
    await app.close();

    // Model process death after a second claim commits, before it can record an outcome.
    using db = new Database(config.statePath);
    db.run("UPDATE reachout_outbox SET attempts = 2, claimed_until = ?", [Date.now() + 30_000]);
    const counts: number[] = [];
    app = startServer(config, undefined, async (count) => {
      counts.push(count);
      return "simulated";
    });
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 0 });
    db.run("UPDATE reachout_outbox SET claimed_until = 1");
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 0, reachout: "simulated" });
    expect(counts).toEqual([5]);
  } finally {
    await app.close();
    await cleanup();
  }
});

test("repeated failures exhaust the batch and later wakes report it", async () => {
  const { config, cleanup } = await testConfig();
  let attempts = 0;
  const app = startServer(config, undefined, async () => {
    attempts += 1;
    throw new Error("Fake notification failure");
  });
  try {
    const run = async () => (await wake(app.origin, config.wakeToken)).json();
    expect(await run()).toEqual({ created: 5, reachout: "failed" });
    expect(await run()).toEqual({ created: 0, reachout: "failed" });
    expect(await run()).toEqual({ created: 0, reachout: "failed", reachoutExhausted: 1 });
    expect(await run()).toEqual({ created: 0, reachoutExhausted: 1 });
    expect(attempts).toBe(3);
  } finally {
    await app.close();
    await cleanup();
  }
});

test("retry counts only unanswered, current check-ins", async () => {
  const { config, cleanup } = await testConfig();
  let today = config.today();
  const counts: number[] = [];
  const app = startServer({ ...config, today: () => today }, undefined, async (count) => {
    counts.push(count);
    if (counts.length === 1) throw new Error("Fake notification failure");
    return "simulated";
  });
  try {
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 5, reachout: "failed" });
    const page = await (await fetch(app.origin)).text();
    const keep = page.match(/action="(\/keep\/[\w-]+)"/)?.[1];
    expect(keep).toBeDefined();
    expect((await fetch(app.origin + keep, {
      method: "POST", headers: { Origin: app.origin }, redirect: "manual",
    })).status).toBe(303);
    const answer = page.match(/<h3>Over budget<\/h3>[^]*?action="(\/budget\/[\w-]+)"/)?.[1];
    expect(answer).toBeDefined();
    expect((await fetch(app.origin + answer, {
      method: "POST", headers: { Origin: app.origin }, redirect: "manual",
      body: new URLSearchParams({ action: "acknowledge" }),
    })).status).toBe(303);
    today = "2026-11-28"; // Corner Market ages out and Juniper Books becomes stale.
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 1, reachout: "simulated" });
    expect(counts).toEqual([5, 1, 1]); // Daybreak Cafe remains, and stale Juniper Books is a new card.
  } finally {
    await app.close();
    await cleanup();
  }
});

test("an expired renewal-only batch is dropped without contacting the provider", async () => {
  const { config, cleanup } = await testConfig();
  const { sourceId, readUpcoming } = createFixtureSource();
  let today = config.today();
  let attempts = 0;
  const app = startServer({ ...config, today: () => today }, { sourceId, readUpcoming }, async () => {
    attempts += 1;
    throw new Error("Fake notification failure");
  });
  try {
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 1, reachout: "failed" });
    today = "2026-11-29";
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 0 });
    expect(attempts).toBe(1);
    using db = new Database(config.statePath, { readonly: true });
    expect(db.query("SELECT count(*) AS count FROM reachout_outbox").get()).toEqual({ count: 0 });
  } finally {
    await app.close();
    await cleanup();
  }
});

test("a wake drains an older pending batch and newly published cards", async () => {
  const { config, cleanup } = await testConfig();
  const fixture = createFixtureSource();
  let extraRenewal = false;
  const source = {
    sourceId: fixture.sourceId,
    async readUpcoming() {
      const notices = await fixture.readUpcoming();
      return extraRenewal ? [...notices, { ...notices[0]!, occurrenceId: "extra-renewal" }] : notices;
    },
  };
  const counts: number[] = [];
  const app = startServer(config, source, async (count) => {
    counts.push(count);
    if (counts.length === 1) throw new Error("Fake notification failure");
    return "simulated";
  });
  try {
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 1, reachout: "failed" });
    extraRenewal = true;
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 1, reachout: "simulated" });
    expect(counts).toEqual([1, 1, 1]);
  } finally {
    await app.close();
    await cleanup();
  }
});

test("an outbox write failure rolls back both kinds of inbox cards", async () => {
  const { config, cleanup } = await testConfig();
  const app = startServer(config);
  try {
    using db = new Database(config.statePath);
    db.run(`
      CREATE TRIGGER reject_outbox_insert BEFORE INSERT ON reachout_outbox
      BEGIN SELECT RAISE(ABORT, 'test outbox failure'); END
    `);
    expect((await wake(app.origin, config.wakeToken)).status).toBe(500);
    expect(await (await fetch(app.origin)).text()).toContain("No renewal check-ins yet");
    db.run("DROP TRIGGER reject_outbox_insert");
    expect(await (await wake(app.origin, config.wakeToken)).json()).toEqual({ created: 5, reachout: "simulated" });
  } finally {
    await app.close();
    await cleanup();
  }
});

test("Sprite with no configured Slack publishes inbox cards without queuing delivery", async () => {
  const { config, cleanup } = await testConfig();
  const source = createFixtureSource();
  const reserve = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = reserve.port!;
  await reserve.stop(true);
  const spriteConfig = readConfig({
    ...sprite, SLACK_GATEWAY_URL: undefined, SLACK_DM_ID: undefined, PORT: String(port),
    STATE_DB: config.statePath, AS_OF: config.today(),
  });
  const app = startServer(spriteConfig, source);
  try {
    const origin = `http://127.0.0.1:${port}`;
    expect(await (await wake(origin, spriteConfig.wakeToken)).json()).toEqual({ created: 5 });
    using db = new Database(config.statePath, { readonly: true });
    expect(db.query("SELECT count(*) AS count FROM reachout_outbox").get()).toEqual({ count: 0 });
  } finally {
    await app.close();
    await cleanup();
  }
});
