import { spokenMonth } from "@julius-money/core";
import type { Approval } from "./approvals";
import { needsCategory, type BudgetEntry, type CardNote, type InboxEntry } from "./inbox";
import { budgetLabels, escapeHtml } from "./page";
import { studioPage, type StudioOptions } from "./studio";

type Tone = "file" | "due" | "over" | "spent";

const tones: Record<BudgetEntry["kind"], Tone> = { uncategorized: "file", stale: "file", overbudget: "over", purchase: "spent" };
const quickPicks = 5;

const checkIcon = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`;
const talkIcon = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.9 8.9 0 0 1-3.9-.9L3 20.5l1.6-4.6A8.4 8.4 0 1 1 21 11.5z"/></svg>`;

function attribute(text: string): string {
  return escapeHtml(text).replaceAll('"', "&quot;");
}

const count = (number: number, one: string) => `${number} ${number === 1 ? one : `${one}s`}`;

const spokenAmount = String.raw`([A-Z]{3} |[A-Z]{0,3}\p{Sc})(\d[\d,]*(?:\.\d+)?)`;
const spokenDay = String.raw`([A-Z][a-z]{2} \d{1,2})\b`;
const stubShapes = [
  new RegExp(String.raw`^${spokenAmount} at [\s\S]+? (?:on|from) ${spokenDay}`, "u"),
  new RegExp(String.raw` is over by ${spokenAmount} for ([A-Z][a-z]+)\.`, "u"),
  new RegExp(String.raw` renews for ${spokenAmount} on ${spokenDay}`, "u"),
];

/** The amount and date a check-in states, for the ticket stub. A sentence in another shape gets no stub. */
export function stubOf(text: string): { currency: string; amount: string; when: string } | undefined {
  for (const shape of stubShapes) {
    const [, currency, amount, when] = text.match(shape) ?? [];
    if (currency && amount && when) return { currency: currency.trim(), amount, when };
  }
}

function stub(text: string): string {
  const found = stubOf(text);
  if (!found) return "";
  const [whole, cents] = found.amount.split(".");
  const symbol = /\p{Sc}$/u.test(found.currency) ? found.currency : "";
  return `<div class="stub" aria-hidden="true">${symbol ? "" : `<span class="stub-currency">${found.currency}</span>`}<span class="stub-sum"${whole!.length > 4 ? " data-long" : ""}>${symbol}${whole}${cents ? `<i>.${cents}</i>` : ""}</span><span class="stub-when">${found.when}</span></div>`;
}

function ticket(id: string, tone: Tone, label: string, text: string, content: string, index: number, extra = ""): string {
  const torn = stub(text);
  return `<li id="check-in-${id}" class="ticket${extra}" data-tone="${tone}"${torn ? "" : " data-plain"} style="--delay:${Math.min(index, 8) * 45}ms">
    ${torn}
    <div class="ticket-body">
      <h3>${label}</h3>
      <p class="receipt">${escapeHtml(text)}</p>
      ${content}
    </div>
  </li>`;
}

function chatButton(id: string): string {
  return `<form method="post" action="/chat/about/${id}"><button class="ghost" data-face="thinking" data-hint="Talk to me.">${talkIcon}Chat about this</button></form>`;
}

function replyForm(id: string, replyError: boolean, summary: string): string {
  return `<details class="reply"${replyError ? " open" : ""}><summary>${summary}</summary>
    <form class="budget-reply" method="post" action="/budget/${id}" data-toast="Answer saved">
      ${replyError ? '<p class="error" role="alert">Add a reason or category suggestion, or choose Acknowledge.</p>' : ""}
      <label>Reason <textarea name="rationale" rows="2" maxlength="1000"></textarea></label>
      <label>Category suggestion <input name="category" maxlength="120"></label>
      <div class="actions">
        <button name="action" value="answer">Save answer</button>
        <button class="secondary" name="action" value="acknowledge" data-toast="Acknowledged">Acknowledge</button>
      </div>
    </form>
  </details>`;
}

