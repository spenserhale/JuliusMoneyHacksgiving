---
title: "0002: Match payees in the budget adapter, and in Pinecone when it is on"
description: "Similar past purchases are evidence for a category. The budget adapter always supplies them. Pinecone replaces them only when a Sprite turns it on."
status: accepted
date: 2026-11-30
decision-makers: agent (unattended run)
---

## Context

Hacksgiving's vector-database sponsor is Pinecone, exposed to a Sprite through a connector that keeps the API key off the machine. An uncategorized charge such as `CHEVRON 0203841` is often the same kind of purchase as `CHEVRON #4411 SAN JOSE`, already filed under Transportation. Julius already asks a decision model which budget category fits, and he only marks a suggestion when both of that model's probabilities are above 70%. Below that line, the speaking model may name one listed category and show no percentage. A person still chooses. The register and the YNAB plan stay read-only.

The budget snapshot Julius loads is one calendar month. That is the set of purchases available to compare.

## Options considered

1. **Budget-adapter scan, with optional Pinecone.** The file and YNAB adapters scan the loaded month and return categorized purchases with a similar payee. Julius appends those matches to the check-in. A Sprite that sets `PINECONE=on` and a connector id may replace them with Pinecone hits. Pinecone off, a Pinecone error, or an empty Pinecone result keeps the adapter's matches. The app still runs.
2. **In-process comparison only.** This catches the Chevron store-number case and needs no account. It does not use the sponsor, and it cannot relate different names for the same kind of shop.
3. **Write the winning category back to YNAB.** The household did not ask Julius to file the budget. A wrong category would be harder to undo than a line of evidence.

## Decision

Use option 1. Similarity is evidence on the check-in and in the text the decision model already reads. It does not file a category. The budget adapter's scan is the default, including local mode and a Sprite that leaves `PINECONE` unset. Pinecone runs only when that Sprite sets `PINECONE=on` and `PINECONE_CONNECTION_ID`.

## Consequences

Payee, date, amount, currency, category name, and transaction id for that month leave the Sprite for Pinecone only when Pinecone is turned on. Creating the index is allowed; deleting it is not, so a wrong index name has to be removed in the Pinecone console. A brand-new index may not be searchable on the first wake, and the adapter scan covers that wake. Purchases from earlier months are invisible until the snapshot includes them. The adapter scan reads one month and can repeat that read when the caller has only the source.

## Revisit when

The YNAB read grows beyond the current month, or Pinecone's connector stops forwarding index create, document upsert, or document search.

## Links

- Spec: [similar-purchases](../specs/similar-purchases.md)
- Plan: [2026-11-30 similar purchases](../plans/2026-11-30-similar-purchases.md)
