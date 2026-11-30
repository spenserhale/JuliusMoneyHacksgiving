import { setupStatus, type SetupOptions } from "./setup";
import { wizardPage } from "./setup-page";

// Bun's `typeof fetch` also requires `fetch.preconnect`. Callers pass a function.
type WizardFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface WizardOptions {
  directory: string;
  env: Record<string, string | undefined>;
  run?: (command: string[]) => Promise<{ code: number; stdout: string }>;
  fetch?: WizardFetch;
}

/** Serves the setup page on 127.0.0.1. Only GET / and GET /context answer, and a body is never read. */
export async function serveWizard(options: WizardOptions): Promise<{ url: string; stop(): void }> {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/") {
        return new Response(wizardPage(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      if (request.method === "GET" && url.pathname === "/context") {
        return new Response(JSON.stringify(await wizardContext(options)), {
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      return new Response(null, { status: 404 });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    stop() {
      void server.stop(true);
    },
  };
}

async function wizardContext(options: WizardOptions) {
  // setupStatus only reads directory, env, run, and fetch. It does not prompt.
  const status = await setupStatus({
    directory: options.directory,
    env: options.env,
    ...(options.run ? { run: options.run } : {}),
    ...(options.fetch ? { fetch: options.fetch as typeof fetch } : {}),
  } as SetupOptions);
  const set = (value: string) => value === "set";
  return {
    voiceModels: status.localOllama.models,
    decisionModels: status.localOllama.decisionModels,
    spriteSignedIn: status.sprite.signedIn,
    saved: {
      telegramToken: set(status.local.telegram.TELEGRAM_BOT_TOKEN),
      typesafeKey: set(status.local.requiredForTypeSafe.TYPESAFE_API_KEY),
      ollamaKey: set(status.local.requiredForOllamaCloud.OLLAMA_API_KEY),
      boxFileId: set(status.sprite.required.BOX_FILE_ID),
    },
  };
}