/** One charge waiting for a category: approve the suggestion, pick another from the budget, or talk it over. */
function renderTask(entry: BudgetEntry, note: CardNote | undefined, replyError: boolean, index: number): string {
  const { id, kind, text } = entry;
  const suggested = note?.suggested;
  const others = (note?.categories ?? []).filter((name) => name !== suggested);
  const quick = others.length > quickPicks + 1 ? others.slice(0, quickPicks) : others;
  const more = others.slice(quick.length);
  const sure = note?.confidence === null || note?.confidence === undefined ? undefined : Math.round(note.confidence * 100);
  const suggestion = suggested
    ? `<p class="suggestion"><span>Julius suggests <strong>${escapeHtml(suggested)}</strong>${sure === undefined ? "" : ` · ${sure}% sure`}</span>${
      sure === undefined ? "" : `<span class="meter" aria-hidden="true"><i style="--pct:${sure}%"></i></span>`}</p>`
    : others.length ? '<p class="suggestion" data-unsure>No category clearly fits. Pick one, or talk it over.</p>' : "";
  return ticket(id, "file", budgetLabels[kind], text, `${suggestion}
      <div class="actions">
        ${suggested ? `<form method="post" action="/budget/${id}" data-toast="${attribute(suggested)}"><input type="hidden" name="action" value="answer"><button class="approve" name="category" value="${attribute(suggested)}" data-face="pleased" data-hint="Good. File it.">${checkIcon}Approve ${escapeHtml(suggested)}</button></form>` : ""}
        ${chatButton(id)}
      </div>
      <div class="ticket-foot">${others.length ? `<form class="picks" method="post" action="/budget/${id}"><input type="hidden" name="action" value="answer">
        <span class="picks-label">${suggested ? "Or" : "File under"}</span>
        ${quick.map((name) => `<button class="chip" name="category" value="${attribute(name)}" data-toast="${attribute(name)}">${escapeHtml(name)}</button>`).join("")}
      </form>` : ""}
      ${more.length ? `<form class="picks picks-more" method="post" action="/budget/${id}"><input type="hidden" name="action" value="answer">
        <label>All categories <select name="category" required><option value="">Choose one</option>${
          more.map((name) => `<option value="${attribute(name)}">${escapeHtml(name)}</option>`).join("")}</select></label>
        <button class="secondary">Use this one</button>
      </form>` : ""}
      ${replyForm(id, replyError, "Write a reason instead")}</div>`, index, " task");
}

function renderOpen(entry: BudgetEntry, note: CardNote | undefined, replyError: boolean, index: number): string {
  if (needsCategory.has(entry.kind)) return renderTask(entry, note, replyError, index);
  const { id, kind, text } = entry;
  return ticket(id, tones[kind], budgetLabels[kind], text, `<div class="actions">
        <form method="post" action="/budget/${id}" data-toast="Acknowledged"><button name="action" value="acknowledge">Acknowledge</button></form>
        ${chatButton(id)}
        ${replyForm(id, replyError, "Write an answer")}
      </div>`, index);
}

function renderRenewal({ id, text }: InboxEntry, index: number): string {
  return ticket(id, "due", "Renewal", text, `<div class="actions">
        <form method="post" action="/keep/${id}" data-toast="Kept this month"><button data-face="skeptical" data-hint="Still using it?">Keep this month</button></form>
        ${chatButton(id)}
      </div>`, index);
}

function settledRow(id: string, stamp: string, text: string, label: string, notes: string): string {
  return `<li id="check-in-${id}" class="settled">
    <span class="stamp" aria-hidden="true">${stamp}</span>
    <div><p class="receipt">${escapeHtml(text)}</p><p class="reply-note"><span class="saved">${label}</span></p>${notes}</div>
  </li>`;
}

function renderSettled({ id, kind, text, status, action, rationale, category }: BudgetEntry): string {
  const asksCategory = needsCategory.has(kind);
  const label = action === "answer" ? "Answer saved"
    : action === "acknowledge" ? "Acknowledged"
    : status === "expired" ? "Expired" : "No longer flagged in the latest budget check";
  const stamp = action === "answer" ? (asksCategory && category ? "Approved" : "Answered")
    : action === "acknowledge" ? "Seen"
    : status === "expired" ? "Expired" : "Cleared";
  return settledRow(id, stamp, text, label, `
    ${rationale ? `<p class="reply-note">${escapeHtml(rationale)}</p>` : ""}
    ${category ? `<p class="reply-note"><strong>${asksCategory ? "Approved category" : "Suggested category"}</strong> · ${escapeHtml(category)}</p>` : ""}`);
}

