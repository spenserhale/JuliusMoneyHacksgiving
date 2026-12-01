import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";

/** A change Julius may make once the owner agrees. Code builds each one from the records, never from model text. */
export type Change =
  | {
    kind: "categorize"; month: string; transactionId: string;
    fromCategoryId: string | null; toCategoryId: string; toCategory: string; purchase: string;
  }
  | {
    kind: "move"; month: string; currency: string; amountMinor: number;
    fromCategoryId: string; fromCategory: string; toCategoryId: string; toCategory: string;
  }
  | { kind: "keep"; cardId: string; service: string };

export type ApprovalStatus = "pending" | "approved" | "denied" | "expired" | "applied" | "refused";

export interface Approval {
  id: string;
  runId: string | null;
  change: Change;
  text: string;
  status: ApprovalStatus;
  /** Where the owner decided. Null until then. */
  decidedBy: string | null;
  result: string | null;
  /** A writer's saved plan, so an interrupted change finishes instead of starting over. */
  plan: unknown;
}

interface Row {
  id: string; run_id: string | null; change: string; text: string; status: ApprovalStatus;
  decided_by: string | null; result: string | null; plan: string | null;
}

/** What a change touches. A newer proposal for the same thing replaces an unanswered one. */
function subject(change: Change): string {
  if (change.kind === "categorize") return `categorize:${change.transactionId}`;
  if (change.kind === "keep") return `keep:${change.cardId}`;
  return `move:${change.month}:${change.fromCategoryId}:${change.toCategoryId}`;
}

function read(row: Row): Approval {
  return {
    id: row.id, runId: row.run_id, change: JSON.parse(row.change) as Change, text: row.text, status: row.status,
    decidedBy: row.decided_by, result: row.result, plan: row.plan === null ? undefined : JSON.parse(row.plan) as unknown,
  };
}

/** Changes waiting on the owner, and what became of them. */
export class Approvals {
  constructor(private readonly db: Database, private readonly now: () => number = Date.now) {
    db.run(`
      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY NOT NULL,
        key TEXT NOT NULL UNIQUE,
        subject TEXT NOT NULL,
        run_id TEXT,
        change TEXT NOT NULL,
        text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        decided_by TEXT,
        result TEXT,
        plan TEXT,
        created_at INTEGER NOT NULL,
        settled_at INTEGER
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS approvals_subject ON approvals(subject, status)");
  }

  /** Asks once per source and change. Repeating a step returns the approval it already made. */
  propose(source: string, change: Change, text: string, runId: string | null = null): Approval {
    const about = subject(change);
    const key = `${source}:${about}:${JSON.stringify(change)}`;
    return this.db.transaction(() => {
      const existing = this.db.query<Row, [string]>("SELECT * FROM approvals WHERE key = ?").get(key);
      if (existing) return read(existing);
      this.db.query(`
        UPDATE approvals SET status = 'expired', result = 'Replaced by a newer proposal.', settled_at = ?
        WHERE subject = ? AND status = 'pending'
      `).run(this.now(), about);
      const id = randomUUID();
      this.db.query("INSERT INTO approvals (id, key, subject, run_id, change, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, key, about, runId, JSON.stringify(change), text, this.now());
      return this.get(id)!;
    }).immediate();
  }

  /** Records the owner's answer once, with `then` in the same commit so an approval never loses its job. */
  decide(id: string, approved: boolean, by: string, then?: (approval: Approval) => void): Approval | undefined {
    return this.db.transaction(() => {
      const row = this.db.query<Row, [string, string, number | null, string]>(`
        UPDATE approvals SET status = ?, decided_by = ?, settled_at = ? WHERE id = ? AND status = 'pending' RETURNING *
      `).get(approved ? "approved" : "denied", by, approved ? null : this.now(), id);
      if (!row) return undefined;
      const approval = read(row);
      then?.(approval);
      return approval;
    }).immediate();
  }

  savePlan(id: string, plan: unknown): void {
    this.db.query("UPDATE approvals SET plan = ? WHERE id = ?").run(JSON.stringify(plan), id);
  }

  settle(id: string, status: "applied" | "refused", result: string): void {
    this.db.query("UPDATE approvals SET status = ?, result = ?, settled_at = ? WHERE id = ? AND status = 'approved'")
      .run(status, result, this.now(), id);
  }

  /** Closes questions nobody answered, so an old button cannot change a later month. */
  expire(olderThanMs: number): Approval[] {
    const now = this.now();
    return this.db.query<Row, [number, number]>(`
      UPDATE approvals SET status = 'expired', result = 'Nobody answered in time.', settled_at = ?
      WHERE status = 'pending' AND created_at <= ? RETURNING *
    `).all(now, now - olderThanMs).map(read);
  }

  get(id: string): Approval | undefined {
    const row = this.db.query<Row, [string]>("SELECT * FROM approvals WHERE id = ?").get(id);
    return row ? read(row) : undefined;
  }

  /** The newest question with exactly this wording. */
  asked(text: string): Approval | undefined {
    const row = this.db.query<Row, [string]>("SELECT * FROM approvals WHERE text = ? ORDER BY rowid DESC LIMIT 1").get(text);
    return row ? read(row) : undefined;
  }

  pending(): Approval[] {
    return this.db.query<Row, []>("SELECT * FROM approvals WHERE status = 'pending' ORDER BY rowid").all().map(read);
  }

  recent(limit = 20): Approval[] {
    return this.db.query<Row, [number]>(`
      SELECT * FROM approvals WHERE status <> 'pending' ORDER BY COALESCE(settled_at, created_at) DESC, rowid DESC LIMIT ?
    `).all(limit).map(read);
  }

  waitingFor(runId: string): number {
    return this.db.query<{ count: number }, [string]>(
      "SELECT count(*) AS count FROM approvals WHERE run_id = ? AND status IN ('pending', 'approved')",
    ).get(runId)!.count;
  }
}
