import type { ChatMessage, ThreadSummary } from "./chat";
import { escapeHtml } from "./page";

export type ChatVariant = 1 | 2 | 3;

export interface ChatVariantProps {
  variant: ChatVariant;
  actionPath: string;
  messages: ChatMessage[];
  threads?: ThreadSummary[];
  activeId?: string;
  connection: string;
  draft?: string;
  error?: string;
  readOnly?: boolean;
  signedIn?: boolean;
  pushEnabled?: boolean;
  devReload?: boolean;
}

const maxQuestion = 1_000;

const starterPrompts = [
  "How is Groceries doing?",
  "What check-ins are open?",
  "Any renewals coming up?",
  "Where did I spend the most?",
];

function faceMarkup(size: number, expression: "welcome" | "skeptical", extraClass = ""): string {
  const cls = extraClass ? ` class="${extraClass}"` : "";
  return `<julius-face${cls} expression="${expression}" idle stylesheet="/rig/julius-face.css" style="--julius-size: ${size}px">
    <img src="/icon.png" alt="Julius Money" width="${size}" height="${size}">
  </julius-face>`;
}

function variantSwitcher(active: ChatVariant, dark = false): string {
  const items: { href: string; label: string; id: number | 0 }[] = [
    { href: "/chat", label: "Classic", id: 0 },
    { href: "/chat-1", label: "1 · Desk", id: 1 },
    { href: "/chat-2", label: "2 · Studio", id: 2 },
    { href: "/chat-3", label: "3 · Sheet", id: 3 },
  ];
  return `<nav class="variant-switch${dark ? " variant-switch--dark" : ""}" aria-label="Chat layouts">
    ${items.map(({ href, label, id }) =>
      `<a href="${href}"${id === active ? ' aria-current="page"' : ""}>${label}</a>`).join("")}
  </nav>`;
}

function promptChips(): string {
  return `<div class="prompt-chips" aria-label="Suggested questions">
    ${starterPrompts.map((prompt) =>
      `<button type="button" class="chip" data-prompt-chip="${escapeHtml(prompt)}">${escapeHtml(prompt)}</button>`).join("")}
  </div>`;
}

function renderMessage(message: ChatMessage, index: number, isLast: boolean, withAvatar: boolean): string {
  const id = isLast ? ' id="end"' : "";
  const delay = Math.min(index, 8) * 35;
  if (message.role === "user") {
    return `<article class="msg-row" style="--delay:${delay}ms" data-slot="message" data-align="end"${id}>
      <div data-slot="message-content">
        <div data-slot="bubble" data-variant="muted">
          <p data-slot="bubble-content">${escapeHtml(message.text)}</p>
        </div>
      </div>
    </article>`;
  }
  return `<article class="msg-row" style="--delay:${delay}ms" data-slot="message" data-align="start"${id}>
    ${withAvatar ? '<span class="msg-avatar" aria-hidden="true"><img src="/icon.png" alt="" width="28" height="28"></span>' : ""}
    <div data-slot="message-content">
      <p class="who">Julius</p>
      <div data-slot="bubble">
        <p data-slot="bubble-content">${escapeHtml(message.text)}</p>
      </div>
    </div>
  </article>`;
}

function threadHref(actionPath: string, thread: ThreadSummary): string {
  return thread.channel === "web" ? actionPath : `${actionPath}?thread=${thread.id}`;
}

function headMeta(title: string): string {
  return `  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#35543f">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Julius">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="apple-touch-icon" href="/icon.png">
  <title>${escapeHtml(title)}</title>`;
}

function trailingScripts(pushEnabled: boolean, devReload: boolean): string {
  return `  <script type="module" src="/chat-ui.js"></script>
  ${pushEnabled ? '<script src="/push-client.js" defer></script>' : ""}
  ${devReload ? '<script src="/dev-reload.js" defer></script>' : ""}`;
}

function pushControlBar(compact = false): string {
  return `<div class="push-bar${compact ? " push-bar--compact" : ""}" data-push-controls>
    <p class="push-status" data-push-status>Checking push alert status…</p>
    <div class="push-actions">
      <button type="button" class="btn-solid" data-push-enable hidden>Enable alerts</button>
      <button type="button" class="btn-outline" data-push-test hidden>Test</button>
      <button type="button" class="btn-outline" data-push-disable hidden>Off</button>
    </div>
  </div>`;
}

