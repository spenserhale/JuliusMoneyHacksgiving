import { spokenDate } from "@julius-money/core";
import { formatMoney } from "./assistant";
import type { Answered, CatchUp, CatchUpView, Question, ScopeChoice } from "./catch-up";
import { escapeHtml } from "./page";
import { studioPage, type StudioOptions } from "./studio";

type PageOptions = StudioOptions;

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

function attribute(text: string): string {
  return escapeHtml(text).replaceAll('"', "&quot;");
}

const styles = `
    .ask { font: 500 1.32rem/1.35 var(--font-serif); color: var(--forest-deep); }
    .lead { font: 500 clamp(1.5rem, 1.1rem + 1.5vw, 2.05rem)/1.16 var(--font-serif); color: var(--forest-deep); }
    .lead + .notice { margin-top: 1rem; }
    .charges { margin: .75rem 0 0; }
    .charges summary { cursor: pointer; font-weight: 650; min-height: 44px; display: flex; align-items: center; }
    .charges table { width: 100%; border-collapse: collapse; }
    .charges td { padding: .3rem 0; border-top: 1px solid var(--sage); }
    .charges td:first-child, .charges td:last-child { white-space: nowrap; }
    .charges td:nth-child(2) { padding: .3rem .6rem; }
    .charges td:last-child { text-align: right; }
    .left-in-ynab { margin-top: 1.5rem; }
    .choices { display: grid; gap: .6rem; margin-top: 1rem; }
    .desk .choices button { width: 100%; justify-content: flex-start; border-radius: .9rem; text-align: left; }
    .other { display: flex; gap: .5rem; align-items: end; flex-wrap: wrap; margin-top: 1rem; }
    .other label { flex: 1 1 12rem; }
    .aside { display: flex; gap: .5rem; flex-wrap: wrap; }
    .desk li .notice { margin-top: .85rem; }
    .answered li { display: flex; justify-content: space-between; gap: .75rem; align-items: center; flex-wrap: wrap; }
    .answered form { margin: 0; }
`;

function ask({ charges, payee, guess }: Question, currency: string, today: string): string {
  const total = formatMoney(currency, charges.reduce((sum, { outflowMinor }) => sum + outflowMinor, 0));
  const [first] = charges;
  if (charges.length === 1) {
    return guess
      ? `${total} at ${payee} on ${spokenDate(first!.date, today)}. YNAB guessed ${guess.name}. A guess is not a receipt. Is that right?`
      : `${total} at ${payee} on ${spokenDate(first!.date, today)} has no category. Who left this one laying out here? What category?`;
  }
  const guessed = charges.filter(({ categoryId }) => categoryId !== null).length;
  if (!guess) return `${charges.length} charges at ${payee}? That's ${total} worth of no category. Where's it go?`;
  return guessed === charges.length
    ? `${charges.length} charges at ${payee}. That's ${total}. YNAB guessed ${guess.name}. A guess is not a receipt. Is that right?`
    : `${charges.length} charges at ${payee}. That's ${total}. YNAB guessed ${guess.name} for ${guessed} and left ${charges.length - guessed} blank. Where's it go?`;
}

function action(name: string, label: string, questionId = "", secondary = true): string {
  return `<form method="post" action="/catch-up">
    ${questionId ? `<input type="hidden" name="question" value="${questionId}">` : ""}
    <button ${secondary ? 'class="secondary" ' : ""}name="action" value="${name}">${label}</button>
  </form>`;
}

