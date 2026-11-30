import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { readConfig, telegramBaseURL } from "./config";
import { decisionDetails, decisionProviders, type DecisionProvider } from "./decision";
import { runDoctor, type Check } from "./doctor";
import { ProviderError } from "./http";
import { applyHandoff } from "./setup-apply";
import { cloudConnector } from "./setup-connectors";
import { serveWizard } from "./setup-server";
import { createTelegram } from "./telegram";

type Env = Record<string, string | undefined>;

/** A step only a person can do. Agents get it as data instead of a prompt. */
export interface Need {
  id: string;
  action: string;
  url?: string;
}

class NeedsPerson extends Error {
  constructor(readonly needs: Need[]) {
    super(needs.map(({ action, url }) => url ? `${action} ${url}` : action).join("\n"));
  }
}

export interface Terminal {
  interactive: boolean;
  say(line: string): void;
  ask(question: string, fallback?: string): Promise<string>;
  secret(question: string): Promise<string>;
}

export interface SetupOptions {
  env: Env;
  directory: string;
  terminal: Terminal;
  flags: {
    sprite?: string;
    ollama?: string;
    model?: string;
    decision?: string;
    "decision-model"?: string;
    yes?: boolean;
    "allow-public-url"?: boolean;
    "replace-webhook"?: boolean;
  };
  /** Wizard only. Create missing Ollama and TypeSafe connectors from env keys. */
  connectorsFromKeys?: boolean;
  run?: (command: string[]) => Promise<{ code: number; stdout: string }>;
  fetch?: typeof globalThis.fetch;
  pairSeconds?: number;
}

const botFather = "https://t.me/BotFather";
const typesafeKeys = "https://console.typesafe.ai/keys";
const ollamaKeys = "https://ollama.com/settings/keys";
const connectors = "https://fly.io/dashboard";
const appDirectory = "/home/sprite/julius";
const service = "julius-renewals";
const cloudModel = "deepseek-v4.1-flash";

function randomSecret(): string {
  return randomBytes(32).toString("base64url");
}

async function runCommand(command: string[]): Promise<{ code: number; stdout: string }> {
  const child = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const [stdout, code] = await Promise.all([Bun.readableStreamToText(child.stdout), child.exited]);
  return { code, stdout };
}

export function parseEnv(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z\d_]*)\s*=\s*(.*?)\s*$/);
    if (match) values.set(match[1]!, match[2]!.replace(/^(["'])(.*)\1$/, "$2"));
  }
  return values;
}

/** Updates named keys and leaves every other line alone. The file stays private to its owner. */
export async function writeEnv(path: string, updates: Record<string, string>): Promise<void> {
  const current = await readFile(path, "utf8").catch(() => "");
  const pending = new Map(Object.entries(updates));
  for (const [key, value] of pending) {
    if (!/^[\w:/.@+=~-]*$/.test(value)) throw new Error(`${key} has a character that does not belong in an environment file.`);
  }
  const lines = current.split("\n").map((line) => {
    const key = line.match(/^\s*(?:export\s+)?([A-Z][A-Z\d_]*)\s*=/)?.[1];
    if (key === undefined || !pending.has(key)) return line;
    const value = pending.get(key)!;
    pending.delete(key);
    return `${key}=${value}`;
  });
  while (lines.at(-1) === "") lines.pop();
  const added = [...pending].map(([key, value]) => `${key}=${value}`);
  await writeFile(path, [...lines, ...added, ""].join("\n"), { mode: 0o600 });
  await chmod(path, 0o600);
}

function setupContext({ env, terminal, flags, fetch = globalThis.fetch, pairSeconds = 180 }: SetupOptions) {
  const confirm = async (question: string) => {
    if (flags.yes) return true;
    if (!terminal.interactive) return false;
    return /^y(es)?$/i.test(await terminal.ask(`${question} (y/N)`));
  };

  /** Reads a secret from the environment or a hidden prompt, never from an argument. */
  async function secret(name: string, label: string, need: Need): Promise<string> {
    const existing = env[name]?.trim();
    if (existing) return existing;
    if (terminal.interactive) return (await terminal.secret(`${label}:`)).trim();
    throw new NeedsPerson([need]);
  }

  async function pairTelegram(token: string): Promise<{ chatId: string; username: string }> {
    const telegram = createTelegram(telegramBaseURL(token), fetch);
    const { username } = await telegram.getMe().catch((error: unknown) => {
      if (error instanceof ProviderError && (error.status === 401 || error.status === 404)) {
        throw new Error("Telegram rejected the bot token. Copy it again from BotFather.");
      }
      throw error;
    });
    const known = env.TELEGRAM_CHAT_ID?.trim();
    if (known) return { chatId: known, username };

    const code = randomBytes(6).toString("hex");
    const link = `https://t.me/${username}?start=${code}`;
    terminal.say(`Open this link on the phone or computer Julius should message, then press Start:\n  ${link}`);
    const deadline = Date.now() + pairSeconds * 1000;
    let offset = 0;
    while (Date.now() < deadline) {
      let updates;
      try {
        updates = await telegram.getUpdates(offset, 10);
      } catch (error) {
        if (!(error instanceof ProviderError) || error.status !== 409) throw error;
        // Removing a webhook disconnects whatever app registered it.
        const replace = flags["replace-webhook"]
          || (terminal.interactive && !flags.yes && await confirm(`@${username} already has a webhook. Disconnect whatever uses it?`));
        if (!replace) {
          throw new NeedsPerson([{
            id: "telegram-webhook",
            action: `@${username} already has a webhook. Create a separate bot, or rerun with --replace-webhook to disconnect the current app.`,
            url: botFather,
          }]);
        }
        await telegram.deleteWebhook();
        continue;
      }
      for (const { update_id, message } of updates) {
        offset = update_id + 1;
        if (message?.chat.type === "private" && message.text === `/start ${code}`) {
          await telegram.getUpdates(offset, 0);
          terminal.say(`Paired with @${username}.`);
          return { chatId: String(message.chat.id), username };
        }
      }
    }
    throw new NeedsPerson([{
      id: "telegram-pair",
      action: "Run setup again and press Start in Telegram before the link expires.",
    }]);
  }

  return { confirm, secret, pairTelegram };
}

const telegramNeed: Need = {
  id: "TELEGRAM_BOT_TOKEN",
  action: "Create a bot with BotFather (/newbot) and put its token in .env as TELEGRAM_BOT_TOKEN.",
  url: botFather,
};

/** Installed models that can do a job. Cloud models are left out because they send the budget away. */
async function localModels(fetch: typeof globalThis.fetch): Promise<{ voice: string[]; decision: string[] }> {
  try {
    const response = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(2_000) });
    const { models } = await response.json() as { models: { name: string; size: number; capabilities?: string[] }[] };
    // Smallest first. One short sentence does not need a large model.
    const installed = models.filter(({ name }) => !/[:-]cloud$/.test(name)).sort((left, right) => left.size - right.size);
    const decides = ({ capabilities }: typeof installed[number]) => capabilities?.includes("decision") ?? false;
    return {
      voice: installed.filter((model) => !decides(model) && (model.capabilities?.includes("completion") ?? true)).map(({ name }) => name),
      decision: installed.filter(decides).map(({ name }) => name),
    };
  } catch {
    return { voice: [], decision: [] };
  }
}

