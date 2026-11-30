import { expect, test } from "bun:test";
import type { RenewalSource } from "@julius-money/adapters";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFixtureSource } from "../src/box";
import { readConfig } from "../src/config";
import { startOnOpenPort, startServer, startServerFromEnv } from "../src/server";

test("authorized concurrent wakes create one prompt and Keep survives a server restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-app-test-"));
  const config = readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite") });
  const { sourceId, readUpcoming } = createFixtureSource();
  const renewalOnly = { sourceId, readUpcoming };
  let app = startServer(config, renewalOnly);
  try {
    const wake = () => fetch(`${app.origin}/wake`, {
      method: "POST",
      headers: { "X-Wake-Token": config.wakeToken },
    });
    const inbox = async () => (await fetch(app.origin)).text();

    // Browser form POSTs need a same-origin Origin header for the inbox's
    // exact-origin check. A no-referrer policy makes Chrome send Origin: null.
    expect((await fetch(app.origin)).headers.get("Referrer-Policy")).toBe("same-origin");
    expect(await inbox()).toContain("No renewal check-ins yet");
    expect((await fetch(`${app.origin}/wake`, { method: "POST" })).status).toBe(403);
    expect((await fetch(`${app.origin}/wake`)).status).toBe(405);
    const results = await Promise.all([wake(), wake(), wake()]);
    expect(results.map((response) => response.status)).toEqual([200, 200, 200]);
    const counts = await Promise.all(results.map((response) => response.json() as Promise<{ created: number }>));
    expect(counts.map(({ created }) => created).sort()).toEqual([0, 0, 1]);

    const page = await inbox();
    expect(page).toContain("Movie Club");
    expect(page).toContain("$14.99 USD");
    expect(page).toContain("a penny short of taco number 6");
    expect(page).toContain("November 29, 2026");
    expect(page).toContain("Are you still using");
    expect(page).not.toContain("fictional-household");
    expect(page).not.toContain("accounts.json");
    const keepPath = page.match(/action="(\/keep\/[\w-]+)"/)?.[1];
    expect(keepPath).toBeDefined();

    const keep = (origin?: string, path = keepPath) => fetch(`${app.origin}${path}`, {
      method: "POST",
      headers: origin ? { Origin: origin } : {},
      redirect: "manual",
    });
    expect((await keep()).status).toBe(403);
    expect((await keep("https://unrelated.example")).status).toBe(403);
    expect((await keep(app.origin, "/keep/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")).status).toBe(404);
    const decisions = await Promise.all([keep(app.origin), keep(app.origin)]);
    expect(decisions.map((response) => response.status)).toEqual([303, 303]);
    expect(decisions[0]?.headers.get("Location")).toBe("/");

    await app.close();
    app = startServer(config, renewalOnly);
    expect(await (await wake()).json()).toEqual({ created: 0 });
    const saved = await inbox();
    expect(saved).toContain("Kept this month");
    expect(saved).not.toContain("Keep this month");
    expect(saved.match(/\$14\.99 USD/g)).toHaveLength(1);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("a failed source read returns a generic error and a retry can save the charge", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-app-test-"));
  const config = readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite") });
  let fail = true;
  const source: RenewalSource = {
    sourceId: "private-source",
    async readUpcoming() {
      if (fail) throw new Error("secret download URL");
      return [{
        occurrenceId: "private-occurrence",
        service: "<b>Film Club</b>",
        amountMinor: 999,
        currency: "USD",
        renewalDate: "2026-11-29",
        evidenceRef: "private-reference",
      }];
    },
  };
  const app = startServer(config, source);
  try {
    const wake = () => fetch(`${app.origin}/wake`, {
      method: "POST",
      headers: { "X-Wake-Token": config.wakeToken },
    });

    const failed = await wake();
    expect(failed.status).toBe(503);
    expect(await failed.text()).toBe("Renewal source unavailable. Try again.");
    fail = false;
    expect(await (await wake()).json()).toEqual({ created: 1, reachout: "simulated" });
    const page = await (await fetch(app.origin)).text();
    expect(page).toContain("&lt;b&gt;Film Club&lt;/b&gt;");
    expect(page).not.toContain("<b>Film Club</b>");
    expect(page).not.toContain("private-reference");
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("Sprite mode requires explicit private origin, scheduler secret, and Box IDs", () => {
  expect(() => readConfig({ APP_MODE: "sprite" })).toThrow("SPRITE_ORIGIN");
  const options = {
    APP_MODE: "sprite",
    SPRITE_ORIGIN: "https://julius-demo.sprites.app",
    WAKE_TOKEN: "example_testing_secret_only_00000000",
    BOX_CONNECTION_ID: "conn_demo",
    BOX_FILE_ID: "123456",
  };
  expect(() => readConfig({ ...options, WAKE_TOKEN: "" })).toThrow("WAKE_TOKEN");
  expect(() => readConfig({ ...options, BOX_FILE_ID: "" })).toThrow("BOX_FILE_ID");
  expect(() => readConfig({ ...options, BOX_BUDGET_FILE_ID: "budget.json" })).toThrow("BOX_BUDGET_FILE_ID");
  expect(readConfig({ ...options, BOX_BUDGET_FILE_ID: "789" })).toMatchObject({ box: { budgetFileId: "789" } });
  const planId = "11111111-1111-4111-8111-111111111111";
  expect(readConfig({ ...options, YNAB_CONNECTION_ID: "conn_ynab", YNAB_PLAN_ID: planId })).toMatchObject({
    ynab: { connectionId: "conn_ynab", planId },
  });
  expect(() => readConfig({ ...options, YNAB_CONNECTION_ID: "conn_ynab" })).toThrow("YNAB_PLAN_ID");
  expect(() => readConfig({ ...options, YNAB_PLAN_ID: planId })).toThrow("YNAB_CONNECTION_ID");
  expect(() => readConfig({
    ...options, YNAB_CONNECTION_ID: "conn_ynab", YNAB_PLAN_ID: planId, BOX_BUDGET_FILE_ID: "789",
  })).toThrow("not both");
  expect(() => readConfig({ YNAB_CONNECTION_ID: "conn_ynab" })).toThrow("Sprite");
  expect(readConfig(options)).toMatchObject({
    mode: "sprite",
    origin: options.SPRITE_ORIGIN,
    port: 8080,
    box: { connectionId: options.BOX_CONNECTION_ID, fileId: options.BOX_FILE_ID },
  });
});

test("local startServerFromEnv falls back to the next open port when the default port is busy", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-port-fallback-"));
  const blocker = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("busy") });
  const busyPort = blocker.port!;
  let started: ReturnType<typeof startServerFromEnv> | undefined;
  try {
    // Without explicit PORT, fallback moves to the next free port.
    started = startServerFromEnv(
      { STATE_DB: join(directory, "inbox.sqlite") },
      { startPort: busyPort, attempts: 5 },
    );
    expect(started.fallbackFrom).toBe(busyPort);
    expect(started.config.port).toBeGreaterThan(busyPort);
    expect((await fetch(started.app.origin)).status).toBe(200);

    // Explicit PORT never silently moves; it reports the conflict clearly.
    expect(() => startServerFromEnv({
      PORT: String(busyPort),
      STATE_DB: join(directory, "inbox.sqlite"),
    })).toThrow(`Port ${busyPort} is in use`);
  } finally {
    await started?.app.close();
    await blocker.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
});

test("dev reload exposes SSE boot ID and client script only in local dev mode", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-dev-reload-"));
  const statePath = join(directory, "inbox.sqlite");
  const { app } = startServerFromEnv({ PORT: "0", STATE_DB: statePath, JULIUS_DEV_RELOAD: "1" });
  try {
    const html = await (await fetch(`${app.origin}/chat`)).text();
    expect(html).toContain('src="/dev-reload.js"');
    expect((await fetch(`${app.origin}/dev-reload.js`)).status).toBe(200);

    const sse = await fetch(`${app.origin}/dev/reload`);
    expect(sse.status).toBe(200);
    expect(sse.headers.get("Content-Type")).toContain("text/event-stream");
    const reader = sse.body!.getReader();
    const { value } = await reader.read();
    const chunk = new TextDecoder().decode(value);
    expect(chunk).toMatch(/data: [0-9a-f-]{36}\n\n/);
    await reader.cancel();
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("the inbox start command moves off a busy default port but reports a busy explicit port", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-start-port-"));
  // Hold the default port unless another process already does.
  let holder: ReturnType<typeof Bun.serve> | undefined;
  try {
    holder = Bun.serve({ hostname: "127.0.0.1", port: 8080, fetch: () => new Response() });
  } catch {}
  const start = (env: Record<string, string | undefined>) =>
    startOnOpenPort(env, (next) => startServer(readConfig(next)));
  try {
    expect(() => start({ PORT: "8080", STATE_DB: join(directory, "explicit.sqlite") }))
      .toThrow("Port 8080 is in use.");
    const app = start({ STATE_DB: join(directory, "default.sqlite") });
    try {
      expect(new URL(app.origin).port).not.toBe("8080");
      expect((await fetch(app.origin)).status).toBe(200);
    } finally {
      await app.close();
    }
  } finally {
    await holder?.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
});
