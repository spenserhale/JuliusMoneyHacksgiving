import { readConfig } from "./config";
import { resolveLocalOllamaEnv, startServer } from "./server";

type Env = Record<string, string | undefined>;

const defaultPort = 8080;
const portAttempts = 10;

function isPortInUse(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EADDRINUSE";
}

function startOnOpenPort(env: Env) {
  // An explicit PORT is the owner's choice, so report a conflict instead of moving.
  const attempts = env.PORT === undefined ? portAttempts : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const port = env.PORT ?? String(defaultPort + attempt);
    // The demo never reads Box or contacts Slack. It uses Telegram, TypeSafe, and Ollama when .env sets them.
    const config = readConfig({ ...env, APP_MODE: "local", PORT: port });
    try {
      return { app: startServer(config), wakeToken: config.wakeToken };
    } catch (error) {
      if (!isPortInUse(error)) throw error;
    }
  }
  throw new Error(env.PORT === undefined
    ? `Ports ${defaultPort}-${defaultPort + portAttempts - 1} are in use. Set PORT to an open port.`
    : `Port ${env.PORT} is in use. Set PORT to an open port.`);
}

/** Start the local inbox, then send the request a scheduler would send. */
export async function startDemo(env: Env) {
  const { app, wakeToken } = startOnOpenPort(env);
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
    if (env.TYPESAFE_MODEL && !process.env.TYPESAFE_API_KEY?.trim() && !process.env.TYPESAFE_URL?.trim()) {
      autoParts.push(`decision: ${env.TYPESAFE_MODEL}`);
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
