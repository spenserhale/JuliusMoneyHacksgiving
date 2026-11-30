import type { BudgetEntry, InboxEntry } from "./inbox";
import { inboxStyles, pageHead, pushControls } from "./page-parts";

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export const docsUrl = "https://docs.julius.money/";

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

export function renderInbox(
  entries: InboxEntry[],
  budget: BudgetEntry[],
  replyErrorId?: string,
  options?: { signedIn?: boolean; pushEnabled?: boolean; devReload?: boolean; catchUp?: boolean },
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
${pageHead}  <title>Check-in inbox · Julius Money</title>
  <style>
${inboxStyles}  </style>
</head>
<body>
  <main>
    <header>
      <p class="brand">Julius Money</p>
      <h1>Check-in inbox</h1>
      <p class="muted">${pending === 1 ? "1 check-in needs your answer" : `${pending} check-ins need your answer`}. None of this gets cheaper sitting here.</p>
      <nav>${options?.catchUp ? '<a href="/catch-up">Catch up on YNAB</a>' : ""}
        <a href="/chat">Chat</a>
        <a href="${docsUrl}" target="_blank" rel="noreferrer">Docs</a>
        ${signedIn ? '<form class="logout" method="post" action="/logout"><button class="link-btn" type="submit">Sign out</button></form>' : ""}
      </nav>
      ${pushEnabled ? pushControls : ""}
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
