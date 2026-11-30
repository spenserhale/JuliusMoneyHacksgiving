import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyHandoff } from "../src/setup-apply";
import { handoffCommand, parseHandoff } from "../src/setup-handoff";
import { wizardPage, wizardSource } from "../src/setup-page";
import { serveWizard } from "../src/setup-server";
import { setupCommand, type SetupOptions } from "../src/setup";

const example = '{"v":1,"target":"local","decision":"off","ollama":"off","telegramToken":"123456:abc"}';

test("a handoff is one stdin object and a bad secret never becomes a command", () => {
  const handoff = parseHandoff('{"v":1,"target":"local","decision":"ollama-cloud","ollama":"cloud","ollamaKey":"sk-test"}');
  expect(handoff.ollamaKey).toBe("sk-test");
  expect(handoffCommand(handoff).startsWith(" bun run demo:setup apply <<'JULIUS'\n")).toBe(true);
  expect(() => parseHandoff('{"v":2,"target":"local","decision":"off","ollama":"off"}')).toThrow("version");
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"ollama-local","ollama":"off","sprite":"julius-demo","boxFileId":"1","publicUrl":true}')).toThrow("local Ollama");
  expect(() => handoffCommand({ ...handoff, ollamaKey: "bad key" })).toThrow("ollamaKey");
});

test("the example handoff defaults both booleans and the command ends at the marker", () => {
  const handoff = parseHandoff(example);
  expect(handoff).toEqual({
    v: 1,
    target: "local",
    decision: "off",
    ollama: "off",
    telegramToken: "123456:abc",
    publicUrl: false,
    replaceWebhook: false,
  });
  expect(handoffCommand(handoff).endsWith("\nJULIUS")).toBe(true);
  expect(handoffCommand(handoff)).toBe(
    " bun run demo:setup apply <<'JULIUS'\n" +
    '{"v":1,"target":"local","decision":"off","ollama":"off","telegramToken":"123456:abc"}\n' +
    "JULIUS",
  );
});

test("a block wrapped in the heredoc parses back to the same handoff", () => {
  const handoff = parseHandoff(example);
  expect(parseHandoff(handoffCommand(handoff))).toEqual(handoff);
});

test("an unknown key throws", () => {
  expect(() => parseHandoff('{"v":1,"target":"local","decision":"off","ollama":"off","extra":true}')).toThrow("extra");
});

test("a secret with a newline or quote never becomes a command", () => {
  const handoff = parseHandoff(example);
  expect(() => handoffCommand({ ...handoff, ollamaKey: "bad\nkey" })).toThrow("ollamaKey");
  expect(() => handoffCommand({ ...handoff, telegramToken: 'bad"token' })).toThrow("telegramToken");
  expect(() => parseHandoff('{"v":1,"target":"local","decision":"off","ollama":"off","ollamaKey":"bad\\nkey"}')).toThrow("ollamaKey");
});

test("empty optional strings and false booleans stay out of the command", () => {
  const handoff = parseHandoff('{"v":1,"target":"local","decision":"off","ollama":"off","telegramToken":"","ollamaModel":""}');
  const command = handoffCommand({ ...handoff, typesafeKey: "" });
  expect(command).not.toContain("telegramToken");
  expect(command).not.toContain("ollamaModel");
  expect(command).not.toContain("typesafeKey");
  expect(command).not.toContain("publicUrl");
  expect(command).not.toContain("replaceWebhook");
});

test("a sprite needs a name and a numeric file id", () => {
  const handoff = parseHandoff('{"v":1,"target":"sprite","decision":"typesafe","ollama":"cloud","sprite":"julius-demo","boxFileId":"42","publicUrl":true,"replaceWebhook":true}');
  expect(handoff.sprite).toBe("julius-demo");
  expect(handoff.boxFileId).toBe("42");
  expect(handoffCommand(handoff)).toContain('"publicUrl":true');
  expect(handoffCommand(handoff)).toContain('"replaceWebhook":true');
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"off","ollama":"off"}')).toThrow("sprite");
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"off","ollama":"off","sprite":"No_Caps","boxFileId":"1"}')).toThrow("sprite");
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"off","ollama":"off","sprite":"julius-demo","boxFileId":"n"}')).toThrow("boxFileId");
  expect(parseHandoff(handoffCommand(handoff))).toEqual(handoff);
});

