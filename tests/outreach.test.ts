import { expect, test } from "bun:test";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig, type Config } from "../src/config";
import { momentsDue, OutreachLog, previewOutreach, type Clock, type Moment } from "../src/outreach";
import { decryptWebPushPayload } from "../src/push";
import { parseRegister } from "../src/register";
import { startServer } from "../src/server";

const fixtureText = await Bun.file(new URL("../fixtures/accounts.json", import.meta.url)).text();
const register = parseRegister(fixtureText, "fixture");
const sources = { notices: [], budget: register.budget, open: [], personId: "owner", sourceId: "s" };
const kinds = (clock: Clock, log: OutreachLog, more: object = {}) => momentsDue(clock, { ...sources, ...more }, log).map(({ kind }) => kind);
const moment = (kind: Moment["kind"], key: string = kind, cards: string[] = []): Moment => ({ kind, key, line: "", message: "m", cards });

function withLog(run: (log: OutreachLog) => void) {
  const log = new OutreachLog(":memory:");
  try { run(log); } finally { log.close(); }
}

test("Julius keeps quiet at night, leaves a gap, and stops after enough in a day", () => withLog((log) => {
  for (const hour of [0, 7, 22, 23]) expect(log.isOpen({ today: "2026-11-25", hour })).toBeFalse();
  expect(log.isOpen({ today: "2026-11-25", hour: 8 })).toBeTrue();
  // A check-in alert and a catch-up alert from one wake are one buzz.
  log.record("check-ins", { today: "2026-11-25", hour: 8 });
  log.record("catch-up", { today: "2026-11-25", hour: 8 });
  expect(log.isOpen({ today: "2026-11-25", hour: 10 })).toBeFalse();
  expect(log.isOpen({ today: "2026-11-25", hour: 11 })).toBeTrue();
  log.record("check-ins", { today: "2026-11-25", hour: 11 });
  expect(log.isOpen({ today: "2026-11-25", hour: 18 })).toBeFalse();
  expect(log.claim(moment("waiting"), { today: "2026-11-25", hour: 18 })).toBeUndefined();
  expect(log.claim(moment("weekend"), { today: "2026-11-25", hour: 18 })).toBeString();
  expect(log.claim(moment("month-end"), { today: "2026-11-25", hour: 21 })).toBeUndefined();
  expect(log.claim(moment("last-call"), { today: "2026-11-25", hour: 21 })).toBeString();
  expect(log.claim(moment("last-call", "another"), { today: "2026-11-25", hour: 22 })).toBeUndefined();
  expect(log.isOpen({ today: "2026-11-26", hour: 8 })).toBeTrue();
}));

test("the gap crosses midnight", () => withLog((log) => {
  log.record("check-ins", { today: "2026-11-30", hour: 21 });
  expect(log.isOpen({ today: "2026-12-01", hour: 8 })).toBeTrue();
}));

test("an occasion is announced once, and a failed one can be tried again", () => withLog((log) => {
  const friday = { today: "2026-11-27", hour: 15 };
  const id = log.claim(moment("weekend"), friday)!;
  expect(log.get(id)).toMatchObject({ kind: "weekend", message: "m" });
  expect(log.claim(moment("weekend"), { today: "2026-11-27", hour: 19 })).toBeUndefined();
  log.release(id);
  expect(log.claim(moment("weekend"), { today: "2026-11-27", hour: 19 })).toBeString();
}));

test("unanswered check-ins are raised after 1, 3, then 7 days, and an answer starts over", () => withLog((log) => {
  expect(log.reminderDue([], "2026-11-25")).toBeFalse();
  // Cards from before alerts were turned on are raised at the first chance.
  expect(log.reminderDue(["a"], "2026-11-25")).toBeTrue();
  log.record("check-ins", { today: "2026-11-25", hour: 8 }, ["a", "b"]);
  const due = (day: string, open = ["a", "b"]) => log.reminderDue(open, day);
  const raise = (day: string, open = ["a", "b"]) => expect(log.claim(moment("waiting", `waiting:${day}`, open), { today: day, hour: 8 })).toBeString();
  expect([due("2026-11-25"), due("2026-11-26")]).toEqual([false, true]);
  raise("2026-11-26");
  expect([due("2026-11-28"), due("2026-11-29")]).toEqual([false, true]);
  raise("2026-11-29");
  expect([due("2026-12-05"), due("2026-12-06")]).toEqual([false, true]);
  raise("2026-12-06");
  expect([due("2026-12-12"), due("2026-12-13")]).toEqual([false, true]);
  // "a" was answered, so "b" is asked about again the next day.
  expect(due("2026-12-07", ["b"])).toBeTrue();
}));

