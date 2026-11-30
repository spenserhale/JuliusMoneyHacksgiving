import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createWorker, describeError, JobQueue, jobLeaseMs, type Job } from "../src/queue";
import { createSpriteHold } from "../src/sprite-hold";

function queueAt(start = 1_000_000) {
  const clock = { now: start };
  const db = new Database(":memory:", { strict: true });
  return { clock, db, queue: new JobQueue(db, () => clock.now) };
}

test("one event ID is one job, and a finished job keeps no payload", () => {
  const { queue, db } = queueAt();
  expect(queue.enqueue("telegram", "telegram:1", { text: "private words" })).toBeTrue();
  expect(queue.enqueue("telegram", "telegram:1", { text: "resent" })).toBeFalse();
  const job = queue.claim()!;
  expect(job).toMatchObject({ kind: "telegram", payload: { text: "private words" }, attempts: 1 });
  expect(queue.claim()).toBeUndefined();
  queue.finish(job);
  expect(queue.enqueue("telegram", "telegram:1", {})).toBeFalse();
  expect(queue.status("telegram:1")).toBe("done");
  expect(JSON.stringify(db.query("SELECT * FROM jobs").all())).not.toContain("private words");
});

test("a job backs off, then moves to dead letters, and can be tried again", () => {
  const { queue, clock } = queueAt();
  queue.enqueue("apply", "apply:1", {});
  for (const delay of [2_000, 30_000, 300_000]) {
    expect(queue.fail(queue.claim()!, new Error("down"))).toBe("retry");
    expect(queue.claim()).toBeUndefined();
    expect(queue.nextDelay()).toBe(delay);
    clock.now += delay;
  }
  expect(queue.fail(queue.claim()!, new Error("down"))).toBe("dead");
  clock.now += 86_400_000;
  expect(queue.claim()).toBeUndefined();
  expect(queue.dead()).toMatchObject([{ kind: "apply", attempts: 4, error: "down" }]);
  expect(queue.revive(queue.dead()[0]!.id)).toBeTrue();
  expect(queue.revive(99)).toBeFalse();
  expect(queue.claim()).toMatchObject({ attempts: 1 });
});

test("a crash returns the job at startup, and a crash loop ends in dead letters", () => {
  const { queue, clock } = queueAt();
  queue.enqueue("apply", "apply:1", {});
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    expect(queue.claim()).toMatchObject({ attempts: attempt });
    // A live worker's job is not taken while its lease lasts.
    expect(queue.recover()).toEqual([]);
    expect(queue.claim()).toBeUndefined();
    const dead = queue.recover(true);
    expect(dead).toHaveLength(attempt === 4 ? 1 : 0);
  }
  expect(queue.dead()[0]!.error).toBe("Interrupted on every attempt.");

  queue.enqueue("apply", "apply:2", {});
  queue.claim();
  clock.now += jobLeaseMs;
  queue.recover();
  expect(queue.claim()).toMatchObject({ eventId: "apply:2", attempts: 2 });
});

test("a stale worker cannot finish a job that was claimed again", () => {
  const { queue } = queueAt();
  queue.enqueue("apply", "apply:1", {});
  const stale = queue.claim()!;
  queue.recover(true);
  const fresh = queue.claim()!;
  queue.finish(stale);
  expect(queue.status("apply:1")).toBe("running");
  queue.finish(fresh);
  expect(queue.status("apply:1")).toBe("done");
});

test("saved errors leave out addresses, which can carry a bot token", () => {
  expect(describeError(new Error("fetch https://api.telegram.org/bot123:secret/send failed"))).toBe("fetch [url] failed");
  expect(describeError("odd")).toBe("Job failed.");
});

test("the worker runs jobs in order, keeps going after a failure, and holds the machine awake", async () => {
  const { queue } = queueAt();
  const seen: string[] = [];
  const dead: Job[] = [];
  const worker = createWorker({
    queue,
    awake: { hold: async () => { seen.push("hold"); }, release: async () => { seen.push("release"); } },
    async handle({ eventId }) {
      seen.push(eventId);
      if (eventId === "b") throw new Error("no");
    },
    onDead: (job) => { dead.push(job); },
  });
  for (const id of ["a", "b", "c"]) queue.enqueue("job", id, {});
  await Promise.all([worker.kick(), worker.kick()]);
  // b is due again soon, so the hold stays.
  expect(seen).toEqual(["hold", "a", "hold", "b", "hold", "c"]);
  expect(dead).toEqual([]);
  await worker.stop();
  queue.enqueue("job", "d", {});
  await worker.kick();
  expect(seen).not.toContain("d");
});

test("the Sprite hold talks to the local task socket and never fails a job", async () => {
  const calls: unknown[] = [];
  const hold = createSpriteHold(async (url, init) => {
    calls.push([init.method, url, init.unix, init.body]);
    if (init.method === "DELETE") throw new Error("not on a Sprite");
    return new Response("", { status: 201 });
  });
  await hold.hold();
  await hold.release();
  expect(calls).toEqual([
    ["PUT", "http://sprite/v1/tasks", "/.sprite/api.sock", JSON.stringify({ name: "julius-queue", expire: "5m" })],
    ["DELETE", "http://sprite/v1/tasks/julius-queue", "/.sprite/api.sock", undefined],
  ]);
});
