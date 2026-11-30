import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { demoName } from "../demo-person";
import { escapeHtml } from "../page";
import { nudge } from "../reachout";
import { renewalPromptText, renewalWindowDays } from "../renewal-copy";
import { judgeOrigin } from "./proxy";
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
  const due = selectDueRenewalCheckIns([renewal], {
    personId: "visitor", sourceId: "sample", today: sampleDate, windowDays: renewalWindowDays,
  });
  return {
    sampleDate,
    doorDash: purchase("doordash-2026-11-25"),
    overBudget: required(purchases.find((item) => item.kind === "overbudget")?.text, "gas over budget"),
    hbo: required(due[0] ? renewalPromptText(due[0]) : undefined, "HBO renewal"),
    curatedDoor: required(demo.budget.find((item) => item.key.includes("doordash-2026-11-25"))?.text, "DoorDash explainer"),
    curatedHbo: required(demo.renewals[0]?.text, "HBO explainer"),
    curatedGas: required(demo.budget.find((item) => item.kind === "overbudget")?.text, "gas explainer"),
    nudge: nudge(demo.budget.length + demo.renewals.length),
    reallocation: demo.reallocation,
    goals: demo.goals,
    data: demo.data,
  };
}

const sprite: Step = {
  title: "A Sprite wakes and asks for the register.",
  body: "The check runs on a Fly.io Sprite. The Sprite stores a connector id or a gateway address. Box, YNAB, and Ollama keep their credentials in Sprites connectors. The keys that sign push notifications stay in Julius’s own database.",
  chips: [{ label: "Fly.io Sprites" }],
};

const ollamaIdle: Chip = { label: "Ollama", idle: true };
const pineconeIdle: Chip = { label: "Pinecone", idle: true };

const exactWords: Step = {
  title: "The card keeps its exact words.",
  body: "The inbox shows the check-in as the app wrote it. No model writes the amount, the payee, the date, or the question.",
  chips: [ollamaIdle],
};

function pushStep(example: string): Step {
  return {
    title: "A push notification says something is waiting.",
    body: `If you turned on alerts, one encrypted Web Push covers everything new from this wake. Here it reads “${example}.” It names no payee and no amount, because it shows on a lock screen. Opening it goes to the web chat. Without alerts, the cards wait in the inbox.`,
    chips: [{ label: "Web Push" }],
  };
}

function answerStep(card: string): Step {
  return {
    title: "You ask in the chat and answer in the inbox.",
    body: `In the web chat, Ollama answers from the budget and the open check-ins. If it names an amount the budget does not state, the chat says so. ${card} On the public web demo, your choice stays in the browser.`,
    chips: [{ label: "Web chat" }, { label: "Ollama" }],
  };
}