export interface ApprovalList {
  pending: Approval[];
  recent: Approval[];
}

const approvalStamps: Partial<Record<Approval["status"], string>> = {
  approved: "Working", applied: "Done", denied: "Denied", refused: "Not done", expired: "Expired",
};

/** A change Julius wants to make. He wrote the question from the records, and only this answer lets it happen. */
function renderApproval({ id, text }: Approval, index: number): string {
  return `<li id="approval-${id}" class="ticket" data-plain style="--delay:${Math.min(index, 8) * 35}ms">
    <div class="ticket-body"><h3>Needs your approval</h3><p class="receipt">${escapeHtml(text)}</p>
      <form class="actions" method="post" action="/approvals/${id}">
        <button class="approve" name="decision" value="approve" data-toast="Approved" data-face="pleased">Approve</button>
        <button class="secondary" name="decision" value="deny" data-toast="Denied">Deny</button>
      </form>
    </div>
  </li>`;
}

interface Checked {
  last?: { today: string; hour: number };
  today: string;
  pinned?: boolean;
}

/** When the schedule last woke Julius. Two quiet days mean the schedule is probably off. */
function checkedLine({ last, today, pinned }: Checked): string {
  if (pinned) return `<p class="muted">Demo date: ${today}. Remove AS_OF to follow the real calendar.</p>`;
  if (!last) return '<p class="muted">No scheduled check yet. Julius looks when something wakes him.</p>';
  const time = `${last.hour % 12 || 12} ${last.hour < 12 ? "a.m." : "p.m."}`;
  const days = Math.round((Date.parse(today) - Date.parse(last.today)) / 86_400_000);
  if (days >= 2) return `<p class="error" role="alert">Last check was ${last.today}. The schedule that wakes Julius may be off.</p>`;
  return `<p class="muted">Last check: ${days > 0 ? "yesterday" : "today"} around ${time}</p>`;
}

export interface InboxOptions extends StudioOptions {
  /** Ranked categories by card ID. */
  notes?: ReadonlyMap<string, CardNote>;
  checked?: Checked;
  /** Present when the owner has turned changes on. */
  changes?: ApprovalList;
  activity?: boolean;
}