function renderQuestion(question: Question, currency: string, today: string, writes: boolean): string {
  const { id, charges, guess, likely, rest } = question;
  const first = guess ? [guess, ...likely.filter((category) => category.id !== guess.id)] : likely;
  // Only a guess earns the filled button. The rest are listed by how often the plan uses them.
  const press = (label: string, categoryId: string, secondary: boolean) =>
    `<button ${secondary ? 'class="secondary" ' : ""}name="category" value="${attribute(categoryId)}">${escapeHtml(label)}</button>`;
  const others = rest.filter((category) => category.id !== guess?.id);
  const groups = [...new Set(others.map(({ group }) => group))];
  const verb = writes ? "File" : "Save";
  return `<li>
    <p class="ask">${escapeHtml(ask(question, currency, today))}</p>
    ${charges.length > 1 ? `<details class="charges" open>
      <summary>${verb === "File" ? "Your answer files" : "Your answer covers"} these ${charges.length} charges</summary>
      <table>${charges.map(({ date, payee, outflowMinor }) =>
        `<tr><td>${spokenDate(date, today)}</td><td>${escapeHtml(payee)}</td><td>${formatMoney(currency, outflowMinor)}</td></tr>`).join("")}</table>
    </details>` : ""}
    <form method="post" action="/catch-up">
      <input type="hidden" name="question" value="${id}">
      <input type="hidden" name="action" value="answer">
      <div class="choices">${first.map((category, index) =>
        press(guess && index === 0 ? `Yes, ${category.name}` : category.name, category.id, !(guess && index === 0))).join("")}</div>
    </form>
    ${others.length ? `<form class="other" method="post" action="/catch-up">
      <input type="hidden" name="question" value="${id}">
      <input type="hidden" name="action" value="answer">
      <label>Another category <select name="category" required>
        <option value="">Choose one</option>
        ${groups.map((group) => `<optgroup label="${attribute(group)}">${others
          .filter((category) => category.group === group)
          .map((category) => `<option value="${attribute(category.id)}">${escapeHtml(category.name)}</option>`).join("")}</optgroup>`).join("")}
      </select></label>
      <button class="secondary">${verb} it</button>
    </form>` : ""}
    <div class="aside">
      ${charges.length > 1 ? action("apart", "Not all the same", id) : ""}
      ${action("skip", "Not sure yet", id)}
      ${action("stop", "That's enough today")}
    </div>
  </li>`;
}

const states: Record<Answered["state"], (answered: Answered) => string> = {
  written: ({ count, payee, category }) => `Filed ${plural(count, "charge")} at ${payee} under ${category}.`,
  saved: ({ count, payee, category }) => `Wrote down ${category} for ${plural(count, "charge")} at ${payee}. YNAB hasn't changed.`,
  waiting: ({ payee, category }) => `YNAB didn't pick up. I wrote down ${category} for ${payee} and I'll try again.`,
  changed: ({ payee }) => `${payee} changed in YNAB before I got there. I left it alone.`,
};

function body(view: CatchUpView): string {
  const { progress: { done, left }, currency } = view;
  const tally = `${done} down, ${left} to go.`;
  if (view.kind === "welcome") {
    const label: Record<ScopeChoice, string> = { month: "This month", quarter: "This month and the two before", all: "Everything" };
    const all = view.choices.find(({ choice }) => choice === "all")!;
    if (!all.charges) {
      return `<ul><li><p class="ask">I read every line. Nothing to file. I'm finished.</p>
        ${view.writes ? '<p class="notice">Just trying Julius out? <a href="/demo-data">Fill an empty plan with sample charges</a>.</p>' : ""}</li></ul>`;
    }
    return `<ul><li>
      <p class="ask">I counted ${plural(all.charges, "charge")} at ${plural(all.merchants, "merchant")} with no category, or one nobody approved. We're not doing that in one sitting. A few questions a day. How far back do I go?</p>
      <form method="post" action="/catch-up"><input type="hidden" name="action" value="start"><div class="choices">
        ${view.choices.map(({ choice, charges, merchants }) => `<button ${choice === "quarter" ? "" : 'class="secondary" '}name="scope" value="${choice}">${label[choice]} · ${plural(charges, "charge")}, ${plural(merchants, "merchant")}</button>`).join("")}
      </div></form>
      <p class="notice">Filing an old charge can change what an older month left over, and today's balances with it.</p>
    </li></ul>`;
  }
  if (view.kind === "question") {
    return `<p class="muted section-note">Question ${view.number} of ${view.allowance} today. ${tally}</p>
      <ul>${renderQuestion(view.question, currency, view.today, view.writes)}</ul>`;
  }
  if (view.kind === "done") return `<ul><li><p class="ask">Nothing left to ask. ${tally} I'm finished.</p></li></ul>`;
  return `<ul><li>
    <p class="ask">All right, that's good enough for today. ${tally} We'll make more progress tomorrow.</p>
    ${action("more", "Keep going", "", false)}
  </li></ul>`;
}

