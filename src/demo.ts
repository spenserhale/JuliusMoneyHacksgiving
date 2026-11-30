import { readConfig } from "./config";
import { resolveLocalOllamaEnv, startOnOpenPort, startServer } from "./server";

type Env = Record<string, string | undefined>;

function startDemoServer(env: Env) {
  // The demo never reads Box or contacts Slack. It uses Telegram, the decision model, and Ollama when .env sets them.
  return startOnOpenPort(env, (next) => {
    const config = readConfig({ ...next, APP_MODE: "local" });
    return { app: startServer(config), wakeToken: config.wakeToken };
  });
}

/** Start the local inbox, then send the request a scheduler would send. */
export async function startDemo(env: Env) {
  const { app, wakeToken } = startDemoServer(env);
  try {
    const response = await fetch(`${app.origin}/wake`, {
      method: "POST",
      headers: { "X-Wake-Token": wakeToken },
    });
    if (!response.ok) throw new Error(`The scheduled check-in failed. ${await response.text()}`);
    const { created, reachout } = await response.json() as { created: number; reachout?: string };
    return { ...app, created, reachout };
  } catch (error) {
    await app.close();
    throw error;
  }
}

if (import.meta.main) {
  try {
    const env = await resolveLocalOllamaEnv({ ...process.env, APP_MODE: "local" });
    const { created, reachout, origin } = await startDemo(env);
    const autoParts: string[] = [];
    if (env.OLLAMA_MODEL && !process.env.OLLAMA_MODEL?.trim()) autoParts.push(`brain: ${env.OLLAMA_MODEL}`);
    if (env.DECISION_MODEL && !process.env.DECISION_PROVIDER?.trim()) {
      autoParts.push(`decision: ${env.DECISION_MODEL}`);
    }
    if (autoParts.length) {
      console.log(`Connected to local Ollama (${autoParts.join(", ")}).`);
    }
    console.log(created
      ? `Scheduled check-in created ${created} new ${created === 1 ? "card" : "cards"}.`
      : "Scheduled check-in found nothing new. Saved answers are unchanged.");
    if (reachout === "sent") console.log("Julius sent the cards on Telegram. Answer there or in the inbox.");
    if (reachout === "failed") console.log("Telegram delivery failed. The cards are in the inbox. Run bun run doctor.");
    console.log(`Julius inbox ready at ${origin}\nPress Ctrl-C to stop.`);
  } catch (error) {
    // Configuration messages name fields only. Avoid printing stack traces.
    console.error(error instanceof Error ? error.message : "Could not start the demo.");
    process.exitCode = 1;
  }
}
