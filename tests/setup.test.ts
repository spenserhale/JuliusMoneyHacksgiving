import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
function fakeWorld({ webhook = false, publicStatus = 404 } = {}) {
  const commands: string[][] = [];
  const posted: any[] = [];
  let connections: object[] = [];
  let exists = false;
  let linkCode = "";
  let hasWebhook = webhook;
  const terminal = { ...quiet, say(line: string) { linkCode = line.match(/start=(\w+)/)?.[1] ?? linkCode; } };
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("127.0.0.1:11434")) throw new Error("not running");
    if (url === origin) return new Response("", { status: publicStatus });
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
    commands, posted, terminal, fetch, run,
    addPartners: () => { connections = [...connections,
      { id: "conn_box", provider: "box", access_policy: { name_prefix: "julius" } },
      { id: "conn_ts", provider: "typesafe" }, { id: "conn_ol", provider: "ollama", access_policy: {} }]; },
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
    register: "ok", telegram: "ok", typesafe: "off", ollama: "off",
  });
  const saved = parseEnv(await readFile(join(directory, ".env"), "utf8"));
  expect(saved.get("TELEGRAM_CHAT_ID")).toBe("4242");
  expect(saved.get("TELEGRAM_BOT_TOKEN")).toBe(token);
}));

test("setup reports a missing secret or an active webhook as a person's step", () => withDirectory(async (directory) => {
  await expect(setupLocal(options(directory, fakeWorld(), { env: {} }))).rejects.toMatchObject({
    needs: [{ id: "TELEGRAM_BOT_TOKEN", url: "https://t.me/BotFather" }],
  });
  await expect(setupLocal(options(directory, fakeWorld(), { env: {}, flags: { ollama: "cloud" } }))).rejects.toMatchObject({
    needs: [{ id: "TELEGRAM_BOT_TOKEN" }, { id: "OLLAMA_API_KEY" }],
  });
  const world = fakeWorld({ webhook: true });
  await expect(setupLocal(options(directory, world, { flags: { yes: true } }))).rejects.toMatchObject({ needs: [{ id: "telegram-webhook" }] });
  await setupLocal(options(directory, world, { flags: { "replace-webhook": true, ollama: "off" } }));
  expect(parseEnv(await readFile(join(directory, ".env"), "utf8")).get("TELEGRAM_CHAT_ID")).toBe("4242");
}));

test("Sprite setup stops for each approval and then finishes from saved progress", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  const env = { TELEGRAM_BOT_TOKEN: token, BOX_FILE_ID: "123456" };
  await expect(setupSprite(options(directory, world, { env }))).rejects.toMatchObject({ needs: [{ id: "create-sprite" }] });
  expect(world.commands.some((command) => command.includes("create"))).toBeFalse();

  await expect(setupSprite(options(directory, world, { env, flags: { yes: true } }))).rejects.toMatchObject({ needs: [{ id: "connector-box" }] });
  const first = parseEnv(await readFile(join(directory, ".env.sprite"), "utf8"));
  expect(first.get("TELEGRAM_GATEWAY_URL")).toBe("https://api.sprites.dev/v1/gateway/custom_api/conn_tg");
  expect(world.posted[0]).toMatchObject({
    access_token: token, auth_method: "url_path", auth_url_path_template: "/bot{token}", access_policy: { name_prefix: "julius-demo" },
  });

  world.addPartners();
  // Pairing and the connector are saved, so the bot token is no longer needed.
  const rest = { env: { BOX_FILE_ID: "123456" }, flags: { yes: true } };
  await expect(setupSprite(options(directory, world, rest))).rejects.toMatchObject({ needs: [{ id: "public-url" }] });
  expect(world.commands.some((command) => command.includes("--url-auth"))).toBeFalse();
  const result = await setupSprite(options(directory, world, { ...rest, flags: { yes: true, "allow-public-url": true } }));
  expect(result.origin).toBe(origin);

  const saved = parseEnv(await readFile(join(directory, ".env.sprite"), "utf8"));
  expect(saved.get("WAKE_TOKEN")).toBe(first.get("WAKE_TOKEN"));
  expect(saved.get("TELEGRAM_WEBHOOK_SECRET")).toBe(first.get("TELEGRAM_WEBHOOK_SECRET"));
  expect(saved.get("OLLAMA_GATEWAY_URL")).toBe("https://api.sprites.dev/v1/gateway/ollama/conn_ol");
  expect(saved.has("TELEGRAM_BOT_TOKEN")).toBeFalse();
  const granted = world.commands.filter((command) => command.includes("PUT")).map((command) => command[2]);
  expect(new Set(granted)).toEqual(new Set(["/v1/oauth/connections/conn_ts", "/v1/oauth/connections/conn_ol"]));

  const lines = world.commands.map((command) => command.join(" "));
  expect(lines.map((line) => line.includes("sprite-env services")).lastIndexOf(true)).toBeLessThan(lines.findIndex((line) => line.includes("--url-auth public")));
  expect(lines.findIndex((line) => line.includes("--url-auth public"))).toBeLessThan(lines.findIndex((line) => line.includes("telegram-webhook")));
  for (const hidden of [token, saved.get("WAKE_TOKEN")!, saved.get("TELEGRAM_WEBHOOK_SECRET")!]) {
    expect(lines.some((line) => line.includes(hidden))).toBeFalse();
  }
}));

test("Sprite setup makes the URL private again if the inbox is reachable", () => withDirectory(async (directory) => {
  const world = fakeWorld({ publicStatus: 200 });
  world.addPartners();
  await expect(setupSprite(options(directory, world, {
    env: { TELEGRAM_BOT_TOKEN: token, BOX_FILE_ID: "123456" }, flags: { yes: true, "allow-public-url": true },
  }))).rejects.toThrow("Made the URL private again");
  const changes = world.commands.filter((command) => command.includes("--url-auth")).map((command) => command.at(-1));
  expect(changes).toEqual(["public", "sprite"]);
  expect(world.commands.some((command) => command.join(" ").includes("telegram-webhook"))).toBeFalse();
}));

test("status shows what is set without printing a secret", () => withDirectory(async (directory) => {
  await writeEnv(join(directory, ".env.sprite"), { SPRITE_ORIGIN: origin, WAKE_TOKEN: "private-wake-secret" });
  const status = await setupStatus(options(directory, fakeWorld()));
  expect(status.local.required).toEqual({ TELEGRAM_BOT_TOKEN: "set" });
  expect(status.sprite).toMatchObject({ signedIn: true, required: { BOX_FILE_ID: "missing" } });
  expect(JSON.stringify(status)).not.toContain(token);
  expect(JSON.stringify(status)).not.toContain("private-wake-secret");
}));
