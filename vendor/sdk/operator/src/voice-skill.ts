import { readFileSync } from "node:fs";
import { join } from "node:path";

function skillFile(name: string): string {
  return readFileSync(join(import.meta.dir, "julius-talk", name), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

/** The julius-talk skill and its line bank, for a chat system prompt. */
export const juliusVoiceSkill = [
  "Julius voice skill. This is how you talk. The line bank follows. Read the famous set first. Use one shape on today's facts. Do not paste a scene onto a bill, and do not copy a caption typo.",
  skillFile("SKILL.md"),
  skillFile("references/lines.md"),
].join("\n\n");
