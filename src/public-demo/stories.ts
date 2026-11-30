import { budgetCheckIns, selectDueRenewalCheckIns } from "@julius-money/core";
import { escapeHtml } from "../page";
import { renewalPromptText, renewalWindowDays } from "../renewal-copy";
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
  curated: string;
  curatedNote: string;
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
    starbucks: purchase("starbucks-2026-11-25"),
    overBudget: required(purchases.find((item) => item.kind === "overbudget")?.text, "dining over budget"),
    hbo: required(due[0] ? renewalPromptText(due[0]) : undefined, "HBO renewal"),
    curatedDoor: required(demo.budget.find((item) => item.key.includes("doordash-2026-11-25"))?.text, "DoorDash explainer"),
    curatedCoffee: required(demo.budget.find((item) => item.key.includes("starbucks-2026-11-25"))?.text, "Starbucks explainer"),
    curatedHbo: required(demo.renewals[0]?.text, "HBO explainer"),
  };
}

const sprite: Step = {
  title: "A Sprite wakes and asks for the register.",
  body: "The check runs on a Fly.io Sprite. The Sprite stores a connector id or a gateway address. Box, YNAB, Ollama, the decision model, and Telegram keep their credentials in Sprites connectors.",
  chips: [{ label: "Fly.io Sprites" }],
};

const pineconeIdle: Chip = { label: "Pinecone", idle: true };

