import { renderAssistantContent } from "../chat-rich";
import { demoName } from "../demo-person";
import { escapeHtml } from "../page";
import { nudge } from "../reachout";
import type { createSavingsDemo } from "./scenarios";
import type { StoryId } from "./story-routes";

/**
 * Looping mockups of the chat for the homepage stories. The motion is CSS keyframes in clips.css;
 * landing.ts only poses the face, pauses clips that are off screen, and runs the Pause button.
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

export interface Clip {
  id: StoryId;
  /** What happens before Julius speaks, for people who cannot see the clip. */
  opening: string;
  slipTitle?: string;
  settledTitle?: string;
  rows?: readonly SlipRow[];
  /** A push notification opens the chat. */
  push?: string;
  /** Julius's question. Absent when you ask first. */
  prompt?: string;
  reply: string;
  /** A chat answer with tables and charts, instead of the saved reply. */
  answer?: string;
  /** What the slip shows once the answer is in. */
  ending?: string;
  /** Julius smiles. Only for a month that finished on budget. */
  pleased?: boolean;
}

/** The reply Julius already gives when he saves an answer. */
export const savedReply = "Wrote it down.";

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

/** Mood labels and poses follow chat-ui.js: welcome, skeptical, thinking while you type and wait, then back. */
function moods(clip: Clip): { cues: string; labels: string } {
  const label = (window: string, text: string) => `<span class="${window}">${text}</span>`;
  const ledger = "Keeping an eye on the ledger";
  if (clip.pleased) {
    return {
      cues: "0 skeptical,20 pleased",
      labels: label("w-0-20", ledger) + label("w-20-100", "Now that’s under budget"),
    };
  }
  if (clip.answer) {
    return {
      cues: "0 welcome,8 thinking,32 skeptical",
      labels: label("d-ready", "Ready when you are") + label("d-typing", "Thinking…")
        + label("d-checking", "Checking the register…") + label("d-ledger", ledger),
    };
  }
  const waiting = label("w-46-60", "Thinking…") + label("w-60-74", "Checking the register…");
  return clip.push
    ? { cues: "0 welcome,20 skeptical,46 thinking,74 skeptical", labels: label("w-0-20", "Ready when you are") + label("w-20-46", ledger) + waiting }
    : { cues: "0 skeptical,46 thinking,74 skeptical", labels: label("w-0-46", ledger) + waiting };
}

/** The chat's own table, chart, and tidbits. Bars become SVG because the page's policy blocks style attributes. */
function richAnswer(text: string): string {
  return renderAssistantContent(text).replaceAll(
    /<span class="ui-chart-bar" data-slot="chart-bar" style="--pct:([\d.]+)%;--i:\d+"><\/span>/g,
    (_, percent: string) => `<svg class="ui-chart-bar" viewBox="0 0 100 6" preserveAspectRatio="none"><rect width="${percent}" height="6"/></svg>`,
  );
}

