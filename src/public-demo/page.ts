import { demoName } from "../demo-person";
import { createClips, cueList, renderClip, type Clip, type Cue } from "./clips";
import { judgeOrigin } from "./proxy";
import { pagePolicy } from "./policy";
import type { createSavingsDemo } from "./scenarios";
import { storyRoutes, type StoryId } from "./story-routes";

interface Story {
  id: StoryId;
  scenario: string;
  number: string;
  label: string;
  title: string;
  explanation: string;
  outcomeLabel: string;
  outcome: string;
  outcomeNote: string;
  /** Closing line under the clip. */
  caption?: string;
}

function storyPath(id: StoryId): string {
  const route = storyRoutes.find((item) => item.id === id);
  if (!route) throw new Error(`No use-case page for ${id}.`);
  return route.path;
}

function renderStory(story: Story, clip: Clip, waiting: number): string {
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
    ${renderClip(clip, story.caption ?? `${demoName} makes the call. Julius asks before it slips by.`, clip.pleased ? 0 : waiting)}
  </section>`;
}

/** What he says in the hero, and what his face does with it. Each line is one or two sentences he says in its clip. */
function heroLines(clips: ReturnType<typeof createClips>, { subscriptions, reallocation, goals }: ReturnType<typeof createSavingsDemo>) {
  const sentences = (id: StoryId) => {
    // On budget, he asks after the month-end message.
    const all = (id === "goals" ? goals.text : clips[id].prompt)?.split(/(?<=[.?!]) /) ?? [];
    if (!all.at(-1)?.endsWith("?")) throw new Error(`The ${id} line must end with its question.`);
    return all;
  };
  const question = (id: StoryId) => sentences(id).at(-1)!;
  const renewal = subscriptions.rows.at(-1)!;
  const lines: { label: string; said: string; cues: Cue[] }[] = [
    { label: "Julius has entered the chat", said: sentences("delivery").at(-2)!, cues: [[0, "welcome"], [1300, "skeptical"]] },
    { label: `${renewal.service} renews for ${renewal.amount}`, said: question("streaming"), cues: [[0, "thinking"], [1900, "skeptical"]] },
    { label: `${reallocation.over.name} is over by ${reallocation.over.amount}`, said: sentences("reallocation").slice(-2).join(" "), cues: [[0, "surprised"], [1500, "concerned"]] },
    { label: `On budget, ${goals.total} left`, said: question("goals"), cues: [[0, "neutral"], [900, "pleased"]] },
  ];
  return lines;
}

export function renderPublicDemo(demo: ReturnType<typeof createSavingsDemo>): string {
  const { sampleDate, delivery, subscriptions, reallocation, goals, data } = demo;
  const clips = createClips(demo);
  const quotes = heroLines(clips, demo).map(({ label, said, cues }, index) =>
    `<div class="quote-line" data-cues="${cueList(cues)}"${index ? "" : " data-current"}><span class="small-label">${label}</span><p>“${said}”</p></div>`).join("");
  const canonical = "https://hacksgiving.julius.money/";
  const repository = "https://github.com/spenserhale/JuliusMoneyHacksgiving";
  const description = "Meet Julius Money: a stern, practical voice for keeping more of your money. See delivery, subscription, and over-budget check-ins, the month that gets a smile out of him, and charts in the chat.";
  const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" })
    .format(new Date(`${sampleDate}T00:00:00Z`));
  const stories: Story[] = [
    {
      id: "delivery", scenario: "doordash", number: "01", label: "The delivery order",
      title: "Dinner has a cheaper address.",
      explanation: `A delivery charge is easy to forget once dinner arrives. Julius puts a home-cooked alternative beside it, so ${demoName}’s next order becomes a choice.`,
      outcomeLabel: "Potentially kept next time", outcome: delivery.kept,
      outcomeNote: `A ${delivery.home} chicken, rice, and green bean dinner in this example.`,
    },
    {
      id: "streaming", scenario: "streaming", number: "02", label: "Another streaming bill",
      title: "Two subscriptions. One question.",
      explanation: `A renewal doesn’t arrive alone. Julius sees the Netflix payment already in the register and asks ${demoName} what the next HBO charge is buying.`,
      outcomeLabel: "Combined monthly cost", outcome: subscriptions.total,
      outcomeNote: `HBO plus the ${subscriptions.rows[0]!.amount} already paid to Netflix. ${demoName} approves keeping it, and only then does Julius write it down.`,
    },
    {
      id: "reallocation", scenario: "reallocation", number: "03", label: "The category that ran over",
      title: "Gas ran over. Something else gives.",
      explanation: `The car took ${reallocation.over.spent} of a ${reallocation.over.plan} gas budget. That money comes from somewhere. Julius looks for spending that can wait, shows what is left there, and asks ${demoName} to pick.`,
      outcomeLabel: `${reallocation.chosen.name} after covering gas`, outcome: reallocation.chosen.remaining,
      outcomeNote: `Gas is covered, and the month’s total plan stays the same. Julius asks to move the ${reallocation.over.amount}, and nothing moves until ${demoName} approves.`,
    },
    {
      id: "goals", scenario: "goals", number: "04", label: "The month that held",
      title: "On budget. He noticed that, too.",
      explanation: `Gas got covered, HBO renewed, and nothing finished below zero. Julius says so before the month ends, drops the frown, and asks ${demoName} where the rest goes.`,
      outcomeLabel: `Left at the end of ${goals.month}`, outcome: goals.total,
      outcomeNote: `All ${goals.count} categories at zero or better, after the choices above and the HBO renewal. Assumes nothing else was bought.`,
      caption: `${demoName} kept it. That’s the face for it.`,
    },
    {
      id: "data", scenario: "data", number: "05", label: "The numbers, drawn",
      title: "Ask for the numbers. See them.",
      explanation: `${demoName} asks what is left. Julius answers with a table, a chart, and the charges worth a second look, all from the register he already reads.`,
      outcomeLabel: `${data.over.name}, over budget`, outcome: data.over.amount,
      outcomeNote: "The one copper bar. Everything in green still has money in it.",
      caption: "He copies the amounts. The chat flags one the register does not have.",
    },
  ];

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${pagePolicy("'none'")}">
  <meta name="referrer" content="no-referrer">
  <meta name="description" content="${description}">
  <meta property="og:title" content="Julius Money · Keep your money">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <title>Julius Money · Hacksgiving demo</title>
  <link rel="canonical" href="${canonical}">
  <link rel="icon" href="/favicon.png" type="image/png">
  <link rel="stylesheet" href="/demo.css">
  <link rel="stylesheet" href="/clips.css">
  <script src="/landing.js" type="module"></script>
</head>
<body class="submission">
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="masthead landing-masthead">
    <nav class="wrap" aria-label="Main navigation">
      <a class="brand" href="/" aria-label="Julius Money home"><img src="/julius.png" width="38" height="38" alt="">Julius Money</a>
      <div class="nav-links"><a href="#how-it-works">How it works</a><a href="https://docs.julius.money/">Docs</a><a href="#try-it">Try Julius <span aria-hidden="true">↗</span></a></div>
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
      <div class="hero-character" data-hero>
        <p class="character-note">Someone’s watching<br>the dollars.</p>
        <div class="portrait-ring"><julius-face expression="skeptical" idle stylesheet="/face.css" label="Julius, keeping an eye on the household’s money"><img src="/julius.png" alt="Julius, keeping an eye on the household’s money" width="400" height="400"></julius-face></div>
        <div class="character-quote">${quotes}<button type="button" data-motion-toggle="Julius" aria-label="Pause Julius" hidden>Pause</button></div>
      </div>
    </header>
    <div class="story-rail">
      <nav class="wrap" aria-label="Example scenarios">
        <span class="rail-label">${demoName}’s month with Julius</span>
        <a href="#delivery" data-story-link="delivery"><span>01</span> Delivery</a>
        <a href="#streaming" data-story-link="streaming"><span>02</span> Subscriptions</a>
        <a href="#reallocation" data-story-link="reallocation"><span>03</span> Over budget</a>
        <a href="#goals" data-story-link="goals"><span>04</span> Goals met</a>
        <a href="#data" data-story-link="data"><span>05</span> View data</a>
      </nav>
    </div>
    <div class="stories">${stories.map((story) => renderStory(story, clips[story.id], demo.budget.length + demo.renewals.length)).join("")}</div>
    <div class="example-disclosure wrap">
      <p>Illustrated clips of the chat with scripted conversations for ${demoName}, a fictional person · <time datetime="${sampleDate}">${date}</time></p>
      <p>Fictional USD prices and budget amounts. The dinner cost is a sample ingredient estimate per serving, excluding equipment and time.</p>
    </div>
    <section class="how-section" id="how-it-works" aria-labelledby="how-title">
      <div class="wrap">
        <div class="how-intro"><p class="kicker">The app behind the attitude</p><h2 id="how-title">He reads. He asks.<br>You decide.</h2><p>Julius checks the register, catches spending that needs a second look, and starts a conversation. Your money still answers to you.</p></div>
        <ol class="how-steps">
          <li><span class="step-marker">01</span><h3>The budget is in Box or YNAB.</h3><p>Purchases, categories, and renewal notices give Julius the facts to work from.</p><span class="technology">Box or YNAB</span></li>
          <li><span class="step-marker">02</span><h3>He shows up to check.</h3><p>A Cloudflare Worker wakes his Sprite every hour, morning to night, to see what’s new and what’s coming due. TypeSafe checks each charge with no category against your own budget’s list, and you approve it.</p><span class="technology">Cloudflare + Fly.io Sprites + TypeSafe</span></li>
          <li><span class="step-marker">03</span><h3>You hear from Julius.</h3><p>A push notification says something is waiting. Ask about it in the web chat, where Ollama gives him his voice. With approvals on, he asks before he changes anything.</p><span class="technology">Web Push + Ollama</span></li>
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
            <p>Sign in as ${demoName}, in the same month as these stories. Answer check-ins, ask in chat, and catch up on charges with no category. You get your own copy.</p>
            <a class="button-link" href="${judgeOrigin}/web">Try the web demo <span aria-hidden="true">↗</span></a>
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
