import { createRegisterSource } from "./box";
import type { Config } from "./config";
import type { Fetch } from "./http";
import { createVoice } from "./ollama";
import { createTelegram } from "./telegram";
import { createJudge } from "./typesafe";

export interface Check {
  name: "register" | "telegram" | "typesafe" | "ollama";
  status: "ok" | "off" | "failed";
  detail: string;
}

// Provider checks send this fictional charge, never the register.
const sample = "USD 18.99 at Juniper Books on 2026-11-24 has no category. Where should this money go?";

async function check(name: Check["name"], run: (() => Promise<string>) | undefined): Promise<Check> {
  if (!run) return { name, status: "off", detail: "Not configured." };
  try {
    return { name, status: "ok", detail: await run() };
  } catch (error) {
    return { name, status: "failed", detail: error instanceof Error ? error.message : "Check failed." };
  }
}

/** Makes one real request to each configured provider. Sends no Telegram message. */
export function runDoctor(config: Config, fetch?: Fetch): Promise<Check[]> {
  const { telegram, typesafe, ollama } = config;
  return Promise.all([
    check("register", async () => {
      const { notices, budget } = await createRegisterSource(config).readRegister();
      return `${config.mode === "sprite" ? "Box" : "Local"} register: ${notices.length} renewals, ${budget?.transactions.length ?? 0} transactions.`;
    }),
    check("telegram", telegram && (async () => {
      const { username } = await createTelegram(telegram.baseURL, fetch).getMe();
      return `Bot @${username}.`;
    })),
    check("typesafe", typesafe && (async () => {
      const { fits, ranked } = await createJudge(typesafe, fetch).decide(sample, ["Groceries", "Dining", "Books"]);
      return `Sample bookstore charge: ${ranked[0]!.name} at ${Math.round(ranked[0]!.probability * 100)}%, fits ${Math.round(fits * 100)}%.`;
    })),
    check("ollama", ollama && (async () => {
      const beat = await createVoice(ollama, fetch).beat(sample);
      return beat ? `${ollama.model}: ${beat}` : `${ollama.model} answered, but broke the voice rules. Julius would use his template.`;
    })),
  ]);
}
