import { resolve } from "node:path";
import { demoName } from "./demo-person";
import { decisionDetails, decisionProviders, type DecisionConfig } from "./decision";
import type { OllamaConfig } from "./ollama";
import type { TelegramConfig } from "./telegram";

interface CommonConfig {
  port: number;
  statePath: string;
  wakeToken: string;
  today: () => string;
  /** Local hour of the day. A pinned AS_OF date counts as noon. */
  hour: () => number;
  /** AS_OF holds the date still, so nothing can wait for a later hour or day. */
  pinned?: boolean;
  /** Absent on a Sprite without a YNAB connector. */
  catchUp?: CatchUpConfig;
  appPassword?: string;
  /** Who Julius is talking to. Shown on the login page, so anyone who can open it sees the name. */
  ownerName?: string;
  webPush?: WebPushConfig;
  telegram?: TelegramConfig;
  decision?: DecisionConfig;
  ollama?: OllamaConfig;
  /** The tool-calling model behind chat actions. Unset keeps chat read-only and answer-only. */
  agent?: OllamaConfig;
  /** When true, Julius may make a change the owner has approved. */
  changes?: boolean;
}

type Env = Record<string, string | undefined>;

export interface SlackConfig {
  gatewayURL: string;
  dmId: string;
}

export interface WebPushConfig {
  subject: string;
  publicKey?: string;
  privateKey?: string;
}

export interface YnabConnector {
  connectionId: string;
  planId: string;
  /** Scheduled transactions to treat as renewals when there is no Box register. */
  scheduleIds?: string[];
  /** What lets Julius write to YNAB. It always equals `planId`, so a connection alone cannot write. */
  writePlanId?: string;
}

/** The plan catch-up reads. `writePlanId` is what lets it write, and it always equals `planId`. */
export type CatchUpConfig =
  | { demo: true }
  | { demo: false; planId: string; token?: string; connectionId?: string; writePlanId?: string };

export interface PineconeConnector {
  connectionId: string;
  index: string;
  cloud: string;
  region: string;
}

export type Config = CommonConfig & (
  | { mode: "local"; registerPath?: string; budgetPath?: string }
  | {
    mode: "sprite";
    origin: string;
    /** Absent when a YNAB plan or the demo household is the whole register. */
    box?: { connectionId: string; fileId: string; budgetFileId?: string };
    demoHousehold?: boolean;
    ynab?: YnabConnector;
    pinecone?: PineconeConnector;
    slack?: SlackConfig;
  }
);

function optionalFileId(env: Env, name: string): { budgetFileId: string } | undefined {
  const value = env[name]?.trim();
  if (!value) return;
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a numeric Box file ID.`);
  return { budgetFileId: value };
}

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Set ${name}.`);
  return value;
}

