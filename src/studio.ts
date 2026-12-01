import { spokenDate } from "@julius-money/core";
import { docsUrl, escapeHtml } from "./page";

/** The Studio Stage shell: Julius on the left, the view menu under him, and one canvas. Every signed-in page uses it. */
export type StudioView = "inbox" | "chat" | "catch-up";

export const gearIconSvg = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <circle cx="12" cy="12" r="3"></circle>
  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
</svg>`;

const inboxIconSvg = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M22 12h-6l-2 3h-4l-2-3H2"></path><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"></path>
</svg>`;

const chatIconSvg = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.9 8.9 0 0 1-3.9-.9L3 20.5l1.6-4.6A8.4 8.4 0 1 1 21 11.5z"></path>
</svg>`;

const catchUpIconSvg = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M9 6h12"></path><path d="M9 12h12"></path><path d="M9 18h12"></path><path d="m3 6 1 1 2-2"></path><path d="m3 12 1 1 2-2"></path><path d="m3 18 1 1 2-2"></path>
</svg>`;

export function studioHead(title: string): string {
  return `  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#1f3426">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Julius">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="apple-touch-icon" href="/icon.png">
  <title>${escapeHtml(title)} · Julius Money</title>
`;
}

/** A visitor's copy of the app in the web demo. */
export interface StudioDemo {
  /** The day the copy stands on. */
  date: string;
  /** The walkthrough this demo belongs to. */
  home: string;
  /** Served to the public, so nothing on the page is for the owner to fix. */
  hosted: boolean;
}

function demoControls({ home }: StudioDemo): string {
  return `<div class="demo-links">
          <form method="post" action="/reset"><button class="btn-outline" type="submit">Reset demo</button></form>
          <a href="${escapeHtml(home)}">Walkthrough</a>
        </div>`;
}

const demoLabel = ({ date }: StudioDemo) => `Fictional demo · ${spokenDate(date)}, ${date.slice(0, 4)}`;

interface RailOptions {
  active: StudioView;
  mood: string;
  moodLabel: string;
  /** Check-ins waiting for an answer. */
  pending?: number;
  catchUp?: boolean;
  /** Sits beside the settings button on a phone. */
  mobileAction?: string;
  /** What this view keeps under the menu: chats, or the parts of the inbox. */
  lower?: string;
  demo?: StudioDemo;
}

/** Julius, the view menu, and whatever the current view keeps beside its canvas. */
export function studioRail({ active, mood, moodLabel, pending = 0, catchUp = false, mobileAction = "", lower = "", demo }: RailOptions): string {
  const views: { id: StudioView; href: string; label: string; icon: string; count?: number }[] = [
    { id: "inbox", href: "/", label: "Inbox", icon: inboxIconSvg, count: pending },
    { id: "chat", href: "/chat", label: "Chat", icon: chatIconSvg },
    ...(catchUp ? [{ id: "catch-up" as const, href: "/catch-up", label: "Catch up", icon: catchUpIconSvg }] : []),
  ];
  return `  <aside class="stage-rail">
    <div class="rail-bar">
      <span class="brand">Julius Money</span>
      <div class="rail-links mobile-only">
        ${mobileAction}
        <button type="button" class="settings-trigger settings-trigger--dark settings-trigger--icon" data-settings-toggle aria-expanded="false" aria-label="Open settings">${gearIconSvg}</button>
      </div>
    </div>
    <div class="spotlight">
      <div class="arch" data-face-stage>
        <span class="arch-ring" aria-hidden="true"></span>
        <julius-face expression="${mood}" idle stylesheet="/rig/julius-face.css" style="--julius-size: 184px">
          <img src="/icon.png" alt="Julius Money" width="184" height="184">
        </julius-face>
      </div>
      <div class="caption">
        <span class="waves" aria-hidden="true"><i></i><i></i><i></i></span>
        <span data-mood-label>${escapeHtml(moodLabel)}</span>
      </div>
    </div>
    <nav class="views" aria-label="Views">
      ${views.map(({ id, href, label, icon, count }) => `<a href="${href}"${id === active ? ' aria-current="page"' : ""}>${icon}<span>${label}</span>${
        count ? `<b class="views-count" aria-label="${count} waiting">${count}</b>` : ""}</a>`).join("\n      ")}
    </nav>
    ${lower}
    ${demo ? `<div class="rail-demo">
      <p>${demoLabel(demo)}</p>
      ${demoControls(demo)}
    </div>` : ""}
    <div class="rail-foot">
      <button type="button" class="settings-trigger settings-trigger--dark" data-settings-toggle aria-expanded="false">${gearIconSvg}<span>Settings</span></button>
    </div>
  </aside>
`;
}

