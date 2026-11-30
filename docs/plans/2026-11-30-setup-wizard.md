---
title: "Plan: Browser setup wizard"
description: "bun run demo:setup opens a loopback page. Secrets stay in the browser. A pasted command writes them and creates Sprite connectors."
status: in-progress
date: 2026-11-30
size: architectural
specs: ["setup-wizard"]
---

## Intent

A person who is not comfortable in a terminal can run `bun run demo:setup`, answer in the browser, and finish by pasting one command. The page links to the place that issues each key. Ollama Cloud links to `https://ollama.com/settings/keys`.

The user asked for that WordPress-style flow, for pasted values to remain in the browser, and for the pasted command to set environment secrets and Fly.io Sprite connectors. Assumed: the terminal interview and the agent `--json` path stay. Assumed: Box still uses the dashboard, because the wizard has no Box token.

## Acceptance criteria

- No-argument interactive setup serves only `GET /` and `GET /context` on `127.0.0.1`. A POST is 404. Proved by `tests/setup-wizard.test.ts`.
- The page names BotFather, the TypeSafe keys page, and `https://ollama.com/settings/keys`, and its script has no `localStorage`, `sessionStorage`, or `POST`. Proved by `tests/setup-wizard.test.ts`.
- `GET /context` lists model names and set/missing flags and does not contain a secret from the environment. Proved by `tests/setup-wizard.test.ts`.
- `parseHandoff` accepts version 1 and rejects an unknown version, an unknown field, a sprite-local decision, and a secret character. Proved by `tests/setup-wizard.test.ts`.
- `apply` with the token in an argument exits with an error and does not write it. Proved by `tests/setup-wizard.test.ts`.
- A local handoff writes `.env` at mode `0600`, pairs Telegram, and checks the chosen providers. Proved by `tests/setup-wizard.test.ts`.
- A sprite handoff creates Bearer connectors for Ollama and TypeSafe, writes their gateway URLs, and does not write the keys into `.env.sprite`. An existing `ollama` dashboard connector is reused and the key is not posted. Proved by `tests/setup-wizard.test.ts`.
- `demo:setup local`, `demo:setup sprite`, and `--json` do not listen. Proved by `tests/setup-wizard.test.ts`.

## Non-goals

- Removing the terminal interview.
- Pinecone, YNAB, Slack, or a Box token.
- Pairing Telegram in the browser.
- Serving the wizard anywhere but loopback.
- Erasing the terminal scrollback.

## Design

`serveWizard` binds `127.0.0.1` on port 0 and returns a static page plus `GET /context`. Context is `setupStatus` reduced to model names and booleans. The page is one HTML document using the edition's pine and ivory colors. Steps are: where Julius runs, Telegram, categories, voice, and, for a Sprite, name, Box file id, and a public-URL checkbox that starts unchecked. Defaults are a Fly.io Sprite, categories off unless a local decision model is installed (then the smallest), and voice local when a local model exists, otherwise off. Ollama Cloud and TypeSafe each show their keys link and one password field. One Ollama key covers both jobs. Nothing is stored with `localStorage` or `sessionStorage`. Copy calls `handoffCommand`.

`handoffCommand` returns a leading space, then `bun run demo:setup apply <<'JULIUS'`, one JSON object, and `JULIUS`. `parseHandoff` reads that JSON, or the object between the markers. `applyHandoff` copies non-empty secrets into the `env` object passed to `setupLocal` or `setupSprite`, sets `yes` for a Sprite, and sets `allow-public-url` from `publicUrl`. It sets `connectorsFromKeys`. The terminal `sprite` path leaves that flag unset.

With the flag, `setupSprite` posts a custom API connector when the matching dashboard provider is absent. Names are `ollama-<sprite>` and `typesafe-<sprite>`. Bodies come from `cloudConnector`. Status 200 or 201 with a connection id is success. The gateway stored is `https://api.sprites.dev/v1/gateway/custom_api/<id>`. The key is not added to the env file.

The runner-up was posting the form to loopback. [0003](../decisions/0003-browser-setup-keeps-secrets-local.md) records why. Writing keys onto the Sprite was the other runner-up. [0004](../decisions/0004-cloud-keys-become-sprite-connectors.md) records why.

## Spec delta

- `docs/specs/setup-wizard.md`: ADDED D1 the no-argument command serves the loopback page and the other invocations do not. D2 the steps and the key links. D3 memory only, no POST and no web storage. D4 the stdin heredoc, and an argument secret is rejected. D5 local apply writes `.env` and pairs Telegram. D6 sprite apply creates Bearer connectors and omits the keys from `.env.sprite`. D7 defaults, with the public URL unchecked. D8 context never includes a secret value.

