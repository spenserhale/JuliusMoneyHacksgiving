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
    <p>${escapeHtml(text)}</p>
    ${detail}
  </li>`;
}

export function renderInbox(
  entries: InboxEntry[],
  budget: BudgetEntry[],
  replyErrorId?: string,
  options?: { signedIn?: boolean; pushEnabled?: boolean; devReload?: boolean },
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
    * { box-sizing: border-box; }
    body {
      margin: 0; color: #25251e; background: #f6f2e9;
      font: 1rem/1.6 system-ui, sans-serif;
    }
    main { width: min(100% - 2rem, 40rem); margin: clamp(2.5rem, 10vw, 6rem) auto; }
    header { border-top: 3px solid #35543f; padding-top: 1.2rem; margin-bottom: 1.8rem; }
    .brand { color: #35543f; font-size: .95rem; font-weight: 700; }
    h1 { margin: .35rem 0; font: 500 clamp(2.25rem, 8vw, 3.5rem)/1.1 Georgia, serif; }
    p { margin: 0; overflow-wrap: anywhere; }
    section + section { margin-top: 2rem; }
    h2 { margin: 0 0 .65rem; font: 500 1.6rem/1.15 Georgia, serif; }
    h3 { margin: 0 0 .25rem; font-size: .95rem; color: #35543f; }
    .section-note { margin: 0 0 .85rem; }
    .budget-reply { display: grid; gap: .6rem; }
    label { font-size: .9rem; font-weight: 650; }
    input, textarea {
      display: block; width: 100%; min-height: 44px; padding: .45rem .6rem;
      background: #fff; border: 1px solid #82796a; border-radius: .35rem;
      color: inherit; font: inherit; font-weight: 400;
    }
    textarea { resize: vertical; }
    .actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .25rem; }
    .secondary { background: transparent; color: #35543f; box-shadow: inset 0 0 0 1px #35543f; }
    .secondary:hover { background: #edf2eb; }
    .reply-note { white-space: pre-wrap; }
    .error { color: #922d14; font-weight: 650; }
    .muted { color: #5c5b50; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: .9rem; }
    li, .empty { background: #fffdfa; padding: 1.4rem; border: 1px solid #ded7ca; border-radius: .75rem; }
    form, .saved { margin-top: 1rem; }
    button {
      color: white; background: #35543f; border: 0; border-radius: .4rem;
      padding: .6rem 1rem; min-height: 44px; font: inherit; font-weight: 650; cursor: pointer;
    }
    button:hover { background: #263f2e; }
    button:focus-visible { outline: 3px solid #ae5c26; outline-offset: 3px; }
    .saved { display: inline-block; color: #35543f; font-weight: 650; }
    a { color: #35543f; font-weight: 650; }
    nav { margin-top: .8rem; display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
    .logout { margin: 0; }
    .link-btn {
      background: transparent; color: #5c5b50; padding: .2rem 0; min-height: auto;
      font-weight: 650; text-decoration: underline;
    }
    .link-btn:hover { background: transparent; color: #25251e; }
    .push-bar {
      margin-top: 1rem; padding: .85rem 1rem; display: flex; align-items: center;
      justify-content: space-between; gap: .75rem; flex-wrap: wrap;
      background: #fffdfa; border: 1px solid #ded7ca; border-radius: .75rem;
    }
    .push-status { font-size: .92rem; color: #5c5b50; }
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
    <section>
      <h2>Renewals</h2>
      ${entries.length
        ? `<ul>${cards}</ul>`
        : '<p class="empty">No renewal check-ins yet. Upcoming charges will appear after the next check.</p>'}
    </section>
    ${budgetCards ? `<section>
      <h2>Budget</h2>
      <p class="muted section-note">Answers and category suggestions stay in this inbox. Your budget and Box register are read-only here.</p>
      <ul>${budgetCards}</ul>
    </section>` : ""}
  </main>
  ${pushEnabled ? '<script src="/push-client.js" defer></script>' : ""}
  ${options?.devReload ? '<script src="/dev-reload.js" defer></script>' : ""}
</body>
</html>`;
}