interface SettingsOptions {
  connection?: string;
  signedIn?: boolean;
  /** Shows push controls here. A page that already shows them in its canvas leaves this off. */
  push?: boolean;
  conversations?: string;
  help?: string;
  demo?: StudioDemo;
}

export function pushControls(enableLabel = "Enable push alerts"): string {
  return `<div class="push-bar" data-push-controls>
            <p class="push-status" data-push-status>Checking push alert status…</p>
            <div class="push-actions">
              <button type="button" class="btn-solid" data-push-enable hidden>${enableLabel}</button>
              <button type="button" class="btn-outline" data-push-test hidden>Test</button>
              <button type="button" class="btn-outline" data-push-disable hidden>Off</button>
            </div>
          </div>`;
}

export function studioSettings({ connection, signedIn, push, conversations = "", help = "", demo }: SettingsOptions): string {
  return `  <div class="settings-backdrop" data-settings-modal data-open="false" aria-hidden="true">
    <aside class="settings-panel" role="dialog" aria-modal="true" aria-label="Settings">
      <div class="settings-head">
        <h2>Settings</h2>
        <button type="button" class="btn-outline" data-settings-close>Done</button>
      </div>
      <div class="settings-body">
        ${demo ? `<section class="settings-section">
          <p class="settings-label">${demoLabel(demo)}</p>
          <p class="settings-value">This copy is yours. Resetting puts every charge and check-in back.</p>
          ${demoControls(demo)}
        </section>` : ""}
        ${connection ? `<section class="settings-section">
          <p class="settings-label">Models &amp; connection</p>
          <p class="settings-value" data-connection-info>${escapeHtml(connection)}</p>
        </section>` : ""}
        ${push ? `<section class="settings-section">
          <p class="settings-label">Push alerts</p>
          ${pushControls("Enable alerts")}
        </section>` : ""}
        ${conversations}
        <section class="settings-section">
          <p class="settings-label">Help</p>
          <div class="settings-links">
            ${help}
            <a href="${docsUrl}" target="_blank" rel="noreferrer">Documentation <span aria-hidden="true">↗</span></a>
          </div>
        </section>
        ${signedIn ? `<section class="settings-section settings-foot">
          <form class="logout-form" method="post" action="/logout"><button class="btn-outline" type="submit">Sign out</button></form>
        </section>` : ""}
      </div>
    </aside>
  </div>
`;
}