## Docs impact

- `README.md`: the "Set up Telegram, decisions, and Ollama" section says the no-argument command opens the page.
- `.agents/skills/julius-demo-setup/SKILL.md`: agents keep `--json`. They never ask for the apply block, because it contains secrets.

No changelog file exists in this edition.

## Decisions

- [0003: The setup page never receives a secret](../decisions/0003-browser-setup-keeps-secrets-local.md)
- [0004: A Sprite cloud key becomes a connector, not a file on the Sprite](../decisions/0004-cloud-keys-become-sprite-connectors.md)

## Rulings

- [entry] The wizard is the no-argument interactive command. `local`, `sprite`, and `--json` stay. `--terminal` restores the old question. — cost if wrong: medium, someone who liked the first prompt types one more word.
- [storage] Page state is memory only. A refresh clears it. — cost if wrong: low, they paste again.
- [history] The copied command has a leading space and passes secrets on stdin. — cost if wrong: medium, the scrollback can still show the keys.
- [defaults] A Fly.io Sprite; categories off unless a local decision model is installed; voice local when a model is installed, otherwise off; sprite name `julius-demo`; public URL unchecked. The first-page Fly.io hint describes persistence, not Telegram. — cost if wrong: low, an extra click.
- [pairing] Telegram pairing stays in the terminal after the paste. — cost if wrong: low, the page tells them to press Start.
- [box] Box stays a dashboard connector plus a numeric file id. — cost if wrong: medium, a Sprite still needs one dashboard visit.
- [scope] Pinecone, YNAB, and Slack are not in the wizard. — cost if wrong: low, they remain in the README.
- [deps] No new package. Bun serves one HTML document. — cost if wrong: low, the page is plain.
- [docs] README and the setup skill, no new changelog. — cost if wrong: low, the edition has no changelog.
- [isolation] This branch is the current checkout. A worktree from HEAD would miss the uncommitted setup this wizard extends, and `.worktrees` is not ignored. — cost if wrong: medium, the checkout also holds other uncommitted work.
- [context] `GET /context` is model names and booleans. — cost if wrong: low, a secret would appear in the page's network panel.
- [baseline] `bun --no-env-file test` — 104 pass. `bun --no-env-file run typecheck` — pass. No failures to carry.
- [handoff] The spec's argument-rejection sentence lands with T5 — the codec never sees argv — cost if wrong: low, the spec would claim a check that is not there yet.
- [csp] The page policy adds `connect-src 'self'` — `default-src 'none'` would block the model list — cost if wrong: low, installed models would be ignored and the empty defaults would stick.

## Deferred

- Clearing shell history after apply.
- Creating a Box connector without the dashboard.

## Tasks

> **For agentic workers:** REQUIRED SUB-SKILL: add-subagent-driven-development (add-executing-plans only without subagents). The coordinator commits each task; implementers never run git.

**Goal:** A loopback setup page that hands secrets back through a stdin command.
**Architecture:** A pure handoff codec, a static page, a loopback server, and `applyHandoff` driving the existing setup functions. Sprite cloud keys become custom API connectors only when `connectorsFromKeys` is set.
**Tech stack:** Bun, TypeScript, one inline HTML page, existing `sprite api` calls.
**Detail:** contracts
**Verify:** fast `bun --no-env-file test tests/setup-wizard.test.ts tests/setup.test.ts` · full `bun --no-env-file test` and `bun --no-env-file run typecheck`
**Global constraints:** Secrets match `^[\w:/.@+=~-]*$`. Heredoc marker is `JULIUS`. Ollama keys URL is `https://ollama.com/settings/keys`. TypeSafe keys URL is `https://console.typesafe.ai/keys`. BotFather is `https://t.me/BotFather`. Connectors dashboard is `https://fly.io/dashboard`. Gateway base is `https://api.sprites.dev/v1/gateway/custom_api/<id>`. Bind `127.0.0.1` only. No new package.

```mermaid
flowchart LR
  T1[handoff]
  T2[page]
  T3[server]
  T4[connectors]
  T5[apply]
  %% taskgraph
  T1 --> T2
  T2 --> T3
  T1 --> T5
  T4 --> T5
```

### T1: Handoff codec · design · standard model

