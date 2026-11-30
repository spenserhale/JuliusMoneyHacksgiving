import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";

export type RunStatus = "running" | "waiting" | "done" | "failed";
export type StepKind = "model" | "tool" | "stop";

export interface Run<Message = unknown, Outcome = unknown> {
  id: string;
  eventId: string;
  trigger: string;
  status: RunStatus;
  messages: Message[];
  outcome: Outcome | null;
  modelCalls: number;
  tokens: number;
  activeMs: number;
}

export interface RunSummary {
  id: string;
  trigger: string;
  status: RunStatus;
  modelCalls: number;
  tokens: number;
  activeMs: number;
  startedAt: string;
}

export interface Step {
  n: number;
  kind: StepKind;
  name: string;
  detail: string;
  tokens: number;
  ms: number;
}

interface Spent {
  tokens?: number;
  ms?: number;
  modelCalls?: number;
}

const maxDetail = 2_000;
// The transcript keeps the conversation. A finished run keeps its steps and drops its working messages.
const keepRuns = 500;

/** Checkpoints and the audit trail for agent runs. A run continues from its last saved step. */
export class RunLog<Message, Outcome> {
  constructor(private readonly db: Database) {
    db.run(`
      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY NOT NULL,
        event_id TEXT NOT NULL UNIQUE,
        trigger TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'running',
        messages TEXT NOT NULL DEFAULT '[]',
        outcome TEXT,
        model_calls INTEGER NOT NULL DEFAULT 0,
        tokens INTEGER NOT NULL DEFAULT 0,
        active_ms INTEGER NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    db.run(`
      CREATE TABLE IF NOT EXISTS agent_steps (
        run_id TEXT NOT NULL,
        n INTEGER NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        detail TEXT NOT NULL,
        tokens INTEGER NOT NULL,
        ms INTEGER NOT NULL,
        PRIMARY KEY (run_id, n)
      )
    `);
  }

  /** The run for this event. A repeated event continues the same run. */
  open(eventId: string, trigger: string): Run<Message, Outcome> {
    this.db.query("INSERT INTO agent_runs (id, event_id, trigger) VALUES (?, ?, ?) ON CONFLICT (event_id) DO NOTHING")
      .run(randomUUID(), eventId, trigger);
    const row = this.db.query<{
      id: string; trigger: string; status: RunStatus; messages: string; outcome: string | null;
      model_calls: number; tokens: number; active_ms: number;
    }, [string]>("SELECT * FROM agent_runs WHERE event_id = ?").get(eventId)!;
    return {
      id: row.id, eventId, trigger: row.trigger, status: row.status,
      messages: JSON.parse(row.messages) as Message[],
      outcome: row.outcome === null ? null : JSON.parse(row.outcome) as Outcome,
      modelCalls: row.model_calls, tokens: row.tokens, activeMs: row.active_ms,
    };
  }

  /** Saves the conversation so far together with the step that produced it. */
  checkpoint(run: Run<Message, Outcome>, kind: StepKind, name: string, detail: string, spent: Spent = {}): void {
    const { tokens = 0, ms = 0, modelCalls = 0 } = spent;
    run.tokens += tokens;
    run.activeMs += ms;
    run.modelCalls += modelCalls;
    this.db.transaction(() => {
      this.step(run.id, kind, name, detail, tokens, ms);
      this.db.query("UPDATE agent_runs SET messages = ?, model_calls = ?, tokens = ?, active_ms = ? WHERE id = ?")
        .run(JSON.stringify(run.messages), run.modelCalls, run.tokens, run.activeMs, run.id);
    }).immediate();
  }

  finish(run: Run<Message, Outcome>, status: Exclude<RunStatus, "running">, outcome: Outcome, name: string, detail: string): void {
    run.status = status;
    run.outcome = outcome;
    this.db.transaction(() => {
      this.step(run.id, "stop", name, detail, 0, 0);
      this.db.query("UPDATE agent_runs SET status = ?, outcome = ?, messages = '[]' WHERE id = ?")
        .run(status, JSON.stringify(outcome), run.id);
      this.db.query(`DELETE FROM agent_steps WHERE run_id IN (
        SELECT id FROM agent_runs WHERE status IN ('done', 'failed') ORDER BY rowid DESC LIMIT -1 OFFSET ?
      )`).run(keepRuns);
    }).immediate();
  }

  /** Records what happened to a waiting run once its last approval is settled. */
  settle(runId: string, name: string, detail: string, stillWaiting: boolean): void {
    this.db.transaction(() => {
      this.step(runId, "stop", name, detail, 0, 0);
      if (!stillWaiting) this.db.query("UPDATE agent_runs SET status = 'done' WHERE id = ? AND status = 'waiting'").run(runId);
    }).immediate();
  }

  private step(runId: string, kind: StepKind, name: string, detail: string, tokens: number, ms: number): void {
    this.db.query(`
      INSERT INTO agent_steps (run_id, n, kind, name, detail, tokens, ms)
      SELECT ?, COALESCE(max(n), 0) + 1, ?, ?, ?, ?, ? FROM agent_steps WHERE run_id = ?
    `).run(runId, kind, name, detail.slice(0, maxDetail), tokens, ms, runId);
  }

  recent(limit = 20): RunSummary[] {
    return this.db.query<RunSummary, [number]>(`
      SELECT id, trigger, status, model_calls AS modelCalls, tokens, active_ms AS activeMs, started_at AS startedAt
      FROM agent_runs ORDER BY rowid DESC LIMIT ?
    `).all(limit);
  }

  steps(runId: string): Step[] {
    return this.db.query<Step, [string]>(
      "SELECT n, kind, name, detail, tokens, ms FROM agent_steps WHERE run_id = ? ORDER BY n",
    ).all(runId);
  }
}
