import { expect, test } from "bun:test";
import { handoffCommand, parseHandoff } from "../src/setup-handoff";

const example = '{"v":1,"target":"local","decision":"off","ollama":"off","telegramToken":"123456:abc"}';

test("a handoff is one stdin object and a bad secret never becomes a command", () => {
  const handoff = parseHandoff('{"v":1,"target":"local","decision":"ollama-cloud","ollama":"cloud","ollamaKey":"sk-test"}');
  expect(handoff.ollamaKey).toBe("sk-test");
  expect(handoffCommand(handoff).startsWith(" bun run demo:setup apply <<'JULIUS'\n")).toBe(true);
  expect(() => parseHandoff('{"v":2,"target":"local","decision":"off","ollama":"off"}')).toThrow("version");
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"ollama-local","ollama":"off","sprite":"julius-demo","boxFileId":"1","publicUrl":true}')).toThrow("local Ollama");
  expect(() => handoffCommand({ ...handoff, ollamaKey: "bad key" })).toThrow("ollamaKey");
});

test("the example handoff defaults both booleans and the command ends at the marker", () => {
  const handoff = parseHandoff(example);
  expect(handoff).toEqual({
    v: 1,
    target: "local",
    decision: "off",
    ollama: "off",
    telegramToken: "123456:abc",
    publicUrl: false,
    replaceWebhook: false,
  });
  expect(handoffCommand(handoff).endsWith("\nJULIUS")).toBe(true);
  expect(handoffCommand(handoff)).toBe(
    " bun run demo:setup apply <<'JULIUS'\n" +
    '{"v":1,"target":"local","decision":"off","ollama":"off","telegramToken":"123456:abc"}\n' +
    "JULIUS",
  );
});

test("a block wrapped in the heredoc parses back to the same handoff", () => {
  const handoff = parseHandoff(example);
  expect(parseHandoff(handoffCommand(handoff))).toEqual(handoff);
});

test("an unknown key throws", () => {
  expect(() => parseHandoff('{"v":1,"target":"local","decision":"off","ollama":"off","extra":true}')).toThrow("extra");
});

test("a secret with a newline or quote never becomes a command", () => {
  const handoff = parseHandoff(example);
  expect(() => handoffCommand({ ...handoff, ollamaKey: "bad\nkey" })).toThrow("ollamaKey");
  expect(() => handoffCommand({ ...handoff, telegramToken: 'bad"token' })).toThrow("telegramToken");
  expect(() => parseHandoff('{"v":1,"target":"local","decision":"off","ollama":"off","ollamaKey":"bad\\nkey"}')).toThrow("ollamaKey");
});

test("empty optional strings and false booleans stay out of the command", () => {
  const handoff = parseHandoff('{"v":1,"target":"local","decision":"off","ollama":"off","telegramToken":"","ollamaModel":""}');
  const command = handoffCommand({ ...handoff, typesafeKey: "" });
  expect(command).not.toContain("telegramToken");
  expect(command).not.toContain("ollamaModel");
  expect(command).not.toContain("typesafeKey");
  expect(command).not.toContain("publicUrl");
  expect(command).not.toContain("replaceWebhook");
});

test("a sprite needs a name and a numeric file id", () => {
  const handoff = parseHandoff('{"v":1,"target":"sprite","decision":"typesafe","ollama":"cloud","sprite":"julius-demo","boxFileId":"42","publicUrl":true,"replaceWebhook":true}');
  expect(handoff.sprite).toBe("julius-demo");
  expect(handoff.boxFileId).toBe("42");
  expect(handoffCommand(handoff)).toContain('"publicUrl":true');
  expect(handoffCommand(handoff)).toContain('"replaceWebhook":true');
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"off","ollama":"off"}')).toThrow("sprite");
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"off","ollama":"off","sprite":"No_Caps","boxFileId":"1"}')).toThrow("sprite");
  expect(() => parseHandoff('{"v":1,"target":"sprite","decision":"off","ollama":"off","sprite":"julius-demo","boxFileId":"n"}')).toThrow("boxFileId");
  expect(parseHandoff(handoffCommand(handoff))).toEqual(handoff);
});
