---
title: Agent runtime
description: How a trigger becomes a saved job, a checkpointed run, and a change the owner approves.
---

## Behavior

**Triggers.** Three things start work: a scheduler's `POST /wake`, a Telegram message or button, and web chat. A wake reads the budget and register, creates check-ins, closes questions nobody answered in seven days, and finishes queued work an earlier pause or crash left behind. Sprites have no scheduler, so the wake has to come from outside.

**Intake.** `/telegram` checks its secret, saves the update under its update ID, and answers 200. A resent update is the same job. One worker runs jobs in the order they are due. A failed job retries after 2 seconds, 30 seconds, and 5 minutes, then moves to the dead letters. `/wake` reports `deadJobs` while any wait. A finished job keeps no payload. A Sprite pauses when nothing is connected, so the worker holds it awake through the Tasks API while it works.

**YNAB changes.** The server's first read takes this month's and last month's purchases. Later reads send `last_knowledge_of_server` and receive only what changed. The copy is reread in full once a day, when a changed row is a split, and whenever a delta looks wrong. Any other surprise falls back to the month read. HTTP 429 is returned as is. Balances, accounts, and settings are read every time.

**Runs.** With `AGENT_MODEL` set, a chat message is a run. Each model reply and tool result is saved with its working messages before the next step. A repeated event continues the same run from its last saved step, and a finished run returns its saved outcome. A run stops at 6 model calls, 40,000 tokens, 90 seconds of active time, or 3 questions. A thread about an uncategorized charge keeps its own category suggestion. A thread about another check-in gives the agent that check-in as context. A plain question in web chat keeps its usual reply, and the run speaks only when it did something. Web chat holds its request open, so its reply is lost if the process dies, but its steps and questions are saved. An earlier question in the thread goes back to the agent as the tool call behind it, with the owner's answer, and the chat model does not see it. Read as plain text, models copied its wording and said a question was waiting when none was.

**Brain.** The agent model plans with tools. When it fails, `OLLAMA_MODEL` takes the same step. Ollama Cloud has no structured outputs, so an action is a tool call that code validates. If both fail, a Telegram run retries once and then answers without a model.

**Deterministic first.** Code selects check-ins, does all arithmetic, finds purchases, and writes every question. The model picks a tool and its arguments. It sees short refs, not record IDs. An answer must use only figures in the records. It gets one chance to restate an answer that does not, then Julius uses a template.

**Approvals.** With `CHANGES=approve`, Julius may file a purchase, move money between two categories, or keep a renewal. Each becomes a question with Approve and Deny, on Telegram and in the inbox. The question is built from the records, and the model's own words are dropped once a run has one. A move cannot exceed what the category has, and when the owner names an amount, only that amount can be proposed. A newer question about the same thing replaces an unanswered one. A decision counts once, and an approval and its job are saved together. A button only works on its own message. After a change, Julius reads the budget again and closes or rewords the check-ins it settled, such as an overage it covered. New check-ins wait for the next wake.

A category the owner presses or types is their decision, so it is filed without a second question. A category that a model read into a reply is asked first.

**Making a change.** On a Sprite whose `YNAB_WRITE_PLAN_ID` repeats `YNAB_PLAN_ID`, Julius writes one purchase's category or two categories' assigned amounts. A category goes through the same SDK writer catch-up uses. He reads the current value first and leaves it alone if someone changed it. A move saves its target totals before its first write, so a retry cannot move the money twice. A move stopped halfway says which half landed. A split purchase is refused, because YNAB does not allow the edit. YNAB's saved values have to match, because it can answer 200 without saving. For any other budget, including a YNAB plan that is not named twice, the change is kept in Julius's database and applied on top of what he reads, and no request other than GET is sent.

**Visibility.** `/activity` lists runs with their steps, model calls, tokens, and time, and the jobs that could not finish. The inbox lists pending and settled changes. A change that finishes on a retry sends a Web Push line with no payee or amount, or a Telegram message when Telegram is set.

## Settings

| Setting | Use |
| --- | --- |
| `AGENT_MODEL` | Tool-calling model on the same Ollama connection as `OLLAMA_MODE`. Unset keeps chat as it was: answers only. |
| `CHANGES` | `off` (default) or `approve`. |
| `YNAB_WRITE_PLAN_ID` | Must repeat `YNAB_PLAN_ID`. Unset keeps YNAB read-only, whatever `CHANGES` says. |

## What Julius says

| Situation | Sentence |
| --- | --- |
| File a purchase | $18.99 at Juniper Books on Nov 24. File it under Books? Nothing moves until you say so. |
| Move money | $23.45 out of Dining and into Groceries. That leaves Dining with $21.55. Do it? |
| Keep a renewal | Keep Movie Club this month? I only write down a yes. |
| Done | Moved $23.45 from Dining to Groceries. Saved in YNAB. |
| Changed elsewhere | That purchase was filed somewhere else since I asked. I left it alone. |

## Checked against live models

On the fictional register through Ollama Cloud on 2026-11-30, `deepseek-v4.1-flash`, `mimo-v2.6-flash`, and `minimax-m3.1-flash` each turned "file the Juniper purchase under Books" and "cover the groceries overage from dining" into the right question in 2 to 4 model calls, under 4,000 tokens and 4 seconds. That is a handful of runs, not a score. YNAB change reads, filing, and moving ran against a YNAB trial plan the same day, including a repeat that changed nothing, and the plan was put back as it was. The Sprite hold has only run against a fake.

## Not built

- A second owner, or an identity beyond the Sprite's connectors.
- A model cost in money. The budget counts tokens.
- Approvals in Slack. A Slack owner uses the inbox.
- Rocket Money and Monarch. A new source implements `BudgetSource`, and a writer implements `ChangeWriter`.
- Long-term memory. See [memory](../memory.md).

## Acceptance

`tests/queue.test.ts`, `tests/ynab-delta.test.ts`, `tests/changes.test.ts`, `tests/agent.test.ts`, and `tests/agent-app.test.ts`.
