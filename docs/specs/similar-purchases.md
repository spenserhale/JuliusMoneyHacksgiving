---
title: Similar purchases
description: Julius shows categorized purchases with a similar payee under an uncategorized check-in.
---

## Behavior

For an uncategorized or stale purchase, the budget adapter looks through the other positive outflows in the loaded budget month. It keeps up to four categorized purchases whose payee similarity is at least 0.75, nearest first. Julius appends them under the check-in, which is the text the decision model reads.

Each line names the payee, date, and category, plus the score to two decimals. When at least two of those neighbors share one category, the block ends with "These look like {category}." Purchases that are not uncategorized or stale are unchanged. A month with no similar payee is unchanged. The bundled fixture is such a month.

The block is evidence. Julius still marks a percentage only when the decision model clears its existing 70% rule. Below that, the speaking model may put one category first with no percentage. Nothing is written back to YNAB, Box, or the register.

The adapter compares the letters before the first digit, so `CHEVRON 0203841` matches `CHEVRON #4411 SAN JOSE` and does not match `SHELL 8821`. That comparison does not leave the process. The file adapter and the YNAB adapter both run it. `relatedTransactions` reads the month again. A wake that already holds the snapshot uses the same scan without a second read.

Pinecone is off unless a Sprite sets `PINECONE=on` together with `PINECONE_CONNECTION_ID`. Then Julius upserts the month's purchases into the Pinecone index (`julius-hacksgiving` unless `PINECONE_INDEX` is set) under the `julius` namespace. The payee field is embedded with `llama-text-embed-v2`. Search uses that embedding. If the index is missing, Julius creates it in `PINECONE_CLOUD` / `PINECONE_REGION` (`aws` / `us-east-1` by default) and does not delete an index. Hits from Pinecone replace the adapter's matches. If Pinecone is off, errors, or returns no neighbor at the floor, the adapter's matches stay. An unchanged month is upserted once per process. Local mode never contacts Pinecone, including when `PINECONE_CONNECTION_ID` is present. `PINECONE=on` with no connector id leaves Pinecone off. Any other value of `PINECONE` is rejected on a Sprite.

The spoken sentence still replaces only the words between the receipt and the question. The similar-purchase block stays after the question. The voice model sees the receipt, not the block. The decision model sees the whole check-in, including the block.

## Acceptance

- `tests/similar.test.ts` covers the Chevron match, the untouched fixture, the budget-file adapter scan, the Pinecone gateway calls, the adapter fallback, Pinecone staying off by default, and the inbox page.
- `tests/providers.test.ts` covers a spoken sentence that keeps the similar-purchase block in place.
