import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBoxSource } from "../src/box";
import { readConfig } from "../src/config";
import { startServer } from "../src/server";

const budget = {
  currency: "USD",
  month: "2026-11",
  transactions: [
    { id: "market", date: "2026-11-25", payee: "Corner Market", outflowMinor: 12345, categoryId: "food" },
    { id: "bookshop", date: "2026-11-25", payee: "Bookshop <test>", outflowMinor: 12900, categoryId: null },
    { id: "cafe", date: "2026-11-02", payee: "Daybreak Cafe", outflowMinor: 15900, categoryId: null },
  ],
  categories: [{ id: "food", name: "Groceries", availableMinor: -2345 }],
};

test("Box reads and validates the optional budget from the same response as renewals", async () => {
  let fetches = 0;
  let register: unknown = { accounts: [], budget };
  const source = createBoxSource({
    connectionId: "conn_test",
    fileId: "42",
    fetch: async () => {
      fetches += 1;
      return Response.json(register);
    },
  });
  expect(await source.readRegister()).toEqual({ notices: [], budget });
  expect(fetches).toBe(1);

  register = { accounts: [] };
  expect((await source.readRegister()).budget).toBeUndefined();
  register = { accounts: [], budget: { ...budget, month: "2026-99" } };
  await expect(source.readRegister()).rejects.toThrow();
});

