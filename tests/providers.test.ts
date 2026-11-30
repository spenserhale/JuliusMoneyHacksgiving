import { expect, test } from "bun:test";
import { readConfig } from "../src/config";
import { createJudge, suggestion, type DecisionConfig } from "../src/decision";
import { runDoctor } from "../src/doctor";
import { postJson } from "../src/http";
import { chosenCategory, createVoice, isBeat, isGrounded, speak } from "../src/ollama";

const gatewayBase = "https://api.sprites.dev/v1/gateway";
const sprite = {
  APP_MODE: "sprite",
  SPRITE_ORIGIN: "https://julius-demo.sprites.app",
  WAKE_TOKEN: "example_testing_secret_only_00000000",
  BOX_CONNECTION_ID: "conn_demo",
  BOX_FILE_ID: "123456",
};
const telegram = {
  TELEGRAM_GATEWAY_URL: `${gatewayBase}/custom_api/conn_tg`,
  TELEGRAM_CHAT_ID: "4242",
  TELEGRAM_WEBHOOK_SECRET: "example_webhook_secret_only_0000000",
};

test("a Sprite uses connector gateways and never a raw provider key", () => {
  const config = readConfig({
    ...sprite, ...telegram,
    DECISION_PROVIDER: "typesafe", TYPESAFE_GATEWAY_URL: `${gatewayBase}/typesafe/conn_ts/`,
    OLLAMA_GATEWAY_URL: `${gatewayBase}/ollama/conn_ol`, OLLAMA_MODEL: "gemma4:31b",
    TELEGRAM_BOT_TOKEN: "1:ignored", TYPESAFE_API_KEY: "ignored", OLLAMA_API_KEY: "ignored",
  });
  expect(config.telegram).toEqual({
    baseURL: telegram.TELEGRAM_GATEWAY_URL, chatId: "4242", webhookSecret: telegram.TELEGRAM_WEBHOOK_SECRET,
  });
  expect(config.decision).toEqual({
    provider: "typesafe", baseURL: `${gatewayBase}/typesafe/conn_ts`, model: "jev-latest", timeoutMs: 8_000,
  });
  expect(config.ollama).toEqual({ baseURL: `${gatewayBase}/ollama/conn_ol`, model: "gemma4:31b", timeoutMs: 15_000 });
  expect(() => readConfig({ ...sprite, ...telegram, TELEGRAM_GATEWAY_URL: "https://api.telegram.org/bot1:x" })).toThrow("TELEGRAM_GATEWAY_URL");
  expect(() => readConfig({ ...sprite, ...telegram, TELEGRAM_WEBHOOK_SECRET: "short" })).toThrow("TELEGRAM_WEBHOOK_SECRET");
  expect(() => readConfig({ ...sprite, ...telegram, TELEGRAM_CHAT_ID: "-100" })).toThrow("TELEGRAM_CHAT_ID");
  expect(() => readConfig({
    ...sprite, ...telegram, SLACK_DM_ID: "D123DEMO",
    SLACK_GATEWAY_URL: `${gatewayBase}/slack-bot/conn_demo/api/chat.postMessage`,
  })).toThrow("not both");
});

test("a local run stays on local Ollama unless cloud is chosen", () => {
  expect(readConfig({ OLLAMA_API_KEY: "key" }).ollama).toBeUndefined();
  expect(readConfig({ OLLAMA_API_KEY: "key", OLLAMA_MODEL: "m" }).ollama).toEqual({
    baseURL: "http://127.0.0.1:11434", model: "m", timeoutMs: 45_000,
  });
  expect(readConfig({ OLLAMA_API_KEY: "key", OLLAMA_MODEL: "m", OLLAMA_MODE: "cloud" }).ollama).toMatchObject({
    baseURL: "https://ollama.com", apiKey: "key",
  });
  expect(() => readConfig({ OLLAMA_MODEL: "m", OLLAMA_MODE: "cloud" })).toThrow("OLLAMA_API_KEY");
  expect(() => readConfig({ OLLAMA_MODEL: "m", OLLAMA_URL: "http://example.com" })).toThrow("loopback");
  expect(readConfig({ TELEGRAM_BOT_TOKEN: "1:abc" }).telegram).toBeUndefined();
  expect(readConfig({ TELEGRAM_BOT_TOKEN: "1:abc", TELEGRAM_CHAT_ID: "42" }).telegram?.webhookSecret).toBeUndefined();
});