test("the weekend moment is Friday afternoon, from the categories this household spends in", () => withLog((log) => {
  expect(kinds({ today: "2026-11-27", hour: 14 }, log)).toEqual([]);
  expect(kinds({ today: "2026-11-26", hour: 15 }, log)).toEqual([]);
  expect(momentsDue({ today: "2026-11-27", hour: 15 }, sources, log)).toMatchObject([{
    kind: "weekend", line: "Julius here. The weekend is coming. Come see what's left before it goes.",
    message: "The weekend is coming. Groceries is over by USD 23.45. What you trying to do with it?",
  }]);
  expect(kinds({ today: "2026-11-27", hour: 15 }, log, { budget: { ...register.budget!, transactions: [] } })).toEqual([]);
  expect(kinds({ today: "2026-12-04", hour: 15 }, log)).toEqual([]);
}));

test("the month has a start and an end, and a good month hears so", () => withLog((log) => {
  const at = (today: string, budget = register.budget!) => momentsDue({ today, hour: 9 }, { ...sources, budget: { ...budget, month: today.slice(0, 7) } }, log);
  expect(at("2026-12-01")).toMatchObject([{ kind: "month-start", message: expect.stringContaining("December is here.") }]);
  expect(at("2026-12-04")).toEqual([]);
  expect(at("2026-11-27")).toEqual([]);
  expect(at("2026-11-28")[0]!.message).toBe("3 days left in November. Groceries is over by USD 23.45. We got one plan. Where's that coming from?");
  expect(at("2026-11-30")[0]!.line).toBe("Julius here. Last day of the month. Come see how it ends.");
  expect(at("2028-02-27")[0]!.message).toStartWith("3 days left in February.");
  const good = { ...register.budget!, categories: register.budget!.categories.map((row) => ({ ...row, availableMinor: Math.abs(row.availableMinor) })) };
  expect(at("2026-11-29", good)[0]!.message).toBe("2 days left in November, and nothing is over. That's how you finish a month. Don't go celebrating with it.");
  // A budget for another month says nothing about this one.
  expect(kinds({ today: "2026-12-01", hour: 9 }, log)).toEqual([]);
}));

test("an unanswered renewal gets a last call the day before, with its cutoff", () => withLog((log) => {
  const notice = register.notices[0]!;
  const key = JSON.stringify(["owner", "s", notice.occurrenceId]);
  const open = [{ id: "card", key, text: "Movie Club renews." }];
  log.record("check-ins", { today: "2026-11-25", hour: 8 }, ["card"]);
  const at = (today: string, more: object = {}) => momentsDue({ today, hour: 8 }, { ...sources, notices: [notice], open, ...more }, log).filter(({ kind }) => kind === "last-call");
  expect(at("2026-11-27")).toEqual([]);
  expect(at("2026-11-28")).toMatchObject([{ line: "Julius here. Something renews tomorrow, and you haven't said a word.", url: "/", message: "Movie Club renews." }]);
  expect(at("2026-11-28", { open: [] })).toEqual([]);
  expect(at("2026-11-29")).toEqual([]);
  expect(at("2026-11-26", { notices: [{ ...notice, cancellationCutoffDate: "2026-11-27" }] })).toMatchObject([{ line: expect.stringContaining("last day to cancel") }]);
  // It was just announced, so a second alert the same day would only repeat it.
  log.record("check-ins", { today: "2026-11-28", hour: 8 }, ["card"]);
  expect(at("2026-11-28")).toEqual([]);
}));

