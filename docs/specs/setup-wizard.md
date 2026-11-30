---
title: Setup wizard
description: The browser setup page keeps secrets in the browser and hands them back as one stdin command.
---

## Behavior

The page's copy command is a leading space, then `bun run demo:setup apply <<'JULIUS'`, one JSON object, and a closing `JULIUS` line. The object is version 1 and names where Julius runs, who decides, and who speaks. Empty optional values and false booleans are left out. A value outside letters, digits, and `:_/.@+=~-` is rejected, so a newline or a quote never becomes a command. An unknown field or any version other than 1 is rejected. A Sprite cannot choose a local decision model, and the page leaves that choice off the Sprite path.

The top card keeps Julius on the right, about 30% of the card, in the stern expression. Hovering a choice or Next eases him into thinking after a short pause. Leaving does not cut off a move that has already started, and sliding from one choice to the next does not start that move over. The page asks, in order, where Julius runs, who picks categories, and who speaks. A Sprite also asks for the sprite name, the Box file id, and an unchecked public-address confirmation. The Telegram and BotFather step is commented out until that setup is ready. TypeSafe links to https://console.typesafe.ai/keys. Ollama Cloud links to https://ollama.com/settings/keys. The Fly connectors dashboard is https://fly.io/dashboard.

Pasted values stay in page memory. The page does not post them and does not use localStorage or sessionStorage. Its content security policy allows the page's own script and style, and a fetch of `/context` on the same loopback origin.

The page is served on `127.0.0.1`. `GET /` returns the page. `GET /context` returns the model names and the booleans below. Any other request, including a POST, is a 404 with an empty body. The server does not read a request body.

`GET /context` lists installed voice models and decision models, whether the Sprites CLI is signed in, and whether a Telegram token, a TypeSafe key, an Ollama key, or a Box file id is already saved. It does not include the saved value.

Defaults are a Fly.io Sprite, categories off unless a local decision model is installed (then the smallest), and voice local when a local model is installed, otherwise off. Cloud voice defaults to `deepseek-v4.1-flash`. The public address stays unchecked until the person checks it.

`bun run demo:setup` with a terminal and no target serves that page and opens it. `local`, `sprite`, `status`, `--json`, and `--terminal` do not. `apply` reads the block on stdin. A secret passed as an argument is rejected and not written.

A local block writes `.env` at mode `0600`, stores the bot token, and pairs Telegram in the terminal. A Sprite block creates the Sprite, creates a Bearer custom API connector for each Ollama Cloud or TypeSafe key that does not already have a dashboard connector, and writes the gateway URL. Those keys are not written into `.env.sprite`. A pause to add the Box connector does not drop a connector this run just created. Box itself stays a dashboard connector plus a numeric file id.

## Acceptance

- `tests/setup-wizard.test.ts` covers the example object, the heredoc round trip, a bad version, an unknown field, a Sprite-local decision, a secret with a space, newline, or quote, the key links, and that the page command matches the codec.
