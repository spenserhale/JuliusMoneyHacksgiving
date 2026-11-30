import { escapeHtml } from "../page";

/** The phone a notification lands on. The wallpaper, icons, and keyboard are drawn here, and the app is src/chat.ts at phone width. */
export type Phone = {
  clock: string;
  /** What the notification says. Tapping it opens the chat. */
  push: string;
} & ({ screen: "lock"; date: string } | { screen: "home" });

/** The pieces a phone shares with the clips in a browser. */
export interface ClipParts {
  face: string;
  mood: string;
  slip: string;
  thread: string;
  composer: (placeholder: string) => string;
  desk: string;
  /** Check-ins waiting in the inbox. */
  waiting: number;
}

function icon(shapes: string): string {
  return `<svg viewBox="0 0 24 24">${shapes}</svg>`;
}

function wallpaper(shapes: string): string {
  return `<svg class="phone-wall" viewBox="0 0 392 800" preserveAspectRatio="none">${shapes}</svg>`;
}

const sunset = wallpaper('<rect width="392" height="800" fill="#102d28"/><circle cx="196" cy="800" r="330" fill="#1b3a31"/><circle cx="196" cy="800" r="255" fill="#884722"/><circle cx="196" cy="800" r="185" fill="#ad633c"/><circle cx="196" cy="800" r="118" fill="#e69d6b"/>');
const hills = wallpaper('<rect width="392" height="800" fill="#456f52"/><circle cx="112" cy="392" r="70" fill="#e69d6b"/><path d="M0 470Q120 380 240 460T392 430V800H0Z" fill="#35543f"/><path d="M0 590Q150 500 270 580T392 560V800H0Z" fill="#243b2c"/><path d="M0 700Q110 640 220 690T392 680V800H0Z" fill="#102d28"/>');

const lockTools = [
  '<path d="M8 3h8v4l-2 3v10a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V10L8 7zM8 6h8"/>',
  '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
];
const apps = [
  ["Calendar", '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>'],
  ["Photos", '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 6-5 4 3 3-3 4 4"/>'],
  ["Maps", '<path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.4"/>'],
  ["Weather", '<path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18Z"/>'],
  ["Notes", '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M9 8h6M9 12h6M9 16h3"/>'],
  ["Clock", '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>'],
  ["Fitness", '<path d="M3 12h4l3-7 4 14 3-7h4"/>'],
] as const;
const dockApps = [
  '<path d="M6 3h3l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3Z"/>',
  '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  '<path d="M4 5h16v11H10l-4 4v-4H4z"/>',
  '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
];
const newChat = icon('<path d="M12 5v14M5 12h14"/>');
const settings = icon('<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"/>');
const signals = '<svg viewBox="0 0 68 16"><rect y="9" width="3.5" height="5" rx="1"/><rect x="5" y="6.5" width="3.5" height="7.5" rx="1"/><rect x="10" y="4" width="3.5" height="10" rx="1"/><rect x="15" y="1.5" width="3.5" height="12.5" rx="1"/><path d="M31 14.2 35 9.5a6 6 0 0 0-8 0zM24.5 7a9.5 9.5 0 0 1 13 0l1.7-2a12 12 0 0 0-16.4 0z"/><rect x="45" y="2" width="20" height="11.5" rx="3" fill="none" stroke="#fff" stroke-width="1.3" opacity=".6"/><rect x="47" y="4" width="13" height="7.5" rx="1.6"/><rect x="66" y="5.5" width="1.8" height="4.5" rx=".9" opacity=".6"/></svg>';

function keyRow(letters: string): string {
  return [...letters].map((letter) => `<span>${letter}</span>`).join("");
}

const keyboard = `<div class="phone-keys"><div>
                <p>${keyRow("qwertyuiop")}</p>
                <p>${keyRow("asdfghjkl")}</p>
                <p><span class="phone-key-shift">⇧</span>${keyRow("zxcvbnm")}<span class="phone-key-shift">⌫</span></p>
                <p><span class="phone-key-wide">123</span><span class="phone-key-space">space</span><span class="phone-key-wide">return</span></p>
              </div></div>`;

/** What is on the phone before the app opens. */
function renderBehind(phone: Phone): string {
  const note = `<div class="phone-note"><img src="/julius.png" alt="" width="43" height="43"><p><b>Julius Money</b><small>now</small><span class="phone-from">from Julius</span><span class="phone-push">${escapeHtml(phone.push)}</span></p></div>`;
  if (phone.screen === "lock") {
    return `<div class="phone-behind phone-lock">
              ${sunset}
              <p class="phone-date">${phone.date}</p>
              <p class="phone-time">${phone.clock}</p>
              ${note}
              ${lockTools.map((shapes) => `<i class="phone-tool">${icon(shapes)}</i>`).join("")}
            </div>`;
  }
  return `<div class="phone-behind phone-home">
              ${hills}
              <div class="phone-apps">${apps.map(([name, shapes]) => `<span><i>${icon(shapes)}</i>${name}</span>`).join("")}<span><i class="phone-julius"><img src="/julius.png" alt="" width="62" height="62"><b class="phone-badge">1</b></i>Julius</span></div>
              <div class="phone-dock-apps">${dockApps.map((shapes) => `<span><i>${icon(shapes)}</i></span>`).join("")}</div>
              ${note}
            </div>`;
}

/** A notification arrives, a tap opens the app out of it, and the conversation runs as it does in a browser. */
export function renderPhone(phone: Phone, { face, mood, slip, thread, composer, desk, waiting }: ClipParts): string {
  return `<div class="phone-set">
          <div class="phone-device">
            <i class="phone-side"></i><i class="phone-side"></i><i class="phone-side"></i><i class="phone-side"></i>
            <div class="phone-screen">
            ${renderBehind(phone)}
            <div class="phone-app">
              <div class="phone-rail">
                <div class="phone-top">
                  <p class="phone-views"><span>Inbox${waiting ? `<b>${waiting}</b>` : ""}</span><span class="phone-current">Chat</span></p>
                  <p class="phone-icons"><i>${newChat}</i><i>${settings}</i></p>
                </div>
                ${face}
                ${mood}
              </div>
              <div class="phone-thread">
              ${thread}
              </div>
              <div class="phone-dock">
              ${composer("Ask Julius anything…")}${desk}
              </div>
              ${keyboard}
            </div>
            <p class="phone-status"><span>${phone.clock}</span>${signals}</p>
            <i class="phone-island"></i><i class="phone-homebar"></i><i class="phone-touch"></i>
            </div>
          </div>
          ${slip}
        </div>`;
}