test("no lock-screen line carries a figure, a payee, or a category", () => withLog((log) => {
  const notice = register.notices[0]!;
  const open = [{ id: "card", key: JSON.stringify(["owner", "s", notice.occurrenceId]), text: "Movie Club renews for $14.99." }];
  const lines = ["2026-11-27", "2026-11-28", "2026-11-30", "2026-12-01"].flatMap((today) =>
    momentsDue({ today, hour: 16 }, { ...sources, notices: [notice], open, budget: { ...register.budget!, month: today.slice(0, 7) } }, log)).map(({ line }) => line);
  expect(lines.length).toBeGreaterThan(4);
  for (const line of lines) {
    expect(line).toStartWith("Julius here. ");
    expect(line).not.toMatch(/Movie|Groceries|Dining|Books|USD|\$|\d\.\d/);
  }
}));

test("a month of silence stays polite", () => {
  const sent = previewOutreach({ ...sources, openOn: () => [{ id: "a", text: "t" }], announce: () => "new" }, "2026-11-25", 60);
  const perDay = new Map<string, number>();
  for (const { today } of sent) perDay.set(today, (perDay.get(today) ?? 0) + 1);
  expect(Math.max(...perDay.values())).toBeLessThanOrEqual(3);
  expect(sent.length).toBeLessThan(30);
  expect(new Set(sent.map(({ kind }) => kind))).toEqual(new Set(["check-ins", "waiting", "weekend", "month-end", "month-start"]));
  expect(sent.every(({ hour }) => hour >= 8 && hour <= 21)).toBeTrue();
});

async function phone(run: (context: {
  clock: Clock;
  wake(): Promise<any>;
  alerts(): { body: string; url: string; tag: string }[];
  page(path: string, cookie?: string): Promise<Response>;
  origin(): string;
  setRegister(change: (data: any) => void): Promise<void>;
  push: { status: number };
}) => Promise<void>, changes: Partial<Config> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "julius-outreach-"));
  const registerPath = join(directory, "accounts.json");
  await writeFile(registerPath, fixtureText);
  const clock = { today: "2026-11-25", hour: 9 };
  const push = { status: 201 };
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const sent: { body: string; url: string; tag: string }[] = [];
  const config = {
    ...readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite"), REGISTER_PATH: registerPath, WEB_PUSH_ENABLED: "true" }),
    today: () => clock.today, hour: () => clock.hour, pinned: false, ...changes,
  } as Config;
  const app = startServer(config, undefined, undefined, async (_url, init) => {
    if (push.status >= 400) return new Response("", { status: push.status });
    sent.push(JSON.parse(decryptWebPushPayload(Buffer.from(init.body as Uint8Array), ecdh.getPrivateKey(), auth).toString("utf8")));
    return new Response("", { status: push.status });
  });
  try {
    await fetch(`${app.origin}/push/subscribe`, {
      method: "POST", headers: { Origin: app.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: "https://push.example/phone", keys: { p256dh: ecdh.getPublicKey("base64url"), auth: auth.toString("base64url") } }),
    });
    await run({
      clock, push, alerts: () => sent, origin: () => app.origin,
      wake: async () => (await fetch(`${app.origin}/wake`, { method: "POST", headers: { "X-Wake-Token": config.wakeToken } })).json(),
      page: (path, cookie) => fetch(app.origin + path, { redirect: "manual", headers: cookie ? { Cookie: cookie } : {} }),
      setRegister: async (change) => {
        const data = JSON.parse(await Bun.file(registerPath).text());
        change(data);
        await writeFile(registerPath, JSON.stringify(data));
      },
    });
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
}

const buy = (id: string, date: string) => (data: any) => {
  data.budget.transactions.push({ id, date, payee: "Corner Market", outflowMinor: 100, categoryId: "dining" });
};

test("check-ins found at night or too soon wait, then go out as one alert", () => phone(async ({ clock, wake, alerts, setRegister }) => {
  clock.hour = 3;
  expect(await wake()).toEqual({ created: 5, reachout: "held" });
  expect(alerts()).toEqual([]);
  clock.hour = 8;
  expect(await wake()).toEqual({ created: 0, reachout: "sent" });
  expect(alerts()).toHaveLength(1);
  await setRegister(buy("one", "2026-11-25"));
  clock.hour = 9;
  expect(await wake()).toEqual({ created: 1, reachout: "held" });
  await setRegister(buy("two", "2026-11-25"));
  clock.hour = 10;
  expect(await wake()).toEqual({ created: 1, reachout: "held" });
  clock.hour = 11;
  expect(await wake()).toEqual({ created: 0, reachout: "sent" });
  expect(alerts()).toHaveLength(2);
  expect(alerts()[1]!.body).toContain("2 check-ins");
}));

