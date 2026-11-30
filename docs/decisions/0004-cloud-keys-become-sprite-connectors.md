---
title: "0004: A Sprite cloud key becomes a connector, not a file on the Sprite"
description: "Ollama Cloud and TypeSafe keys from the wizard are stored as Sprites custom API connectors. The Sprite receives the gateway URL only."
status: accepted
date: 2026-11-30
decision-makers: agent (unattended run)
---

## Context

On a Sprite, Telegram's bot token is already exchanged for a custom API connector. The Sprite stores the gateway URL, not the token. Ollama Cloud and TypeSafe still require the person to add a connector in the Fly.io dashboard. The wizard asks them to paste those keys, and the pasted command is supposed to finish connector setup.

Sprite mode refuses to call Ollama or TypeSafe with a raw key. It calls `https://api.sprites.dev/v1/gateway/...`. A custom API connector can send `Authorization: Bearer <token>` and keep the token in the Sprites control plane.

## Options considered

1. **Keep the dashboard step.** The person creates the Ollama and TypeSafe connectors by hand, then pastes only the Telegram token and the Box file id. This matches today's terminal setup and leaves the keys out of the command. It is the extra account-hop the wizard is meant to remove. Rejected for those two providers.
2. **Write the keys into `.env.sprite` and copy that file onto the Sprite.** Setup would be short. It puts long-lived provider keys on the Sprite, which the Telegram path was built to avoid. Rejected.
3. **Create a Bearer custom API connector from the pasted key.** The Sprite gets a gateway URL. A connector the dashboard already created, matched by provider name, is reused and the pasted key is not sent. Box stays a dashboard connector because Box signs in with OAuth and the wizard has no Box token.

## Decision

When the wizard's command sets up a Sprite, an Ollama Cloud key creates or updates a custom API connector named `ollama-<sprite>` aimed at `https://ollama.com`, and a TypeSafe key does the same for `typesafe-<sprite>` aimed at `https://api.typesafe.ai`. Both use header auth with a Bearer prefix. `.env.sprite` receives the gateway URL and not the key. The terminal `sprite` interview does not do this; only the wizard command does.

## Consequences

A wrong key is still saved as a connector until doctor fails. Connector names are stable, so a rerun updates the same connector. Box, Pinecone, YNAB, and Slack are unchanged. The terminal interview still sends the person to the dashboard for Ollama and TypeSafe.

## Revisit when

Sprites offers a first-party Ollama or TypeSafe connector that can be created from a key in one API call, or Box can be connected without a dashboard OAuth.

## Links

- Spec: [setup-wizard](../specs/setup-wizard.md)
- Plan: [2026-11-30 setup wizard](../plans/2026-11-30-setup-wizard.md)
