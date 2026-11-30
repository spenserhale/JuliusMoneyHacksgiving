import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { demoName } from "../demo-person";
import { escapeHtml } from "../page";
import { nudge } from "../reachout";
import { renewalPromptText, renewalWindowDays } from "../renewal-copy";
import { judgeOrigin } from "./proxy";
import { pagePolicy } from "./policy";
import { lastCallMoment, monthEndMoment } from "./moments";
import { createSavingsDemo, sampleFacts } from "./scenarios";
import { storyRoutes, type StoryId } from "./story-routes";

interface Chip {
  label: string;
  /** The connector exists, and this use case does not call it. */
  idle?: boolean;
}

interface Step {
  title: string;
  body: string;
  chips: readonly Chip[];
}

interface StoryPage {
  id: StoryId;
  number: string;
  label: string;
  title: string;
  lede: string;
  merchant: string;
  receipt: string;
  receiptNote?: string;
  /** Defaults to the sample register's date. */
  date?: string;
  curated: string;
  curatedNote: string;
  liveTitle?: string;
  live: string;
  liveNote: string;
  answers: readonly string[];
  answerNote: string;
  steps: readonly Step[];
  sibling?: { title: string; body: string; quote: string };
}

function required(text: string | undefined, label: string): string {
  if (!text) throw new Error(`Missing ${label} for a use-case page.`);
  return text;
}

function checkInLines() {
  const { sampleDate, snapshot, renewal } = sampleFacts();
  const demo = createSavingsDemo();
  const purchases = budgetCheckIns(snapshot, sampleDate);
  const purchase = (id: string) => required(
    purchases.find((item) => item.kind === "purchase" && item.key.includes(id))?.text,
    id,
  );
  const unfiled = budgetCheckIns({
    ...snapshot,
    transactions: snapshot.transactions.map((item) => item.id === "doordash-2026-11-25" ? { ...item, categoryId: null } : item),
  }, sampleDate).find((item) => item.kind === "uncategorized" && item.key.includes("doordash-2026-11-25"));
  const due = selectDueRenewalCheckIns([renewal], {
    personId: "visitor", sourceId: "sample", today: sampleDate, windowDays: renewalWindowDays,
  });
  const hbo = required(due[0] && renewalPromptText(due[0]), "HBO renewal");
  return {
    sampleDate,
    unfiledDoorDash: required(unfiled?.text, "DoorDash without a category"),
    lastCall: lastCallMoment({ key: due[0]!.key, text: hbo }).line,
    monthEnd: monthEndMoment(),
    doorDash: purchase("doordash-2026-11-25"),
    overBudget: required(purchases.find((item) => item.kind === "overbudget")?.text, "gas over budget"),
    hbo,
    curatedDoor: required(demo.budget.find((item) => item.key.includes("doordash-2026-11-25"))?.text, "DoorDash explainer"),
    curatedHbo: required(demo.renewals[0]?.text, "HBO explainer"),
    curatedGas: required(demo.budget.find((item) => item.kind === "overbudget")?.text, "gas explainer"),
    nudge: nudge(demo.budget.length + demo.renewals.length),
    subscriptions: demo.subscriptions,
    reallocation: demo.reallocation,
    goals: demo.goals,
    data: demo.data,
  };
}

/**
 * What TypeSafe (jev-latest) answered about these charges against this budget's six categories, three runs each
 * on 2026-11-30. `fits` is whether any category fits. Run the checks again before you change a number.
 */
const typeSafe = {
  ran: "Nov 30, 2026",
  doorDash: { category: "Dining", sure: "95% or 96%", fits: "69%, 72%, and 75%" },
  doorDashReply: { said: "That was groceries. I ordered milk and eggs on DoorDash.", category: "Groceries", sure: "100%" },
  hbo: { category: "Streaming", sure: "100%", fits: "97% or 98%" },
  gas: { category: "Gas", sure: "100%", fits: "97%" },
  gasReply: { said: "Half of that was snacks for the road trip.", top: "35%" },
};

