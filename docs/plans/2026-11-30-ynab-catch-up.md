---
title: YNAB catch-up
description: Work through a YNAB backlog a few questions a day, and file each approved answer.
status: done
date: 2026-11-30
size: architectural
specs: [ynab-catch-up]
---

## Intent

A first YNAB connection has a backlog nobody will clear in one sitting. Julius counts it, asks how far back to go, then asks one question a day, a few more after a reply, and stops. Approved answers are filed in YNAB.

A read-only look at the owner's plan on 2026-11-30 found 295 uncategorized outflows at 135 merchants, 350 outflows YNAB had categorized and nobody approved, no approved outflow, 126 uncategorized transfers, 53 uncategorized rows in tracking accounts, and 31 credit card payment categories that the budget snapshot treated as spending categories.

## Acceptance criteria

- The backlog covers earlier months and leaves out transfers, tracking accounts, splits, deposits, and future dates.
- Credit card payment and hidden categories raise no overage question and are never offered.
- One question covers one merchant. A merchant with conflicting categories, or a known mixed store, is asked one charge at a time.
- Five questions end the day. Keep going adds five. Stop ends it. An unanswered question carries over.
- Web Push sends at most one catch-up ping a day, and one a week after three unanswered.
- A write rereads YNAB first, skips a changed charge, resumes after a failure without a second write, and can be undone.
- Without `YNAB_WRITE_PLAN_ID` no request other than GET is sent.
- An answered uncategorized card does not return as a stale card.

## Non-goals

Setting or moving budgets, splits, deposits, category cleanup, Telegram, and the commercial edition.

## Design

`readYnabBacklog` reads settings, categories, accounts, and transactions once. `createYnabCategoryWriter` owns PATCH and the plan pin. `CatchUp` keeps questions, answers, and writes in SQLite, scoped by plan. `catch-up-page` renders it. The demo plan implements the same fetch contract. No model is called, so no payee leaves for a model provider.

## Decisions

[0005](../decisions/0005-ynab-writes-after-approval.md)

## Rulings

- [scope] The page is `/catch-up`, not a chat thread, because the chat files are being changed elsewhere. — cost if wrong: low, the engine does not know its page.
- [privacy] A push says there is a question and names no payee or amount, because it shows on a lock screen. — cost if wrong: low.
- [scope] The day ends after five questions and a skipped question returns in seven days. — cost if wrong: low, two constants.

## Deferred

- Budget help, after the months behind a target are categorized.
- Copy the vendored SDK change to the sibling SDK, and the new lines to `docs/julius-voice.md`, when this branch lands. Both live outside this repository.
