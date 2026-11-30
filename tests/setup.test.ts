import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig } from "../src/config";
import { parseEnv, setupLocal, setupSprite, setupStatus, writeEnv, type SetupOptions } from "../src/setup";

const token = "123456:fake-bot-token";
const origin = "https://julius-demo-abc.sprites.app";

async function withDirectory(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "julius-setup-test-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const quiet = { interactive: false, say() {}, ask: async () => "", secret: async () => "" };

/** Telegram that pairs the moment the setup link is printed. */
function fakeWorld({ webhook = false, publicStatus = 303, models }: { webhook?: boolean; publicStatus?: number; models?: object[] } = {}) {
  const commands: string[][] = [];
  const posted: any[] = [];
  const decided: { url: string; model: string }[] = [];
  let connections: object[] = [];
  let exists = false;
  let linkCode = "";
  let hasWebhook = webhook;
  const terminal = { ...quiet, say(line: string) { linkCode = line.match(/start=(\w+)/)?.[1] ?? linkCode; } };
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/systemone")) {
      decided.push({ url, model: JSON.parse(String(init?.body)).model });
      return Response.json({ answers: { category: { probabilities: { c0: 0.1, c1: 0.1, c2: 0.8 } }, fits: { noul: 0.9 }, invents: { noul: 0.1 } } });
    }
    if (url.endsWith("/api/chat")) return Response.json({ message: { content: "That charge will not sort itself." } });
    if (url.includes("127.0.0.1:11434")) {
      if (!models) throw new Error("not running");
      return Response.json({ models });
    }
    if (url === origin) return new Response("", { status: publicStatus, headers: { Location: "/login?next=%2F" } });
    if (url === `${origin}/wake`) return Response.json({ created: 5, reachout: "sent" });
    const method = url.split("/").at(-1);
    if (method === "getMe") return Response.json({ ok: true, result: { username: "julius_test_bot" } });
    if (method === "deleteWebhook") { hasWebhook = false; return Response.json({ ok: true, result: true }); }
    if (hasWebhook) return Response.json({ ok: false, description: "Conflict: webhook is active" }, { status: 409 });
    const { offset } = JSON.parse(String(init?.body));
    return Response.json({ ok: true, result: offset ? [] : [
      { update_id: 6, message: { chat: { id: 666, type: "private" }, text: "/start wrong" } },
      { update_id: 7, message: { chat: { id: 4242, type: "private" }, text: `/start ${linkCode}` } },
    ] });
  }) as typeof globalThis.fetch;
  const run = async (command: string[]) => {
    commands.push(command);
    const line = command.join(" ");
    const reply = (status: number, body: unknown) => ({ code: 0, stdout: `${JSON.stringify(body)}\n${status}` });
    if (line === "sprite api /v1/sprites -- -sS") return { code: 0, stdout: '{"sprites":[]}' };
    if (line.startsWith("sprite create")) { exists = true; return { code: 0, stdout: "" }; }
    if (line.includes("/v1/sprites/")) return exists ? reply(200, { url: origin }) : reply(404, { error: "sprite not found" });
    const data = command.find((part) => part.startsWith("@"));
    if (data) posted.push(JSON.parse(await readFile(data.slice(1), "utf8")));
    if (line.includes("/custom_api")) {
      const connection = { id: "conn_tg", provider: "custom_api" };
      connections = [...connections, connection];
      return reply(201, { connection });
    }
    if (line.includes("connections/conn_")) return reply(200, {});
    if (line.includes("/v1/oauth/connections")) return reply(200, { connections });
    if (line.includes("doctor --json")) {
      return { code: 0, stdout: 'noise\n{"ok":true,"checks":[{"name":"register","status":"ok","detail":"fine"}]}\n' };
    }
    return { code: 0, stdout: "" };
  };
  return {
    commands, posted, decided, terminal, fetch, run,
    addPartners: () => { connections = [...connections,
      { id: "conn_box", provider: "box", access_policy: { name_prefix: "julius" } },
      { id: "conn_ts", provider: "typesafe" }, { id: "conn_ol", provider: "ollama", access_policy: {} }]; },
    setPartners: (next: object[]) => { connections = next; },
  };
}