const sprite: Step = {
  title: "A Cloudflare Worker wakes the Sprite.",
  body: "A Sprite sleeps until something calls it, and it has no scheduler. Once an hour, 8 a.m. to 10 p.m. Pacific, a Cloudflare Worker sends the wake and nothing else. Julius decides the rest. The Sprite stores a connector id or a gateway address. Box, YNAB, TypeSafe, and Ollama keep their credentials in Sprites connectors. The keys that sign push notifications stay in Julius’s own database.",
  chips: [{ label: "Cloudflare Workers" }, { label: "Fly.io Sprites" }],
};

const exactWords: Step = {
  title: "The card keeps its exact words.",
  body: "The inbox shows the check-in as the app wrote it. No model writes the amount, the payee, the date, or the question.",
  chips: [{ label: "Ollama", idle: true }],
};

function pushStep(example: string): Step {
  return {
    title: "A push notification says something is waiting.",
    body: `If you turned on alerts, one encrypted Web Push covers everything new since the last one. Here it reads “${example}.” It names no payee and no amount, because it shows on a lock screen. Nothing goes out before 8 a.m. or after 10 p.m. your time, and alerts are at least three hours apart, two on a usual day. Opening this one goes to the web chat. Without alerts, the cards wait in the inbox.`,
    chips: [{ label: "Web Push" }],
  };
}

function answerStep(card: string): Step {
  return {
    title: "You ask in the chat and answer in the inbox.",
    body: `“Chat about this” opens a chat with the check-in already in it. Ollama answers from the budget and the open check-ins, and that chat saves nothing. If the answer names an amount the budget does not state, or sounds like something was saved, the chat says so. ${card} On the public web demo, your choice stays in the browser.`,
    chips: [{ label: "Web chat" }, { label: "Ollama" }],
  };
}

const approvalsOff = "Approvals are off until an owner turns them on. The demo app has them on.";

