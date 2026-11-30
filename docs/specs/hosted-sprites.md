---
title: Hosted Sprites
description: What runs on the demo Sprite, how an owner's Sprite differs, and what wakes each one.
---

## Behavior

Each Sprite runs the app and has its own Cloudflare Worker. Neither Worker has a web address.

| | Demo, `julius-hacksgiving` | An owner's Sprite |
| --- | --- | --- |
| Budget | A fictional household that follows the real calendar, `DEMO_HOUSEHOLD=on` | A Box register or a YNAB plan. Without `YNAB_WRITE_PLAN_ID`, no request other than GET is sent. |
| Chat actions | On, with approval: `AGENT_MODEL` and `CHANGES=approve` | Off until the owner sets both |
| Address | Public. The app asks for `APP_PASSWORD`. | The same, or private with a Sprites token in the Worker |

**Sharing the demo Sprite.** A Sprite has one address and one HTTP service. `julius-front` holds port 8080. It sends `/web`, `/web/*`, and any request carrying the judge Worker's header to `julius-judge` on 8081, and everything else to `julius-app` on 8082. It adds no access of its own. The judge service runs the app for each visitor on its own loopback port. [Web demo](web-demo.md) The judge demo still answers 403 without its secret, and the app still asks for its password. During a cold start it waits up to 10 seconds for a service that refuses the connection. It repeats nothing that may already have been handled.

**Updating the demo app.** Sprites will not restart `julius-app` while `julius-front` needs it. `sprite-env services signal julius-app TERM` and then `sprite-env services start julius-app` replaces the app and leaves the judge demo running. `sprite file push` cannot enter `/home/sprite`, so code arrives as a tar stream through `sprite exec`.

**The demo household** has the same purchases, categories, and renewals every month. A day reads the same each time and shows nothing from a later day. Dining ends most months over. No account stands behind it, and setting a Box register or YNAB connector with it is refused.

**A plan without Box.** A Sprite with a YNAB connector and no Box register uses the plan alone. `YNAB_SCHEDULE_IDS` names scheduled transactions to treat as renewals. Without it there are none.

**Installing a heartbeat.** `bun run heartbeat:setup --sprite NAME` reads `.env.sprite`, or the file named by `--env-file`. It checks the Cloudflare sign-in and wakes Julius once before it deploys anything. Secrets reach Wrangler on stdin. A rerun updates the same Worker. Exit 2 lists what a person has to do first.

**Signing in.** Ten wrong passwords in 15 minutes lock out that visitor and nobody else. The visitor is the `Sprite-Client-IP` header, which Sprites sets and a client cannot forge. An IPv6 visitor is their /64. Five hundred wrong passwords in that time, from anywhere, pause all sign-ins. A signed-in browser keeps its session.

**The setup wizard** ends a Sprite setup with an optional step, described as highly recommended. It copies a prompt for Claude, ChatGPT, or a coding agent. An agent in this folder follows `.agents/skills/julius-heartbeat`. A chat walks the person through the Cloudflare dashboard with the same Worker code, generated from `src/heartbeat.ts`. The prompt carries the Sprite's name when it is a plain one, and never a key.

## Acceptance

`tests/front.test.ts`, `tests/demo-household.test.ts`, and `tests/heartbeat-setup.test.ts`.
