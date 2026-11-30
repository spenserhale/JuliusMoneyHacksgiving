import type { budgetCheckIns, BudgetSnapshot } from "@julius-money/core";
import { escapeHtml } from "../page";
import { storyRoutes } from "./story-routes";

type Renewal = { key: string; text: string };
type BudgetPrompt = ReturnType<typeof budgetCheckIns>[number];
type Categories = BudgetSnapshot["categories"];

interface Story {
  id: string;
  scenario: string;
  number: string;
  label: string;
  title: string;
  explanation: string;
  merchant: string;
  receipt: string;
  receiptNote: string;
  prompt: string;
  reply: string;
  outcomeLabel: string;
  outcome: string;
  outcomeNote: string;
}

function storyPath(id: string): string {
  const route = storyRoutes.find((item) => item.id === id);
  if (!route) throw new Error(`No use-case page for ${id}.`);
  return route.path;
}

function renderStory(story: Story): string {
  return `<section class="story wrap" id="${story.id}" data-story data-scenario="${story.scenario}" aria-labelledby="${story.id}-title">
    <div class="story-copy">
      <p class="story-number"><span>${story.number}</span> ${story.label}</p>
      <h2 id="${story.id}-title">${story.title}</h2>
      <p class="story-explanation">${story.explanation}</p>
      <a class="story-path" href="${storyPath(story.id)}">How the connectors do this <span aria-hidden="true">→</span></a>
      <div class="story-outcome">
        <span class="small-label">${story.outcomeLabel}</span>
        <strong>${story.outcome}</strong>
        <p>${story.outcomeNote}</p>
      </div>
    </div>
    <div class="app-scene" aria-label="${story.merchant} example conversation">
      <div class="scene-topbar">
        <div class="scene-avatar" aria-hidden="true"><img src="/julius.png" alt="" width="48" height="48" loading="lazy"></div>
        <div><strong>Julius</strong><span>Your money has company.</span></div>
        <span class="scene-example">Example</span>
      </div>
      <div class="scene-body">
        <div class="purchase-receipt">
          <span class="small-label">${story.receiptNote}</span>
          <div><strong>${story.merchant}</strong><b>${story.receipt}</b></div>
        </div>
        <div class="message message-julius">
          <span class="message-author">Julius</span>
          <p>${escapeHtml(story.prompt)}</p>
        </div>
        <div class="message message-person">
          <span class="message-author">You</span>
          <p>${story.reply}</p>
        </div>
        <p class="scene-caption"><span aria-hidden="true">✓</span> You make the call. Julius asks before it slips by.</p>
      </div>
    </div>
  </section>`;
}