export const studioStyles = `    :root {
      --paper: #f6f2e9;
      --paper-deep: #ece4d3;
      --surface: #fffdfa;
      --forest: #35543f;
      --forest-deep: #243b2c;
      --forest-stage: #1f3426;
      --forest-ink: #f4efe3;
      --sage: #e4efe3;
      --sage-border: #c5dcc3;
      --sage-ink: #1d3326;
      --copper: #ae5c26;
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
      height: 100dvh; display: grid; grid-template-columns: 340px minmax(0, 1fr); overflow: hidden;
      color: var(--ink); background: var(--paper); font: 1rem/1.55 var(--font-sans);
      font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased;
    }
    p { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    a { color: var(--forest); font-weight: 600; text-decoration: none; }
    a:hover { text-decoration: underline; }
    a:focus-visible, button:focus-visible, textarea:focus-visible { outline: 2.5px solid var(--copper); outline-offset: 2px; }
    [hidden] { display: none !important; }
    .sr-only {
      position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
      overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
    }

    /* Keyframes */
    @keyframes msgRise {
      from { opacity: 0; transform: translateY(10px) scale(.985); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes haloPulse {
      0%, 100% { transform: scale(1); opacity: .45; }
      50% { transform: scale(1.08); opacity: .95; }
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
    @keyframes waveBar {
      0%, 100% { transform: scaleY(.35); opacity: .55; }
      50% { transform: scaleY(1); opacity: 1; }
    }
    @keyframes barGrow {
      from { transform: scaleX(0); }
      to { transform: scaleX(1); }
    }

    .msg-row { animation: msgRise .36s cubic-bezier(.22, 1, .36, 1) backwards; animation-delay: var(--delay, 0ms); }
    .msg-enter { animation: msgRise .3s cubic-bezier(.22, 1, .36, 1) both; }
    .face-pop { animation: facePop .42s cubic-bezier(.22, 1, .36, 1); }

    /* Left Spotlight Stage */
    .stage-rail {
      display: flex; flex-direction: column; min-height: 0; padding: 1.3rem;
      background:
        radial-gradient(circle at 50% 24%, rgba(230, 157, 107, .24), transparent 54%),
        radial-gradient(circle at 50% 86%, rgba(53, 84, 63, .5), transparent 60%),
        var(--forest-stage);
      color: var(--forest-ink); border-right: 1px solid rgba(246, 242, 233, .1);
    }
    .rail-bar { display: flex; align-items: center; justify-content: space-between; gap: .6rem; }
    .brand { font: 600 1.12rem/1.1 var(--font-serif); color: #fffdfa; }
    .rail-links { display: flex; align-items: center; gap: .5rem; }
    .rail-links a { color: rgba(244, 239, 227, .86); font-size: .86rem; }
    .rail-links a:hover { color: #fffdfa; }

    .spotlight {
      margin: 1.4rem auto 1rem; display: flex; flex-direction: column; align-items: center; gap: .9rem;
      width: 100%;
    }
    .arch {
      position: relative; width: 204px; height: 204px; border-radius: 999px;
      display: grid; place-items: center; background: var(--paper);
      box-shadow: 0 24px 52px rgba(0, 0, 0, .36), 0 0 0 6px rgba(246, 242, 233, .08);
      transition: width .26s ease, height .26s ease, transform .3s cubic-bezier(.22,1,.36,1), box-shadow .3s ease;
    }
    .arch-ring {
      position: absolute; inset: -11px; border-radius: 999px; pointer-events: none;
      border: 2px solid rgba(246, 242, 233, .18); transition: border-color .28s ease;
    }
    [data-chat-root][data-mood="thinking"] .arch,
    [data-chat-root][data-typing="true"] .arch {
      transform: scale(1.04);
      box-shadow: 0 26px 56px rgba(0, 0, 0, .42), 0 0 0 6px rgba(230, 157, 107, .42);
      animation: faceFloat 2.3s infinite ease-in-out;
    }
    [data-chat-root][data-mood="thinking"] .arch-ring,
    [data-chat-root][data-typing="true"] .arch-ring {
      border-color: #e69d6b; animation: haloPulse 1.6s infinite ease-in-out;
    }

    .caption {
      display: inline-flex; align-items: center; gap: .6rem;
      padding: .42rem .9rem; border-radius: .85rem; max-width: 100%;
      background: rgba(255, 253, 250, .1); border: 1px solid rgba(246, 242, 233, .2);
      color: #fffdfa; font-size: .84rem; font-weight: 600;
      transition: background .2s ease, border-color .2s ease;
    }
    [data-chat-root][data-mood="thinking"] .caption,
    [data-chat-root][data-typing="true"] .caption {
      background: rgba(174, 92, 38, .38); border-color: rgba(230, 157, 107, .65);
    }
    .waves { display: inline-flex; align-items: center; gap: 3px; height: 14px; }
    .waves i {
      display: block; width: 3px; height: 100%; border-radius: 999px; background: #9ad19c;
      transform: scaleY(.35); transition: background .2s ease;
    }
    [data-chat-root][data-mood="thinking"] .waves i,
    [data-chat-root][data-typing="true"] .waves i {
      background: #f6c49d; animation: waveBar .95s infinite ease-in-out;
    }
    .waves i:nth-child(2) { animation-delay: .15s; }
    .waves i:nth-child(3) { animation-delay: .3s; }

    /* View menu */
    .views { display: grid; gap: .2rem; margin-bottom: .95rem; }
    .views a {
      display: flex; align-items: center; gap: .7rem; min-height: 42px; padding: .42rem .7rem; border-radius: .72rem;
      color: rgba(244, 239, 227, .86); font-size: .95rem; transition: background .15s ease, color .15s ease;
    }
    .views a:hover { background: rgba(246, 242, 233, .12); color: #fffdfa; text-decoration: none; }
    .views a[aria-current="page"] { background: var(--paper); color: var(--forest-deep); box-shadow: 0 6px 18px rgba(0, 0, 0, .22); }
    .views svg { flex: none; }
    .views-count {
      margin-left: auto; min-width: 1.5rem; padding: .05rem .42rem; border-radius: 999px; text-align: center;
      background: #c9713a; color: #fffdfa; font-size: .76rem; font-weight: 750; line-height: 1.35rem;
    }
    .stage-rail a:focus-visible, .stage-rail button:focus-visible { outline-color: #f6c49d; }

    /* New Chat button + Threads list */
    .new-chat-form { margin: 0; }
    .new-chat-btn {
      width: 100%; display: inline-flex; align-items: center; justify-content: center; gap: .45rem;
      padding: .56rem .9rem; border-radius: .72rem; border: 1px solid rgba(246, 242, 233, .26);
      background: rgba(246, 242, 233, .12); color: #fffdfa; font: inherit; font-size: .88rem; font-weight: 650;
      cursor: pointer; transition: background .16s ease, border-color .16s ease, transform .16s ease;
    }
    .new-chat-btn:hover { background: rgba(246, 242, 233, .22); border-color: rgba(246, 242, 233, .45); transform: translateY(-1px); }
    .new-chat-btn--compact {
      width: auto; padding: .34rem .72rem; border-radius: 999px; font-size: .8rem;
    }

    .threads {
      flex: 1; min-height: 0; overflow-y: auto; margin-top: .75rem; padding-top: .85rem;
      border-top: 1px solid rgba(246, 242, 233, .12);
    }
    .threads-label {
      font-size: .7rem; font-weight: 700; letter-spacing: .09em; text-transform: uppercase;
      color: rgba(244, 239, 227, .55); margin: 0 0 .4rem;
    }
    .thread-list + .threads-label { margin-top: .9rem; }
    .thread-list { display: grid; gap: .25rem; }
    .thread-list a {
      display: block; padding: .46rem .68rem; border-radius: .55rem; font-size: .88rem;
      color: rgba(244, 239, 227, .86); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      transition: background .15s ease, color .15s ease;
    }
    .thread-list a:hover { background: rgba(246, 242, 233, .12); color: #fffdfa; text-decoration: none; }
    .thread-list a[aria-current="page"] { background: var(--paper); color: var(--forest-deep); }

    .rail-foot {
      margin-top: .75rem; padding-top: .85rem; border-top: 1px solid rgba(246, 242, 233, .12);
      display: flex; align-items: center; justify-content: space-between; gap: .5rem;
    }

    .demo-links { display: flex; align-items: center; flex-wrap: wrap; gap: .45rem .85rem; font-size: .84rem; }
    .demo-links form { margin: 0; }
    .rail-demo {
      flex: none; margin-top: auto; padding: .7rem .8rem; display: grid; gap: .5rem; border-radius: .75rem;
      background: rgba(0, 0, 0, .18); color: rgba(244, 239, 227, .82); font-size: .84rem;
    }
    /* A short screen has no room for it under the menu. Settings has the same controls. */
    @media (max-height: 48rem) { .rail-demo { display: none; } }
    /* In the demo the portrait gives up room, so the list under the menu is not cut off. */
    @media (min-width: 861px) and (max-height: 60rem) {
      .stage-rail:has(.rail-demo) .spotlight { margin: .8rem auto .8rem; gap: .65rem; }
      .stage-rail:has(.rail-demo) .arch { width: 132px; height: 132px; }
      .stage-rail:has(.rail-demo) julius-face { --julius-size: 118px !important; }
    }
    .rail-demo a, .rail-demo .btn-outline { color: rgba(244, 239, 227, .92); }
    .rail-demo .btn-outline { border-color: rgba(244, 239, 227, .4); }
    .rail-demo .btn-outline:hover { background: rgba(246, 242, 233, .12); border-color: rgba(244, 239, 227, .7); }

    /* Right Full-Measure Conversation Canvas */
    .canvas {
      display: flex; flex-direction: column; min-width: 0; min-height: 0;
      background:
        radial-gradient(circle at 85% 6%, rgba(53, 84, 63, .06), transparent 44%),
        var(--paper);
    }
    .canvas-head {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: .75rem;
      padding: .72rem 1.6rem; border-bottom: 1px solid var(--rule);
      background: rgba(246, 242, 233, .88); backdrop-filter: blur(8px);
    }
    .canvas-head h1 { margin: 0; font: 500 1.15rem/1.15 var(--font-serif); color: var(--ink); }
    .head-actions { display: flex; align-items: center; gap: .5rem; }

    /* Settings trigger + Modal */
    .settings-trigger {
      display: inline-flex; align-items: center; gap: .4rem; border: 1px solid var(--rule);
      background: var(--surface); color: var(--ink); border-radius: 999px;
      padding: .36rem .75rem; font: inherit; font-size: .82rem; font-weight: 650; cursor: pointer;
      transition: background .16s ease, border-color .16s ease;
    }
    .settings-trigger:hover { background: var(--sage); border-color: var(--forest); color: var(--sage-ink); }
    .settings-trigger--dark {
      background: rgba(246, 242, 233, .12); border-color: rgba(246, 242, 233, .24); color: #fffdfa;
    }
    .settings-trigger--dark:hover { background: rgba(246, 242, 233, .22); border-color: rgba(246, 242, 233, .45); color: #fffdfa; }
    .settings-trigger--icon { padding: .4rem; width: 36px; height: 36px; justify-content: center; }

    .btn-solid {
      border: 0; background: var(--forest); color: #fffdfa; border-radius: .55rem;
      padding: .38rem .78rem; font: inherit; font-size: .84rem; font-weight: 650; cursor: pointer;
    }
    .btn-solid:hover { background: var(--forest-deep); }
    .btn-outline {
      border: 1px solid rgba(53, 84, 63, .35); background: transparent; color: var(--forest); border-radius: .55rem;
      padding: .34rem .72rem; font: inherit; font-size: .84rem; font-weight: 650; cursor: pointer;
    }
    .btn-outline:hover { background: var(--sage); border-color: var(--forest); }
    .logout-form { display: inline; margin: 0; }

    .settings-backdrop {
      position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 1.25rem;
      background: rgba(24, 34, 28, .4); backdrop-filter: blur(3px);
      opacity: 0; pointer-events: none; transition: opacity .22s ease;
    }
    .settings-backdrop[data-open="true"] { opacity: 1; pointer-events: auto; }
    .settings-panel {
      width: min(100%, 26rem); max-height: min(86dvh, 38rem);
      background: var(--surface); color: var(--ink); border: 1px solid #d5ccb9; border-radius: 1.25rem;
      box-shadow: 0 24px 60px rgba(24, 34, 28, .28);
      display: flex; flex-direction: column; overflow: hidden;
      transform: translateY(10px) scale(.97); transition: transform .24s cubic-bezier(.22,1,.36,1);
    }
    .settings-backdrop[data-open="true"] .settings-panel { transform: translateY(0) scale(1); }
    .settings-head {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: .75rem;
      padding: 1rem 1.2rem; border-bottom: 1px solid var(--rule);
    }
    .settings-head h2 { margin: 0; font: 600 1.15rem/1.15 var(--font-serif); color: var(--forest-deep); }
    .settings-body {
      flex: 1; min-height: 0; overflow-y: auto; padding: 1.1rem 1.2rem; display: grid; gap: 1.15rem; align-content: start;
    }
    .settings-section { display: grid; gap: .45rem; }
    .settings-label { font-size: .72rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
    .settings-value {
      padding: .65rem .8rem; border-radius: .65rem; background: var(--paper); border: 1px solid var(--rule);
      font-size: .86rem; color: var(--ink);
    }
    .push-bar {
      padding: .7rem .8rem; border-radius: .7rem; background: var(--paper); border: 1px solid var(--rule);
      display: grid; gap: .55rem; font-size: .84rem; color: var(--muted);
    }
    .push-status[data-error="true"] { color: var(--danger); font-weight: 650; }
    .push-actions { display: flex; gap: .45rem; flex-wrap: wrap; }
    .settings-links { display: grid; gap: .25rem; }
    .settings-links a {
      padding: .45rem .65rem; border-radius: .55rem; color: var(--ink); font-size: .88rem;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .settings-links a:hover { background: var(--paper); text-decoration: none; }
    .settings-links a[aria-current="page"] { background: var(--sage); color: var(--sage-ink); }
    .settings-foot { padding-top: .75rem; border-top: 1px solid var(--rule); }
    .mobile-only { display: none; }

    @media (max-width: 860px) {
      body { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
      .stage-rail { position: relative; padding: .65rem 1rem .95rem; border-right: 0; border-bottom: 1px solid rgba(36, 59, 44, .25); }
      .mobile-only { display: inline-flex; }
      .brand { display: none; }
      .rail-bar { justify-content: flex-end; min-height: 40px; }
      /* The menu takes the top left corner, where the name sits on a wide screen. */
      .views { position: absolute; top: .65rem; left: 1rem; display: flex; gap: .1rem; margin: 0; padding: .16rem; border-radius: 999px; background: rgba(0, 0, 0, .22); }
      .views a { gap: .35rem; min-height: 36px; padding: .2rem .7rem; border-radius: 999px; font-size: .84rem; }
      .views svg { display: none; }
      .views-count { margin-left: 0; min-width: 1.2rem; padding: 0 .3rem; font-size: .7rem; line-height: 1.15rem; }
      .new-chat-btn--compact { min-height: 36px; padding: .34rem .6rem; }
      .new-chat-btn--compact span { display: none; }
      .spotlight { margin: .5rem auto 0; gap: .55rem; }
      .arch { width: 138px; height: 138px; }
      .arch julius-face { --julius-size: 124px !important; transition: width .24s ease; }
      /* A list needs the room more than the portrait does. */
      [data-view] .arch { width: 92px; height: 92px; }
      [data-view] .arch julius-face { --julius-size: 82px !important; }
      .rail-new-chat, .threads, .rail-demo, .rail-foot, .canvas-head { display: none; }
    }
    @media (max-width: 23.5rem) {
      .views a { padding: .2rem .5rem; font-size: .8rem; }
    }
    @media (min-width: 861px) { .phone-only { display: none !important; } }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
    }
`;

