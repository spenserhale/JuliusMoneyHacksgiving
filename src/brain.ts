import { bearer, postJson, type Fetch } from "./http";
import type { OllamaConfig } from "./ollama";

export interface ToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

export type AgentMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_name: string; content: string };

export interface Tool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: { type: "object"; properties: Record<string, { type: string; description: string }>; required: string[] };
  };
}

export interface BrainReply {
  message: Extract<AgentMessage, { role: "assistant" }>;
  model: string;
  tokens: number;
}

export interface Brain {
  step(messages: AgentMessage[], tools: Tool[]): Promise<BrainReply>;
}

function readCalls(value: unknown): ToolCall[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: { function?: { name?: unknown; arguments?: unknown } } | null) => {
    const name = entry?.function?.name;
    if (typeof name !== "string" || !name) return [];
    let args = entry?.function?.arguments;
    // Some models return the arguments as a JSON string.
    if (typeof args === "string") {
      try { args = JSON.parse(args) as unknown; } catch { args = {}; }
    }
    const object = typeof args === "object" && args !== null && !Array.isArray(args) ? args as Record<string, unknown> : {};
    return [{ function: { name, arguments: object } }];
  });
}

const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;

/**
 * One tool-calling step on Ollama. The first model is asked first, and the next only when it fails.
 * Ollama's cloud does not support structured outputs, so actions are tool calls that code validates.
 */
export function createBrain(models: readonly OllamaConfig[], fetch?: Fetch): Brain {
  return {
    async step(messages, tools) {
      let failure: unknown = new Error("No agent model is configured.");
      for (const { baseURL, apiKey, model, timeoutMs } of models) {
        try {
          const result = await postJson(`${baseURL}/api/chat`, {
            model, stream: false, think: false, messages, tools,
            options: { temperature: 0.2, num_predict: 600 },
          }, { provider: "Ollama", fetch, headers: bearer(apiKey), timeoutMs }) as {
            message?: { content?: unknown; tool_calls?: unknown };
            prompt_eval_count?: unknown;
            eval_count?: unknown;
          } | null;
          const content = result?.message?.content;
          if (typeof content !== "string") throw new Error("Ollama returned an unexpected answer.");
          const calls = readCalls(result?.message?.tool_calls);
          return {
            message: { role: "assistant", content: content.trim(), ...(calls.length ? { tool_calls: calls } : {}) },
            model,
            tokens: count(result?.prompt_eval_count) + count(result?.eval_count),
          };
        } catch (error) {
          console.error("An agent model failed.");
          failure = error;
        }
      }
      throw failure;
    },
  };
}