test("an hourly schedule speaks for the right reasons and opens a chat the owner can answer", () => phone(async ({ clock, wake, alerts, page }) => {
  const spoken: string[] = [];
  for (const today of ["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28"]) {
    for (clock.today = today, clock.hour = 0; clock.hour < 24; clock.hour += 1) {
      const { reachout, outreach } = await wake();
      if (reachout === "sent" || outreach) spoken.push(`${today} ${clock.hour} ${outreach ?? "check-ins"}`);
    }
  }
  expect(spoken).toEqual([
    // On the 27th the bookstore purchase has gone three days without a category, which is a new check-in.
    "2026-11-25 8 check-ins", "2026-11-26 8 waiting", "2026-11-27 8 check-ins", "2026-11-27 15 weekend",
    "2026-11-28 8 last-call", "2026-11-28 11 month-end",
  ]);
  expect(alerts()).toHaveLength(6);

  const weekend = alerts()[3]!;
  expect(weekend.url).toMatch(/^\/chat\?from=[a-f\d-]{36}$/);
  const opened = await page(weekend.url);
  expect(opened.status).toBe(303);
  const cookie = opened.headers.get("Set-Cookie")!.split(";")[0]!;
  const thread = opened.headers.get("Location")!;
  expect(thread).toMatch(/^\/chat\?thread=[a-f\d-]{36}#end$/);
  const html = await (await page(thread.split("#")[0]!, cookie)).text();
  expect(html).toContain("The weekend is coming. Groceries is over by USD 23.45.");
  expect(html).toContain("<textarea");
  // The same browser returns to the same chat. Another browser gets its own copy.
  expect((await page(weekend.url, cookie)).headers.get("Location")).toBe(thread);
  expect((await page(weekend.url)).headers.get("Location")).not.toBe(thread);
  expect((await page("/chat?from=not-an-alert")).status).toBe(200);
}));

test("an alert the phone never got is tried on the next wake", () => phone(async ({ clock, wake, alerts, push }) => {
  await wake();
  Object.assign(clock, { today: "2026-11-26", hour: 8 });
  push.status = 500;
  expect(await wake()).toEqual({ created: 0 });
  push.status = 201;
  expect(await wake()).toEqual({ created: 0, outreach: "waiting" });
  expect(alerts()).toHaveLength(2);
}));

test("a pinned demo date alerts at once, since no better hour will come", () => phone(async ({ wake, alerts, setRegister, page }) => {
  expect(await wake()).toEqual({ created: 4, reachout: "sent" });
  await setRegister(buy("one", "2026-11-28"));
  expect(await wake()).toEqual({ created: 1, reachout: "sent" });
  expect(await wake()).toEqual({ created: 0, outreach: "month-end" });
  expect(await wake()).toEqual({ created: 0 });
  expect(alerts()).toHaveLength(3);
  expect(await (await page("/")).text()).toContain("Demo date: 2026-11-28. Remove AS_OF to follow the real calendar.");
}, { pinned: true, today: () => "2026-11-28", hour: () => 12 }));

test("with no phone subscribed Julius stays quiet and says when he last looked", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-outreach-"));
  const clock = { today: "2026-11-27", hour: 16 };
  const config = { ...readConfig({ PORT: "0", STATE_DB: join(directory, "inbox.sqlite"), WEB_PUSH_ENABLED: "true" }), today: () => clock.today, hour: () => clock.hour, pinned: false } as Config;
  const app = startServer(config);
  try {
    const wake = async () => (await fetch(`${app.origin}/wake`, { method: "POST", headers: { "X-Wake-Token": config.wakeToken } })).json();
    expect(await wake()).not.toHaveProperty("outreach");
    const page = async () => (await fetch(app.origin)).text();
    expect(await page()).toContain("Last check: today around 4 p.m.");
    clock.today = "2026-11-28";
    expect(await page()).toContain("Last check: yesterday around 4 p.m.");
    clock.today = "2026-11-29";
    expect(await page()).toContain("Last check was 2026-11-27. The schedule that wakes Julius may be off.");
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
