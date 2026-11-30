import type { DeadJob } from "./queue";
import type { RunStatus, RunSummary, Step } from "./runs";
import { escapeHtml } from "./page";
import { applyJob } from "./desk";

const statusLabels: Record<RunStatus, string> = {
  running: "Running", waiting: "Waiting on you", done: "Done", failed: "Stopped",
};

export interface Activity {
  runs: (RunSummary & { steps: Step[] })[];
  dead: DeadJob[];
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

function renderStep({ kind, name, detail, tokens, ms }: Step): string {
  const spent = [tokens ? `${tokens} tokens` : "", ms ? seconds(ms) : ""].filter(Boolean).join(" · ");
  return `<li><strong>${escapeHtml(name)}</strong> <span class="muted">${kind}${spent ? ` · ${spent}` : ""}</span>
    ${detail ? `<pre>${escapeHtml(detail)}</pre>` : ""}</li>`;
}

/** What Julius did, what it cost, and what he could not finish. */
export function renderActivity({ runs, dead }: Activity): string {
  const runCards = runs.map((run) => `<li class="card"><details>
    <summary><strong>${statusLabels[run.status]}</strong> · ${escapeHtml(run.trigger)} · ${escapeHtml(run.startedAt)} UTC
      <span class="muted">${run.modelCalls} model calls · ${run.tokens} tokens · ${seconds(run.activeMs)}</span></summary>
    <ol>${run.steps.map(renderStep).join("")}</ol>
  </details></li>`).join("");
  const deadCards = dead.map(({ id, kind, attempts, error }) => `<li class="card">
    <p><strong>${escapeHtml(kind)}</strong> <span class="muted">${attempts} tries</span></p>
    <p>${escapeHtml(error ?? "No reason was saved.")}</p>
    ${kind === applyJob ? '<p class="muted">Ask Julius for the change again.</p>'
      : `<form method="post" action="/activity/retry/${id}"><button>Try again</button></form>`}
  </li>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Activity · Julius Money</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; color: #112a26; background: #f5f1e8; font: 1rem/1.6 "Avenir Next", Avenir, system-ui, sans-serif; }
    main { width: min(100% - 2rem, 44rem); margin: 2.5rem auto; }
    h1 { margin: 0; font-size: 2rem; } h2 { margin: 2rem 0 .65rem; }
    a { color: #102d28; font-weight: 650; }
    ul, ol { margin: 0; padding: 0; list-style: none; display: grid; gap: .75rem; }
    ol { margin-top: .75rem; }
    .card { background: #fffcf5; border: 2px solid #102d28; border-radius: 1rem; padding: 1rem; overflow-wrap: anywhere; }
    summary { cursor: pointer; } summary .muted { display: block; }
    .muted { color: #4d625b; } p { margin: 0; }
    pre { margin: .25rem 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font: .85rem/1.5 ui-monospace, monospace; }
    button { margin-top: .75rem; min-height: 44px; padding: .5rem 1rem; color: #f5f1e8; background: #102d28; border: 0; border-radius: .75rem; font: inherit; font-weight: 650; cursor: pointer; }
    :focus-visible { outline: 3px solid #884722; outline-offset: 4px; }
  </style>
</head>
<body>
  <main>
    <p><a href="/">Inbox</a></p>
    <h1>Activity</h1>
    ${dead.length ? `<h2>Could not finish</h2><ul>${deadCards}</ul>` : ""}
    <h2>Runs</h2>
    ${runs.length ? `<ul>${runCards}</ul>` : '<p class="card">Julius has not run yet. Ask him for something in chat.</p>'}
  </main>
</body>
</html>`;
}
