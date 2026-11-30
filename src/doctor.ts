import { createRegisterSource } from "./box";
import { createBrain } from "./brain";
import type { Config } from "./config";
import { createJudge, decisionDetails, suggestion, type DecisionConfig } from "./decision";
import { ProviderError, type Fetch } from "./http";
import { createVoice } from "./ollama";
import { createTelegram } from "./telegram";

export interface Check {
  name: "register" | "telegram" | "decision" | "ollama" | "agent";
  status: "ok" | "off" | "failed";
  detail: string;
}

// Provider checks send these fictional charges, never the register.
const sample = "$18.99 at Juniper Books on Nov 24 has no category. Who left this one laying out here? What category?";
const misfit = "$84.00 at Riverside Vet Clinic on Nov 24 has no category. Who left this one laying out here? What category?";
const sampleCategories = ["Groceries", "Dining", "Books"];

async function check(name: Check["name"], run: (() => Promise<string>) | undefined): Promise<Check> {
  if (!run) return { name, status: "off", detail: "Not configured." };
  try {
    return { name, status: "ok", detail: await run() };
  } catch (error) {
    return { name, status: "failed", detail: error instanceof Error ? error.message : "Check failed." };
  }
}

/** What to do about a decision provider's refusal. Models and plans differ, so the status alone is not enough. */
function decisionHelp({ provider, model }: DecisionConfig, status: number | undefined): string {
  if (status === 401 || status === 403) return " Check its key or connector access.";
  if (provider === "typesafe") return "";
  if (status === 402) return ` ${model} needs a paid Ollama plan or usage credits.`;
  if (status === 400) return ` ${model} may not be a decision model. See https://ollama.com/search?c=decision.`;
  if (status === 404) return provider === "ollama-local" ? ` Run: ollama pull ${model}` : ` ${model} is not in Ollama's cloud.`;
  return "";
}

/** Asks four questions with known answers, so a model can be judged before Julius relies on it. */
async function checkDecision(config: DecisionConfig, fetch?: Fetch): Promise<string> {
  const judge = createJudge(config, fetch);
  const { label } = decisionDetails[config.provider];
  try {
    const book = await judge.decide(sample, sampleCategories);
    const [vet, plain, invented] = await Promise.all([
      judge.decide(misfit, sampleCategories),
      judge.supports(sample, "That charge will not sort itself."),
      judge.supports(sample, "The kids wanted six more novels for school."),
    ]);
    const misses = [
      suggestion(book)?.name === "Books" ? "" : "does not suggest Books for a bookstore",
      suggestion(vet) ? `suggests ${suggestion(vet)!.name} for a vet` : "",
      plain ? "" : "rejects a plain remark",
      invented ? "accepts an invented fact" : "",
    ].filter(Boolean);
    const top = book.ranked[0]!;
    return `${label} ${config.model}: ${top.name} at ${Math.round(top.probability * 100)}%, fits ${Math.round(book.fits * 100)}%. `
      + `${4 - misses.length} of 4 samples right${misses.length ? `. It ${misses.join(", and ")}` : ""}.`;
  } catch (error) {
    if (error instanceof ProviderError) throw new Error(error.message + decisionHelp(config, error.status));
    throw error;
  }
}

/** Makes real requests to each configured provider. Sends no Telegram message. */
export function runDoctor(config: Config, fetch?: Fetch): Promise<Check[]> {
  const { telegram, decision, ollama, agent } = config;
  return Promise.all([
    check("register", async () => {
      const { notices, budget } = await createRegisterSource(config).readRegister();
      const kind = config.mode === "local" ? "Local" : config.demoHousehold ? "Demo" : config.box ? "Box" : "YNAB";
      return `${kind} register: ${notices.length} renewals, ${budget?.transactions.length ?? 0} transactions.`;
    }),
    check("telegram", telegram && (async () => {
      const { username } = await createTelegram(telegram.baseURL, fetch).getMe();
      return `Bot @${username}.`;
    })),
    check("decision", decision && (() => checkDecision(decision, fetch))),
    check("ollama", ollama && (async () => {
      const beat = await createVoice(ollama, fetch).beat(sample);
      return beat ? `${ollama.model}: ${beat}` : `${ollama.model} answered, but broke the voice rules. Julius would use his template.`;
    })),
    // Listed only when it is set, because chat works without it.
    ...(agent ? [check("agent", async () => {
      const { message, tokens } = await createBrain([agent], fetch).step([
        { role: "system", content: "Use the tool to answer." },
        { role: "user", content: "How much is left in Dining?" },
      ], [{
        type: "function",
        function: {
          name: "get_balance", description: "Read one category's balance.",
          parameters: { type: "object", required: ["category"], properties: { category: { type: "string", description: "Category name" } } },
        },
      }]);
      if (message.tool_calls?.[0]?.function.name !== "get_balance") throw new Error(`${agent.model} answered without calling the tool.`);
      return `${agent.model} called a tool (${tokens} tokens). Changes are ${config.changes ? "on, with approval" : "off"}.`;
    })] : []),
  ]);
}