test("the setup page links to each key and keeps values in memory", () => {
  const html = wizardPage();
  expect(html).toContain("https://ollama.com/settings/keys");
  expect(html).toContain("https://console.typesafe.ai/keys");
  const visible = html.replace(/<!--[\s\S]*?-->/g, "");
  expect(visible).not.toContain("BotFather");
  expect(visible).not.toContain('data-step="telegram"');
  expect(html).toContain("https://t.me/BotFather");
  const script = wizardSource(html);
  const steps = new Function(`${script}; return steps;`)();
  expect(steps()).not.toContain("telegram");
  expect(html).toContain("https://fly.io/dashboard");
  expect(html).toContain('name="target" value="sprite" checked');
  expect(html).toContain("Fly.io allows him to be persistent and wakes when you chat or he receives new information.");
  expect(html).not.toContain("sleeps until Telegram");
  expect(html).toContain('let target = "sprite"');
  expect(html).not.toContain("A Sprite cannot use a model on this computer.");
  expect(html).toContain('id="decision-local-choice" class="choice" hidden');
  expect(script).toContain('byId("decision-local-choice").hidden = target === "sprite"');
  expect(html).not.toContain("localStorage");
  expect(html).not.toContain("sessionStorage");
  // The heartbeat prompt shows the Worker's own request. The page itself sends none.
  expect(html.replace(/const heartbeatTemplate = .*/, "")).not.toContain("POST");
  expect(html).toContain('<julius-face id="julius" expression="skeptical" idle decorative>');
  expect(html).toContain("minmax(6.5rem, 30%)");
  expect(script).toContain("const FACE_IN = 90;");
  expect(script).toContain("const FACE_OUT = 260;");
});

test("the face waits out a hover and does not restart a move", () => {
  const script = wizardSource(wizardPage());
  const planFace = new Function(`${script}; return planFace;`)() as (
    state: { pointers: number; expression: string; transitioning: boolean; due: number },
    now: number,
  ) => { action: string; expression: string };
  const stern = { pointers: 0, expression: "skeptical", transitioning: false, due: 0 };
  expect(planFace({ ...stern, pointers: 1, due: 200 }, 100).action).toBe("wait");
  expect(planFace({ ...stern, pointers: 1 }, 100)).toEqual({ action: "set", expression: "thinking" });
  expect(planFace({ pointers: 1, expression: "thinking", transitioning: true, due: 0 }, 100).action).toBe("none");
  expect(planFace({ pointers: 0, expression: "thinking", transitioning: true, due: 0 }, 100)).toEqual({ action: "hold", expression: "thinking" });
  expect(planFace({ pointers: 0, expression: "thinking", transitioning: false, due: 0 }, 100)).toEqual({ action: "set", expression: "skeptical" });
  expect(planFace({ pointers: 1, expression: "thinking", transitioning: false, due: 0 }, 100).action).toBe("none");
});

test("the page command matches the handoff codec", () => {
  const html = wizardPage();
  const script = wizardSource(html);
  const command = new Function(`${script}; return command;`)();
  const local = { v: 1 as const, target: "local" as const, decision: "off" as const, ollama: "off" as const, telegramToken: "123456:abc", publicUrl: false, replaceWebhook: false };
  expect(command(local)).toBe(handoffCommand(local));
  const sprite = { v: 1 as const, target: "sprite" as const, decision: "ollama-cloud" as const, ollama: "cloud" as const, telegramToken: "123456:abc", ollamaKey: "sk-test", sprite: "julius-demo", boxFileId: "42", publicUrl: true, replaceWebhook: false };
  expect(command(sprite)).toBe(handoffCommand(sprite));
});

test("the loopback wizard serves the page and hides secrets", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-wizard-"));
  const secret = "super-secret-token";
  const server = await serveWizard({
    directory,
    env: { TELEGRAM_BOT_TOKEN: secret, OLLAMA_API_KEY: secret, TYPESAFE_API_KEY: secret, BOX_FILE_ID: "99" },
    run: async () => ({ code: 1, stdout: "" }),
    fetch: async () => { throw new Error("offline"); },
  });
  try {
    const page = await fetch(server.url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("https://ollama.com/settings/keys");
    const context = await fetch(server.url + "/context?leak=" + secret);
    expect(context.status).toBe(200);
    const body = await context.text();
    expect(body).not.toContain(secret);
    expect(JSON.parse(body)).toEqual({
      voiceModels: [],
      decisionModels: [],
      spriteSignedIn: false,
      saved: { telegramToken: true, typesafeKey: true, ollamaKey: true, boxFileId: true },
    });
    const posted = await fetch(server.url + "/", { method: "POST", body: secret });
    expect(posted.status).toBe(404);
    expect(await posted.text()).toBe("");
  } finally {
    server.stop();
    await rm(directory, { recursive: true, force: true });
  }
});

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

/** Telegram that pairs the moment the setup link is printed, and a Sprite API that records connector posts. */
function fakeWorld() {
  const commands: string[][] = [];
  const posted: { access_token?: string; auth_header_prefix?: string }[] = [];
  let connections: object[] = [];
  let exists = false;
  let linkCode = "";
  const terminal = { ...quiet, say(line: string) { linkCode = line.match(/start=(\w+)/)?.[1] ?? linkCode; } };
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/systemone")) {
      return Response.json({ answers: { category: { probabilities: { c0: 0.1, c1: 0.1, c2: 0.8 } }, fits: { noul: 0.9 }, invents: { noul: 0.1 } } });
    }
    if (url.endsWith("/api/chat")) return Response.json({ message: { content: "That charge will not sort itself." } });
    if (url.includes("127.0.0.1:11434")) throw new Error("not running");
    if (url === origin) return new Response("", { status: 303, headers: { Location: "/login?next=%2F" } });
    if (url === `${origin}/wake`) return Response.json({ created: 5, reachout: "sent" });
    const method = url.split("/").at(-1);
    if (method === "getMe") return Response.json({ ok: true, result: { username: "julius_test_bot" } });
    if (method === "deleteWebhook") return Response.json({ ok: true, result: true });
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
      const connection = { id: `conn_${connections.length}`, provider: "custom_api" };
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
    setPartners: (next: object[]) => { connections = next; },
  };
}

