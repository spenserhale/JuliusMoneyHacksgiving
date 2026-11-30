import { ProviderError } from "./http";
import type { ChatTurn, OllamaConfig, Voice } from "./ollama";
import { docsUrl, escapeHtml } from "./page";

/** A line in the web chat. A notice is written by code, never by a model, so it may carry links. */
export interface ChatReply {
  role: "assistant" | "notice";
  text: string;
}

/** A visitor to the web demo can ask again, and cannot fix a provider. */
type Place = "local" | "cloud" | "sprite" | "visitor";

interface Action {
  label: string;
  href: string;
}

interface Notice {
  text: string;
  actions: Action[];
  /** The same question may work a second time. */
  retry?: boolean;
  /** Something to approve, not a problem. */
  approve?: { cardId: string; category: string };
  calm?: boolean;
}

const inbox: Action = { label: "Open the inbox", href: "/" };
const ollamaKeys: Action = { label: "Manage Ollama keys", href: "https://ollama.com/settings/keys" };
const ollamaPlans: Action = { label: "See Ollama plans", href: "https://ollama.com/pricing" };
const cloudModels: Action = { label: "See cloud models", href: "https://ollama.com/search?c=cloud" };
const connectors: Action = { label: "Open Fly.io connectors", href: "https://fly.io/dashboard" };

/** Explains every notice. Each fragment is a heading in the JuliusMoneyDocs page operate/fix-chat.md, so rename them together. */
export const fixChatUrl = `${docsUrl}operate/fix-chat/`;

const help = (heading: string, label = "How to fix this"): Action => ({ label, href: `${fixChatUrl}#${heading}` });

/** What each problem tells the owner. `detail` is a model name, an HTTP status, or the amounts in question. */
const notices: Record<string, (place: Place, detail: string) => Notice> = {
  "check-in": (_, cardId) => ({
    text: "Talk it over here. It stays open in the inbox until you answer it there.",
    actions: [{ label: "Open this check-in", href: `/#check-in-${cardId}` }],
    calm: true,
  }),
  // The model said something happened. Nothing does until the owner answers the check-in.
  unsaved: () => ({
    text: "Nothing is saved from this chat. It stays open in the inbox until you answer it there.",
    actions: [inbox],
    calm: true,
  }),
  suggest: (_, detail) => {
    const [cardId = "", ...name] = detail.split(" ");
    const category = name.join(" ");
    return {
      text: `That sounds like ${category}. I only write it down when you approve it.`,
      actions: [{ label: "Pick another category", href: `/#check-in-${cardId}` }],
      approve: { cardId, category },
      calm: true,
    };
  },
  "no-model": () => ({
    text: "I can't answer questions yet. No chat model is connected.",
    actions: [help("connect-a-chat-model", "How to connect one"), inbox],
  }),
  "no-budget": () => ({
    text: "Your register has no budget in it, so I have no spending to read.",
    actions: [help("the-register-has-no-budget", "How to add a budget"), inbox],
  }),
  register: (place) => ({
    text: place === "sprite" ? "I could not read your register." : "I could not read your register file.",
    actions: [help("the-register-could-not-be-read"), ...(place === "sprite" ? [connectors] : [])],
    retry: true,
  }),
  unreachable: (place) => ({
    text: place === "local"
      ? "Ollama on this computer did not answer. It may be stopped, or still loading the model."
      : "Ollama Cloud did not answer in time.",
    actions: [help("ollama-did-not-answer")],
    retry: true,
  }),
  key: (place) => place === "sprite"
    ? { text: "The Ollama connector refused this Sprite.", actions: [connectors, help("a-key-or-connector-was-refused")] }
    : { text: "Ollama Cloud rejected the API key.", actions: [ollamaKeys, help("a-key-or-connector-was-refused")] },
  refused: (place, model) => place === "sprite"
    ? { text: `The Ollama connector refused ${model}.`, actions: [connectors, ollamaPlans, help("a-key-or-connector-was-refused")] }
    : { text: `Ollama Cloud refused ${model} for this API key.`, actions: [ollamaKeys, ollamaPlans, help("a-key-or-connector-was-refused")] },
  plan: (_, model) => ({
    text: `${model} needs a paid Ollama plan or more usage credits.`,
    actions: [ollamaPlans, help("the-model-needs-a-paid-plan")],
  }),
  model: (place, model) => place === "local"
    ? { text: `${model} is not installed on this computer.`, actions: [help("the-model-was-not-found")] }
    : { text: `Ollama Cloud does not have ${model}.`, actions: [cloudModels, help("the-model-was-not-found")] },
  busy: () => ({
    text: "Ollama is limiting requests right now. Wait a minute, then ask again.",
    actions: [ollamaPlans],
    retry: true,
  }),
  provider: (_, status) => ({
    text: `Ollama returned an error${status ? ` (HTTP ${status})` : ""}.`,
    actions: [help("ollama-returned-an-error")],
    retry: true,
  }),
  empty: () => ({
    text: "The chat model sent back an empty reply.",
    actions: [help("ollama-returned-an-error")],
    retry: true,
  }),
  amounts: (_, amounts) => ({
    text: `I could not find ${amounts} in your register. Check before you act on it.`,
    actions: [help("an-amount-is-not-in-the-register", "Why this shows up"), inbox],
  }),
};

