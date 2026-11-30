import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimsSaved, fixChatUrl, ownerReply, renderNotice, unmatchedAmounts } from "../src/chat-reply";
import { renderAssistantContent } from "../src/chat-rich";
import { readConfig } from "../src/config";
import { createVoice, type OllamaConfig } from "../src/ollama";
import { startServer } from "../src/server";

const facts = "Category Groceries: USD 23.45 over.\n2026-11-25: USD 58.40 at Corner Market, Groceries.\nOpen check-ins: 5.";
const cloud: OllamaConfig = { baseURL: "https://ollama.com", apiKey: "cloud-key", model: "mimo-v2.6-flash", timeoutMs: 100 };
const local: OllamaConfig = { baseURL: "http://127.0.0.1:11434", model: "qwen:27b", timeoutMs: 100 };
const question = "Where did I spend the most?";

const ask = (ollama: OllamaConfig, respond: () => Response | Promise<Response>) => ownerReply({
  voice: createVoice(ollama, async () => respond()), ollama, facts, history: [], question,
});
const says = (content: string) => () => Response.json({ message: { content } });

test("a correct answer is shown, with number words and rich blocks", async () => {
  for (const answer of [
    "Corner Market took the most. $58.40. That's $58.40 worth of groceries.",
    "Five check-ins sitting here. None of this gets cheaper sitting here.",
    "```tidbits\nBiggest charge | USD 58.40 | Corner Market\n```",
  ]) expect(await ask(cloud, says(answer))).toEqual([{ role: "assistant", text: answer }]);
});

test("an amount the register does not state is flagged under the answer", async () => {
  const replies = await ask(cloud, says("You have USD 900.00 left."));
  expect(replies.map(({ role }) => role)).toEqual(["assistant", "notice"]);
  const html = renderNotice(replies[1]!.text);
  expect(html).toContain("I could not find USD 900.00 in your register.");
  expect(html).toContain('href="https://docs.julius.money/operate/fix-chat/#an-amount-is-not-in-the-register"');
  expect(html).toContain('href="/"');

  expect(unmatchedAmounts("Groceries is over by $23.45 for 2026-11-25. Taco number 6.", facts)).toEqual([]);
  expect(unmatchedAmounts("$23.45 and $58.40 make $81.85, not $81.85.", facts)).toEqual(["$81.85"]);
  expect(unmatchedAmounts("$1,200.00", "USD 1200.00")).toEqual([]);
});

test("each failure names the problem and links to the fix", async () => {
  const status = (code: number) => () => Response.json({ error: "secret detail" }, { status: code });
  const cases: [OllamaConfig, () => Response | Promise<Response>, string, string][] = [
    [cloud, status(401), "Ollama Cloud rejected the API key.", "https://ollama.com/settings/keys"],
    [cloud, status(402), "mimo-v2.6-flash needs a paid Ollama plan", "https://ollama.com/pricing"],
    [cloud, status(403), "Ollama Cloud refused mimo-v2.6-flash", "https://ollama.com/settings/keys"],
    [cloud, status(404), "Ollama Cloud does not have mimo-v2.6-flash.", "https://ollama.com/search?c=cloud"],
    [cloud, status(429), "Wait a minute, then ask again.", "https://ollama.com/pricing"],
    [cloud, status(500), "Ollama returned an error (HTTP 500).", `${fixChatUrl}#ollama-returned-an-error`],
    [cloud, says(""), "The chat model sent back an empty reply.", `${fixChatUrl}#ollama-returned-an-error`],
    [cloud, () => { throw new Error("offline"); }, "Ollama Cloud did not answer in time.", `${fixChatUrl}#ollama-did-not-answer`],
    [local, () => { throw new Error("offline"); }, "Ollama on this computer did not answer.", `${fixChatUrl}#ollama-did-not-answer`],
    [local, status(404), "qwen:27b is not installed on this computer.", `${fixChatUrl}#the-model-was-not-found`],
    [{ ...cloud, baseURL: "https://api.sprites.dev/v1/gateway/ollama/c" }, status(403), "The Ollama connector refused", "https://fly.io/dashboard"],
  ];
  for (const [ollama, respond, text, href] of cases) {
    const [reply, ...rest] = await ask(ollama, respond);
    expect(rest).toEqual([]);
    expect(reply?.role).toBe("notice");
    const html = renderNotice(reply!.text, question);
    expect(html).toContain(text);
    expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain("secret detail");
    expect(html).not.toContain("check-ins need your answer");
  }
});

test("a missing model, budget, or register says which one is missing", async () => {
  const base = { history: [], question };
  const text = async (options: Parameters<typeof ownerReply>[0]) => renderNotice((await ownerReply(options))[0]!.text);
  expect(await text({ ...base, facts })).toContain("No chat model is connected.");
  expect(await text({ ...base })).toContain("Your register has no budget in it");
  expect(await text({ ...base, registerFailed: true })).toContain("I could not read your register file.");
  expect(await text({ ...base, registerFailed: true, sprite: true })).toContain("https://fly.io/dashboard");
});