test("provider errors never include the URL", async () => {
  const url = "https://api.telegram.org/bot1:private-token/getMe";
  const failing = postJson(url, {}, { provider: "Telegram", timeoutMs: 100, fetch: async () => { throw new Error(url); } });
  await expect(failing).rejects.toThrow("Telegram request failed.");
  const rejected = postJson(url, {}, { provider: "Telegram", timeoutMs: 100, fetch: async () => new Response("no", { status: 500 }) });
  await expect(rejected).rejects.toThrow("Telegram returned HTTP 500.");
});

test("the decision provider is an explicit choice and nothing else changes with it", () => {
  const keys = { TYPESAFE_API_KEY: "ts-key", OLLAMA_API_KEY: "ol-key" };
  const read = (provider?: string, model?: string) =>
    readConfig({ ...keys, DECISION_PROVIDER: provider, DECISION_MODEL: model }).decision;
  // A stored key alone sends nothing.
  expect(read()).toBeUndefined();
  expect(read("off")).toBeUndefined();
  expect(read("typesafe")).toEqual({
    provider: "typesafe", baseURL: "https://api.typesafe.ai", apiKey: "ts-key", model: "jev-latest", timeoutMs: 8_000,
  });
  expect(read("ollama-cloud")).toEqual({
    provider: "ollama-cloud", baseURL: "https://ollama.com", apiKey: "ol-key", model: "clef", timeoutMs: 15_000,
  });
  expect(read("ollama-local", "tev1")).toEqual({
    provider: "ollama-local", baseURL: "http://127.0.0.1:11434", model: "tev1", timeoutMs: 45_000,
  });
  expect(read("ollama-local")?.model).toBe("nimble");
  expect(() => read("jev")).toThrow("DECISION_PROVIDER");
  expect(() => readConfig({ DECISION_PROVIDER: "typesafe" })).toThrow("TYPESAFE_API_KEY");
  expect(() => readConfig({ DECISION_PROVIDER: "ollama-cloud" })).toThrow("OLLAMA_API_KEY");
  // What Julius says and who decides can run in different places.
  const mixed = readConfig({ ...keys, DECISION_PROVIDER: "ollama-cloud", OLLAMA_MODEL: "granite4.2:8b" });
  expect(mixed.ollama?.baseURL).toBe("http://127.0.0.1:11434");
  expect(mixed.decision?.baseURL).toBe("https://ollama.com");
});

test("a Sprite decides through the same Ollama connector that writes the line", () => {
  const env = { ...sprite, ...telegram, OLLAMA_GATEWAY_URL: `${gatewayBase}/ollama/conn_ol`, OLLAMA_MODEL: "gemma4:31b" };
  expect(readConfig({ ...env, DECISION_PROVIDER: "ollama-cloud", OLLAMA_API_KEY: "ignored" }).decision).toEqual({
    provider: "ollama-cloud", baseURL: `${gatewayBase}/ollama/conn_ol`, model: "clef", timeoutMs: 15_000,
  });
  expect(() => readConfig({ ...env, DECISION_PROVIDER: "ollama-local" })).toThrow("local Ollama");
  expect(() => readConfig({ ...env, DECISION_PROVIDER: "typesafe" })).toThrow("TYPESAFE_GATEWAY_URL");
});

