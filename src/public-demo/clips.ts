import { answerInInbox } from "../changes";
import { renderAssistantContent } from "../chat-rich";
import { demoName } from "../demo-person";
import { escapeHtml } from "../page";
import { nudge } from "../reachout";
import type { JuliusFace } from "./brand/rig/julius-face.js";
import { monthEndMoment } from "./moments";
import { renderPhone, type ClipParts, type Phone } from "./phone";
import type { createSavingsDemo } from "./scenarios";
import type { StoryId } from "./story-routes";

/**
 * Looping mockups of the chat for the homepage stories, in a browser or on a phone. The motion is CSS
 * keyframes in clips.css; landing.ts only plays the face's cues, pauses clips that are off screen, and runs the Pause button.
 * Every element's resting style is the last frame, so reduced motion shows the finished conversation.
 */
interface SlipRow {
  label: string;
  amount: string;
  /** Replaces the amount once the answer is in. */
  settled?: string;
  /** Percent of the track. `moved` drains and `over` settles once the answer is in. */
  bar?: { kept: number; moved?: number; over?: number };
  checked?: boolean;
  total?: boolean;
}

/** A face and when he makes it: percent of the timeline in a clip, milliseconds into a line in the hero. */
export type Cue = readonly [at: number, expression: JuliusFace["expression"]];

export function cueList(cues: readonly Cue[]): string {
  return cues.map((cue) => cue.join(" ")).join(",");
}

/** The inbox ticket at the end of a clip. The first button is the one pressed. */
interface Desk {
  note: string;
  buttons: readonly [string, string?];
  result: string;
}

export interface Clip {
  id: StoryId;
  /** What his face does, matched to what is on screen. The last one is the resting face. */
  cues: readonly Cue[];
  /** What happens before Julius speaks, for people who cannot see the clip. A phone's notification comes first. */
  opening: string;
  slipTitle?: string;
  settledTitle?: string;
  rows?: readonly SlipRow[];
  /** A push notification opens the chat on a phone. */
  phone?: Phone;
  /** Julius's question. Absent when you ask first. */
  prompt?: string;
  reply: string;
  /** What Julius says back. A question to approve is the app's own sentence. Anything else is scripted. */
  closer?: string;
  /** Where the answer is recorded. The chat saves nothing, so every decision ends in the inbox. */
  desk?: Desk;
  /** A chat answer with tables and charts, instead of a spoken one. */
  answer?: string;
  /** What the slip shows once the answer is in. */
  ending?: string;
  /** Julius smiles. Only for a month that finished on budget. */
  pleased?: boolean;
}

