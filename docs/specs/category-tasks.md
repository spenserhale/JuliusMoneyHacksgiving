---
title: Categories to approve
description: The inbox lists each charge without a category as a task with a suggestion, an approval, and a chat.
---

After a wake, Julius takes the category names from the budget adapter (YNAB, a Box budget file, the register, or a local file) and asks the decision model which one fits each open charge that has none. Hidden and card payment categories are left out. Push alerts go out first. The wake waits up to 20 seconds for suggestions, and slower ones finish on their own.

The inbox shows those charges under **Categories to approve**:

- **Approve** the suggestion. It appears when the decision model is above 70% on both questions, or when the speaking model names one listed category. Only the first shows a percentage.
- Pick another category from the budget's list.
- **Chat about this** opens one chat per charge and browser, with the check-in already in it. What the owner says there goes to the decision model as the owner's reply. If it points to a category, Julius offers an Approve button in the chat, once per category.
- Write a reason instead, or acknowledge it.

Approving saves the category in the inbox. It writes nothing to YNAB or Box. On a YNAB plan where catch-up has started, catch-up asks about categories and the inbox does not. [YNAB catch-up](ynab-catch-up.md)

If the decision model is off or down, the list is offered unranked and the next wake asks again. A changed category list is ranked again. With Telegram configured, Telegram prepares the cards instead.
