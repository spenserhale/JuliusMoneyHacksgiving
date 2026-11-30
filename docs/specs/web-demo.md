---
title: Web demo
description: What a visitor to /web gets, what their copy can reach, and what limits it.
---

## Behavior

`/web` asks for the shared password, then opens the app: the inbox, chat, catch-up with its demo data page, and the activity log. The pages are the app's own, so a change to the app reaches the demo without a second version of it.

**A copy each.** Signing in names a copy at random and signs the name into the cookie. The copy is the app on its own loopback port with its own SQLite file. Two visitors never see each other's answers. **Reset demo** deletes the copy and starts a fresh one. At most 16 copies run at once. The rest wait on disk and open again with what they had. A copy that has sat 12 hours is deleted on the next visit, and so is the oldest one past 300.

**One household.** The inbox and chat use [the sample month](../../src/public-demo/sample-month.ts) the homepage tells, as of November 25, 2026. Opening a copy wakes it once, so the check-ins are waiting. Changes are on and need an approval, and they stay in the copy. Catch-up uses the built-in fictional plan, and its page says the two are separate.

**What a copy cannot reach.** Its settings are built from nothing but the date, the models, and Chris's name. YNAB, Box writes, Telegram, Slack, Web Push, and the owner's database are not in them. A hosted register, when one is configured, is only read.

**Mounting.** The server in front of the copies rewrites links, forms, and scripts to live under `/web`, sends no browser header through, and passes back no cookie. [web-routes.ts](../../src/public-demo/web-routes.ts) lists every path, and the Worker and the server both use it. `/wake`, `/push`, and the service worker are not on it. A redirect has to stay under `/web`.

**Models.** Every visitor's question counts against the limits in the [README](../../README.md#dedicated-judge-sprite-with-live-replies) before any model is called, and a question that is turned away stays in the box. The effort slider is off, because the stronger models can think for minutes on the host's account. A charge every copy has is ranked once. When a provider fails, a visitor is told to ask again, and does not see what the host has to fix.

## Acceptance

`tests/public-web.test.ts` covers the pages, separate copies, reset, a restart, the paths that are refused, the settings a copy must not use, the limits, provider failures, and judge mode through the Worker. `tests/public-worker.test.ts` covers the Worker's routes, headers, and redirects. On 2026-11-30 a browser answered, approved a change made in chat through Ollama Cloud, filed and undid a catch-up answer, and reset, at 1360 and 390 pixels wide.
