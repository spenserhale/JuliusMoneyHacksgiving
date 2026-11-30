import { expect, test } from "bun:test";
import { handoffCommand, parseHandoff } from "../src/setup-handoff";
import { wizardPage } from "../src/setup-page";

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

test("the setup page links to each key and keeps values in memory", () => {
  const html = wizardPage();
  expect(html).toContain("https://ollama.com/settings/keys");
  expect(html).toContain("https://console.typesafe.ai/keys");
  expect(html).toContain("https://t.me/BotFather");
  expect(html).toContain("https://fly.io/dashboard");
  expect(html).not.toContain("localStorage");
  expect(html).not.toContain("sessionStorage");
  expect(html).not.toContain("POST");
});

test("the page command matches the handoff codec", () => {
  const html = wizardPage();
  const script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
  const command = new Function(`${script}; return command;`)();
  const local = { v: 1 as const, target: "local" as const, decision: "off" as const, ollama: "off" as const, telegramToken: "123456:abc", publicUrl: false, replaceWebhook: false };
  expect(command(local)).toBe(handoffCommand(local));
  const sprite = { v: 1 as const, target: "sprite" as const, decision: "ollama-cloud" as const, ollama: "cloud" as const, telegramToken: "123456:abc", ollamaKey: "sk-test", sprite: "julius-demo", boxFileId: "42", publicUrl: true, replaceWebhook: false };
  expect(command(sprite)).toBe(handoffCommand(sprite));
});
