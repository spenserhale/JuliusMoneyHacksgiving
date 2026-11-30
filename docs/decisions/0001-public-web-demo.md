---
title: Separate public web demo service
description: Let judges use the owner's configured providers without accessing the private inbox.
status: accepted
date: 2026-11-30
decision-makers: agent, implementing the user's request
---

> [0009](0009-web-demo-runs-the-app.md) changes where answers are kept and what `/web` shows.

## Context

The user requested a public submission explainer and `/web` using their Box register and Ollama subscription. The existing server exposes the owner's durable inbox behind Sprite authentication or loopback. Its Telegram mode deliberately disables browser inbox routes on a public Sprite.

## Options considered

1. Reuse the private inbox routes. This couples public answers to the owner's saved decisions and deployment authentication.
2. Provide only static cards. This avoids provider access but does not meet the requested hosted experience.
3. Run a separate read-only public demo service using the existing provider adapters.

## Decision

Choose the separate service. Starting it explicitly shares the configured demo register with visitors and uses the configured Ollama for their questions. Do not change URL authentication on an existing deployment. Store sample decisions only in visitor browser storage. Serve a limited set of public paths, use bounded questions and concurrent model calls, and never create an Inbox or send messages.

## Consequences

The hosted demo needs server routing in addition to static assets. The owner can use the existing Sprite connector configuration, while the private inbox remains independent. Provider configuration and public hosting must be supplied before the hosted experience is live. Revisit if visitors need their own accounts or durable shared answers.

`/web` asks for `PUBLIC_DEMO_PASSWORD` before it reads the register or calls the model. When that variable is unset, the shared password is `Hacksgiving`. Each connecting IP can send 20 questions an hour, alongside the existing cap of three simultaneous model calls. The explainer at `/` stays available without the password.

## Production deployment

Cloudflare serves the explainer and forwards the judge forms to the dedicated `julius-hacksgiving` Sprite. The live judge service reads the bundled fictional register, calls Ollama through its Sprites connector, and asks for the shared password `Hacksgiving`, which the password page hints at. The Sprite validates the Worker secret on every request. A persistent SQLite store enforces the per-IP limit and a total of 120 chat attempts per rolling hour. The separate owner workflow can use Box. [Deployment details](../../README.md#dedicated-judge-sprite-with-live-replies)
