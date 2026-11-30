import type { budgetCheckIns, BudgetSnapshot } from "@julius-money/core";
import { demoName } from "../demo-person";
import { budgetLabels, docsUrl, escapeHtml } from "../page";
import { pagePolicy } from "./policy";

const footer = `<footer class="landing-footer wrap"><a class="brand" href="https://julius.money/">Julius Money</a><a href="${docsUrl}">Documentation <span aria-hidden="true">↗</span></a></footer>`;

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

export interface WebDemoState {
  mode: "local" | "hosted" | "fixture";
  chatAvailable: boolean;
  question?: string;
  answer?: string;
  error?: string;
}

/** Password page shown before the register, chat, or reset controls. */
export function renderWebGate(error?: string, chatAvailable = true): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${pagePolicy("'self'")}">
  <meta name="referrer" content="same-origin">
  <meta name="robots" content="noindex">
  <title>Open the demo · Julius Money</title>
  <link rel="icon" href="/favicon.png" type="image/png">
  <link rel="stylesheet" href="/demo.css">
</head>
<body>
  <header class="masthead">
    <nav class="wrap" aria-label="Julius Money">
      <a class="brand" href="/">Julius Money</a>
      <a href="/">Back to the walkthrough</a>
    </nav>
  </header>
  <main class="wrap">
    <header class="intro">
      <div>
        <p class="kicker">Web demo</p>
        <h1>Welcome, ${demoName}.</h1>
        <p class="lede">You are trying Julius as ${demoName}, a fictional person. Enter the shared password to try the check-ins${chatAvailable ? " and ask a question" : ""}. Your choices stay in this browser, and you can reset them inside the demo.</p>
      </div>
      <img src="/julius.png" alt="" width="256" height="256">
    </header>
    ${error ? `<p class="web-error" role="alert">${escapeHtml(error)}</p>` : ""}
    <section id="password-hint" aria-labelledby="password-hint-title">
      <h3 id="password-hint-title">Need the password?</h3>
      <ol>
        <li>Hint: What is the name of the hackathon? One word, capital H.</li>
        <li>Or look at my x.com post for the password.</li>
      </ol>
    </section>
    <form class="web-question" method="post" action="/web/login">
      <label for="password">Demo password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" aria-describedby="password-hint" required maxlength="200">
      <button type="submit">Open the demo</button>
    </form>
  </main>
  ${footer}
</body>
</html>`;
}

export function renderWebDemo(
  sampleDate: string,
  renewals: Renewal[],
  budget: BudgetPrompt[],
  categories: Categories,
  state: WebDemoState,
): string {
  const canonical = "https://hacksgiving.julius.money/web";
  const fixture = state.mode === "fixture";
  const description = fixture
    ? `Try Julius Money’s renewal and budget check-ins as ${demoName}, a fictional person.`
    : "Try Julius Money with the builder’s demo register. Ask a question and answer his check-ins.";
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
  <meta http-equiv="Content-Security-Policy" content="${pagePolicy("'self'")}">
  <meta name="referrer" content="same-origin">
  <meta name="description" content="${description}">
  <meta property="og:title" content="Julius Money · Hacksgiving demo">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <title>Try Julius · Julius Money</title>
  <link rel="canonical" href="${canonical}">
  <link rel="icon" href="/favicon.png" type="image/png">
  <link rel="stylesheet" href="/demo.css">
  <script src="/demo.js" type="module"></script>
</head>
<body>
  <header class="masthead">
    <nav class="wrap" aria-label="Julius Money">
      <a class="brand" href="/">Julius Money</a>
      <a href="/">Back to the walkthrough</a>
    </nav>
  </header>
  <main class="wrap">
    <header class="intro intro-chat">
      <div>
        <p class="kicker">${state.mode === "hosted" ? "Hosted demo · No account needed"
          : fixture ? "Web demo · Fictional person" : "Local preview · Fictional person"}</p>
        <h1>Welcome, ${demoName}.</h1>
        <p class="lede">${state.mode === "hosted"
          ? "You are trying Julius as a fictional person, on the builder’s Box register and Ollama subscription. Ask about the spending. Answer a check-in."
          : fixture ? "Review the renewals and spending. Choose how you’d answer each check-in."
            : "Julius reads the bundled fictional register. Ask about the spending, or answer a check-in below."} Your check-in choices stay in this browser.</p>
      </div>
    </header>
    <div class="inbox-toolbar">
      <p class="sample-date">Demo register · <time datetime="${sampleDate}">${date}</time></p>
      <p id="demo-progress" role="status">${renewals.length + budget.length} check-ins to review</p>
      <button type="button" class="quiet" id="demo-reset" hidden>Reset demo</button>
    </div>
    <p class="demo-assumptions">${fixture ? "Your choices apply only to this sample."
      : "The register is read-only. Questions use the host’s model; choices never change the host’s saved inbox or cancel a subscription."}</p>
    <section class="web-conversation" id="conversation" aria-labelledby="conversation-heading">
      <div class="chat-character">
        <julius-face id="chat-face" expression="skeptical" idle stylesheet="/face.css" decorative><img src="/julius.png" alt="" width="192" height="192"></julius-face>
        <p id="chat-face-status" class="chat-face-status" role="status"></p>
      </div>
      <h2 id="conversation-heading">${fixture ? "Live chat" : "Put him to work."}</h2>
      ${fixture ? "" : "<p>Ask where the budget is over, what is coming up, or which purchases need a category.</p>"}
      ${state.answer ? `<div class="chat-reply" role="status"><p class="kicker">Julius</p><p>${escapeHtml(state.answer)}</p></div>` : ""}
      ${state.error ? `<p class="web-error" role="alert">${escapeHtml(state.error)} <a href="/web">Try again</a>.</p>` : ""}
      ${state.chatAvailable ? `<form class="web-question" method="post" action="/web/chat#conversation">
        <label for="question">Your question</label>
        <textarea id="question" name="question" rows="3" maxlength="1000" required placeholder="Where am I over budget?">${escapeHtml(state.question ?? "")}</textarea>
        <button type="submit">Ask Julius</button>
        <p class="demo-assumptions">This question is sent to the host’s Ollama model. Ask about ${demoName}’s budget.</p>
      </form>` : !state.error ? `<div class="chat-reply"><p>Live replies are not connected in this preview. You can still try the check-ins below.</p><a href="https://github.com/spenserhale/JuliusMoneyHacksgiving#two-minute-local-demo">Run your own demo</a></div>` : ""}
    </section>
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
  ${footer}
</body>
</html>`;
}
