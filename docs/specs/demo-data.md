---
title: Demo data
description: Try catch-up on a built-in fictional plan, or fill an empty YNAB plan with the same charges.
---

## Behavior

`/demo-data` works on the plan catch-up reads. With no YNAB plan set, that is the built-in one.

A connected plan is empty when it has no account and no transaction. It is filled when it has at least one account and every account matches one of the three Julius makes, by name and type. Any other plan is left alone, and the page says so. Every change checks this first and needs `YNAB_WRITE_PLAN_ID`. Without it the page only reads.

Filling an empty plan needs the box that says nobody budgets with it. Julius adds the accounts, finds each category by name, makes the missing ones in a group named Life, and adds the fictional charges. Dates move so that November 25, 2026 in the fixture lands on today. Each charge carries an import id, so a repeat adds nothing twice, and a fill that stopped halfway is finished by the next press.

Starting over puts the category and approval of every sample charge back, removes charges added on the page, and forgets catch-up answers for that plan. A charge typed into YNAB by hand stays. A sample charge that was split in YNAB cannot be put back, and the page says so.

An added charge is unapproved. Its category, when chosen, stands for YNAB's guess. "Skip to tomorrow" moves the day for catch-up only. "Send today's alert" sends what a wake would, at any hour.

## Acceptance

`tests/demo-data.test.ts` covers a plan with other accounts, read-only mode, filling, repeating, a stopped fill, starting over, moved dates, a double press, and the page. On 2026-11-30 adding, answering, skipping, and starting over ran against a YNAB trial plan, which returned to the state it started in. Filling an empty plan ran against a fake. The trial plan was filled by a script that sent the same requests.