function pages(): StoryPage[] {
  const lines = checkInLines();
  const { reallocation, subscriptions, goals } = lines;
  const purchaseSource = "On a Sprite, the budget month comes from one source: a Box file on the same connector as the register, a YNAB connector, or the demo household. A local copy reads a fixture.";
  return [
    {
      id: "delivery",
      number: "01",
      label: "The delivery order",
      title: "How a delivery becomes a question.",
      lede: "The homepage puts a home-cooked dinner next to a DoorDash receipt. The connectors do not invent that meal. They carry the charge, check its category, and ask whether it fit.",
      merchant: "DoorDash",
      receipt: "$22.00",
      curated: lines.curatedDoor,
      curatedNote: "Explainer dialogue. The $6.00 dinner is a sample ingredient estimate, not a number from Box or YNAB.",
      live: lines.doorDash,
      liveNote: "The purchase check-in for a categorized charge less than three days old, as the inbox shows it.",
      answers: ["Acknowledge", "Chat about this", "Save answer"],
      answerNote: "Buttons on the card in the web inbox. Save answer keeps the reason you type. Box, YNAB, and the register are not updated.",
      steps: [
        sprite,
        {
          title: "Box or YNAB returns the DoorDash charge.",
          body: `${purchaseSource} In this example the charge arrives the way a bank import often does, with no category: $22.00 at DoorDash on Nov 25.`,
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "TypeSafe checks it against your categories.",
          body: `TypeSafe gets the check-in and your own budget’s category names, and answers two questions: which one fits, and whether any of them fits at all. Julius suggests a category only when both answers are above 70%. DoorDash sells more than dinner, so it sits on the line. In three runs on ${typeSafe.ran}, ${typeSafe.doorDash.category} led at ${typeSafe.doorDash.sure}, and “does anything fit” came back ${typeSafe.doorDash.fits}. TypeSafe cleared it twice and fell short once. When it falls short, Ollama may name one listed category, shown with no percentage. Otherwise the list waits for you.`,
          chips: [{ label: "TypeSafe" }],
        },
        {
          title: "Say what it was, and TypeSafe checks again.",
          body: `Your words go in with the charge. “${typeSafe.doorDashReply.said}” turned the same charge into ${typeSafe.doorDashReply.category}, ${typeSafe.doorDashReply.sure}, in three runs of three. Julius offers the button under the chat. Only your press approves it.`,
          chips: [{ label: "Web chat" }, { label: "TypeSafe" }],
        },
        {
          title: "You approve Dining, and the app asks about the purchase.",
          body: "With approvals on, approving files the charge. The next wake sees a categorized charge less than three days old and writes a purchase check-in. The receipt and the question are fixed. No connector prices a meal at home. With approvals off, the category stays in the inbox and the budget keeps the charge as it was.",
          chips: [{ label: "Box or YNAB" }],
        },
        exactWords,
        pushStep(lines.nudge),
        answerStep("The inbox card takes a reason."),
      ],
      sibling: {
        title: "Before it has a category",
        body: "The same charge starts as this check-in, with TypeSafe’s suggestion and an Approve button under it.",
        quote: lines.unfiledDoorDash,
      },
    },
    {
      id: "streaming",
      number: "02",
      label: "Another streaming bill",
      title: "How a renewal becomes a question.",
      lede: "The homepage sets HBO next to a Netflix charge and prices them together. That comparison is the explainer. The renewal path asks about HBO alone.",
      merchant: "HBO",
      receipt: "$15.99",
      curated: lines.curatedHbo,
      curatedNote: "Explainer dialogue. Netflix’s $15.49 is a streaming purchase in the budget month. The live renewal does not read it.",
      live: lines.hbo,
      liveNote: "The renewal check-in, as the inbox shows it. The service, the price, and the date come from the register.",
      answers: ["Keep this month", "Chat about this"],
      answerNote: "Keeping it records this occurrence so Julius does not ask again. It does not cancel HBO, and it does not change the Box file.",
      steps: [
        sprite,
        {
          title: "Box reads the renewal from the register.",
          body: "Renewals live in the Box register file, separate from the budget. A Sprite with a YNAB plan and no Box register can use scheduled transactions its owner names. HBO renews on Nov 29, four days after this example, inside a seven-day window.",
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "The app writes a renewal check-in.",
          body: "A notice due inside the window, and not already kept, becomes the prompt. The sentence is the service, the price, the date, and a question. It does not add up the other streaming charges.",
          chips: [],
        },
        exactWords,
        pushStep(lines.nudge),
        {
          title: "The day before, he says it once more.",
          body: `If the card is still open on Nov 28, one last call goes out: “${lines.lastCall}” It may pass the daily limit, but not the night. Opening it goes to the inbox.`,
          chips: [{ label: "Web Push" }],
        },
        answerStep("“Keep this month” is the answer on the inbox card."),
        {
          title: "With approvals on, he asks to write it down.",
          body: `Tell him in the chat, such as “Keep it. I’m mid-series.” An agent model on Ollama turns that into one question: “${subscriptions.approval.question}” Code writes the question. Approve records it: “${subscriptions.approval.result}” Deny leaves the card open. ${approvalsOff}`,
          chips: [{ label: "Web chat" }, { label: "Ollama" }],
        },
        {
          title: "When HBO posts, TypeSafe checks the charge.",
          body: `A renewal needs no category. The charge on Nov 29 does, and it may arrive without one. In three runs on ${typeSafe.ran}, TypeSafe put it in ${typeSafe.hbo.category} at ${typeSafe.hbo.sure}, with “does anything fit” at ${typeSafe.hbo.fits}. You approve it from the inbox.`,
          chips: [{ label: "TypeSafe" }],
        },
      ],
    },
    {
      id: "reallocation",
      number: "03",
      label: "The category that ran over",
      title: "How an overage becomes a question.",
      lede: "The homepage sets a gas overage next to two categories with money left and asks which one pays. That lineup is the explainer. The check-in names the overage and asks where the money is coming from. With approvals on, Julius can move it once you say yes.",
      merchant: reallocation.over.name,
      receipt: `${reallocation.over.amount} over`,
      receiptNote: "The overage in this example",
      curated: lines.curatedGas,
      curatedNote: `Explainer dialogue. ${demoName} chose Fun money and Dining as the ones that can give. The budget data has no discretionary flag.`,
      live: lines.overBudget,
      liveNote: "The over-budget check-in, as the inbox shows it. The category, the amount, and the last charge come from the budget.",
      answers: ["Acknowledge", "Chat about this", "Save answer"],
      answerNote: "Save answer keeps the plan you type, such as “Take it from Fun money,” in Julius’s inbox. It moves nothing. A move has its own Approve and Deny.",
      steps: [
        sprite,
        {
          title: "Box or YNAB returns the month’s categories.",
          body: `${purchaseSource} Each category arrives with what it has left. Here Gas is ${reallocation.over.amount} short, ${reallocation.sources.map(({ name, left }) => `${name} has ${left} left`).join(", and ")}.`,
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "TypeSafe checks what got filed under Gas.",
          body: `An overage is only as right as the filing. Each Route 9 Gas charge that arrives with no category goes to TypeSafe first. In three runs on ${typeSafe.ran}, it said ${typeSafe.gas.category} at ${typeSafe.gas.sure}, with “does anything fit” at ${typeSafe.gas.fits}. Told “${typeSafe.gasReply.said}” TypeSafe cleared none of them: no category passed ${typeSafe.gasReply.top}.`,
          chips: [{ label: "TypeSafe" }],
        },
        {
          title: "The app writes an over-budget check-in.",
          body: "A category below zero becomes one check-in for the month. It names the category, the amount, and the latest charge filed there. It does not pick a category to take from.",
          chips: [],
        },
        exactWords,
        pushStep(lines.nudge),
        answerStep("The inbox card takes a reason, so you can say where the money comes from."),
        {
          title: "Ask him what is left.",
          body: "Ask in the chat, such as “What has money left?” Ollama gets every listed category with its remaining amount, up to 50, and the total left, which code adds up. It is told to copy the amounts as written and do no arithmetic.",
          chips: [{ label: "Web chat" }, { label: "Ollama" }],
        },
        {
          title: "With approvals on, he asks to move it.",
          body: `Say “Take it from Fun money.” An agent model on Ollama picks the move. Code checks that Fun money has enough and writes the question: “${reallocation.approval.question}” If the agent answers in words instead, TypeSafe and a number check stop anything the records do not say. ${approvalsOff}`,
          chips: [{ label: "Ollama" }, { label: "TypeSafe" }],
        },
        {
          title: "Approve, and the money moves.",
          body: `“${reallocation.approval.result}” In YNAB, Julius rereads both categories, leaves them alone if someone changed them, writes the new amounts, and checks that YNAB kept them. A Box file stays as it is, and Julius keeps the move in his own database and applies it to what he reads. The next wake finds Gas at zero and marks its card resolved. Deny changes nothing.`,
          chips: [{ label: "YNAB" }, { label: "Box" }],
        },
      ],
    },
    {
      id: "goals",
      number: "04",
      label: "The month that held",
      title: "How a good month gets noticed.",
      lede: "The homepage gives a month with nothing over budget a smile and a question. A good month adds no over-budget card, and it earns one message before it ends.",
      merchant: goals.month,
      receipt: "On budget",
      receiptNote: "The month in this example",
      date: goals.date,
      curated: goals.text,
      curatedNote: `Explainer dialogue. The ${goals.total} adds up what the ${goals.count} sample categories have left. The app gives Ollama that total, and the words around it change from run to run.`,
      liveTitle: "What the month-end chat says",
      live: lines.monthEnd.message,
      liveNote: "Code writes this from the budget and opens a chat with it. If a category is over, it names the category and asks where the money is coming from.",
      answers: [],
      answerNote: "Nothing. A category at zero or better gets no card, so there is no button. The chat is open if you want to answer him.",
      steps: [
        sprite,
        {
          title: "Box or YNAB returns the month’s categories.",
          body: `${purchaseSource} Here ${reallocation.over.amount} moved from Fun money to Gas. Gas has ${goals.gasLeft} left, Fun money has ${goals.funLeft}, and all ${goals.count} categories are at zero or better.`,
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "Every charge has a category.",
          body: `HBO posted on Nov 29, TypeSafe suggested ${typeSafe.hbo.category}, and you approved it. A charge with no category is not counted against any balance, so a month only holds once the filing is done.`,
          chips: [{ label: "TypeSafe" }],
        },
        {
          title: "The app finds nothing over budget.",
          body: "Only a category below zero becomes an over-budget check-in. If the Gas card is still unanswered, this wake marks it resolved. HBO posted the day before, so it still gets its own purchase check-in.",
          chips: [],
        },
        {
          title: "Once, at the end of the month, he says so.",
          body: `In the last three days of the month, if you turned on alerts, one says “${lines.monthEnd.line}” Opening it starts a chat with the message on this page. It counts toward the same daily limit, and it goes out once.`,
          chips: [{ label: "Web Push" }, { label: "Web chat" }],
        },
        {
          title: "Ask him how it went.",
          body: "Ask in the chat, such as “How did we do?” Ollama gets what is over, what each category has left, and the total, all worked out by code. It is told to start from what is over and do no arithmetic.",
          chips: [{ label: "Web chat" }, { label: "Ollama" }],
        },
        {
          title: "The inbox smiles, too.",
          body: "When nothing is waiting on you, the face in the inbox turns pleased. The homepage clip turns sooner, as the categories are ticked off. With reduced motion, he is already smiling.",
          chips: [],
        },
      ],
    },
    {
      id: "data",
      number: "05",
      label: "The numbers, drawn",
      title: "How an answer becomes a chart.",
      lede: "The homepage clip is drawn by the same code as the chat. The wording in it is scripted. In the chat, the model words each answer, so it changes from run to run.",
      merchant: lines.data.over.name,
      receipt: `${lines.data.over.amount} over`,
      receiptNote: "The copper bar in this example",
      curated: lines.data.question,
      curatedNote: `Explainer dialogue. The balances are ${demoName}’s, on the same day as the other stories.`,
      liveTitle: "A question the chat offers",
      live: "Where did I spend the most?",
      liveNote: "One of the suggested questions on a new chat.",
      answers: ["How is Groceries doing?", "What check-ins are open?", "Any renewals coming up?", "Where did I spend the most?"],
      answerNote: "Suggested questions on a new chat. The answer itself has no buttons.",
      steps: [
        {
          title: "You ask in the web chat.",
          body: "The question goes to the app on your Sprite or your computer. With approvals on, an agent model reads it first, in case it asks for a change. A plain question gets the answer described here.",
          chips: [{ label: "Web chat" }],
        },
        {
          title: "Box or YNAB is read again.",
          body: `${purchaseSource} Each question reads it fresh. After the first read, YNAB is asked only for what changed. Ollama gets up to 30 purchases, up to 50 categories with what each has left, what is over, the total left, and the open check-ins.`,
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "Ollama answers in plain text.",
          body: "For a comparison, it may add a table, a chart, or a short strip of figures, written as text. It is told to copy every amount as given, add nothing up, and write no links or HTML.",
          chips: [{ label: "Ollama" }],
        },
        {
          title: "Code draws it.",
          body: "The app turns that text into the table, the bars, and the figures. Each bar is sized from the amount beside it. Anything it does not recognize stays text, and names are escaped.",
          chips: [],
        },
        {
          title: "A stray amount gets flagged.",
          body: "If the answer names an amount the register does not state, the chat says so underneath. The answer stays visible.",
          chips: [],
        },
      ],
    },
  ];
}