/** Reads a decision choice from a flag, a saved value, or an answer. */
function decisionChoice(value: string): DecisionProvider | "off" {
  const choice = [...decisionProviders, "off" as const].find((name) => name === value);
  if (!choice) throw new Error(`Use ${decisionProviders.join(", ")}, or off for decisions.`);
  return choice;
}

/** Keeps a saved model only while its provider stays the same. */
function decisionModel(flags: SetupOptions["flags"], provider: DecisionProvider, saved: { provider?: string; model?: string }): string {
  return flags["decision-model"] ?? ((saved.provider === provider && saved.model) || decisionDetails[provider].model);
}

/** Sets up Telegram, a decision model, and Ollama for a run on this computer. */
export async function setupLocal(options: SetupOptions): Promise<{ checks: Check[] }> {
  const { env, directory, terminal, flags, fetch = globalThis.fetch } = options;
  const { secret, pairTelegram } = setupContext(options);
  const updates: Record<string, string> = {};
  const path = join(directory, ".env");
  const save = () => writeEnv(path, updates);
  const ollamaNeed: Need = {
    id: "OLLAMA_API_KEY", action: "Create an Ollama Cloud API key and put it in .env as OLLAMA_API_KEY.", url: ollamaKeys,
  };
  const typesafeNeed: Need = {
    id: "TYPESAFE_API_KEY", action: "Create a TypeSafe API key and put it in .env as TYPESAFE_API_KEY.", url: typesafeKeys,
  };
  const ollamaKey = async () => {
    updates.OLLAMA_API_KEY ??= await secret("OLLAMA_API_KEY", `API key from ${ollamaKeys}`, ollamaNeed);
  };
  if (!terminal.interactive) {
    // Ask for every secret at once, so a person is interrupted once.
    const decides = flags.decision ?? env.DECISION_PROVIDER?.trim();
    const wantsCloud = (flags.ollama ?? env.OLLAMA_MODE?.trim()) === "cloud" || decides === "ollama-cloud";
    const needs = [
      ...(env.TELEGRAM_BOT_TOKEN?.trim() ? [] : [telegramNeed]),
      ...(decides === "typesafe" && !env.TYPESAFE_API_KEY?.trim() ? [typesafeNeed] : []),
      ...(wantsCloud && !env.OLLAMA_API_KEY?.trim() ? [ollamaNeed] : []),
    ];
    if (needs.length) throw new NeedsPerson(needs);
  }

  terminal.say("\n1. Telegram\nTelegram is how Julius reaches you.");
  if (terminal.interactive && !env.TELEGRAM_BOT_TOKEN) {
    terminal.say(`Create a bot with BotFather (/newbot): ${botFather}`);
  }
  updates.TELEGRAM_BOT_TOKEN = await secret("TELEGRAM_BOT_TOKEN", "Bot token", telegramNeed);
  updates.TELEGRAM_CHAT_ID = (await pairTelegram(updates.TELEGRAM_BOT_TOKEN)).chatId;
  await save();

  const models = await localModels(fetch);
  terminal.say("\n2. Decisions\nA decision model picks the category for an uncategorized purchase. Jev on TypeSafe is recommended. Clef on Ollama Cloud is the alternative.");
  terminal.say("Below 70% confidence, the speaking model names one category and shows no percentage.");
  terminal.say("  typesafe      Jev, hosted by TypeSafe AI\n  ollama-cloud  Clef on Ollama Cloud. Needs a paid plan or credits.\n  ollama-local  An open model on this computer, such as Nimble");
  const likely = env.TYPESAFE_API_KEY?.trim() ? "typesafe" : models.decision.length ? "ollama-local" : undefined;
  const saved = { provider: env.DECISION_PROVIDER?.trim() || undefined, model: env.DECISION_MODEL?.trim() };
  const wanted = flags.decision ?? (terminal.interactive
    ? await terminal.ask("Use typesafe, ollama-cloud, ollama-local, or off?", saved.provider ?? "typesafe") : saved.provider);
  let decides = decisionChoice(wanted ?? likely ?? "off");
  if (decides === "typesafe") {
    const key = env.TYPESAFE_API_KEY?.trim()
      || (terminal.interactive ? (await terminal.secret(`API key from ${typesafeKeys} (Enter to skip):`)).trim() : "");
    if (key) updates.TYPESAFE_API_KEY = key;
    else decides = "off";
  }
  if (decides === "ollama-cloud") await ollamaKey();
  if (decides === "ollama-local" && !models.decision.length && !flags["decision-model"]) {
    terminal.say("No local decision model found. Run `ollama pull nimble`, then rerun setup. Going without decisions.");
    decides = "off";
  }
  // An unanswered choice stays open, so adding a key or a model later turns decisions on.
  if (wanted !== undefined || decides !== "off") updates.DECISION_PROVIDER = decides;
  if (decides !== "off") {
    const installed = decides === "ollama-local" && saved.provider !== decides ? models.decision[0] : undefined;
    const suggested = flags["decision-model"] ?? installed ?? decisionModel(flags, decides, saved);
    if (decides === "ollama-local" && terminal.interactive) terminal.say(`Installed: ${models.decision.join(", ") || "none"}`);
    updates.DECISION_MODEL = terminal.interactive && !flags["decision-model"] && decides !== "typesafe"
      ? await terminal.ask("Decision model", suggested) : suggested;
  }
  await save();

  terminal.say("\n3. Ollama\nOllama writes Julius's spoken line. Local keeps the budget on this computer.");
  let mode = flags.ollama ?? env.OLLAMA_MODE?.trim()
    ?? (terminal.interactive ? await terminal.ask("Use local, cloud, or off?", models.voice.length ? "local" : "off") : models.voice.length ? "local" : "off");
  if (!["local", "cloud", "off"].includes(mode)) throw new Error("Use local, cloud, or off for Ollama.");
  if (mode === "local" && !models.voice.length) {
    terminal.say("No local Ollama models found. Start Ollama and pull one, or rerun with --ollama cloud. Skipping Ollama.");
    mode = "off";
  }
  if (mode === "cloud") await ollamaKey();
  if (mode === "off" && env.OLLAMA_MODEL) updates.OLLAMA_MODEL = "";
  if (mode !== "off") {
    const suggested = flags.model ?? env.OLLAMA_MODEL?.trim() ?? (mode === "cloud" ? cloudModel : models.voice[0]!);
    if (mode === "local" && terminal.interactive) terminal.say(`Installed: ${models.voice.join(", ")}`);
    updates.OLLAMA_MODE = mode;
    updates.OLLAMA_MODEL = flags.model ?? (terminal.interactive ? await terminal.ask("Model", suggested) : suggested);
  }
  await save();

  terminal.say("\nChecking each provider.");
  return { checks: await runDoctor(readConfig({ ...env, ...updates, APP_MODE: "local" }), fetch) };
}

