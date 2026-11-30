import { placeOf } from "./chat-reply";
import type { OllamaConfig } from "./ollama";

export interface EffortTier {
  label: "Good" | "Better" | "Best";
  /** Shown under the label. */
  name: string;
  ollama: OllamaConfig;
}

// On the sample budget, DeepSeek took up to 30 seconds and Kimi up to 47. A real budget is longer.
const thinkingTimeoutMs = 180_000;

const displayNames: Record<string, string> = { "mimo-v2.6-flash": "MiMo-V2.6-Flash" };

/**
 * Who answers in the web chat, lowest first. The lowest is the configured model.
 * Empty without Ollama Cloud: the stronger models run there, so a local budget would leave this computer.
 */
export function effortTiers(ollama: OllamaConfig | undefined): EffortTier[] {
  if (!ollama || placeOf(ollama) === "local") return [];
  const thinker = (model: string): OllamaConfig => ({ ...ollama, model, think: "max", timeoutMs: thinkingTimeoutMs });
  return [
    { label: "Good", name: displayNames[ollama.model] ?? ollama.model, ollama },
    { label: "Better", name: "DeepSeek V4.1 Flash · Max", ollama: thinker("deepseek-v4.1-flash") },
    { label: "Best", name: "Kimi K3.1 Pro · Max", ollama: thinker("kimi-k3.1-pro") },
  ];
}

/** An index into tiers. Anything the slider cannot send is the lowest. */
export function pickEffort(tiers: readonly EffortTier[], value: string | null | undefined): number {
  const index = /^\d$/.test(value ?? "") ? Number(value) : 0;
  return index < tiers.length ? index : 0;
}

/** The chat script saves the slider here, so it stays put across chats. */
export function effortCookie(cookie: string | null): string | undefined {
  return cookie?.match(/(?:^|;\s*)julius_effort=(\d)(?:;|$)/)?.[1];
}
