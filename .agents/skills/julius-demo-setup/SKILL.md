---
name: julius-demo-setup
description: "Set up or repair the Julius Money Hacksgiving demo in this repository: Telegram bot, TypeSafe AI, Ollama (local or Ollama Cloud), Box, and a Fly.io Sprite. Use when someone asks to set up, install, deploy, host, or try the demo, connect Telegram, switch Ollama models, or fix a setup or doctor failure, even if they only say 'get this running' or paste output from demo:setup. Not for changing what Julius says or editing budget logic."
compatibility: "Bun 1.4.4. Sprite setup also needs the Sprites CLI, signed in to Fly.io."
---

# Julius demo setup

`bun run demo:setup` does the work and is safe to rerun. Your job is to run it, relay the steps only a person can do, and confirm the result.

## Secrets stay with the person

Bot tokens and API keys never belong in this conversation, a command argument, or a file you read. Transcripts outlive the demo, and a leaked bot token lets a stranger read the owner's check-ins.

- Preferred: give the person the exact `cd` and `bun run demo:setup local` (or `sprite`) command for their own terminal. Prompts are hidden there and pairing happens in one sitting. Tell them to answer N if it offers to disconnect an existing webhook.
- Otherwise they copy `.env.example` to `.env`, fill in the secrets themselves, and you run setup.
- Use `bun run demo:setup status --json` to see which names are set. Do not open `.env` or `.env.sprite`.
- If someone pastes a secret here, tell them to revoke it and make a new one.

## Run it

1. `bun install --frozen-lockfile`. Every other command needs it.
2. `bun run demo:setup status --json`. Only names under `required` block that target.
3. Choose a target with the person. No preference: `local`, which needs no Fly.io or Box account.

   ```sh
   bun run demo:setup local --json [--ollama local|cloud|off] [--model NAME]
   bun run demo:setup sprite --json [--sprite NAME] [--model NAME]
   ```

4. Read the exit code and the JSON on stdout. Progress is on stderr.

   | Exit | Meaning | Do this |
   | --- | --- | --- |
   | 0 | Ready | Verify below. |
   | 2 | `needs` lists a person's steps | Relay each `action` and `url`. Rerun the same command when they finish. Progress is saved. |
   | 1 | `error`, or a check in `checks` failed | Fix the named provider, then rerun. |

Mention the optional TypeSafe key in the first message, since `needs` lists only what blocks you. Without `--model`, local setup uses the smallest installed model. Larger general-purpose models write more varied lines, so offer the choice. While you wait, `OLLAMA_MODE=local OLLAMA_MODEL=NAME bun run doctor --json` tries a model.

Pairing prints a `t.me` link on stderr and waits three minutes for the person to press Start. Wait until they say they are at Telegram. Then run the command in the background and send them the link right away. Pairing cannot work if the output reaches them only after the command exits.

## Approvals

Ask before adding each flag. Each answers one question for the person, so approval of one does not cover another.

| Flag | What the person is approving |
| --- | --- |
| `--yes` | Create the Sprite in their Fly.io account, let that Sprite use their connectors, and go without optional ones. |
| `--allow-public-url` | Make the Sprite URL public, because Telegram cannot sign in to Fly.io. The web inbox closes. Only `/telegram` and `/wake` answer, each with its own secret. |
| `--replace-webhook` | Disconnect whatever app uses this bot now. A separate bot is safer. |

## What each provider needs

| Provider | Person's step | Local | Sprite |
| --- | --- | --- | --- |
| Telegram | `/newbot` with BotFather | `TELEGRAM_BOT_TOKEN` in `.env` | Same. Setup moves it into a connector, so the Sprite never holds it. |
| TypeSafe AI | Key from console.typesafe.ai/keys | `TYPESAFE_API_KEY` in `.env`, optional | TypeSafeAI connector, optional |
| Ollama | Local: `ollama pull` a model. Cloud: key from ollama.com/settings/keys | `--ollama local`, or `--ollama cloud` with `OLLAMA_API_KEY` in `.env` | Ollama Cloud connector, optional. A Sprite cannot reach a laptop's Ollama. |
| Box | Upload `fixtures/accounts.json` to a fictional account | Not used | Box connector, and `BOX_FILE_ID` in `.env` |

Connectors are added in the Fly.io dashboard under Sprites > Connectors. Setup finds them and fills in their IDs.

## Verify

- Local: `bun run doctor --json`, then have the person start `STATE_DB=state/telegram-demo.sqlite bun run demo`. A fresh `STATE_DB` matters because cards already in the default database are not sent again.
- Sprite: exit 0 already means the providers answered, the webhook is registered, and the first check-in ran.
- Either way, ask the person to confirm a card arrived and that pressing a button changes it. Only they can see Telegram.

## Known traps

- `Telegram polling stopped. This bot has a webhook.` The bot is live on a Sprite. Use a second bot for local runs.
- `TypeSafe returned HTTP 401.` The key is wrong. `HTTP 403` from a Sprite means the connector does not grant that Sprite access.
- Doctor says Ollama `broke the voice rules`. The model works, but Julius will use his template. Try another `--model`.
- `AS_OF=2026-11-25` pins the fictional date. Remove it from `.env.sprite` and rerun setup only for a register with current dates.
