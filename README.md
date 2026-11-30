# Julius Money for Hacksgiving

Julius reads a register from Box on a Fly.io Sprite. He asks if an upcoming subscription is still worth it, checks in on recent and uncategorized purchases, and flags spending that needs a budget readjustment. He does it on Telegram, where the owner can press a button, reply with a reason, or ask a question. TypeSafe AI's Jev picks the category for an uncategorized purchase. Ollama writes the sentence Julius speaks. Without Telegram, the same check-ins live in a private web inbox.

## Public Hacksgiving demo site

[hacksgiving.julius.money](https://hacksgiving.julius.money/) is the address for the custom static walkthrough. It uses the bundled fictional register, dated November 25, 2026, and the same vendored SDK rules used by the inbox. Keep Movie Club, suggest **Books** for Juniper Books, or acknowledge any budget check-in. Answers stay in browser storage. **Reset demo** clears the sample answers so you can run through the cards again.

Build the site from a fresh copy with Bun 1.4.4.

```sh
bun install --frozen-lockfile
bun --no-env-file run build:public-demo
```

The build writes to `dist/public-demo/`. Serve that directory as the document root for `hacksgiving.julius.money` on any static host. For a local run, serve the same files on loopback.

```sh
python3 -m http.server 8081 --bind 127.0.0.1 --directory dist/public-demo
```

Open <http://127.0.0.1:8081/>. Publish only the generated directory. It contains HTML, CSS, browser JavaScript, and two approved Julius Money image exports copied into this edition so a standalone copy can build. The site runs without app configuration, a database, an API, or provider access. The native Sprite partner demo below uses a separate Sprite URL for the live workflow and its Box and messaging connectors. [Julius Money](https://julius.money/) · [Documentation](https://docs.julius.money/)

## Two-minute local demo

Use Bun 1.4.4 (the verified version) and run from this directory.

```sh
bun install --frozen-lockfile
bun run demo
```

The demo starts the inbox in local mode, sends the request a scheduler would send, prints the simulated notification, and keeps running until you press Ctrl-C. It reads the fictional register and uses November 25, 2026 as today. It always runs locally, even if `APP_MODE` is set. Once `.env` sets Telegram, the cards go there.

1. On a fresh database, the terminal reports five new cards. Open the inbox URL it prints, normally <http://127.0.0.1:8080>. If port 8080 is busy, the demo uses the next open port through 8089. Set `PORT` to choose one.
2. Keep Movie Club, suggest **Books** for Juniper Books, or acknowledge a budget card. Groceries is **USD 23.45** over budget. Julius shows the latest Groceries purchase and asks how you want to cover the difference.
3. Stop the demo and run it again. It finds nothing new, and the renewal and budget answers are still saved. Set `STATE_DB` to a fresh file for another first-run demo.

To run the two steps separately, start the inbox with `APP_MODE=local bun run start`. In another terminal, send the wake request. The local loopback demo uses this fixed token, and `start` uses port 8080 unless you set `PORT`.

```sh
curl --fail-with-body -X POST http://127.0.0.1:8080/wake \
  -H 'X-Wake-Token: hacksgiving-local-demo'
```

The first response on a fresh database is `{"created":5,"reachout":"simulated"}`. A repeat returns `{"created":0}`.

The default SQLite file is `state/inbox.sqlite`. A successful wake commits both kinds of check-in together. Renewal reminders use a seven-day window and the earlier of the renewal date or known cancellation cutoff.

Budget cards use the current snapshot month. Recent purchases prompt for up to three days, and uncategorized purchases get a stale reminder starting at three days. Julius refreshes unanswered cards when the evidence changes. A recent purchase ages out, an uncategorized purchase can become stale, and an overage clears when the balance is back at zero or above. Open cards expire when the register stops supplying their month. Saved answers remain as history for that check-in. Responses and category suggestions stay in SQLite. The register and budget are read-only.

Use `REGISTER_PATH=/path/to/accounts.json` with any local command to read another register. Set `AS_OF=YYYY-MM-DD` to test a different day. See the [register format](docs/box.md).

## Set up Telegram, TypeSafe, and Ollama

```sh
bun run demo:setup
```

Setup walks you through each provider, hides what you type for a key, pairs Julius with your Telegram account, and checks every provider with a fictional charge. Choose **local** to run Julius on this computer or **sprite** to host him. It is safe to rerun. `bun run demo:setup --help` lists the options.

After a local setup, run `STATE_DB=state/telegram-demo.sqlite bun run demo`. A fresh database matters because cards that already exist are not sent again. `/inbox` sends the open ones.

### Set up with an AI agent

Paste this into Claude Code, Codex, Cursor, or another coding agent opened in this folder.

```text
Set up the Julius Money demo for me. Read .agents/skills/julius-demo-setup/SKILL.md and follow it.
Tell me everything you need from me in one message.
Never ask me to paste a token or key into this chat. Ask me before you add an approval flag.
```

Agents use `--json`, which never prompts. It exits 2 with a `needs` list when a person has to do something, such as create a bot or approve a public URL. Progress is saved between runs.

### What each provider does

| Provider | Job | On this computer | On a Sprite |
| --- | --- | --- | --- |
| Telegram | Sends check-ins, records answers, takes questions | Bot token in `.env`, long polling | Custom API connector, webhook |
| TypeSafe AI | Picks a category and rejects a generated line that invents a fact | API key in `.env` | TypeSafeAI connector |
| Ollama | Writes one spoken sentence and short chat answers | Local Ollama, or Ollama Cloud with `OLLAMA_MODE=cloud` | Ollama Cloud connector |
| Box | Holds the register | The bundled fixture | Box connector |

Julius needs none of them to be up. If TypeSafe fails, he lists the categories without a suggestion. If Ollama fails or breaks a rule, he uses his template.

**Jev decides.** An uncategorized purchase sends Jev the check-in text and your category names. A companion question asks whether any category fits. Julius marks a suggestion only when both probabilities are above 70%. A written reply to that card is classified the same way. You can always press a different category.

**Ollama speaks.** The receipt and the question stay in code, so the amount, payee, date, and category are exact. Ollama writes only the sentence between them. Code rejects a sentence with a number, an amount, a person, or a question. When TypeSafe is set, Jev also has to find that it invents nothing. A chat answer can use only numbers that appear in the budget.

**What leaves this computer.** TypeSafe receives check-in text, category names, and written replies to category cards. Ollama Cloud receives check-in text and, for a question, up to 30 purchases and 50 categories. Local Ollama keeps that on this computer. Telegram receives what Julius sends and what you write.

| Setting | Use |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Local bot token. Use a different bot from the Sprite, since a bot cannot poll while it has a webhook. |
| `TELEGRAM_CHAT_ID` | Your private chat. Julius ignores everyone else. |
| `TYPESAFE_API_KEY`, `TYPESAFE_MODEL` | Local key, and a model other than `jev-latest`. |
| `OLLAMA_MODEL`, `OLLAMA_MODE` | The model, and `local` (default) or `cloud`. |
| `OLLAMA_API_KEY`, `OLLAMA_URL` | Ollama Cloud key, and a local port other than 11434. |
| `TELEGRAM_GATEWAY_URL`, `TYPESAFE_GATEWAY_URL`, `OLLAMA_GATEWAY_URL` | Connector gateway URLs on a Sprite. |
| `TELEGRAM_WEBHOOK_SECRET` | 32 or more URL-safe characters that Telegram sends with each update. |

`bun run doctor` makes one real request to each configured provider. It sends no Telegram message.

### Telegram on a Sprite

A message or a scheduled wake starts the Sprite, so Julius answers without running all day. Telegram cannot sign in to Fly.io, so its webhook needs a public Sprite URL. Setup asks before it makes the URL public, confirms the inbox is closed, and makes the URL private again if it is not. With Telegram set, only `/telegram` and `/wake` answer. Each requires its own secret, and Julius acts only on messages from the paired owner in a private chat. The bot token stays in the connector.

Telegram resends an update until Julius accepts it. Julius records each one, so a resent update changes nothing. After a failed delivery, the next wake resumes at the first card that did not arrive. [Fly.io Custom API connector](https://fly.io/sprites/ecosystem/#use-sprites-with-custom-api) · [Telegram webhooks](https://core.telegram.org/bots/api#setwebhook) · [TypeSafe companion questions](https://docs.typesafe.ai/patterns/companion-noul) · [Ollama chat API](https://docs.ollama.com/api/chat)

## Chat with Julius

Use an installed Claude Code or Codex CLI on `PATH`, signed in with your Claude or ChatGPT account. Run either command from an interactive terminal.

```sh
bun run chat claude
bun run chat codex
```

Chat reads the edition's configured register and gives the selected provider a limited budget projection. The CLI may retain conversation history. `bun run snapshot` shows the date, month, register counts, and check-in text locally and needs no provider or account. Both commands use the same local fixture or Sprite Box adapter as the inbox and leave the inbox and register untouched.

## Private Sprite demo

The native Sprite partner demo runs the live workflow. These steps host the web inbox without Telegram and keep the Sprite URL private. For Telegram, use `bun run demo:setup sprite`.

Use a single-owner Sprites organization and a dedicated Sprite for the demo. Upload [the fictional register](fixtures/accounts.json) to a fictional Box account. Add Box in the Sprites Connectors dashboard, grant your demo Sprite access, and copy the connector ID and the numeric Box file ID. [Box setup](docs/box.md) · [Fly.io Box connector](https://fly.io/sprites/ecosystem/#use-sprites-with-box)

With the Sprites CLI signed in, set `SPRITE_NAME` to that Sprite's name and run these from the app directory on your computer.

```sh
sprite config update -s "$SPRITE_NAME" --url-auth sprite --private-access admins
sprite info -s "$SPRITE_NAME"
sprite exec -s "$SPRITE_NAME" -- mkdir -p /home/sprite/julius
sprite file push -s "$SPRITE_NAME" -r package.json bun.lock src vendor fixtures /home/sprite/julius/
sprite console -s "$SPRITE_NAME"
```

On the Sprite, work from `/home/sprite/julius`. Create `.env.sprite` with file permissions `0600`. Replace the example origin and IDs with the actual values. Use a random URL-safe scheduler secret of at least 32 characters. Keep it in this file and your scheduler's secret store.

```dotenv
APP_MODE=sprite
PORT=8080
SPRITE_ORIGIN=https://julius-example.sprites.app
BOX_CONNECTION_ID=conn_example
BOX_FILE_ID=123456
WAKE_TOKEN=replace_with_your_random_scheduler_secret
STATE_DB=/home/sprite/julius/state/inbox.sqlite
TIME_ZONE=America/Los_Angeles
AS_OF=2026-11-25
```

`AS_OF` pins the contest demo date. For live checks, remove it to use the current date in `TIME_ZONE`. Sprite mode always reads Box. The Sprite gateway supplies Box credentials. The register supports renewals alone or renewals with a budget. YNAB and Notion are unnecessary. [Fly.io Connectors](https://docs.fly.io/sprites/concepts/connectors)

From inside the Sprite, register the app as the HTTP service. Exit the console afterward so the Sprite can idle between scheduled requests.

```sh
cd /home/sprite/julius
bun install --frozen-lockfile
sprite-env services create julius-renewals \
  --cmd "$(command -v bun)" --args "--env-file=.env.sprite,src/server.ts" \
  --dir "$PWD" --http-port 8080
```

Open the HTTPS Sprite URL in a browser signed into Fly.io as the organization admin. Keep actions require that same browser origin and a matching inbox entry. The service relies on Sprite URL authentication for owner access. [Fly.io Sprite networking](https://docs.fly.io/sprites/concepts/networking) · [Fly.io Services](https://docs.fly.io/sprites/concepts/services)

### Public Sprite with App Login and PWA Web Push

To use the web inbox and `/chat` on a **public** Sprite URL (without needing Fly sign-in on your phone or a Telegram bot), enable App Login and Web Push in `.env.sprite`:

```sh
sprite config update -s "$SPRITE_NAME" --url-auth public
```

```dotenv
APP_MODE=sprite
PORT=8080
SPRITE_ORIGIN=https://julius-example.sprites.app
BOX_CONNECTION_ID=conn_example
BOX_FILE_ID=123456
WAKE_TOKEN=replace_with_your_random_scheduler_secret
APP_PASSWORD=replace_with_a_strong_owner_password
WEB_PUSH_ENABLED=true
STATE_DB=/home/sprite/julius/state/inbox.sqlite
TIME_ZONE=America/Los_Angeles
```

* **App Login:** Setting `APP_PASSWORD` (at least 12 characters) puts `/`, `/chat`, `/keep/*`, `/budget/*`, and `/push/*` behind `/login` with an `HttpOnly` signed session cookie (`julius_session`). Changing `APP_PASSWORD` invalidates existing sessions.
* **PWA Web Push:** Setting `WEB_PUSH_ENABLED=true` auto-generates and stores VAPID keys in SQLite (or run `bun run vapid` to pin `WEB_PUSH_PUBLIC_KEY` and `WEB_PUSH_PRIVATE_KEY` in `.env.sprite`). Open the app, sign in, and tap **Enable push alerts** (on iPhone/iPad, use Safari's **Share → Add to Home Screen** first and open Julius from your Home Screen).
* **Proactive wakes:** Schedule a periodic `POST "$SPRITE_ORIGIN/wake"` with `-H "X-Wake-Token: $WAKE_TOKEN"`. When new check-ins arrive, Julius sends an encrypted Web Push notification that opens straight to `/chat`.

### Schedule the wake from outside the Sprite

Run this POST from an external scheduler, for example daily at 9 a.m. in the owner's time zone. Use the exact HTTPS URL from `sprite info` as `SPRITE_ORIGIN`. Inject the Sprites organization token as `SPRITES_TOKEN` and the app's wake secret as `WAKE_TOKEN`. The first authenticates to Fly's private URL. The second authenticates to Julius.

```sh
curl --fail-with-body --silent --show-error --max-time 40 --retry 2 --retry-max-time 90 \
  -X POST "$SPRITE_ORIGIN/wake" \
  -H "Authorization: Bearer $SPRITES_TOKEN" \
  -H "X-Wake-Token: $WAKE_TOKEN"
```

The request wakes the Sprite and its registered HTTP service. Success is HTTP 200 with a JSON `created` count for newly inserted renewal and budget check-ins. Run once, save an answer in the inbox, then repeat the request after the Sprite idles. The saved answer remains on disk. [Fly.io private URL authentication](https://docs.fly.io/sprites/concepts/networking#url-authentication) · [Fly.io token setup](https://docs.fly.io/sprites/cli/authentication#cicd-authentication)

### Optional Slack DM

In the Sprites Connectors dashboard, authorize **Slack (Bot)** with `chat:write` and grant the demo Sprite access. Open a direct conversation in Slack with the bot and use that conversation's `D…` ID. Set these two variables in `.env.sprite`. Use the gateway base in the connector dashboard and the forwarded path for Slack's `chat.postMessage` method.

```dotenv
SLACK_GATEWAY_URL=https://api.sprites.dev/v1/gateway/slack-bot/conn_example/api/chat.postMessage
SLACK_DM_ID=D0123456789
```

Julius saves each new batch of renewal and budget cards and its notification in the same SQLite transaction. After a successful register read, an authorized wake attempts pending batches, including after a restart. Each DM contains only the count of current, unanswered cards in its batch and the private inbox link. Julius skips batches with no remaining cards.

A wake that attempts delivery reports `reachout: "sent"`, `"simulated"` in local mode, or `"failed"` if any attempt failed. Failed batches retry on later wakes, up to three attempts total. A two-minute SQLite claim prevents overlapping wakes from sending the same batch at once and lets a later wake recover interrupted attempts. The wake response includes `reachoutExhausted` when the configured destination has batches that ran out of attempts. Their cards remain in the inbox.

Slack does not document a delivery idempotency guarantee for `chat.postMessage`. The retry can send a duplicate if Slack accepted the message before a timeout or before Julius recorded the result. Use Slack or Telegram, not both. Leave both Slack variables unset for inbox-only delivery. New cards created without a configured destination receive no notification, and pending batches are scoped to their original destination. Local mode simulates delivery. [Fly.io Slack connector](https://fly.io/sprites/ecosystem/#use-sprites-with-slack-bot) · [Slack chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/)

## Vendored SDK

This Bun workspace pins the sibling Julius Money SDK's `@julius-money/core`, `@julius-money/adapters` and `@julius-money/operator` at version `0.0.1`. It contains their source and manifests verbatim. To identify this snapshot, hash the files from the app root.

```sh
shasum -a 256 vendor/sdk/core/package.json vendor/sdk/core/src/*.ts \
  vendor/sdk/adapters/package.json vendor/sdk/adapters/src/*.ts \
  vendor/sdk/operator/package.json vendor/sdk/operator/src/*.ts | shasum -a 256
```

Expected SHA-256: `a89a62e47fdc6c60fc6c2aea3564096857b25321d298e55041e92a1d54d02208`.

To refresh, select a checked SDK revision. Copy each package manifest and synchronize its `src/` directory into the corresponding vendor folder. Update the recorded versions and checksum, regenerate `bun.lock` with `bun install`, then run the frozen install, typecheck, and tests in a fresh app copy.

```sh
for pkg in core adapters operator; do
  cp "../JuliusMoneySdk/packages/$pkg/package.json" "vendor/sdk/$pkg/package.json"
  rsync -a --delete "../JuliusMoneySdk/packages/$pkg/src/" "vendor/sdk/$pkg/src/"
done
```

Verify from a fresh app copy with `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, `bun run snapshot`, and `bun --no-env-file run build:public-demo`. Provider tests use fake HTTP servers, setup tests use a fake Sprites CLI, and chat tests use fake CLI binaries.

## Submission scope

The public walkthrough gives judges a browser-only sample. The standalone repository lets them inspect and run the proprietary source with fictional data. The live Sprite inbox and Box account are private. See [the rights notice](NOTICE).

Build during November 23–29, 2026. Prepare the code link, a short demo, a public post tagging @flydotio, and a short description. The team's target is noon Pacific on November 29, ahead of the Sunday night cutoff. [Fly.io Hacksgiving rules](https://fly.io/hacksgiving/)
