const safe = /^[\w:/.@+=~-]*$/;
const spriteName = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;
const decisions = ["typesafe", "ollama-cloud", "ollama-local", "off"] as const;
const voices = ["local", "cloud", "off"] as const;
const optional = ["telegramToken", "decisionModel", "typesafeKey", "ollamaModel", "ollamaKey", "sprite", "boxFileId"] as const;
const known = new Set<string>(["v", "target", "decision", "ollama", "publicUrl", "replaceWebhook", ...optional]);

type Optional = (typeof optional)[number];

export interface Handoff {
  v: 1;
  target: "local" | "sprite";
  decision: (typeof decisions)[number];
  ollama: (typeof voices)[number];
  telegramToken?: string;
  decisionModel?: string;
  typesafeKey?: string;
  ollamaModel?: string;
  ollamaKey?: string;
  sprite?: string;
  boxFileId?: string;
  publicUrl: boolean;
  replaceWebhook: boolean;
}

export function parseHandoff(text: string): Handoff {
  return validate(JSON.parse(jsonBody(text)));
}

export function handoffCommand(handoff: Handoff): string {
  const value = validate(handoff);
  const body: Record<string, unknown> = {
    v: value.v,
    target: value.target,
    decision: value.decision,
    ollama: value.ollama,
  };
  for (const key of optional) {
    const field = value[key];
    if (field) body[key] = field;
  }
  if (value.publicUrl) body.publicUrl = true;
  if (value.replaceWebhook) body.replaceWebhook = true;
  return ` bun run demo:setup apply <<'JULIUS'\n${JSON.stringify(body)}\nJULIUS`;
}

function jsonBody(text: string): string {
  const marker = "<<'JULIUS'";
  const at = text.indexOf(marker);
  if (at < 0) return text;
  const lines = text.slice(at + marker.length).split(/\r?\n/);
  if ((lines[0] ?? "").trim() !== "") throw new Error("handoff is missing the JULIUS marker");
  for (let end = lines.length - 1; end >= 1; end--) {
    if (lines[end] !== "JULIUS") continue;
    if (lines.slice(end + 1).every((line) => line.trim() === "")) return lines.slice(1, end).join("\n");
  }
  throw new Error("handoff is missing the JULIUS marker");
}

function validate(input: unknown): Handoff {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("handoff must be one object");
  const raw = input as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) throw new Error(`unknown key ${key}`);
  }
  if (raw.v !== 1) throw new Error("unsupported handoff version");
  const target = raw.target === "local" || raw.target === "sprite" ? raw.target : undefined;
  if (!target) throw new Error("target must be local or sprite");
  const decision = decisions.find((item) => item === raw.decision);
  if (!decision) throw new Error("decision must be typesafe, ollama-cloud, ollama-local, or off");
  const ollama = voices.find((item) => item === raw.ollama);
  if (!ollama) throw new Error("ollama must be local, cloud, or off");
  if (target === "sprite" && decision === "ollama-local") {
    throw new Error("A Sprite cannot reach a local Ollama. Use typesafe, ollama-cloud, or off for decisions.");
  }
  const handoff: Handoff = {
    v: 1,
    target,
    decision,
    ollama,
    publicUrl: booleanFlag(raw, "publicUrl"),
    replaceWebhook: booleanFlag(raw, "replaceWebhook"),
  };
  for (const key of optional) copyField(raw, handoff, key);
  if (handoff.target === "sprite") {
    if (!handoff.sprite || !spriteName.test(handoff.sprite)) throw new Error("sprite must match a sprite name");
    if (!handoff.boxFileId || !/^\d+$/.test(handoff.boxFileId)) throw new Error("boxFileId must be all digits");
  }
  return handoff;
}

function copyField(raw: Record<string, unknown>, handoff: Handoff, key: Optional): void {
  if (!Object.hasOwn(raw, key)) return;
  const field = raw[key];
  if (field === undefined || field === "") return;
  if (typeof field !== "string") throw new Error(`${key} must be a string`);
  if (!safe.test(field)) throw new Error(`${key} has a character that does not belong in an environment file.`);
  handoff[key] = field;
}

function booleanFlag(raw: Record<string, unknown>, key: "publicUrl" | "replaceWebhook"): boolean {
  if (!Object.hasOwn(raw, key) || raw[key] === undefined) return false;
  const value = raw[key];
  if (typeof value !== "boolean") throw new Error(`${key} must be a boolean`);
  return value;
}
