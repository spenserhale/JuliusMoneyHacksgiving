import { Database } from "bun:sqlite";
import { selectDueRenewalCheckIns, type BudgetSnapshot, type RenewalNotice } from "@julius-money/core";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { formatMoney } from "./assistant";

/** The owner's local day and hour. */
export interface Clock {
  today: string;
  hour: number;
  /** A demo date that never moves. Waiting for a better hour would be waiting forever. */
  pinned?: boolean;
}

export type MomentKind = "last-call" | "month-start" | "month-end" | "weekend" | "waiting";

/** A reason for Julius to speak first. */
export interface Moment {
  kind: MomentKind;
  /** Names the one occasion, so it is never announced twice. */
  key: string;
  /** The lock-screen line. It names no payee, category, or amount. */
  line: string;
  /** What Julius says once the owner opens it, with the figures. */
  message: string;
  /** Where the owner can act. Without it, the message opens as a chat. */
  url?: string;
  cards: string[];
}

export interface OutreachEntry {
  id: string;
  kind: MomentKind | "check-ins" | "catch-up";
  day: string;
  hour: number;
  message: string;
  cards: string[];
}

/**
 * When Julius may speak first. The month and weekend moments come rarely, so they get one more alert in a day.
 * A last call may pass the gap and the daily limit, but not the night.
 */
export const manners = { firstHour: 8, lastHour: 21, gapHours: 3, perDay: 2, perDayWithOccasion: 3 };
/** Days between reminders about the same unanswered check-ins. The last one repeats. */
const reminderDays = [1, 3, 7];
const maxCategories = 3;

const dayMs = 86_400_000;
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / dayMs;
const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });

function nameOfMonth(day: string): string {
  return monthName.format(new Date(`${day.slice(0, 7)}-01T00:00:00Z`));
}

/** Days left in the month, counting today. */
function daysLeft(day: string): number {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month, 0)).getUTCDate() - date + 1;
}

export function isAwake({ hour }: Clock): boolean {
  return hour >= manners.firstHour && hour <= manners.lastHour;
}

/** What Julius has already said first, and when he was last woken. */
export class OutreachLog {
  private readonly db: Database;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path, { strict: true });
    this.db.run("PRAGMA busy_timeout = 5000");
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA synchronous = FULL");
    this.db.run(`
      CREATE TABLE IF NOT EXISTS outreach (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        key TEXT NOT NULL UNIQUE,
        day TEXT NOT NULL,
        hour INTEGER NOT NULL,
        message TEXT NOT NULL,
        cards TEXT NOT NULL
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS heartbeat (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        day TEXT NOT NULL,
        hour INTEGER NOT NULL
      )
    `);
  }

  beat({ today, hour }: Clock): void {
    this.db.query(`
      INSERT INTO heartbeat (id, day, hour) VALUES (1, ?, ?)
      ON CONFLICT (id) DO UPDATE SET day = excluded.day, hour = excluded.hour
    `).run(today, hour);
  }

  lastBeat(): Clock | undefined {
    return this.db.query<Clock, []>("SELECT day AS today, hour FROM heartbeat").get() ?? undefined;
  }

  /** True when it is daytime, the last word was a while ago, and today has room for another. */
  isOpen(clock: Clock, occasion = false): boolean {
    if (!isAwake(clock)) return false;
    if (clock.pinned) return true;
    // Alerts sent in one wake share a notification, so they count once.
    const alerts = new Set(this.entries("WHERE day = ?", clock.today).map(({ hour }) => hour)).size;
    if (alerts >= (occasion ? manners.perDayWithOccasion : manners.perDay)) return false;
    const last = this.entries("")[0];
    return !last || (dayNumber(clock.today) - dayNumber(last.day)) * 24 + clock.hour - last.hour >= manners.gapHours;
  }

  /** Records a moment before it is sent, so two wakes cannot both send it. */
  claim(moment: Moment, clock: Clock): string | undefined {
    return this.db.transaction(() => {
      const allowed = moment.kind === "last-call" ? isAwake(clock) : this.isOpen(clock, moment.kind !== "waiting");
      if (!allowed) return undefined;
      return this.insert(moment.kind, moment.key, clock, moment.message, moment.cards);
    }).immediate();
  }

  /** Records an alert that another part of Julius sent, so it counts toward the gap and the limit. */
  record(kind: "check-ins" | "catch-up", clock: Clock, cards: readonly string[] = []): void {
    this.insert(kind, `${kind}:${randomUUID()}`, clock, "", cards);
  }

  release(id: string): void {
    this.db.query("DELETE FROM outreach WHERE id = ?").run(id);
  }

  has(key: string): boolean {
    return this.db.query("SELECT 1 FROM outreach WHERE key = ?").get(key) !== null;
  }

  get(id: string): OutreachEntry | undefined {
    return this.entries("WHERE id = ?", id)[0];
  }

  /** True when an alert today already covered this check-in. */
  announcedOn(day: string, cardId: string): boolean {
    return this.entries("WHERE day = ?", day).some(({ cards }) => cards.includes(cardId));
  }

  /** Days until unanswered check-ins may be raised again. Any answer starts the sequence over. */
  reminderDue(open: readonly string[], today: string): boolean {
    if (!open.length) return false;
    const raised = this.entries("WHERE kind IN ('check-ins', 'waiting')");
    if (!raised.length) return true;
    let silent = 0;
    for (const { kind, cards } of raised) {
      if (!cards.length || !cards.every((id) => open.includes(id))) break;
      if (kind === "waiting") silent += 1;
    }
    return dayNumber(today) - dayNumber(raised[0]!.day) >= reminderDays[Math.min(silent, reminderDays.length - 1)]!;
  }

  close(): void {
    this.db.close();
  }

  private insert(kind: OutreachEntry["kind"], key: string, { today, hour }: Clock, message: string, cards: readonly string[]): string | undefined {
    const id = randomUUID();
    const { changes } = this.db.query(`
      INSERT INTO outreach (id, kind, key, day, hour, message, cards) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (key) DO NOTHING
    `).run(id, kind, key, today, hour, message, JSON.stringify(cards));
    return changes ? id : undefined;
  }

  private entries(where: string, ...values: string[]): OutreachEntry[] {
    return this.db.query<Omit<OutreachEntry, "cards"> & { cards: string }, string[]>(
      `SELECT id, kind, day, hour, message, cards FROM outreach ${where} ORDER BY rowid DESC`,
    ).all(...values).map((row) => ({ ...row, cards: JSON.parse(row.cards) as string[] }));
  }
}