function pages(): StoryPage[] {
  const lines = checkInLines();
  const purchaseSource = "On a Sprite, the budget month comes from one source: a Box budget file on the same Box connector as the register, or a YNAB connector. A local copy reads a fixture.";
  return [
    {
      id: "delivery",
      number: "01",
      label: "The delivery order",
      title: "How a delivery becomes a question.",
      lede: "The homepage puts a home-cooked dinner next to a DoorDash receipt. The connectors do not invent that meal. They carry the charge, write a check-in, and ask whether it fit.",
      merchant: "DoorDash",
      receipt: "$22.00",
      curated: lines.curatedDoor,
      curatedNote: "Explainer dialogue. The $6.00 dinner is a sample ingredient estimate, not a number from Box or YNAB.",
      live: lines.doorDash,
      liveNote: "The purchase check-in for a categorized charge less than three days old, as the inbox shows it.",
      answers: ["Save answer", "Acknowledge"],
      answerNote: "Buttons on the card in the web inbox. Save answer keeps the reason you type. Box, YNAB, and the register are not updated.",
      steps: [
        sprite,
        {
          title: "Box or YNAB returns the DoorDash charge.",
          body: `${purchaseSource} In this example the charge is already filed under Dining: USD 22.00 at DoorDash on 2026-11-25.`,
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "The app writes a purchase check-in.",
          body: "A categorized charge less than three days old becomes a purchase check-in. The receipt and the question are fixed. No connector prices a meal at home.",
          chips: [],
        },
        {
          title: "Pinecone is not called.",
          body: "Similar purchases are attached only when a charge has no category, or is still uncategorized after three days. DoorDash already has Dining, so Pinecone stays quiet, and so does the payee scan that runs in the process. If this charge had no category, a Sprite with Pinecone on could replace that scan. A miss or an error keeps the scan. Local mode never calls Pinecone.",
          chips: [pineconeIdle],
        },
        exactWords,
        pushStep(lines.nudge),
        answerStep("The inbox card takes a reason."),
      ],
      sibling: {
        title: "The same wake also sees Gas over budget.",
        body: "That is a second check-in, with its own button. Dining is one of the places the gas money could come from.",
        quote: lines.overBudget,
      },
    },
    {
      id: "streaming",
      number: "02",
      label: "Another streaming bill",
      title: "How a renewal becomes a question.",
      lede: "The homepage sets HBO next to a Netflix charge and asks what needs both. That comparison is the explainer. The renewal path asks about HBO alone.",
      merchant: "HBO",
      receipt: "$15.99",
      curated: lines.curatedHbo,
      curatedNote: "Explainer dialogue. Netflix’s $15.49 is a streaming purchase in the budget month. The live renewal does not read it.",
      live: lines.hbo,
      liveNote: "The renewal check-in, as the inbox shows it. The service, the price, and the date come from the register.",
      answers: ["Keep this month"],
      answerNote: "Keeping it records this occurrence so Julius does not ask again. It does not cancel HBO, and it does not change the Box file.",
      steps: [
        sprite,
        {
          title: "Box reads the renewal from the register.",
          body: "Renewals live in the Box register file, separate from the budget. HBO renews on November 29, 2026, four days after this example, inside a seven-day window. YNAB and the Box budget file are not read for this question.",
          chips: [{ label: "Box" }],
        },
        {
          title: "The app writes a renewal check-in.",
          body: "A notice due inside the window, and not already kept, becomes the prompt. The sentence is the service, the price, the date, and a question. It does not add up the other streaming charges.",
          chips: [],
        },
        {
          title: "Pinecone stays out, and so does category ranking.",
          body: "A renewal is not an uncategorized purchase. Pinecone is not called. Nothing has to pick a category.",
          chips: [pineconeIdle],
        },
        exactWords,
        pushStep(lines.nudge),
        answerStep("“Keep this month” is the only button on the inbox card."),
      ],
    },
    {
      id: "reallocation",
      number: "03",
      label: "The category that ran over",
      title: "How an overage becomes a question.",
      lede: "The homepage sets a gas overage next to two categories with money left and asks which one pays. That lineup is the explainer. The check-in names the overage and asks how to cover it. Moving the money is yours to do.",
      merchant: lines.reallocation.over.name,
      receipt: `${lines.reallocation.over.amount} over`,
      receiptNote: "The overage in this example",
      curated: lines.curatedGas,
      curatedNote: `Explainer dialogue. ${demoName} chose Fun money and Dining as the ones that can give. The budget data has no discretionary flag.`,
      live: lines.overBudget,
      liveNote: "The over-budget check-in, as the inbox shows it. The category, the amount, and the last charge come from the budget.",
      answers: ["Save answer", "Acknowledge"],
      answerNote: "Type your plan as the reason, such as “Take it from Fun money.” Save answer keeps it in Julius’s inbox. Box and YNAB are not updated.",
      steps: [
        sprite,
        {
          title: "Box or YNAB returns the month’s categories.",
          body: `${purchaseSource} Each category arrives with what it has left. Here Gas is ${lines.reallocation.over.amount} short, ${lines.reallocation.sources.map(({ name, left }) => `${name} has ${left} left`).join(", and ")}.`,
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "The app writes an over-budget check-in.",
          body: "A category below zero becomes one check-in for the month. It names the category, the amount, and the latest charge filed there. It does not pick a category to take from.",
          chips: [],
        },
        {
          title: "Pinecone is not called.",
          body: "Every gas charge already has a category, so there is no similar purchase to look up.",
          chips: [pineconeIdle],
        },
        exactWords,
        pushStep(lines.nudge),
        answerStep("The inbox card takes a reason, so you can say where the money comes from."),
        {
          title: "Ask him what is left.",
          body: "Ask in the chat, such as “What has money left?” Ollama gets every listed category with its remaining amount, up to 50. It is told to copy the amounts as written and do no arithmetic. It cannot move money.",
          chips: [{ label: "Web chat" }, { label: "Ollama" }],
        },
      ],
    },
    {
      id: "goals",
      number: "04",
      label: "The month that held",
      title: "How a good month stays quiet.",
      lede: "The homepage gives a month with nothing over budget a smile and a question. That scene is the explainer. Today the connectors reward a good month by not sending an over-budget card.",
      merchant: lines.goals.month,
      receipt: "On budget",
      receiptNote: "The month in this example",
      date: lines.goals.date,
      curated: lines.goals.text,
      curatedNote: `Explainer dialogue. The ${lines.goals.total} adds up what the ${lines.goals.count} sample categories have left. No check-in sends this message yet.`,
      liveTitle: "What the inbox says today",
      live: "1 check-in needs your answer. None of this gets cheaper sitting here.",
      liveNote: "The heading once you have answered the earlier cards. The one left is the HBO purchase. A good month adds nothing to it.",
      answers: [],
      answerNote: "Nothing. A category at zero or better gets no card, so there is no button.",
      steps: [
        sprite,
        {
          title: "Box or YNAB returns the month’s categories.",
          body: `${purchaseSource} Here you have already moved ${lines.reallocation.over.amount} from Fun money in your own budget. Gas has ${lines.goals.gasLeft} left, Fun money has ${lines.goals.funLeft}, and all ${lines.goals.count} categories are at zero or better.`,
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "The app finds nothing over budget.",
          body: "Only a category below zero becomes an over-budget check-in. If the Gas card is still unanswered, this wake marks it resolved. The HBO renewal posted the day before, so it still gets its own purchase check-in.",
          chips: [],
        },
        {
          title: "Pinecone and Ollama are not called for this.",
          body: "Every charge has a category, and a card that does not exist has no sentence to replace.",
          chips: [pineconeIdle, ollamaIdle],
        },
        {
          title: "Ask him how it went.",
          body: "Ask in the chat, such as “How did we do?” Ollama gets each listed category with its remaining amount, up to 50, and answers from those. It is told to do no arithmetic, so do not expect a total.",
          chips: [{ label: "Web chat" }, { label: "Ollama" }],
        },
        {
          title: "The smile belongs to the homepage.",
          body: "The clip uses the same SVG face as the chat, turning from skeptical to pleased. With reduced motion, he is already smiling. In the chat itself, no budget result changes his face yet.",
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
          body: "The question goes to the app on your Sprite or your computer. Nothing is precomputed.",
          chips: [{ label: "Web chat" }],
        },
        {
          title: "Box or YNAB is read again.",
          body: `${purchaseSource} Each question reads it fresh. Ollama gets up to 30 purchases, up to 50 categories with what each has left, and the open check-ins.`,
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
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'">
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
