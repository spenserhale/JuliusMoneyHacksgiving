---
name: julius-demo-setup
description: "Set up or repair the Julius Money Hacksgiving demo in this repository: Telegram bot, decision model (TypeSafe AI Jev, Clef on Ollama Cloud, or an open local model), Ollama voice (local or cloud), Box, and a Fly.io Sprite. Use when someone asks to set up, install, deploy, host, or try the demo, connect Telegram, switch decision or Ollama models, or fix a setup or doctor failure, even if they only say 'get this running' or paste output from demo:setup. Not for changing what Julius says or editing budget logic."
compatibility: "Bun 1.4.4. Sprite setup also needs the Sprites CLI, signed in to Fly.io."
---

# Julius demo setup

For the public judge site at `hacksgiving.julius.money/web`, follow the [dedicated judge Sprite runbook](../../../README.md#dedicated-judge-sprite-with-live-replies). Its deployment target is `julius-hacksgiving`.

Telegram is off for the hackathon. Do not ask the person for a bot. Local setup skips Telegram unless `.env` already has a token. Sprite setup always uses App Login and Web Push. The Telegram notes below apply only when someone asks for the adapter.

The steps below configure an owner's workflow. For hosted setup, pass the owner's separate Sprite name explicitly on every run. Omitting it can recreate the retired `julius-demo`. Keep `julius-hacksgiving` for judge chat and `julius-personal` for the private Personal edition.

## Secrets stay with the person

Bot tokens and API keys never belong in this conversation, a command argument, or a file you read. Transcripts outlive the demo, and a leaked bot token lets a stranger read the owner's check-ins.

- Preferred: give the person the exact `cd` and `bun run demo:setup local` or `bun run demo:setup sprite --sprite NAME` command for their own terminal, substituting their chosen owner Sprite name. Prompts are hidden there and pairing happens in one sitting. Tell them to answer N if it offers to disconnect an existing webhook.
- Otherwise they copy `.env.example` to `.env`, fill in the secrets themselves, and you run setup.
- Use `bun run demo:setup status --json` to see which names are set. Do not open `.env` or `.env.sprite`.
- If someone pastes a secret here, tell them to revoke it and make a new one.

## Browser setup

`bun run demo:setup` with no target opens a browser page for a person. Do not use that page yourself, and do not ask anyone to paste its finished command into this chat. The command contains the keys. If someone pastes it here, tell them to revoke those keys and run the page again. Agents keep using `--json`.

## Run it

1. `bun install --frozen-lockfile`. Every other command needs it.
2. `bun run demo:setup status --json`. Only names under `required` block that target.
3. Choose a target with the person. No preference: `local`, which needs no Fly.io or Box account.

   ```sh
   bun run demo:setup local --json [--decision typesafe|ollama-cloud|ollama-local|off] [--decision-model NAME] [--ollama local|cloud|off] [--model NAME]
   bun run demo:setup sprite --json --sprite NAME [--decision typesafe|ollama-cloud|off] [--decision-model NAME] [--model NAME]
   ```

4. Read the exit code and the JSON on stdout. Progress is on stderr.

   | Exit | Meaning | Do this |
   | --- | --- | --- |
   | 0 | Ready | Verify below. |
   | 2 | `needs` lists a person's steps | Relay each `action` and `url`. Rerun the same command when they finish. Progress is saved. |
   | 1 | `error`, or a check in `checks` failed | Fix the named provider, then rerun. |

Ask who should pick categories in the first message, since `needs` lists only what blocks you. Two jobs are chosen separately: `--decision` picks categories and checks generated lines, and `--ollama` with `--model` writes what Julius says. Without `--decision`, setup uses TypeSafe when its key or connector exists, then an Ollama decision model if one is ready, then none.

Without `--model`, local setup uses the smallest installed model. Larger general-purpose models write more varied lines, so offer the choice. While you wait, `OLLAMA_MODE=local OLLAMA_MODEL=NAME bun run doctor --json` tries a voice, and `DECISION_PROVIDER=ollama-local DECISION_MODEL=NAME bun run doctor --json` tries a decision model on four questions with known answers.

Pairing prints a `t.me` link on stderr and waits three minutes for the person to press Start. Wait until they say they are at Telegram. Then run the command in the background and send them the link right away. Pairing cannot work if the output reaches them only after the command exits.

## Approvals

Ask before adding each flag. Each answers one question for the person, so approval of one does not cover another.

| Flag | What the person is approving |
| --- | --- |
| `--yes` | Create the Sprite in their Fly.io account, let that Sprite use their connectors, and go without optional ones. |
| `--allow-public-url` | Make the Sprite URL public, so a phone can open Julius without a Fly.io sign-in. App Login asks for the password before the inbox or chat. `/wake` needs its own secret. |
| `--replace-webhook` | Disconnect whatever app uses this bot now. A separate bot is safer. |

## What each provider needs

| Provider | Person's step | Local | Sprite |
| --- | --- | --- | --- |
| Telegram | `/newbot` with BotFather | `TELEGRAM_BOT_TOKEN` in `.env` | Not used. |
| TypeSafe AI decisions | Key from console.typesafe.ai/keys | `--decision typesafe` with `TYPESAFE_API_KEY` in `.env` | TypeSafeAI connector |
| Ollama Cloud decisions | Key from ollama.com/settings/keys, with a paid plan or credits for Clef | `--decision ollama-cloud` with `OLLAMA_API_KEY` in `.env` | Ollama Cloud connector, the same one the voice uses |
| Local decisions | `ollama pull nimble` (9 GB) or another model from ollama.com/search?c=decision | `--decision ollama-local` | Not available. A Sprite cannot reach a laptop's Ollama. |
| Ollama voice | Local: `ollama pull` a model. Cloud: key from ollama.com/settings/keys | `--ollama local`, or `--ollama cloud` with `OLLAMA_API_KEY` in `.env` | Ollama Cloud connector, optional |
| Box | Upload `fixtures/accounts.json` to a fictional account | Not used | Box connector, and `BOX_FILE_ID` in `.env` |

Connectors are added in the Fly.io dashboard under Sprites > Connectors. Setup finds them and fills in their IDs.

## Verify

- Local: `bun run doctor --json`, then have the person start `bun run demo` and open the inbox and `/chat` at the address it prints.
- Sprite: exit 0 already means the providers answered, the public URL asks for the app password, and the first check-in ran. Tell the person the password is `APP_PASSWORD` in `.env.sprite`. Do not read it yourself. They sign in and choose **Enable push alerts**.
- Either way, ask the person to confirm a card arrived and that pressing a button changes it.

## Known traps

- `Telegram polling stopped. This bot has a webhook.` The bot is live on a Sprite. Use a second bot for local runs.
- `TypeSafe returned HTTP 401.` or `Ollama Cloud returned HTTP 401.` The key is wrong. `HTTP 403` from a Sprite means the connector does not grant that Sprite access.
- `Ollama Cloud returned HTTP 402.` Clef needs a paid Ollama plan or credits. Offer `--decision typesafe`.
- Doctor says a decision model got fewer than 4 samples right. Julius still works. A miss that names an invented fact or a wrong category matters most. Try another `--decision-model`.
- `clef:cloud` is refused for a local choice, because it would send the budget to Ollama. Use `--decision ollama-cloud`.
- Doctor says Ollama `broke the voice rules`. The model works, but Julius will use his template. Try another `--model`.
- `AS_OF=2026-11-25` pins the fictional date. Remove it from `.env.sprite` and rerun setup only for a register with current dates.
