# Julius Money for Hacksgiving

Julius reads a register from Box on a Fly.io Sprite. He asks if an upcoming subscription is still worth it, checks in on recent and uncategorized purchases, and flags spending that needs a budget readjustment. A push notification says something is waiting. The owner answers in a private web inbox and asks questions in a web chat, where Ollama gives Julius his voice. For a charge with no category, a decision model suggests one from the budget's own list: TypeSafe AI's Jev, Clef on Ollama Cloud, or an open model on your computer. The owner approves it, picks another, or talks it over.

## Public Hacksgiving demo site

[hacksgiving.julius.money](https://hacksgiving.julius.money/) is the submission address. The main page is a scrolling explainer for judges: a DoorDash order against a home-cooked dinner, an HBO renewal alongside Netflix, a gas overage that has to come out of another category, a month that finishes on budget, and a chat answer with charts. Each scene shows the charge or overage, Julius's response, and an illustrative user reply, and links to a page that walks through the connectors behind it: `/stories/delivery`, `/stories/streaming`, `/stories/reallocation`, `/stories/goals`, and `/stories/data`. Those pages quote the check-in the register produces and say what each connector does, what TypeSafe checked, and what needs an approval. Its [fictional savings scenarios](src/public-demo/scenarios.ts), dated November 25, 2026, use the same vendored SDK selection rules as the inbox, with curated dialogue. All example prices are fictional USD amounts. The dinner cost is a sample ingredient estimate per serving, excluding equipment and time. The categories that can cover the gas overage are the sample household's choice.

The final calls to action link to the hosted demo at <https://hacksgiving.julius.money/web>, also from a local copy, and to [the repository](https://github.com/spenserhale/JuliusMoneyHacksgiving) for installation and setup. To run both pages locally with Bun:

```sh
bun install --frozen-lockfile
bun run demo:web
```

This builds the submission assets, then starts on port 8080 (set `PORT` to use another). Open `/` for the story. `/web` asks for a shared password, then opens the app: the inbox, chat, catch-up, and the activity log. Each visitor gets their own copy, and **Reset demo** puts it back. The password is `Hacksgiving` unless `PUBLIC_DEMO_PASSWORD` in the environment file sets another one, the same way the personal edition keeps its settings in an environment file. Local mode uses [the sample month](src/public-demo/sample-month.ts) the stories tell, unless `REGISTER_PATH` or `BUDGET_PATH` names another. Catch-up works on [the fictional plan](fixtures/ynab-demo.json), whatever YNAB settings the file holds. Configure Ollama with the existing `OLLAMA_MODEL` and local/cloud settings to enable questions, `DECISION_PROVIDER` for category suggestions, and `AGENT_MODEL` to let chat propose changes. Without them, check-ins and catch-up still work. To configure your own providers, run `bun run demo:setup local` in your terminal. [How the web demo works](docs/specs/web-demo.md)

### Cloudflare Worker and local preview

In production, the Worker serves the walkthrough at `/` and sends judge requests at `/web` to the dedicated Sprite, which runs the app. It uses the fictional register as of November 25, 2026.

Build and run the local Worker preview with Wrangler 4:

```sh
bun run build:public-demo
wrangler deploy --config wrangler.toml --env fixture --dry-run
CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false wrangler dev --config wrangler.toml --env fixture --local --ip 127.0.0.1
```

Open <http://127.0.0.1:8787/> for the walkthrough. Its links open the hosted demo. The app cannot run inside the Worker, so `/web` in this preview points to `bun run demo:web`. Static assets come from `dist/public-demo/`.

A push to `main` on GitHub deploys the Worker and its static pages to `hacksgiving.julius.money`. [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) runs `bun run typecheck && bun test && bun run build:public-demo`, then `wrangler deploy`. If a check fails, nothing is deployed. Other branches do not build. A push does not update the judge Sprite. When the Worker needs a change there, update the Sprite before pushing.

To publish by hand instead, from a Cloudflare account with access to the `julius.money` zone:

```sh
bun run build:public-demo && wrangler deploy --config wrangler.toml --env=""
```

Cloudflare adds its Web Analytics script to each page. [policy.ts](src/public-demo/policy.ts) allows that one outside script and its report to `/cdn-cgi/rum`.

`wrangler.toml` attaches `hacksgiving.julius.money` as the custom domain for `julius-money-hacksgiving`.

### Dedicated judge Sprite with live replies

The production Worker forwards the pages, forms, and app assets listed in [web-routes.ts](src/public-demo/web-routes.ts) to `julius-hacksgiving` and answers 404 to the rest. The Sprite checks the Worker secret on every request and accepts forms only from `https://hacksgiving.julius.money`. A successful password form sets a secure, HTTP-only cookie that names the visitor's copy and is signed. Set `PUBLIC_DEMO_PASSWORD` on the Sprite. The judge demo uses `Hacksgiving`, which the password page hints at. Change the hint in `src/public-demo/web-page.ts` if you change the password.

Give only the dedicated judge Sprite access to an Ollama Cloud connector. Copy its gateway base URL from the connector details, leaving off `/api/chat`. The gateway supplies the provider credential. Judge mode reads only [the sample month](src/public-demo/sample-month.ts) the stories tell and uses the selected Ollama model for chat. `AGENT_MODEL` lets chat propose changes, on the same connector. `DECISION_PROVIDER=typesafe` with `TYPESAFE_GATEWAY_URL` adds category suggestions. Both are optional. The private owner setup is documented separately below. [Fly.io Ollama Cloud connector](https://fly.io/sprites/ecosystem/#use-sprites-with-ollama-cloud)

On the judge Sprite, create `/home/sprite/.config/julius-judge/service.env` with permissions `0600` and these settings. Supply a real connector URL and the same random secret in both the Sprite environment and the Worker secret store. Use 32 to 256 URL-safe characters for the secret.

```dotenv
APP_MODE=judge
PORT=8081
PUBLIC_DEMO_ORIGIN=https://hacksgiving.julius.money
PUBLIC_DEMO_RATE_DB=/home/sprite/.config/julius-judge/limits.sqlite
PUBLIC_DEMO_PASSWORD=Hacksgiving
JUDGE_PROXY_SECRET=<shared-random-secret>
OLLAMA_GATEWAY_URL=https://api.sprites.dev/v1/gateway/ollama/<connector-id>
OLLAMA_MODEL=gemma4:31b
AGENT_MODEL=mimo-v2.6-flash
DECISION_PROVIDER=typesafe
TYPESAFE_GATEWAY_URL=https://api.sprites.dev/v1/gateway/<connector-type>/<connector-id>
AS_OF=2026-11-25
```

Install dependencies and register the judge service from inside the dedicated Sprite. It shares the Sprite with the full app, so it listens on 8081 and `julius-front` holds the address. Set `PORT=8081` in `service.env`, and copy the app to `/home/sprite/julius` with its own `.env.sprite` using `PORT=8082` and `DEMO_HOUSEHOLD=on`. [How the two share it](docs/specs/hosted-sprites.md)

```sh
cd /home/sprite/julius-hacksgiving && bun install --frozen-lockfile
sprite-env services create julius-judge --cmd "$(command -v bun)" \
  --args "--env-file=/home/sprite/.config/julius-judge/service.env,src/public-demo/server.ts" --dir "$PWD"
cd /home/sprite/julius && bun install --frozen-lockfile
sprite-env services create julius-app --cmd "$(command -v bun)" --args "--env-file=.env.sprite,src/server.ts" --dir "$PWD"
sprite-env services create julius-front --cmd "$(command -v bun)" --args "--no-env-file,src/front.ts" \
  --dir "$PWD" --needs julius-judge,julius-app --http-port 8080
```

After the service starts, set the dedicated Sprite's URL authentication to **Public** so the Worker can reach the app's secret check. Keep the owner Sprite's private URL. [Fly.io URL authentication](https://docs.fly.io/sprites/concepts/networking#url-authentication)

The top-level `[vars]` in `wrangler.toml` records the production upstream. If you replace the judge Sprite, update that value to the exact HTTPS URL shown by `sprite info -s julius-hacksgiving`. Set the Worker secret once, and again when rotating it. Wrangler prompts for the value. Deploys from GitHub keep it.

```sh
bun run build:public-demo
wrangler secret put JUDGE_PROXY_SECRET --config wrangler.toml --env=""
wrangler deploy --config wrangler.toml --env=""
```

Confirm the native Sprite's `/web` returns HTTP 403 without the secret. On the judge site, confirm `/` serves the walkthrough, `/web` accepts the demo password, the inbox takes an answer, catch-up files one, and chat can answer a question about the sample budget.

Each visitor IP gets 20 authenticated chat attempts per rolling hour and can start 60 copies of the app. The service accepts up to 120 attempts total per rolling hour and three simultaneous chats. It returns HTTP 429 with `Retry-After` before calling Ollama when a limit applies. With `AGENT_MODEL`, one question can take several model calls. The Worker copies Cloudflare's connecting IP into a private proxy header. SQLite keeps hashed visitor keys and attempt times across service restarts. Use a persistent filesystem for the database. Questions are limited to 1,000 characters. A visitor's answers, questions, and replies are kept in their copy, in `visitors/` beside the limits database. **Reset demo** deletes a copy, and so does the first visit after it has sat 12 hours. The model provider may retain requests under its own policies.

### Build only the explanation

Build the site from a fresh copy with Bun 1.4.4.

```sh
bun install --frozen-lockfile
bun --no-env-file run build:public-demo
```

The build writes to `dist/public-demo/`. It includes only the static explanation, browser scripts, CSS, and approved brand exports. To view just the explanation locally:

```sh
python3 -m http.server 8081 --bind 127.0.0.1 --directory dist/public-demo
```

Open <http://127.0.0.1:8081/>. The explanation runs without app configuration, a database, or provider access. Its call to action opens the hosted demo. The private inbox below remains separate. [Julius Money](https://julius.money/) · [Documentation](https://docs.julius.money/)

## Animated face in the public demo

The public hero steps through four lines from the stories, and his face changes with each one: a welcome that turns into the look, thinking about the HBO renewal, surprise then concern at the gas overage, and a smile for the month on budget. It has a Pause button. Each homepage story has a looping clip of the chat, built from HTML and the CSS keyframes in [clips.css](src/public-demo/clips.css), after [CSS feature clips](https://stepshots.com/css-feature-clips). The clips copy the look of `/chat`. The two that a notification opens play on a phone drawn in [phone.ts](src/public-demo/phone.ts): the DoorDash check-in from its lock screen, and the month's end from its home screen, where Julius is installed as an app. The phone's status bar, badge, and keyboard are part of the illustration. The clips run on one 14-second timeline (17 seconds for a clip that ends in the inbox, and 18 for the chart clip, which uses the chat's own renderer), rest while off screen, and have a Pause button. With reduced motion they hold the last frame. [landing.ts](src/public-demo/landing.ts) plays each clip's face on its own cues in [clips.ts](src/public-demo/clips.ts): he is surprised when the DoorDash charge lands, concerned when gas runs past its plan, thinking while you type and he checks, and neutral once the inbox takes the answer. Only the month that finished on budget gets the pleased face. They are scripted illustrations, except that an approval question, its result, and the month-end message are the app's own words. In the live chat, "Chat about this" opens with the check-in, and no budget result changes his face. In the inbox he smiles once nothing is waiting. In `/web`, the face is centered above the conversation and changes to thinking only after a valid question is submitted. The new success or error page returns it to skeptical; restoring a page from browser history clears its pending state. Reduced-motion settings disable the movement while retaining the expression changes in `/web`; the hero keeps its first line, and each clip keeps its last face.

The rig is bundled into the existing browser modules and uses an external `face.css` to preserve the strict content security policy. The approved PNG remains a fallback if JavaScript is unavailable. Runtime sources are vendored under `src/public-demo/brand/rig/`, so a standalone checkout builds without the shared branding folder.

## Two-minute local demo

Use Bun 1.4.4 (the verified version) and run from this directory.

```sh
bun install --frozen-lockfile
bun run demo
```

The demo starts the inbox in local mode, sends the request a scheduler would send, prints the simulated notification, and keeps running until you press Ctrl-C. It reads the fictional register and uses November 25, 2026 as today. It always runs locally, even if `APP_MODE` is set.

1. On a fresh database, the terminal reports five new cards. Open the inbox URL it prints, normally <http://127.0.0.1:8080>. If port 8080 is busy, the demo uses the next open port through 8089. Set `PORT` to choose one.
2. Keep Movie Club, approve **Books** for Juniper Books, or acknowledge a budget card. Groceries is **$23.45** over budget. Julius shows the latest Groceries purchase and asks how you want to cover the difference.
3. Stop the demo and run it again. It finds nothing new, and the renewal and budget answers are still saved. Set `STATE_DB` to a fresh file for another first-run demo.

To run the two steps separately, start the inbox with `APP_MODE=local bun run start`. In another terminal, send the wake request to the URL it prints. The local loopback demo uses this fixed token. If port 8080 is busy, `start` uses the next open port through 8089. Set `PORT` to choose one.

```sh
curl --fail-with-body -X POST http://127.0.0.1:8080/wake \
  -H 'X-Wake-Token: hacksgiving-local-demo'
```

The first response on a fresh database is `{"created":5,"reachout":"simulated"}`. A repeat returns `{"created":0}`.

The default SQLite file is `state/inbox.sqlite`. A successful wake commits both kinds of check-in together. Renewal reminders use a seven-day window and the earlier of the renewal date or known cancellation cutoff.

Budget cards use the current snapshot month. Recent purchases prompt for up to three days, and uncategorized purchases get a stale reminder starting at three days. Julius refreshes unanswered cards when the evidence changes. A recent purchase ages out, an uncategorized purchase can become stale, and an overage clears when the balance is back at zero or above. Open cards expire when the register stops supplying their month. Saved answers remain as history for that check-in. Responses and category suggestions stay in SQLite. The register and budget are read-only.

Use `REGISTER_PATH=/path/to/accounts.json` with any local command to read another register. Set `AS_OF=YYYY-MM-DD` to test a different day. See the [register format](docs/box.md).

## Set up decisions and Ollama

```sh
bun run demo:setup
```

Setup opens a page in your browser. Paste each key there. The page keeps what you paste in the browser, then gives you one command to paste into a second terminal in this folder. That command saves the keys and finishes setup. When you host Julius on a Fly.io Sprite, it also creates the Ollama Cloud and TypeSafe connectors. The terminal interview remains: `bun run demo:setup local` or `bun run demo:setup sprite`.

After a local setup, run `bun run demo`.

### Set up with an AI agent

Paste this into Claude Code, Codex, Cursor, or another coding agent opened in this folder.

```text
Set up the Julius Money demo for me. Read .agents/skills/julius-demo-setup/SKILL.md and follow it.
Tell me everything you need from me in one message.
Never ask me to paste a token or key into this chat. Ask me before you add an approval flag.
```

Agents use `--json`, which never prompts. It exits 2 with a `needs` list when a person has to do something, such as create a key or approve a public URL. Progress is saved between runs.

### What each provider does

| Provider | Job | On this computer | On a Sprite |
| --- | --- | --- | --- |
| Web Push | Says how many check-ins are waiting, and opens the chat | `WEB_PUSH_ENABLED=true` | `WEB_PUSH_ENABLED=true` with App Login |
| TypeSafe AI or Ollama | Decides: suggests a category for a charge that has none | API key in `.env`, or an open model in local Ollama | TypeSafeAI or Ollama Cloud connector |
| Ollama | Answers in the web chat | Local Ollama, or Ollama Cloud with `OLLAMA_MODE=cloud` | Ollama Cloud connector |
| Box | Holds the register | The bundled fixture | Box connector |
| Pinecone | Remembers payees and finds similar purchases | Off. The budget adapter compares payees. Nothing is sent | Optional. `PINECONE=on` and a connector |

Julius needs none of them to be up. If the decision model fails, he lists the categories without a suggestion. If it answers but neither probability clears 70%, the speaking model may name one category and show no percentage. If Ollama fails or breaks a rule on a check-in, he uses his template. In the web chat, a failure says what went wrong and links to the [steps that fix it](https://docs.julius.money/operate/fix-chat/).

**A decision model decides.** After each wake, every open charge without a category sends it the check-in text and the category names your budget adapter lists: YNAB, a Box budget file, or the register. Hidden and card payment categories are left out. The inbox shows its answer under **Categories to approve**, with **Approve**, a list of the other categories, and **Chat about this**. In that chat, what you say about the charge goes to the decision model too, and Julius offers the category it points to. Nothing is written down until you approve it, and approving saves it in the inbox. It does not change YNAB or Box. A companion question asks whether any category fits. Julius marks a suggestion only when both probabilities are above 70%. Below that, the speaking model may put one listed category first, with no percentage, and a written reply can file that name. You can always press a different category. Jev on TypeSafe is the recommended decision model. Clef on Ollama Cloud is the alternative.

When the same month already has a categorized purchase with a similar payee, Julius lists the nearest ones under the check-in. `CHEVRON 0203841` can sit next to `CHEVRON 0099122` even though the store numbers differ. The budget file and YNAB adapters scan that month and return the matches. Those lines are part of the check-in the decision model already reads. They do not file the category, and nothing is written back to YNAB or Box. Pinecone is off unless a Sprite sets `PINECONE=on` and a connector id. Then Julius stores those payees in Pinecone and searches by meaning, so a different brand in the same kind of shop can surface too. If Pinecone is off, errors, or returns nothing, the adapter's matches stay.

**Ollama speaks.** The receipt and the question stay in code, so the amount, payee, date, and category are exact. The web inbox shows them as written. The Telegram adapter lets Ollama write the sentence between them. Code rejects a sentence with a number, an amount, a person, or a question. When a decision model is set, it also has to find that the sentence invents nothing. A Telegram or judge-demo answer can use only numbers that appear in the budget. The web chat shows the model's answer and adds a note when it names an amount the budget does not state. The decision model does not check web chat answers.

**What leaves this computer.** A hosted decision model, from TypeSafe or Ollama Cloud, receives check-in text, category names, written replies to category cards, and generated lines with the text they came from. For a question, that text is up to 30 purchases and 50 categories. Ollama Cloud receives the same when it speaks. A local decision model and a local voice keep their part on this computer. Each is chosen separately, and a local choice refuses a `:cloud` model. Payee names, dates, amounts, currencies, category names, and transaction IDs from that month's budget are upserted to Pinecone only when a Sprite has `PINECONE=on` and `PINECONE_CONNECTION_ID`. Leaving `PINECONE` unset, or setting it to `off`, sends nothing and still fills the check-in from the budget adapter. A push notification carries the number of check-ins through the browser's push service, encrypted. The Telegram adapter, when configured, sends Telegram what Julius sends and what you write.

| Setting | Use |
| --- | --- |
| `OWNER_NAME` | Your first name. Julius greets you by it on the login page, inbox, and chat, and the chat's system prompt tells him to call you that. The bundled demo register and `/web` use Chris, a fictional person. The login page shows the name before sign-in, so leave it unset on a public URL if that matters to you. |
| `WEB_PUSH_ENABLED` | `true` to offer push alerts in the app. [App Login and Web Push](#public-sprite-with-app-login-and-pwa-web-push) |
| `DECISION_PROVIDER`, `DECISION_MODEL` | Who decides: `typesafe` (recommended), `ollama-cloud`, `ollama-local`, or `off` until chosen. The model defaults to `jev-latest`, `clef`, or `nimble`. |
| `OLLAMA_MODE`, `OLLAMA_MODEL` | Who speaks: `local` (default on this computer) or `cloud`. A new cloud setup uses `mimo-v2.6-flash`. Nothing is generated without a model. With Ollama Cloud, the brain button in the web chat can send a question to a stronger model: Good is `OLLAMA_MODEL`, Better is `deepseek-v4.1-flash`, and Best is `kimi-k3.1-pro`, both at max thinking. |
| `TYPESAFE_API_KEY`, `OLLAMA_API_KEY`, `OLLAMA_URL` | Keys for hosted models on a local run, and a local Ollama port other than 11434. A stored key sends nothing until a provider is chosen. |
| `TYPESAFE_GATEWAY_URL`, `OLLAMA_GATEWAY_URL` | Connector gateway URLs on a Sprite. |
| `PINECONE`, `PINECONE_CONNECTION_ID`, `PINECONE_INDEX` | Sprite only, and off by default. Set `PINECONE=on` with the connector ID to search Pinecone. The index defaults to `julius-hacksgiving`. `PINECONE_CLOUD` and `PINECONE_REGION` default to `aws` and `us-east-1` when Julius has to create that index. `PINECONE=off`, or no connector ID, keeps the budget adapter's matches. |

`bun run doctor` makes real requests to each configured provider. It sends no message.

### Swap the decision model

Jev, Clef, and Ollama's open decision models answer the same [System One API](https://docs.ollama.com/api/systemone), so [one adapter](src/decision.ts) serves all of them. Only the address, key, and option limit differ. To add a provider that speaks it, add an entry there and its address in [config.ts](src/config.ts).

```sh
bun run demo:setup local --decision ollama-cloud
bun run demo:setup local --decision ollama-local --decision-model tev1
```

| Provider | Models | Needs |
| --- | --- | --- |
| `typesafe` | `jev-latest` | TypeSafe key, or the TypeSafeAI connector on a Sprite |
| `ollama-cloud` | `clef` | Ollama key with a paid plan or credits, or the Ollama Cloud connector on a Sprite |
| `ollama-local` | `nimble`, `clef-flash`, `tev1`, or another [decision model](https://ollama.com/search?c=decision) | Ollama 0.35 or later and the pulled model. Not available on a Sprite. |

Models disagree, and the 70% rule was published for Jev. Try one before you rely on it. Doctor asks four fictional questions with known answers: a bookstore, a purchase that fits no category, a plain remark, and an invented fact.

```sh
DECISION_PROVIDER=ollama-local DECISION_MODEL=nimble bun run doctor
```

On 13 fictional charges and 15 generated lines, run through local Ollama 0.40.19 on an M2 Max:

| Model | Right suggestions | Wrong suggestions | Invented lines let through | Doctor |
| --- | --- | --- | --- | --- |
| `nimble` (9 GB) | 13 of 13 | 0 | 0 of 7 | 4 of 4 |
| `clef-flash` (12 GB) | 13 of 13 | 0 | 1 of 7 | 4 of 4 |
| `tev1` (4 GB) | 11 of 13 | 0 | 1 of 7 | 4 of 4 |
| `laya` (1 GB) | Not scored | Not scored | 7 of 7 | 2 of 4 |

A charge with no clear category counts as right when Julius suggests nothing. These are small samples. Use `laya` only to see doctor catch a poor fit. Jev and Clef on Ollama Cloud have not been scored here.

A budget with more categories than a local model accepts (24) takes two requests. The first keeps the strongest of each group. Every category can still be picked.

<details>
<summary>Telegram adapter (off for the hackathon)</summary>

The adapter stays in the code for later. Julius uses it only when its settings are present, and then it replaces Web Push. Local setup pairs it only when `.env` already has a bot token. Sprite setup never uses it, and turns off a pairing saved by an earlier setup. For the web inbox on a Sprite, use [App Login and Web Push](#public-sprite-with-app-login-and-pwa-web-push) instead.

| Setting | Use |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Local bot token. Use a different bot from the Sprite, since a bot cannot poll while it has a webhook. |
| `TELEGRAM_CHAT_ID` | Your private chat. Julius ignores everyone else. |
| `TELEGRAM_GATEWAY_URL` | Connector gateway URL on a Sprite. |
| `TELEGRAM_WEBHOOK_SECRET` | 32 or more URL-safe characters that Telegram sends with each update. |

A message or a scheduled wake starts the Sprite, so Julius answers without running all day. Telegram cannot sign in to Fly.io, so its webhook needs a public Sprite URL. Setup asks before it makes the URL public, confirms the inbox is closed, and makes the URL private again if it is not. With Telegram set, only `/telegram` and `/wake` answer. Each requires its own secret, and Julius acts only on messages from the paired owner in a private chat. The bot token stays in the connector.

Julius saves each update, answers Telegram, and then handles it. A resent update changes nothing. A failure retries from the saved copy, four tries in all, and then waits on `/activity`. After a failed delivery, the next wake resumes at the first card that did not arrive. [Fly.io Custom API connector](https://fly.io/sprites/ecosystem/#use-sprites-with-custom-api) · [Telegram webhooks](https://core.telegram.org/bots/api#setwebhook) · [TypeSafe companion questions](https://docs.typesafe.ai/patterns/companion-noul) · [Ollama chat API](https://docs.ollama.com/api/chat)

## Let Julius act, with your approval

Set an agent model and chat becomes a run: Julius can search the month, check the register, and ask to make a change. Add `CHANGES=approve` and an approved change happens.

```sh
OLLAMA_MODE=cloud OLLAMA_MODEL=mimo-v2.6-flash AGENT_MODEL=deepseek-v4.1-flash CHANGES=approve STATE_DB=state/agent-demo.sqlite bun run start
```

This uses `OLLAMA_API_KEY` from `.env`. In `/chat`, say "Cover the groceries overage from dining." Julius asks in the inbox, with Approve and Deny. `OLLAMA_MODEL` is the backup when the agent model fails. Nothing changes before Approve, and nothing can be changed with `CHANGES` off, the default. `/activity` shows each run's steps, tokens, and time, and any job that could not finish.

An approved change is kept in Julius's database, and the budget file or YNAB plan stays as it was. Only a Sprite that sets `YNAB_WRITE_PLAN_ID` to the same value as `YNAB_PLAN_ID` edits YNAB, and then only that one purchase or those two categories. A question waits up to seven days. If a change finishes after you leave the page, Web Push says so without naming an amount. Telegram, when it is set, shows the same Approve and Deny buttons.

The agent model receives the same facts as a chat answer, plus the purchases it searches for. [How it works](docs/specs/agent.md) · [What Julius remembers](docs/memory.md) · [Why changes need a yes](docs/decisions/0006-model-proposed-changes.md)

</details>

## Chat with Julius

Use an installed Claude Code or Codex CLI on `PATH`, signed in with your Claude or ChatGPT account. Run either command from an interactive terminal.

```sh
bun run chat claude
bun run chat codex
```

Chat reads the edition's configured register and gives the selected provider a limited budget projection. The CLI may retain conversation history. `bun run snapshot` shows the date, month, register counts, and check-in text locally and needs no provider or account. Both commands use the same local fixture or Sprite Box adapter as the inbox and leave the inbox and register untouched.

## Private Sprite demo

The native Sprite partner demo runs the owner's Box workflow. These steps host the web inbox on a separate private Sprite. The setup command's legacy default Sprite is `julius-demo`. The production `julius-hacksgiving` Sprite belongs to the public demo. Use a different one.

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

`AS_OF` pins the contest demo date. For live checks, remove it to use the current date in `TIME_ZONE`. Sprite mode always reads renewals from Box. The Sprite gateway supplies those credentials. The register can include a budget. Set `BOX_BUDGET_FILE_ID` when the categories live in their own standard or custom budget file. Set `YNAB_CONNECTION_ID` and `YNAB_PLAN_ID` when they live in a YNAB plan behind a Sprites custom API connector. Use one of those, not both. Locally, set `BUDGET_PATH` to a budget file. [Box budget file](docs/box.md) · [Fly.io Connectors](https://docs.fly.io/sprites/concepts/connectors)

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

`bun run demo:setup sprite` sets this up: it makes an app password, saves it in `.env.sprite` as `APP_PASSWORD`, turns on Web Push, and makes the URL public only after you approve it. It makes the URL private again if the address does not ask for the password. To do it by hand:

To use the web inbox and `/chat` on a **public** Sprite URL (without needing Fly sign-in on your phone), enable App Login and Web Push in `.env.sprite`:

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
* **Reaching out first:** Deploy the heartbeat below. Julius sends an encrypted Web Push alert when he has a reason to speak, and it opens the place to answer.

### Give Julius a heartbeat

A Sprite sleeps until something calls it, and Sprites have no scheduler. `julius-heartbeat` is a Cloudflare Worker that calls `/wake` once an hour from 8 a.m. to 10 p.m. Pacific. It has no web address. Julius decides whether there is anything worth saying. [When he speaks first](docs/specs/outreach.md)

Remove `AS_OF` from the Sprite's `.env.sprite` first and restart the service, or his calendar never moves. Then, from this directory with Wrangler 4 signed in:

```sh
bun run heartbeat:setup --sprite "$SPRITE_NAME"
```

It reads `SPRITE_ORIGIN` and `WAKE_TOKEN` from `.env.sprite`, wakes Julius once to prove them, deploys `julius-heartbeat-…`, and stores both as Worker secrets. It prints neither. The first run can take 15 minutes to start, and the inbox shows when Julius last looked. The setup page's last step has a prompt that lets Claude, ChatGPT, or a coding agent do this with you. A private Sprite URL also needs a Sprites token in `SPRITES_TOKEN`, which can control every Sprite in that organization. A public URL with `APP_PASSWORD` needs none. [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

See the schedule without waiting for it:

```sh
bun run rhythm 30
```

To stop it, run `wrangler delete --config wrangler.heartbeat.toml --name julius-heartbeat-NAME`.

#### Another scheduler

Any scheduler can send the same request. `SPRITES_TOKEN` is only for a private Sprite URL.

```sh
curl --fail-with-body --silent --show-error --max-time 110 --retry 2 \
  -X POST "$SPRITE_ORIGIN/wake" \
  -H "Authorization: Bearer $SPRITES_TOKEN" \
  -H "X-Wake-Token: $WAKE_TOKEN"
```

Success is HTTP 200 with a JSON `created` count for newly inserted check-ins. [Fly.io private URL authentication](https://docs.fly.io/sprites/concepts/networking#url-authentication) · [Fly.io token setup](https://docs.fly.io/sprites/cli/authentication#cicd-authentication)

### Optional Slack DM

In the Sprites Connectors dashboard, authorize **Slack (Bot)** with `chat:write` and grant the demo Sprite access. Open a direct conversation in Slack with the bot and use that conversation's `D…` ID. Set these two variables in `.env.sprite`. Use the gateway base in the connector dashboard and the forwarded path for Slack's `chat.postMessage` method.

```dotenv
SLACK_GATEWAY_URL=https://api.sprites.dev/v1/gateway/slack-bot/conn_example/api/chat.postMessage
SLACK_DM_ID=D0123456789
```

Julius saves each new batch of renewal and budget cards and its notification in the same SQLite transaction. After a successful register read, an authorized wake attempts pending batches, including after a restart. Each DM contains only the count of current, unanswered cards in its batch and the private inbox link. Julius skips batches with no remaining cards.

A wake that attempts delivery reports `reachout: "sent"`, `"simulated"` in local mode, or `"failed"` if any attempt failed. Failed batches retry on later wakes, up to three attempts total. A two-minute SQLite claim prevents overlapping wakes from sending the same batch at once and lets a later wake recover interrupted attempts. The wake response includes `reachoutExhausted` when the configured destination has batches that ran out of attempts. Their cards remain in the inbox.

Slack does not document a delivery idempotency guarantee for `chat.postMessage`. The retry can send a duplicate if Slack accepted the message before a timeout or before Julius recorded the result. Leave both Slack variables unset for inbox-only delivery. New cards created without a configured destination receive no notification, and pending batches are scoped to their original destination. Local mode simulates delivery. [Fly.io Slack connector](https://fly.io/sprites/ecosystem/#use-sprites-with-slack-bot) · [Slack chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/)

## Catch up on YNAB

Open `/catch-up` while the local demo runs. Julius counts the charges with no category, or one nobody approved, and asks how far back to go. Then he asks five questions a day, one merchant at a time, and stops. **Keep going** adds five. **Undo** puts back what YNAB had. The local demo uses [a fictional plan](fixtures/ynab-demo.json) served inside the process, so an answer runs the same request that files a category in YNAB. No model is called.

Set `WEB_PUSH_ENABLED=true` and accept push alerts on the page. A wake sends at most one catch-up alert a day between 08:00 and 22:00, and one a week after three go unanswered. The alert names no payee or amount. Catch-up does not use Telegram. [Behavior](docs/specs/ynab-catch-up.md)

Open `/demo-data` to start over, add a charge, skip to tomorrow, or send the day's alert. For a pure demo, do nothing: the built-in plan is what starts when no YNAB plan is set. To see the answers land in YNAB, make an empty plan in a separate YNAB account, put the settings below in a private `.env.ynab-demo`, and run `bun run demo:ynab`. `/demo-data` then offers to fill that plan with the same fictional charges. It changes a plan only when the plan is empty or every account in it is one Julius made.

| Setting | Use |
| --- | --- |
| `YNAB_TOKEN`, `YNAB_PLAN_ID` | Read one live plan locally. Both are required. The date is then the real one. |
| `YNAB_CONNECTION_ID`, `YNAB_PLAN_ID` | Read one plan through a Sprite connector. |
| `YNAB_WRITE_PLAN_ID` | Unset keeps YNAB read-only, and answers stay in Julius. Repeat the plan UUID to file approved answers. Any other value stops startup. |

A YNAB personal access token reaches every plan in its account. Keep a live plan read-only by leaving `YNAB_WRITE_PLAN_ID` unset, and give a hosted demo plan its own YNAB account. [Decision](docs/decisions/0005-ynab-writes-after-approval.md)

## Vendored SDK

This Bun workspace pins the sibling Julius Money SDK's `@julius-money/core`, `@julius-money/adapters`, `@julius-money/operator`, and `@julius-money/ynab` at version `0.0.1`. It contains their source and manifests verbatim. To identify this snapshot, hash the files from the app root.

```sh
shasum -a 256 vendor/sdk/core/package.json vendor/sdk/core/src/*.ts \
  vendor/sdk/adapters/package.json vendor/sdk/adapters/src/*.ts \
  vendor/sdk/operator/package.json vendor/sdk/operator/src/*.ts \
  vendor/sdk/ynab/package.json vendor/sdk/ynab/src/*.ts | shasum -a 256
```

Expected SHA-256: `019ab3ac3a229fd44fa89dc3d5823af515b5e325e2e29aa47f1ae94924a5624b`.

To refresh, select a checked SDK revision. Copy each package manifest and synchronize its `src/` directory into the corresponding vendor folder. Update the recorded versions and checksum, regenerate `bun.lock` with `bun install`, then run the frozen install, typecheck, and tests in a fresh app copy.

```sh
for pkg in core adapters operator ynab; do
  cp "../JuliusMoneySdk/packages/$pkg/package.json" "vendor/sdk/$pkg/package.json"
  rsync -a --delete "../JuliusMoneySdk/packages/$pkg/src/" "vendor/sdk/$pkg/src/"
done
```

Verify from a fresh app copy with `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, `bun run snapshot`, and `bun --no-env-file run build:public-demo`. Provider tests use fake HTTP servers, setup tests use a fake Sprites CLI, and chat tests use fake CLI binaries.

## Submission scope

The public walkthrough gives judges a browser-only sample. The standalone repository lets them inspect and run the proprietary source with fictional data. The live Sprite inbox and Box account are private. See [the rights notice](NOTICE).

Build during November 23–29, 2026. Prepare the code link, a short demo, a public post tagging @flydotio, and a short description. The team's target is noon Pacific on November 29, ahead of the Sunday night cutoff. [Fly.io Hacksgiving rules](https://fly.io/hacksgiving/)
