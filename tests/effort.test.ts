import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderChat } from "../src/chat";
import { readConfig } from "../src/config";
import { effortCookie, effortTiers, pickEffort } from "../src/effort";
import { createVoice } from "../src/ollama";
import { startServer } from "../src/server";

const cloud = { baseURL: "https://ollama.com", apiKey: "cloud-key", model: "mimo-v2.6-flash", timeoutMs: 15_000 };

test("effort runs from the configured model up to two stronger cloud models", () => {
  const tiers = effortTiers(cloud);
  expect(tiers.map(({ label, name }) => [label, name])).toEqual([
    ["Good", "MiMo-V2.6-Flash"],
    ["Better", "DeepSeek V4.1 Flash · Max"],
    ["Best", "Kimi K3.1 Pro · Max"],
  ]);
  expect(tiers[0]?.ollama).toBe(cloud);
  expect(tiers.slice(1).map(({ ollama }) => [ollama.model, ollama.think])).toEqual([
    ["deepseek-v4.1-flash", "max"],
    ["kimi-k3.1-pro", "max"],
  ]);
  for (const { ollama } of tiers.slice(1)) {
    expect(ollama).toMatchObject({ baseURL: cloud.baseURL, apiKey: cloud.apiKey });
    expect(ollama.timeoutMs).toBeGreaterThan(60_000);
  }
  expect(effortTiers({ ...cloud, model: "gemma4:31b" })[0]?.name).toBe("gemma4:31b");
  expect(effortTiers({ baseURL: "https://api.sprites.dev/v1/gateway/ollama/conn_ol", model: "mimo-v2.6-flash", timeoutMs: 1 })).toHaveLength(3);
});

test("a local model has no effort slider, because the stronger models would send the budget to the cloud", () => {
  expect(effortTiers({ baseURL: "http://127.0.0.1:11434", model: "nimble", timeoutMs: 1 })).toEqual([]);
  expect(effortTiers(undefined)).toEqual([]);
});

test("an effort outside the list falls back to the lowest", () => {
  const tiers = effortTiers(cloud);
  expect(["0", "1", "2"].map((value) => pickEffort(tiers, value))).toEqual([0, 1, 2]);
  for (const value of [null, undefined, "", "3", "-1", "1.5", "kimi-k3.1-pro", "toString"]) {
    expect(pickEffort(tiers, value)).toBe(0);
  }
  expect(effortCookie("julius_chat=a; julius_effort=2")).toBe("2");
  expect(effortCookie("not_julius_effort=2")).toBeUndefined();
  expect(effortCookie(null)).toBeUndefined();
});

test("a thinking model gets its level and room to think, and other jobs stay quick", async () => {
  const bodies: { think: unknown; options: { num_predict: number } }[] = [];
  const voice = createVoice({ ...cloud, think: "max" }, async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ message: { content: "That charge will not sort itself.", thinking: "private" } });
  });
  expect(await voice.thread("How much?", "Category Dining: USD 45.00 left.", [])).toBe("That charge will not sort itself.");
  await voice.beat("text");
  expect(bodies[0]).toMatchObject({ think: "max" });
  expect(bodies[0]!.options.num_predict).toBeGreaterThan(5_000);
  expect(bodies[1]).toMatchObject({ think: false, options: { num_predict: 200 } });
});

test("the composer shows the slider at the saved effort, only when there is a choice", () => {
  const page = renderChat({ messages: [], connection: "x", efforts: effortTiers(cloud), effort: 2 });
  expect(page).toContain('name="effort" min="0" max="2" step="1" value="2"');
  expect(page).toContain('aria-valuetext="Best, Kimi K3.1 Pro · Max"');
  expect(page).toContain('data-effort-label>Best<');
  expect(page).not.toContain("cloud-key");
  const escaped = renderChat({ messages: [], connection: "x", efforts: effortTiers({ ...cloud, model: '"><b>x' }) });
  expect(escaped).not.toContain("<b>x");
  expect(escaped).not.toContain('""><');
  expect(renderChat({ messages: [], connection: "x" })).not.toContain('name="effort"');
  expect(renderChat({ messages: [], connection: "x", efforts: effortTiers(cloud), readOnly: true })).not.toContain('name="effort"');
});

test("the chosen effort picks the model that answers", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-effort-"));
  const realFetch = globalThis.fetch;
  const seen: { model: string; think: unknown }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) !== "https://ollama.com/api/chat") return realFetch(url, init);
    const { model, think } = JSON.parse(String(init?.body));
    seen.push({ model, think });
    return model === "kimi-k3.1-pro"
      ? Response.json({ error: "subscription required" }, { status: 402 })
      : Response.json({ message: { content: "Groceries is USD 23.45 over." } });
  }) as typeof fetch;
  const app = startServer(readConfig({
    PORT: "0", STATE_DB: join(directory, "inbox.sqlite"),
    OLLAMA_MODE: "cloud", OLLAMA_MODEL: "mimo-v2.6-flash", OLLAMA_API_KEY: "cloud-key",
  }));
  try {
    const chat = `${app.origin}/chat`;
    const opened = await realFetch(chat);
    const cookie = opened.headers.get("Set-Cookie")!.split(";")[0]!;
    expect(await opened.text()).toContain('name="effort" min="0" max="2" step="1" value="0"');
    const saved = await realFetch(chat, { headers: { Cookie: `${cookie}; julius_effort=1` } });
    expect(await saved.text()).toContain('name="effort" min="0" max="2" step="1" value="1"');

    const send = (fields: Record<string, string>) => realFetch(chat, {
      method: "POST", redirect: "manual",
      headers: { Origin: app.origin, "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
      body: new URLSearchParams({ message: "How is Groceries?", ...fields }),
    });
    for (const fields of [{}, { effort: "0" }, { effort: "1" }, { effort: "2" }, { effort: "gpt" }] as Record<string, string>[]) {
      expect((await send(fields)).status).toBe(303);
    }
    expect(seen).toEqual([
      { model: "mimo-v2.6-flash", think: false },
      { model: "mimo-v2.6-flash", think: false },
      { model: "deepseek-v4.1-flash", think: "max" },
      { model: "kimi-k3.1-pro", think: "max" },
      { model: "mimo-v2.6-flash", think: false },
    ]);
    // A failure names the model that failed, not the configured one.
    const page = await (await realFetch(chat, { headers: { Cookie: cookie } })).text();
    expect(page).toContain("kimi-k3.1-pro needs a paid Ollama plan or more usage credits.");
  } finally {
    globalThis.fetch = realFetch;
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