export function renderPublicDemo(
  sampleDate: string,
  renewals: Renewal[],
  budget: BudgetPrompt[],
  _categories: Categories,
): string {
  const canonical = "https://hacksgiving.julius.money/";
  const repository = "https://github.com/spenserhale/JuliusMoneyHacksgiving";
  const description = "Meet Julius Money: a stern, practical voice for keeping more of your money. See delivery, coffee, and subscription check-ins, then try the demo.";
  const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" })
    .format(new Date(`${sampleDate}T00:00:00Z`));
  const stories: Story[] = [
    {
      id: "delivery", scenario: "doordash", number: "01", label: "The delivery order",
      title: "Dinner has a cheaper address.",
      explanation: "A delivery charge is easy to forget once dinner arrives. Julius puts a home-cooked alternative beside it, so the next order becomes a choice.",
      merchant: "DoorDash", receipt: "$22.00", receiptNote: "Purchase spotted",
      prompt: budget.find(({ text }) => text.includes("DoorDash"))?.text ?? "",
      reply: "All right. I’m cooking next time.",
      outcomeLabel: "Potentially kept next time", outcome: "$16.00",
      outcomeNote: "A $6.00 chicken, rice, and green bean dinner in this example.",
    },
    {
      id: "coffee", scenario: "starbucks", number: "02", label: "The coffee run",
      title: "The coffee maker has a job.",
      explanation: "Julius notices the small charges, too. He prices the coffee you could make at home, then lets you decide whether the trip was worth it.",
      merchant: "Starbucks", receipt: "$6.75", receiptNote: "Purchase spotted",
      prompt: budget.find(({ text }) => text.includes("Starbucks"))?.text ?? "",
      reply: "Tomorrow’s cup comes from home.",
      outcomeLabel: "Potentially kept per cup", outcome: "$6.15",
      outcomeNote: "Coffee and milk for a $0.60 home latte in this example.",
    },
    {
      id: "streaming", scenario: "streaming", number: "03", label: "Another streaming bill",
      title: "Two subscriptions. One question.",
      explanation: "A renewal doesn’t arrive alone. Julius sees the Netflix payment already in the register and asks what the next HBO charge is buying you.",
      merchant: "HBO", receipt: "$15.99", receiptNote: "Upcoming renewal",
      prompt: renewals.find(({ text }) => text.includes("HBO"))?.text ?? "",
      reply: "I’m watching a series. Keep it this month.",
      outcomeLabel: "Combined monthly cost", outcome: "$31.48",
      outcomeNote: "HBO plus the $15.49 already paid to Netflix. Your reason matters.",
    },
  ];

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'">
  <meta name="referrer" content="no-referrer">
  <meta name="description" content="${description}">
  <meta property="og:title" content="Julius Money · Keep your money">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <title>Julius Money · Hacksgiving demo</title>
  <link rel="canonical" href="${canonical}">
  <link rel="icon" href="/favicon.png" type="image/png">
  <link rel="stylesheet" href="/demo.css">
  <script src="/landing.js" type="module"></script>
</head>
<body class="submission">
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="masthead landing-masthead">
    <nav class="wrap" aria-label="Main navigation">
      <a class="brand" href="/" aria-label="Julius Money home"><img src="/julius.png" width="38" height="38" alt="">Julius Money</a>
      <div class="nav-links"><a href="#how-it-works">How it works</a><a href="#try-it">Try Julius <span aria-hidden="true">↗</span></a></div>
    </nav>
  </header>
  <main id="main">
    <header class="landing-hero wrap">
      <div class="hero-copy">
        <p class="kicker"><span class="edition-dot" aria-hidden="true"></span> Built for Fly.io Hacksgiving</p>
        <h1>You worked<br>for that <span>money.</span></h1>
        <p class="hero-lede">Meet Julius. A stern father figure for your spending, with a practical way to keep more of what you earn.</p>
        <a class="text-link hero-scroll" href="#delivery">See what he notices <span aria-hidden="true">↓</span></a>
      </div>
      <div class="hero-character">
        <p class="character-note">Someone’s watching<br>the dollars.</p>
        <div class="portrait-ring"><julius-face expression="skeptical" idle stylesheet="/face.css" label="Julius, keeping an eye on the household’s money"><img src="/julius.png" alt="Julius, keeping an eye on the household’s money" width="400" height="400"></julius-face></div>
        <div class="character-quote"><span class="small-label">Julius has entered the chat</span><p>“Are we using the kitchen next time?”</p></div>
      </div>
    </header>
    <div class="story-rail">
      <nav class="wrap" aria-label="Example scenarios">
        <span class="rail-label">A day with Julius</span>
        <a href="#delivery" data-story-link="delivery"><span>01</span> Delivery</a>
        <a href="#coffee" data-story-link="coffee"><span>02</span> Coffee</a>
        <a href="#streaming" data-story-link="streaming"><span>03</span> Streaming</a>
      </nav>
    </div>
    <div class="stories">${stories.map(renderStory).join("")}</div>
    <div class="example-disclosure wrap">
      <p>Scripted conversations for a fictional household · <time datetime="${sampleDate}">${date}</time></p>
      <p>Fictional USD prices. Home costs are sample ingredient estimates per serving, excluding equipment and time.</p>
    </div>
    <section class="how-section" id="how-it-works" aria-labelledby="how-title">
      <div class="wrap">
        <div class="how-intro"><p class="kicker">The app behind the attitude</p><h2 id="how-title">He reads. He asks.<br>You decide.</h2><p>Julius checks the register, catches spending that needs a second look, and starts a conversation. Your money still answers to you.</p></div>
        <ol class="how-steps">
          <li><span class="step-marker">01</span><h3>The register is in Box.</h3><p>Purchases, categories, and renewal notices give Julius the facts to work from.</p><span class="technology">Box</span></li>
          <li><span class="step-marker">02</span><h3>He shows up to check.</h3><p>A scheduled wake on a Sprite checks what’s new and what’s coming due.</p><span class="technology">Fly.io Sprites</span></li>
          <li><span class="step-marker">03</span><h3>You hear from Julius.</h3><p>Ollama gives the check-in its voice. Answer on Telegram or try the web demo below.</p><span class="technology">Ollama + Telegram</span></li>
        </ol>
      </div>
    </section>
    <section class="try-section" id="try-it" aria-labelledby="try-title">
      <div class="wrap">
        <p class="kicker">Your turn</p>
        <h2 id="try-title">Give him something<br>to talk about.</h2>
        <p class="try-intro">You’ve seen the examples. Now take Julius for a spin.</p>
        <div class="try-options">
          <article class="try-option hosted-option">
            <p class="small-label">No setup needed</p>
            <h3>Try in your browser.</h3>
            <p>Review the demo household’s spending and try a renewal or budget check-in. Your choices stay in this browser.</p>
            <a class="button-link" href="/web">Try the web demo <span aria-hidden="true">↗</span></a>
            <span class="option-footnote">Runs on the hosted demo account.</span>
          </article>
          <article class="try-option source-option">
            <p class="small-label">Make it yours</p>
            <h3>Run your own Julius.</h3>
            <p>Get the repository and follow the guided setup to connect your own accounts. Start locally or host on a Sprite.</p>
            <pre aria-label="Local setup commands"><code>bun install
bun run demo:setup local</code></pre>
            <a class="button-link outline-link" href="${repository}">View repository &amp; setup <span aria-hidden="true">↗</span></a>
          </article>
        </div>
      </div>
    </section>
  </main>
  <footer class="landing-footer wrap"><a class="brand" href="https://julius.money/">Julius Money</a><p>Earned money deserves a little supervision.</p><a href="https://docs.julius.money/">Documentation <span aria-hidden="true">↗</span></a></footer>
</body>
</html>`;
}
