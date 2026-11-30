import type { budgetCheckIns, BudgetSnapshot } from "@julius-money/core";
import { budgetLabels, escapeHtml } from "../page";

type Renewal = { key: string; text: string };
type BudgetPrompt = ReturnType<typeof budgetCheckIns>[number];
type Categories = BudgetSnapshot["categories"];

function attribute(value: string): string {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

function renderCard(key: string, label: string, text: string, actions: string): string {
  return `<li class="card" data-card="${attribute(key)}">
    <h3>${label}</h3>
    <p>${escapeHtml(text)}</p>
    <div class="answer-actions" hidden>${actions}</div>
    <p class="answer-result" tabindex="-1" hidden></p>
  </li>`;
}

export function renderPublicDemo(
  sampleDate: string,
  renewals: Renewal[],
  budget: BudgetPrompt[],
  categories: Categories,
): string {
  const canonical = "https://hacksgiving.julius.money/";
  const description = "Try Julius Money’s renewal and budget check-ins with a fictional household.";
  const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" })
    .format(new Date(`${sampleDate}T00:00:00Z`));
  const options = categories.map(({ id, name }) =>
    `<option value="${attribute(id)}">${escapeHtml(name)}</option>`).join("");
  const categoryAction = `<label class="category">Category suggestion
    <select><option value="">Choose a category</option>${options}</select>
  </label>
  <button type="button" data-answer="category" disabled>Save category</button>`;
  const budgetCards = budget.map(({ key, kind, text }) => renderCard(key, budgetLabels[kind], text, `
    ${kind === "uncategorized" || kind === "stale" ? categoryAction : ""}
    <button type="button" class="quiet" data-answer="acknowledge">Acknowledge</button>
  `)).join("");
  const renewalCards = renewals.map(({ key, text }) => renderCard(key, "Upcoming renewal", text,
    '<button type="button" data-answer="keep">Keep this month</button>')).join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'">
  <meta name="referrer" content="no-referrer">
  <meta name="description" content="${description}">
  <meta property="og:title" content="Julius Money · Hacksgiving demo">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <title>Julius Money · Hacksgiving demo</title>
  <link rel="canonical" href="${canonical}">
  <link rel="icon" href="./favicon.png" type="image/png">
  <link rel="stylesheet" href="./demo.css">
  <script src="./demo.js" type="module"></script>
</head>
<body>
  <header class="masthead">
    <nav class="wrap" aria-label="Julius Money">
      <a class="brand" href="https://julius.money/">Julius Money</a>
      <a href="https://docs.julius.money/">Documentation</a>
    </nav>
  </header>
  <main class="wrap">
    <header class="intro">
      <div>
        <p class="kicker">Hacksgiving demo</p>
        <h1>Check-in inbox</h1>
        <p class="lede">Try Julius’s renewal and budget check-ins for a fictional household. Your answers stay in this browser.</p>
      </div>
      <img src="./julius.png" alt="" width="256" height="256">
    </header>
    <div class="inbox-toolbar">
      <p class="sample-date">Sample register · <time datetime="${sampleDate}">${date}</time></p>
      <p id="demo-progress" role="status">${renewals.length + budget.length} check-ins to review</p>
      <button type="button" class="quiet" id="demo-reset" hidden>Reset demo</button>
    </div>
    <noscript><p>Enable JavaScript to answer the sample check-ins.</p></noscript>
    <div class="inbox">
      <section aria-labelledby="renewal-heading">
        <h2 id="renewal-heading">Renewals</h2>
        <ul>${renewalCards}</ul>
      </section>
      <section aria-labelledby="budget-heading">
        <h2 id="budget-heading">Budget</h2>
        <ul>${budgetCards}</ul>
      </section>
    </div>
  </main>
</body>
</html>`;
}