function decisionStep(closing: string): Step {
  return {
    title: "Ollama may replace one sentence.",
    body: `Ollama, through its connector, may replace “${closing}” with a new sentence of at most ten words. That sentence cannot name the payee, an amount, or a person. The receipt stays exact. A decision model can reject a sentence the receipt does not support. TypeSafe, Ollama Cloud, or a local Ollama model can fill that role. If the model is down or the sentence is rejected, the template is what gets sent.`,
    chips: [{ label: "Ollama" }, { label: "Decision model" }],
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
      liveNote: "The purchase check-in for a categorized charge less than three days old. Ollama may replace only “Somebody has to answer for this one.” The question stays “Did it fit the plan?”",
      answers: ["Yes, it fit", "No"],
      answerNote: "Telegram buttons on a purchase check-in. The answer is saved in Julius’s inbox. Box, YNAB, and the register are not updated.",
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
        decisionStep("Somebody has to answer for this one."),
        {
          title: "Telegram asks you.",
          body: "The bot token stays in a connector. Slack can take Telegram’s place. On the public web demo, the same kind of choice stays in the browser.",
          chips: [{ label: "Telegram" }],
        },
      ],
      sibling: {
        title: "The same wake also sees Dining over budget.",
        body: "That is a second check-in. The charge it names is this DoorDash order. Its button is Acknowledge.",
        quote: lines.overBudget,
      },
    },
    {
      id: "coffee",
      number: "02",
      label: "The coffee run",
      title: "How a coffee becomes a question.",
      lede: "The homepage prices a latte against the coffee maker. That home cost is sample copy. The connectors see a Dining charge and ask if it fit the plan.",
      merchant: "Starbucks",
      receipt: "$6.75",
      curated: lines.curatedCoffee,
      curatedNote: "Explainer dialogue. The $0.60 latte is a sample ingredient estimate per serving, excluding the machine and the time.",
      live: lines.starbucks,
      liveNote: "The purchase check-in. Ollama may replace only “Somebody has to answer for this one.”",
      answers: ["Yes, it fit", "No"],
      answerNote: "The answer stays in Julius’s inbox. Nothing is written back to the budget.",
      steps: [
        sprite,
        {
          title: "Box or YNAB returns the Starbucks charge.",
          body: `${purchaseSource} In this example it is USD 6.75 at Starbucks on 2026-11-25, already filed under Dining.`,
          chips: [{ label: "Box or YNAB" }],
        },
        {
          title: "The app writes a purchase check-in.",
          body: "Same rule as the delivery order: categorized, and less than three days old. The receipt names Starbucks and the amount. It does not mention a home latte.",
          chips: [],
        },
        {
          title: "Pinecone is not called.",
          body: "Starbucks already has a category, so there is no similar-purchase block to attach. Pinecone only joins an uncategorized or stale charge, and only on a Sprite where it is turned on.",
          chips: [pineconeIdle],
        },
        decisionStep("Somebody has to answer for this one."),
        {
          title: "Telegram asks you.",
          body: "Two buttons, same as any other purchase. The same wake also sends the DoorDash purchase check-in. Slack can take Telegram’s place.",
          chips: [{ label: "Telegram" }],
        },
      ],
      sibling: {
        title: "Dining is over, and the card still names DoorDash.",
        body: "Both charges share a date. The over-budget check-in cites the first one it records, which is DoorDash. Starbucks still gets its own purchase question. The over-budget button is Acknowledge.",
        quote: lines.overBudget,
      },
    },
    {
      id: "streaming",
      number: "03",
      label: "Another streaming bill",
      title: "How a renewal becomes a question.",
      lede: "The homepage sets HBO next to a Netflix charge and asks what needs both. That comparison is the explainer. The renewal path asks about HBO alone.",
      merchant: "HBO",
      receipt: "$15.99",
      curated: lines.curatedHbo,
      curatedNote: "Explainer dialogue. Netflix’s $15.49 is a streaming purchase in the budget month. The live renewal does not read it.",
      live: lines.hbo,
      liveNote: "Ollama may replace the ending. An accepted sentence becomes that sentence plus “Still using it?” The service, the price, and the date stay.",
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
          body: "A renewal is not an uncategorized purchase. Pinecone is not called. The decision model does not pick a category. It can still reject an Ollama sentence the receipt does not support.",
          chips: [pineconeIdle],
        },
        {
          title: "Ollama may change the closing.",
          body: "The template ends with “Are you still using it? It does not cancel itself.” An accepted sentence replaces that ending and leaves the HBO receipt untouched.",
          chips: [{ label: "Ollama" }, { label: "Decision model" }],
        },
        {
          title: "Telegram offers one button.",
          body: "“Keep this month” is the only button. Slack can take Telegram’s place. On the public web demo, a renewal choice stays in the browser.",
          chips: [{ label: "Telegram" }],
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
      <div class="nav-links"><a href="/#${story.id}">Back to this story</a><a href="/web">Try Julius <span aria-hidden="true">↗</span></a></div>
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
            <span class="small-label">The charge in this example</span>
            <div><strong>${escapeHtml(story.merchant)}</strong><b>${escapeHtml(story.receipt)}</b></div>
          </div>
          <section class="path-card">
            <h2>On the homepage</h2>
            <blockquote>${escapeHtml(story.curated)}</blockquote>
            <p>${escapeHtml(story.curatedNote)}</p>
          </section>
          <section class="path-card path-live">
            <h2>What the check-in says</h2>
            <blockquote>${escapeHtml(story.live)}</blockquote>
            <p>${escapeHtml(story.liveNote)}</p>
          </section>
          <section class="path-card">
            <h2>What you can press</h2>
            <ul class="path-answers">${story.answers.map((answer) => `<li>${escapeHtml(answer)}</li>`).join("")}</ul>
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
      <p class="path-disclosure">Fictional household · <time datetime="${sampleDate}">${escapeHtml(new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${sampleDate}T00:00:00Z`)))}</time>. The homepage prices are sample estimates. The check-in sentences are the ones this register produces.</p>
    </article>
  </main>
  <footer class="landing-footer wrap"><a class="brand" href="https://julius.money/">Julius Money</a><p>Earned money deserves a little supervision.</p><a href="https://docs.julius.money/">Documentation <span aria-hidden="true">↗</span></a></footer>
</body>
</html>`;
}

/** Static HTML for the three use-case pages, keyed by built file name. */
export function renderStoryPages(): Record<string, string> {
  const sampleDate = sampleFacts().sampleDate;
  const stories = pages();
  return Object.fromEntries(stories.map((story) => {
    const file = storyRoutes.find((item) => item.id === story.id)!.file;
    const siblings = stories.filter((other) => other.id !== story.id);
    return [file, renderStoryPage(story, siblings, sampleDate)];
  }));
}