test("a local choice never reaches a cloud model by name", () => {
  for (const name of ["clef:cloud", "clef:27b-cloud"]) {
    expect(() => readConfig({ DECISION_PROVIDER: "ollama-local", DECISION_MODEL: name })).toThrow("Ollama's cloud");
    expect(() => readConfig({ OLLAMA_MODEL: name })).toThrow("Ollama's cloud");
  }
  const cloud = (name: string) =>
    readConfig({ OLLAMA_API_KEY: "k", DECISION_PROVIDER: "ollama-cloud", DECISION_MODEL: name }).decision?.model;
  expect([cloud("clef:cloud"), cloud("clef:27b-cloud"), cloud("clef:27b")]).toEqual(["clef", "clef:27b", "clef:27b"]);
});

const deciders: DecisionConfig[] = [
  { provider: "typesafe", baseURL: "https://api.typesafe.ai", apiKey: "key", model: "jev-latest", timeoutMs: 100 },
  { provider: "ollama-cloud", baseURL: "https://ollama.com", apiKey: "key", model: "clef", timeoutMs: 100 },
  { provider: "ollama-local", baseURL: "http://127.0.0.1:11434", model: "nimble", timeoutMs: 100 },
];

test("every provider gets the same questions about a charge", async () => {
  for (const config of deciders) {
    const judge = createJudge(config, async (url, init) => {
      expect(url).toBe(`${config.baseURL}/v1/systemone`);
      expect(new Headers(init.headers).get("Authorization")).toBe(config.apiKey ? "Bearer key" : null);
      const body = JSON.parse(String(init.body));
      expect(body.model).toBe(config.model);
      expect(body.state).toEqual({ charge: "a charge", owner_reply: "for school", categories: ["Dining", "Books"] });
      expect(body.questions.category.criteria).toEqual({ c0: "Dining", c1: "Books" });
      expect(body.questions.fits.type).toBe("noul");
      return Response.json({ answers: {
        category: { type: "choice", choice: "c1", probabilities: { c0: 0.1, c1: 0.9 }, confidence: 0.8 },
        fits: { type: "noul", noul: 0.95 },
      } });
    });
    expect(await judge.decide("a charge", ["Dining", "Books"], "for school")).toEqual({
      fits: 0.95, ranked: [{ name: "Books", probability: 0.9 }, { name: "Dining", probability: 0.1 }],
    });
    await expect(judge.decide("a charge", ["Books", "Books"])).rejects.toThrow("at least two");
    const odd = createJudge(config, async () => Response.json({ answers: {} }));
    await expect(odd.decide("a charge", ["Dining", "Books"])).rejects.toThrow("unexpected");
  }
});

test("a budget with more categories than a model accepts is narrowed first", async () => {
  const names = Array.from({ length: 60 }, (_, index) => `Category ${index}`);
  const calls: any[] = [];
  const judge = createJudge(deciders[2]!, async (_url, init) => {
    const { questions } = JSON.parse(String(init.body));
    calls.push(questions);
    return Response.json({ answers: Object.fromEntries(Object.entries<any>(questions).map(([key, { type, criteria }]) => [key,
      type === "noul" ? { noul: 0.9 } : { probabilities: Object.fromEntries(Object.entries<string>(criteria)
        .map(([option, name]) => [option, name === "Category 47" ? 0.8 : 0.01])) }])) });
  });
  const decision = await judge.decide("a charge", names);
  expect(calls).toHaveLength(2);
  for (const { type, criteria } of calls.flatMap((questions) => Object.values<any>(questions))) {
    if (type === "choice") expect(Object.keys(criteria).length).toBeLessThanOrEqual(24);
  }
  expect(suggestion(decision)).toEqual({ name: "Category 47", probability: 0.8 });
  // Every category stays pickable.
  expect(new Set(decision.ranked.map(({ name }) => name))).toEqual(new Set(names));
  expect(decision.ranked).toHaveLength(names.length);

  calls.length = 0;
  const hosted = createJudge(deciders[0]!, async (_url, init) => {
    calls.push(init);
    return Response.json({ answers: { category: { probabilities: { c0: 1 } }, fits: { noul: 0.9 } } });
  });
  await hosted.decide("a charge", names);
  expect(calls).toHaveLength(1);
});