export interface MomentSources {
  notices: readonly RenewalNotice[];
  budget?: BudgetSnapshot;
  /** Every unanswered check-in. `key` is present for a renewal. */
  open: readonly { id: string; text: string; key?: string }[];
  personId: string;
  sourceId: string;
}

function standing(budget: BudgetSnapshot, name: string, availableMinor: number): string {
  return `${name} ${availableMinor < 0 ? "is over by" : "has"} ${formatMoney(budget.currency, availableMinor)}${availableMinor < 0 ? "" : " left"}.`;
}

/** The categories this household actually spends from, biggest first. */
function busiest(budget: BudgetSnapshot, today: string): string[] {
  const spent = new Map<string, number>();
  for (const { categoryId, outflowMinor, date } of budget.transactions) {
    if (categoryId && outflowMinor > 0 && date <= today) spent.set(categoryId, (spent.get(categoryId) ?? 0) + outflowMinor);
  }
  return budget.categories
    .filter(({ id }) => spent.has(id))
    .sort((left, right) => spent.get(right.id)! - spent.get(left.id)! || left.id.localeCompare(right.id))
    .slice(0, maxCategories)
    .map(({ name, availableMinor }) => standing(budget, name, availableMinor));
}

/** Every reason to speak first right now, most urgent first. Nothing here sends anything. */
export function momentsDue({ today, hour }: Clock, { notices, budget: snapshot, open, personId, sourceId }: MomentSources, log: OutreachLog): Moment[] {
  const due: Moment[] = [];
  const month = today.slice(0, 7);
  const budget = snapshot?.month === month ? snapshot : undefined;

  for (const { key, notice, deadlineDate } of selectDueRenewalCheckIns(notices, { personId, sourceId, today, windowDays: 1 })) {
    const card = open.find((item) => item.key === key);
    // An answered renewal is settled, and one raised for the first time today was just announced.
    if (!card || log.announcedOn(today, card.id)) continue;
    const canceling = deadlineDate < notice.renewalDate;
    due.push({
      kind: "last-call", key: `last-call:${key}`, url: "/", cards: [card.id],
      line: canceling
        ? "Julius here. Tomorrow is the last day to cancel something, and you haven't said a word."
        : "Julius here. Something renews tomorrow, and you haven't said a word.",
      message: card.text,
    });
  }

  const left = daysLeft(today);
  if (budget && Number(today.slice(8)) <= 3) {
    const name = nameOfMonth(today);
    due.push({
      kind: "month-start", key: `month-start:${month}`, cards: [],
      line: "Julius here. New month. What's coming that I don't know about?",
      message: `${name} is here. What's coming this month that is not a regular bill? A birthday, new tires, a school trip. Tell me now, while there is still money to move.`,
    });
  }
  if (budget && left <= 3) {
    const name = nameOfMonth(today);
    const over = budget.categories.filter(({ availableMinor }) => availableMinor < 0)
      .sort((a, b) => a.availableMinor - b.availableMinor || a.id.localeCompare(b.id));
    const remaining = left === 1 ? `Last day of ${name}` : `${left} days left in ${name}`;
    due.push({
      kind: "month-end", key: `month-end:${month}`, cards: [],
      line: left === 1
        ? "Julius here. Last day of the month. Come see how it ends."
        : `Julius here. ${left} days left in the month. Come see how it ends.`,
      message: over.length
        ? `${remaining}. ${over.slice(0, maxCategories).map(({ name: category, availableMinor }) => standing(budget, category, availableMinor)).join(" ")} We got one plan. Where's that coming from?`
        : `${remaining}, and nothing is over. That's how you finish a month. Don't go celebrating with it.`,
    });
  }
  // Friday afternoon, while the weekend can still be planned.
  if (budget && new Date(`${today}T00:00:00Z`).getUTCDay() === 5 && hour >= 15) {
    const lines = busiest(budget, today);
    if (lines.length) {
      due.push({
        kind: "weekend", key: `weekend:${today}`, cards: [],
        line: "Julius here. The weekend is coming. Come see what's left before it goes.",
        message: `The weekend is coming. ${lines.join(" ")} What you trying to do with it?`,
      });
    }
  }
  if (log.reminderDue(open.map(({ id }) => id), today)) {
    due.push({
      kind: "waiting", key: `waiting:${today}`, url: "/", cards: open.map(({ id }) => id),
      line: open.length === 1
        ? "Julius here. I'm still waiting on 1 answer, and it does not get cheaper sitting here."
        : `Julius here. I'm still waiting on ${open.length} answers, and none of this gets cheaper sitting here.`,
      message: open[0]!.text,
    });
  }
  return due.filter(({ key }) => !log.has(key));
}