function chips(items: readonly Chip[]): string {
  if (!items.length) return "";
  return `<p class="path-chips">${items.map((chip) =>
    `<span class="technology${chip.idle ? " technology-idle" : ""}">${escapeHtml(chip.label)}${chip.idle ? " <span>not called</span>" : ""}</span>`).join("")}</p>`;
}

function renderStoryPage(story: StoryPage, siblings: readonly StoryPage[], sampleDate: string): string {
  const route = storyRoutes.find((item) => item.id === story.id)!;
  const canonical = `https://hacksgiving.julius.money${route.path}`;
  const description = `${story.label}: the connectors behind this Julius Money example, and the check-in they actually produce.`;
  const sibling = story.sibling ? `<aside class="path-sibling">
        <h2>${escapeHtml(story.sibling.title)}</h2>
        <p>${escapeHtml(story.sibling.body)}</p>
        <blockquote>${escapeHtml(story.sibling.quote)}</blockquote>
      </aside>` : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${pagePolicy("'none'")}">
  <meta name="referrer" content="no-referrer">
  <meta name="description" content="${escapeHtml(description)}">
  <title>${escapeHtml(story.label)} · Julius Money</title>
  <link rel="canonical" href="${canonical}">
  <link rel="icon" href="/favicon.png" type="image/png">
  <link rel="stylesheet" href="/demo.css">
</head>
<body class="submission story-page">
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="masthead landing-masthead">
    <nav class="wrap" aria-label="Main navigation">
      <a class="brand" href="/" aria-label="Julius Money home"><img src="/julius.png" width="38" height="38" alt="">Julius Money</a>
      <div class="nav-links"><a href="/#${story.id}">Back to this story</a><a href="${judgeOrigin}/web">Try Julius <span aria-hidden="true">↗</span></a></div>
    </nav>
  </header>
  <main id="main">
    <article class="path wrap">
      <header class="path-intro">
        <p class="kicker"><span class="edition-dot" aria-hidden="true"></span> Use case ${story.number} · ${escapeHtml(story.label)}</p>
        <h1>${escapeHtml(story.title)}</h1>
        <p class="path-lede">${escapeHtml(story.lede)}</p>
      </header>
      <div class="path-layout">
        <ol class="path-steps">
          ${story.steps.map((step, index) => `<li>
            <span class="step-marker">${String(index + 1).padStart(2, "0")}</span>
            <h2>${escapeHtml(step.title)}</h2>
            <p>${escapeHtml(step.body)}</p>
            ${chips(step.chips)}
          </li>`).join("\n")}
        </ol>
        <aside class="path-side" aria-label="What this use case says">
          <div class="purchase-receipt path-receipt">
            <span class="small-label">${escapeHtml(story.receiptNote ?? "The charge in this example")}</span>
            <div><strong>${escapeHtml(story.merchant)}</strong><b>${escapeHtml(story.receipt)}</b></div>
          </div>
          <section class="path-card">
            <h2>On the homepage</h2>
            <blockquote>${escapeHtml(story.curated)}</blockquote>
            <p>${escapeHtml(story.curatedNote)}</p>
          </section>
          <section class="path-card path-live">
            <h2>${escapeHtml(story.liveTitle ?? "What the check-in says")}</h2>
            <blockquote>${escapeHtml(story.live)}</blockquote>
            <p>${escapeHtml(story.liveNote)}</p>
          </section>
          <section class="path-card">
            <h2>What you can press</h2>
            ${story.answers.length ? `<ul class="path-answers">${story.answers.map((answer) => `<li>${escapeHtml(answer)}</li>`).join("")}</ul>` : ""}
            <p>${escapeHtml(story.answerNote)}</p>
          </section>
          ${sibling}
        </aside>
      </div>
      <nav class="path-more" aria-label="Other use cases">
        ${siblings.map((other) => {
          const href = storyRoutes.find((item) => item.id === other.id)!.path;
          return `<a href="${href}"><span>${other.number}</span> ${escapeHtml(other.label)}</a>`;
        }).join("\n")}
      </nav>
      <p class="path-disclosure">${demoName} is a fictional person · <time datetime="${sampleDate}">${escapeHtml(new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${sampleDate}T00:00:00Z`)))}</time>. The homepage prices are sample estimates. The check-in sentences are the ones this register produces.</p>
    </article>
  </main>
  <footer class="landing-footer wrap"><a class="brand" href="https://julius.money/">Julius Money</a><p>Earned money deserves a little supervision.</p><a href="https://docs.julius.money/">Documentation <span aria-hidden="true">↗</span></a></footer>
</body>
</html>`;
}

/** Static HTML for the use-case pages, keyed by built file name. */
export function renderStoryPages(): Record<string, string> {
  const sampleDate = sampleFacts().sampleDate;
  const stories = pages();
  return Object.fromEntries(stories.map((story) => {
    const file = storyRoutes.find((item) => item.id === story.id)!.file;
    const siblings = stories.filter((other) => other.id !== story.id);
    return [file, renderStoryPage(story, siblings, story.date ?? sampleDate)];
  }));
}
