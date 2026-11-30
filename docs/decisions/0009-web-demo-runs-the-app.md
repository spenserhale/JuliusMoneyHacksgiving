---
title: "0009: The web demo runs the app, one copy per visitor"
description: "/web serves the real inbox, chat, and catch-up instead of a page of its own. Each visitor gets a private copy of the fictional household."
status: accepted
date: 2026-11-30
decision-makers: "Spenser Hale (accepted), Claude (drafted)"
---

## Context

[0001](0001-public-web-demo.md) made `/web` a separate page with browser-only answers and one question at a time. The app then gained a full inbox, chat threads, approvals, and catch-up, and `/web` had none of them. Spenser asked for it to catch up. Judges share one password, so they must not share answers.

## Options considered

1. **Run the app for each visitor.** One set of pages. Costs a SQLite file and a loopback port per visitor.
2. **Rebuild the new screens in the demo page.** Keeps the demo stateless, and it falls behind again with the next feature.
3. **Send judges to the shared app on the demo Sprite.** Nothing to build. Every judge would see and change the same inbox, and its password also opens actions meant for the owner.
4. **Give every page in the app a visitor.** One database for all. Every table and query would carry a visitor for the sake of the demo.

## Decision

Use option 1. The judge service starts the app with settings built for a visitor and rewrites its pages under `/web`. The Worker forwards a fixed list of paths. The Worker's own fixture page is removed, because the app cannot run there and a second page would fall behind.

This replaces 0001's rule that the demo never creates an inbox and keeps answers only in the browser. Its password, limits, and separation from the owner's inbox stand.

## Consequences

A visitor's questions and replies are now stored, in their copy, until they reset it or it has sat 12 hours. With `AGENT_MODEL` a question can take several model calls, so the same limits allow more use of the host's account than before. Web Push and the effort slider stay off in the demo.

A build from before this change leaves `demo.js` in `dist/public-demo`, and the next build removes it.

## Revisit when

More than a few dozen people use the demo at once, or a visitor needs to come back to the same copy from another browser.