interface Connection {
  id: string;
  provider: string;
  provider_account_name?: string | null;
  provider_info?: { base_api_url?: string } | null;
  access_policy?: { allow_all?: boolean; name_prefix?: string; sprite_labels?: string[] } | null;
}

/** A custom connector is TypeSafe or Ollama when its name or base URL says so. Dashboard providers still match on provider. */
function matchesPartner(connection: Connection, pattern: RegExp): boolean {
  if (pattern.test(connection.provider)) return true;
  if (connection.provider !== "custom_api") return false;
  return pattern.test(connection.provider_account_name ?? "") || pattern.test(connection.provider_info?.base_api_url ?? "");
}

/** Sets up the hosted demo: a Sprite, its connectors, the service, and the Telegram webhook. */
export async function setupSprite(options: SetupOptions): Promise<{ checks: Check[]; origin: string }> {
  const { env, directory, terminal, flags, run = runCommand, fetch = globalThis.fetch } = options;
  const { confirm, secret, pairTelegram } = setupContext(options);
  const path = join(directory, ".env.sprite");
  const saved = parseEnv(await readFile(path, "utf8").catch(() => ""));

  async function sprite(...args: string[]): Promise<string> {
    const { code, stdout } = await run(["sprite", ...args]);
    if (code !== 0) throw new Error(`sprite ${args[0]} failed. Run it by hand to see why.`);
    return stdout;
  }
  async function api(path: string, method = "GET", body?: unknown): Promise<{ status: number; body: any }> {
    // The body can hold a credential, so it goes through a private file instead of an argument.
    const scratch = await mkdtemp(join(tmpdir(), "julius-setup-"));
    try {
      const data = join(scratch, "body.json");
      if (body !== undefined) await writeFile(data, JSON.stringify(body), { mode: 0o600 });
      const stdout = await sprite("api", path, "--", "-sS", "-X", method, "-w", "\n%{http_code}",
        ...(body === undefined ? [] : ["-H", "Content-Type: application/json", "--data-binary", `@${data}`]));
      const split = stdout.trimEnd().lastIndexOf("\n");
      return { status: Number(stdout.slice(split + 1)), body: JSON.parse(stdout.slice(0, split) || "null") };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  terminal.say("\n1. Fly.io Sprite\nJulius lives here, asleep until Telegram or a scheduler wakes him.");
  const account = await run(["sprite", "api", "/v1/sprites", "--", "-sS"]).catch(() => undefined);
  if (!account || account.code !== 0 || !account.stdout.includes('"sprites"')) {
    throw new NeedsPerson([{
      id: "sprite-login", action: "Install the Sprites CLI and run `sprite login`.", url: "https://docs.fly.io/sprites/quickstart",
    }]);
  }
  const name = flags.sprite ?? (terminal.interactive ? await terminal.ask("Sprite name", "julius-demo") : "julius-demo");
  if (!/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(name)) throw new Error("Use lowercase letters, digits, and hyphens for the Sprite name.");
  let found = await api(`/v1/sprites/${name}`);
  if (found.status === 404) {
    if (!await confirm(`Create a Sprite named ${name}? It uses your Fly.io account.`)) {
      throw new NeedsPerson([{ id: "create-sprite", action: `Approve creating the Sprite ${name}, then rerun with --yes.` }]);
    }
    await sprite("create", "--skip-console", name);
    found = await api(`/v1/sprites/${name}`);
  }
  const origin = String(found.body?.url ?? "").replace(/\/$/, "");
  if (!/^https:\/\/[a-z\d-]+\.sprites\.app$/.test(origin)) throw new Error("Could not read the Sprite URL.");

  terminal.say("\n2. Telegram\nThe bot token goes into a Sprites connector. The Sprite never holds it.");
  const connections = async () => ((await api("/v1/oauth/connections")).body?.connections ?? []) as Connection[];
  const gateway = ({ provider, id }: Connection) => `https://api.sprites.dev/v1/gateway/${provider}/${id}`;
  let telegramGateway = saved.get("TELEGRAM_GATEWAY_URL");
  let chatId = saved.get("TELEGRAM_CHAT_ID");
  if (!telegramGateway || !chatId) {
    if (terminal.interactive && !env.TELEGRAM_BOT_TOKEN) terminal.say(`Create a bot with BotFather (/newbot): ${botFather}`);
    const token = await secret("TELEGRAM_BOT_TOKEN", "Bot token", telegramNeed);
    chatId = (await pairTelegram(token)).chatId;
    const created = await api("/v1/oauth/connections/custom_api", "POST", {
      name: `telegram-${name}`,
      base_api_url: "https://api.telegram.org",
      access_token: token,
      auth_method: "url_path",
      auth_url_path_template: "/bot{token}",
      test_url: "/getMe",
      description: "Julius Money Telegram bot",
      access_policy: { name_prefix: name },
    });
    const connection = created.body?.connection as Connection | undefined;
    if (created.status !== 201 || !connection?.id) throw new Error("Sprites did not create the Telegram connector.");
    telegramGateway = gateway(connection);
  }

  terminal.say("\n3. Partner connectors\nBox holds the register. TypeSafe or Ollama picks categories. Ollama writes the spoken line.");
  const savedDecision = { provider: saved.get("DECISION_PROVIDER"), model: saved.get("DECISION_MODEL") };
  const wanted = flags.decision ?? savedDecision.provider;
  if (wanted !== undefined && decisionChoice(wanted) === "ollama-local") {
    throw new Error("A Sprite cannot reach a local Ollama. Use typesafe, ollama-cloud, or off for decisions.");
  }
  const partners = [
    { key: "BOX_CONNECTION_ID", label: "Box", pattern: /^box$/i, required: true },
    // Another decision provider leaves TypeSafe with nothing to do.
    ...(wanted === undefined || wanted === "typesafe"
      ? [{ key: "TYPESAFE_GATEWAY_URL", label: "TypeSafeAI", pattern: /typesafe/i, required: wanted === "typesafe" }] : []),
    { key: "OLLAMA_GATEWAY_URL", label: "Ollama Cloud", pattern: /ollama/i, required: wanted === "ollama-cloud" },
  ];
  let available = await connections();
  const remembered: Connection[] = [];
  if (options.connectorsFromKeys) {
    const ensureCloud = async (kind: "ollama" | "typesafe", pattern: RegExp, token: string | undefined) => {
      const key = token?.trim();
      if (!key || available.some((connection) => matchesPartner(connection, pattern))) return;
      const body = cloudConnector(kind, name, key);
      const created = await api("/v1/oauth/connections/custom_api", "POST", body);
      const connection = created.body?.connection as Connection | undefined;
      if ((created.status !== 200 && created.status !== 201) || !connection?.id) {
        throw new Error(`Could not create the ${kind} connector.`);
      }
      // The create response has no name or base URL, and matchesPartner needs one of them.
      connection.provider_account_name = body.name;
      connection.provider_info = { ...connection.provider_info, base_api_url: body.base_api_url };
      if (!available.includes(connection)) available.push(connection);
      remembered.push(connection);
    };
    await ensureCloud("ollama", /ollama/i, env.OLLAMA_API_KEY);
    await ensureCloud("typesafe", /typesafe/i, env.TYPESAFE_API_KEY);
  }
  const missing = () => partners.filter(({ pattern }) => !available.some((connection) => matchesPartner(connection, pattern)));
  if (missing().length && terminal.interactive) {
    terminal.say(`Add these under Sprites > Connectors at ${connectors}: ${missing().map(({ label }) => label).join(", ")}.`);
    terminal.say(`Keys: TypeSafe ${typesafeKeys}, Ollama ${ollamaKeys}. Box signs in with the fictional account.`);
    await terminal.ask("Press Enter when you are done. Either TypeSafe or Ollama can pick categories, and both can be skipped.");
    available = await connections();
    // A fresh list can omit the name and base URL of a connector this run just created.
    for (const created of remembered) {
      const listed = available.find((connection) => connection.id === created.id);
      if (!listed) available.push(created);
      else {
        listed.provider_account_name ||= created.provider_account_name;
        const base = listed.provider_info?.base_api_url || created.provider_info?.base_api_url;
        if (base) listed.provider_info = { ...listed.provider_info, base_api_url: base };
      }
    }
  }
  const needs: Need[] = missing().filter(({ required }) => required || (!terminal.interactive && !flags.yes)).map(({ label, required }) => ({
    id: `connector-${label.toLowerCase().replaceAll(" ", "-")}`,
    action: `Add the ${label} connector under Sprites > Connectors.${required ? "" : " Optional: rerun with --yes to go without it."}`,
    url: connectors,
  }));
  const connected = (pattern: RegExp) => available.some((connection) => matchesPartner(connection, pattern));
  const likely = connected(/typesafe/i) ? "typesafe" : connected(/ollama/i) ? "ollama-cloud" : "off";
  if (terminal.interactive) {
    terminal.say("Jev on TypeSafe is recommended. Clef on Ollama Cloud is the alternative.");
    terminal.say("Below 70% confidence, the speaking model names one category and shows no percentage.");
  }
  const decides = decisionChoice(wanted ?? (terminal.interactive
    ? await terminal.ask("Who picks categories: typesafe, ollama-cloud, or off?", savedDecision.provider ?? "typesafe") : likely));
  const fileId = env.BOX_FILE_ID?.trim() || saved.get("BOX_FILE_ID")
    || (terminal.interactive ? await terminal.ask("Numeric Box file ID of the uploaded fixtures/accounts.json") : "");
  if (!/^\d+$/.test(fileId)) {
    needs.push({ id: "BOX_FILE_ID", action: "Upload fixtures/accounts.json to a fictional Box account and put the numeric file ID in .env as BOX_FILE_ID." });
  }

  const providerValues: Record<string, string> = {};
  for (const { key, label, pattern } of partners) {
    const connection = available.find((connection) => matchesPartner(connection, pattern));
    if (!connection) continue;
    providerValues[key] = key === "BOX_CONNECTION_ID" ? connection.id : gateway(connection);
    const policy = connection.access_policy;
    const granted = policy && (policy.allow_all || policy.name_prefix || policy.sprite_labels?.length);
    if (!granted && await confirm(`Let Sprites named ${name}* use the ${label} connector?`)) {
      const { status } = await api(`/v1/oauth/connections/${connection.id}`, "PUT", { access_policy: { ...policy, name_prefix: name } });
      if (status >= 300) throw new Error(`Could not grant access to the ${label} connector.`);
    }
  }

  const voiceModel = options.connectorsFromKeys
    ? flags.model
    : (flags.model ?? saved.get("OLLAMA_MODEL") ?? cloudModel);
  const values: Record<string, string> = {
    APP_MODE: "sprite",
    PORT: "8080",
    SPRITE_ORIGIN: origin,
    WAKE_TOKEN: saved.get("WAKE_TOKEN") ?? randomSecret(),
    STATE_DB: `${appDirectory}/state/inbox.sqlite`,
    TIME_ZONE: saved.get("TIME_ZONE") ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    // A new setup uses the fictional date. Removing it later switches to today's date for good.
    ...(saved.has("WAKE_TOKEN") ? {} : { AS_OF: "2026-11-25" }),
    TELEGRAM_GATEWAY_URL: telegramGateway,
    TELEGRAM_CHAT_ID: chatId,
    TELEGRAM_WEBHOOK_SECRET: saved.get("TELEGRAM_WEBHOOK_SECRET") ?? randomSecret(),
    ...providerValues,
    ...(providerValues.OLLAMA_GATEWAY_URL && voiceModel ? { OLLAMA_MODEL: voiceModel } : {}),
    // An unanswered choice stays open, so adding a connector later turns decisions on.
    ...(decides === "off" ? (wanted ? { DECISION_PROVIDER: decides } : {}) : {
      DECISION_PROVIDER: decides, DECISION_MODEL: decisionModel(flags, decides, savedDecision),
    }),
    ...(/^\d+$/.test(fileId) ? { BOX_FILE_ID: fileId } : {}),
  };
  // Saved before stopping for a person, so a rerun keeps the pairing and secrets.
  await writeEnv(path, values);
  if (needs.length) throw new NeedsPerson(needs);
  readConfig(Object.fromEntries(parseEnv(await readFile(path, "utf8"))));

  terminal.say("\n4. Install\nCopying the app to the Sprite and starting its service.");
  const remote = (...command: string[]) => sprite("exec", "-s", name, "--no-stdin", "--no-port-forward", "--", ...command);
  const inApp = (script: string) => remote("sh", "-c", `cd ${appDirectory} && ${script}`);
  await remote("mkdir", "-p", appDirectory);
  const local = (file: string) => join(directory, file);
  await sprite("file", "push", "-s", name, "-r", ...["package.json", "bun.lock", "src", "vendor", "fixtures"].map(local), `${appDirectory}/`);
  await remote("sh", "-c", `umask 077 && touch ${appDirectory}/.env.sprite`);
  await sprite("file", "push", "-s", name, path, `${appDirectory}/.env.sprite`);
  await inApp("chmod 600 .env.sprite && bun install --frozen-lockfile");

  terminal.say("\n5. Check\nAsking each provider a fictional question from the Sprite.");
  const doctor = await run(["sprite", "exec", "-s", name, "--no-stdin", "--no-port-forward", "--",
    "sh", "-c", `cd ${appDirectory} && bun --env-file=.env.sprite src/cli.ts doctor --json`]);
  const report = doctor.stdout.split("\n").find((line) => line.startsWith('{"ok"'));
  if (!report) throw new Error("Could not run the checks on the Sprite.");
  const { checks } = JSON.parse(report) as { checks: Check[] };
  const broken = checks.filter(({ status }) => status === "failed");
  if (broken.length) {
    throw new NeedsPerson(broken.map(({ name: id, detail }) => ({
      id: `check-${id}`,
      action: `The ${id} check failed on the Sprite: ${detail} Confirm its connector grants ${name} access.${
        id === "decision" ? " Or rerun with another --decision." : ""}`,
      url: connectors,
    })));
  }
  await inApp(`if sprite-env services get ${service} >/dev/null 2>&1; then sprite-env services restart ${service} --no-stream; `
    + `else sprite-env services create ${service} --cmd "$(command -v bun)" --args "--env-file=.env.sprite,src/server.ts" `
    + `--dir ${appDirectory} --http-port 8080 --no-stream; fi`);

  terminal.say("\n6. Public URL\nTelegram cannot sign in to Fly.io, so its webhook needs a public Sprite URL.");
  terminal.say("The web inbox closes. Only /telegram and /wake answer, and each requires its own secret.");
  const allowed = flags["allow-public-url"]
    || (terminal.interactive && /^y(es)?$/i.test(await terminal.ask(`Make ${origin} public? (y/N)`)));
  if (!allowed) {
    throw new NeedsPerson([{
      id: "public-url", action: `Approve making ${origin} public, then rerun with --allow-public-url.`,
    }]);
  }
  await sprite("config", "update", "-s", name, "--url-auth", "public");
  const closed = await fetch(origin, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (closed.status !== 404) {
    await sprite("config", "update", "-s", name, "--url-auth", "sprite");
    throw new Error(`The inbox answered HTTP ${closed.status} on the public URL. Made the URL private again.`);
  }
  await inApp("bun --env-file=.env.sprite src/cli.ts telegram-webhook");

  terminal.say("\n7. First check-in");
  const wake = await fetch(`${origin}/wake`, {
    method: "POST", headers: { "X-Wake-Token": values.WAKE_TOKEN! }, signal: AbortSignal.timeout(120_000),
  });
  if (!wake.ok) throw new Error(`The first check-in returned HTTP ${wake.status}.`);
  const { created } = await wake.json() as { created: number };
  terminal.say(`Created ${created} new check-ins. Look at Telegram.`);
  return { checks, origin };
}

/** Reports what is ready without changing anything or printing a secret. */
export async function setupStatus({ env, directory, run = runCommand, fetch = globalThis.fetch }: SetupOptions) {
  const saved = parseEnv(await readFile(join(directory, ".env.sprite"), "utf8").catch(() => ""));
  const set = (names: string[], has: (name: string) => boolean) =>
    Object.fromEntries(names.map((name) => [name, has(name) ? "set" : "missing"]));
  const inEnv = (name: string) => Boolean(env[name]?.trim());
  const inSprite = (name: string) => Boolean(saved.get(name));
  const account = await run(["sprite", "api", "/v1/sprites", "--", "-sS"]).catch(() => undefined);
  const models = await localModels(fetch);
  return {
    bun: Bun.version,
    dependencies: await Bun.file(join(directory, "node_modules/@julius-money/core/package.json")).exists(),
    local: {
      required: set(["TELEGRAM_BOT_TOKEN"], inEnv),
      setByPairing: set(["TELEGRAM_CHAT_ID"], inEnv),
      optional: set(["DECISION_PROVIDER", "DECISION_MODEL", "OLLAMA_MODE", "OLLAMA_MODEL"], inEnv),
      requiredForTypeSafe: set(["TYPESAFE_API_KEY"], inEnv),
      requiredForOllamaCloud: set(["OLLAMA_API_KEY"], inEnv),
    },
    localOllama: { running: models.voice.length + models.decision.length > 0, models: models.voice, decisionModels: models.decision },
    sprite: {
      signedIn: account?.code === 0 && account.stdout.includes('"sprites"'),
      required: { ...set(["TELEGRAM_GATEWAY_URL", "TELEGRAM_CHAT_ID", "BOX_CONNECTION_ID"], inSprite),
        ...set(["BOX_FILE_ID"], (name) => inEnv(name) || inSprite(name)) },
      optional: set(["DECISION_PROVIDER", "DECISION_MODEL", "TYPESAFE_GATEWAY_URL", "OLLAMA_GATEWAY_URL"], inSprite),
    },
  };
}

export function openTerminal(json: boolean): Terminal & { close(): void } {
  const interactive = !json && Boolean(process.stdin.isTTY && process.stdout.isTTY);
  // JSON owns stdout, so progress goes to stderr.
  const say = (line: string) => { (json ? console.error : console.log)(line); };
  let lines: ReturnType<typeof createInterface> | undefined;
  const ask = async (question: string, fallback?: string) => {
    lines ??= createInterface({ input: process.stdin, output: process.stdout });
    const answer = await lines.question(fallback ? `${question} [${fallback}] ` : `${question} `);
    return answer.trim() || fallback || "";
  };
  return {
    interactive, say, ask,
    secret(question) {
      lines?.close();
      lines = undefined;
      process.stdout.write(`${question} `);
      const { stdin } = process;
      stdin.setRawMode(true);
      stdin.resume();
      return new Promise((resolve, reject) => {
        let value = "";
        const onData = (chunk: Buffer) => {
          for (const character of chunk.toString("utf8")) {
            if (character === "\u0003") return finish(() => reject(new Error("Setup stopped.")));
            if (character === "\r" || character === "\n") return finish(() => resolve(value));
            if (character === "\u007f") value = value.slice(0, -1);
            else if (character >= " ") value += character;
          }
        };
        const finish = (settle: () => void) => {
          stdin.off("data", onData);
          stdin.setRawMode(false);
          stdin.pause();
          process.stdout.write("\n");
          settle();
        };
        stdin.on("data", onData);
      });
    },
    close: () => lines?.close(),
  };
}

const usage = `Usage: bun run demo:setup [local|sprite|status|apply] [options]

  local    Telegram, a decision model, and Ollama on this computer. Writes .env.
  sprite   The hosted demo on a Fly.io Sprite. Writes .env.sprite.
  status   What is ready. Changes nothing.
  apply    Read the wizard block on stdin and finish setup. A secret passed as an argument is rejected.

  --sprite <name>       Sprite to create or update. Default julius-demo.
  --decision <who>      typesafe, ollama-cloud, ollama-local, or off. Picks categories and checks generated lines.
  --decision-model <m>  Default jev-latest, clef, or the smallest installed decision model.
  --ollama <mode>       local, cloud, or off for what Julius says in a local run.
  --model <name>        Ollama model for what Julius says. Default is the smallest installed, or deepseek-v4.1-flash in the cloud.
  --yes                 Approve creating the Sprite, granting connector access, and skipping optional connectors.
  --allow-public-url    Approve the public Sprite URL that Telegram needs.
  --replace-webhook     Approve disconnecting the bot's current webhook.
  --terminal            Ask in this terminal instead of opening the browser.
  --json                Print one JSON result and never prompt.

Secrets come from a hidden prompt, .env, or the environment. Never pass one as an option.
Exit codes: 0 ready, 1 error, 2 a person needs to do something.`;

export function setupCommand(
  positionals: string[],
  flags: { json?: boolean; terminal?: boolean },
  interactive: boolean,
): "wizard" | "apply" | "ask" | "status" | "local" | "sprite" {
  const target = positionals[0];
  if (target === "apply") {
    if (positionals.length > 1) throw new Error("Paste the setup block into the terminal. Do not pass it as an argument.");
    return "apply";
  }
  if (positionals.length > 1 || (target !== undefined && target !== "local" && target !== "sprite" && target !== "status")) {
    throw new Error(usage);
  }
  if (target === "local" || target === "sprite" || target === "status") return target;
  if (!interactive || flags.json) return "status";
  if (flags.terminal) return "ask";
  return "wizard";
}

async function main(): Promise<number> {
  const { values: flags, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      sprite: { type: "string" }, ollama: { type: "string" }, model: { type: "string" },
      decision: { type: "string" }, "decision-model": { type: "string" },
      yes: { type: "boolean" }, "allow-public-url": { type: "boolean" }, "replace-webhook": { type: "boolean" },
      terminal: { type: "boolean" },
      json: { type: "boolean" }, help: { type: "boolean", short: "h" },
    },
  });
  if (flags.help) {
    console.log(usage);
    return 0;
  }
  const json = flags.json ?? false;
  const terminal = openTerminal(json);
  const options: SetupOptions = { env: process.env, directory: join(import.meta.dir, ".."), terminal, flags };
  try {
    const command = setupCommand(positionals, flags, terminal.interactive);
    if (command === "wizard") {
      const server = await serveWizard({ directory: options.directory, env: process.env });
      console.log(server.url);
      console.log("Paste the page's command into a second terminal in this folder.");
      const opener = process.platform === "darwin" ? "open" : "xdg-open";
      try {
        const opened = Bun.spawn([opener, server.url], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
        await opened.exited;
      } catch {
        // The browser did not open. The URL above is already printed, and the page keeps serving.
      }
      return await new Promise<number>(() => {});
    }
    if (command === "status") {
      console.log(JSON.stringify(await setupStatus(options), null, json ? 0 : 2));
      return 0;
    }
    const asked = command === "ask" ? await terminal.ask("Set up local or sprite?", "local") : command;
    if (asked === "status") {
      console.log(JSON.stringify(await setupStatus(options), null, json ? 0 : 2));
      return 0;
    }
    if (asked !== "local" && asked !== "sprite" && asked !== "apply") throw new Error(usage);
    const result = asked === "apply"
      ? await applyHandoff(await new Response(Bun.stdin).text(), options)
      : asked === "local" ? await setupLocal(options) : await setupSprite(options);
    const ok = result.checks.every(({ status }) => status !== "failed");
    const next = (asked === "sprite" || "origin" in result)
      ? "Message the bot /check or /inbox."
      : "STATE_DB=state/telegram-demo.sqlite bun run demo";
    if (json) console.log(JSON.stringify({ ok, ...result, next }));
    else {
      for (const { name, status, detail } of result.checks) terminal.say(`${status.padEnd(6)} ${name.padEnd(8)} ${detail}`);
      terminal.say(`\nNext: ${next}`);
    }
    return ok ? 0 : 1;
  } catch (error) {
    if (error instanceof NeedsPerson) {
      if (json) console.log(JSON.stringify({ ok: false, needs: error.needs }));
      else console.error(`\nYour turn:\n${error.message}`);
      return 2;
    }
    const message = error instanceof Error ? error.message : "Setup failed.";
    if (json) console.log(JSON.stringify({ ok: false, error: message }));
    else console.error(message);
    return 1;
  } finally {
    terminal.close();
  }
}

if (import.meta.main) process.exitCode = await main();
