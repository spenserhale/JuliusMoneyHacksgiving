import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { YnabFetch, YnabWriteFetch } from "@julius-money/ynab";
import plan from "../fixtures/ynab-demo.json";

export const demoPlanId = "00000000-0000-4000-8000-00000000d3a0";

interface Edit { id: string; category_id: string | null; approved: boolean }

const respond = (status: number, data: unknown) => ({
  ok: status < 400, status, json: async () => (status < 400 ? { data } : { error: { id: String(status) } }),
});

/**
 * A fictional YNAB plan inside this process. It answers the requests Julius makes, including the one that
 * files a category, so the demo runs the real path without an account. Edits persist in SQLite.
 */
export function createDemoYnab(path: string): { fetch: YnabFetch; patch: YnabWriteFetch; close(): void } {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path, { strict: true });
  db.run("PRAGMA busy_timeout = 5000");
  db.run("CREATE TABLE IF NOT EXISTS demo_ynab (id TEXT PRIMARY KEY NOT NULL, category_id TEXT, approved INTEGER NOT NULL)");

  const groups = plan.groups.map(({ id, name, internal, categories }) => ({
    id, name, internal, hidden: false, deleted: false,
    categories: categories.map(([categoryId, categoryName, state]) => ({
      id: categoryId!, name: categoryName!, category_group_name: name,
      // YNAB marks the card payment group internal, not the categories in it.
      internal: state === "internal", hidden: state === "hidden", deleted: false,
    })),
  }));
  const fileable = new Set(groups.filter(({ name }) => name !== "Credit Card Payments")
    .flatMap(({ categories }) => categories.filter(({ internal }) => !internal).map(({ id }) => id)));

  function transactions() {
    const edits = new Map(db.query<{ id: string; category_id: string | null; approved: number }, []>(
      "SELECT id, category_id, approved FROM demo_ynab",
    ).all().map((row) => [row.id, row]));
    return plan.transactions.map(([date, payee, cents, categoryId, approved, account, transfer], index) => {
      const id = `demo-${index}`;
      const edit = edits.get(id);
      return {
        id, date: date as string, payee_name: payee, amount: (cents as number) * 10,
        category_id: edit ? edit.category_id : categoryId, approved: edit ? edit.approved === 1 : approved,
        account_id: account ?? "checking", transfer_account_id: transfer ?? null,
        payee_id: null, memo: null, cleared: "cleared", subtransactions: [], deleted: false,
      };
    });
  }

  function locate(url: string): { path: string; query: URLSearchParams } | undefined {
    const { origin, pathname, searchParams } = new URL(url);
    const prefix = `/v1/plans/${demoPlanId}/`;
    if (origin === "https://api.ynab.com" && pathname.startsWith(prefix)) {
      return { path: pathname.slice(prefix.length), query: searchParams };
    }
  }

  return {
    async fetch(url) {
      const request = locate(url);
      if (request?.path === "settings") return respond(200, { settings: { currency_format: { iso_code: "USD" } } });
      if (request?.path === "categories") return respond(200, { category_groups: groups });
      if (request?.path === "accounts") return respond(200, { accounts: plan.accounts });
      if (request?.path === "transactions") {
        const since = request.query.get("since_date") ?? "";
        const until = request.query.get("until_date") ?? "9999";
        return respond(200, { transactions: transactions().filter(({ date }) => date >= since && date <= until) });
      }
      return respond(404, null);
    },
    async patch(url, { body }) {
      if (locate(url)?.path !== "transactions") return respond(404, null);
      const edits = (JSON.parse(body) as { transactions: Edit[] }).transactions;
      const rows = new Map(transactions().map((row) => [row.id, row]));
      if (edits.some(({ id }) => !rows.has(id))) return respond(400, null);
      db.transaction(() => {
        for (const { id, category_id, approved } of edits) {
          const allowed = category_id === null || fileable.has(category_id);
          db.query("INSERT OR REPLACE INTO demo_ynab (id, category_id, approved) VALUES (?, ?, ?)")
            .run(id, allowed ? category_id : rows.get(id)!.category_id as string | null, approved ? 1 : 0);
        }
      }).immediate();
      const ids = new Set(edits.map(({ id }) => id));
      return respond(200, { transaction_ids: [...ids], transactions: transactions().filter(({ id }) => ids.has(id)) });
    },
    close: () => db.close(),
  };
}