export function renderClip(clip: Clip, caption: string, waiting = 0): string {
  const { cues, labels } = moods(clip);
  const rows = clip.rows ?? [];
  const first = clip.push ? 20 : 4;
  const step = rows.length > 4 ? 3 : 6;
  const name = `clip-${clip.id}`;
  const description = [
    clip.opening, clip.prompt && `Julius: ${clip.prompt}`, `${demoName}: ${clip.reply}`,
    clip.answer ? undefined : `Julius: ${savedReply}`, clip.ending,
  ].filter(Boolean).join(" ");
  const thinking = '<p class="clip-julius clip-thinking"><i></i><i></i><i></i><span>Checking the ledger…</span></p>';
  const you = `<p class="clip-you in-61">${escapeHtml(clip.reply)}</p>`;
  const thread = clip.answer ? `<div class="clip-scroll">
                ${you}
                <div class="clip-answer">
                  ${thinking}
                  <div class="clip-julius clip-rich">${richAnswer(clip.answer)}</div>
                </div>
              </div>` : `<p class="clip-julius in-20">${escapeHtml(clip.prompt ?? "")}</p>
              ${you}
              <div class="clip-answer">
                ${thinking}
                <p class="clip-julius in-74">${savedReply}</p>
              </div>`;
  return `<figure class="clip ${name}" data-clip data-cues="${cues}">
      <div class="clip-view" role="img" aria-label="${attribute(description)}">
        <div class="clip-app">
          <div class="clip-rail">
            <p class="clip-bar-top"><b>Julius Money</b></p>
            <div class="clip-arch"><i class="clip-ring"></i><julius-face expression="${clip.pleased ? "pleased" : "skeptical"}" stylesheet="/face.css" decorative><img src="${clip.pleased ? "/julius-pleased.svg" : "/julius.png"}" alt="" width="184" height="184"></julius-face></div>
            <p class="clip-mood"><i class="clip-waves"><i></i><i></i><i></i></i><span class="clip-labels">${labels}</span></p>
            <p class="clip-views"><span>Inbox${waiting ? `<b>${waiting}</b>` : ""}</span><span class="clip-current">Chat</span></p>
          </div>
${rows.length ? `          <div class="clip-slip in-${first}">
            <p class="clip-slip-title">${swap(clip.slipTitle ?? "", clip.settledTitle)}</p>
            <ul>
          ${rows.map((row, index) => renderRow(row, first + index * step)).join("\n          ")}
            </ul>
          </div>
` : ""}          <div class="clip-canvas">
            <p class="clip-head"><b>Chat</b></p>
            <div class="clip-thread">
              <p class="clip-empty"><b>Welcome, ${demoName}.</b><span>Ask about the money. I read the register and answer from it. I do not change the budget.</span></p>
              ${thread}
            </div>
            <div class="clip-composer">
              <p><span class="clip-placeholder">Ask Julius anything about your budget…</span><span class="clip-typed">${escapeHtml(clip.reply)}</span></p>
              <span class="clip-send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg></span>
            </div>
          </div>${clip.push ? `
          <div class="clip-push"><img src="/julius.png" alt="" width="40" height="40"><p><b>Julius Money</b><span>${escapeHtml(clip.push)}</span></p></div>` : ""}
          <span class="clip-cursor"><svg viewBox="0 0 24 24"><path d="M4 2v18l5-5 3.2 7 3-1.4L12 14h7z"/></svg></span>
        </div>
      </div>
      <figcaption><span><span aria-hidden="true">✓</span> ${caption}</span><button type="button" class="quiet" data-clip-toggle aria-label="Pause this clip" hidden>Pause</button></figcaption>
    </figure>`;
}

export function createClips(
  { renewals, budget, delivery, subscriptions, reallocation, goals, data }: ReturnType<typeof createSavingsDemo>,
): Record<StoryId, Clip> {
  const required = (text: string | undefined, label: string) => {
    if (!text) throw new Error(`Missing ${label} for a homepage clip.`);
    return text;
  };
  return {
    delivery: {
      id: "delivery",
      opening: "A push notification opens the chat. The register shows the DoorDash charge beside dinner at home.",
      push: nudge(budget.length + renewals.length) + ".",
      slipTitle: "From the register",
      rows: [
        { label: delivery.payee, amount: delivery.spent },
        { label: "Dinner at home", amount: delivery.home },
        { label: "Could have kept", amount: delivery.kept, total: true },
      ],
      prompt: required(budget.find(({ text }) => text.includes(delivery.payee))?.text, "DoorDash prompt"),
      reply: "I’m cooking next time.",
    },
    streaming: {
      id: "streaming",
      opening: "The register lists a Netflix payment, then an HBO renewal, then what they cost together.",
      slipTitle: "From the register",
      rows: [
        ...subscriptions.rows.map(({ service, when, amount }) => ({ label: `${service}, ${when}`, amount })),
        { label: "For television", amount: subscriptions.total, total: true },
      ],
      prompt: required(renewals[0]?.text, "HBO prompt"),
      reply: "Keep it. I’m mid-series.",
    },
    reallocation: {
      id: "reallocation",
      opening: `The gas bar runs past its ${reallocation.over.plan} plan while ${reallocation.sources.map(({ name }) => name).join(" and ")} still have money.`,
      slipTitle: "November so far",
      settledTitle: `After you move ${reallocation.over.amount}`,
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
      ending: `After you move ${reallocation.over.amount}, gas is covered and ${reallocation.chosen.name} has ${reallocation.chosen.remaining} left.`,
    },
    goals: {
      id: "goals",
      opening: `All ${goals.count} categories are ticked off for November, and Julius changes from a skeptical look to a smile.`,
      slipTitle: "November, closed",
      rows: goals.rows.map(({ name, left }) => ({ label: name, amount: left, checked: true })),
      prompt: goals.text,
      reply: "Savings. All of it.",
      pleased: true,
    },
    data: {
      id: "data",
      opening: `${demoName} asks in the chat.`,
      reply: data.question,
      answer: data.answer,
      ending: `Julius answers with a sentence, a table of category balances, a bar chart with ${data.over.name} marked over budget, and the top charge.`,
    },
  };
}
