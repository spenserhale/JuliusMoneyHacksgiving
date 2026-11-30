import type { CatchUp } from "./catch-up";
import { BadCharge, NotADemoPlan, sampleCharges, type DemoData, type DemoStatus } from "./demo-data";
import { escapeHtml } from "./page";
import { inboxStyles, pageHead } from "./page-parts";

interface PageOptions {
  devReload?: boolean;
}

interface Context {
  demo: DemoData;
  catchUp: CatchUp;
  /** Sends the alert a wake would send. False when there is nothing to send or no device accepted alerts. */
  ping(): Promise<boolean>;
}

const notices: Record<string, string> = {
  restored: "Done. Every sample charge is back where it started, and catch-up starts over.",
  partial: "Some sample charges could not be put back. A charge split or edited in YNAB has to be fixed there.",
  added: "Added. Catch-up will ask about it.",
  skipped: "It is the next day.",
  pinged: "Sent to every device that accepted alerts.",
  "not-pinged": "Nothing sent. He already asked today, there is no open question, or no device has accepted alerts.",
  invalid: "That did not work. Check the payee, amount, and date.",
  refused: "Nothing changed. This plan is not a demo plan, or writing is off.",
  down: "YNAB did not answer. Press it again, and it picks up where it stopped.",
};

const styles = `
    li { min-width: 0; }
    .fields { display: grid; gap: .75rem; }
    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: .75rem; }
    select {
      display: block; width: 100%; min-height: 44px; padding: .45rem .6rem; background: var(--paper);
      border: 2px solid var(--pine); border-radius: var(--radius-control); color: inherit; font: inherit;
    }
    .notice { margin-top: .85rem; padding: .6rem .85rem; background: var(--sage); border-radius: var(--radius-control); }
    .check { display: flex; gap: .6rem; align-items: center; min-height: 44px; }
    .check input { width: 1.25rem; min-height: 1.25rem; height: 1.25rem; flex: none; }
    pre { overflow-x: auto; padding: .75rem; background: var(--canvas); border-radius: var(--radius-control); font-size: .85rem; }
    .aside { display: flex; gap: .5rem; flex-wrap: wrap; }
`;

function attribute(text: string): string {
  return escapeHtml(text).replaceAll('"', "&quot;");
}

function button(action: string, label: string, secondary = false): string {
  return `<form method="post" action="/demo-data"><button ${secondary ? 'class="secondary" ' : ""}name="action" value="${action}">${label}</button></form>`;
}

function fill({ planName }: DemoStatus, today: string): string {
  return `<li>
    <h3>Fill this plan with sample charges</h3>
    <p>${escapeHtml(planName)} is empty. Julius adds 3 accounts, any missing categories, and ${sampleCharges(today).length} fictional charges. Everything after that is the same as a real plan.</p>
    <form method="post" action="/demo-data">
      <input type="hidden" name="action" value="restore">
      <label class="check"><input type="checkbox" name="throwaway" value="yes" required> This is a throwaway plan. Nobody budgets with it.</label>
      <button>Fill the plan</button>
    </form>
  </li>`;
}

/** YNAB refuses a date past the real one, even when the demo has skipped ahead. */
function latestDate(builtIn: boolean, today: string): string {
  return builtIn ? today : [today, new Date().toISOString().slice(0, 10)].sort()[0]!;
}

function tools({ categories }: DemoStatus, today: string, latest: string): string {
  return `<li>
    <h3>Start over</h3>
    <p>Puts every sample charge back, removes charges added here, and forgets catch-up answers.</p>
    ${button("restore", "Start the demo over", true)}
  </li>
  <li>
    <h3>Add a charge</h3>
    <form class="fields" method="post" action="/demo-data">
      <input type="hidden" name="action" value="add">
      <label>Payee <input name="payee" maxlength="100" required value="PAPER LANTERN CAFE"></label>
      <div class="pair">
        <label>Amount <input name="amount" inputmode="decimal" pattern="\\d{1,6}(\\.\\d{1,2})?" required value="12.75"></label>
        <label>Date <input type="date" name="date" max="${latest}" required value="${latest}"></label>
      </div>
      <label>YNAB's guess <select name="category">
        <option value="">None, leave it uncategorized</option>
        ${categories.map(({ id, name }) => `<option value="${attribute(id)}">${escapeHtml(name)}</option>`).join("")}
      </select></label>
      <div><button>Add the charge</button></div>
    </form>
  </li>
  <li>
    <h3>Try the daily question</h3>
    <p>Catch-up thinks it is ${today}.</p>
    <div class="aside">${button("skip-day", "Skip to tomorrow", true)}${button("ping", "Send today's alert", true)}</div>
  </li>`;
}

