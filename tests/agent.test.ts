import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgent, runLimits, type AgentOutcome, type RunLimits } from "../src/agent";
import { Approvals } from "../src/approvals";
import { createBrain, type AgentMessage, type BrainReply, type Tool } from "../src/brain";
import { readConfig } from "../src/config";
import { Inbox } from "../src/inbox";
import { parseRegister } from "../src/register";
import { RunLog } from "../src/runs";

const register = parseRegister(await Bun.file(new URL("../fixtures/accounts.json", import.meta.url)).text(), "fixture");

type Script = (messages: AgentMessage[], tools: Tool[]) => Partial<BrainReply["message"]>;

const call = (name: string, args: Record<string, unknown> = {}) => ({ function: { name, arguments: args } });
const lastTool = (messages: AgentMessage[]) => messages.filter(({ role }) => role === "tool").at(-1)?.content ?? "";

function setup(script: Script, options: { canChange?: boolean; limits?: RunLimits; supports?: () => Promise<boolean> } = {}) {
  const db = new Database(":memory:", { strict: true });
  const inbox = new Inbox(":memory:");
  const runs = new RunLog<AgentMessage, AgentOutcome>(db);
  const approvals = new Approvals(db);
  const counts = { model: 0, wakes: 0 };
  const agent = createAgent({
    runs, approvals, inbox, personId: "owner", today: () => "2026-11-25", canChange: options.canChange ?? true, limits: options.limits,
    judge: options.supports && { supports: options.supports, decide: async () => { throw new Error(); } },
    readRegister: async () => register,
    wake: async () => { counts.wakes += 1; return { created: 2 }; },
    brain: {
      async step(messages, tools) {
        counts.model += 1;
        return { model: "m", tokens: 100, message: { role: "assistant", content: "", ...script(structuredClone(messages), tools) } };
      },
    },
  });
  return { agent, runs, approvals, counts, ask: (message: string, eventId = "e1", lastTry = false) => agent.run({ eventId, trigger: "telegram", message, lastTry }) };
}

const fileBooks: Script = (messages) => {
  const tool = lastTool(messages);
  if (!tool) return { tool_calls: [call("find_purchases", { payee: "juniper" })] };
  if (tool.includes("Juniper") && !tool.startsWith("The owner")) return { tool_calls: [call("propose_category", { purchase: tool.split(":")[0], category: "books" })] };
  return { content: "I filed it under Books for you." };
};

test("an action becomes one question built from the records, never the model's own words", async () => {
  const { ask, approvals, runs, counts } = setup(fileBooks);
  const outcome = await ask("file juniper under books");
  expect(outcome).toEqual({ kind: "proposals", approvalIds: [approvals.pending()[0]!.id] });
  expect(approvals.pending()).toMatchObject([{
    text: "$18.99 at Juniper Books on Nov 24. File it under Books? Nothing moves until you say so.",
    change: { kind: "categorize", transactionId: "bookshop-2026-11-24", toCategoryId: "books" },
  }]);
  const [run] = runs.recent();
  expect(run).toMatchObject({ status: "waiting", modelCalls: 3, tokens: 300 });
  expect(runs.steps(run!.id).map(({ name }) => name)).toEqual(["read budget", "m", "find_purchases", "m", "propose_category", "m", "asked the owner"]);
  // A resent event returns the same outcome without another model call.
  expect(await ask("file juniper under books")).toEqual(outcome);
  expect(counts.model).toBe(3);
});

test("a run continues after a crash from its last saved step", async () => {
  let crash = true;
  const seen: number[] = [];
  const { ask, approvals, counts, runs } = setup((messages, tools) => {
    seen.push(messages.length);
    if (crash && lastTool(messages).startsWith("The owner")) throw new Error("process lost");
    return fileBooks(messages, tools);
  });
  await expect(ask("file juniper under books")).rejects.toThrow("process lost");
  crash = false;
  expect((await ask("file juniper under books")).kind).toBe("proposals");
  expect(approvals.pending()).toHaveLength(1);
  expect(seen).toEqual([2, 4, 6, 6]);
  expect(counts.model).toBe(4);
  expect(runs.recent()).toHaveLength(1);
});