function leftInYnab({ deposits, splits }: CatchUpView["leftInYnab"]): string {
  const items = [deposits ? plural(deposits, "deposit") : "", splits ? plural(splits, "split") : ""].filter(Boolean);
  return items.length ? `<p class="muted section-note left-in-ynab">${items.join(" and ")} with no category can only be handled in YNAB.</p>` : "";
}

function page(content: string, options: PageOptions, note = "", demoLink = false): string {
  return studioPage({
    title: "Catch up", heading: "Catch up", view: "catch-up", mood: "skeptical", moodLabel: "A few questions a day",
    options: { ...options, catchUp: true }, styles,
    lower: demoLink ? `<nav class="threads" aria-label="Catch-up tools">
      <p class="threads-label">Tools</p>
      <div class="thread-list"><a href="/demo-data">Demo data</a></div>
    </nav>` : "",
    content: `<header>
        <p class="lead">A few questions a day until every charge has a home.</p>
        ${note ? `<p class="notice">${note}</p>` : ""}
      </header>
      ${content}
      ${demoLink ? '<p class="muted phone-only"><a href="/demo-data">Demo data</a></p>' : ""}`,
  });
}

export function renderCatchUp(view: CatchUpView, options: PageOptions): string {
  const note = options.demo ? "A fictional YNAB plan of its own, apart from the inbox and chat. Answers file into your copy of it."
    : view.demo ? "Fictional demo plan. Answers file into the demo, not a real YNAB account."
    : view.writes ? "Answers are filed in your YNAB plan when you press them."
    : "Read-only. Answers stay in Julius and YNAB does not change.";
  return page(`<section>${body(view)}</section>
    ${view.answered.length ? `<section class="answered"><h2>Today</h2><ul>${view.answered.map((answered) => `<li>
      <p>${escapeHtml(states[answered.state](answered))}</p>
      ${answered.state === "changed" ? "" : action("undo", "Undo", answered.id)}
    </li>`).join("")}</ul></section>` : ""}
    ${leftInYnab(view.leftInYnab)}`, options, note, view.demo || view.writes);
}

export function renderCatchUpDown(options: PageOptions): string {
  return page(`<section><p class="empty">I could not reach YNAB. Nothing you answered is lost. Try again in a minute. <a href="/catch-up">Try again</a></p></section>`, options);
}

/** Applies one press. 303 sends the browser back to the page, including when the press was already handled. */
export async function postCatchUp(catchUp: CatchUp, request: Request): Promise<303 | 400> {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded") return 400;
  const form = new URLSearchParams(await request.text());
  const question = form.get("question") ?? "";
  const category = form.get("category") ?? "";
  const scope = form.get("scope");
  switch (form.get("action")) {
    case "start":
      if (scope !== "month" && scope !== "quarter" && scope !== "all") return 400;
      catchUp.start(scope);
      return 303;
    case "answer":
      if (!question || !category) return 400;
      await catchUp.answer(question, category);
      return 303;
    case "undo":
      await catchUp.undo(question);
      return 303;
    case "skip":
      catchUp.skip(question);
      return 303;
    case "apart":
      catchUp.apart(question);
      return 303;
    case "stop":
      catchUp.stop();
      return 303;
    case "more":
      catchUp.more();
      return 303;
    default:
      return 400;
  }
}
