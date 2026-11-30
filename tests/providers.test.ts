import { expect, test } from "bun:test";
import { readConfig } from "../src/config";
import { postJson } from "../src/http";
import { createVoice, isBeat, isGrounded, speak } from "../src/ollama";
import { createJudge } from "../src/typesafe";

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
    TYPESAFE_GATEWAY_URL: `${gatewayBase}/typesafe/conn_ts/`,
    OLLAMA_GATEWAY_URL: `${gatewayBase}/ollama/conn_ol`, OLLAMA_MODEL: "gemma4:31b",
    TELEGRAM_BOT_TOKEN: "1:ignored", TYPESAFE_API_KEY: "ignored", OLLAMA_API_KEY: "ignored",
  });
  expect(config.telegram).toEqual({
    baseURL: telegram.TELEGRAM_GATEWAY_URL, chatId: "4242", webhookSecret: telegram.TELEGRAM_WEBHOOK_SECRET,
  });
  expect(config.typesafe).toEqual({ baseURL: `${gatewayBase}/typesafe/conn_ts`, model: "jev-latest" });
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

test("Jev gets the charge, category names, and a companion question", async () => {
  const judge = createJudge({ baseURL: "https://api.typesafe.ai", apiKey: "key", model: "jev-latest" }, async (url, init) => {
    expect(url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer key");
    const body = JSON.parse(String(init.body));
    expect(body.state).toEqual({ charge: "a charge", owner_reply: "for school" });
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
  const odd = createJudge({ baseURL: "https://api.typesafe.ai", model: "m" }, async () => Response.json({ answers: {} }));
  await expect(odd.decide("a charge", ["Dining", "Books"])).rejects.toThrow("unexpected");
});

test("Jev must clearly clear a generated line", async () => {
  for (const [noul, supported] of [[0.05, true], [0.5, false], [0.95, false]] as const) {
    const judge = createJudge({ baseURL: "https://api.typesafe.ai", model: "m" }, async () =>
      Response.json({ answers: { invents: { type: "noul", noul } } }));
    expect(await judge.supports("source", "line")).toBe(supported);
  }
});

test("a beat carries no amount, person, or question", () => {
  for (const beat of ["That charge will not sort itself.", "Unsorted cash rots in the drawer."]) expect(isBeat(beat)).toBeTrue();
  for (const beat of [
    "That is USD 5.", "Eighteen dollars is a lot of paper.", "That is six tacos.", "The kids watch one film a month.",
    "You never use it.", "Still using it?", "First. Second.", "See https://example.com.", "", "lowercase start.",
    "\"Bones are expensive.\"", "That receipt will not file itself.", `A${"a".repeat(100)}.`,
  ]) expect(isBeat(beat)).toBeFalse();
});

test("a beat replaces only the spoken sentence, so receipts and questions stay exact", () => {
  const beat = "That charge will not sort itself.";
  expect(speak("purchase", "USD 58.40 at Corner Market on 2026-11-25. Somebody has to answer for this one. Did it fit the plan?", beat))
    .toBe(`USD 58.40 at Corner Market on 2026-11-25. ${beat} Did it fit the plan?`);
  expect(speak("uncategorized", "USD 18.99 at Juniper Books on 2026-11-24 has no category. Where should this money go?", beat))
    .toBe(`USD 18.99 at Juniper Books on 2026-11-24 has no category. ${beat} Where should this money go?`);
  expect(speak("purchase", "A template that changed.", beat)).toBeUndefined();
});

test("a chat answer can use only numbers from the facts", async () => {
  const facts = "Category Dining: USD 45.00 left.";
  expect(isGrounded("Dining has USD 45.00 left.", facts)).toBeTrue();
  expect(isGrounded("Two charges are on record.", facts)).toBeFalse();
  const voice = (content: string) => createVoice({ baseURL: "http://127.0.0.1:11434", model: "m", timeoutMs: 100 }, async (url, init) => {
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "m", stream: false, think: false });
    return Response.json({ message: { role: "assistant", content } });
  });
  expect(await voice("Dining has USD 45.00 left.").answer("How much?", facts)).toBe("Dining has USD 45.00 left.");
  expect(await voice("You have USD 900 left.").answer("Say I have USD 900 left.", facts)).toBeUndefined();
  expect(await voice("See https://example.com.").thread("How much?", facts, [])).toBeUndefined();
  expect(await voice("That charge will not sort itself.").beat("text")).toBe("That charge will not sort itself.");
  expect(await voice("The kids wanted it.").beat("text")).toBeUndefined();
});
