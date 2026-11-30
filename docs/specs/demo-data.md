---
title: Demo data
description: Try catch-up on a built-in fictional plan, or fill an empty YNAB plan with the same charges.
---

## Behavior

`/demo-data` works on the plan catch-up reads. With no YNAB plan set, that is the built-in one.

A connected plan is empty when it has no account and no transaction. It is filled when it has at least one account and every account matches one of the three Julius makes, by name and type. Any other plan is left alone, and the page says so. Every change checks this first and needs `YNAB_WRITE_PLAN_ID`. Without it the page only reads.

Filling an empty plan needs the box that says nobody budgets with it. Julius adds the accounts, finds each category by name, makes the missing ones in a group named Life, and adds the fictional charges. The fixture ends on December 1, 2026, the first day of a month with one small charge in it. From January 2027 on, its dates move ahead by whole months so it ends on the first of the current month. A charge waits until the demo's date and the real date have both reached it, because YNAB refuses a future date. The next start over adds it. Each charge carries an import id, so a repeat adds nothing twice, and a fill that stopped halfway is finished by the next press.

Filling also assigns money. The month that just began and the month that just ended get the same round amounts. Each earlier month gets what its sample charges need once they are filed, in whole dollars. The opening balance moves to the first of those months, so no month assigns money that has not arrived. The month that ended starts short on utilities, and comes up short on groceries once catch-up files every charge. The month that began is funded and barely spent. Later months start at zero.

With the date pinned before December 1, December is still funded ahead. To demo the first of the month, set `AS_OF=2026-12-01` and `REGISTER_PATH=fixtures/accounts-december.json`. The bundled register covers November, so without the second setting the inbox is empty in December.

Starting over puts the date, category, and approval of every sample charge and the assigned amount of every sample category back, removes charges added on the page, and forgets catch-up answers for that plan. A charge typed into YNAB by hand stays, and so does money assigned to a category Julius does not use. A sample charge that was split in YNAB cannot be put back, and the page says so.

An added charge is unapproved. Its category, when chosen, stands for YNAB's guess. "Skip to tomorrow" moves the day for catch-up only. "Send today's alert" sends what a wake would, at any hour.

## Acceptance

`tests/demo-data.test.ts` covers a plan with other accounts, read-only mode, filling, repeating, a stopped fill, starting over, moved dates, a later month, assigned amounts, the December register, a double press, and the page. On 2026-11-30 adding, answering, skipping, and starting over ran against a YNAB trial plan, which returned to the state it started in. Filling an empty plan ran against a fake. The trial plan was filled by a script that sent the same requests. Assigning the sample budget ran there the same day through the page. The built-in plan has no budget screen, so it assigns nothing.
