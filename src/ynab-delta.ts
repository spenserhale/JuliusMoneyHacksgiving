import type { YnabFetch } from "@julius-money/ynab";
import { openState } from "./state";

type Row = Record<string, unknown> & { id: string };

interface Cached {
  knowledge: number;
  readAt: number;
  rows: Row[];
}

const monthTransactions = /^(.*\/plans\/([0-9a-f-]{36}))\/months\/(\d{4}-\d{2})-01\/transactions$/i;
// A delta cannot report a row that moved out of the window it watches, so start over once a day.
const maxAgeMs = 86_400_000;

function previousMonth(month: string): string {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, "0")}`;
}

function parse(body: unknown): { rows: Row[]; knowledge: number } | undefined {
  const data = (body as { data?: { transactions?: unknown; server_knowledge?: unknown } } | null)?.data;
  const { transactions, server_knowledge: knowledge } = data ?? {};
  if (!Array.isArray(transactions) || !Number.isSafeInteger(knowledge)) return;
  const rows = transactions as Row[];
  if (!rows.every((row) => typeof row?.id === "string" && typeof row.date === "string")) return;
  return { rows, knowledge: knowledge as number };
}

const isSplit = (row: Row | undefined) => Array.isArray(row?.subtransactions) && row.subtransactions.length > 0;

function open(path: string) {
  const db = openState(path);
  db.run(`
    CREATE TABLE IF NOT EXISTS ynab_transactions (
      cache_key TEXT PRIMARY KEY NOT NULL,
      knowledge INTEGER NOT NULL,
      read_at INTEGER NOT NULL,
      rows TEXT NOT NULL
    )
  `);
  return db;
}

/**
 * Answers the month's transaction read from a local copy that YNAB keeps current.
 * The first read takes this month and the one before. Later reads send `last_knowledge_of_server` and receive
 * only what changed. Any surprise falls back to the original request, so the copy can only save work.
 */
export function createDeltaFetch(statePath: string, send: YnabFetch, now: () => number = Date.now): YnabFetch {
  function load(key: string): Cached | undefined {
    const db = open(statePath);
    try {
      const row = db.query<{ knowledge: number; read_at: number; rows: string }, [string]>(
        "SELECT knowledge, read_at, rows FROM ynab_transactions WHERE cache_key = ?",
      ).get(key);
      return row ? { knowledge: row.knowledge, readAt: row.read_at, rows: JSON.parse(row.rows) as Row[] } : undefined;
    } finally {
      db.close();
    }
  }

  function save(key: string, plan: string, { knowledge, readAt, rows }: Cached): void {
    const db = open(statePath);
    try {
      db.transaction(() => {
        // One window per plan. An older month's copy is not needed again.
        db.query("DELETE FROM ynab_transactions WHERE cache_key LIKE ? AND cache_key <> ?").run(`${plan}:%`, key);
        // An overlapping read that started earlier must not put an older cursor back.
        db.query(`
          INSERT INTO ynab_transactions (cache_key, knowledge, read_at, rows) VALUES (?, ?, ?, ?)
          ON CONFLICT (cache_key) DO UPDATE SET knowledge = excluded.knowledge, read_at = excluded.read_at, rows = excluded.rows
          WHERE excluded.knowledge >= knowledge
        `).run(key, knowledge, readAt, JSON.stringify(rows));
      }).immediate();
    } finally {
      db.close();
    }
  }

  return async (url, init) => {
    const match = url.match(monthTransactions);
    if (!match) return send(url, init);
    const [, planUrl, planId, month] = match as unknown as [string, string, string, string];
    const since = `${previousMonth(month)}-01`;
    const plan = planId.toLowerCase();
    const key = `${plan}:${since}`;
    const listUrl = `${planUrl}/transactions?since_date=${since}`;
    const reply = (rows: Row[], knowledge: number) => ({
      ok: true, status: 200,
      json: async () => ({ data: { transactions: rows.filter(({ date }) => String(date).startsWith(month)), server_knowledge: knowledge } }),
    });

    try {
      const cached = load(key);
      if (cached && now() - cached.readAt < maxAgeMs) {
        const response = await send(`${listUrl}&last_knowledge_of_server=${cached.knowledge}`, init);
        // Too many requests is an answer. Asking again would make it worse.
        if (response.status === 429) return response;
        const delta = response.ok ? parse(await response.json()) : undefined;
        const held = new Map(cached.rows.map((row) => [row.id, row]));
        // A split's lines can change one at a time, so reread those in full.
        if (delta && !delta.rows.some((row) => isSplit(row) || isSplit(held.get(row.id)))) {
          for (const row of delta.rows) {
            if (row.deleted === true || String(row.date) < since) held.delete(row.id);
            else held.set(row.id, row);
          }
          const rows = [...held.values()];
          save(key, plan, { knowledge: delta.knowledge, readAt: cached.readAt, rows });
          return reply(rows, delta.knowledge);
        }
      }
      const response = await send(listUrl, init);
      if (response.status === 429) return response;
      const full = response.ok ? parse(await response.json()) : undefined;
      if (full) {
        save(key, plan, { knowledge: full.knowledge, readAt: now(), rows: full.rows });
        return reply(full.rows, full.knowledge);
      }
    } catch {
      console.error("YNAB change read failed. Reading the whole month.");
    }
    return send(url, init);
  };
}
