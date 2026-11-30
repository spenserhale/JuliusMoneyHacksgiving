---
name: julius-heartbeat
description: "Give a hosted Julius Money a heartbeat: deploy the Cloudflare Worker that wakes his Fly.io Sprite every hour, so he reaches out first with check-ins, last calls, and month and weekend moments. Use when someone asks to set up the worker, cron, schedule, heartbeat, reminders, or push alerts for Julius, or says Julius never reaches out, even if they only paste the prompt from the setup page. Not for a Julius that runs on this computer, and not for changing what he says."
compatibility: "Bun 1.4.4 and Wrangler 4, with a Cloudflare account. Needs a Sprite that setup has already finished."
---

# Julius heartbeat

A Sprite sleeps until something calls it. This Worker calls `/wake` once an hour. Julius decides whether there is anything worth saying. [How he decides](../../../docs/specs/outreach.md)

## Secrets stay with the person

`WAKE_TOKEN` and any Sprites token never belong in this conversation, a command argument, or a file you read. The setup command reads `.env.sprite` itself and prints neither. Do not open `.env` or `.env.sprite`. If someone pastes a token here, tell them to make a new one.

## Run it

1. Ask for the Sprite's name if you were not given it. Never guess it. `sprite list` shows the choices.
2. `bun install --frozen-lockfile`, then `wrangler --version`. Without Wrangler 4, ask before `bun add --global wrangler`.
3. Tell the person what this does before you run it: it creates a Worker in their Cloudflare account that wakes their Sprite about 16 times a day. Wait for a yes.

   ```sh
   bun run heartbeat:setup --sprite NAME --json
   ```

4. Read the exit code and the JSON on stdout.

   | Exit | Meaning | Do this |
   | --- | --- | --- |
   | 0 | `worker` is deployed | Read `pinned` and `next`, then verify. |
   | 2 | `needs` lists a person's steps | Relay each `action` and `url`. Rerun when they finish. |
   | 1 | `error` | Run the step it names without `--json`, or report it. |

   `needs` with id `cloudflare` means the person runs `wrangler login` and approves it in their browser. With id `wake`, the Sprite did not answer. Do not deploy around it.

5. `pinned: true` means `AS_OF` holds the Sprite's date still. Julius then announces new check-ins and nothing on a schedule. Offer to remove it only when the register has current dates. The contest fixture does not.

## Hours

The cron in `wrangler.heartbeat.toml` is UTC and covers 8 a.m. to 10 p.m. Pacific. For another zone, change only the hours. Julius keeps quiet hours in `TIME_ZONE` whatever the cron says.

## A private Sprite address

A private address also needs a Sprites token, which can control every Sprite in that organization. Say so, and offer the alternative first: make the address public and set `APP_PASSWORD`. Either is the person's choice. If they choose the token, they set `SPRITES_TOKEN` in their own terminal and run the command there.

## Verify

- The command woke Julius once before it deployed, so the address and token work. The first hourly run can take 15 minutes to start.
- Have the person open Julius after the next hour. The inbox shows "Last check." Only they can see whether an alert reached their phone, after **Enable push alerts**.

## Remove it

`wrangler delete --config wrangler.heartbeat.toml --name julius-heartbeat-NAME`, with `NAME` lacking its `julius-` prefix. Ask first.
