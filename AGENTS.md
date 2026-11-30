# Working on Julius Money Hacksgiving

Start with the [edition README](README.md) for the demo, setup, and verification commands. Before you change a sentence Julius says, read the [talking guide](../docs/julius-voice.md) and use the `julius-talk` skill. This folder is the standalone contest project. Keep a fresh checkout runnable with the fictional local fixture. Use the same workflow with a Box register on a private Sprite for the partner demo.

Preserve both entry points when changing the budget model: interactive operator chat and scheduled check-ins. Use synthetic records for tests. Keep durable answers and idempotent wakes working across restarts. Refresh vendored shared code using the README procedure.

For the public judge demo, use the [judge deployment instructions](README.md#dedicated-judge-sprite-with-live-replies). Cloudflare serves the walkthrough and forwards judge login and chat to `julius-hacksgiving`. Keep the fictional register, password gate, and chat limits in place. That Sprite also runs the full app on a fictional household behind `julius-front`. [Hosted Sprites](docs/specs/hosted-sprites.md) Personal YNAB data belongs on `julius-personal`, which is public behind `APP_PASSWORD` and must never get `YNAB_WRITE_PLAN_ID` unless the owner asks for it.

For an owner's Telegram or Box setup, use the [setup skill](.agents/skills/julius-demo-setup/SKILL.md). For hosted setup, pass the owner's separate Sprite name explicitly with `--sprite`. The legacy default, `julius-demo`, was retired. Never read `.env` or `.env.sprite`. `bun run demo:setup status --json` reports which settings exist.

For the Worker that wakes a Sprite, use the [heartbeat skill](.agents/skills/julius-heartbeat/SKILL.md).