/** Problems that only the owner can fix. */
const ownerProblems = new Set([
  "no-model", "no-budget", "register", "unreachable", "key", "refused", "plan", "model", "busy", "provider", "empty",
]);

const visitorNotice: Notice = {
  text: "I could not answer that one. Nothing you did is lost. Ask again in a minute.", actions: [inbox], retry: true,
};

/** Where a chat question is sent. */
export function placeOf(ollama: OllamaConfig | undefined): Place {
  if (ollama?.baseURL === "https://ollama.com") return "cloud";
  return ollama?.baseURL.startsWith("https://api.sprites.dev/") ? "sprite" : "local";
}

/** Only a code and its detail are stored, so a payee name can never become a link. */
function problem(code: string, place: Place, detail = ""): ChatReply {
  return { role: "notice", text: [code, place, detail].join(" ").trim() };
}

/** Sits under a check-in that was opened from the inbox. */
export function checkInNotice(cardId: string): ChatReply {
  return problem("check-in", "local", cardId);
}

/** Offers the category the owner's own words point to. */
export function suggestNotice(cardId: string, category: string): ChatReply {
  return problem("suggest", "local", `${cardId} ${category.replace(/\s+/g, " ").trim()}`);
}

function providerProblem(error: unknown, place: Place, model: string): ChatReply {
  if (!(error instanceof ProviderError)) return problem("empty", place);
  const { status } = error;
  if (status === undefined) return problem("unreachable", place);
  if (status < 400) return problem("empty", place);
  if (status === 401) return problem("key", place);
  if (status === 402) return problem("plan", place, model);
  if (status === 403) return problem("refused", place, model);
  if (status === 404) return problem("model", place, model);
  if (status === 429) return problem("busy", place);
  return problem("provider", place, String(status));
}

const currencies = new Set(Intl.supportedValuesOf("currency"));
const amountPattern = /(?:\b([A-Z]{3})\s?|(\p{Sc})\s?)?-?(\d[\d,]*(?:\.\d+)?)/gu;

const plainNumber = (text: string) => Number(text.replaceAll(",", ""));

