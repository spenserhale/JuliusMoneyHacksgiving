import type { Approval } from "./approvals";
import type { BudgetEntry, InboxEntry } from "./inbox";

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export const budgetLabels: Record<BudgetEntry["kind"], string> = {
  purchase: "Recent purchase",
  uncategorized: "Uncategorized purchase",
  stale: "Still uncategorized",
  overbudget: "Over budget",
};

function renderBudgetCard(entry: BudgetEntry, replyError: boolean): string {
  const { id, kind, text, status, action, rationale, category } = entry;
  const savedLabel = action === "answer" ? "Answer saved"
    : action === "acknowledge" ? "Acknowledged"
    : status === "expired" ? "Expired" : "No longer flagged in the latest budget check";

  const detail = status === "open" ? `
    <form class="budget-reply" method="post" action="/budget/${id}">
      ${replyError ? '<p class="error" role="alert">Add a reason or category suggestion, or choose Acknowledge.</p>' : ""}
      <label>Reason <textarea name="rationale" rows="2" maxlength="1000"></textarea></label>
      <label>Category suggestion <input name="category" maxlength="120"></label>
      <div class="actions">
        <button name="action" value="answer">Save answer</button>
        <button class="secondary" name="action" value="acknowledge">Acknowledge</button>
      </div>
    </form>` : `
    <span class="saved">${savedLabel}</span>
    ${rationale ? `<p class="reply-note">${escapeHtml(rationale)}</p>` : ""}
    ${category ? `<p class="reply-note"><strong>Suggested category</strong> · ${escapeHtml(category)}</p>` : ""}`;

  return `<li id="check-in-${id}">
    <h3>${budgetLabels[kind]}</h3>
    <p class="receipt">${escapeHtml(text)}</p>
    ${detail}
  </li>`;
}

const approvalLabels: Partial<Record<Approval["status"], string>> = {
  approved: "Approved, not finished yet",
  applied: "Done",
  denied: "Denied",
  refused: "Not done",
  expired: "Expired",
};

function renderApprovals({ pending, recent }: ApprovalList): string {
  if (!pending.length && !recent.length) return "";
  const waiting = pending.map(({ id, text }) => `<li id="approval-${id}">
    <h3>Needs your approval</h3>
    <p class="receipt">${escapeHtml(text)}</p>
    <form method="post" action="/approvals/${id}" class="actions">
      <button name="decision" value="approve">Approve</button>
      <button class="secondary" name="decision" value="deny">Deny</button>
    </form>
  </li>`).join("");
  const settled = recent.map(({ id, text, status, result }) => `<li id="approval-${id}">
    <p class="receipt">${escapeHtml(result ?? text)}</p>
    <span class="saved">${approvalLabels[status] ?? ""}</span>
  </li>`).join("");
  return `<section>
      <h2>Changes</h2>
      <p class="muted section-note">Julius asks first. Nothing here happens until you approve it.</p>
      <ul>${waiting}${settled}</ul>
    </section>`;
}

export interface ApprovalList {
  pending: Approval[];
  recent: Approval[];
}

