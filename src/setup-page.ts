import { readFileSync } from "node:fs";
import { heartbeatPrompt, heartbeatSpriteToken } from "./heartbeat-prompt";
import { handoffCommand, type Handoff } from "./setup-handoff";

const optionalKeys = ["telegramToken", "decisionModel", "typesafeKey", "ollamaModel", "ollamaKey", "sprite", "boxFileId"] as const satisfies readonly (keyof Handoff)[];

/** One setup document. Answers stay in page memory; the copied command is the handoff. */
export function wizardPage(): string {
  const html = page();
  const script = wizardSource(html);
  const command = new Function(`${script}; return command;`)() as (state: Handoff) => string;
  const samples: Handoff[] = [
    { v: 1, target: "local", decision: "off", ollama: "off", telegramToken: "123456:abc", publicUrl: false, replaceWebhook: false },
    { v: 1, target: "sprite", decision: "ollama-cloud", ollama: "cloud", telegramToken: "123456:abc", ollamaKey: "sk-test", sprite: "julius-demo", boxFileId: "42", publicUrl: true, replaceWebhook: false },
    {
      v: 1, target: "sprite", decision: "typesafe", ollama: "local", telegramToken: "123456:abc",
      decisionModel: "jev-latest", typesafeKey: "ts-test", ollamaModel: "gemma4:31b", ollamaKey: "sk-test",
      sprite: "julius-demo", boxFileId: "42", publicUrl: true, replaceWebhook: true,
    },
    { v: 1, target: "local", decision: "off", ollama: "off", telegramToken: "", decisionModel: "", publicUrl: false, replaceWebhook: false },
  ];
  for (const sample of samples) {
    if (command(sample) !== handoffCommand(sample)) throw new Error("wizard command does not match the handoff");
  }
  return html;
}

const wizardMarker = '<script id="wizard">';

/** The handoff script, not the face rig that sits ahead of it. */
export function wizardSource(html: string): string {
  const open = html.indexOf(wizardMarker);
  const close = html.indexOf("</script>", open);
  if (open < 0 || close < 0 || html.indexOf(wizardMarker, open + wizardMarker.length) !== -1) {
    throw new Error("wizard page needs one wizard script");
  }
  return html.slice(open + wizardMarker.length, close);
}

let bundledFace: string | undefined;

/** The stern face rig, as one classic script the loopback page can run inline. */
function faceSource(): string {
  if (bundledFace) return bundledFace;
  const dir = new URL("./public-demo/brand/rig/", import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, dir), "utf8");
  const classic = (source: string) => source.replace(/^import .*\n/gm, "").replace(/^export /gm, "");
  const bundled = [
    classic(read("traced-base.js")),
    classic(read("rig-core.js")),
    classic(read("julius-face.js")).replace(
      'if (!customElements.get("julius-face")) customElements.define("julius-face", JuliusFace);',
      'if (typeof customElements !== "undefined" && !customElements.get("julius-face")) customElements.define("julius-face", JuliusFace);',
    ),
  ].join("\n");
  if (bundled.includes("</script")) throw new Error("face script cannot contain a script end tag");
  bundledFace = bundled;
  return bundled;
}