function options(directory: string, world: ReturnType<typeof fakeWorld>, changes: Partial<SetupOptions> = {}): SetupOptions {
  return {
    env: { TELEGRAM_BOT_TOKEN: token }, directory, flags: {}, pairSeconds: 2,
    terminal: world.terminal, fetch: world.fetch, run: world.run, ...changes,
  };
}

test("environment files keep other lines and stay private", () => withDirectory(async (directory) => {
  const path = join(directory, ".env");
  await writeFile(path, "# mine\nOTHER=kept\nTELEGRAM_CHAT_ID=1\n", { mode: 0o644 });
  await writeEnv(path, { TELEGRAM_CHAT_ID: "2", OLLAMA_MODEL: "gemma4:31b" });
  expect(await readFile(path, "utf8")).toBe("# mine\nOTHER=kept\nTELEGRAM_CHAT_ID=2\nOLLAMA_MODEL=gemma4:31b\n");
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect(parseEnv('A_B="x y"\n#C=1\nexport D=2').get("A_B")).toBe("x y");
  await expect(writeEnv(path, { KEY: "a\nb" })).rejects.toThrow("KEY");
}));

test("local setup pairs the owner who pressed the private link", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  // No local model is running in the fake world, so setup turns Ollama off.
  const { checks } = await setupLocal(options(directory, world, { flags: { ollama: "local" } }));
  expect(Object.fromEntries(checks.map(({ name, status }) => [name, status]))).toEqual({
    register: "ok", telegram: "ok", decision: "off", ollama: "off",
  });
  const saved = parseEnv(await readFile(join(directory, ".env"), "utf8"));
  expect(saved.get("TELEGRAM_CHAT_ID")).toBe("4242");
  expect(saved.get("TELEGRAM_BOT_TOKEN")).toBe(token);
}));

test("local setup never asks for Telegram without a saved bot token", () => withDirectory(async (directory) => {
  const said: string[] = [];
  const secrets: string[] = [];
  const terminal = {
    interactive: true, say(line: string) { said.push(line); }, ask: async () => "off",
    secret: async (question: string) => { secrets.push(question); return ""; },
  };
  const { checks } = await setupLocal(options(directory, fakeWorld(), { env: {}, terminal }));
  expect(Object.fromEntries(checks.map(({ name, status }) => [name, status]))).toEqual({
    register: "ok", telegram: "off", decision: "off", ollama: "off",
  });
  expect(secrets).toEqual([]);
  expect(said.join("\n")).not.toMatch(/telegram|botfather/i);
  expect(await readFile(join(directory, ".env"), "utf8")).not.toContain("TELEGRAM");
}));

test("setup reports a missing secret or an active webhook as a person's step", () => withDirectory(async (directory) => {
  await expect(setupLocal(options(directory, fakeWorld(), { env: {}, flags: { ollama: "cloud" } }))).rejects.toMatchObject({
    needs: [{ id: "OLLAMA_API_KEY" }],
  });
  const world = fakeWorld({ webhook: true });
  await expect(setupLocal(options(directory, world, { flags: { yes: true } }))).rejects.toMatchObject({ needs: [{ id: "telegram-webhook" }] });
  await setupLocal(options(directory, world, { flags: { "replace-webhook": true, ollama: "off" } }));
  expect(parseEnv(await readFile(join(directory, ".env"), "utf8")).get("TELEGRAM_CHAT_ID")).toBe("4242");
}));

const installed = [
  { name: "big:70b", size: 70, capabilities: ["completion"] },
  { name: "small:8b", size: 8, capabilities: ["completion"] },
  { name: "gemma4:31b-cloud", size: 0, capabilities: ["completion"] },
  { name: "clef:cloud", size: 0, capabilities: ["decision", "vision"] },
  { name: "nimble:latest", size: 9, capabilities: ["tools", "decision", "thinking", "completion"] },
];