function body(status: DemoStatus, today: string, latest: string): string {
  if (status.state === "empty") return fill(status, today);
  if (status.state === "filled") return tools(status, today, latest);
  if (status.state === "read-only") {
    return `<li><h3>Writing is off</h3><p>Julius only reads this plan. To fill an empty throwaway plan, set <code>YNAB_WRITE_PLAN_ID</code> to the same plan and restart.</p></li>`;
  }
  return `<li><h3>This is not a demo plan</h3><p>It has accounts Julius did not make, so nothing here can change it. Use an empty plan instead.</p></li>`;
}

const ownPlan = `<section><h2>Which plan</h2><ul>
  <li><h3>Built in</h3><p>Runs inside Julius with no account. This is what starts when no YNAB plan is set.</p></li>
  <li><h3>Your own YNAB plan</h3>
    <p>Make a new, empty plan. A separate YNAB account is safest, because a personal token reaches every plan in its account. Put these in a private file such as <code>.env.ynab-demo</code>, then run the command and come back here to fill it.</p>
    <pre>YNAB_TOKEN=
YNAB_PLAN_ID=
# Repeat the plan ID.
YNAB_WRITE_PLAN_ID=
STATE_DB=state/ynab-demo.sqlite
WEB_PUSH_ENABLED=true</pre>
    <pre>bun run demo:ynab</pre>
  </li>
</ul></section>`;

function page(content: string, notice: string | undefined, { devReload }: PageOptions): string {
  return `<!doctype html>
<html lang="en">
<head>
${pageHead}  <title>Demo data · Julius Money</title>
  <style>
${inboxStyles}${styles}  </style>
</head>
<body>
  <main>
    <header>
      <p class="brand">Julius Money</p>
      <h1>Demo data</h1>
      <nav><a href="/catch-up">Catch up</a><a href="/">Inbox</a></nav>
      ${notice ? `<p class="notice" role="status">${notice}</p>` : ""}
    </header>
    ${content}
  </main>
  ${devReload ? '<script src="/dev-reload.js" defer></script>' : ""}
</body>
</html>`;
}

export async function renderDemoData({ demo, catchUp }: Context, done: string | null, options: PageOptions): Promise<string> {
  const notice = done && Object.hasOwn(notices, done) ? notices[done] : undefined;
  let status: DemoStatus;
  try {
    status = await demo.status();
  } catch {
    return page(`<section><p class="empty">I could not reach YNAB. <a href="/demo-data">Try again</a></p></section>`, notice, options);
  }
  const open = status.url ? ` <a href="${attribute(status.url)}" target="_blank" rel="noreferrer">Open in YNAB</a>` : "";
  return page(`<section>
      <p class="muted section-note"><strong>${escapeHtml(status.planName)}</strong> · ${status.charges === 1 ? "1 transaction" : `${status.charges} transactions`}.${open}</p>
      <ul>${body(status, catchUp.today(), latestDate(demo.builtIn, catchUp.today()))}</ul>
    </section>${ownPlan}`, notice, options);
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;
}

async function act({ demo, catchUp, ping }: Context, form: URLSearchParams): Promise<string> {
  const today = catchUp.today();
  switch (form.get("action")) {
    case "restore": {
      // Filling an empty plan needs the box. A filled one has already been claimed.
      const { state } = await demo.status();
      if (state === "empty" && form.get("throwaway") !== "yes") return "refused";
      if (state !== "empty" && state !== "filled") return "refused";
      const left = await demo.restore();
      await catchUp.startOver();
      return left ? "partial" : "restored";
    }
    case "add": {
      const payee = form.get("payee")?.trim() ?? "";
      const amount = form.get("amount")?.trim() ?? "";
      const date = form.get("date") ?? "";
      const cents = /^\d{1,6}(\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : 0;
      if (!payee || payee.length > 100 || cents <= 0 || !isDate(date) || date > latestDate(demo.builtIn, today)) return "invalid";
      await demo.add({ payee, cents, date, categoryId: form.get("category") || null });
      catchUp.refresh();
      return "added";
    }
    case "skip-day":
      if ((await demo.status()).state !== "filled") return "refused";
      catchUp.skipDay();
      return "skipped";
    case "ping":
      if ((await demo.status()).state !== "filled") return "refused";
      return await ping() ? "pinged" : "not-pinged";
    default:
      return "invalid";
  }
}

// One change at a time, so a double press cannot make two sets of accounts.
let tail: Promise<unknown> = Promise.resolve();

/** Applies one press and names the notice to show. */
export async function postDemoData(context: Context, request: Request): Promise<string> {
  const form = new URLSearchParams(await request.text());
  const run = tail.then(() => act(context, form)).catch((error: unknown) =>
    error instanceof NotADemoPlan ? "refused" : error instanceof BadCharge ? "invalid" : "down");
  tail = run;
  return run;
}