/** Money amounts in the answer that the facts never state. Dates and counts are left alone. */
export function unmatchedAmounts(answer: string, facts: string): string[] {
  const known = new Set((facts.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(plainNumber));
  const missing = [...answer.matchAll(amountPattern)].flatMap(([shown, code, symbol, value]) => {
    const isMoney = symbol !== undefined || (code !== undefined && currencies.has(code)) || /\.\d{2}$/.test(value!);
    return isMoney && !known.has(plainNumber(value!)) ? [shown.trim()] : [];
  });
  return [...new Set(missing)];
}

// "We kept $122.02" is about money, not a check-in.
const settledWords = /\b(?:(?<!\b(?:we|you) )kept|filed|moved|settled|saved|marked|closed|cancell?ed|wrote (?:it|that) down|stays)\b/i;

/** True when an answer sounds like a decision was recorded. Table and chart rows are not claims. */
export function claimsSaved(answer: string): boolean {
  return settledWords.test(answer.replace(/```[\s\S]*?```/g, " ").replace(/^\|.*$/gm, " "));
}

/**
 * Answers the owner in the web chat.
 * A failure says what went wrong and where to fix it. An amount the register does not state is flagged under the
 * answer, not hidden. isGroundedThread and the decision model's check are paused here, since both rejected correct answers.
 */
export async function ownerReply({
  voice, ollama, facts, registerFailed = false, sprite = false, visitor = false, history, question, open = 0,
}: {
  voice?: Voice;
  ollama?: OllamaConfig;
  facts?: string;
  registerFailed?: boolean;
  sprite?: boolean;
  /** The question came from a visitor to the hosted web demo. */
  visitor?: boolean;
  history: ChatTurn[];
  question: string;
  /** Check-ins still waiting for an answer. */
  open?: number;
}): Promise<ChatReply[]> {
  const place = visitor ? "visitor" : sprite ? "sprite" : placeOf(ollama);
  if (registerFailed) return [problem("register", place)];
  if (!facts) return [problem("no-budget", place)];
  if (!voice) return [problem("no-model", place)];
  try {
    const answer = voice.thread
      ? await voice.thread(question, facts, history)
      : await voice.answer(question, facts);
    if (!answer) return [problem("empty", place)];
    const missing = unmatchedAmounts(answer, facts);
    return [
      { role: "assistant", text: answer },
      ...(missing.length ? [problem("amounts", place, missing.join(", "))] : []),
      ...(open && claimsSaved(answer) ? [problem("unsaved", place)] : []),
    ];
  } catch (error) {
    const reply = providerProblem(error, place, ollama?.model ?? "the chat model");
    // The code names the failure without echoing a provider's response.
    console.error(`Web chat reply failed: ${reply.text.split(" ", 1)[0]}.`);
    return [reply];
  }
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replaceAll('"', "&quot;");
}

/** A stored notice as HTML. `question` adds an Ask again button, which the chat script sends. */
export function renderNotice(stored: string, question?: string): string {
  const [code = "", place = "local", ...detail] = stored.split(" ");
  const notice = place === "visitor" && ownerProblems.has(code) ? visitorNotice : Object.hasOwn(notices, code)
    ? notices[code]!(place as Place, detail.join(" "))
    : { text: "I could not answer that.", actions: [help("ollama-returned-an-error")], retry: true };
  const links = notice.actions.map(({ label, href }) => {
    const external = href.startsWith("https:") ? ' target="_blank" rel="noreferrer"' : "";
    return `<a href="${escapeAttr(href)}"${external}>${escapeHtml(label)}</a>`;
  });
  const retry = notice.retry && question
    ? `<button type="button" class="chip" data-prompt-chip="${escapeAttr(question)}">Ask again</button>`
    : "";
  const approve = notice.approve
    ? `<form method="post" action="/budget/${escapeAttr(notice.approve.cardId)}"><input type="hidden" name="action" value="answer"><button class="chip" name="category" value="${escapeAttr(notice.approve.category)}">Approve ${escapeHtml(notice.approve.category)}</button></form>`
    : "";
  return `<aside class="ui-callout" data-slot="notice" data-tone="${notice.calm ? "left" : "over"}">
    <span class="ui-callout-bar" aria-hidden="true"></span>
    <div class="ui-callout-body">
      <p data-slot="bubble-content">${escapeHtml(notice.text)}</p>
      <div class="notice-actions">${approve}${retry}${links.join("")}</div>
    </div>
  </aside>`;
}