export function renderInbox(
  entries: InboxEntry[],
  budget: BudgetEntry[],
  replyErrorId?: string,
  options: InboxOptions = {},
): string {
  const open = budget.filter(({ status }) => status === "open");
  const due = entries.filter(({ keptAt }) => keptAt === null);
  const tasks = open.filter(({ kind }) => needsCategory.has(kind));
  const rest = open.filter(({ kind }) => !needsCategory.has(kind));
  const settled = [
    ...(options.changes?.recent ?? []).map(({ id, text, status, result }) =>
      settledRow(id, approvalStamps[status] ?? "Seen", result ?? text, "Change", "").replace(`id="check-in-${id}"`, `id="approval-${id}"`)),
    ...budget.filter(({ status }) => status !== "open").map(renderSettled),
    ...entries.filter(({ keptAt }) => keptAt !== null).map(({ id, text }) => settledRow(id, "Kept", text, "Kept this month", "")),
  ];
  const asked = options.changes?.pending ?? [];
  const pending = due.length + open.length + asked.length;
  const approved = budget.filter(({ kind, status, category }) => status === "resolved" && needsCategory.has(kind) && category).length;
  const show = (entry: BudgetEntry, index: number) => renderOpen(entry, options.notes?.get(entry.id), entry.id === replyErrorId, index);

  const parts = [
    { id: "changes", label: "Changes to approve", size: asked.length, body: () => `
      <p class="section-note">Julius asks first. Nothing here happens until you approve it.</p>
      <ul>${asked.map(renderApproval).join("")}</ul>` },
    { id: "categories", label: "Categories to approve", size: tasks.length, body: () => `
      <p class="section-note">${tasks.length === 1 ? "1 charge is" : `${tasks.length} charges are`} waiting${approved ? `, ${approved} done` : ""}. The categories come from your budget. ${options.changes ? "Approving one files it." : "Approving one saves it in this inbox."}</p>
      ${approved ? `<div class="progress" aria-hidden="true"><i style="--pct:${Math.round(approved / (approved + tasks.length) * 100)}%"></i></div>` : ""}
      <ul>${tasks.map(show).join("")}</ul>` },
    { id: "renewals", label: "Renewals", size: due.length, body: () => `<ul>${due.map(renderRenewal).join("")}</ul>` },
    { id: "budget", label: "Budget", size: rest.length, body: () => `
      <p class="section-note">${options.changes
        ? "Julius asks before he files a purchase or moves money."
        : "Answers and category suggestions stay in this inbox. Your budget and Box register are read-only here."}</p>
      <ul>${rest.map(show).join("")}</ul>` },
    { id: "settled", label: "Settled", size: settled.length, body: () => `<ul class="settled-list">${settled.join("")}</ul>` },
  ].filter(({ size }) => size > 0);

  const tally = pending === 0 ? "Nothing is waiting on you."
    : `${pending === 1 ? "1 check-in needs" : `${pending} check-ins need`} your answer. None of this gets cheaper sitting here.`;

  return studioPage({
    title: "Check-in inbox", heading: "Inbox", view: "inbox",
    mood: pending ? "skeptical" : "pleased",
    moodLabel: pending ? `${pending} waiting on you` : "Nothing waiting on you",
    options: { ...options, pending },
    styles: inboxStyles,
    script: "/inbox-ui.js",
    lower: parts.length ? `<nav class="threads" aria-label="On the desk">
      <p class="threads-label">On the desk</p>
      <div class="thread-list">
        ${parts.map(({ id, label, size }) => `<a class="desk-link" href="#${id}"><span>${label}</span><b>${size}</b></a>`).join("")}
      </div>
    </nav>` : "",
    content: `<header class="tally">
        ${options.ownerName ? `<p class="hello">Welcome, ${escapeHtml(options.ownerName)}.</p>` : ""}
        <p class="count">${tally}</p>
        ${options.demo ? `<p class="muted">A made-up ${spokenMonth(options.demo.date.slice(0, 7))}. Your answers stay in your own copy.</p>`
          : options.checked ? checkedLine(options.checked) : ""}
        ${options.activity ? '<p class="muted"><a href="/activity">What Julius has been doing</a></p>' : ""}
        ${parts.length > 1 ? `<nav class="jump" aria-label="Parts of the inbox">${parts.map(({ id, label, size }) => `<a class="chip" href="#${id}">${label} <b>${size}</b></a>`).join("")}</nav>` : ""}
      </header>
      ${parts.map(({ id, label, size, body }) => `<section id="${id}" class="lot" aria-label="${label}">
      <div class="lot-head"><h2>${label}</h2><span class="lot-count" aria-hidden="true">${size}</span></div>${body()}
    </section>`).join("")}
      ${entries.length || budget.length ? "" : '<p class="empty">No renewal check-ins yet. Upcoming charges will appear after the next check.</p>'}
      <div class="toast" role="status" data-toast-box hidden><span class="stamp" data-toast-stamp>Done</span><span><strong>Wrote it down.</strong> <span data-toast-text></span></span></div>`,
  });
}