test("local setup swaps decision providers and keeps the voice separate", () => withDirectory(async (directory) => {
  const path = join(directory, ".env");
  const world = fakeWorld({ models: installed });
  const keys = { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: "4242", TYPESAFE_API_KEY: "ts-key", OLLAMA_API_KEY: "ol-key" };
  const setup = async (flags: SetupOptions["flags"] = {}, only?: Record<string, string>) => {
    const saved = Object.fromEntries(parseEnv(await readFile(path, "utf8").catch(() => "")));
    const { checks } = await setupLocal(options(directory, world, { env: { ...(only ?? keys), ...saved }, flags }));
    const now = parseEnv(await readFile(path, "utf8"));
    expect(checks.find(({ name }) => name === "decision")!.status).toBe(now.get("DECISION_PROVIDER") === "off" ? "off" : "ok");
    return ["DECISION_PROVIDER", "DECISION_MODEL", "OLLAMA_MODE", "OLLAMA_MODEL"].map((name) => now.get(name));
  };
  // An installed decision model is the default. It never becomes the voice, and cloud models count as neither.
  expect(await setup({}, { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: "4242" })).toEqual(["ollama-local", "nimble:latest", "local", "small:8b"]);
  expect(await setup({ decision: "ollama-cloud" })).toEqual(["ollama-cloud", "clef", "local", "small:8b"]);
  expect(world.decided.at(-1)).toEqual({ url: "https://ollama.com/v1/systemone", model: "clef" });
  // A model saved for one provider does not follow to the next.
  expect(await setup({ decision: "typesafe" })).toEqual(["typesafe", "jev-latest", "local", "small:8b"]);
  expect(world.decided.at(-1)).toEqual({ url: "https://api.typesafe.ai/v1/systemone", model: "jev-latest" });
  expect((await setup({ "decision-model": "jev-preview" }))[1]).toBe("jev-preview");
  expect((await setup())[1]).toBe("jev-preview");
  expect((await setup({ decision: "off" }))[0]).toBe("off");
  expect((await setup())[0]).toBe("off");
  await expect(setup({ decision: "jev" })).rejects.toThrow("ollama-cloud");
}));

test("choosing a decision provider without its key is a person's step", () => withDirectory(async (directory) => {
  const needs = (flags: SetupOptions["flags"]) => setupLocal(options(directory, fakeWorld(), { flags })).catch((error) => error.needs?.map(({ id }: { id: string }) => id));
  expect(await needs({ decision: "typesafe" })).toEqual(["TYPESAFE_API_KEY"]);
  expect(await needs({ decision: "ollama-cloud", ollama: "cloud" })).toEqual(["OLLAMA_API_KEY"]);
  // Going without a local model is not saved as a choice, so pulling one later turns decisions on.
  const { checks } = await setupLocal(options(directory, fakeWorld(), { flags: { ollama: "off" } }));
  expect(checks.find(({ name }) => name === "decision")!.status).toBe("off");
  expect(parseEnv(await readFile(join(directory, ".env"), "utf8")).has("DECISION_PROVIDER")).toBeFalse();
}));

test("a person is asked who decides, with the saved choice as the default", () => withDirectory(async (directory) => {
  const asked: [string, string | undefined][] = [];
  const answers: Record<string, string> = {};
  const world = fakeWorld({ models: installed });
  const terminal = {
    ...world.terminal, interactive: true,
    ask: async (question: string, fallback?: string) => { asked.push([question, fallback]); return answers[question] ?? fallback ?? ""; },
  };
  const env: Record<string, string> = { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: "4242" };
  const who = "Use typesafe, ollama-cloud, ollama-local, or off?";
  const setup = async () => {
    asked.length = 0;
    await setupLocal(options(directory, world, { env, terminal }));
    return parseEnv(await readFile(join(directory, ".env"), "utf8"));
  };
  const first = await setup();
  expect(first.get("DECISION_PROVIDER")).toBe("off");
  expect(first.has("DECISION_MODEL")).toBeFalse();
  expect(asked[0]).toEqual([who, "typesafe"]);

  Object.assign(env, { DECISION_PROVIDER: "ollama-local", DECISION_MODEL: "tev1" });
  expect((await setup()).get("DECISION_MODEL")).toBe("tev1");
  // Enter at the key prompt skips TypeSafe instead of saving a provider that cannot answer.
  answers[who] = "typesafe";
  expect((await setup()).get("DECISION_PROVIDER")).toBe("off");
}));