**Owns:** `src/setup-handoff.ts`, `tests/setup-wizard.test.ts`
**Depends on:** none
**Consumes:** nothing
**Produces:** `parseHandoff(text: string): Handoff` and `handoffCommand(handoff: Handoff): string`
  e.g. `parseHandoff('{"v":1,"target":"local","decision":"off","ollama":"off","telegramToken":"123456:abc"}')` -> `{ v: 1, target: "local", decision: "off", ollama: "off", telegramToken: "123456:abc", publicUrl: false, replaceWebhook: false }`
  e.g. `handoffCommand` of that object starts with `" bun run demo:setup apply <<'JULIUS'\n"` and ends with `"\nJULIUS"`
**Tests:** fast
**Detail:** tests
**Review:** yes — a secret with a newline or quote must throw before a command exists
**Docs:** `docs/specs/setup-wizard.md` (shared): D4
**Decision:** `docs/decisions/0003-browser-setup-keeps-secrets-local.md`
**Notes:** Accept raw JSON or the same JSON between `JULIUS` markers. Reject unknown keys, `v` other than 1, `ollama-local` when `target` is `sprite`, and any secret, model, sprite name, or file id outside the global character rule. Omit empty optional strings from the command JSON. Booleans default false.

**Test code:**
```ts
test("a handoff is one stdin object and a bad secret never becomes a command", () => {
  const handoff = parseHandoff('{"v":1,"target":"local","decision":"ollama-cloud","ollama":"cloud","ollamaKey":"sk-test"}');
  expect(handoff.ollamaKey).toBe("sk-test");
  expect(handoffCommand(handoff).startsWith(" bun run demo:setup apply <<'JULIUS'\n")).toBe(true);
  expect(() => parseHandoff('{"v":2,"target":"local","decision":"off","ollama":"off"}')).toThrow("version");
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"ollama-local","ollama":"off","sprite":"julius-demo","boxFileId":"1","publicUrl":true}')).toThrow("local Ollama");
  expect(() => handoffCommand({ ...handoff, ollamaKey: "bad key" })).toThrow("ollamaKey");
});
```

**Steps:** 1 write the failing test · 2 run it, expect FAIL · 3 write the codec · 4 run it, expect PASS

**Commit:** `feat(setup): encode the wizard handoff on stdin` — why: the page cannot post secrets. Body includes `Spec:`, `Decision:`, `Plan:`.

### T2: Wizard page · design · standard model

**Owns:** `src/setup-page.ts`, `tests/setup-wizard.test.ts`
**Depends on:** T1
**Consumes:** `handoffCommand(handoff: Handoff): string` (T1)
**Produces:** `wizardPage(): string`
**Tests:** fast
**Review:** batch
**Docs:** `docs/specs/setup-wizard.md` (shared): D2, D3, D7
**Decision:** none
**Notes:** Steps and copy are in the HTML. The script fetches `/context`, keeps state in a `let`, and copies `handoffCommand` output. Categories default to `off` unless `decisionModels[0]` exists. Voice defaults to `local` when `voiceModels[0]` exists, otherwise `off`. The smallest model is the first name. Public URL checkbox starts unchecked and Copy stays disabled until it is checked on the sprite path. No web storage and no POST.

**Steps:** 1 write the page · 2 extend `tests/setup-wizard.test.ts` with the link and storage assertions · 3 run that file, expect PASS

**Commit:** `feat(setup): add the loopback setup page` — `Spec:`, `Plan:`.

### T3: Loopback server · design · standard model

**Owns:** `src/setup-server.ts`, `tests/setup-wizard.test.ts`
**Depends on:** T2
**Consumes:** `wizardPage(): string` (T2). `setupStatus` from `src/setup.ts` is called by the server, not changed.
**Produces:** `serveWizard(options: { directory: string; env: Record<string, string | undefined> }): Promise<{ url: string; stop(): void }>`
  e.g. a GET of `url + "/context"` returns `{ voiceModels: [], decisionModels: [], spriteSignedIn: false, saved: { telegramToken: false, typesafeKey: false, ollamaKey: false, boxFileId: false } }` when nothing is configured
**Tests:** fast
**Review:** yes — the response must not echo a secret or a POST body
**Docs:** `docs/specs/setup-wizard.md` (shared): D1, D8
**Decision:** `docs/decisions/0003-browser-setup-keeps-secrets-local.md`
**Notes:** Port 0. `GET /` returns the page. Any other path, including POST `/`, is 404 with an empty body. Do not open the browser in this function.

**Steps:** 1 write the server test against a temp directory whose env contains `super-secret-token` · 2 run it, expect FAIL · 3 implement · 4 expect PASS and the body has no `super-secret-token`

