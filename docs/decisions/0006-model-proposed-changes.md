---
title: "0006: A model may propose a budget change, and only the owner can approve it"
description: "Filing a purchase and moving money are allowed behind CHANGES=approve. Code builds the question, and only the owner's answer reaches a writer."
status: accepted
date: 2026-11-30
decision-makers: "Spenser Hale (accepted, demo first), Claude (drafted)"
---

## Context

The user asked for an agent that acts from chat, with approvals for changes and for "is this this category." [0002](0002-pinecone-purchase-similarity.md) rejected writing a category back to YNAB. Decision 0005, on the `feat/ynab-catch-up` branch, lets an approved catch-up answer write to one pinned plan and keeps the household's live plan read-only. This decision covers changes that start in chat, including moving money.

## Options considered

1. **Keep suggestions local.** Safe, and the owner still does every edit in YNAB. Does not meet the request.
2. **Let the model write through tools.** Least code. A wrong argument or an instruction hidden in a payee name becomes a budget edit. Rejected.
3. **Let the model propose, and code write after a yes.** The model fills in a tool call. Code checks it against the records and writes the question. The owner's answer is the only thing that reaches a writer.

## Decision

Use option 3, off unless `CHANGES=approve`. There are three changes: file a purchase, move money between two categories, keep a renewal. Each writer reads the current value first and refuses when it differs from what the question showed. A category the owner pressed or typed is already their answer. One a model inferred is asked.

YNAB is written only when `YNAB_WRITE_PLAN_ID` repeats `YNAB_PLAN_ID`, the same pin as 0005. Otherwise, and for any budget file, the source stays read-only. Julius keeps the approved change in his own database and says so.

## Consequences

YNAB's API documents a read-only scope for OAuth and none for personal access tokens. A connector that holds a personal token can already write, so until now only Julius's code kept it read-only. Turning changes on and naming the plan twice adds two narrow edits. It does not add a permission the token lacked. An owner who wants YNAB itself to refuse writes needs an OAuth read-only token.

Two writers can file a YNAB category once both branches merge. They should become one, in the SDK.

YNAB has no single call for a move, so it is two writes. A saved plan makes a retry safe, but a person has to finish a move that YNAB stops halfway.

## Revisit when

YNAB adds a move endpoint, an owner wants standing approval for small changes, or a second person shares the budget.
