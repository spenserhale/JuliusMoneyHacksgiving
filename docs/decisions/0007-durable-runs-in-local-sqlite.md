---
title: "0007: Jobs, runs, and approvals live in the Sprite's SQLite file"
description: "One durable queue and one worker in the app, beside the inbox. No workflow service."
status: accepted
date: 2026-11-30
decision-makers: "Spenser Hale (accepted), Claude (drafted)"
---

## Context

A run has to survive a crash, a deploy, and days of waiting for an answer. The app runs on one Sprite for one owner, whose disk persists and whose memory does not. It already keeps its inbox in SQLite. The user asked for local storage.

## Options considered

1. **A hosted workflow service.** Durable timers and replay, with another account, another place the budget goes, and no way to run the local demo offline.
2. **SQLite in the app.** One file, one worker, plain queries. Nothing runs while the Sprite sleeps.
3. **Handle the event inside the webhook request.** What the app did. A crash loses the work unless the sender tries again, and a slow model holds the webhook open.

## Decision

Use option 2. The webhook saves and acknowledges, and the worker drains the queue. A question costs nothing while it waits: the run ends, and the answer starts a new job.

A Sprite pauses about 30 seconds after its last connection, even with work in flight. The worker takes a five-minute hold from the Tasks API and releases it when the queue is empty.

## Consequences

A delayed retry that comes due while the Sprite sleeps waits for the next message or wake, so a scheduled wake is part of the design. Jobs run one at a time, so a button press waits behind a long run. Losing the Sprite loses the queue. A second Sprite on the same file is not supported.

## Revisit when

There is more than one owner, jobs need to overlap, or the hold proves unreliable on a live Sprite.
