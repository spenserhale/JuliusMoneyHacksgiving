---
title: "0008: A Cloudflare cron wakes Julius, and Julius decides what to say"
description: "A Worker with no web address calls /wake every hour. The reasons to speak, quiet hours, and limits stay in the app."
status: accepted
date: 2026-11-30
decision-makers: "Spenser Hale (a Worker per Sprite, a public address with App Login for julius-personal), Claude (drafted)"
---

## Context

`/wake` was built for an outside scheduler, and the README showed a curl command for one. Nothing called it. Sprites document no cron, and a timer inside a Sprite stops when the Sprite sleeps. The user wants Julius to reach out at different intervals, and suggested something as thin as a Cloudflare Worker.

## Options considered

1. **A Worker cron.** The account already deploys Workers here. Crons run on UTC, the free plan allows five, and waiting on the wake does not count as CPU time.
2. **A scheduled GitHub Action.** No new service, but runs can be late, and the wake token would live in the repository's settings.
3. **Keep the Sprite awake with a timer.** No outside caller, and it bills around the clock.
4. **One cron per kind of alert.** Cloudflare would hold the schedule. The owner's time zone, answers, and past alerts are in the app, so the rules would be split in two.

## Decision

Use option 1 with one hourly trigger. Each Sprite gets its own `julius-heartbeat-…` Worker, apart from the public judge site, so the site's code never holds an owner's wake token. It exports only `scheduled`.

The owner chose a public address with App Login for `julius-personal` over a private address with a Sprites token in Cloudflare. That token can control every Sprite in the organization, and phone access to a private address is not documented. Everything about what to say and when is in `src/outreach.ts`.

Alerts use Web Push, as decided in [0005](0005-ynab-writes-after-approval.md).

## Consequences

Sixteen wakes a day keep the Sprite awake roughly half a minute each. A skipped hour costs at most an hour, because every moment is due until it is sent. An owner outside Pacific time edits the cron hours, or wakes some hours when Julius stays quiet.

Setup still writes `AS_OF=2026-11-25` into a new Sprite's settings. A live Sprite has to remove it, or the calendar never moves.

## Revisit when

Sprites add a scheduler, there is more than one owner, or an hour is too coarse.
