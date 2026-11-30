import { resolve } from "node:path";
import type { OllamaConfig } from "./ollama";
import type { TelegramConfig } from "./telegram";
import type { TypeSafeConfig } from "./typesafe";

interface CommonConfig {
  port: number;
  statePath: string;
  wakeToken: string;
  today: () => string;
  appPassword?: string;
  webPush?: WebPushConfig;
  telegram?: TelegramConfig;
  typesafe?: TypeSafeConfig;
  ollama?: OllamaConfig;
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

export type Config = CommonConfig & (
  | { mode: "local"; registerPath?: string }
  | { mode: "sprite"; origin: string; box: { connectionId: string; fileId: string }; slack?: SlackConfig }
);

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

  const asOf = env.AS_OF ?? (mode === "local" ? "2026-11-25" : undefined);
  if (asOf !== undefined) {
    const date = new Date(`${asOf}T00:00:00Z`);
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== asOf) {
      throw new Error("AS_OF must be a valid YYYY-MM-DD date.");
    }
  }

  let calendar: Intl.DateTimeFormat;
  try {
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
  const common = {
    port,
    statePath: resolve(env.STATE_DB ?? "state/inbox.sqlite"),
    today: () => asOf ?? calendar.format(new Date()),
    appPassword,
    telegram: readTelegramConfig(env, mode),
    typesafe: readTypeSafeConfig(env, mode),
    ollama: readOllamaConfig(env, mode),
  };

  if (mode === "local") {
    return {
      ...common, mode,
      webPush: readWebPushConfig(env, "mailto:owner@julius.local"),
      registerPath: env.REGISTER_PATH?.trim() || undefined,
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
  const slack = readSlackConfig(env);
  if (slack && common.telegram) throw new Error("Set Telegram or Slack delivery, not both.");
  return {
    ...common,
    mode,
    origin,
    wakeToken,
    slack,
    webPush: readWebPushConfig(env, origin),
    box: { connectionId: required(env, "BOX_CONNECTION_ID"), fileId: required(env, "BOX_FILE_ID") },
  };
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

function readTypeSafeConfig(env: Env, mode: Config["mode"]): TypeSafeConfig | undefined {
  if (mode === "sprite") {
    if (!env.TYPESAFE_GATEWAY_URL?.trim()) return;
    const model = env.TYPESAFE_MODEL?.trim() || "jev-latest";
    return { baseURL: gateway(env, "TYPESAFE_GATEWAY_URL"), model };
  }
  if (env.TYPESAFE_API_KEY?.trim()) {
    const model = env.TYPESAFE_MODEL?.trim() || "jev-latest";
    return { baseURL: "https://api.typesafe.ai", apiKey: required(env, "TYPESAFE_API_KEY"), model };
  }
  const localURL = env.TYPESAFE_URL?.trim()?.replace(/\/+$/, "");
  if (!localURL) return;
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(localURL)) {
    throw new Error("TYPESAFE_URL must be a loopback HTTP address.");
  }
  const model = required(env, "TYPESAFE_MODEL");
  return { baseURL: localURL, model, timeoutMs: 45_000 };
}

export function localOllamaURL(env: Env): string {
  const baseURL = (env.OLLAMA_URL?.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "");
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(baseURL)) {
    throw new Error("OLLAMA_URL must be a loopback HTTP address.");
  }
  return baseURL;
}

function readOllamaConfig(env: Env, mode: Config["mode"]): OllamaConfig | undefined {
  const model = env.OLLAMA_MODEL?.trim();
  if (!model) return;
  if (mode === "sprite") return { baseURL: gateway(env, "OLLAMA_GATEWAY_URL"), model, timeoutMs: 15_000 };
  // An exported cloud key alone must not send a local budget to the cloud.
  const ollamaMode = env.OLLAMA_MODE?.trim() || "local";
  if (ollamaMode === "off") return;
  if (ollamaMode === "cloud") {
    return { baseURL: "https://ollama.com", apiKey: required(env, "OLLAMA_API_KEY"), model, timeoutMs: 15_000 };
  }
  if (ollamaMode !== "local") throw new Error("OLLAMA_MODE must be local, cloud, or off.");
  // A local model can need time to load on the first request.
  return { baseURL: localOllamaURL(env), model, timeoutMs: 45_000 };
}
