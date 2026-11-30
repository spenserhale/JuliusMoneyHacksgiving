---
title: Similar purchases from the budget month
description: Show nearest categorized purchases under an uncategorized check-in. The budget adapter scans the month. Pinecone is optional on a Sprite.
status: done
date: 2026-11-30
size: bounded
specs: ["similar-purchases"]
---

## Intent

An uncategorized card charge is often the same merchant at a different franchise. The payee string changes with the store number, so an exact lookup misses it. The user asked to vectorize budget transactions, starting from YNAB, and to give the nearest purchases to the decision model as evidence. They also asked about automatic tags and sliced views of that metadata.

Assumed: Pinecone is the Hacksgiving sponsor to use. Similarity informs the existing category question. Julius does not file the category. The loaded budget month is the corpus, because that is the snapshot YNAB and the register already provide.

## Acceptance criteria

- A new `CHEVRON 0203841` check-in lists categorized `CHEVRON 0099122` and `CHEVRON #4411 SAN JOSE`, says they look like Transportation, and omits `SHELL 8821`. Proved by `tests/similar.test.ts`.
- The bundled fixture's check-ins stay byte-for-byte the same. Proved by `tests/similar.test.ts`.
- The inbox page shows the block. Proved by `tests/similar.test.ts`.
- A Sprite Pinecone connector upserts and searches by index name, and a failure or an empty result still produces the adapter's block. Proved by `tests/similar.test.ts`.
- Pinecone stays off unless `PINECONE=on` and a connector id are both set on a Sprite. A local run with those variables still starts. Proved by `tests/similar.test.ts`.
- The budget file adapter's `relatedTransactions` returns the Chevron matches. Proved by `tests/similar.test.ts`.
- The spoken sentence keeps the receipt, the question, and the block. Proved by `tests/providers.test.ts`.

## Non-goals

- Writing a category back to YNAB or Box.
- Loading transactions from months the budget snapshot does not include.
- A separate browser for merchant families, clusters, or amount slices.
- Reranking, or a second embedding model.
- Running Pinecone from the public demo or from local mode.

## Design

`relatedPurchases` compares the letters before the first digit. `BudgetSource.relatedTransactions` reads the month and returns that scan for the file adapter and the YNAB adapter. `createPineconeIndex` talks to `https://api.sprites.dev/v1/gateway/pinecone/{connectionId}`: describe or create the index, upsert documents, search with an embed score on `payee`. It is constructed only when sprite config has `pinecone`.

`annotatePurchases` runs on wake, only for `uncategorized` and `stale` prompts, and appends a stable block. With no Pinecone index it uses the adapter scan on the snapshot already loaded. With an index, non-empty Pinecone hits replace that scan. A Pinecone error or an empty result keeps the scan. `receiptOf` strips that block so Ollama still sees a template that ends with the question. `speak` puts the block back after the rewritten question. `judge.decide` receives the stored check-in, block included.

The runner-up was local comparison only. It solves the store-number example and sends nothing, but it drops the sponsor and cannot relate two different names for one kind of shop.

## Spec delta

- `docs/specs/similar-purchases.md`: ADDED the behavior in that spec. D1 neighbor block and 0.75 floor. D2 decision model and read-only budget unchanged. D3 local letter key. D4 Pinecone connector, fallback, and index defaults. D5 voice keeps the block after the question.

## Docs impact

- `README.md`: Pinecone row, what the block means, what is sent, and the Sprite settings.

## Decisions

- [0002: Match payees in the budget adapter, and in Pinecone when it is on](../decisions/0002-pinecone-purchase-similarity.md)

## Rulings

- [scope] Index the loaded month only — the snapshot is month-scoped, and widening it would change which check-ins exist — cost if wrong: medium, a once-a-month merchant has no prior charge to match.
- [privacy] Pinecone is opt-in with `PINECONE=on` on a Sprite, and local mode never calls it — a connection id in the environment must not turn the feature on by itself — cost if wrong: low, payees would leave the machine without an explicit choice.
- [matching] Local keys are the letters before the first digit, floor 0.75 — raw trigrams of the full payee scored the two Chevrons at about 0.53 — cost if wrong: medium, a short shared prefix could look closer than it should.
- [voice] The similar block is stored on the check-in and stripped before the voice model — `speak` requires the question at the end of the receipt — cost if wrong: low, the spoken sentence would be dropped.
- [index] Create `julius-hacksgiving` when missing, never delete — the connector has refused delete — cost if wrong: low, an unused index remains in the project.

## Deferred

- Earlier months of YNAB history, so a gas purchase last month can inform this month.
- A view that groups every payee family in the month, beyond the four neighbors on one card.

## Verification

`bun --no-env-file test` — 98 pass. `bun --no-env-file run typecheck` — pass.