const inboxStyles = `
    /* Ledger paper under the tickets */
    .desk { background-image: repeating-linear-gradient(transparent 0 35px, rgba(53, 84, 63, .055) 35px 36px); background-attachment: local; }
    .tally { display: grid; gap: .35rem; }
    .tally .hello { color: var(--copper); font: italic 500 1.12rem/1.3 var(--font-serif); }
    .tally .jump { margin-top: .65rem; }
    .tally .count { max-width: 24em; font: 500 clamp(1.5rem, 1.1rem + 1.5vw, 2.05rem)/1.16 var(--font-serif); color: var(--forest-deep); letter-spacing: -.012em; text-wrap: balance; }
    .jump { display: none; }
    .desk-link { display: flex !important; justify-content: space-between; gap: .6rem; }
    .desk-link b { color: rgba(244, 239, 227, .6); font-weight: 650; }
    .lot { scroll-margin-top: 1rem; }
    .lot-head { display: flex; align-items: center; gap: .6rem; }
    .lot-head::after { content: ""; flex: 1; height: 1px; background: var(--rule); }
    .lot-count { min-width: 1.6rem; padding: 0 .45rem; border-radius: 999px; background: var(--paper-deep); color: var(--muted); font-size: .8rem; font-weight: 700; line-height: 1.5rem; text-align: center; }
    .progress { height: 7px; margin: .2rem 0 .9rem; border-radius: 999px; background: var(--paper-deep); overflow: hidden; }
    .progress i { display: block; width: var(--pct); height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--forest), #4a7457); transform-origin: left; animation: barGrow .6s cubic-bezier(.22, 1, .36, 1) backwards; }

    /* Tickets: a stub you can scan, a perforation, and what Julius said */
    .desk li.ticket {
      --stub: 8.6rem; --edge: rgba(222, 215, 202, .95);
      position: relative; display: grid; grid-template-columns: var(--stub) minmax(0, 1fr); padding: 0; overflow: clip;
      animation: msgRise .42s cubic-bezier(.22, 1, .36, 1) backwards; animation-delay: var(--delay, 0ms);
      transition: box-shadow .2s ease, transform .2s cubic-bezier(.22, 1, .36, 1);
    }
    .desk li.ticket:hover { box-shadow: 0 12px 34px rgba(37, 37, 30, .09); transform: translateY(-2px); }
    .desk li.ticket[data-plain] { grid-template-columns: minmax(0, 1fr); }
    .desk li.ticket:not([data-plain])::before, .desk li.ticket:not([data-plain])::after {
      content: ""; position: absolute; left: calc(var(--stub) - .62rem); z-index: 1; width: 1.2rem; height: 1.2rem;
      border: 1px solid var(--edge); border-radius: 50%; background: var(--paper);
    }
    .desk li.ticket::before { top: -.68rem; }
    .desk li.ticket::after { bottom: -.68rem; }
    .stub {
      display: grid; align-content: center; justify-items: center; gap: .1rem; padding: 1.2rem .6rem; text-align: center;
      border-right: 2px dashed rgba(92, 91, 80, .28); background: #f2f7f1; color: var(--forest-deep);
    }
    .ticket[data-tone="due"] .stub { background: #f7f1e2; color: #5f4a1c; }
    .ticket[data-tone="over"] .stub { background: #fbefe5; color: #8b3c10; }
    .ticket[data-tone="spent"] .stub { background: #f3efe5; color: var(--ink); }
    .stub-currency, .stub-when { font-size: .7rem; font-weight: 700; letter-spacing: .09em; text-transform: uppercase; opacity: .72; }
    .stub-sum { font: 600 2rem/1.1 var(--font-serif); letter-spacing: -.02em; white-space: nowrap; }
    .stub-sum[data-long] { font-size: 1.5rem; }
    .stub-sum i { font-size: .58em; font-style: normal; letter-spacing: 0; }
    .ticket-body { min-width: 0; padding: 1.15rem 1.35rem 1.1rem; }
    .ticket h3 { color: var(--muted); font-size: .7rem; font-weight: 750; letter-spacing: .09em; text-transform: uppercase; }
    .ticket[data-tone="over"] h3 { color: #8b3c10; }
    .ticket .receipt { margin-top: .3rem; font-size: 1.04rem; line-height: 1.58; }
    .suggestion {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .4rem 1rem; margin-top: .9rem !important;
      padding: .6rem .9rem; border: 1px solid var(--sage-border); border-radius: .82rem; background: var(--sage); color: var(--sage-ink); font-size: .95rem;
    }
    .suggestion[data-unsure] { border-color: var(--rule); background: var(--paper); color: var(--muted); }
    .meter { flex: 0 1 8rem; height: 7px; border-radius: 999px; overflow: hidden; background: rgba(53, 84, 63, .16); }
    .meter i { display: block; width: var(--pct); height: 100%; border-radius: inherit; background: var(--forest); transform-origin: left; animation: barGrow .6s cubic-bezier(.22, 1, .36, 1) .25s backwards; }
    .ticket-foot { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1.1rem; margin-top: .8rem; }
    .picks { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem; }
    .picks-label { color: var(--muted); font-size: .86rem; font-weight: 600; }
    .picks-more { flex: 1 1 100%; align-items: end; }
    .picks-more label { flex: 1 1 12rem; }
    .reply[open] { flex: 1 1 100%; }
    .ticket-foot .reply:not([open]) { margin-left: auto; }
    .reply .budget-reply { margin-top: .3rem !important; }

    /* Settled: one line each, stamped */
    .desk ul.settled-list { gap: 0; border: 1px solid var(--rule); border-radius: 1.15rem; overflow: hidden; background: rgba(255, 253, 250, .72); }
    .desk li.settled { display: grid; grid-template-columns: 7.4rem minmax(0, 1fr); align-items: center; gap: 1rem; padding: .85rem 1.2rem; border: 0; border-radius: 0; background: none; box-shadow: none; }
    .desk li.settled + li.settled { border-top: 1px solid var(--rule); }
    .settled .receipt { color: var(--muted); font-size: .92rem; line-height: 1.5; }
    .settled .reply-note { margin-top: .1rem; font-size: .86rem; color: var(--ink); }
    .settled .saved { font-weight: 650; color: var(--forest); }
    .stamp {
      justify-self: center; padding: .2rem .55rem .14rem; border: 2px solid currentColor; border-radius: .35rem; outline: 1px solid currentColor; outline-offset: 2px;
      color: #a4532a; font: 700 .74rem/1.2 var(--font-serif); letter-spacing: .1em; text-transform: uppercase; transform: rotate(-7deg); opacity: .82; mix-blend-mode: multiply;
    }
    .settled:nth-child(even) .stamp { transform: rotate(4deg); }
    .settled:nth-child(3n) .stamp { transform: rotate(-2.5deg); }
    .desk li:target { border-color: var(--copper); box-shadow: 0 0 0 3px rgba(174, 92, 38, .2); }
    .desk li.settled:target { box-shadow: inset 4px 0 0 var(--copper); }

    .toast {
      position: sticky; bottom: 1.1rem; z-index: 5; justify-self: center; display: flex; align-items: center; gap: 1.1rem; max-width: 100%;
      padding: .75rem 1.35rem .75rem 1.1rem; border: 1px solid #d5ccb9; border-radius: 1.2rem; background: var(--surface); box-shadow: 0 16px 44px rgba(24, 34, 28, .22);
      animation: msgRise .34s cubic-bezier(.22, 1, .36, 1);
    }
    .toast .stamp { flex: none; animation: stampDown .42s cubic-bezier(.2, 1.3, .4, 1) .12s backwards; }
    @keyframes stampDown { from { opacity: 0; transform: rotate(-16deg) scale(2.4); } }

    @media (max-width: 860px) {
      .jump { display: flex; gap: .45rem; overflow-x: auto; margin-inline: -.75rem; padding: .1rem .75rem .3rem; scrollbar-width: none; }
      .jump .chip { flex: none; }
      .jump b { margin-left: .2rem; color: var(--muted); }
    }
    @media (max-width: 36rem) {
      .desk li.ticket { grid-template-columns: minmax(0, 1fr); }
      .stub { grid-template-columns: auto auto 1fr; align-items: baseline; align-content: start; justify-items: start; gap: .5rem; padding: .7rem 1.2rem .6rem; text-align: left; border-right: 0; border-bottom: 2px dashed rgba(92, 91, 80, .28); }
      .stub-sum { font-size: 1.7rem; }
      .stub-when { grid-column: 3; justify-self: end; }
      .desk li.ticket:not([data-plain])::before, .desk li.ticket:not([data-plain])::after { top: 2.62rem; bottom: auto; }
      .desk li.ticket::before { left: -.68rem !important; }
      .desk li.ticket::after { left: auto !important; right: -.68rem; }
      .ticket-body { padding: 1rem 1.1rem; }
      .desk li.settled { grid-template-columns: minmax(0, 1fr); gap: .6rem; }
      .settled .stamp { justify-self: start; }
    }
`;