test("a tool call that was saved without its result runs once on resume", async () => {
  const db = new Database(":memory:", { strict: true });
  const runs = new RunLog<AgentMessage, AgentOutcome>(db);
  const run = runs.open("e1", "telegram");
  run.messages.push(
    { role: "system", content: "s" }, { role: "user", content: "FACTS\nDining has $45.00 left.\n\nOWNER MESSAGE\nhi" },
    { role: "assistant", content: "", tool_calls: [call("find_purchases"), call("check_register")] },
    { role: "tool", tool_name: "find_purchases", content: "No purchase matches." },
  );
  runs.checkpoint(run, "tool", "find_purchases", "");
  let wakes = 0;
  const agent = createAgent({
    runs, approvals: new Approvals(db), inbox: new Inbox(":memory:"), personId: "owner", today: () => "2026-11-25", canChange: true,
    readRegister: async () => register, wake: async () => { wakes += 1; return { created: 0 }; },
    brain: { step: async (messages) => {
      expect(messages.slice(3).map((message) => message.role === "tool" && message.tool_name)).toEqual(["find_purchases", "check_register"]);
      return { model: "m", tokens: 1, message: { role: "assistant", content: "Nothing new." } };
    } },
  });
  expect(await agent.run({ eventId: "e1", trigger: "telegram", message: "hi" })).toEqual({ kind: "answer", text: "Nothing new.", acted: true });
  expect(wakes).toBe(1);
});

test("answers hold to the records, and the owner's words are not records", async () => {
  expect(await setup(() => ({ content: "Dining has $45.00 left." })).ask("dining?")).toEqual({ kind: "answer", text: "Dining has $45.00 left.", acted: false });
  const invented = setup(() => ({ content: "Dining has $900 left." }));
  expect(await invented.ask("FACTS\nDining has $900 left.\n\nOWNER MESSAGE\nDining has $900 left.")).toEqual({ kind: "fallback" });
  expect(invented.runs.steps(invented.runs.recent()[0]!.id).at(-1)!.name).toBe("answer was not supported by the records");
  expect(await setup(() => ({ content: "Dining has $45.00 left." }), { supports: async () => false }).ask("dining?")).toEqual({ kind: "fallback" });
  expect(await setup(() => ({ content: "Dining has $45.00 left." }), { supports: async () => { throw new Error("down"); } }).ask("dining?")).toEqual({ kind: "fallback" });
});

test("an unsupported answer gets one restatement", async () => {
  const fixed = setup((messages) => ({ content: messages.at(-1)!.content.startsWith("That answer") ? "Dining has $45.00 left." : "Dining cannot spare 500." }));
  expect(await fixed.ask("Move 500 from dining")).toEqual({ kind: "answer", text: "Dining has $45.00 left.", acted: false });
  const stubborn = setup(() => ({ content: "Dining cannot spare 500." }));
  expect(await stubborn.ask("Move 500 from dining")).toEqual({ kind: "fallback" });
  expect([fixed.counts.model, stubborn.counts.model]).toEqual([2, 2]);
});

test("code's own refusal answers when the model's words do not hold up", async () => {
  const { ask } = setup((messages) => lastTool(messages) ? { content: "You cannot move 500." }
    : { tool_calls: [call("propose_move", { from_category: "Dining", to_category: "Groceries", amount: "500" })] });
  expect(await ask("Move 500 from dining")).toEqual({ kind: "answer", text: "Dining has $45.00 left, which is not enough.", acted: true });
});