function attribute(value: string): string {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

function renderBar({ kept, moved = 0, over = 0 }: NonNullable<SlipRow["bar"]>): string {
  return `<svg class="clip-bar" viewBox="0 0 100 6" preserveAspectRatio="none">
              <rect class="clip-track" width="100" height="6"/>
              <rect class="clip-kept" width="${kept}" height="6"/>${moved ? `
              <rect class="clip-moved" x="${kept}" width="${moved}" height="6"/>` : ""}${over ? `
              <rect class="clip-over" x="${kept}" width="${over}" height="6"/>` : ""}
            </svg>`;
}

function swap(before: string, after?: string): string {
  return after === undefined ? `<span>${before}</span>`
    : `<span class="clip-swap"><span class="clip-before">${before}</span><span class="clip-after">${after}</span></span>`;
}

function renderRow(row: SlipRow, start: number): string {
  return `<li class="in-${start}${row.total ? " clip-total" : ""}">
            <span>${row.checked ? '<i class="clip-check">✓</i> ' : ""}${escapeHtml(row.label)}</span>${swap(row.amount, row.settled)}${row.bar ? `
            ${renderBar(row.bar)}` : ""}
          </li>`;
}

/** Mood labels follow chat-ui.js: ready, keeping an eye out, thinking while you type and wait, then back. */
function moodLabels(clip: Clip): string {
  const label = (window: string, text: string) => `<span class="${window}">${text}</span>`;
  const ledger = "Keeping an eye on the ledger";
  const checking = "Checking the register…";
  if (clip.pleased) return label("w-0-20", "Ready when you are") + label("w-20-60", "Now that’s under budget") + label("w-60-74", checking);
  if (clip.answer) {
    return label("d-ready", "Ready when you are") + label("d-typing", "Thinking…")
      + label("d-checking", checking) + label("d-ledger", ledger);
  }
  const opening = clip.phone ? label("w-0-20", "Ready when you are") + label("w-20-46", ledger) : label("w-0-46", ledger);
  return opening + label("w-46-60", "Thinking…") + label("w-60-74", checking);
}

/** The chat's own table, chart, and tidbits. Bars become SVG because the page's policy blocks style attributes. */
function richAnswer(text: string): string {
  return renderAssistantContent(text).replaceAll(
    /<span class="ui-chart-bar" data-slot="chart-bar" style="--pct:([\d.]+)%;--i:\d+"><\/span>/g,
    (_, percent: string) => `<svg class="ui-chart-bar" viewBox="0 0 100 6" preserveAspectRatio="none"><rect width="${percent}" height="6"/></svg>`,
  );
}

/** The register slip. On a phone it waits for the app to open. */
function renderSlip(clip: Clip): string {
  if (!clip.rows) return "";
  const first = clip.phone ? 20 : 4;
  const step = clip.rows.length > 4 ? 3 : 6;
  return `<div class="clip-slip in-${first}">
            <p class="clip-slip-title">${swap(clip.slipTitle ?? "", clip.settledTitle)}</p>
            <ul>
          ${clip.rows.map((row, index) => renderRow(row, first + index * step)).join("\n          ")}
            </ul>
          </div>`;
}

function renderThread(clip: Clip): string {
  const thinking = '<p class="clip-julius clip-thinking"><i></i><i></i><i></i><span>Checking the ledger…</span></p>';
  const you = `<p class="clip-you in-61">${escapeHtml(clip.reply)}</p>`;
  return clip.answer ? `<div class="clip-scroll">
                ${you}
                <div class="clip-answer">
                  ${thinking}
                  <div class="clip-julius clip-rich">${richAnswer(clip.answer)}</div>
                </div>
              </div>` : `<p class="clip-julius in-20">${escapeHtml(clip.prompt ?? "")}</p>
              ${you}
              <div class="clip-answer">
                ${thinking}
                <p class="clip-julius in-74">${escapeHtml(clip.closer ?? "")}</p>
              </div>`;
}

function renderDesk({ note, buttons: [press, other], result }: Desk): string {
  return `
            <div class="clip-desk in-78"><b>Inbox</b>${swap(
              `<span class="clip-desk-note">${escapeHtml(note)}</span><i class="clip-press">${escapeHtml(press)}</i>${other ? `<i>${escapeHtml(other)}</i>` : ""}`,
              `<i class="clip-check">✓</i> ${escapeHtml(result)}`,
            )}</div>`;
}

function renderParts(clip: Clip, waiting: number): ClipParts {
  return {
    face: `<div class="clip-arch"><i class="clip-ring"></i><julius-face expression="${clip.cues.at(-1)![1]}" idle stylesheet="/face.css" decorative><img src="${clip.pleased ? "/julius-pleased.svg" : "/julius.png"}" alt="" width="184" height="184"></julius-face></div>`,
    mood: `<p class="clip-mood"><i class="clip-waves"><i></i><i></i><i></i></i><span class="clip-labels">${moodLabels(clip)}</span></p>`,
    slip: renderSlip(clip),
    thread: renderThread(clip),
    composer: (placeholder) => `<div class="clip-composer">
              <p><span class="clip-placeholder">${placeholder}</span><span class="clip-typed">${escapeHtml(clip.reply)}</span></p>
              <span class="clip-send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg></span>
            </div>`,
    desk: clip.desk ? renderDesk(clip.desk) : "",
    waiting,
  };
}

function renderBrowser({ face, mood, slip, thread, composer, desk, waiting }: ClipParts): string {
  return `<div class="clip-app">
          <div class="clip-rail">
            <p class="clip-bar-top"><b>Julius Money</b></p>
            ${face}
            ${mood}
            <p class="clip-views"><span>Inbox${waiting ? `<b>${waiting}</b>` : ""}</span><span class="clip-current">Chat</span></p>
          </div>
          ${slip}
          <div class="clip-canvas">
            <p class="clip-head"><b>Chat</b></p>
            <div class="clip-thread">
              <p class="clip-empty"><b>Welcome, ${demoName}.</b><span>Ask about the money. I read the register and answer from it.</span></p>
              ${thread}
            </div>
            ${composer("Ask Julius anything about your budget…")}${desk}
          </div>
          <span class="clip-cursor"><svg viewBox="0 0 24 24"><path d="M4 2v18l5-5 3.2 7 3-1.4L12 14h7z"/></svg></span>
        </div>`;
}

function describeClip(clip: Clip): string {
  return [
    clip.phone && `A notification lands on the ${clip.phone.screen} screen of ${demoName}’s phone. ${clip.phone.push} Tapping it opens the chat.`,
    clip.opening, clip.prompt && `Julius: ${clip.prompt}`, `${demoName}: ${clip.reply}`,
    clip.closer && `Julius: ${clip.closer}`,
    clip.desk && `In the inbox, ${demoName} presses ${clip.desk.buttons[0]}. ${clip.desk.result}`, clip.ending,
  ].filter(Boolean).join(" ");
}

export function renderClip(clip: Clip, caption: string, waiting = 0): string {
  const parts = renderParts(clip, waiting);
  const classes = ["clip", `clip-${clip.id}`, clip.phone && `clip-phone clip-on-${clip.phone.screen}`, clip.desk && "clip-decides"];
  return `<figure class="${classes.filter(Boolean).join(" ")}" data-clip data-cues="${cueList(clip.cues)}">
      <div class="clip-view" role="img" aria-label="${attribute(describeClip(clip))}">
        ${clip.phone ? renderPhone(clip.phone, parts) : renderBrowser(parts)}
      </div>
      <figcaption><span><span aria-hidden="true">✓</span> ${caption}</span><button type="button" class="quiet" data-motion-toggle="this clip" aria-label="Pause this clip" hidden>Pause</button></figcaption>
    </figure>`;
}

function dayName(date: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${date}T00:00:00Z`));
}

export function createClips(
  { sampleDate, renewals, budget, delivery, subscriptions, reallocation, goals, data }: ReturnType<typeof createSavingsDemo>,
): Record<StoryId, Clip> {
  const required = (text: string | undefined, label: string) => {
    if (!text) throw new Error(`Missing ${label} for a homepage clip.`);
    return text;
  };
  const monthEnd = monthEndMoment();
  // The clocks read seven past the hour because that is when the Worker wakes him (wrangler.heartbeat.toml).
  return {
    delivery: {
      id: "delivery",
      // The charge lands, then the look.
      cues: [[0, "welcome"], [20, "surprised"], [27, "skeptical"], [46, "thinking"], [74, "neutral"]],
      opening: "The register shows the DoorDash charge beside dinner at home.",
      phone: { screen: "lock", date: dayName(sampleDate), clock: "6:07", push: nudge(budget.length + renewals.length) + "." },
      slipTitle: "From the register",
      rows: [
        { label: delivery.payee, amount: delivery.spent },
        { label: "Dinner at home", amount: delivery.home },
        { label: "Could have kept", amount: delivery.kept, total: true },
      ],
      prompt: required(budget.find(({ text }) => text.includes(delivery.payee))?.text, "DoorDash prompt"),
      reply: "I’m cooking next time.",
      closer: "Make enough for lunch.",
      desk: { note: "“I’m cooking next time.”", buttons: ["Save answer"], result: "Answer saved." },
    },
    streaming: {
      id: "streaming",
      // Netflix alone is fine. The total is not.
      cues: [[0, "neutral"], [16, "surprised"], [23, "skeptical"], [46, "thinking"], [74, "skeptical"], [85, "neutral"]],
      opening: "The register lists a Netflix payment, then an HBO renewal, then what they cost together.",
      slipTitle: "From the register",
      rows: [
        ...subscriptions.rows.map(({ service, when, amount }) => ({ label: `${service}, ${when}`, amount })),
        { label: "For television", amount: subscriptions.total, total: true },
      ],
      prompt: required(renewals[0]?.text, "HBO prompt"),
      reply: "Keep it. I’m mid-series.",
      closer: `${subscriptions.approval.question} ${answerInInbox}`,
      desk: { note: "Needs your approval", buttons: ["Approve", "Deny"], result: subscriptions.approval.result },
    },
    reallocation: {
      id: "reallocation",
      // The gas bar passes its plan at 12%. Covering it lets him relax.
      cues: [[0, "neutral"], [12, "surprised"], [20, "concerned"], [46, "thinking"], [74, "concerned"], [85, "neutral"]],
      opening: `The gas bar runs past its ${reallocation.over.plan} plan while ${reallocation.sources.map(({ name }) => name).join(" and ")} still have money.`,
      slipTitle: "November so far",
      settledTitle: "After you approve",
      rows: [
        { label: reallocation.over.name, amount: `${reallocation.over.amount} over`, settled: "Covered", bar: { kept: reallocation.over.planShare, over: 100 - reallocation.over.planShare } },
        ...reallocation.sources.map(({ name, left, share, keptShare, remaining }) => ({
          label: name, amount: `${left} left`,
          ...(remaining === undefined ? {} : { settled: `${remaining} left` }),
          bar: { kept: keptShare, moved: share - keptShare },
        })),
      ],
      prompt: required(budget.find(({ kind }) => kind === "overbudget")?.text, "gas prompt"),
      reply: `Take it from ${reallocation.chosen.name}.`,
      closer: `${reallocation.approval.question} ${answerInInbox}`,
      desk: { note: "Needs your approval", buttons: ["Approve", "Deny"], result: reallocation.approval.result },
      ending: `After that, gas is covered and ${reallocation.chosen.name} has ${reallocation.chosen.remaining} left.`,
    },
    goals: {
      id: "goals",
      // The frown goes as the ticks add up.
      cues: [[0, "skeptical"], [10, "neutral"], [20, "pleased"], [46, "welcome"], [60, "thinking"], [74, "pleased"]],
      opening: `All ${goals.count} categories are ticked off for November, and Julius changes from a skeptical look to a smile.`,
      phone: { screen: "home", clock: "9:07", push: monthEnd.line },
      slipTitle: "November, closed",
      rows: goals.rows.map(({ name, left }) => ({ label: name, amount: left, checked: true })),
      prompt: monthEnd.message,
      reply: "So how much is left?",
      closer: goals.text,
      pleased: true,
    },
    data: {
      id: "data",
      // Gas over, then the balances, then the charges worth a second look.
      cues: [[0, "welcome"], [8, "thinking"], [32, "concerned"], [48, "neutral"], [67, "skeptical"]],
      opening: `${demoName} asks in the chat.`,
      reply: data.question,
      answer: data.answer,
      ending: `Julius answers with a sentence, a table of category balances, a bar chart with ${data.over.name} marked over budget, and the top charge.`,
    },
  };
}
