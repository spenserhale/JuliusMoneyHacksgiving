import { asRecord, createYnabReader, invalidResponse, isCalendarDate, isUuid, transport, type YnabConnectionOptions } from "./api";
import { rowsById, untouchedFields } from "./backlog";

export type YnabWriteFetch = (
  url: string,
  init: { method: "PATCH"; headers: Record<string, string>; body: string; redirect: "error"; credentials?: "omit" },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface FiledState {
  categoryId: string | null;
  approved: boolean;
}

export interface YnabCategoryChange {
  id: string;
  date: string;
  before: FiledState;
  after: FiledState;
}

export interface YnabCategoryWriter {
  /**
   * Moves each charge from `before` to `after`. "changed" means YNAB no longer holds `before`, so nothing was sent.
   * A charge already at `after` is "written" without a second request, so a retry is safe.
   */
  apply(changes: readonly YnabCategoryChange[]): Promise<Map<string, "written" | "changed">>;
}

/** The only code that changes YNAB. `writePlanId` has to repeat the plan, so a connection alone cannot write. */
export function createYnabCategoryWriter(
  options: YnabConnectionOptions & { writePlanId: string; patch: YnabWriteFetch },
): YnabCategoryWriter {
  const { planId, writePlanId, patch } = options;
  if (!isUuid(writePlanId) || writePlanId.toLowerCase() !== planId.toLowerCase()) {
    throw new Error("YNAB writes are off for this plan");
  }
  const { planUrl, readData } = createYnabReader(options);
  const { headers, credentials, locate } = transport(options);

  const current = async (since: string) => rowsById(await readData(`${planUrl}/transactions?since_date=${since}`));

  function holds(row: Record<string, unknown>, state: FiledState): boolean {
    return (row.category_id ?? null) === state.categoryId && row.approved === state.approved;
  }

  return {
    async apply(changes) {
      const outcomes = new Map<string, "written" | "changed">();
      if (!changes.length) return outcomes;
      if (changes.some(({ date }) => !isCalendarDate(date))) throw new Error("Invalid YNAB change");
      const since = changes.map(({ date }) => date).sort()[0]!;
      const before = await current(since);

      const pending: YnabCategoryChange[] = [];
      for (const change of changes) {
        const row = before.get(change.id);
        if (row && row.deleted !== true && holds(row, change.after)) outcomes.set(change.id, "written");
        else if (row && row.deleted !== true && holds(row, change.before)) pending.push(change);
        else outcomes.set(change.id, "changed");
      }
      if (!pending.length) return outcomes;

      let body: unknown;
      try {
        const response = await patch(locate(`${planUrl}/transactions`), {
          method: "PATCH",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            transactions: pending.map(({ id, after }) => ({ id, category_id: after.categoryId, approved: after.approved })),
          }),
          redirect: "error",
          ...(credentials ? { credentials } : {}),
        });
        if (response.ok !== true) throw new Error();
        body = await response.json();
      } catch {
        throw new Error("YNAB request failed");
      }

      // YNAB ignores a category it does not allow and still answers 200, so the saved rows are the proof.
      const saved = rowsById(asRecord(asRecord(body)?.data) ?? invalidResponse());
      for (const { id, after } of pending) {
        const row = saved.get(id);
        if (!row || !holds(row, after) || untouchedFields(row) !== untouchedFields(before.get(id)!)) {
          throw new Error("YNAB did not save the category as sent");
        }
        outcomes.set(id, "written");
      }
      return outcomes;
    },
  };
}