test("every notice links somewhere, and help goes to the docs page", () => {
  const headings = new Set<string>();
  for (const code of ["no-model", "no-budget", "register", "unreachable", "key", "refused", "plan", "model", "busy", "provider", "empty", "amounts"]) {
    for (const place of ["local", "cloud", "sprite"]) {
      const html = renderNotice(`${code} ${place} detail`);
      expect(html).toContain("href=");
      for (const [, heading] of html.matchAll(/href="https:\/\/docs\.julius\.money\/operate\/fix-chat\/#([^"]+)"/g)) headings.add(heading!);
    }
  }
  // These are headings in the published page. A renamed heading would leave a dead link.
  expect([...headings].sort()).toEqual([
    "a-key-or-connector-was-refused", "an-amount-is-not-in-the-register", "connect-a-chat-model", "ollama-did-not-answer",
    "ollama-returned-an-error", "the-model-needs-a-paid-plan", "the-model-was-not-found", "the-register-could-not-be-read",
    "the-register-has-no-budget",
  ]);
});

test("a model cannot put a link or markup in the chat", () => {
  for (const text of ["See https://example.com.", "[Fix it](https://example.com)", "**Go** [here](javascript:alert(1))", "<a href=\"https://example.com\">x</a>", "> [x](/help)"]) {
    expect(renderAssistantContent(text)).not.toContain("<a ");
  }
});

test("a notice escapes its detail, and Ask again keeps the question", () => {
  const html = renderNotice('plan cloud <b>"x"</b>', 'Is "Dining" over?');
  expect(html).toContain("&lt;b&gt;");
  expect(renderNotice("unreachable cloud", 'Is "Dining" over?')).toContain('data-prompt-chip="Is &quot;Dining&quot; over?"');
  expect(renderNotice("constructor local")).toContain("I could not answer that.");
});

test("the chat shows a notice and hides it from the model", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-chat-notice-"));
  const seen: { messages: { role: string; content: string }[] }[] = [];
  let broken = true;
  const ollama = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      seen.push(await request.json() as typeof seen[number]);
      return broken ? Response.json({}, { status: 404 }) : Response.json({ message: { content: "Groceries is USD 23.45 over." } });
    },
  });
  const app = startServer(readConfig({
    PORT: "0", STATE_DB: join(directory, "inbox.sqlite"), OLLAMA_MODEL: "gemma", OLLAMA_URL: `http://127.0.0.1:${ollama.port}`,
  }));
  try {
    const cookie = (await fetch(`${app.origin}/chat`)).headers.get("Set-Cookie")!.split(";")[0]!;
    const send = async (message: string) => {
      await fetch(`${app.origin}/chat`, {
        method: "POST", redirect: "manual",
        headers: { Origin: app.origin, Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ message }),
      });
      return (await fetch(`${app.origin}/chat`, { headers: { Cookie: cookie } })).text();
    };
    for (const path of ["/", "/chat"]) {
      expect(await (await fetch(app.origin + path)).text()).toContain('href="https://docs.julius.money/"');
    }
    expect(await (await fetch(`${app.origin}/chat`)).text()).toContain(`href="${fixChatUrl}"`);
    const failed = await send(question);
    expect(failed).toContain("gemma is not installed on this computer.");
    expect(failed).toContain('href="https://docs.julius.money/operate/fix-chat/#the-model-was-not-found"');
    broken = false;
    expect(await send("How is Groceries?")).toContain("Groceries is USD 23.45 over.");
    expect(JSON.stringify(seen[1])).not.toContain("not installed");
    expect(seen[1]?.messages.map(({ role }) => role)).toEqual(["system", "user", "user"]);

    expect((await fetch(`${app.origin}/help`)).status).toBe(404);
  } finally {
    await app.close();
    ollama.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
});

test("an answer that sounds like it saved something is corrected while a check-in is open", async () => {
  for (const claim of ["Kept, Chris.", "HBO stays.", "Got it. That check-in's closed.", "I filed it under Books.", "Moved it. Gas is covered."]) {
    expect(claimsSaved(claim)).toBeTrue();
  }
  for (const plain of ["Mid-series is a reason, Chris. Answer it in the inbox.", "What you trying to do, keep it or watch it?", "Nothing's over. We kept $122.02.", "| HBO | $15.99 | kept |"]) {
    expect(claimsSaved(plain)).toBeFalse();
  }
  const reply = (answer: string, open: number) => ownerReply({
    voice: { beat: async () => undefined, answer: async () => answer, thread: async () => answer },
    facts: "HBO renews for $15.99 on Nov 29.", history: [], question: "Keep it.", open,
  });
  const corrected = await reply("Kept, Chris. That's $15.99.", 1);
  expect(corrected).toHaveLength(2);
  expect(renderNotice(corrected[1]!.text)).toContain("Nothing is saved from this chat. It stays open in the inbox until you answer it there.");
  expect(await reply("Kept, Chris. That's $15.99.", 0)).toHaveLength(1);
  expect(await reply("Answer it in the inbox, Chris.", 1)).toHaveLength(1);
});

test("code works out what is over, what is left, and how long the month has", async () => {
  const { chatFacts } = await import("../src/assistant");
  const { sampleMonth: { snapshot, closing } } = await import("../src/public-demo/sample-month");
  const during = chatFacts(snapshot, "2026-11-25", []);
  expect(during).toContain("Days left in November after today: 5.");
  expect(during).toContain("Over budget: Gas by $38.00.");
  expect(during).toContain("Left in the other categories below, added up: $195.00.");
  const ended = chatFacts(closing, "2026-11-30", []);
  expect(ended).toContain("Today is the last day of November.");
  expect(ended).toContain("Over budget: nothing.");
  expect(ended).toContain("Left in the categories below, added up: $122.02.");
  expect(chatFacts(closing, "2026-12-01", [])).not.toContain("last day");
});