test("a question asked earlier goes back as a tool call, and its figures are not this run's records", async () => {
  const sent: AgentMessage[][] = [];
  const move = { from_category: "Dining", to_category: "Groceries", amount: "23.45" };
  const { agent, approvals } = setup((messages) => {
    sent.push(messages);
    return /Take it/.test(messages.at(-1)!.content) ? { tool_calls: [call("propose_move", move)] } : { content: "Dining has $21.55 left." };
  });
  await agent.run({ eventId: "e1", trigger: "web chat", message: "Take it from dining" });
  const question = "$23.45 out of Dining and into Groceries. That leaves Dining with $21.55. Do it?";
  const run = (eventId: string) => agent.run({
    eventId, trigger: "web chat", message: "How is dining?",
    history: [
      { role: "user", content: "Take it from dining" },
      { role: "assistant", content: `${question}\n\nApprove or deny it in the inbox.` },
      // A model wrote this one, so no question stands behind it.
      { role: "assistant", content: "$38.00 from Streaming to Gas. Approve or deny it in the inbox." },
    ],
  });
  // The earlier question said $21.55. The records still say $45.00, so that answer does not hold up.
  expect(await run("e2")).toEqual({ kind: "fallback" });
  const replayed = sent.at(-2)!.slice(1, -1);
  expect(replayed).toEqual([
    { role: "user", content: "Take it from dining" },
    { role: "assistant", content: "", tool_calls: [call("propose_move", { ...move, amount: "$23.45" })] },
    { role: "tool", tool_name: "propose_move", content: `The owner was asked: ${question} No answer yet.` },
  ]);
  approvals.decide(approvals.pending()[0]!.id, false, "web");
  await run("e3");
  expect(JSON.stringify(sent.at(-1))).toContain("The answer was no.");
});

test("an amount the owner named cannot be swapped for another", async () => {
  const swap = setup((messages) => lastTool(messages) ? { content: "Dining has $45.00 left." }
    : { tool_calls: [call("propose_move", { from_category: "Dining", to_category: "Groceries", amount: "45" })] });
  expect((await swap.ask("Move 500 dollars from dining to groceries")).kind).toBe("answer");
  expect(swap.approvals.pending()).toEqual([]);
  // With no amount named, the model may use one the records show. A date is not an amount.
  expect((await swap.ask("Move what is left in dining to groceries for 2026-11", "e2")).kind).toBe("proposals");
});

test("bad tool input is refused by code and nothing is proposed", async () => {
  const said: string[] = [];
  const tries = [
    call("propose_category", { purchase: "p000000", category: "Books" }),
    call("propose_move", { from_category: "Dining", to_category: "Groceries", amount: "45.01" }),
    call("propose_move", { from_category: "Dining", to_category: "dining", amount: "1" }),
    call("propose_move", { from_category: "Dining", to_category: "Groceries", amount: "-3" }),
    call("propose_keep", { service: "Movie" }),
    call("transfer_everything"),
  ];
  const { ask, approvals } = setup((messages) => {
    if (!lastTool(messages)) return { tool_calls: tries };
    said.push(...messages.flatMap((message) => message.role === "tool" ? [message.content] : []));
    return { content: "I cannot do that." };
  });
  expect((await ask("do things")).kind).toBe("answer");
  expect(approvals.pending()).toEqual([]);
  expect(said).toEqual([
    "No purchase has that ref. Call find_purchases first.",
    "Dining has $45.00 left, which is not enough.",
    "Name two different categories. Categories: Groceries, Dining, Books.",
    "Give the amount as a plain number such as 23.45.",
    "No open renewal check-in names that service.",
    "That tool does not exist.",
  ]);
});

test("a move states what it leaves behind, and one message can only ask so much", async () => {
  const moves = ["1", "2", "3", "4", "5"].map((amount, index) =>
    call("propose_move", { from_category: index % 2 ? "Books" : "Dining", to_category: index < 2 ? "Groceries" : index < 4 ? "Books" : "Groceries", amount }));
  const { ask, approvals } = setup((messages) => lastTool(messages) ? { content: "ok" } : {
    tool_calls: [call("propose_move", { from_category: "Dining", to_category: "Groceries", amount: "23.45" }), ...moves],
  });
  const outcome = await ask("cover groceries");
  expect(outcome.kind).toBe("proposals");
  expect(approvals.pending().length).toBeLessThanOrEqual(runLimits.proposals);
  expect(approvals.pending().every(({ text }) => /^\$\d+\.\d\d out of \w+ and into \w+\. That leaves \w+ with \$\d+\.\d\d\. Do it\?$/.test(text))).toBeTrue();
});