export interface StudioOptions {
  signedIn?: boolean;
  pushEnabled?: boolean;
  devReload?: boolean;
  catchUp?: boolean;
  /** Check-ins waiting in the inbox, for the sidebar. */
  pending?: number;
  connection?: string;
  ownerName?: string;
  demo?: StudioDemo;
}

interface StudioPage {
  title: string;
  heading: string;
  view: StudioView;
  mood: string;
  moodLabel: string;
  content: string;
  options: StudioOptions;
  styles?: string;
  lower?: string;
  script?: string;
}

/** A page of cards on the Studio canvas. The chat lays out its own canvas. */
export function studioPage({ title, heading, view, mood, moodLabel, content, options, styles = "", lower, script }: StudioPage): string {
  const { signedIn, pushEnabled, devReload, catchUp, pending, connection, demo } = options;
  return `<!doctype html>
<html lang="en">
<head>
${studioHead(title)}  <style>
${studioStyles}${deskStyles}${styles}  </style>
</head>
<body data-chat-root data-view="${view}" data-mood="${mood}" data-typing="false">
${studioRail({ active: view, mood, moodLabel, pending, catchUp, lower, demo })}  <main class="canvas">
    <header class="canvas-head">
      <h1>${escapeHtml(heading)}</h1>
      <div class="head-actions">
        <button type="button" class="settings-trigger settings-trigger--icon" data-settings-toggle aria-expanded="false" aria-label="Open settings">${gearIconSvg}</button>
      </div>
    </header>
    <div class="desk">
      <div class="desk-inner">
      ${content}
      ${pushEnabled ? pushControls() : ""}
      </div>
    </div>
  </main>
${studioSettings({ connection, signedIn, demo })}  <script type="module" src="/chat-ui.js"></script>
  ${script ? `<script src="${script}" defer></script>` : ""}
  ${pushEnabled ? '<script src="/push-client.js" defer></script>' : ""}
  ${devReload ? '<script src="/dev-reload.js" defer></script>' : ""}
</body>
</html>`;
}