export function renderInbox(
  entries: InboxEntry[],
  budget: BudgetEntry[],
  replyErrorId?: string,
  options?: { signedIn?: boolean; pushEnabled?: boolean; devReload?: boolean; changes?: ApprovalList; activity?: boolean },
): string {
  const pending = entries.filter(({ keptAt }) => keptAt === null).length
    + budget.filter(({ status }) => status === "open").length;
  const budgetCards = budget.map((entry) => renderBudgetCard(entry, entry.id === replyErrorId)).join("");
  const cards = entries.map(({ id, text, keptAt }) => `
    <li>
      <p>${escapeHtml(text)}</p>
      ${keptAt
        ? '<span class="saved">Kept this month</span>'
        : `<form method="post" action="/keep/${id}"><button>Keep this month</button></form>`}
    </li>`).join("");
  const signedIn = Boolean(options?.signedIn);
  const pushEnabled = Boolean(options?.pushEnabled);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#35543f">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Julius">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="apple-touch-icon" href="/icon.png">
  <title>Check-in inbox · Julius Money</title>
  <style>
    :root {
      color-scheme: light;
      --canvas: #f5f1e8; --paper: #fffcf5; --pine: #102d28;
      --ink: #112a26; --copper: #ad633c; --rust: #884722; --sage: #dfe8df;
      --sans: "Avenir Next", Avenir, system-ui, sans-serif;
      --radius-control: .75rem; --radius-card: 1.25rem;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; color: var(--ink); background: var(--canvas);
      font: 1rem/1.6 var(--sans);
      font-variant-numeric: lining-nums tabular-nums;
    }
    main { width: min(100% - 2rem, 40rem); margin: clamp(2.5rem, 10vw, 6rem) auto; }
    header {
      border: 2px solid var(--pine); border-radius: var(--radius-card);
      padding: clamp(1rem, 4vw, 1.5rem); margin-bottom: 2rem;
      background: var(--paper); box-shadow: 4px 4px 0 var(--pine);
    }
    .brand { color: var(--rust); font-size: 1rem; font-weight: 800; }
    h1 { margin: .35rem 0; font: 850 clamp(2.25rem, 8vw, 3.5rem)/1.1 var(--sans); letter-spacing: -.04em; }
    p { margin: 0; overflow-wrap: anywhere; }
    .receipt { white-space: pre-line; }
    section + section { margin-top: 2rem; }
    h2 { margin: 0 0 .65rem; font: 800 1.6rem/1.2 var(--sans); letter-spacing: -.025em; }
    h3 { margin: 0 0 .25rem; font-size: .95rem; color: var(--pine); }
    .section-note { margin: 0 0 .85rem; }
    .budget-reply { display: grid; gap: .6rem; }
    label { font-size: .9rem; font-weight: 650; }
    input, textarea {
      display: block; width: 100%; min-height: 44px; padding: .45rem .6rem;
      background: var(--paper); border: 2px solid var(--pine); border-radius: var(--radius-control);
      color: inherit; font: inherit; font-weight: 400;
    }
    textarea { resize: vertical; }
    .actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .25rem; }
    .secondary { background: transparent; color: var(--pine); box-shadow: none; }
    .secondary:hover { background: var(--sage); }
    .reply-note { white-space: pre-wrap; }
    .error { color: #922d14; font-weight: 650; }
    .muted { color: #4d625b; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: .9rem; }
    li, .empty {
      background: var(--paper); padding: clamp(1rem, 4vw, 1.4rem);
      border: 2px solid var(--pine); border-radius: var(--radius-card);
    }
    li { box-shadow: 3px 3px 0 var(--pine); }
    li:target { outline: 3px solid var(--rust); outline-offset: 4px; }
    form, .saved { margin-top: 1rem; }
    button {
      color: var(--canvas); background: var(--pine); border: 2px solid var(--pine); border-radius: var(--radius-control);
      padding: .6rem 1rem; min-height: 44px; font: inherit; font-weight: 650; cursor: pointer;
      box-shadow: 2px 2px 0 var(--copper);
      transition: transform 120ms ease, box-shadow 120ms ease, background-color 120ms ease;
    }
    button:hover { background: #264b41; }
    button:active { transform: translate(1px, 1px); box-shadow: 1px 1px 0 var(--copper); }
    :focus-visible { outline: 3px solid var(--rust); outline-offset: 4px; }
    .saved {
      display: inline-block; color: var(--pine); background: var(--sage);
      border: 1px solid var(--pine); border-radius: var(--radius-control);
      padding: .25rem .65rem; font-weight: 650;
    }
    @media (prefers-reduced-motion: reduce) {
      button { transition: none; }
      button:active { transform: none; }
    }
    a { color: var(--pine); font-weight: 650; }
    nav { margin-top: .8rem; display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
    .logout { margin: 0; }
    .link-btn {
      background: transparent; border: 0; box-shadow: none; color: #4d625b; padding: .2rem 0; min-height: auto;
      font-weight: 650; text-decoration: underline;
    }
    .link-btn:hover { background: transparent; color: var(--ink); }
    .push-bar {
      margin-top: 1rem; padding: .85rem 1rem; display: flex; align-items: center;
      justify-content: space-between; gap: .75rem; flex-wrap: wrap;
      background: var(--canvas); border: 1px solid var(--pine); border-radius: var(--radius-control);
    }
    .push-status { font-size: .92rem; color: #4d625b; }
    .push-status[data-error="true"] { color: #922d14; font-weight: 650; }
    .push-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
    .push-actions button { min-height: 38px; padding: .4rem .8rem; font-size: .9rem; }
    [hidden] { display: none !important; }
  </style>
</head>
<body>
  <main>
    <header>
      <p class="brand">Julius Money</p>
      <h1>Check-in inbox</h1>
      <p class="muted">${pending === 1 ? "1 check-in needs your answer" : `${pending} check-ins need your answer`}. None of this gets cheaper sitting here.</p>
      <nav>
        <a href="/chat">Chat</a>
        ${options?.activity ? '<a href="/activity">Activity</a>' : ""}
        ${signedIn ? '<form class="logout" method="post" action="/logout"><button class="link-btn" type="submit">Sign out</button></form>' : ""}
      </nav>
      ${pushEnabled ? `<div class="push-bar" data-push-controls>
        <p class="push-status" data-push-status>Checking push alert status…</p>
        <div class="push-actions">
          <button type="button" data-push-enable hidden>Enable push alerts</button>
          <button type="button" class="secondary" data-push-test hidden>Test alert</button>
          <button type="button" class="secondary" data-push-disable hidden>Turn off</button>
        </div>
      </div>` : ""}
    </header>
    ${options?.changes ? renderApprovals(options.changes) : ""}
    <section>
      <h2>Renewals</h2>
      ${entries.length
        ? `<ul>${cards}</ul>`
        : '<p class="empty">No renewal check-ins yet. Upcoming charges will appear after the next check.</p>'}
    </section>
    ${budgetCards ? `<section>
      <h2>Budget</h2>
      <p class="muted section-note">${options?.changes
        ? "Julius asks before he files a purchase or moves money."
        : "Answers and category suggestions stay in this inbox. Your budget and Box register are read-only here."}</p>
      <ul>${budgetCards}</ul>
    </section>` : ""}
  </main>
  ${pushEnabled ? '<script src="/push-client.js" defer></script>' : ""}
  ${options?.devReload ? '<script src="/dev-reload.js" defer></script>' : ""}
</body>
</html>`;
}
