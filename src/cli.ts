import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { runJuliusChat } from "@julius-money/operator";
import { createRegisterSource } from "./box";
import { readConfig } from "./config";
import { runDoctor } from "./doctor";
import { previewOutreach } from "./outreach";
import { generateVapidKeys } from "./push";
import { nudge } from "./reachout";
import { renewalPromptText, renewalWindowDays } from "./renewal-copy";
import { createTelegram } from "./telegram";

async function main(args: string[]): Promise<number> {
  const [command, provider] = args;
  if (command === "doctor") return doctor(args.slice(1));
  if (command === "vapid" && args.length === 1) return printVapidKeys();
  if (command === "telegram-webhook" && args.length === 1) return registerWebhook();
  if (command === "rhythm" && args.length <= 2) return previewRhythm(args[1] ?? "14");
  const snapshotCommand = command === "snapshot" && args.length === 1;
  const chatProvider = command === "chat" && args.length === 2 && (provider === "claude" || provider === "codex")
    ? provider : undefined;
  if (!snapshotCommand && !chatProvider) throw new Error("Usage: bun run snapshot, bun run chat claude|codex, bun run rhythm [days], bun run vapid, or bun run doctor [--json]");

  const config = readConfig(process.env);
  const { budget, notices } = await createRegisterSource(config).readRegister();
  if (!budget) throw new Error("This register has no budget snapshot. Add a budget to use this command.");
  if (chatProvider) return runJuliusChat(chatProvider, budget, { ownerName: config.ownerName });

  const asOf = config.today();
  console.log(JSON.stringify({
    asOf,
    month: budget.month,
    currency: budget.currency,
    renewals: notices.length,
    transactions: budget.transactions.length,
    categories: budget.categories.length,
    checkIns: budgetCheckIns(budget, asOf).map(({ kind, text }) => ({ kind, text })),
  }, null, 2));
  return 0;
}

/** Prints when Julius would speak first. Reads the register and sends nothing. */
async function previewRhythm(daysText: string): Promise<number> {
  const days = Number(daysText);
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new Error("Usage: bun run rhythm [days from 1 to 366]");
  const config = readConfig(process.env);
  const source = createRegisterSource(config);
  const { budget, notices } = await source.readRegister();
  const today = config.today();
  const personId = "owner";
  const openOn = (day: string) => [
    ...selectDueRenewalCheckIns(notices, { personId, sourceId: source.sourceId, today: day, windowDays: renewalWindowDays })
      .map((item) => ({ id: item.key, key: item.key, text: renewalPromptText(item) })),
    ...(budget ? budgetCheckIns(budget, day).map(({ key, text }) => ({ id: key, text })) : []),
  ];
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
  for (const { today: day, hour, kind, line } of previewOutreach({
    notices, budget, openOn, personId, sourceId: source.sourceId, announce: (count) => `${nudge(count)}.`,
  }, today, days)) {
    console.log(`${weekday.format(new Date(`${day}T00:00:00Z`))} ${day} ${String(hour).padStart(2, "0")}:00  ${kind.padEnd(11)}  ${line}`);
  }
  console.log("Assumes nobody answers and nothing new is bought. Daily catch-up questions are not shown.");
  return 0;
}

async function doctor(flags: string[]): Promise<number> {
  if (flags.some((flag) => flag !== "--json")) throw new Error("Usage: bun run doctor [--json]");
  const checks = await runDoctor(readConfig(process.env));
  const ok = checks.every(({ status }) => status !== "failed");
  console.log(flags.length
    ? JSON.stringify({ ok, checks })
    : checks.map(({ name, status, detail }) => `${status.padEnd(6)} ${name.padEnd(8)} ${detail}`).join("\n"));
  return ok ? 0 : 1;
}

async function printVapidKeys(): Promise<number> {
  const { publicKey, privateKey } = generateVapidKeys();
  console.log(`WEB_PUSH_PUBLIC_KEY=${publicKey}`);
  console.log(`WEB_PUSH_PRIVATE_KEY=${privateKey}`);
  return 0;
}

/** Points the bot at this Sprite through the connector, so no bot token is needed here. */
async function registerWebhook(): Promise<number> {
  const config = readConfig(process.env);
  if (config.mode !== "sprite" || !config.telegram?.webhookSecret) {
    throw new Error("Configure Telegram in Sprite mode first. Local runs poll instead.");
  }
  await createTelegram(config.telegram.baseURL).setWebhook(`${config.origin}/telegram`, config.telegram.webhookSecret);
  console.log("Telegram webhook registered.");
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Julius could not read the budget.");
  process.exitCode = 1;
}

