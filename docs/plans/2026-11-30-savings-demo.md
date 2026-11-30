---
title: Money-saving demo examples
description: Lead the public walkthrough with concrete spending alternatives in Julius's voice.
status: done
date: 2026-11-30
size: bounded
---

## Intent

The requested demo examples are a $22 DoorDash order compared with a home-cooked meal, a Starbucks latte compared with home coffee, and an HBO renewal alongside an existing Netflix payment. Julius should sound like a stern, practical parent who wants the household to keep its money.

## Design

Give the public static walkthrough its own fictional sample register, with explicit home-cost assumptions. Keep the existing SDK selection rules, five-card layout, local answer storage, category suggestion, and reset behavior. Customize only the three relevant sample prompts. Leave the live register format, provider integrations, and local operator demo unchanged.

The alternative was to add a savings recommendation engine to the shared SDK. That would expand a demo-content request into new live product behavior without real household cost evidence.

The examples use a $6.00 chicken, rice, and green bean dinner against $22.00 DoorDash; a $0.60 home latte against $6.75 Starbucks; and a $15.99 HBO renewal alongside a $15.49 Netflix payment. Display these as fictional USD prices and illustrative ingredient costs, not current market prices. Compute differences and totals from sample data. Ask one question, challenge the expense rather than the person, and retain the option to keep a subscription.

## Acceptance criteria

- The generated page contains all three examples, with $16.00 meal savings, $6.15 coffee savings, and a $31.48 combined subscription cost.
- The source of home-cost assumptions is visible and all prices are clearly fictional.
- The walkthrough retains five cards, category suggestions, persistent answers, reset, and static-only delivery.
- The local inbox demo and existing user CSS edits are preserved.

## Non-goals

Live price research, recipe recommendations, automatic cancellation, new provider behavior, and changes to the production budget model.

## Docs impact

Update the public walkthrough section of README.md and document the demo-only voice examples beside their source. No existing feature spec or decision records cover this walkthrough.

## Rulings

- [scope] Update the public walkthrough in place because the working demo changes are in src/public-demo — cost if wrong: low, the local workflow remains available for a separate content update.
- [data] Use explicit fictional costs rather than live price claims — cost if wrong: low, the demo assumptions can be edited independently.
- [docs] Use docs/plans for this short plan because AGENTS.md defines no plans directory — cost if wrong: low, the file can move.

## Tasks

1. Add sample data and deterministic Julius copy for the three requested examples; wire it into the static builder while preserving selection and rendering contracts.
2. Update page introduction and public README to describe the savings focus and ingredient assumptions. Preserve existing controls and CSS.
3. Adapt the existing public build assertions to verify example arithmetic and fictional-data disclosure; check stored answers and reset with the new keys. Run `bun --no-env-file test`, `bun --no-env-file run typecheck`, and `bun --no-env-file run build:public-demo`.

## Baseline

`bun --no-env-file test tests/public-demo.test.ts`: 3 passed. `bun --no-env-file test`: 70 passed. Expected provider-failure tests print fallback messages.

## Verification

The existing build test first failed because the HBO example was missing, then passed after the sample update. Final checks: all 70 tests passed, TypeScript reported no errors, the static walkthrough rebuilt in dist/public-demo, and git diff --check passed. Review confirmed five cards, one question per curated prompt, correct savings arithmetic, visible fictional-price assumptions, unchanged answer controls, and preservation of the pre-existing CSS edits. No publication was performed.