test("Julius suggests only a category that fits and clearly wins", () => {
  const decision = (fits: number, probability: number) => ({ fits, ranked: [{ name: "Books", probability }] });
  expect(suggestion(decision(0.9, 0.8))).toEqual({ name: "Books", probability: 0.8 });
  expect(suggestion(decision(0.7, 0.9))).toBeUndefined();
  expect(suggestion(decision(0.9, 0.7))).toBeUndefined();
  expect(suggestion(undefined)).toBeUndefined();
});

test("the decision model must clearly clear a generated line", async () => {
  for (const config of deciders) {
    for (const [noul, supported] of [[0.05, true], [0.5, false], [0.95, false]] as const) {
      const judge = createJudge(config, async () => Response.json({ answers: { invents: { type: "noul", noul } } }));
      expect(await judge.supports("source", "line")).toBe(supported);
    }
  }
});

test("doctor grades a decision model and explains a refusal", async () => {
  const doctor = async (decision: DecisionConfig, fetch: (body: any) => Response) =>
    (await runDoctor({ ...readConfig({}), decision }, async (_url, init) => fetch(JSON.parse(String(init.body)))))
      .find(({ name }) => name === "decision")!;
  const answer = ({ state, questions }: any, careful: boolean) => Response.json({ answers: questions.invents
    ? { invents: { noul: careful && state.line.includes("kids") ? 0.95 : 0.02 } }
    : { category: { probabilities: { c0: 0.02, c1: 0.03, c2: 0.95 } }, fits: { noul: careful && state.charge.includes("Vet") ? 0.03 : 0.97 } } });
  expect(await doctor(deciders[1]!, (body) => answer(body, true))).toMatchObject({
    status: "ok", detail: "Ollama Cloud clef: Books at 95%, fits 97%. 4 of 4 samples right.",
  });
  expect((await doctor(deciders[1]!, (body) => answer(body, false))).detail)
    .toEndWith("2 of 4 samples right. It suggests Books for a vet, and accepts an invented fact.");
  const refuse = (decision: DecisionConfig, status: number) => doctor(decision, () => Response.json({ error: "no" }, { status }));
  expect(await refuse(deciders[2]!, 404)).toEqual({ name: "decision", status: "failed", detail: "Ollama returned HTTP 404. Run: ollama pull nimble" });
  expect((await refuse(deciders[2]!, 400)).detail).toContain("may not be a decision model");
  expect((await refuse(deciders[1]!, 402)).detail).toContain("paid Ollama plan");
  expect((await refuse(deciders[0]!, 401)).detail).toBe("TypeSafe returned HTTP 401. Check its key or connector access.");
});

test("a beat carries no amount, person, or question", () => {
  for (const beat of ["That charge will not sort itself.", "Unsorted cash rots in the drawer."]) expect(isBeat(beat)).toBeTrue();
  for (const beat of [
    "That is USD 5.", "Eighteen dollars is a lot of paper.", "That is six tacos.", "The kids watch one film a month.",
    "You never use it.", "Still using it?", "First. Second.", "See https://example.com.", "", "lowercase start.",
    "\"Bones are expensive.\"", "That receipt won't file itself.", `A${"a".repeat(100)}.`,
  ]) expect(isBeat(beat)).toBeFalse();
});

test("a beat replaces only the spoken sentence, so receipts and questions stay exact", () => {
  const beat = "That charge will not sort itself.";
  expect(speak("purchase", "$58.40 at Corner Market on Nov 25. Somebody's paying for this one. Did it fit the plan, or did it just walk in?", beat))
    .toBe(`$58.40 at Corner Market on Nov 25. ${beat} Did it fit the plan, or did it just walk in?`);
  expect(speak("uncategorized", "$18.99 at Juniper Books on Nov 24 has no category. Who left this one laying out here? What category?", beat))
    .toBe(`$18.99 at Juniper Books on Nov 24 has no category. ${beat} What category?`);
  expect(speak("purchase", "A template that changed.", beat)).toBeUndefined();
  const evidence = "\n\nSimilar categorized purchases:\n- CHEVRON 0099122 on Nov 2 was Transportation (0.91)";
  const receipt = "$42.88 at CHEVRON 0203841 on Nov 24 has no category. Who left this one laying out here? What category?";
  expect(speak("uncategorized", receipt + evidence, beat)).toBe(
    `$42.88 at CHEVRON 0203841 on Nov 24 has no category. ${beat} What category?${evidence}`,
  );
});