test("a Sprite can decide with Ollama Cloud alone", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  world.addPartners();
  const env = { BOX_FILE_ID: "123456" };
  const setup = (flags: SetupOptions["flags"]) =>
    setupSprite(options(directory, world, { env, flags: { yes: true, "allow-public-url": true, ...flags } }));
  await setup({ decision: "ollama-cloud" });
  const saved = parseEnv(await readFile(join(directory, ".env.sprite"), "utf8"));
  expect([saved.get("DECISION_PROVIDER"), saved.get("DECISION_MODEL")]).toEqual(["ollama-cloud", "clef"]);
  // The Sprite is not given a connector it does not use.
  expect(saved.has("TYPESAFE_GATEWAY_URL")).toBeFalse();
  expect(world.commands.filter((command) => command.includes("PUT")).map((command) => command[2])).toEqual(["/v1/oauth/connections/conn_ol"]);

  await setup({ decision: "typesafe" });
  const switched = parseEnv(await readFile(join(directory, ".env.sprite"), "utf8"));
  expect([switched.get("DECISION_PROVIDER"), switched.get("DECISION_MODEL")]).toEqual(["typesafe", "jev-latest"]);
  expect(switched.get("TYPESAFE_GATEWAY_URL")).toBe("https://api.sprites.dev/v1/gateway/typesafe/conn_ts");
  await expect(setup({ decision: "ollama-local" })).rejects.toThrow("cannot reach a local Ollama");
}));

test("a custom TypeSafe connector is the recommended Sprite decision provider", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  world.setPartners([
    { id: "conn_box", provider: "box", access_policy: { name_prefix: "julius" } },
    {
      id: "conn_ts", provider: "custom_api", provider_account_name: "typesafe-julius-demo",
      provider_info: { base_api_url: "https://api.typesafe.ai" },
    },
    { id: "conn_ol", provider: "ollama", access_policy: {} },
  ]);
  await setupSprite(options(directory, world, {
    env: { BOX_FILE_ID: "123456" },
    flags: { yes: true, "allow-public-url": true },
  }));
  const saved = parseEnv(await readFile(join(directory, ".env.sprite"), "utf8"));
  expect([saved.get("DECISION_PROVIDER"), saved.get("DECISION_MODEL")]).toEqual(["typesafe", "jev-latest"]);
  expect(saved.get("TYPESAFE_GATEWAY_URL")).toBe("https://api.sprites.dev/v1/gateway/custom_api/conn_ts");
  expect(saved.get("OLLAMA_MODEL")).toBe("mimo-v2.6-flash");
}));

test("a chosen Sprite decision provider needs its connector even with --yes", () => withDirectory(async (directory) => {
  await expect(setupSprite(options(directory, fakeWorld(), {
    env: { BOX_FILE_ID: "123456" }, flags: { yes: true, decision: "ollama-cloud" },
  }))).rejects.toMatchObject({ needs: [{ id: "connector-box" }, { id: "connector-ollama-cloud" }] });
}));

