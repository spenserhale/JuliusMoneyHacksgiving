# What Julius remembers

Julius's memory today is enough for a demo. This page says what exists and what to improve.

## Today

| Memory | Where | How it is used |
| --- | --- | --- |
| Answers to check-ins | `inbox`, `budget_inbox` | Stops a question from being asked twice. The reason is saved and shown, but never read again. |
| Conversation | `chat_thread`, `chat_message` | Web chat sends the last few turns to the model. A Telegram message does not see earlier ones. |
| Approved and denied changes | `approvals` | Shown in the inbox. A denial does not change what Julius proposes next. |
| Similar payees | The budget month, or Pinecone when it is on | Evidence under an uncategorized check-in. |
| Runs | `agent_runs`, `agent_steps` | An audit trail. The model does not read it. |

Everything is in one SQLite file on the Sprite's disk. A deleted Sprite takes it along.

## Improve later

1. **Learn from answers.** Save payee and category from each approved filing, and suggest that category before asking a model. This is a query, not a prompt.
2. **Remember reasons.** When the owner says "the kids are halfway through a series," the next renewal should know. Save it with its source and date, and quote it back.
3. **Respect a no.** A denied change should not be proposed again until something in the records changes.
4. **Standing preferences.** "Never take from Savings" and "ask me on Sundays" belong in a small table that code enforces.
5. **Telegram context.** Send the last few turns of the same exchange, as web chat does.
6. **Forgetting.** Let the owner list and delete what Julius saved, and set how long each kind is kept.
7. **Backup.** Copy the database somewhere a lost Sprite cannot reach.

Each saved memory should name the message or record it came from. Text from a payee name or a memo is data and should never become a preference.
