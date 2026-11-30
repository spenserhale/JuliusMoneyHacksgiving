import type { RelatedPurchase } from "@julius-money/adapters";
import { postJson, ProviderError, type Fetch } from "./http";
import type { Purchase, PurchaseIndex } from "./similar";

export interface PineconeConfig {
  connectionId: string;
  index: string;
  cloud: string;
  region: string;
}

const namespace = "julius";
const embedModel = "llama-text-embed-v2";
const scoreFloor = 0.75;
const neighborLimit = 4;
const upsertBatch = 96;
const timeoutMs = 15_000;

interface MatchFields {
  payee?: unknown;
  date?: unknown;
  category?: unknown;
}

/** Pinecone document index through the Sprite connector. The connector holds the key. */
export function createPineconeIndex(config: PineconeConfig, fetch?: Fetch): PurchaseIndex {
  const sendFetch = fetch ?? globalThis.fetch;
  const base = `https://api.sprites.dev/v1/gateway/pinecone/${config.connectionId}`;
  const indexPath = `/indexes/${config.index}`;
  let ready: Promise<void> | undefined;
  let seen = "";

  async function send(path: string, body: unknown): Promise<unknown> {
    return postJson(`${base}${path}`, body, { provider: "Pinecone", fetch: sendFetch, timeoutMs });
  }

  function ensure(): Promise<void> {
    ready ??= (async () => {
      const described = await sendFetch(`${base}${indexPath}`, {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      }).catch(() => undefined);
      if (described?.ok) return;
      if (described && described.status !== 404) throw new ProviderError("Pinecone", described.status);
      try {
        await send("/indexes", {
          name: config.index,
          schema: { fields: { payee: { type: "string", embed: { model: embedModel } } } },
          deployment: { deployment_type: "managed", cloud: config.cloud, region: config.region },
        });
      } catch (error) {
        if (!(error instanceof ProviderError) || error.status !== 409) throw error;
      }
    })();
    return ready;
  }

  return {
    async remember(purchases) {
      if (!purchases.length) return;
      const next = JSON.stringify(purchases);
      if (next === seen) return;
      await ensure();
      for (let start = 0; start < purchases.length; start += upsertBatch) {
        await send(`${indexPath}/namespaces/${namespace}/documents/upsert`, {
          documents: purchases.slice(start, start + upsertBatch).map(document),
        });
      }
      seen = next;
    },
    async similar(payee, exceptId) {
      await ensure();
      const result = await send(`${indexPath}/namespaces/${namespace}/documents/search`, {
        score_by: [{ type: "embed", fields: ["payee"], query: payee }],
        top_k: neighborLimit + 1,
        include_fields: ["payee", "date", "category"],
      }) as { matches?: unknown };
      if (!Array.isArray(result.matches)) throw new ProviderError("Pinecone");
      return result.matches.flatMap(match).filter((neighbor) => neighbor.id !== exceptId && neighbor.score >= scoreFloor)
        .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
        .slice(0, neighborLimit);
    },
  };
}

function document({ id, payee, date, category, amountMinor, currency }: Purchase) {
  return {
    _id: id,
    payee,
    date,
    category: category ?? "",
    amount_minor: amountMinor,
    currency,
  };
}

function match(value: unknown): RelatedPurchase[] {
  if (value === null || typeof value !== "object") return [];
  const record = value as { _id?: unknown; id?: unknown; score?: unknown; fields?: MatchFields };
  const id = typeof record._id === "string" ? record._id : record.id;
  const fields = record.fields ?? record as MatchFields;
  if (typeof id !== "string" || typeof record.score !== "number" || record.score < 0) return [];
  if (typeof fields.payee !== "string" || typeof fields.date !== "string" || typeof fields.category !== "string") return [];
  if (!fields.category.trim()) return [];
  return [{ id, payee: fields.payee, date: fields.date, category: fields.category, score: record.score }];
}
