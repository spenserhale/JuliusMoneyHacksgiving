---
title: "0005: Julius files a YNAB category after the owner approves it"
description: "An approved catch-up answer is written to one pinned YNAB plan. Writing is off unless that plan is named twice."
status: accepted
date: 2026-11-30
decision-makers: "Spenser Hale (approved writing after an approval, Web Push over Telegram, and a read-only personal plan), Claude (drafted)"
---

## Context

[0002](0002-pinecone-purchase-similarity.md) rejected writing a category back to YNAB because the household had not asked for it. The owner has now asked. A backlog cannot shrink if every answer has to be typed again in YNAB.

The owner's personal plan is the household's live budget. YNAB documents a read-only scope for OAuth and none for a personal access token, so a token that can read that plan should be treated as able to change it. A personal token also reaches every plan in its account.

## Options considered

1. **Write after each approval, to one pinned plan.** `YNAB_WRITE_PLAN_ID` must equal `YNAB_PLAN_ID`. Leaving it unset keeps the connection read-only. Each write rereads YNAB, skips a charge that changed, and records the earlier category so it can be undone.
2. **Suggest only.** Nothing can be misfiled, and nothing gets filed.
3. **Write when a match looks certain.** The live plan had no approved outflow at all on 2026-11-30, so there was no history to be certain from.

## Decision

Use option 1. The owner's press is the approval. An answer can cover several charges at one merchant, and the page lists every charge before the press. Julius sends only the transaction id, the category, and `approved: true`. This supersedes the no-write part of 0002 for catch-up answers. Similar purchases remain evidence and file nothing.

Reach out with Web Push. Telegram code stays and catch-up does not use it.

The demo uses a fictional plan served inside the process, so a fresh checkout shows the write path without an account.

## Consequences

One wrong merchant answer misfiles every listed charge until the owner presses Undo. Answers saved while read-only stay local and are not written later. A demo plan in the owner's own YNAB account would put a token that reaches the household budget on the judge Sprite, so a hosted demo plan needs its own YNAB account.

## Revisit when

YNAB adds scopes to personal access tokens, or approved history is large enough to suggest with confidence.

## Links

- Spec: [ynab-catch-up](../specs/ynab-catch-up.md)
- Plan: [2026-11-30 YNAB catch-up](../plans/2026-11-30-ynab-catch-up.md)
