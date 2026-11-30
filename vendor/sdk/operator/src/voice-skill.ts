import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * How Julius talks, for a chat system prompt. It carries no show lines and no show names.
 * A model repeats what it is given, so the skill's line bank stays with the people and agents who write copy.
 */
export const juliusVoiceSkill = readFileSync(join(import.meta.dir, "julius-talk", "references", "prompt.md"), "utf8").trim();
