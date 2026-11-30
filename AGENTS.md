# Working on Julius Money Hacksgiving

Start with the [edition README](README.md) for the demo, setup, and verification commands. Before you change a sentence Julius says, read the [talking guide](../docs/julius-voice.md) and use the `julius-talk` skill. This folder is the standalone contest project. Keep a fresh checkout runnable with the fictional local fixture. Use the same workflow with a Box register on a private Sprite for the partner demo.

Preserve both entry points when changing the budget model: interactive operator chat and scheduled check-ins. Use synthetic records for tests. Keep durable answers and idempotent wakes working across restarts. Refresh vendored shared code using the README procedure.

To set up the demo for someone, use the `julius-demo-setup` skill in [.agents/skills](.agents/skills/julius-demo-setup/SKILL.md). Never read `.env` or `.env.sprite`. `bun run demo:setup status --json` reports which settings exist.