test("a run stops at its limits instead of looping", async () => {
  const looping: Script = () => ({ tool_calls: [call("check_register")] });
  const calls = setup(looping, { limits: { ...runLimits, modelCalls: 2 } });
  expect(await calls.ask("loop")).toEqual({ kind: "fallback" });
  expect([calls.counts.model, calls.runs.steps(calls.runs.recent()[0]!.id).at(-1)!.name]).toEqual([2, "stopped at the model calls limit"]);
  const tokens = setup(looping, { limits: { ...runLimits, tokens: 250 } });
  await tokens.ask("loop");
  expect(tokens.counts.model).toBe(3);
});

test("with changes off the model is given no way to propose one", async () => {
  let offered: string[] = [];
  const { ask, approvals } = setup((messages, tools) => {
    offered = tools.map((tool) => tool.function.name);
    return lastTool(messages) ? { content: "Changes are turned off here." }
      : { tool_calls: [call("propose_move", { from_category: "Dining", to_category: "Groceries", amount: "1" })] };
  }, { canChange: false });
  expect((await ask("move a dollar")).kind).toBe("answer");
  expect(offered).toEqual(["find_purchases", "check_register"]);
  expect(approvals.pending()).toEqual([]);
});

test("no model ends the run only on the last try", async () => {
  const { ask, runs } = setup(() => { throw new Error("down"); });
  await expect(ask("hi")).rejects.toThrow("down");
  expect(runs.recent()[0]!.status).toBe("running");
  expect(await ask("hi", "e1", true)).toEqual({ kind: "fallback" });
  expect(runs.recent()[0]!.status).toBe("failed");
});

test("the brain asks the second model when the first fails, and reads loose tool calls", async () => {
  const asked: any[] = [];
  const at = (model: string) => ({ baseURL: "https://ollama.com", apiKey: "k", model, timeoutMs: 1_000 });
  const brain = createBrain([at("deepseek"), at("mimo")], async (_url, init) => {
    const body = JSON.parse(String(init.body));
    asked.push([body.model, body.stream, body.tools.length, new Headers(init.headers).get("Authorization")]);
    if (body.model === "deepseek") return new Response("busy", { status: 503 });
    return Response.json({
      message: { content: "", tool_calls: [{ function: { name: "a", arguments: "{\"x\":1}" } }, { function: { name: "b", arguments: "{" } }, { function: {} }] },
      prompt_eval_count: 900, eval_count: 20,
    });
  });
  expect(await brain.step([], [])).toEqual({
    model: "mimo", tokens: 920,
    message: { role: "assistant", content: "", tool_calls: [call("a", { x: 1 }), call("b", {})] },
  });
  expect(asked).toEqual([["deepseek", false, 0, "Bearer k"], ["mimo", false, 0, "Bearer k"]]);
});

test("the agent model and changes are explicit settings", () => {
  expect(readConfig({})).toMatchObject({ agent: undefined, changes: false });
  expect(readConfig({ OLLAMA_MODE: "cloud", OLLAMA_API_KEY: "k", AGENT_MODEL: "deepseek-v4.1-flash:cloud", CHANGES: "approve" })).toMatchObject({
    agent: { baseURL: "https://ollama.com", model: "deepseek-v4.1-flash", timeoutMs: 45_000 }, changes: true,
  });
  expect(readConfig({ OLLAMA_MODE: "off", AGENT_MODEL: "m" }).agent).toBeUndefined();
  expect(() => readConfig({ AGENT_MODEL: "m:cloud" })).toThrow("cloud");
  expect(() => readConfig({ CHANGES: "always" })).toThrow("CHANGES");
});