function options(directory: string, world: ReturnType<typeof fakeWorld>, changes: Partial<SetupOptions> = {}): SetupOptions {
  return {
    env: { TELEGRAM_BOT_TOKEN: token }, directory, flags: {}, pairSeconds: 2,
    terminal: world.terminal, fetch: world.fetch, run: world.run, ...changes,
  };
}

test("a sprite handoff stores gateway urls and not the cloud key", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  world.addPartners();
  const text = JSON.stringify({ v: 1, target: "sprite", decision: "typesafe", ollama: "off", telegramToken: token, typesafeKey: "ts-secret", ollamaKey: "ol-secret", sprite: "julius-demo", boxFileId: "99", publicUrl: true });
  await applyHandoff(text, options(directory, world, { env: {}, flags: {} }));
  const saved = await readFile(join(directory, ".env.sprite"), "utf8");
  expect(saved).toContain("https://api.sprites.dev/v1/gateway/typesafe/conn_ts");
  expect(saved).not.toContain("ol-secret");
  expect(saved).not.toContain("ts-secret");
  expect(world.posted.some((body) => body.access_token === "ol-secret")).toBe(false);
  expect(world.posted.some((body) => body.access_token === "ts-secret")).toBe(false);
}));

test("a sprite handoff creates the missing cloud connectors and stores the voice model", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  world.setPartners([
    { id: "conn_box", provider: "box", access_policy: { name_prefix: "julius" } },
  ]);
  const text = JSON.stringify({
    v: 1, target: "sprite", decision: "typesafe", ollama: "cloud", telegramToken: token,
    typesafeKey: "ts-secret", ollamaKey: "ol-secret", ollamaModel: "mimo-v2.6-flash",
    sprite: "julius-demo", boxFileId: "99", publicUrl: true,
  });
  await applyHandoff(text, options(directory, world, { env: {}, flags: {} }));
  const saved = await readFile(join(directory, ".env.sprite"), "utf8");
  expect(world.posted.some((body) => body.access_token === "ol-secret" && body.auth_header_prefix === "Bearer")).toBe(true);
  expect(world.posted.some((body) => body.access_token === "ts-secret")).toBe(true);
  expect(saved).not.toContain("ol-secret");
  expect(saved).not.toContain("ts-secret");
  expect(saved).toContain("OLLAMA_MODEL=mimo-v2.6-flash");
}));

test("cloud connectors survive the pause to add Box", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  world.setPartners([]);
  const text = JSON.stringify({
    v: 1, target: "sprite", decision: "typesafe", ollama: "cloud", telegramToken: token,
    typesafeKey: "ts-secret", ollamaKey: "ol-secret", ollamaModel: "mimo-v2.6-flash",
    sprite: "julius-demo", boxFileId: "99", publicUrl: true,
  });
  const terminal = {
    interactive: true,
    say(line: string) { world.terminal.say(line); },
    ask: async () => {
      world.setPartners([{ id: "conn_box", provider: "box", access_policy: { name_prefix: "julius" } }]);
      return "";
    },
    secret: async () => "",
  };
  await applyHandoff(text, options(directory, world, { env: {}, flags: {}, terminal }));
  const saved = await readFile(join(directory, ".env.sprite"), "utf8");
  expect(saved).toContain("OLLAMA_MODEL=mimo-v2.6-flash");
  expect(saved).toContain("TYPESAFE_GATEWAY_URL=");
  expect(saved).not.toContain("ol-secret");
  expect(saved).not.toContain("ts-secret");
}));

test("setup commands choose the wizard, stdin, or this terminal", () => {
  expect(() => setupCommand(["apply", "secret"], {}, false)).toThrow(/argument/);
  expect(setupCommand(["local"], {}, true)).toBe("local");
  expect(setupCommand(["sprite"], {}, true)).toBe("sprite");
  expect(setupCommand([], { json: true }, false)).toBe("status");
  expect(setupCommand([], {}, true)).toBe("wizard");
  expect(setupCommand([], { terminal: true }, true)).toBe("ask");
});

test("a local handoff pairs the chat and writes a private env file", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  const text = JSON.stringify({ v: 1, target: "local", decision: "off", ollama: "off", telegramToken: token });
  await applyHandoff(text, options(directory, world, { env: {}, flags: {} }));
  const path = join(directory, ".env");
  expect(await readFile(path, "utf8")).toContain("TELEGRAM_CHAT_ID=4242");
  expect((await stat(path)).mode & 0o777).toBe(0o600);
}));
