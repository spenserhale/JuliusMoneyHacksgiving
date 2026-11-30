import { readFileSync } from "node:fs";

/** The Worker as plain JavaScript, for someone who pastes it into Cloudflare's editor. */
export function heartbeatWorkerCode(): string {
  const source = readFileSync(new URL("./heartbeat.ts", import.meta.url), "utf8");
  const code = new Bun.Transpiler({ loader: "ts", target: "browser" }).transformSync(source).trim();
  // Cloudflare reads every export of a Worker, so the pasted one exports only its handler.
  return code.replace(/^export (?=async function|function|const)/gm, "");
}

export const heartbeatSpriteToken = "SPRITE_NAME";

/** One prompt for any assistant: an agent in this folder runs the skill, and a chat walks the person through the dashboard. */
export function heartbeatPrompt(sprite = heartbeatSpriteToken): string {
  return `Help me give my Julius Money app a heartbeat. It is a small Cloudflare Worker that calls my Fly.io Sprite once an hour, so Julius can reach out to me first. It is free-tier sized and stores no budget data.

My Sprite is named: ${sprite}

Ground rules
- Never ask me to paste WAKE_TOKEN, a key, or a password into this chat. I put secrets into Cloudflare's secret fields or my own terminal.
- Tell me what each step changes before I do it, and wait for my OK.

If you can run commands in my JuliusMoneyHacksgiving folder
Read .agents/skills/julius-heartbeat/SKILL.md and follow it. Ignore the rest of this message.

If you cannot run commands
Walk me through this one step at a time, and wait for me after each one.
1. Sign in at https://dash.cloudflare.com (a free account works). Create a Worker named julius-heartbeat.
2. Replace its code with the code below and deploy.
3. In the Worker's settings, add two variables of type Secret:
   SPRITE_ORIGIN is my Sprite's address, https:// and no slash at the end. "sprite info -s ${sprite}" prints it.
   WAKE_TOKEN is in the .env.sprite file in my JuliusMoneyHacksgiving folder. I copy it straight into Cloudflare.
4. In the Worker's settings, add a Cron Trigger: 7 15-23,0-6 * * *
   Cron runs on UTC. Those hours cover 8 a.m. to 10 p.m. Pacific. Ask my time zone and adjust the hours if I am elsewhere. Julius keeps his own quiet hours.
5. Turn off the Worker's workers.dev address. It needs no web address.
6. The first run can take 15 minutes. Then the Worker's Cron Events show success, and Julius's inbox shows "Last check."
7. Remind me to sign in to Julius on my phone and choose Enable push alerts.

If a run fails
- "HTTP 403" means WAKE_TOKEN does not match.
- "A private Sprite URL needs SPRITES_TOKEN" means the Sprite's address is private. The simpler fix is a public address with APP_PASSWORD set. A Sprites token also works, but it can control every Sprite in my account, so tell me that before I add one.
- If Julius only announces new check-ins, AS_OF in .env.sprite is holding his date still.

Worker code
\`\`\`js
${heartbeatWorkerCode()}
\`\`\`
`;
}