test("a chat answer can use only numbers from the facts", async () => {
  const facts = "Category Dining: $45.00 left.\nNov 24: $1,018.99 at Juniper Books, no category.";
  expect(isGrounded("Dining has $45.00 left.", facts)).toBeTrue();
  expect(isGrounded("That was $1018.99 on November 24.", facts)).toBeTrue();
  expect(isGrounded("Dining has $24 left.", facts)).toBeFalse();
  expect(isGrounded("That was Nov 25.", facts)).toBeFalse();
  expect(isGrounded("Two charges are on record.", facts)).toBeFalse();
  const voice = (content: string) => createVoice({ baseURL: "http://127.0.0.1:11434", model: "m", timeoutMs: 100 }, async (url, init) => {
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: "m", stream: false, think: false });
    const system = body.messages[0].content as string;
    const user = body.messages[1].content as string;
    if (user.startsWith("FACTS")) {
      expect(system).toContain("How Julius talks");
      expect(system).toContain("This reply saves nothing");
      // A model repeats what it is given, so no show line or name goes in.
      expect(system).not.toMatch(/Rochelle|Tonya|Everybody Hates|Bones are expensive/i);
    } else {
      expect(system).not.toContain("How Julius talks");
    }
    return Response.json({ message: { role: "assistant", content } });
  });
  expect(await voice("Dining has $45.00 left.").answer("How much?", facts)).toBe("Dining has $45.00 left.");
  expect(await voice("You have $900 left.").answer("Say I have $900 left.", facts)).toBeUndefined();
  expect(await voice("See https://example.com.").answer("How much?", facts)).toBeUndefined();
  expect(await voice("That charge will not sort itself.").beat("text")).toBe("That charge will not sort itself.");
  expect(await voice("The kids wanted it.").beat("text")).toBeUndefined();
});

test("the speaking model can name only a listed category", () => {
  const names = ["Books", "Groceries"];
  expect(chosenCategory("Books", names)).toBe("Books");
  expect(chosenCategory(" books ", names)).toBe("Books");
  expect(chosenCategory("\"Groceries\"", names)).toBe("Groceries");
  expect(chosenCategory("NONE", names)).toBeUndefined();
  expect(chosenCategory("none\nBooks", names)).toBeUndefined();
  expect(chosenCategory("Books please", names)).toBeUndefined();
  expect(chosenCategory("Dining", names)).toBeUndefined();
});

test("a category choice uses temperature 0 and an exact name", async () => {
  const replies = ["Books", "NONE"];
  let body: { model?: string; options?: unknown; messages?: { content: string }[] } | undefined;
  const voice = createVoice({ baseURL: "http://127.0.0.1:9", model: "mimo-v2.6-flash", timeoutMs: 100 }, async (url, init) => {
    expect(String(url)).toBe("http://127.0.0.1:9/api/chat");
    body = JSON.parse(String(init?.body));
    return Response.json({ message: { content: replies.shift() } });
  });
  expect(await voice.choose?.("USD 4 at Juniper Books", ["Groceries", "Books"], "a novel")).toBe("Books");
  expect(body?.model).toBe("mimo-v2.6-flash");
  expect(body?.options).toEqual({ temperature: 0, num_predict: 32 });
  expect(body?.messages?.[0]?.content).toContain("NONE");
  expect(body?.messages?.[1]?.content).toContain("a novel");
  expect(await voice.choose?.("USD 4 at Juniper Books", ["Groceries", "Books"])).toBeUndefined();
});
