---
title: YNAB catch-up
description: Julius works through a YNAB backlog a few questions a day and files approved answers.
---

## Behavior

The backlog is every posted outflow in a budget account that has no category, or has one nobody approved. Transfers, tracking accounts, zero amounts, future dates, and splits are left out. Deposits and splits with no category are counted and left to YNAB. Hidden, internal, and credit card payment categories are not offered. YNAB marks the card payment group internal and the categories inside it not internal. It also marks the groups a new plan starts with as internal, and those hold ordinary categories. So a category is left out when it is internal itself, or when its group is internal and is one of YNAB's own by name.

`/catch-up` starts by counting the backlog and asking how far back to go: this month, this month and the two before, or everything. After that it shows one question at a time. A question covers one merchant, newest charge first, up to 25 charges, and lists each one. A merchant whose charges already carry more than one category is asked one charge at a time, and so are blank charges at a known mixed store such as Amazon or Costco. "Not all the same" does that for any merchant. "Not sure yet" brings a question back after seven days. Only YNAB's guess gets the filled button.

A day is five answers or skips. "Keep going" adds five. "That's enough today" ends it. An open question carries over.

A press saves the approval, then rereads YNAB. A charge that no longer matches what the page showed is left alone. The request carries only the transaction id, category, and approval. The saved rows have to match, because YNAB ignores a category it does not allow and still answers 200. A failure is retried on the next page view or wake, and a write that already landed is not repeated. Undo restores the earlier category and approval unless someone edited the charge since.

Without `YNAB_WRITE_PLAN_ID`, no request other than GET is sent. Answers are saved in Julius and are not written later.

A wake between 08:00 and 22:00 sends one Web Push alert a day while a question is open and nothing has been answered that day. After three unanswered alerts it waits seven days between them. A failed delivery gives the day back. The alert shares the check-in alert's tag and names no payee or amount.

On a Sprite with a YNAB connector, once catch-up has started, uncategorized and stale cards no longer appear in the inbox. Everywhere, an answered uncategorized card does not return as a stale card.

## Acceptance

`tests/catch-up.test.ts` covers the backlog filter, category filter, plan pin, read-only mode, question grouping, daily limit, skip, split, retry, concurrent edit, undo, ignored category, alert cadence, and the page.

On 2026-11-30 a write, an undo, and an ignored card payment category ran against a YNAB trial plan filled with the fictional data. Only category and approval changed, and undo restored both. Web Push has not been tried on a phone.