/** Cards, forms, and buttons on the canvas. The variable names match what catch-up and demo data already use. */
const deskStyles = `
    .desk {
      --pine: var(--forest-deep); --canvas: var(--paper); --radius-control: .8rem;
      flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scroll-behavior: smooth;
    }
    .desk-inner { display: grid; gap: 2.1rem; width: min(100% - 2.5rem, 54rem); margin: 0 auto; padding: 1.9rem 0 3rem; }
    .desk-inner > * { min-width: 0; }
    .desk p { white-space: normal; }
    .desk .receipt { white-space: pre-line; }
    .desk h2 { margin: 0; font: 600 1.28rem/1.2 var(--font-serif); color: var(--forest-deep); }
    .desk h3 { margin: 0; }
    .desk .section-note, .desk .muted { color: var(--muted); font-size: .92rem; }
    .desk .section-note { margin: .25rem 0 .85rem; }
    .desk ul { display: grid; gap: .95rem; margin: .85rem 0 0; padding: 0; list-style: none; }
    .desk .section-note + ul, .desk .progress + ul { margin-top: 0; }
    .desk li, .desk .empty {
      min-width: 0; padding: 1.15rem 1.35rem; background: var(--surface); border: 1px solid rgba(222, 215, 202, .95); border-radius: 1.15rem;
      box-shadow: 0 4px 18px rgba(37, 37, 30, .04);
    }
    .desk .empty { color: var(--muted); border-style: dashed; box-shadow: none; text-align: center; }
    .desk form { margin: 0; }
    .desk .actions, .desk .aside { display: flex; flex-wrap: wrap; align-items: center; gap: .55rem; margin-top: .95rem; }
    .desk button:not(.settings-trigger) {
      display: inline-flex; align-items: center; justify-content: center; gap: .45rem; min-height: 44px; padding: .5rem 1.05rem;
      border: 1.5px solid var(--forest); border-radius: 999px; background: var(--forest); color: #fffdfa; font: inherit; font-size: .93rem; font-weight: 650; cursor: pointer;
      transition: background .18s ease, border-color .18s ease, transform .18s cubic-bezier(.22, 1, .36, 1), box-shadow .18s ease;
    }
    .desk button:hover { background: var(--forest-deep); border-color: var(--forest-deep); transform: translateY(-1px); box-shadow: 0 6px 14px rgba(36, 59, 44, .2); }
    .desk button:active { transform: none; box-shadow: none; }
    .desk button.secondary, .desk button.ghost, .desk button.btn-outline { background: transparent; border-color: #cfc6b6; color: var(--forest-deep); }
    .desk button.secondary:hover, .desk button.ghost:hover, .desk button.btn-outline:hover { background: var(--sage); border-color: var(--forest); color: var(--sage-ink); box-shadow: none; }
    .desk button.chip { min-height: 40px; padding: .4rem .9rem; border: 1px solid var(--rule); background: var(--surface); color: var(--ink); font-size: .88rem; font-weight: 550; }
    .desk button.chip:hover { background: var(--sage); border-color: var(--forest); color: var(--sage-ink); box-shadow: 0 4px 12px rgba(53, 84, 63, .12); }
    .desk a.chip { display: inline-flex; align-items: center; min-height: 40px; padding: .3rem .85rem; border: 1px solid var(--rule); border-radius: 999px; background: var(--surface); color: var(--ink); font-size: .86rem; font-weight: 550; }
    .desk label { display: block; color: var(--muted); font-size: .86rem; font-weight: 650; }
    .desk input:not([type="checkbox"], [type="hidden"]), .desk textarea, .desk select {
      display: block; width: 100%; min-height: 44px; margin-top: .25rem; padding: .5rem .75rem; border: 1.5px solid #cfc6b6; border-radius: .8rem;
      background: var(--surface); color: var(--ink); font: inherit; font-weight: 400;
    }
    .desk textarea { resize: vertical; }
    .desk input:focus-visible, .desk textarea:focus-visible, .desk select:focus-visible, .desk summary:focus-visible { outline: 2.5px solid var(--copper); outline-offset: 2px; }
    .desk .budget-reply { display: grid; gap: .7rem; padding-bottom: .4rem; }
    .desk summary { display: inline-flex; align-items: center; min-height: 44px; color: var(--muted); font-size: .88rem; font-weight: 600; text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: .25em; cursor: pointer; }
    .desk summary:hover { color: var(--forest-deep); text-decoration-color: currentColor; }
    .desk .reply-note { white-space: pre-wrap; }
    .desk .error { color: var(--danger); font-weight: 650; }
    .desk .notice { padding: .7rem .95rem; border: 1px solid var(--sage-border); border-radius: .82rem; background: #f4f7f3; color: var(--sage-ink); font-size: .94rem; }
    .desk .push-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .6rem 1rem; padding: .8rem 1.1rem; border-radius: 1rem; background: rgba(255, 253, 250, .7); }
    .desk .push-actions button { min-height: 40px; }
    /* Alerts that are still off sit at the top. Once on, the controls move to the end. */
    .desk-inner > header { order: -2; }
    .desk-inner > .push-bar:has([data-push-enable]:not([hidden])) { order: -1; }
    @media (max-width: 860px) {
      .desk-inner { width: min(100% - 1.5rem, 54rem); gap: 1.7rem; padding: 1.2rem 0 2.2rem; }
    }
`;
