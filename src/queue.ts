import type { Database } from "bun:sqlite";

export interface Job {
  id: number;
  eventId: string;
  kind: string;
  payload: unknown;
  attempts: number;
}

export interface DeadJob {
  id: number;
  kind: string;
  attempts: number;
  error: string | null;
  finishedAt: number;
}

const maxAttempts = 4;
const retryDelaysMs = [2_000, 30_000, 300_000];
// Longer than a full agent run and its messages, so a live job never loses its lease.
export const jobLeaseMs = 300_000;
const keepDoneMs = 30 * 86_400_000;

/** A short reason that is safe to store. URLs can carry a bot token or a signed download. */
export function describeError(error: unknown): string {
  return (error instanceof Error ? error.message : "Job failed.").replace(/\bhttps?:\/\/\S+/g, "[url]").slice(0, 200);
}

/** A durable queue in the inbox database. One event ID is one job, however often the sender repeats it. */
export class JobQueue {
  constructor(private readonly db: Database, private readonly now: () => number = Date.now) {
    db.run(`
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY,
        event_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        attempts INTEGER NOT NULL DEFAULT 0,
        available_at INTEGER NOT NULL,
        leased_until INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        finished_at INTEGER
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS jobs_ready ON jobs(status, available_at)");
  }

  /** False when this event was already accepted. */
  enqueue(kind: string, eventId: string, payload: unknown): boolean {
    return this.db.query(`
      INSERT INTO jobs (event_id, kind, payload, available_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (event_id) DO NOTHING
    `).run(eventId, kind, JSON.stringify(payload), this.now()).changes > 0;
  }

  /** The next due job, already leased to this caller. */
  claim(): Job | undefined {
    const now = this.now();
    const row = this.db.query<{ id: number; event_id: string; kind: string; payload: string; attempts: number }, [number, number]>(`
      UPDATE jobs SET status = 'running', attempts = attempts + 1, leased_until = ?
      WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND available_at <= ? ORDER BY available_at, id LIMIT 1)
      RETURNING id, event_id, kind, payload, attempts
    `).get(now + jobLeaseMs, now);
    return row ? {
      id: row.id, eventId: row.event_id, kind: row.kind, payload: JSON.parse(row.payload) as unknown, attempts: row.attempts,
    } : undefined;
  }

  finish({ id, attempts }: Job): void {
    // The payload can hold what the owner wrote. The transcript keeps that, so the queue does not.
    this.db.query("UPDATE jobs SET status = 'done', payload = '{}', error = NULL, finished_at = ? WHERE id = ? AND attempts = ?")
      .run(this.now(), id, attempts);
  }

  /** Schedules another try, or moves the job to the dead letters. */
  fail({ id, attempts }: Job, error: unknown): "retry" | "dead" {
    const now = this.now();
    const dead = attempts >= maxAttempts;
    this.db.query("UPDATE jobs SET status = ?, error = ?, available_at = ?, finished_at = ? WHERE id = ? AND attempts = ?").run(
      dead ? "dead" : "queued", describeError(error), now + (retryDelaysMs[attempts - 1] ?? 0), dead ? now : null, id, attempts,
    );
    return dead ? "dead" : "retry";
  }

  /**
   * Returns interrupted jobs to the queue and drops old finished ones.
   * At startup this process is the only worker, so every running job was interrupted. Later, only an expired lease was.
   */
  recover(atStartup = false): Job[] {
    const now = this.now();
    this.db.query("DELETE FROM jobs WHERE status = 'done' AND finished_at < ?").run(now - keepDoneMs);
    const where = atStartup ? "status = 'running'" : `status = 'running' AND leased_until <= ${now}`;
    this.db.query(`UPDATE jobs SET status = 'queued', available_at = ? WHERE ${where} AND attempts < ?`).run(now, maxAttempts);
    // A job that takes the process down every time must not be tried forever.
    return this.db.query<{ id: number; event_id: string; kind: string; payload: string; attempts: number }, [number, number]>(`
      UPDATE jobs SET status = 'dead', error = 'Interrupted on every attempt.', finished_at = ? WHERE ${where} AND attempts >= ?
      RETURNING id, event_id, kind, payload, attempts
    `).all(now, maxAttempts).map((row) => ({
      id: row.id, eventId: row.event_id, kind: row.kind, payload: JSON.parse(row.payload) as unknown, attempts: row.attempts,
    }));
  }

  /** Puts a dead job back with a fresh set of attempts. */
  revive(id: number): boolean {
    return this.db.query(`
      UPDATE jobs SET status = 'queued', attempts = 0, error = NULL, available_at = ?, finished_at = NULL
      WHERE id = ? AND status = 'dead'
    `).run(this.now(), id).changes > 0;
  }

  status(eventId: string): "queued" | "running" | "done" | "dead" | undefined {
    return this.db.query<{ status: "queued" | "running" | "done" | "dead" }, [string]>(
      "SELECT status FROM jobs WHERE event_id = ?",
    ).get(eventId)?.status;
  }

  /** Milliseconds until the next queued job is due, or undefined when the queue is empty. */
  nextDelay(): number | undefined {
    const next = this.db.query<{ at: number | null }, []>("SELECT min(available_at) AS at FROM jobs WHERE status = 'queued'").get()?.at;
    return next == null ? undefined : Math.max(0, next - this.now());
  }

  dead(limit = 20): DeadJob[] {
    return this.db.query<DeadJob, [number]>(`
      SELECT id, kind, attempts, error, finished_at AS finishedAt FROM jobs WHERE status = 'dead' ORDER BY finished_at DESC LIMIT ?
    `).all(limit);
  }

  deadCount(): number {
    return this.db.query<{ count: number }, []>("SELECT count(*) AS count FROM jobs WHERE status = 'dead'").get()!.count;
  }
}

/** Keeps the machine running while work is in flight. */
export interface AwakeHold {
  hold(): Promise<void>;
  release(): Promise<void>;
}

// A Sprite pauses about 30 seconds after activity stops. Retries due sooner than this keep the hold.
const holdThroughMs = 60_000;

/** Runs jobs one at a time, in the order they are due. */
export function createWorker({ queue, handle, onDead, awake }: {
  queue: JobQueue;
  handle(job: Job): Promise<void>;
  onDead?(job: Job): Promise<void> | void;
  awake?: AwakeHold;
}) {
  let running: Promise<void> | undefined;
  let again = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function buried(job: Job): Promise<void> {
    console.error(`Job ${job.kind} moved to dead letters.`);
    try {
      await onDead?.(job);
    } catch {
      console.error("Dead letter notice failed.");
    }
  }

  async function drain(): Promise<void> {
    let held = false;
    do {
      again = false;
      for (let job = stopped ? undefined : queue.claim(); job; job = stopped ? undefined : queue.claim()) {
        // Refreshed per job, so a long queue outlives one hold.
        await awake?.hold();
        held = true;
        try {
          await handle(job);
          queue.finish(job);
        } catch (error) {
          console.error(`Job ${job.kind} failed.`);
          if (queue.fail(job, error) === "dead") await buried(job);
        }
      }
    } while (again && !stopped);

    const delay = stopped ? undefined : queue.nextDelay();
    if (delay !== undefined) {
      clearTimeout(timer);
      timer = setTimeout(kick, delay);
      timer.unref?.();
    }
    if (held && (delay === undefined || delay > holdThroughMs)) await awake?.release();
  }

  function kick(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = drain().finally(() => { running = undefined; });
    return running;
  }

  return {
    kick,
    /** Recovers interrupted jobs, then drains. Call at startup and on each heartbeat. */
    async resume(atStartup = false): Promise<void> {
      for (const job of queue.recover(atStartup)) await buried(job);
      await kick();
    },
    /** Waits for one event, up to a limit. False when it has not finished in time. */
    async settled(eventId: string, withinMs: number): Promise<boolean> {
      const deadline = Date.now() + withinMs;
      for (;;) {
        const status = queue.status(eventId);
        if (status === "done") return true;
        if (status === undefined || status === "dead" || stopped || Date.now() >= deadline) return false;
        await Promise.race([kick(), Bun.sleep(Math.min(250, deadline - Date.now()))]);
        if (queue.status(eventId) === "queued") await Bun.sleep(50);
      }
    },
    async stop(): Promise<void> {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}

export type Worker = ReturnType<typeof createWorker>;