test("Sprite setup stops for each approval and then finishes from saved progress", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  const env = { BOX_FILE_ID: "123456" };
  await writeEnv(join(directory, ".env.sprite"), {
    TELEGRAM_GATEWAY_URL: "https://api.sprites.dev/v1/gateway/custom_api/conn_old", TELEGRAM_CHAT_ID: "4242",
    TELEGRAM_WEBHOOK_SECRET: "x".repeat(40),
  });
  await expect(setupSprite(options(directory, world, { env }))).rejects.toMatchObject({ needs: [{ id: "create-sprite" }] });
  expect(world.commands.some((command) => command.includes("create"))).toBeFalse();

  await expect(setupSprite(options(directory, world, { env, flags: { yes: true } }))).rejects.toMatchObject({ needs: [{ id: "connector-box" }] });
  const first = parseEnv(await readFile(join(directory, ".env.sprite"), "utf8"));
  expect(first.get("APP_PASSWORD")!.length).toBeGreaterThanOrEqual(12);
  expect(first.get("WEB_PUSH_ENABLED")).toBe("true");
  // An earlier Telegram pairing would replace Web Push.
  for (const key of ["TELEGRAM_GATEWAY_URL", "TELEGRAM_CHAT_ID", "TELEGRAM_WEBHOOK_SECRET"]) expect(first.get(key)).toBe("");
  expect(world.posted).toEqual([]);

  world.addPartners();
  const rest = { env, flags: { yes: true } };
  await expect(setupSprite(options(directory, world, rest))).rejects.toMatchObject({ needs: [{ id: "public-url" }] });
  expect(world.commands.some((command) => command.includes("--url-auth"))).toBeFalse();
  const result = await setupSprite(options(directory, world, { ...rest, flags: { yes: true, "allow-public-url": true } }));
  expect(result.origin).toBe(origin);

  const saved = parseEnv(await readFile(join(directory, ".env.sprite"), "utf8"));
  expect(saved.get("WAKE_TOKEN")).toBe(first.get("WAKE_TOKEN"));
  expect(saved.get("APP_PASSWORD")).toBe(first.get("APP_PASSWORD"));
  const config = readConfig(Object.fromEntries(saved));
  expect([config.appPassword, Boolean(config.webPush), config.telegram]).toEqual([first.get("APP_PASSWORD"), true, undefined]);
  expect(saved.get("OLLAMA_GATEWAY_URL")).toBe("https://api.sprites.dev/v1/gateway/ollama/conn_ol");
  expect(saved.get("DECISION_PROVIDER")).toBe("typesafe");
  expect(saved.has("TELEGRAM_BOT_TOKEN")).toBeFalse();
  const granted = world.commands.filter((command) => command.includes("PUT")).map((command) => command[2]);
  expect(new Set(granted)).toEqual(new Set(["/v1/oauth/connections/conn_ts", "/v1/oauth/connections/conn_ol"]));

  const lines = world.commands.map((command) => command.join(" "));
  expect(lines.map((line) => line.includes("sprite-env services")).lastIndexOf(true)).toBeLessThan(lines.findIndex((line) => line.includes("--url-auth public")));
  expect(lines.some((line) => line.includes("telegram"))).toBeFalse();
  for (const hidden of [saved.get("WAKE_TOKEN")!, saved.get("APP_PASSWORD")!]) {
    expect(lines.some((line) => line.includes(hidden))).toBeFalse();
  }
}));

test("Sprite setup takes a chosen app password and rejects a short one", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  world.addPartners();
  const flags = { yes: true, "allow-public-url": true };
  await expect(setupSprite(options(directory, world, { env: { BOX_FILE_ID: "123456", APP_PASSWORD: "short" }, flags })))
    .rejects.toThrow("at least 12 letters");
  await expect(setupSprite(options(directory, world, { env: { BOX_FILE_ID: "123456", APP_PASSWORD: "has some spaces" }, flags })))
    .rejects.toThrow("no spaces");
  await setupSprite(options(directory, world, { env: { BOX_FILE_ID: "123456", APP_PASSWORD: "a-long-enough-password" }, flags }));
  expect(parseEnv(await readFile(join(directory, ".env.sprite"), "utf8")).get("APP_PASSWORD")).toBe("a-long-enough-password");
}));

test("Sprite setup makes the URL private again if the inbox is reachable", () => withDirectory(async (directory) => {
  const world = fakeWorld({ publicStatus: 200 });
  world.addPartners();
  await expect(setupSprite(options(directory, world, {
    env: { BOX_FILE_ID: "123456" }, flags: { yes: true, "allow-public-url": true },
  }))).rejects.toThrow("Made the URL private again");
  const changes = world.commands.filter((command) => command.includes("--url-auth")).map((command) => command.at(-1));
  expect(changes).toEqual(["public", "sprite"]);
}));

test("status shows what is set without printing a secret", () => withDirectory(async (directory) => {
  await writeEnv(join(directory, ".env.sprite"), { SPRITE_ORIGIN: origin, WAKE_TOKEN: "private-wake-secret" });
  const status = await setupStatus(options(directory, fakeWorld()));
  expect(status.local.required).toEqual({});
  expect(status.sprite).toMatchObject({ signedIn: true, required: { BOX_FILE_ID: "missing" } });
  expect(JSON.stringify(status)).not.toContain(token);
  expect(JSON.stringify(status)).not.toContain("private-wake-secret");
}));