test("wake deduplicates prompts, saves owner answers, and reconciles changes across a restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-budget-test-"));
  const path = join(directory, "accounts.json");
  const config = readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite"), REGISTER_PATH: path });
  let register: unknown = { accounts: [], budget };
  await writeFile(path, JSON.stringify(register));
  let app = startServer(config);
  try {
    const wake = () => fetch(app.origin + "/wake", {
      method: "POST",
      headers: { "X-Wake-Token": config.wakeToken },
    });
    const outcomes = await Promise.all([wake(), wake(), wake()].map(async (result) =>
      (await result).json() as Promise<{ created: number; reachout?: string }>));
    const created = outcomes.find((result) => result.created > 0);
    expect(created).toEqual({ created: 4, reachout: "simulated" });
    expect(outcomes.filter((result) => result.created === 0)).toEqual([{ created: 0 }, { created: 0 }]);

    const page = () => fetch(app.origin).then((response) => response.text());
    const html = await page();
    expect(html).toContain("Corner Market");
    expect(html).toContain("Your budget and Box register are read-only here.");
    expect(html).toContain("Bookshop &lt;test&gt;");
    expect(html).toContain("Daybreak Cafe");
    expect(html).toContain("Groceries");
    expect(html).toContain("$23.45");
    expect(html).toMatch(/coming from|cover it|readjust|reallocat|move money/i);

    const cardPath = (content: string, label: string) =>
      content.split("</li>").find((card) => card.includes(label))?.match(/action="(\/budget\/[\w-]+)"/)?.[1];
    const replyPath = cardPath(html, "Uncategorized");
    const acknowledgePath = cardPath(html, "Recent purchase");
    expect(replyPath).toBeDefined();
    expect(acknowledgePath).toBeDefined();
    const reply = (path: string | undefined, body: Record<string, string>, origin = app.origin) =>
      fetch(app.origin + path, { method: "POST", headers: { Origin: origin },
        body: new URLSearchParams(body), redirect: "manual" });
    expect((await reply(replyPath, { action: "acknowledge" }, "https://elsewhere.example")).status).toBe(403);
    expect((await reply(replyPath, { action: "answer" })).status).toBe(400);
    expect((await reply(replyPath, {
      action: "answer", rationale: "For <book club>", category: "Books",
    })).status).toBe(303);
    expect((await reply(acknowledgePath, { action: "acknowledge" })).status).toBe(303);
    expect((await reply(replyPath, { action: "answer", rationale: "overwrite" })).status).toBe(303);
    expect(JSON.parse(await Bun.file(path).text())).toEqual(register);

    await app.close();
    app = startServer(config);
    expect(await (await wake()).json()).toEqual({ created: 0 });
    const saved = await page();
    expect(saved).toContain("For &lt;book club&gt;");
    expect(saved).toContain("Books");
    expect(saved).toContain("Acknowledged");
    expect(saved).not.toContain("overwrite");

    register = { accounts: [], budget: { ...budget, categories: [{ ...budget.categories[0], availableMinor: 0 }] } };
    await writeFile(path, JSON.stringify(register));
    expect(await (await wake()).json()).toEqual({ created: 0 });
    expect(await page()).toContain("No longer flagged in the latest budget check");

    register = { accounts: [] };
    await writeFile(path, JSON.stringify(register));
    expect(await (await wake()).json()).toEqual({ created: 0 });
    const expired = await page();
    expect(expired).toContain("Expired");
    expect(expired).toContain("For &lt;book club&gt;");
    expect(expired).not.toContain('action="/budget/');
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("the bundled register includes a repeatable budget demo", async () => {
  const result = Bun.spawn([process.execPath, "--no-env-file", "run", "snapshot"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { PATH: process.env.PATH, APP_MODE: "local" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const output = await new Response(result.stdout).text();
  expect(await result.exited).toBe(0);
  expect(output).toContain("2026-11");
  for (const kind of ["purchase", "uncategorized", "stale", "overbudget"]) expect(output).toContain(kind);
});


test.each(["claude", "codex"] as const)("chat passes the configured budget to the %s CLI", async (provider) => {
  const directory = await mkdtemp(join(tmpdir(), "julius-chat-test-"));
  try {
    const registerPath = join(directory, "budget-register.json");
    await writeFile(registerPath, JSON.stringify({ accounts: [], budget }));
    const binary = join(directory, provider);
    await writeFile(binary, [
      "#!/bin/sh",
      'for argument do if [ "$argument" = mcp ]; then echo "[]"; exit 0; fi; done',
      "/bin/cat budget.json",
      "exit 7",
      "",
    ].join("\n"));
    await chmod(binary, 0o700);

    const child = Bun.spawn([process.execPath, "--no-env-file", "run", "chat", provider], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { PATH: directory + ":" + process.env.PATH, APP_MODE: "local", REGISTER_PATH: registerPath },
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = await new Response(child.stdout).text();
    expect(await child.exited).toBe(7);
    expect(JSON.parse(output)).toMatchObject({
      month: "2026-11",
      categories: [{ name: "Groceries", availableMinor: -2345 }],
    });
    expect(output).toContain("Corner Market");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an invalid snapshot leaves open prompts intact, and rollover expires November prompts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-budget-rollover-"));
  const path = join(directory, "accounts.json");
  let today = "2026-11-25";
  const config = { ...readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite"), REGISTER_PATH: path }),
    today: () => today };
  await writeFile(path, JSON.stringify({ accounts: [], budget }));
  const app = startServer(config);
  try {
    const wake = () => fetch(app.origin + "/wake", {
      method: "POST", headers: { "X-Wake-Token": config.wakeToken },
    });
    const page = () => fetch(app.origin).then((response) => response.text());
    expect((await wake()).status).toBe(200);
    const original = await page();
    const open = /<li id="check-in-[^"]+" class="ticket/g;
    expect(original.match(open)).toHaveLength(4);

    await writeFile(path, JSON.stringify({ accounts: [], budget: null }));
    expect((await wake()).status).toBe(503);
    expect(await page()).toBe(original);

    await writeFile(path, JSON.stringify({ accounts: [], budget }));
    today = "2026-11-28";
    expect(await (await wake()).json()).toEqual({ created: 1, reachout: "simulated" });
    const later = await page();
    expect(later).toContain("still sitting here after 3 days");
    expect(later).toContain("No longer flagged in the latest budget check");
    expect(later.match(open)).toHaveLength(3);

    today = "2026-12-01";
    expect(await (await wake()).json()).toEqual({ created: 0 });
    expect(await page()).not.toContain('action="/budget/');
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