export function readConfig(env: Env): Config {
  const mode = env.APP_MODE ?? "local";
  if (mode !== "local" && mode !== "sprite") throw new Error("APP_MODE must be local or sprite.");

  const portText = env.PORT ?? "8080";
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port > 65535 || (mode === "sprite" && port === 0)) {
    throw new Error("Set PORT to a valid port number.");
  }

  // A live plan needs the real date. The fixtures need theirs.
  const livePlan = mode === "local" ? localPlan(env) : undefined;
  const asOf = env.AS_OF ?? (mode === "local" && !livePlan ? "2026-11-25" : undefined);
  if (asOf !== undefined) {
    const date = new Date(`${asOf}T00:00:00Z`);
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== asOf) {
      throw new Error("AS_OF must be a valid YYYY-MM-DD date.");
    }
  }

  let calendar: Intl.DateTimeFormat;
  let clock: Intl.DateTimeFormat;
  try {
    clock = new Intl.DateTimeFormat("en-GB", { timeZone: env.TIME_ZONE ?? "America/Los_Angeles", hour: "2-digit", hourCycle: "h23" });
    calendar = new Intl.DateTimeFormat("sv-SE", {
      timeZone: env.TIME_ZONE ?? "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    throw new Error("TIME_ZONE must be an IANA time zone.");
  }
  const appPassword = readAppPassword(env);
  // The bundled register belongs to a fictional person. Anybody's own data does not.
  const bundledDemo = mode === "local" && !livePlan && !env.REGISTER_PATH?.trim() && !env.BUDGET_PATH?.trim();
  const common = {
    port,
    statePath: resolve(env.STATE_DB ?? "state/inbox.sqlite"),
    today: () => asOf ?? calendar.format(new Date()),
    hour: () => asOf ? 12 : Number(clock.format(new Date())),
    pinned: asOf !== undefined,
    appPassword,
    ownerName: readOwnerName(env) ?? (bundledDemo ? demoName : undefined),
    telegram: readTelegramConfig(env, mode),
    decision: readDecisionConfig(env, mode),
    ollama: readOllamaConfig(env, mode),
    agent: readAgentConfig(env, mode),
    changes: readChanges(env),
  };

  if (mode === "local") {
    if (env.YNAB_CONNECTION_ID?.trim()) {
      throw new Error("YNAB_CONNECTION_ID is read from a Sprite. Use YNAB_TOKEN locally.");
    }
    return {
      ...common, mode,
      catchUp: livePlan ?? { demo: true },
      webPush: readWebPushConfig(env, "mailto:owner@julius.local"),
      registerPath: env.REGISTER_PATH?.trim() || undefined,
      budgetPath: env.BUDGET_PATH?.trim() || undefined,
      wakeToken: env.WAKE_TOKEN?.trim() || "hacksgiving-local-demo",
    };
  }

  const origin = required(env, "SPRITE_ORIGIN");
  if (!/^https:\/\/[a-z\d-]+\.sprites\.app$/.test(origin)) {
    throw new Error("SPRITE_ORIGIN must be the HTTPS Sprite URL without a trailing slash.");
  }
  const wakeToken = required(env, "WAKE_TOKEN");
  if (!/^[A-Za-z0-9_-]{32,}$/.test(wakeToken)) {
    throw new Error("WAKE_TOKEN must contain at least 32 URL-safe characters.");
  }
  const ynab = ynabConnector(env);
  const demoHousehold = readDemoHousehold(env);
  if (demoHousehold && ynab) throw new Error("Set a YNAB connector or DEMO_HOUSEHOLD, not both.");
  const namesBox = Boolean(env.BOX_CONNECTION_ID?.trim() || env.BOX_FILE_ID?.trim());
  if (demoHousehold && namesBox) throw new Error("Set a Box register or DEMO_HOUSEHOLD, not both.");
  const slack = readSlackConfig(env);
  if (slack && common.telegram) throw new Error("Set Telegram or Slack delivery, not both.");
  return {
    ...common,
    mode,
    origin,
    wakeToken,
    slack,
    webPush: readWebPushConfig(env, origin),
    ...(demoHousehold || (ynab && !namesBox) ? {} : {
      box: {
        connectionId: required(env, "BOX_CONNECTION_ID"),
        fileId: required(env, "BOX_FILE_ID"),
        ...optionalFileId(env, "BOX_BUDGET_FILE_ID"),
      },
    }),
    demoHousehold,
    ynab,
    catchUp: demoHousehold ? { demo: true } : ynab && {
      demo: false, connectionId: ynab.connectionId, planId: ynab.planId,
      ...(ynab.writePlanId ? { writePlanId: ynab.writePlanId } : {}),
    },
    pinecone: pineconeConnector(env),
  };
}

/** A fictional budget that follows the real calendar, for a hosted demo with no accounts behind it. */
function readDemoHousehold(env: Env): boolean {
  const setting = env.DEMO_HOUSEHOLD?.trim().toLowerCase() || "off";
  if (setting !== "on" && setting !== "off") throw new Error("DEMO_HOUSEHOLD must be on or off.");
  return setting === "on";
}

function readAppPassword(env: Env): string | undefined {
  const value = env.APP_PASSWORD?.trim();
  if (!value) return;
  if (value.length < 12) throw new Error("APP_PASSWORD must be at least 12 characters.");
  return value;
}

function isBase64Url(value: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(value);
}

function readOwnerName(env: Env): string | undefined {
  const name = env.OWNER_NAME?.trim();
  if (!name) return;
  // The name goes into a prompt, so it stays a name.
  if (!/^\p{L}[\p{L}\p{M}'’. -]{0,39}$/u.test(name)) throw new Error("OWNER_NAME must be a name of up to 40 letters.");
  return name;
}

function readWebPushConfig(env: Env, defaultSubject: string): WebPushConfig | undefined {
  const enabledFlag = env.WEB_PUSH_ENABLED?.trim().toLowerCase();
  const publicKey = env.WEB_PUSH_PUBLIC_KEY?.trim();
  const privateKey = env.WEB_PUSH_PRIVATE_KEY?.trim();
  const subjectInput = env.WEB_PUSH_SUBJECT?.trim();
  const hasExplicitKeys = Boolean(publicKey || privateKey);
  const enabled = enabledFlag === "1" || enabledFlag === "true" || enabledFlag === "yes";
  if (!enabled && !hasExplicitKeys) return;

  const subject = subjectInput || defaultSubject;
  if (!/^(?:mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject)) {
    throw new Error("WEB_PUSH_SUBJECT must be a mailto: address or https:// URL.");
  }

  if (!hasExplicitKeys) return { subject };
  if (!publicKey || !privateKey) {
    throw new Error("Set both WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY, or leave both unset with WEB_PUSH_ENABLED=true.");
  }
  if (!isBase64Url(publicKey) || Buffer.from(publicKey, "base64url").length !== 65 || Buffer.from(publicKey, "base64url")[0] !== 0x04) {
    throw new Error("WEB_PUSH_PUBLIC_KEY must be a base64url-encoded 65-byte uncompressed P-256 public key.");
  }
  if (!isBase64Url(privateKey) || Buffer.from(privateKey, "base64url").length !== 32) {
    throw new Error("WEB_PUSH_PRIVATE_KEY must be a base64url-encoded 32-byte P-256 private key.");
  }
  return { subject, publicKey, privateKey };
}

const planIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pineconeConnector(env: Env): PineconeConnector | undefined {
  const setting = (env.PINECONE ?? "off").trim().toLowerCase();
  if (setting === "off") return;
  if (setting !== "on") throw new Error("PINECONE must be on or off.");
  const connectionId = env.PINECONE_CONNECTION_ID?.trim();
  if (!connectionId) return;
  if (!/^[a-zA-Z0-9_-]+$/.test(connectionId)) {
    throw new Error("PINECONE_CONNECTION_ID must be the Sprites connector ID.");
  }
  const index = env.PINECONE_INDEX?.trim() || "julius-hacksgiving";
  if (!/^[a-z0-9](?:[a-z0-9-]{0,43}[a-z0-9])?$/.test(index)) {
    throw new Error("PINECONE_INDEX must be a Pinecone index name.");
  }
  const cloud = env.PINECONE_CLOUD?.trim() || "aws";
  const region = env.PINECONE_REGION?.trim() || "us-east-1";
  if (!/^[a-z]{2,8}$/.test(cloud) || !/^[a-z0-9-]{1,32}$/.test(region)) {
    throw new Error("PINECONE_CLOUD and PINECONE_REGION must name the Pinecone deployment.");
  }
  return { connectionId, index, cloud, region };
}

/** Both settings are needed, so a token exported for another tool reads nothing here. */
function localPlan(env: Env): CatchUpConfig | undefined {
  const token = env.YNAB_TOKEN?.trim();
  const planId = env.YNAB_PLAN_ID?.trim();
  if (!token && !planId) return;
  if (!token) throw new Error("Set YNAB_TOKEN with YNAB_PLAN_ID.");
  if (!planId || !planIdPattern.test(planId)) throw new Error("YNAB_PLAN_ID must be the plan UUID.");
  return { demo: false, planId, token, ...writePlan(env, planId) };
}

function writePlan(env: Env, planId: string): { writePlanId?: string } {
  const writePlanId = env.YNAB_WRITE_PLAN_ID?.trim();
  if (!writePlanId) return {};
  if (writePlanId.toLowerCase() !== planId.toLowerCase()) {
    throw new Error("YNAB_WRITE_PLAN_ID must repeat YNAB_PLAN_ID, or stay unset to keep YNAB read-only.");
  }
  return { writePlanId };
}

function ynabConnector(env: Env): YnabConnector | undefined {
  const connectionId = env.YNAB_CONNECTION_ID?.trim();
  const planId = env.YNAB_PLAN_ID?.trim();
  if (!connectionId && !planId) return;
  if (!connectionId || !/^[a-zA-Z0-9_-]+$/.test(connectionId)) {
    throw new Error("YNAB_CONNECTION_ID must be the Sprites connector ID.");
  }
  if (!planId || !planIdPattern.test(planId)) throw new Error("YNAB_PLAN_ID must be the plan UUID.");
  if (env.BOX_BUDGET_FILE_ID?.trim()) throw new Error("Set a Box budget file or a YNAB connector, not both.");
  const scheduleIds = (env.YNAB_SCHEDULE_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  if (scheduleIds.some((id) => !planIdPattern.test(id))) throw new Error("YNAB_SCHEDULE_IDS must be scheduled transaction UUIDs.");
  return { connectionId, planId, ...(scheduleIds.length ? { scheduleIds } : {}), ...writePlan(env, planId) };
}

function readSlackConfig(env: Env): SlackConfig | undefined {
  if (!env.SLACK_GATEWAY_URL && !env.SLACK_DM_ID) return;
  const gatewayURL = required(env, "SLACK_GATEWAY_URL");
  if (!/^https:\/\/api\.sprites\.dev\/v1\/gateway\/slack(?:[-_]bot|[-_]user)?\/[a-zA-Z0-9_-]+\/(?:api\/)?chat\.postMessage$/.test(gatewayURL)) {
    throw new Error("SLACK_GATEWAY_URL must be the Sprites Slack gateway URL for chat.postMessage.");
  }
  const dmId = required(env, "SLACK_DM_ID");
  if (!/^D[A-Z0-9]+$/.test(dmId)) throw new Error("SLACK_DM_ID must be a Slack direct message ID.");
  return { gatewayURL, dmId };
}

/** The connector holds the credential, so a Sprite only knows its gateway URL. */
function gateway(env: Env, name: string): string {
  const url = required(env, name).replace(/\/+$/, "");
  if (!/^https:\/\/api\.sprites\.dev\/v1\/gateway\/[a-z\d_-]+\/[a-zA-Z\d_-]+(?:\/[a-zA-Z\d._-]+)*$/.test(url)) {
    throw new Error(`${name} must be the gateway base URL from the connector's detail page.`);
  }
  return url;
}

function readTelegramConfig(env: Env, mode: Config["mode"]): TelegramConfig | undefined {
  const source = mode === "sprite" ? "TELEGRAM_GATEWAY_URL" : "TELEGRAM_BOT_TOKEN";
  // Setup can hold a bot token before the owner has paired a chat.
  if (!env[source]?.trim() || (mode === "local" && !env.TELEGRAM_CHAT_ID?.trim())) return;
  const chatId = required(env, "TELEGRAM_CHAT_ID");
  if (!/^\d+$/.test(chatId)) throw new Error("TELEGRAM_CHAT_ID must be the owner's private chat ID.");
  if (mode === "local") return { baseURL: telegramBaseURL(required(env, source)), chatId };
  const webhookSecret = required(env, "TELEGRAM_WEBHOOK_SECRET");
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(webhookSecret)) {
    throw new Error("TELEGRAM_WEBHOOK_SECRET must contain 32 to 256 URL-safe characters.");
  }
  return { baseURL: gateway(env, source), chatId, webhookSecret };
}

export function telegramBaseURL(token: string): string {
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error("TELEGRAM_BOT_TOKEN must be the token from BotFather.");
  return `https://api.telegram.org/bot${token}`;
}

export function localOllamaURL(env: Env): string {
  const baseURL = (env.OLLAMA_URL?.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "");
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(baseURL)) {
    throw new Error("OLLAMA_URL must be a loopback HTTP address.");
  }
  return baseURL;
}

/** Who picks categories is an explicit choice, so a stored key alone sends nothing. */
function readDecisionConfig(env: Env, mode: Config["mode"]): DecisionConfig | undefined {
  const choice = env.DECISION_PROVIDER?.trim() || "off";
  if (choice === "off") return;
  const provider = decisionProviders.find((name) => name === choice);
  if (!provider) throw new Error(`DECISION_PROVIDER must be ${decisionProviders.join(", ")}, or off.`);
  const model = env.DECISION_MODEL?.trim() || decisionDetails[provider].model;
  if (provider === "typesafe") {
    const connection = mode === "sprite"
      ? { baseURL: gateway(env, "TYPESAFE_GATEWAY_URL") }
      : { baseURL: "https://api.typesafe.ai", apiKey: required(env, "TYPESAFE_API_KEY") };
    return { provider, ...connection, model, timeoutMs: 8_000 };
  }
  const place = provider === "ollama-cloud" ? "cloud" : "local";
  return { provider, ...ollamaConnection(env, mode, place), model: ollamaModel(model, place) };
}

type OllamaPlace = "local" | "cloud";

/** Where an Ollama request goes, whichever job it does. */
function ollamaConnection(env: Env, mode: Config["mode"], place: OllamaPlace): { baseURL: string; apiKey?: string; timeoutMs: number } {
  if (mode === "sprite") {
    if (place === "local") throw new Error("A Sprite cannot reach a local Ollama. Use Ollama Cloud.");
    return { baseURL: gateway(env, "OLLAMA_GATEWAY_URL"), timeoutMs: 15_000 };
  }
  if (place === "cloud") return { baseURL: "https://ollama.com", apiKey: required(env, "OLLAMA_API_KEY"), timeoutMs: 15_000 };
  // A local model can need time to load on the first request.
  return { baseURL: localOllamaURL(env), timeoutMs: 45_000 };
}

/** Ollama names a cloud model `clef:cloud` through a local server and `clef` at ollama.com. */
function ollamaModel(model: string, place: OllamaPlace): string {
  const name = model.replace(/[:-]cloud$/, "");
  if (place === "local" && name !== model) {
    throw new Error(`${model} runs in Ollama's cloud. Choose Ollama Cloud, or a model installed on this computer.`);
  }
  return name;
}

function readOllamaConfig(env: Env, mode: Config["mode"]): OllamaConfig | undefined {
  const model = env.OLLAMA_MODEL?.trim();
  if (!model) return;
  // An exported cloud key alone must not send a local budget to the cloud.
  const place = mode === "sprite" ? "cloud" : env.OLLAMA_MODE?.trim() || "local";
  if (place === "off") return;
  if (place !== "local" && place !== "cloud") throw new Error("OLLAMA_MODE must be local, cloud, or off.");
  return { ...ollamaConnection(env, mode, place), model: ollamaModel(model, place) };
}

/** The agent plans with tools, so it gets its own model and more time than a spoken sentence. */
function readAgentConfig(env: Env, mode: Config["mode"]): OllamaConfig | undefined {
  const model = env.AGENT_MODEL?.trim();
  if (!model) return;
  const place = mode === "sprite" ? "cloud" : env.OLLAMA_MODE?.trim() || "local";
  if (place === "off") return;
  if (place !== "local" && place !== "cloud") throw new Error("OLLAMA_MODE must be local, cloud, or off.");
  return { ...ollamaConnection(env, mode, place), model: ollamaModel(model, place), timeoutMs: 45_000 };
}

/** Changing a budget is an explicit choice, and each change still needs the owner's yes. */
function readChanges(env: Env): boolean {
  const setting = env.CHANGES?.trim().toLowerCase() || "off";
  if (setting !== "off" && setting !== "approve") throw new Error("CHANGES must be approve or off.");
  return setting === "approve";
}