const sharedBaseCss = `
  :root {
    --paper: #f6f2e9;
    --paper-deep: #ece4d3;
    --surface: #fffdfa;
    --forest: #35543f;
    --forest-deep: #243b2c;
    --forest-ink: #f4efe3;
    --sage: #e4efe3;
    --sage-border: #c5dcc3;
    --sage-ink: #1d3326;
    --copper: #ae5c26;
    --copper-soft: #f6e4d6;
    --ink: #25251e;
    --muted: #5c5b50;
    --rule: #ded7ca;
    --danger: #922d14;
    --font-serif: "Iowan Old Style", "Palatino Linotype", Georgia, serif;
    --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    color: var(--ink);
    background: var(--paper);
    font: 1rem/1.55 var(--font-sans);
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
  }
  p { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
  a { color: var(--forest); font-weight: 600; text-decoration: none; }
  a:hover { text-decoration: underline; }
  a:focus-visible, button:focus-visible, textarea:focus-visible {
    outline: 2.5px solid var(--copper);
    outline-offset: 2px;
  }
  [hidden] { display: none !important; }
  .sr-only {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
  }

  /* Variant Switcher */
  .variant-switch {
    display: inline-flex; align-items: center; gap: .2rem; padding: .2rem;
    background: rgba(53, 84, 63, .08); border: 1px solid rgba(53, 84, 63, .14); border-radius: 999px;
  }
  .variant-switch a {
    padding: .24rem .62rem; border-radius: 999px; font-size: .78rem; font-weight: 650;
    color: var(--muted); text-decoration: none; transition: background .18s ease, color .18s ease, transform .18s ease;
    white-space: nowrap;
  }
  .variant-switch a:hover { color: var(--ink); background: rgba(255, 253, 250, .75); text-decoration: none; }
  .variant-switch a[aria-current="page"] {
    background: var(--forest); color: #fffdfa; box-shadow: 0 1px 3px rgba(36, 59, 44, .22);
  }
  .variant-switch--dark {
    background: rgba(246, 242, 233, .1); border-color: rgba(246, 242, 233, .18);
  }
  .variant-switch--dark a { color: rgba(244, 239, 227, .76); }
  .variant-switch--dark a:hover { color: #fffdfa; background: rgba(246, 242, 233, .14); }
  .variant-switch--dark a[aria-current="page"] { background: #f6f2e9; color: var(--forest-deep); }

  /* Reusable micro-buttons */
  .logout-form { display: inline; margin: 0; }
  .btn-link {
    border: 0; background: transparent; color: var(--muted); padding: .2rem .35rem;
    font: inherit; font-size: .88rem; font-weight: 600; cursor: pointer; border-radius: .35rem;
    transition: color .15s ease, background .15s ease;
  }
  .btn-link:hover { color: var(--ink); background: rgba(37, 37, 30, .06); }
  .btn-solid {
    border: 0; background: var(--forest); color: #fffdfa; border-radius: .55rem;
    padding: .38rem .78rem; font: inherit; font-size: .84rem; font-weight: 650; cursor: pointer;
    transition: background .16s ease, transform .16s ease;
  }
  .btn-solid:hover { background: var(--forest-deep); transform: translateY(-1px); }
  .btn-outline {
    border: 1px solid rgba(53, 84, 63, .35); background: transparent; color: var(--forest); border-radius: .55rem;
    padding: .34rem .72rem; font: inherit; font-size: .84rem; font-weight: 650; cursor: pointer;
    transition: background .16s ease, border-color .16s ease;
  }
  .btn-outline:hover { background: var(--sage); border-color: var(--forest); }

  /* Prompt chips */
  .prompt-chips { display: flex; flex-wrap: wrap; gap: .45rem; }
  .chip {
    border: 1px solid var(--rule); background: var(--surface); color: var(--ink);
    padding: .42rem .8rem; border-radius: 999px; font: inherit; font-size: .86rem; font-weight: 550;
    cursor: pointer; transition: transform .18s cubic-bezier(.22,1,.36,1), border-color .18s ease, background .18s ease, box-shadow .18s ease;
  }
  .chip:hover {
    border-color: var(--forest); background: var(--sage); color: var(--sage-ink);
    transform: translateY(-2px); box-shadow: 0 4px 12px rgba(53, 84, 63, .12);
  }
  .chip:active { transform: translateY(0) scale(.98); }

  /* Keyframes */
  @keyframes msgRise {
    from { opacity: 0; transform: translateY(10px) scale(.985); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }
  @keyframes haloPulse {
    0%, 100% { transform: scale(1); opacity: .45; }
    50% { transform: scale(1.1); opacity: .9; }
  }
  @keyframes faceFloat {
    0%, 100% { transform: translateY(0) rotate(0deg); }
    50% { transform: translateY(-3px) rotate(-1.5deg); }
  }
  @keyframes facePop {
    0% { transform: scale(1); }
    35% { transform: scale(1.12) rotate(-3deg); }
    70% { transform: scale(.96) rotate(1.5deg); }
    100% { transform: scale(1) rotate(0); }
  }
  @keyframes dotBounce {
    0%, 80%, 100% { transform: translateY(0); opacity: .35; }
    40% { transform: translateY(-5px); opacity: 1; }
  }
  @keyframes thoughtPop {
    from { opacity: 0; transform: translateY(6px) scale(.86); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }
  @keyframes spinSlow {
    to { transform: rotate(360deg); }
  }

  .msg-row {
    animation: msgRise .38s cubic-bezier(.22, 1, .36, 1) backwards;
    animation-delay: var(--delay, 0ms);
  }
  .msg-enter { animation: msgRise .32s cubic-bezier(.22, 1, .36, 1) both; }
  .face-pop { animation: facePop .42s cubic-bezier(.22, 1, .36, 1); }

  .thinking-bubble {
    display: inline-flex; align-items: center; gap: .65rem;
    padding: .7rem 1rem; border-radius: 1rem; background: var(--surface);
    border: 1px solid var(--rule); color: var(--muted); font-size: .92rem;
  }
  .thinking-dots { display: inline-flex; gap: .26rem; align-items: center; }
  .thinking-dots i {
    display: block; width: 6px; height: 6px; border-radius: 999px; background: var(--copper);
    animation: dotBounce 1.1s infinite ease-in-out;
  }
  .thinking-dots i:nth-child(2) { animation-delay: .16s; }
  .thinking-dots i:nth-child(3) { animation-delay: .32s; }

  .error-banner {
    margin: .55rem 0 0; color: var(--danger); font-size: .88rem; font-weight: 650;
  }
  .char-count { font-size: .75rem; color: var(--muted); }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
  }
`;

/* ============================================================================
 * VARIATION 1: "The Editorial Desk"
 * Centered editorial ledger, living Julius medallion header, slide-out thread
 * drawer (no cramped sidebar!), floating tactile composer dock.
 * ========================================================================== */
