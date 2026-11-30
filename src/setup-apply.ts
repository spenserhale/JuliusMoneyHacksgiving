import type { Check } from "./doctor";
import { parseHandoff } from "./setup-handoff";
import { setupLocal, setupSprite, type SetupOptions } from "./setup";

/** Copies a wizard block onto the env and finishes local or Sprite setup. Secrets stay off the flags. */
export async function applyHandoff(text: string, options: SetupOptions): Promise<{ checks: Check[]; origin?: string }> {
  const handoff = parseHandoff(text);
  const env: SetupOptions["env"] = { ...options.env };
  if (handoff.telegramToken) env.TELEGRAM_BOT_TOKEN = handoff.telegramToken;
  if (handoff.typesafeKey) env.TYPESAFE_API_KEY = handoff.typesafeKey;
  if (handoff.ollamaKey) env.OLLAMA_API_KEY = handoff.ollamaKey;
  if (handoff.boxFileId) env.BOX_FILE_ID = handoff.boxFileId;
  const flags: SetupOptions["flags"] = { ...options.flags, decision: handoff.decision };
  if (handoff.decisionModel) flags["decision-model"] = handoff.decisionModel;
  if (handoff.target === "local") flags.ollama = handoff.ollama;
  if (handoff.ollamaModel) flags.model = handoff.ollamaModel;
  if (handoff.sprite) flags.sprite = handoff.sprite;
  if (handoff.target === "local") return setupLocal({ ...options, env, flags });
  flags.yes = true;
  flags["allow-public-url"] = handoff.publicUrl;
  flags["replace-webhook"] = handoff.replaceWebhook;
  return setupSprite({ ...options, env, flags, connectorsFromKeys: true });
}