**Commit:** `feat(setup): serve the wizard on loopback` — `Spec:`, `Decision:`, `Plan:`.

### T4: Cloud connector body · mechanical · fast model

**Owns:** `src/setup-connectors.ts`, `tests/setup-connectors.test.ts`
**Depends on:** none
**Consumes:** nothing
**Produces:** `cloudConnector(kind: "ollama" | "typesafe", sprite: string, token: string): { name: string; base_api_url: string; access_token: string; auth_method: "header"; auth_header_prefix: "Bearer"; description: string; access_policy: { name_prefix: string } }`
  e.g. `cloudConnector("ollama", "julius-demo", "sk-test").name` -> `"ollama-julius-demo"` and `base_api_url` -> `"https://ollama.com"`
  e.g. `cloudConnector("typesafe", "julius-demo", "ts-test").base_api_url` -> `"https://api.typesafe.ai"`
**Tests:** fast
**Review:** batch
**Docs:** none — the body is not behavior until T5 stores a gateway
**Decision:** none

**Steps:** 1 write the assertion in `tests/setup-connectors.test.ts` · 2 implement the object · 3 expect PASS

**Commit:** `feat(setup): describe cloud keys as sprite connectors` — `Plan:`.

### T5: Apply the handoff · design · standard model

**Owns:** `src/setup-apply.ts`, `src/setup.ts`, `tests/setup-wizard.test.ts`
**Depends on:** T1, T3, T4
**Consumes:** `parseHandoff` (T1), `serveWizard` (T3), `cloudConnector` (T4), `setupLocal` and `setupSprite` (`src/setup.ts`)
**Produces:** `applyHandoff(text: string, options: SetupOptions): Promise<{ checks: Check[]; origin?: string }>`
  e.g. local text with `telegramToken` `123456:fake-bot-token` writes `TELEGRAM_CHAT_ID=4242` and does not print the token
**Tests:** fast
**Detail:** tests
**Review:** yes — `.env.sprite` must not contain the cloud key, and an existing ollama connector must not be posted
**Docs:** `docs/specs/setup-wizard.md` (shared): D1, D5, D6. `README.md` (shared) and `.agents/skills/julius-demo-setup/SKILL.md` (this task)
**Decision:** `docs/decisions/0004-cloud-keys-become-sprite-connectors.md`
**Notes:** Add `connectorsFromKeys?: boolean` to `SetupOptions`. Only `applyHandoff` sets it. `setupSprite` then creates a missing ollama or typesafe connector from `env.OLLAMA_API_KEY` or `env.TYPESAFE_API_KEY` and stores the custom_api gateway. Accept HTTP 200 or 201. `main` treats positional `apply` as stdin (reject extra positionals), and treats interactive no-argument as `serveWizard` plus `open` on macOS or `xdg-open` elsewhere. Print the URL if opening fails. `--terminal` keeps the old question. Add the README paragraph and the skill warning in this task.

**Test code:**
```ts
test("a sprite handoff stores gateway urls and not the cloud key", () => withDirectory(async (directory) => {
  const world = fakeWorld();
  world.addPartners();
  const text = JSON.stringify({ v: 1, target: "sprite", decision: "typesafe", ollama: "cloud", telegramToken: token, typesafeKey: "ts-secret", ollamaKey: "ol-secret", sprite: "julius-demo", boxFileId: "99", publicUrl: true });
  await applyHandoff(text, options(directory, world, { env: {}, flags: {} }));
  const saved = await readFile(join(directory, ".env.sprite"), "utf8");
  expect(saved).toContain("https://api.sprites.dev/v1/gateway/custom_api/");
  expect(saved).not.toContain("ol-secret");
  expect(saved).not.toContain("ts-secret");
  expect(world.posted.some((body) => body.access_token === "ol-secret")).toBe(false);
}));
```

The ollama half of `addPartners` makes the ollama key skip the post. A second test without that partner expects `posted` to include `access_token: "ol-secret"` and `auth_header_prefix: "Bearer"`. Export `fakeWorld`, `options`, `token`, and `withDirectory` from `tests/setup.test.ts` only if they are already file-private; otherwise duplicate the small fixture in `tests/setup-wizard.test.ts`. Do not change existing setup tests' expectations.

**Steps:** 1 write the sprite test · 2 expect FAIL · 3 implement apply and the connector branch · 4 expect PASS · 5 add the CLI branch and the docs

**Commit:** `feat(setup): apply the wizard from the terminal` — `Spec:`, `Decision:`, `Plan:`.