function renderVariant1(props: ChatVariantProps): string {
  const {
    actionPath, messages, threads = [], activeId = "", connection, draft = "", error,
    readOnly = false, signedIn = false, pushEnabled = false, devReload = false,
  } = props;
  const isEmpty = messages.length === 0;
  const initialMood = isEmpty ? "welcome" : "skeptical";
  const initialCopy = isEmpty ? "Ready when you are" : "Keeping an eye on the ledger";
  const telegramThreads = threads.filter((t) => t.channel === "telegram");
  const webThreads = threads.filter((t) => t.channel === "web");
  const hasDrawerThreads = threads.length > 1;

  const messageList = isEmpty
    ? `<section class="empty-stage" data-empty-state id="end">
        <div class="empty-badge" data-face-stage>
          <span class="halo" aria-hidden="true"></span>
          ${faceMarkup(124, "welcome")}
        </div>
        <h2>Ask about the money.</h2>
        <p class="empty-sub">I read the register and answer straight from it. Start typing and watch me run the numbers.</p>
        ${promptChips()}
      </section>`
    : messages.map((m, i) => renderMessage(m, i, i === messages.length - 1, false)).join("");

  return `<!doctype html>
<html lang="en">
<head>
${headMeta("Chat · Desk · Julius Money")}
  <style>
    ${sharedBaseCss}
    body {
      height: 100dvh; display: flex; flex-direction: column; overflow: hidden;
      background:
        radial-gradient(circle at 18% 0%, rgba(174, 92, 38, .06), transparent 44%),
        radial-gradient(circle at 86% 10%, rgba(53, 84, 63, .08), transparent 46%),
        var(--paper);
    }
    .v1-bar {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap;
      padding: .7rem 1.25rem; background: rgba(255, 253, 250, .86); backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--rule); z-index: 20;
    }
    .v1-presence { display: flex; align-items: center; gap: .75rem; min-width: 0; }
    .v1-medallion {
      position: relative; width: 48px; height: 48px; flex: none; border-radius: 999px;
      display: grid; place-items: center; background: var(--paper); border: 1.5px solid var(--rule);
      transition: border-color .25s ease, box-shadow .25s ease, transform .25s ease;
    }
    .v1-medallion .ring {
      position: absolute; inset: -4px; border-radius: 999px; border: 2px solid transparent;
      pointer-events: none; transition: border-color .25s ease;
    }
    [data-chat-root][data-typing="true"] .v1-medallion,
    [data-chat-root][data-submitting="true"] .v1-medallion {
      border-color: var(--copper);
      box-shadow: 0 0 0 4px rgba(174, 92, 38, .13);
      transform: scale(1.05);
    }
    [data-chat-root][data-typing="true"] .v1-medallion .ring,
    [data-chat-root][data-submitting="true"] .v1-medallion .ring {
      border-color: rgba(174, 92, 38, .45);
      animation: haloPulse 1.6s infinite ease-in-out;
    }
    .v1-title-group { min-width: 0; }
    .v1-brand-row { display: flex; align-items: center; gap: .5rem; }
    .v1-brand { font: 600 1.05rem/1.1 var(--font-serif); color: var(--forest-deep); }
    .v1-mood {
      display: inline-flex; align-items: center; gap: .35rem; font-size: .78rem; font-weight: 600;
      color: var(--muted); padding: .12rem .5rem; border-radius: 999px; background: rgba(53, 84, 63, .08);
      transition: background .2s ease, color .2s ease;
    }
    .v1-mood::before {
      content: ""; width: 6px; height: 6px; border-radius: 999px; background: var(--forest);
      transition: background .2s ease, transform .2s ease;
    }
    [data-chat-root][data-mood="thinking"] .v1-mood {
      background: var(--copper-soft); color: var(--copper);
    }
    [data-chat-root][data-mood="thinking"] .v1-mood::before {
      background: var(--copper); transform: scale(1.25);
    }
    .v1-conn { font-size: .76rem; color: var(--muted); margin-top: .15rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .v1-actions { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; }
    .v1-nav-link { font-size: .88rem; padding: .25rem .45rem; border-radius: .4rem; }
    .v1-nav-link:hover { background: rgba(53, 84, 63, .08); text-decoration: none; }

    .push-bar {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap;
      padding: .45rem 1.25rem; background: #f0eadc; border-bottom: 1px solid var(--rule); font-size: .84rem; color: var(--muted);
    }
    .push-status[data-error="true"] { color: var(--danger); font-weight: 650; }
    .push-actions { display: flex; gap: .4rem; }

    /* Centered Editorial Canvas */
    .v1-main { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column; }
    .message-scroller { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .message-scroller-viewport { flex: 1; overflow-y: auto; overscroll-behavior: contain; }
    .message-scroller-content {
      width: min(100% - 2.5rem, 46rem); min-height: 100%; margin: 0 auto;
      display: flex; flex-direction: column; gap: 1.4rem; padding: 1.75rem 0 2rem;
    }

    /* Empty Stage */
    .empty-stage {
      margin: auto; text-align: center; max-width: 34rem;
      display: flex; flex-direction: column; align-items: center; gap: .75rem;
    }
    .empty-badge {
      position: relative; width: 148px; height: 148px; border-radius: 999px;
      display: grid; place-items: center; background: var(--surface);
      border: 1px solid var(--rule); box-shadow: 0 14px 36px rgba(37, 37, 30, .08);
      transition: transform .3s cubic-bezier(.22,1,.36,1), border-color .25s ease;
    }
    .empty-badge .halo {
      position: absolute; inset: -10px; border-radius: 999px;
      background: radial-gradient(circle, rgba(174, 92, 38, .18), transparent 68%);
      opacity: 0; transition: opacity .3s ease; pointer-events: none;
    }
    [data-chat-root][data-mood="thinking"] .empty-badge {
      border-color: rgba(174, 92, 38, .55); animation: faceFloat 2.4s infinite ease-in-out;
    }
    [data-chat-root][data-mood="thinking"] .empty-badge .halo { opacity: 1; animation: haloPulse 1.8s infinite ease-in-out; }
    .empty-stage h2 { margin: .3rem 0 0; font: 500 2.1rem/1.12 var(--font-serif); letter-spacing: -.01em; }
    .empty-sub { color: var(--muted); max-width: 28rem; }
    .empty-stage .prompt-chips { justify-content: center; margin-top: .5rem; }

    /* Messages */
    [data-slot="message"][data-align="end"] { display: flex; justify-content: flex-end; }
    [data-slot="message"][data-align="end"] [data-slot="bubble"] {
      max-width: min(100%, 31rem); padding: .78rem 1.05rem;
      color: var(--sage-ink); background: var(--sage); border: 1px solid var(--sage-border);
      border-radius: 1.2rem 1.2rem .3rem 1.2rem; box-shadow: 0 2px 8px rgba(36, 59, 44, .06);
    }
    [data-slot="message"][data-align="start"] [data-slot="message-content"] {
      max-width: min(100%, 39rem); padding-left: 1rem; border-left: 3px solid var(--forest);
    }
    .who {
      margin-bottom: .28rem; font-size: .74rem; font-weight: 700; letter-spacing: .08em;
      text-transform: uppercase; color: var(--forest);
    }
    [data-slot="message"][data-align="start"] [data-slot="bubble-content"] {
      font-size: 1.04rem; line-height: 1.62; color: var(--ink);
    }

    /* Floating Composer Dock */
    .v1-dock {
      flex: none; padding: .4rem 1.25rem 1.1rem;
      background: linear-gradient(to top, var(--paper) 75%, rgba(246, 242, 233, 0));
    }
    .v1-dock-inner { width: min(100%, 46rem); margin: 0 auto; }
    .composer-form {
      display: flex; align-items: flex-end; gap: .6rem;
      padding: .5rem .55rem .5rem 1rem; background: var(--surface);
      border: 1.5px solid #cfc6b6; border-radius: 1.25rem;
      box-shadow: 0 8px 26px rgba(37, 37, 30, .08);
      transition: border-color .2s ease, box-shadow .2s ease, transform .2s ease;
    }
    .composer-form:focus-within {
      border-color: var(--copper);
      box-shadow: 0 12px 30px rgba(174, 92, 38, .14), 0 0 0 3px rgba(174, 92, 38, .12);
      transform: translateY(-1px);
    }
    .composer-form textarea {
      flex: 1; min-width: 0; min-height: 28px; max-height: 160px; padding: .4rem 0;
      border: 0; background: transparent; color: var(--ink); font: inherit; resize: none;
      outline: none;
    }
    .composer-meta { display: flex; align-items: center; gap: .5rem; }
    .send-btn {
      width: 42px; height: 42px; flex: none; border: 0; border-radius: .9rem;
      display: grid; place-items: center; background: var(--forest); color: #fffdfa; cursor: pointer;
      transition: background .18s ease, transform .18s cubic-bezier(.22,1,.36,1), box-shadow .18s ease;
    }
    .send-btn:hover:not(:disabled) {
      background: var(--forest-deep); transform: translateY(-2px); box-shadow: 0 6px 14px rgba(36, 59, 44, .24);
    }
    .send-btn:active:not(:disabled) { transform: scale(.94); }
    .send-btn:disabled { opacity: .6; cursor: wait; }
    .send-btn svg { width: 18px; height: 18px; transition: transform .18s ease; }
    .send-btn:hover svg { transform: translateY(-1px); }
    .dock-hint {
      display: flex; justify-content: space-between; align-items: center;
      margin-top: .4rem; padding: 0 .35rem; font-size: .76rem; color: var(--muted);
    }

    /* Slide-out Thread Drawer */
    .drawer-backdrop {
      position: fixed; inset: 0; z-index: 40; display: flex;
      background: rgba(37, 37, 30, .28); backdrop-filter: blur(2px);
      opacity: 0; pointer-events: none; transition: opacity .22s ease;
    }
    .drawer-backdrop[data-open="true"] { opacity: 1; pointer-events: auto; }
    .drawer-panel {
      width: min(85vw, 19rem); height: 100%; padding: 1.1rem;
      background: var(--surface); border-right: 1px solid var(--rule);
      box-shadow: 16px 0 40px rgba(37, 37, 30, .14);
      transform: translateX(-100%); transition: transform .26s cubic-bezier(.22,1,.36,1);
      display: flex; flex-direction: column; gap: .75rem; overflow-y: auto;
    }
    .drawer-backdrop[data-open="true"] .drawer-panel { transform: translateX(0); }
    .drawer-head { display: flex; justify-content: space-between; align-items: center; }
    .drawer-head h2 { margin: 0; font: 600 1.1rem/1.2 var(--font-serif); }
    .drawer-section { font-size: .72rem; font-weight: 700; letter-spacing: .07em; text-transform: uppercase; color: var(--muted); margin-top: .4rem; }
    .drawer-links { display: grid; gap: .25rem; }
    .drawer-links a {
      padding: .5rem .7rem; border-radius: .6rem; color: var(--ink); font-size: .9rem;
    }
    .drawer-links a:hover { background: var(--paper); text-decoration: none; }
    .drawer-links a[aria-current="page"] { background: var(--sage); color: var(--sage-ink); }
    .readonly-bar {
      padding: .75rem 1rem; border-radius: .9rem; background: var(--surface); border: 1px solid var(--rule);
      display: flex; align-items: center; justify-content: space-between; gap: 1rem; color: var(--muted); font-size: .9rem;
    }
    @media (max-width: 720px) {
      .v1-bar { padding: .6rem .85rem; }
      .v1-conn { display: none; }
      .message-scroller-content { width: min(100% - 1.5rem, 46rem); }
    }
  </style>
</head>
<body data-chat-root data-variant="1" data-empty="${isEmpty}" data-mood="${initialMood}" data-typing="false">
  <header class="v1-bar">
    <div class="v1-presence">
      ${hasDrawerThreads ? '<button type="button" class="btn-outline" data-drawer-toggle aria-expanded="false">Threads</button>' : ""}
      <div class="v1-medallion" data-face-stage>
        <span class="ring" aria-hidden="true"></span>
        ${faceMarkup(38, initialMood)}
      </div>
      <div class="v1-title-group">
        <div class="v1-brand-row">
          <span class="v1-brand">Julius Money</span>
          <span class="v1-mood" data-mood-label>${escapeHtml(initialCopy)}</span>
        </div>
        <p class="v1-conn">${escapeHtml(connection)}</p>
      </div>
    </div>
    <div class="v1-actions">
      ${variantSwitcher(1)}
      <a class="v1-nav-link" href="/">Inbox</a>
      ${signedIn ? '<form class="logout-form" method="post" action="/logout"><button class="btn-link" type="submit">Sign out</button></form>' : ""}
    </div>
  </header>
  ${pushEnabled ? pushControlBar() : ""}
  <main class="v1-main">
    <div data-slot="message-scroller" class="message-scroller">
      <div data-slot="message-scroller-viewport" class="message-scroller-viewport" tabindex="0">
        <div data-slot="message-scroller-content" class="message-scroller-content" role="log" aria-live="polite" aria-relevant="additions">
          ${messageList}
        </div>
      </div>
    </div>
    <div class="v1-dock" data-slot="prompt-input">
      <div class="v1-dock-inner">
        ${readOnly
          ? `<div class="readonly-bar"><span>This conversation happened on Telegram.</span><a href="${actionPath}">Back to your chat</a></div>`
          : `<form class="composer-form" data-chat-form method="post" action="${actionPath}">
              <label class="sr-only" for="message">Message</label>
              <textarea id="message" name="message" maxlength="${maxQuestion}" rows="1" required autofocus placeholder="Ask Julius about your budget…">${escapeHtml(draft)}</textarea>
              <div class="composer-meta">
                <span class="char-count" data-char-count></span>
                <button class="send-btn" type="submit" aria-label="Send message">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 19V5"></path><path d="m5 12 7-7 7 7"></path>
                  </svg>
                </button>
              </div>
            </form>
            ${error ? `<p class="error-banner" role="alert">${escapeHtml(error)}</p>` : ""}
            <div class="dock-hint">
              <span>Press Enter to send · Shift+Enter for a new line</span>
              <span>Click Julius's face to test expressions</span>
            </div>`}
      </div>
    </div>
  </main>
  ${hasDrawerThreads ? `<div class="drawer-backdrop" data-drawer data-open="false" aria-hidden="true">
    <aside class="drawer-panel" aria-label="Conversations">
      <div class="drawer-head">
        <h2>Conversations</h2>
        <button type="button" class="btn-outline" data-drawer-close>Close</button>
      </div>
      <div class="drawer-links">
        ${webThreads.map((t) => `<a href="${threadHref(actionPath, t)}"${t.id === activeId ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`).join("")}
      </div>
      ${telegramThreads.length ? `<p class="drawer-section">Telegram</p><div class="drawer-links">
        ${telegramThreads.map((t) => `<a href="${threadHref(actionPath, t)}"${t.id === activeId ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`).join("")}
      </div>` : ""}
    </aside>
  </div>` : ""}
${trailingScripts(pushEnabled, devReload)}
</body>
</html>`;
}

/* ============================================================================
 * VARIATION 2: "The Split Ledger Studio"
 * Asymmetric dark forest-green Julius character stage on the left (168px rig
 * with orbital thinking ring!) + crisp ledger conversation canvas on the right.
 * ========================================================================== */
function renderVariant2(props: ChatVariantProps): string {
  const {
    actionPath, messages, threads = [], activeId = "", connection, draft = "", error,
    readOnly = false, signedIn = false, pushEnabled = false, devReload = false,
  } = props;
  const isEmpty = messages.length === 0;
  const initialMood = isEmpty ? "welcome" : "skeptical";
  const initialCopy = isEmpty ? "Ready when you are" : "Keeping an eye on the ledger";
  const webThreads = threads.filter((t) => t.channel === "web");
  const telegramThreads = threads.filter((t) => t.channel === "telegram");

  const messageList = isEmpty
    ? `<section class="v2-empty" data-empty-state id="end">
        <p class="eyebrow">Ledger Session</p>
        <h2>What charge are we looking at?</h2>
        <p>Every figure comes directly from your register. Pick a prompt below or type your own — watch Julius on the left.</p>
        ${promptChips()}
      </section>`
    : messages.map((m, i) => renderMessage(m, i, i === messages.length - 1, true)).join("");

  return `<!doctype html>
<html lang="en">
<head>
${headMeta("Chat · Studio · Julius Money")}
  <style>
    ${sharedBaseCss}
    body {
      height: 100dvh; display: grid; grid-template-columns: 310px minmax(0, 1fr); overflow: hidden;
      background: var(--paper);
    }

    /* Left Forest Studio Rail */
    .v2-rail {
      display: flex; flex-direction: column; min-height: 0; padding: 1.25rem;
      background:
        radial-gradient(circle at 50% 18%, rgba(174, 92, 38, .22), transparent 56%),
        linear-gradient(180deg, var(--forest) 0%, var(--forest-deep) 100%);
      color: var(--forest-ink); border-right: 1px solid rgba(36, 59, 44, .35);
    }
    .v2-rail-top { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
    .v2-brand { font: 600 1.1rem/1.1 var(--font-serif); color: #fffdfa; letter-spacing: .01em; }
    .v2-rail-top a { color: rgba(244, 239, 227, .85); font-size: .86rem; }
    .v2-rail-top a:hover { color: #fffdfa; }

    .v2-stage {
      margin: 1.35rem auto 1rem; display: flex; flex-direction: column; align-items: center; gap: .75rem; text-align: center;
    }
    .v2-portrait-frame {
      position: relative; width: 176px; height: 176px; border-radius: 999px;
      display: grid; place-items: center; background: var(--paper);
      box-shadow: 0 18px 40px rgba(0, 0, 0, .28), inset 0 0 0 2px rgba(53, 84, 63, .16);
      transition: transform .3s cubic-bezier(.22,1,.36,1), box-shadow .3s ease;
    }
    .v2-orbit {
      position: absolute; inset: -8px; border-radius: 999px; pointer-events: none;
      border: 2px dashed rgba(246, 242, 233, .24);
      transition: border-color .3s ease;
    }
    [data-chat-root][data-mood="thinking"] .v2-portrait-frame,
    [data-chat-root][data-typing="true"] .v2-portrait-frame {
      transform: scale(1.04);
      box-shadow: 0 20px 44px rgba(0, 0, 0, .34), 0 0 0 5px rgba(174, 92, 38, .42);
      animation: faceFloat 2.4s infinite ease-in-out;
    }
    [data-chat-root][data-mood="thinking"] .v2-orbit,
    [data-chat-root][data-typing="true"] .v2-orbit {
      border-color: #e69d6b;
      animation: spinSlow 14s linear infinite;
    }
    .v2-mood-pill {
      display: inline-flex; align-items: center; gap: .4rem;
      padding: .28rem .78rem; border-radius: 999px; font-size: .8rem; font-weight: 600;
      background: rgba(246, 242, 233, .13); border: 1px solid rgba(246, 242, 233, .22); color: #fffdfa;
      transition: background .2s ease, border-color .2s ease;
    }
    .v2-mood-pill::before {
      content: ""; width: 7px; height: 7px; border-radius: 999px; background: #9ad19c;
    }
    [data-chat-root][data-mood="thinking"] .v2-mood-pill {
      background: rgba(174, 92, 38, .35); border-color: rgba(230, 157, 107, .65);
    }
    [data-chat-root][data-mood="thinking"] .v2-mood-pill::before { background: #f2b485; }
    .v2-conn { font-size: .75rem; color: rgba(244, 239, 227, .72); max-width: 15.5rem; }

    .v2-threads {
      flex: 1; min-height: 0; overflow-y: auto; margin-top: .5rem; padding-top: .85rem;
      border-top: 1px solid rgba(246, 242, 233, .14);
    }
    .v2-threads-label {
      font-size: .7rem; font-weight: 700; letter-spacing: .09em; text-transform: uppercase;
      color: rgba(244, 239, 227, .6); margin: 0 0 .4rem;
    }
    .v2-threads-label + .v2-threads-label, .v2-thread-list + .v2-threads-label { margin-top: .9rem; }
    .v2-thread-list { display: grid; gap: .25rem; }
    .v2-thread-list a {
      display: block; padding: .45rem .65rem; border-radius: .55rem; font-size: .88rem;
      color: rgba(244, 239, 227, .88); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      transition: background .15s ease, color .15s ease;
    }
    .v2-thread-list a:hover { background: rgba(246, 242, 233, .12); color: #fffdfa; text-decoration: none; }
    .v2-thread-list a[aria-current="page"] { background: #f6f2e9; color: var(--forest-deep); }

    .v2-rail-foot {
      margin-top: .75rem; padding-top: .85rem; border-top: 1px solid rgba(246, 242, 233, .14);
      display: grid; gap: .65rem;
    }
    .push-bar--compact {
      display: grid; gap: .45rem; padding: .6rem .7rem; border-radius: .65rem;
      background: rgba(0, 0, 0, .18); border: 1px solid rgba(246, 242, 233, .14);
    }
    .push-bar--compact .push-status { font-size: .78rem; color: rgba(244, 239, 227, .85); }
    .push-bar--compact .push-status[data-error="true"] { color: #ffb9a6; }
    .push-bar--compact .push-actions { display: flex; gap: .35rem; flex-wrap: wrap; }
    .push-bar--compact .btn-solid { background: #f6f2e9; color: var(--forest-deep); font-size: .78rem; padding: .3rem .6rem; }
    .push-bar--compact .btn-outline { border-color: rgba(246, 242, 233, .35); color: #fffdfa; font-size: .78rem; padding: .28rem .58rem; }
    .push-bar--compact .btn-outline:hover { background: rgba(246, 242, 233, .16); }
    .v2-rail-foot .btn-link { color: rgba(244, 239, 227, .78); text-align: left; padding-left: 0; }
    .v2-rail-foot .btn-link:hover { color: #fffdfa; background: transparent; }

    /* Right Ledger Canvas */
    .v2-canvas {
      display: flex; flex-direction: column; min-width: 0; min-height: 0;
      background-color: var(--paper);
      background-image: radial-gradient(rgba(53, 84, 63, .08) 1px, transparent 1px);
      background-size: 22px 22px;
    }
    .v2-canvas-head {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap;
      padding: .75rem 1.5rem; background: rgba(246, 242, 233, .9); backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--rule);
    }
    .v2-canvas-head h1 { margin: 0; font: 500 1.25rem/1.15 var(--font-serif); color: var(--ink); }

    .message-scroller { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .message-scroller-viewport { flex: 1; overflow-y: auto; overscroll-behavior: contain; }
    .message-scroller-content {
      width: min(100% - 2.5rem, 48rem); min-height: 100%; margin: 0 auto;
      display: flex; flex-direction: column; gap: 1.15rem; padding: 1.6rem 0 2rem;
    }
    .v2-empty { margin: auto; max-width: 34rem; display: grid; gap: .65rem; }
    .v2-empty .eyebrow { font-size: .74rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: var(--copper); }
    .v2-empty h2 { margin: 0; font: 500 2.15rem/1.1 var(--font-serif); color: var(--forest-deep); }
    .v2-empty p { color: var(--muted); }
    .v2-empty .prompt-chips { margin-top: .45rem; }

    [data-slot="message"][data-align="end"] { display: flex; justify-content: flex-end; }
    [data-slot="message"][data-align="end"] [data-slot="bubble"] {
      max-width: min(100%, 30rem); padding: .78rem 1.05rem;
      background: var(--forest); color: #fffdfa;
      border-radius: 1.1rem 1.1rem .25rem 1.1rem; box-shadow: 0 4px 14px rgba(36, 59, 44, .18);
    }
    [data-slot="message"][data-align="start"] { display: flex; align-items: flex-start; gap: .7rem; }
    .msg-avatar {
      width: 34px; height: 34px; flex: none; border-radius: 999px; overflow: hidden;
      background: var(--surface); border: 1px solid var(--rule); display: grid; place-items: center; margin-top: .15rem;
    }
    .msg-avatar img { display: block; width: 28px; height: 28px; }
    [data-slot="message"][data-align="start"] [data-slot="bubble"] {
      max-width: min(100%, 36rem); padding: .85rem 1.1rem;
      background: var(--surface); border: 1px solid var(--rule);
      border-radius: .3rem 1.1rem 1.1rem 1.1rem; box-shadow: 0 3px 12px rgba(37, 37, 30, .05);
    }
    .who { margin-bottom: .25rem; font-size: .74rem; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--forest); }

    /* Architectural Ledger Composer */
    .v2-composer {
      flex: none; padding: .9rem 1.5rem 1.15rem;
      background: var(--surface); border-top: 1px solid var(--rule);
    }
    .v2-composer-inner { width: min(100%, 48rem); margin: 0 auto; }
    .composer-form {
      display: flex; align-items: flex-end; gap: .65rem;
      padding: .5rem .55rem .5rem .95rem; background: var(--paper);
      border: 1.5px solid #c9bfae; border-radius: .85rem;
      transition: border-color .2s ease, background .2s ease, box-shadow .2s ease;
    }
    .composer-form:focus-within {
      background: #fffdfa; border-color: var(--forest);
      box-shadow: 0 0 0 3px rgba(53, 84, 63, .14);
    }
    .composer-form textarea {
      flex: 1; min-width: 0; min-height: 28px; max-height: 150px; padding: .35rem 0;
      border: 0; background: transparent; color: var(--ink); font: inherit; resize: none; outline: none;
    }
    .send-pill {
      display: inline-flex; align-items: center; gap: .4rem; border: 0; border-radius: .65rem;
      padding: .55rem 1rem; background: var(--copper); color: #fffdfa; font: inherit; font-size: .9rem; font-weight: 650;
      cursor: pointer; transition: background .16s ease, transform .16s ease;
    }
    .send-pill:hover:not(:disabled) { background: #924a1b; transform: translateY(-1px); }
    .send-pill:disabled { opacity: .6; cursor: wait; }
    .readonly-note { color: var(--muted); font-size: .9rem; display: flex; justify-content: space-between; align-items: center; gap: 1rem; }

    @media (max-width: 860px) {
      body { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
      .v2-rail { padding: .85rem 1rem; }
      .v2-stage { flex-direction: row; margin: .65rem 0 0; text-align: left; }
      .v2-portrait-frame { width: 64px; height: 64px; flex: none; }
      .v2-portrait-frame julius-face { --julius-size: 52px !important; }
      .v2-threads, .v2-rail-foot { display: none; }
    }
  </style>
</head>
<body data-chat-root data-variant="2" data-empty="${isEmpty}" data-mood="${initialMood}" data-typing="false">
  <aside class="v2-rail">
    <div class="v2-rail-top">
      <span class="v2-brand">Julius Money</span>
      <a href="/">Inbox</a>
    </div>
    <div class="v2-stage">
      <div class="v2-portrait-frame" data-face-stage>
        <span class="v2-orbit" aria-hidden="true"></span>
        ${faceMarkup(144, initialMood)}
      </div>
      <div>
        <span class="v2-mood-pill" data-mood-label>${escapeHtml(initialCopy)}</span>
        <p class="v2-conn">${escapeHtml(connection)}</p>
      </div>
    </div>
    <nav class="v2-threads" aria-label="Conversations">
      <p class="v2-threads-label">Your chat</p>
      <div class="v2-thread-list">
        ${webThreads.map((t) => `<a href="${threadHref(actionPath, t)}"${t.id === activeId ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`).join("")}
      </div>
      ${telegramThreads.length ? `<p class="v2-threads-label">Telegram</p>
      <div class="v2-thread-list">
        ${telegramThreads.map((t) => `<a href="${threadHref(actionPath, t)}"${t.id === activeId ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`).join("")}
      </div>` : ""}
    </nav>
    <div class="v2-rail-foot">
      ${pushEnabled ? pushControlBar(true) : ""}
      ${signedIn ? '<form class="logout-form" method="post" action="/logout"><button class="btn-link" type="submit">Sign out</button></form>' : ""}
    </div>
  </aside>
  <section class="v2-canvas">
    <header class="v2-canvas-head">
      <h1>Studio Chat</h1>
      ${variantSwitcher(2)}
    </header>
    <div data-slot="message-scroller" class="message-scroller">
      <div data-slot="message-scroller-viewport" class="message-scroller-viewport" tabindex="0">
        <div data-slot="message-scroller-content" class="message-scroller-content" role="log" aria-live="polite" aria-relevant="additions">
          ${messageList}
        </div>
      </div>
    </div>
    <div class="v2-composer" data-slot="prompt-input">
      <div class="v2-composer-inner">
        ${readOnly
          ? `<div class="readonly-note"><span>This conversation happened on Telegram.</span><a href="${actionPath}">Back to your chat</a></div>`
          : `<form class="composer-form" data-chat-form method="post" action="${actionPath}">
              <label class="sr-only" for="message">Message</label>
              <textarea id="message" name="message" maxlength="${maxQuestion}" rows="1" required autofocus placeholder="Ask Julius about a purchase or category…">${escapeHtml(draft)}</textarea>
              <span class="char-count" data-char-count></span>
              <button class="send-pill" type="submit">Send ↵</button>
            </form>
            ${error ? `<p class="error-banner" role="alert">${escapeHtml(error)}</p>` : ""}`}
      </div>
    </div>
  </section>
${trailingScripts(pushEnabled, devReload)}
</body>
</html>`;
}

/* ============================================================================
 * VARIATION 3: "The Tactile Paper Sheet"
 * Elevated rounded paper card centered in a warm parchment frame, with Julius
 * sitting live right beside the composer input so his face turns to "thinking"
 * + pops an animated "Hmm…" thought bubble right in your peripheral vision!
 * ========================================================================== */
function renderVariant3(props: ChatVariantProps): string {
  const {
    actionPath, messages, threads = [], activeId = "", connection, draft = "", error,
    readOnly = false, signedIn = false, pushEnabled = false, devReload = false,
  } = props;
  const isEmpty = messages.length === 0;
  const initialMood = isEmpty ? "welcome" : "skeptical";
  const initialCopy = isEmpty ? "Ready" : "Watching";

  const messageList = isEmpty
    ? `<section class="v3-empty" data-empty-state id="end">
        <div class="v3-hero-face" data-face-stage>
          ${faceMarkup(112, "welcome")}
        </div>
        <h2>Talk it through with Julius.</h2>
        <p>Ask what is left in a category, what renewals are due, or why Groceries is in the red.</p>
      </section>`
    : messages.map((m, i) => renderMessage(m, i, i === messages.length - 1, false)).join("");

  return `<!doctype html>
<html lang="en">
<head>
${headMeta("Chat · Sheet · Julius Money")}
  <style>
    ${sharedBaseCss}
    body {
      height: 100dvh; padding: clamp(.5rem, 2vw, 1.35rem); overflow: hidden;
      display: flex; justify-content: center; align-items: stretch;
      background:
        radial-gradient(circle at 12% 88%, rgba(53, 84, 63, .12), transparent 44%),
        radial-gradient(circle at 88% 12%, rgba(174, 92, 38, .1), transparent 42%),
        var(--paper-deep);
    }

    .v3-sheet {
      width: min(100%, 56rem); height: 100%; display: flex; flex-direction: column; overflow: hidden;
      background: var(--surface); border: 1px solid #d5ccb9; border-radius: 1.45rem;
      box-shadow: 0 22px 60px rgba(37, 37, 30, .12), 0 2px 6px rgba(37, 37, 30, .06);
    }

    .v3-top {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap;
      padding: .9rem 1.35rem; border-bottom: 1px solid var(--rule);
      background: linear-gradient(180deg, #fffdfa 0%, #faf6ed 100%);
    }
    .v3-top-left { display: flex; align-items: baseline; gap: .65rem; flex-wrap: wrap; }
    .v3-brand { font: 600 1.2rem/1 var(--font-serif); color: var(--forest); }
    .v3-conn { font-size: .78rem; color: var(--muted); }
    .v3-top-right { display: flex; align-items: center; gap: .65rem; flex-wrap: wrap; }

    /* Horizontal pill tabs when multiple threads exist */
    .v3-tabs {
      flex: none; display: flex; gap: .35rem; overflow-x: auto; padding: .5rem 1.35rem;
      background: #f8f3e9; border-bottom: 1px solid var(--rule);
    }
    .v3-tabs a {
      flex: none; padding: .3rem .72rem; border-radius: 999px; font-size: .8rem; color: var(--muted);
      background: rgba(255, 253, 250, .75); border: 1px solid transparent;
    }
    .v3-tabs a:hover { color: var(--ink); text-decoration: none; border-color: var(--rule); }
    .v3-tabs a[aria-current="page"] { background: var(--sage); color: var(--sage-ink); border-color: var(--sage-border); }

    .push-bar {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap;
      padding: .45rem 1.35rem; background: #f3ede0; border-bottom: 1px solid var(--rule); font-size: .82rem; color: var(--muted);
    }
    .push-status[data-error="true"] { color: var(--danger); font-weight: 650; }
    .push-actions { display: flex; gap: .35rem; }

    .message-scroller { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--paper); }
    .message-scroller-viewport { flex: 1; overflow-y: auto; overscroll-behavior: contain; }
    .message-scroller-content {
      width: 100%; max-width: 44rem; min-height: 100%; margin: 0 auto;
      display: flex; flex-direction: column; gap: 1rem; padding: 1.45rem 1.35rem 1.75rem;
    }

    .v3-empty {
      margin: auto; text-align: center; max-width: 28rem;
      display: flex; flex-direction: column; align-items: center; gap: .6rem;
    }
    .v3-hero-face {
      width: 132px; height: 132px; border-radius: 2rem; display: grid; place-items: center;
      background: var(--surface); border: 1px solid var(--rule);
      box-shadow: 0 12px 28px rgba(53, 84, 63, .1);
      transition: transform .25s ease;
    }
    [data-chat-root][data-mood="thinking"] .v3-hero-face {
      transform: translateY(-3px) rotate(-1.5deg);
    }
    .v3-empty h2 { margin: .3rem 0 0; font: 500 1.85rem/1.15 var(--font-serif); }
    .v3-empty p { color: var(--muted); }

    [data-slot="message"][data-align="end"] { display: flex; justify-content: flex-end; }
    [data-slot="message"][data-align="end"] [data-slot="bubble"] {
      max-width: min(100%, 30rem); padding: .75rem 1.05rem;
      background: var(--sage); color: var(--sage-ink); border: 1px solid var(--sage-border);
      border-radius: 1.25rem 1.25rem .35rem 1.25rem;
    }
    [data-slot="message"][data-align="start"] [data-slot="bubble"] {
      max-width: min(100%, 36rem); padding: .85rem 1.1rem;
      background: var(--surface); border: 1px solid var(--rule);
      border-radius: 1.25rem 1.25rem 1.25rem .35rem;
      transition: border-color .18s ease, box-shadow .18s ease;
    }
    [data-slot="message"][data-align="start"] [data-slot="bubble"]:hover {
      border-color: #c5bba7; box-shadow: 0 4px 16px rgba(37, 37, 30, .06);
    }
    .who { margin-bottom: .25rem; font-size: .74rem; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--forest); }

    /* Reactive Dock with Live Sidekick Julius Face + Thought Bubble */
    .v3-dock {
      flex: none; padding: .8rem 1.35rem 1.05rem; background: var(--surface);
      border-top: 1px solid var(--rule); display: grid; gap: .65rem;
    }
    .v3-dock-row { display: flex; align-items: flex-end; gap: .85rem; }
    .v3-sidekick {
      position: relative; width: 64px; height: 64px; flex: none; border-radius: 1.15rem;
      display: grid; place-items: center; background: var(--paper); border: 1.5px solid var(--rule);
      transition: border-color .22s ease, transform .22s cubic-bezier(.22,1,.36,1), box-shadow .22s ease;
    }
    .v3-thought {
      position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%);
      white-space: nowrap; padding: .24rem .62rem; border-radius: 999px;
      background: var(--forest-deep); color: #fffdfa; font-size: .72rem; font-weight: 650;
      box-shadow: 0 6px 16px rgba(36, 59, 44, .24);
      opacity: 0; pointer-events: none; transition: opacity .2s ease;
    }
    .v3-thought::after {
      content: ""; position: absolute; top: 100%; left: 50%; transform: translateX(-50%);
      border: 5px solid transparent; border-top-color: var(--forest-deep);
    }
    [data-chat-root][data-typing="true"] .v3-sidekick,
    [data-chat-root][data-submitting="true"] .v3-sidekick {
      border-color: var(--copper);
      box-shadow: 0 0 0 4px rgba(174, 92, 38, .15);
      transform: translateY(-2px);
    }
    [data-chat-root][data-typing="true"] .v3-thought,
    [data-chat-root][data-submitting="true"] .v3-thought {
      opacity: 1; animation: thoughtPop .26s cubic-bezier(.22,1,.36,1);
    }
    .v3-form-wrap { flex: 1; min-width: 0; }
    .composer-form {
      display: flex; align-items: flex-end; gap: .55rem;
      padding: .5rem .55rem .5rem .95rem; background: var(--paper);
      border: 1.5px solid #cdc3b1; border-radius: 1.05rem;
      transition: border-color .2s ease, background .2s ease, box-shadow .2s ease;
    }
    .composer-form:focus-within {
      background: #fffdfa; border-color: var(--copper);
      box-shadow: 0 0 0 3px rgba(174, 92, 38, .14);
    }
    .composer-form textarea {
      flex: 1; min-width: 0; min-height: 30px; max-height: 150px; padding: .4rem 0;
      border: 0; background: transparent; color: var(--ink); font: inherit; resize: none; outline: none;
    }
    .v3-send {
      min-height: 40px; padding: .45rem 1.05rem; border: 0; border-radius: .8rem;
      background: var(--forest); color: #fffdfa; font: inherit; font-size: .92rem; font-weight: 650;
      cursor: pointer; transition: background .16s ease, transform .16s ease;
    }
    .v3-send:hover:not(:disabled) { background: var(--forest-deep); transform: translateY(-1px); }
    .v3-send:disabled { opacity: .6; cursor: wait; }
    .readonly-note { color: var(--muted); font-size: .9rem; display: flex; justify-content: space-between; align-items: center; gap: 1rem; }

    @media (max-width: 640px) {
      body { padding: 0; }
      .v3-sheet { border-radius: 0; border: 0; }
      .v3-sidekick { width: 52px; height: 52px; }
      .v3-sidekick julius-face { --julius-size: 42px !important; }
    }
  </style>
</head>
<body data-chat-root data-variant="3" data-empty="${isEmpty}" data-mood="${initialMood}" data-typing="false">
  <div class="v3-sheet">
    <header class="v3-top">
      <div class="v3-top-left">
        <span class="v3-brand">Julius Money</span>
        <span class="v3-conn">${escapeHtml(connection)}</span>
      </div>
      <div class="v3-top-right">
        ${variantSwitcher(3)}
        <a href="/">Inbox</a>
        ${signedIn ? '<form class="logout-form" method="post" action="/logout"><button class="btn-link" type="submit">Sign out</button></form>' : ""}
      </div>
    </header>
    ${threads.length > 1 ? `<nav class="v3-tabs" aria-label="Conversations">
      ${threads.map((t) => `<a href="${threadHref(actionPath, t)}"${t.id === activeId ? ' aria-current="page"' : ""}>${escapeHtml(t.title)}</a>`).join("")}
    </nav>` : ""}
    ${pushEnabled ? pushControlBar() : ""}
    <div data-slot="message-scroller" class="message-scroller">
      <div data-slot="message-scroller-viewport" class="message-scroller-viewport" tabindex="0">
        <div data-slot="message-scroller-content" class="message-scroller-content" role="log" aria-live="polite" aria-relevant="additions">
          ${messageList}
        </div>
      </div>
    </div>
    <div class="v3-dock" data-slot="prompt-input">
      ${!readOnly ? promptChips() : ""}
      <div class="v3-dock-row">
        <div class="v3-sidekick" data-face-stage>
          <span class="v3-thought" data-mood-label>${escapeHtml(initialCopy)}</span>
          ${faceMarkup(52, initialMood)}
        </div>
        <div class="v3-form-wrap">
          ${readOnly
            ? `<div class="readonly-note"><span>This conversation happened on Telegram.</span><a href="${actionPath}">Back to your chat</a></div>`
            : `<form class="composer-form" data-chat-form method="post" action="${actionPath}">
                <label class="sr-only" for="message">Message</label>
                <textarea id="message" name="message" maxlength="${maxQuestion}" rows="1" required autofocus placeholder="Type a question — watch Julius think…">${escapeHtml(draft)}</textarea>
                <span class="char-count" data-char-count></span>
                <button class="v3-send" type="submit">Send</button>
              </form>
              ${error ? `<p class="error-banner" role="alert">${escapeHtml(error)}</p>` : ""}`}
        </div>
      </div>
    </div>
  </div>
${trailingScripts(pushEnabled, devReload)}
</body>
</html>`;
}

export function renderChatVariant(props: ChatVariantProps): string {
  if (props.variant === 1) return renderVariant1(props);
  if (props.variant === 2) return renderVariant2(props);
  return renderVariant3(props);
}
