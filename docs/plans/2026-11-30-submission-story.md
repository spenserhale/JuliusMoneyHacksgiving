---
title: Submission story and hosted web demo
description: Explain Julius through three spending stories, then let judges try the app or run their own copy.
status: done
date: 2026-11-30
size: bounded
---

## Intent

The main submission page should explain Julius to judges as they scroll through the DoorDash, Starbucks, and overlapping streaming examples. It ends with two paths: `/web` on the builder's account and a GitHub link for installation and setup.

## Research and design

- [Linear planning](https://linear.app/plan): product scenes beside concise explanations.
- [Superhuman](https://superhuman.com/): show concrete tasks and assistant conversations in context.
- [Ramp product tour](https://ramp.com/explore-product): a distinct hands-on experience after explaining the product.

Use the existing cream, pine, copper, rounded controls, and Julius portrait. Build an editorial page with a bold opening, three large story sections showing a receipt, Julius's response, and the user's choice, then a short explanation of Box, Sprites, and Ollama. End with hosted-demo and repository calls to action. Use native scrolling, readable HTML without JavaScript, responsive stacked stories, visible keyboard focus, and reduced-motion support. Keep all sample amounts and cost assumptions from the previous change.

Move the existing interactive sample layout into a separate `/web` renderer. A dedicated public-demo Bun server serves the built landing assets at `/` and renders `/web` from the configured register. Sprite mode reads the owner's Box connector. Questions posted to `/web/chat` use the owner's configured Ollama and optional decision model. Provider keys remain server-side. Choices remain in each visitor's browser, without writing the register, owner inbox, Telegram, or SQLite. The local command uses the bundled fixture and clearly identifies that mode.

The runner-up was linking `/web` to the old static cards. It would fail the requested use of Box and Ollama. Extending the private inbox server would risk mixing public visitor actions with owner state, so use a separate server entry point.

## Acceptance criteria

- `/` explains all three examples in sequential usage scenes and ends with `/web` plus the actual repository URL.
- `/web` reads its configured register and accepts a bounded same-origin question through Ollama; unavailable providers return an honest, recoverable state.
- Public routes cannot reach owner wake, inbox mutations, SQLite, or messaging. Register identities and provider secrets are not embedded in generated assets.
- Browser choices persist and reset; native form submission works; desktop and mobile layouts remain usable without motion or JavaScript.
- Setup and deployment documentation distinguishes static explanation assets from the server required for the hosted demo.

## Decisions

Use a separate read-only public-demo service, as recorded in [0001](../decisions/0001-public-web-demo.md).

## Rulings

- [scope] Implement the working `/web` path alongside the landing page — the user asked judges to try the owner's configured providers — cost if wrong: low, the public entry point is separate.
- [deployment] Do not silently publish or change an existing Sprite's URL authentication — the deployment destination is not configured in this checkout — cost if wrong: low, deployment remains an explicit final operation.
- [data] Keep curated landing examples distinct from real register-driven check-ins — the fictional ingredient estimates are not household facts — cost if wrong: low, examples can be revised.

## Tasks

1. Frontend: retain `renderPublicDemo`'s existing argument contract, replace its returned page with the scrolling explainer, add `landing.ts` for optional story navigation, and update `demo.css` while preserving established branding. Owns only `src/public-demo/page.ts`, `src/public-demo/demo.css`, `src/public-demo/landing.ts`.
2. Web service: preserve the old sample layout in `web-page.ts`, add a chat form and provider states, and implement a separate `server.ts` with `/`, assets, `/web`, and `/web/chat`. Add a public start command. Reuse register and voice adapters; cap question length and model concurrency; cache simultaneous register reads. Never import Inbox into this entry point.
3. Integration: compile both browser entries, update build and route tests, document startup and server routing, and verify the explainer and web flow in the browser plus `bun --no-env-file test`, `bun --no-env-file run typecheck`, and `bun --no-env-file run build:public-demo`.

## Environment evidence

The setup status command reports no configured Box IDs or Ollama model/gateway in this checkout. It reports a signed-in Sprites CLI and a running local Ollama. This change can implement and test the production wiring but cannot honestly claim that the owner's hosted Box/Ollama demo is deployed.

## Verification

Final checks passed: `bun --no-env-file test` (91 tests), `bun --no-env-file run typecheck`, `bun --no-env-file run build:public-demo`, and `git diff --check`.

A fresh read-only code review found no important or critical issues. Its focused public-demo checks passed all 11 tests. The local review server is running with fictional fixture data and the installed local Ollama model; no cloud credentials were added.

The build emits only approved static assets and does not read live settings. Route tests verify same-origin questions, register-driven content, safe provider failures, amount grounding, three-call concurrency limits, shared register reads, and exclusion of owner routes/files/state.

Browser checks at 1440, 390, and 320 CSS pixels found no horizontal overflow. The three scenes, native chapter links, final calls to action, and `/web` controls work. A native form submission to a real local Ollama (`granite4.2:8b`) returned the register's Groceries overage of USD 23.45 without a browser origin or CSP failure. Cloud Box/Ollama connectivity and public deployment remain unverified because their settings are absent.

## UX review: first-time judge trial

**Verdict:** A first-time visitor can find the trial, record a decision, and return to the explanation.

**Walks:** Browser, two fresh simulated walkers who knew nothing about the product; shortest path four clicks. Briefs passed the label-leak check. Both saw “Kept this month” and a reduced pending count, then returned to the introduction.

| Walker | Outcome | Actions | Dead ends | Needed small print | Guessed |
| --- | --- | --- | --- | --- | --- |
| Hurried | Done | 4 | 0 | 0 | 0 |
| Careful | Done | 4 | 0 | 0 | 0 |

**Minor:** Native model questions can take time, so the submit button shows “Asking Julius…” and prevents duplicate presses while the page loads. Returning through browser history restores it.

**Limits:** Simulated walks establish that the path exists, not that real judges will find it. These walks used fictional local data with live questions unavailable; a separate browser check exercised the real local model. No public provider credentials or deployments were changed.
