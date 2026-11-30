---
title: "0003: The setup page never receives a secret"
description: "A loopback wizard collects keys in the browser. The person pastes one stdin command to apply them."
status: accepted
date: 2026-11-30
decision-makers: agent (unattended run)
---

## Context

`bun run demo:setup` interviews a person in the terminal. That works, and agents can drive `--json`, but a non-technical person has to know which variable is which while a prompt hides what they paste. They asked for a WordPress-style setup: run one command, answer in the browser, with a link to the Ollama Cloud keys page, then finish in the terminal.

The page is on loopback. A form that posted the keys to that server would still be open to any website, which can call `http://127.0.0.1` from the person's browser. The existing setup rule is that a token is never a command argument.

## Options considered

1. **Post the form to the loopback server.** One step, and the server writes `.env`. Any site the person has open can post to that port. Rejected.
2. **Copy the keys to the clipboard and run `pbpaste | bun run demo:setup apply`.** The shell history stays clean. The person never pastes the keys, which is not what they asked for, and `pbpaste` is macOS-only. Rejected.
3. **Keep the keys in the page and copy one heredoc command.** The server never sees a secret. The shell feeds the JSON on stdin, so it is not a process argument. The person pastes one block, which is the request.

## Decision

The no-argument interactive command serves a loopback page and does not accept a request body. Pasted values stay in page memory. The last step copies `bun run demo:setup apply` with the choices and secrets in a stdin heredoc. `apply` rejects a secret passed as an argument.

## Consequences

The person needs a second terminal, because the first one is serving the page. The pasted block is in that terminal's scrollback. A leading space is on the command for shells that skip spaced history lines; that is not a guarantee. `demo:setup local` and `demo:setup sprite` stay terminal interviews, and `--json` never opens the page.

## Revisit when

Setup moves off the person's computer, or the shell can apply a clipboard payload on every system they use without a second paste.

## Links

- Spec: [setup-wizard](../specs/setup-wizard.md)
- Plan: [2026-11-30 setup wizard](../plans/2026-11-30-setup-wizard.md)
