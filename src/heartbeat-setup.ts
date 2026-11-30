import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { heartbeat } from "./heartbeat";
import { parseEnv } from "./setup";

/** What a person has to do before the heartbeat can be installed. */
export interface HeartbeatNeed {
  id: string;
  action: string;
  url?: string;
}

export class HeartbeatNeeds extends Error {
  constructor(readonly needs: HeartbeatNeed[]) {
    super(needs.map(({ action }) => action).join(" "));
  }
}

interface Ran { code: number; stdout: string; stderr: string }

export interface HeartbeatSetup {
  directory: string;
  sprite: string;
  /** The Sprite's settings, read here and never printed. */
  envFile?: string;
  env?: Record<string, string | undefined>;
  run?(command: string[], input?: string): Promise<Ran>;
  wake?: typeof heartbeat;
  say?(line: string): void;
}

const config = "wrangler.heartbeat.toml";

async function runCommand(command: string[], input?: string): Promise<Ran> {
  const child = Bun.spawn(command, {
    stdin: input === undefined ? "ignore" : new TextEncoder().encode(input), stdout: "pipe", stderr: "pipe",
    // Wrangler reads .env on its own, and this folder's .env holds other providers' keys.
    env: { ...process.env, CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false", WRANGLER_SEND_METRICS: "false" },
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, stdout, stderr };
}

export function heartbeatName(sprite: string): string {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/.test(sprite)) throw new Error("Use the Sprite's name, such as julius-demo.");
  return `julius-heartbeat-${sprite.replace(/^julius-/, "")}`;
}

/** Deploys the hourly Worker for one Sprite. Running it again updates the same Worker. */
export async function installHeartbeat({
  directory, sprite, envFile = join(directory, ".env.sprite"), env = {}, run = runCommand, wake = heartbeat, say = () => {},
}: HeartbeatSetup): Promise<{ worker: string; created: number; pinned: boolean }> {
  const worker = heartbeatName(sprite);
  const text = await readFile(envFile, "utf8").catch(() => undefined);
  if (text === undefined) {
    throw new HeartbeatNeeds([{ id: "env-file", action: `Set up the Sprite first. ${envFile} is missing. Run bun run demo:setup.` }]);
  }
  const saved = parseEnv(text);
  const secrets = {
    SPRITE_ORIGIN: saved.get("SPRITE_ORIGIN") ?? "",
    WAKE_TOKEN: saved.get("WAKE_TOKEN") ?? "",
    ...(env.SPRITES_TOKEN?.trim() ? { SPRITES_TOKEN: env.SPRITES_TOKEN.trim() } : {}),
  };
  if (!secrets.SPRITE_ORIGIN || !secrets.WAKE_TOKEN) {
    throw new HeartbeatNeeds([{ id: "settings", action: `SPRITE_ORIGIN and WAKE_TOKEN belong in ${envFile}. Run bun run demo:setup sprite.` }]);
  }

  say("Checking Cloudflare sign-in.");
  const account = await run(["wrangler", "whoami"]).catch(() => undefined);
  if (!account) {
    throw new HeartbeatNeeds([{
      id: "wrangler", action: "Install Wrangler with bun add --global wrangler, then run wrangler login.",
      url: "https://developers.cloudflare.com/workers/wrangler/install-and-update/",
    }]);
  }
  if (account.code !== 0 || /not authenticated|not logged in/i.test(account.stdout + account.stderr)) {
    throw new HeartbeatNeeds([{ id: "cloudflare", action: "Run wrangler login and approve it in the browser.", url: "https://dash.cloudflare.com/sign-up" }]);
  }

  // Proves the address and token before a clock starts calling them.
  say("Waking Julius once.");
  let created: number;
  try {
    const result = await wake(secrets);
    created = typeof result.created === "number" ? result.created : 0;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The wake failed.";
    throw new HeartbeatNeeds([{
      id: "wake",
      action: /SPRITES_TOKEN/.test(reason)
        ? `${reason} Make the Sprite URL public behind APP_PASSWORD, or put a Sprites token in the SPRITES_TOKEN environment variable for this command.`
        : `${reason} Confirm the Sprite is running and its address is public.`,
    }]);
  }

  say(`Deploying ${worker}.`);
  const command = async (args: string[], input?: string) => {
    const { code } = await run(["wrangler", ...args, "--config", join(directory, config), "--name", worker], input);
    // Wrangler's own output can repeat a value, so only the step is named.
    if (code !== 0) throw new Error(`wrangler ${args.slice(0, 2).join(" ")} failed. Run it by hand to see why.`);
  };
  await command(["deploy"]);
  // On stdin, so no secret is a process argument or a file.
  await command(["secret", "bulk"], JSON.stringify(secrets));
  return { worker, created, pinned: Boolean(saved.get("AS_OF")) };
}

const usage = `Usage: bun run heartbeat:setup --sprite NAME [--env-file PATH] [--json]

Deploys a Cloudflare Worker that wakes one Sprite every hour, so Julius can reach out first.
Reads SPRITE_ORIGIN and WAKE_TOKEN from .env.sprite and gives them to the Worker as secrets. Prints neither.

Exit codes: 0 ready, 1 failed, 2 a person has to do something first.`;

async function main(args: string[]): Promise<number> {
  const json = args.includes("--json");
  const value = (flag: string) => {
    const index = args.indexOf(flag);
    return index < 0 ? undefined : args[index + 1];
  };
  const known = new Set(["--json", "--sprite", "--env-file", "--help"]);
  const unknown = args.find((arg) => arg.startsWith("--") && !known.has(arg));
  const sprite = value("--sprite");
  if (args.includes("--help") || unknown || !sprite) {
    console.error(usage);
    return args.includes("--help") ? 0 : 1;
  }
  const say = (line: string) => console.error(line);
  try {
    const { worker, created, pinned } = await installHeartbeat({
      directory: process.cwd(), sprite, envFile: value("--env-file"), env: process.env, say,
    });
    const next = pinned
      ? "AS_OF holds the Sprite's date still, so Julius announces new check-ins and nothing on a schedule. Remove AS_OF from .env.sprite, copy it to the Sprite, and restart the service when the register has current dates."
      : "The first hourly run can take 15 minutes to start. Sign in to Julius and turn on push alerts.";
    if (json) console.log(JSON.stringify({ ok: true, worker, created, pinned, next }));
    else say(`${worker} wakes Julius every hour. The test wake found ${created} new check-ins.\n${next}`);
    return 0;
  } catch (error) {
    if (error instanceof HeartbeatNeeds) {
      if (json) console.log(JSON.stringify({ ok: false, needs: error.needs }));
      else for (const { action, url } of error.needs) say(`Needed: ${action}${url ? ` ${url}` : ""}`);
      return 2;
    }
    const message = error instanceof Error ? error.message : "Could not set up the heartbeat.";
    if (json) console.log(JSON.stringify({ ok: false, error: message }));
    else say(message);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
