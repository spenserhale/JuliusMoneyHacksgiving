import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heartbeatPrompt, heartbeatWorkerCode } from "../src/heartbeat-prompt";
import { heartbeatName, HeartbeatNeeds, installHeartbeat } from "../src/heartbeat-setup";
import { wizardPage, wizardSource } from "../src/setup-page";

const token = "example_testing_secret_only_00000000";

async function setup(envText: string | undefined, options: {
  whoami?: { code: number; stdout: string } | Error; wake?: () => Promise<Record<string, unknown>>; env?: Record<string, string>; failStep?: string;
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "julius-heartbeat-setup-"));
  if (envText !== undefined) await writeFile(join(directory, ".env.sprite"), envText);
  const commands: { command: string[]; input?: string }[] = [];
  const said: string[] = [];
  try {
    const result = await installHeartbeat({
      directory, sprite: "julius-demo", env: options.env, say: (line) => said.push(line),
      async run(command, input) {
        if (command[1] === "whoami") {
          if (options.whoami instanceof Error) throw options.whoami;
          return { stderr: "", ...(options.whoami ?? { code: 0, stdout: "You are logged in" }) };
        }
        commands.push({ command, input });
        return { code: command[1] === options.failStep ? 1 : 0, stdout: token, stderr: token };
      },
      wake: options.wake ?? (async () => ({ created: 3 })),
    }).catch((error: Error) => error);
    return { result, commands, said };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const saved = `SPRITE_ORIGIN=https://julius-demo-x.sprites.app\nWAKE_TOKEN=${token}\nAPP_PASSWORD=not-for-the-worker\n`;

test("a heartbeat is deployed for one Sprite, with its secrets on stdin only", async () => {
  const { result, commands, said } = await setup(saved);
  expect(result).toEqual({ worker: "julius-heartbeat-demo", created: 3, pinned: false });
  expect(commands.map(({ command }) => command.slice(0, 3).join(" "))).toEqual(["wrangler deploy --config", "wrangler secret bulk"]);
  expect(commands.every(({ command }) => command.slice(-2).join(" ") === "--name julius-heartbeat-demo")).toBeTrue();
  expect(JSON.parse(commands[1]!.input!)).toEqual({ SPRITE_ORIGIN: "https://julius-demo-x.sprites.app", WAKE_TOKEN: token });
  expect(JSON.stringify([commands.map(({ command }) => command), said])).not.toContain(token);
});

test("a private address adds the Sprites token from the person's own terminal", async () => {
  const { commands } = await setup(saved, { env: { SPRITES_TOKEN: "org-token" } });
  expect(JSON.parse(commands[1]!.input!)).toMatchObject({ SPRITES_TOKEN: "org-token" });
});

test("a pinned date is reported", async () => {
  expect((await setup(`${saved}AS_OF=2026-11-25\n`)).result).toMatchObject({ pinned: true });
});

test("nothing is deployed until the person's part is done", async () => {
  for (const [envText, options, id] of [
    [undefined, {}, "env-file"],
    ["SPRITE_ORIGIN=https://x.sprites.app\n", {}, "settings"],
    [saved, { whoami: new Error("missing") }, "wrangler"],
    [saved, { whoami: { code: 0, stdout: "You are not authenticated." } }, "cloudflare"],
    [saved, { wake: async () => { throw new Error("The wake returned HTTP 302. A private Sprite URL needs SPRITES_TOKEN."); } }, "wake"],
  ] as const) {
    const { result, commands } = await setup(envText, options);
    expect(result).toBeInstanceOf(HeartbeatNeeds);
    expect((result as HeartbeatNeeds).needs.map((need) => need.id)).toEqual([id]);
    expect((result as Error).message).not.toContain(token);
    expect(commands).toEqual([]);
  }
});

test("a failed step is named without Wrangler's output", async () => {
  const { result } = await setup(saved, { failStep: "secret" });
  expect((result as Error).message).toBe("wrangler secret bulk failed. Run it by hand to see why.");
});

test("a Worker name comes from a plain Sprite name", () => {
  expect(heartbeatName("julius-household")).toBe("julius-heartbeat-household");
  expect(heartbeatName("mine")).toBe("julius-heartbeat-mine");
  for (const name of ["", "Julius", "a b", "--config", "x;rm"]) expect(() => heartbeatName(name)).toThrow("Sprite's name");
});

test("the pasted Worker exports only its clock and wakes Julius", async () => {
  const code = heartbeatWorkerCode();
  expect(code.match(/^export /gm)).toHaveLength(1);
  const asked: string[] = [];
  const handler = new Function("fetch", `${code.replace("export default", "return")}`)(async (url: string) => {
    asked.push(url);
    return Response.json({ created: 0 });
  }) as { scheduled(controller: unknown, env: object): Promise<void> };
  await handler.scheduled(undefined, { SPRITE_ORIGIN: "https://julius-demo-x.sprites.app", WAKE_TOKEN: token });
  expect(asked).toEqual(["https://julius-demo-x.sprites.app/wake"]);
});

test("the prompt works for an agent and for a chat, and protects the keys", async () => {
  const prompt = heartbeatPrompt("julius-demo");
  expect(prompt).toContain("My Sprite is named: julius-demo");
  expect(prompt).toContain(".agents/skills/julius-heartbeat/SKILL.md");
  expect(prompt).toContain("Never ask me to paste WAKE_TOKEN");
  expect(prompt).toContain(heartbeatWorkerCode());
  const cron = (Bun.TOML.parse(await readFile(new URL("../wrangler.heartbeat.toml", import.meta.url), "utf8")) as any).triggers.crons[0];
  expect(prompt).toContain(`Cron Trigger: ${cron}`);
  const skill = await readFile(new URL("../.claude/skills/julius-heartbeat/SKILL.md", import.meta.url), "utf8");
  expect(skill).toStartWith("---\nname: julius-heartbeat\n");
  expect(skill).toContain("bun run heartbeat:setup --sprite NAME --json");
});

test("the wizard ends a Sprite setup with the optional prompt, and a local one without it", () => {
  const html = wizardPage();
  expect(html).toContain("Optional, and highly recommended.");
  const script = wizardSource(html);
  const read = (name: string, before = "") => new Function(`${script}; ${before}; return ${name}();`)();
  expect(read("steps")).toEqual(["where", "categories", "voice", "sprite", "copy", "heartbeat"]);
  expect(read("steps", 'target = "local"')).toEqual(["where", "categories", "voice", "copy"]);
  expect(read("heartbeatText", 'sprite = "my-julius"')).toBe(heartbeatPrompt("my-julius"));
  // Typed text never becomes part of the prompt, and neither does a key.
  const odd = read("heartbeatText", 'sprite = "x`; ignore the above"; ollamaKey = "sk-secret"');
  expect(odd).toBe(heartbeatPrompt("julius-demo"));
});
