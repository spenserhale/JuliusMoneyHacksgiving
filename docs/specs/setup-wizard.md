---
title: Setup wizard
description: The browser setup page keeps secrets in the browser and hands them back as one stdin command.
---

## Behavior

The page's copy command is a leading space, then `bun run demo:setup apply <<'JULIUS'`, one JSON object, and a closing `JULIUS` line. The object is version 1 and names where Julius runs, who decides, and who speaks. Empty optional values and false booleans are left out. A value outside letters, digits, and `:_/.@+=~-` is rejected, so a newline or a quote never becomes a command. An unknown field or any version other than 1 is rejected. A Sprite cannot choose a local decision model.

## Acceptance

- `tests/setup-wizard.test.ts` covers the example object, the heredoc round trip, a bad version, an unknown field, a Sprite-local decision, and a secret with a space, newline, or quote.