export interface Preview {
  today: string;
  hour: number;
  kind: OutreachEntry["kind"];
  line: string;
}

/**
 * What Julius would send over the coming days if nobody answered and nothing new was bought.
 * It runs the real rules on a scratch log, one wake an hour.
 */
export function previewOutreach(
  { openOn, announce, ...sources }: Omit<MomentSources, "open"> & {
    /** The check-ins the register would have open on a day. */
    openOn(day: string): MomentSources["open"];
    announce(count: number): string;
  },
  start: string, days: number,
): Preview[] {
  const log = new OutreachLog(":memory:");
  const sent: Preview[] = [];
  const announced = new Set<string>();
  try {
    for (let offset = 0; offset < days; offset += 1) {
      const today = new Date((dayNumber(start) + offset) * dayMs).toISOString().slice(0, 10);
      const month = today.slice(0, 7);
      // A file can hold one month. The preview carries its balances forward so the later moments still show.
      const budget = sources.budget && sources.budget.month !== month
        ? { ...sources.budget, month, transactions: sources.budget.transactions.map((row) => ({ ...row, date: `${month}-01` })) }
        : sources.budget;
      const open = openOn(today);
      for (let hour = 0; hour < 24; hour += 1) {
        const clock = { today, hour };
        const fresh = open.filter(({ id }) => !announced.has(id)).map(({ id }) => id);
        if (fresh.length && log.isOpen(clock)) {
          log.record("check-ins", clock, fresh);
          for (const id of fresh) announced.add(id);
          sent.push({ ...clock, kind: "check-ins", line: announce(fresh.length) });
          continue;
        }
        const moment = momentsDue(clock, { ...sources, budget, open }, log).find((item) => log.claim(item, clock));
        if (moment) sent.push({ ...clock, kind: moment.kind, line: moment.line });
      }
    }
  } finally {
    log.close();
  }
  return sent;
}