function page(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'">
  <title>Set up Julius</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    body {
      margin: 0; background: #f5f1e8; color: #112a26;
      font: 1.125rem/1.5 "Avenir Next", Avenir, system-ui, sans-serif;
    }
    main { width: min(40rem, calc(100% - 2rem)); margin: 2.5rem auto 4rem; }
    header, section {
      margin-bottom: 1.25rem; padding: 1.25rem; background: #fffcf5;
      border: 2px solid #102d28; border-radius: 1.25rem;
    }
    header {
      display: grid; grid-template-columns: minmax(0, 1fr) minmax(6.5rem, 30%);
      gap: .75rem 1rem; align-items: center;
    }
    .masthead > :last-child { margin-bottom: 0; }
    #next-wrap { display: flex; }
    julius-face {
      --julius-size: 100%; display: block; width: 100%; aspect-ratio: 1; pointer-events: none;
    }
    header { box-shadow: 4px 4px 0 #102d28; }
    .brand { margin: 0; color: #ad633c; font-weight: 800; }
    h1 { margin: .25rem 0 .75rem; font-size: clamp(2rem, 7vw, 3rem); line-height: 1.1; letter-spacing: -.03em; }
    h2 { margin: 0 0 .75rem; font-size: 1.6rem; line-height: 1.2; }
    h3 { margin: 1.25rem 0 .5rem; font-size: 1.25rem; }
    p { margin: 0 0 .75rem; }
    a { color: #ad633c; font-weight: 650; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .95em; }
    .choices { display: grid; gap: .25rem; }
    label { display: grid; gap: .35rem; margin: .5rem 0; font-weight: 650; }
    .choice {
      display: flex; gap: .75rem; align-items: flex-start; min-height: 48px;
      margin: 0; padding: .65rem 0; font-weight: 500; cursor: pointer;
    }
    .choice strong, .hint { display: block; }
    .choice strong { font-weight: 750; }
    .hint { font-weight: 400; }
    input, textarea {
      display: block; width: 100%; min-height: 48px; padding: .6rem .75rem;
      color: inherit; background: #fffcf5; border: 2px solid #102d28; border-radius: .75rem;
      font: inherit; font-weight: 400;
    }
    textarea { min-height: 10rem; resize: vertical; }
    input[type="radio"], input[type="checkbox"] {
      width: 1.4rem; height: 1.4rem; min-height: 0; margin-top: .2rem; accent-color: #102d28;
    }
    button {
      min-height: 48px; padding: .7rem 1.2rem; color: #fffcf5; background: #102d28;
      border: 2px solid #102d28; border-radius: .75rem; font: inherit; font-weight: 650; cursor: pointer;
      box-shadow: 2px 2px 0 #ad633c;
    }
    button:disabled { opacity: .45; cursor: not-allowed; box-shadow: none; }
    #back { color: #102d28; background: transparent; box-shadow: none; }
    .nav { display: flex; gap: .75rem; }
    .warning { padding: .9rem 1rem; background: #f5f1e8; border-left: 4px solid #ad633c; }
    #summary { white-space: pre-line; }
    :focus-visible { outline: 3px solid #ad633c; outline-offset: 3px; }
  </style>
</head>
<body>
  <main>
    <header>
      <div class="masthead">
        <p class="brand">Julius Money</p>
        <h1>Set up Julius</h1>
        <p>Answer here. One step copies a command for a second terminal. Leave this page and the answers are gone.</p>
        <p><a href="https://docs.julius.money/operate/hacksgiving-local/" target="_blank" rel="noopener noreferrer">Read the docs</a></p>
        <p id="progress" aria-live="polite">Step 1 of 6</p>
      </div>
      <julius-face id="julius" expression="skeptical" idle decorative></julius-face>
    </header>
    <section data-step="where">
      <h2>Where Julius runs</h2>
      <div class="choices">
        <label class="choice">
          <input type="radio" name="target" value="sprite" checked>
          <span><strong>A Fly.io Sprite</strong><span class="hint">Fly.io allows him to be persistent and wakes when you chat or he receives new information.</span></span>
        </label>
        <label class="choice">
          <input type="radio" name="target" value="local">
          <span><strong>This computer</strong><span class="hint">This computer keeps the budget here.</span></span>
        </label>
      </div>
    </section>
    <!-- Telegram and BotFather are skipped for the submission deadline.
    <section data-step="telegram" hidden>
      <h2>Telegram</h2>
      <p><a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">Open BotFather</a></p>
      <p>In Telegram, send /newbot and follow the prompts. Paste the token here.</p>
      <p id="telegram-saved" hidden>A token is already saved. A blank field keeps it.</p>
      <label>Bot token
        <input id="telegramToken" type="password" autocomplete="off" spellcheck="false">
      </label>
    </section>
    -->
    <section data-step="categories" hidden>
      <h2>Categories</h2>
      <p>Who picks a category when Julius does not recognize a purchase?</p>
      <div class="choices">
        <label class="choice"><input type="radio" name="decision" value="off" checked> <span>Skip for now</span></label>
        <label class="choice"><input type="radio" name="decision" value="typesafe"> <span>TypeSafe</span></label>
        <label class="choice"><input type="radio" name="decision" value="ollama-cloud"> <span>Ollama Cloud</span></label>
        <label id="decision-local-choice" class="choice" hidden><input id="decision-local" type="radio" name="decision" value="ollama-local"> <span>This computer</span></label>
      </div>
      <div id="typesafe-fields" hidden>
        <p><a href="https://console.typesafe.ai/keys" target="_blank" rel="noopener noreferrer">Open TypeSafe keys</a></p>
        <p id="typesafe-saved" hidden>A key is already saved. A blank field keeps it.</p>
        <label>TypeSafe key
          <input id="typesafeKey" type="password" autocomplete="off" spellcheck="false">
        </label>
      </div>
      <p id="clef-note" hidden>Clef needs a paid plan or credits.</p>
      <div id="decision-ollama">
        <div id="ollama-key-field" hidden>
          <p><a href="https://ollama.com/settings/keys" target="_blank" rel="noopener noreferrer">Open Ollama keys</a></p>
          <p id="ollama-saved" hidden>A key is already saved. A blank field keeps it.</p>
          <label>Ollama key
            <input id="ollamaKey" type="password" autocomplete="off" spellcheck="false">
          </label>
        </div>
      </div>
      <div id="local-decision" hidden>
        <p id="decision-installed" hidden></p>
        <p id="decision-missing">Run <code>ollama pull nimble</code>.</p>
        <p><a href="https://ollama.com/search?c=decision" target="_blank" rel="noopener noreferrer">See decision models</a></p>
      </div>
    </section>
    <section data-step="voice" hidden>
      <h2>Voice</h2>
      <p>Ollama writes the line Julius says.</p>
      <div class="choices">
        <label class="choice"><input type="radio" name="ollama" value="local"> <span>This computer</span></label>
        <label class="choice"><input type="radio" name="ollama" value="cloud"> <span>Ollama Cloud</span></label>
        <label class="choice"><input type="radio" name="ollama" value="off" checked> <span>Skip</span></label>
      </div>
      <p id="voice-local-note" hidden>No voice model is installed on this computer.</p>
      <p id="voice-cloud-note" hidden>Ollama Cloud uses mimo-v2.6-flash.</p>
      <p id="ollama-key-kept" hidden>The Ollama key from categories will be used.</p>
      <div id="voice-ollama"></div>
    </section>
    <section data-step="sprite" hidden>
      <h2>Sprite</h2>
      <label>Sprite name
        <input id="spriteName" type="text" value="julius-demo" autocomplete="off" spellcheck="false">
      </label>
      <p>This creates that Sprite in your Fly.io account.</p>
      <p id="sprite-login"><a href="https://docs.fly.io/sprites/quickstart" target="_blank" rel="noopener noreferrer">Install the Sprites CLI</a> and run <code>sprite login</code> before pasting.</p>
      <h3>Box file</h3>
      <p>Upload fixtures/accounts.json to a fictional Box account.</p>
      <p><a href="https://fly.io/dashboard" target="_blank" rel="noopener noreferrer">Sprites connectors</a></p>
      <p><a href="https://fly.io/sprites/ecosystem/#use-sprites-with-box" target="_blank" rel="noopener noreferrer">Use Sprites with Box</a></p>
      <p id="box-saved" hidden>A file id is already saved. A blank field keeps it.</p>
      <label>Box file id
        <input id="boxFileId" type="text" inputmode="numeric" autocomplete="off" spellcheck="false">
      </label>
      <p class="warning">Your phone opens Julius without a Fly.io sign-in, so the Sprite address has to be public. Julius asks for an app password before the inbox or chat. Setup makes one and saves it in .env.sprite as APP_PASSWORD.</p>
      <p>Next stays off until this is checked.</p>
      <label class="choice">
        <input id="publicUrl" type="checkbox">
        <span>The Sprite address has to be public.</span>
      </label>
    </section>
    <section data-step="copy" hidden>
      <h2>Copy the command</h2>
      <p id="summary"></p>
      <label for="command">Command to paste</label>
      <textarea id="command" readonly rows="8" spellcheck="false"></textarea>
      <button type="button" id="copy">Copy the command</button>
      <p id="copy-status" role="status"></p>
      <p>Open a second terminal in this folder, paste, and press Return. You can close the first terminal after that.</p>
      <!-- Telegram pairing is skipped for the submission deadline.
      <p>A Telegram link appears. Open it and press Start within 3 minutes.</p>
      <label class="choice">
        <input id="replaceWebhook" type="checkbox">
        <span>This bot already has a webhook. Disconnect it.</span>
      </label>
      -->
    </section>
    <section data-step="heartbeat" hidden>
      <h2>Give Julius a heartbeat</h2>
      <p><strong>Optional, and highly recommended.</strong> A Sprite sleeps until something calls it, so on his own Julius waits for you to open him. With a heartbeat he speaks up first: the day before a renewal you have not answered, before the weekend, at the end of the month.</p>
      <p>It is a small Cloudflare Worker, and a free account is enough. Run the command from the last step first. Then paste this prompt into Claude, ChatGPT, or a coding agent. An agent opened in this folder can do the work. A chat walks you through it.</p>
      <label for="heartbeatPrompt">Prompt to paste</label>
      <textarea id="heartbeatPrompt" readonly rows="10" spellcheck="false"></textarea>
      <button type="button" id="copyHeartbeat">Copy the prompt</button>
      <p id="heartbeat-status" role="status"></p>
      <p><a href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Open Claude</a> · <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Open ChatGPT</a></p>
      <p>The prompt holds no keys. It tells the assistant never to ask for one.</p>
      <p>Not now? Close this page. Julius works without it, and the prompt is here the next time you run setup.</p>
    </section>
    <div class="nav">
      <button type="button" id="back" disabled>Back</button>
      <span id="next-wrap"><button type="button" id="next">Next</button></span>
    </div>
  </main>
  <noscript><p>This page needs JavaScript in this browser.</p></noscript>
  <script id="face">
${faceSource()}
  </script>
  <script id="wizard">
${browserScript()}
  </script>
</body>
</html>`;
}

function browserScript(): string {
  return `
"use strict";
let step = 0;
let choseDecision = false;
let choseVoice = false;
let target = "sprite";
let decision = "off";
let ollama = "off";
let telegramToken = "";
let decisionModel = "";
let typesafeKey = "";
let ollamaModel = "";
let ollamaKey = "";
let ollamaKeyFromCategories = false;
let sprite = "julius-demo";
let boxFileId = "";
let publicUrl = false;
let replaceWebhook = false;
let context = emptyContext();

function emptyContext() {
  return {
    voiceModels: [],
    decisionModels: [],
    spriteSignedIn: false,
    saved: { telegramToken: false, typesafeKey: false, ollamaKey: false, boxFileId: false },
  };
}

function command(state) {
  const body = { v: state.v, target: state.target, decision: state.decision, ollama: state.ollama };
  const optional = ${JSON.stringify(optionalKeys)};
  for (const key of optional) if (state[key]) body[key] = state[key];
  if (state.publicUrl) body.publicUrl = true;
  if (state.replaceWebhook) body.replaceWebhook = true;
  return [" bun run demo:setup apply <<'JULIUS'", JSON.stringify(body), "JULIUS"].join(String.fromCharCode(10));
}

function rememberModels() {
  if (decision === "typesafe") decisionModel = "jev-latest";
  else if (decision === "ollama-cloud") decisionModel = "clef";
  else if (decision === "ollama-local") decisionModel = context.decisionModels[0] || "";
  else decisionModel = "";
  if (ollama === "cloud") ollamaModel = "mimo-v2.6-flash";
  else if (ollama === "local") ollamaModel = context.voiceModels[0] || "";
  else ollamaModel = "";
}

function current() {
  rememberModels();
  const cloudKey = decision === "ollama-cloud" || ollama === "cloud";
  return {
    v: 1,
    target: target,
    decision: decision,
    ollama: ollama,
    telegramToken: telegramToken,
    decisionModel: decisionModel,
    typesafeKey: decision === "typesafe" ? typesafeKey : "",
    ollamaModel: ollamaModel,
    ollamaKey: cloudKey ? ollamaKey : "",
    sprite: target === "sprite" ? sprite : "",
    boxFileId: target === "sprite" ? boxFileId : "",
    publicUrl: target === "sprite" && publicUrl,
    replaceWebhook: replaceWebhook,
  };
}

function steps() {
  // The telegram step stays in the page source, commented out, until that setup is ready.
  if (target === "sprite") return ["where", "categories", "voice", "sprite", "copy", "heartbeat"];
  return ["where", "categories", "voice", "copy"];
}

function byId(id) {
  return document.getElementById(id);
}

function plainSummary() {
  rememberModels();
  const lines = [];
  if (target === "local") lines.push("Julius will run on this computer. The budget stays here.");
  else if (sprite) lines.push("Julius will run on a Fly.io Sprite named " + sprite + ". This creates that Sprite in your Fly.io account.");
  else lines.push("Julius will run on a Fly.io Sprite. A name is still needed.");
  // Telegram setup is commented out for now.
  // if (telegramToken) lines.push("A Telegram token was entered.");
  // else if (context.saved.telegramToken) lines.push("A saved Telegram token will be kept.");
  // else lines.push("A Telegram token is still needed.");
  if (decision === "off") lines.push("Categories stay off for now.");
  else if (decision === "typesafe") {
    lines.push("TypeSafe will pick categories.");
    if (typesafeKey) lines.push("A TypeSafe key was entered.");
    else if (context.saved.typesafeKey) lines.push("A saved TypeSafe key will be kept.");
    else lines.push("A TypeSafe key is still needed.");
  } else if (decision === "ollama-cloud") lines.push("Clef on Ollama Cloud will pick categories. Clef needs a paid plan or credits.");
  else if (decisionModel) lines.push("This computer will pick categories with " + decisionModel + ".");
  else lines.push("This computer will pick categories after ollama pull nimble.");
  if (ollama === "off") lines.push("Voice stays off.");
  else if (ollama === "local") lines.push(ollamaModel ? "This computer will speak with " + ollamaModel + "." : "Voice is set to this computer, but no model is installed.");
  else lines.push("Ollama Cloud will speak with mimo-v2.6-flash.");
  if (decision === "ollama-cloud" || ollama === "cloud") {
    if (ollamaKey) lines.push("An Ollama key was entered.");
    else if (context.saved.ollamaKey) lines.push("A saved Ollama key will be kept.");
    else lines.push("An Ollama key is still needed.");
  }
  if (target === "sprite") {
    if (boxFileId) lines.push("A Box file id was entered.");
    else if (context.saved.boxFileId) lines.push("A saved Box file id will be kept.");
    else lines.push("A Box file id is still needed.");
    lines.push(publicUrl ? "The Sprite address will be public. Julius asks for the app password saved in .env.sprite." : "The public Sprite address is not approved yet.");
  }
  if (replaceWebhook) lines.push("This bot's current webhook will be disconnected.");
  return lines.join(String.fromCharCode(10));
}

function placeOllamaKey() {
  const field = byId("ollama-key-field");
  const onCategories = decision === "ollama-cloud";
  const alreadyEntered = ollamaKeyFromCategories && ollamaKey !== "";
  const onVoice = ollama === "cloud" && !onCategories && !alreadyEntered;
  if (onCategories) byId("decision-ollama").append(field);
  else if (onVoice) byId("voice-ollama").append(field);
  field.hidden = !onCategories && !onVoice;
  byId("clef-note").hidden = !onCategories;
  const reused = ollama === "cloud" && !onVoice && (alreadyEntered || context.saved.ollamaKey);
  const kept = byId("ollama-key-kept");
  kept.hidden = !reused;
  kept.textContent = ollamaKey ? "The Ollama key from categories will be used." : "A saved Ollama key will be kept.";
}

function mirror(id, value) {
  const input = byId(id);
  if (!input || document.activeElement === input) return;
  if (input.value !== value) input.value = value;
}

function paint(moved) {
  const order = steps();
  if (step >= order.length) step = order.length - 1;
  const sections = document.querySelectorAll("[data-step]");
  for (const section of sections) section.hidden = section.getAttribute("data-step") !== order[step];
  byId("progress").textContent = "Step " + (step + 1) + " of " + order.length;
  byId("back").disabled = step === 0;
  const next = byId("next");
  next.hidden = step === order.length - 1;
  next.textContent = order[step] === "copy" ? "Next: a heartbeat (optional)" : "Next";
  next.disabled = order[step] === "sprite" && !publicUrl;
  if (target === "sprite" && decision === "ollama-local") decision = "off";
  byId("decision-local-choice").hidden = target === "sprite";
  const radios = document.querySelectorAll('input[type="radio"]');
  for (const radio of radios) {
    if (radio.name === "target") radio.checked = radio.value === target;
    if (radio.name === "decision") radio.checked = radio.value === decision;
    if (radio.name === "ollama") radio.checked = radio.value === ollama;
  }
  byId("typesafe-fields").hidden = decision !== "typesafe";
  byId("typesafe-saved").hidden = !context.saved.typesafeKey;
  byId("ollama-saved").hidden = !context.saved.ollamaKey;
  const telegramSaved = byId("telegram-saved");
  if (telegramSaved) telegramSaved.hidden = !context.saved.telegramToken;
  byId("box-saved").hidden = !context.saved.boxFileId;
  byId("sprite-login").hidden = Boolean(context.spriteSignedIn);
  byId("local-decision").hidden = decision !== "ollama-local";
  const installed = context.decisionModels;
  byId("decision-installed").hidden = installed.length === 0;
  byId("decision-installed").textContent = installed.length ? "Installed on this computer: " + installed.join(", ") + ". Julius will use " + installed[0] + "." : "";
  byId("decision-missing").hidden = installed.length > 0;
  const voiceName = context.voiceModels[0] || "";
  byId("voice-local-note").hidden = ollama !== "local";
  byId("voice-local-note").textContent = voiceName ? "This computer will use " + voiceName + "." : "No voice model is installed on this computer.";
  byId("voice-cloud-note").hidden = ollama !== "cloud";
  placeOllamaKey();
  mirror("telegramToken", telegramToken);
  mirror("typesafeKey", typesafeKey);
  mirror("ollamaKey", ollamaKey);
  mirror("spriteName", sprite);
  mirror("boxFileId", boxFileId);
  byId("publicUrl").checked = publicUrl;
  const webhook = byId("replaceWebhook");
  if (webhook) webhook.checked = replaceWebhook;
  const area = byId("command");
  if (document.activeElement !== area) area.value = command(current());
  byId("summary").textContent = plainSummary();
  byId("heartbeatPrompt").value = heartbeatText();
  if (!moved) return;
  const heading = document.querySelector("[data-step]:not([hidden]) h2");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}

function takeText(input) {
  if (input.id === "telegramToken") telegramToken = input.value;
  else if (input.id === "typesafeKey") typesafeKey = input.value;
  else if (input.id === "ollamaKey") {
    ollamaKey = input.value;
    if (decision === "ollama-cloud") ollamaKeyFromCategories = ollamaKey !== "";
  }
  else if (input.id === "spriteName") sprite = input.value;
  else if (input.id === "boxFileId") boxFileId = input.value;
  else return false;
  return true;
}

function changed(event) {
  const input = event.target;
  if (!input) return;
  if (input.name === "target") {
    target = input.value;
    if (target === "sprite" && decision === "ollama-local") decision = "off";
    if (target !== "sprite" && !choseDecision && context.decisionModels[0]) decision = "ollama-local";
  } else if (input.name === "decision") {
    choseDecision = true;
    decision = input.value;
  } else if (input.name === "ollama") {
    choseVoice = true;
    ollama = input.value;
  } else if (input.id === "publicUrl") publicUrl = input.checked;
  else if (input.id === "replaceWebhook") replaceWebhook = input.checked;
  else if (!takeText(input)) return;
  paint(false);
}

function capture() {
  const picked = document.querySelector('input[name="target"]:checked');
  if (picked) target = picked.value;
  const category = document.querySelector('input[name="decision"]:checked');
  if (category) decision = category.value;
  const voice = document.querySelector('input[name="ollama"]:checked');
  if (voice) ollama = voice.value;
  const tokenField = byId("telegramToken");
  if (tokenField) telegramToken = tokenField.value;
  typesafeKey = byId("typesafeKey").value;
  ollamaKey = byId("ollamaKey").value;
  sprite = byId("spriteName").value || "julius-demo";
  boxFileId = byId("boxFileId").value;
  publicUrl = byId("publicUrl").checked;
  const webhookField = byId("replaceWebhook");
  if (webhookField) replaceWebhook = webhookField.checked;
}

async function loadContext() {
  try {
    const response = await fetch("/context");
    if (!response.ok) return;
    const body = await response.json();
    if (!body || typeof body !== "object") return;
    const saved = body.saved || {};
    context = {
      voiceModels: Array.isArray(body.voiceModels) ? body.voiceModels : [],
      decisionModels: Array.isArray(body.decisionModels) ? body.decisionModels : [],
      spriteSignedIn: Boolean(body.spriteSignedIn),
      saved: {
        telegramToken: Boolean(saved.telegramToken),
        typesafeKey: Boolean(saved.typesafeKey),
        ollamaKey: Boolean(saved.ollamaKey),
        boxFileId: Boolean(saved.boxFileId),
      },
    };
  } catch {
    return;
  }
  if (!choseDecision && target !== "sprite" && context.decisionModels[0]) decision = "ollama-local";
  if (!choseVoice) ollama = context.voiceModels[0] ? "local" : "off";
}

const heartbeatTemplate = ${JSON.stringify(heartbeatPrompt()).replaceAll("<", "\\u003c")};

/** The prompt with this Sprite's name. It never carries a key. */
function heartbeatText() {
  const name = /^[a-z0-9-]{1,63}$/.test(sprite) ? sprite : "julius-demo";
  return heartbeatTemplate.split(${JSON.stringify(heartbeatSpriteToken)}).join(name);
}

async function copyHeartbeat() {
  const area = byId("heartbeatPrompt");
  area.focus();
  area.select();
  const status = byId("heartbeat-status");
  status.textContent = "The prompt is selected. Copy it by hand.";
  if (!navigator.clipboard || !navigator.clipboard.writeText) return;
  try {
    await navigator.clipboard.writeText(heartbeatText());
    status.textContent = "Copied. Paste it into Claude, ChatGPT, or your coding agent.";
  } catch {
    return;
  }
}

async function copyCommand() {
  const text = command(current());
  const area = byId("command");
  area.value = text;
  area.focus();
  area.select();
  const status = byId("copy-status");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "Copied. The command is also selected above, if you want to copy it by hand.";
      return;
    } catch {
      status.textContent = "The command is selected. Copy it by hand.";
      return;
    }
  }
  status.textContent = "The command is selected. Copy it by hand.";
}

const FACE_IN = 90;
const FACE_OUT = 260;

/** Decides the face after a hover has settled. A future due time waits. The current move is not restarted. */
function planFace(state, now) {
  const desired = state.pointers > 0 ? "thinking" : "skeptical";
  if (state.due > now) return { action: "wait", expression: state.expression };
  if (state.expression === desired) return { action: "none", expression: desired };
  if (desired === "skeptical" && state.expression === "thinking" && state.transitioning) {
    return { action: "hold", expression: "thinking" };
  }
  return { action: "set", expression: desired };
}

function bindFace() {
  const face = byId("julius");
  if (!face || typeof face.setExpression !== "function") return;
  const root = document.querySelector("main");
  let pointers = 0;
  let timer = 0;
  let finishing = false;
  let current = null;

  function schedule() {
    const state = face.animationState || { expression: "skeptical", transitioning: false };
    const desired = pointers > 0 ? "thinking" : "skeptical";
    if (desired === state.expression && !state.transitioning && !finishing) {
      clearTimeout(timer);
      timer = 0;
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(apply, desired === "thinking" ? FACE_IN : FACE_OUT);
  }

  function apply() {
    timer = 0;
    const state = face.animationState || { expression: face.expression || "skeptical", transitioning: false };
    const plan = planFace({
      pointers: pointers,
      expression: state.expression,
      transitioning: Boolean(state.transitioning),
      due: 0,
    }, performance.now());
    if (plan.action === "none" || plan.action === "wait") return;
    if (plan.action === "hold") {
      if (finishing) return;
      finishing = true;
      face.addEventListener("expression-settled", function () {
        finishing = false;
        apply();
      }, { once: true });
      return;
    }
    finishing = false;
    face.setExpression(plan.expression);
  }

  root.addEventListener("pointerover", function (event) {
    const trigger = event.target && event.target.closest ? event.target.closest("#next-wrap, label.choice, select") : null;
    if (trigger === current) return;
    current = trigger;
    pointers = trigger ? 1 : 0;
    schedule();
  });
  root.addEventListener("pointerleave", function () {
    if (!current && pointers === 0) return;
    current = null;
    pointers = 0;
    schedule();
  });
}

function start() {
  capture();
  bindFace();
  const root = document.querySelector("main");
  root.addEventListener("change", changed);
  root.addEventListener("input", changed);
  byId("back").addEventListener("click", function () {
    if (step > 0) step -= 1;
    paint(true);
  });
  byId("next").addEventListener("click", function () {
    const order = steps();
    if (order[step] === "sprite" && !publicUrl) return;
    if (step < order.length - 1) step += 1;
    paint(true);
  });
  byId("copy").addEventListener("click", function () { copyCommand(); });
  byId("copyHeartbeat").addEventListener("click", function () { copyHeartbeat(); });
  paint(false);
  loadContext().then(function () { paint(false); });
}

if (typeof document !== "undefined") start();
`;
}
