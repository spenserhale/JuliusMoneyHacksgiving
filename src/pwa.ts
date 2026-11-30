import { readFileSync } from "node:fs";
import { join } from "node:path";

const brandDir = join(import.meta.dir, "public-demo", "brand");
const rigDir = join(brandDir, "rig");
let cachedIcon: Uint8Array | undefined;
let cachedFavicon: Uint8Array | undefined;
const cachedRig = new Map<string, string>();

export type RigAssetName = "julius-face.js" | "rig-core.js" | "traced-base.js" | "julius-face.css";

const rigAssetTypes: Record<RigAssetName, string> = {
  "julius-face.js": "application/javascript; charset=utf-8",
  "rig-core.js": "application/javascript; charset=utf-8",
  "traced-base.js": "application/javascript; charset=utf-8",
  "julius-face.css": "text/css; charset=utf-8",
};

export function rigAsset(name: RigAssetName): { body: string; contentType: string } {
  let body = cachedRig.get(name);
  if (body === undefined) {
    body = readFileSync(join(rigDir, name), "utf8");
    cachedRig.set(name, body);
  }
  return { body, contentType: rigAssetTypes[name] };
}

export function brandAsset(kind: "icon" | "favicon"): Uint8Array {
  if (kind === "icon") {
    cachedIcon ??= new Uint8Array(readFileSync(join(brandDir, "julius.png")));
    return cachedIcon;
  }
  cachedFavicon ??= new Uint8Array(readFileSync(join(brandDir, "favicon.png")));
  return cachedFavicon;
}

export function manifestJson(): string {
  return JSON.stringify({
    name: "Julius Money",
    short_name: "Julius",
    description: "Budget check-ins and chat with Julius.",
    start_url: "/chat",
    scope: "/",
    display: "standalone",
    background_color: "#f6f2e9",
    theme_color: "#35543f",
    icons: [
      {
        src: "/icon.png",
        sizes: "256x256",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/favicon.png",
        sizes: "32x32",
        type: "image/png",
      },
    ],
  }, null, 2);
}

export const serviceWorkerJs = `
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {
    title: "Julius Money",
    body: "Julius here. You have a check-in waiting.",
    url: "/chat",
    tag: "julius-check-in",
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        data = {
          title: typeof parsed.title === "string" && parsed.title ? parsed.title : data.title,
          body: typeof parsed.body === "string" && parsed.body ? parsed.body : data.body,
          url: typeof parsed.url === "string" && parsed.url.startsWith("/") ? parsed.url : "/chat",
          tag: typeof parsed.tag === "string" && parsed.tag ? parsed.tag : data.tag,
        };
      }
    } catch {
      const text = event.data.text();
      if (text) data.body = text;
    }
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon.png",
      badge: "/favicon.png",
      tag: data.tag,
      data: { url: data.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = event.notification && event.notification.data && event.notification.data.url;
  const targetPath = typeof rawUrl === "string" && rawUrl.startsWith("/") && !rawUrl.startsWith("//")
    ? rawUrl
    : "/chat";
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin)) {
          if ("navigate" in client && client.url !== targetUrl) {
            return client.navigate(targetUrl).then((navigated) => (navigated || client).focus());
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
`.trimStart();

export const pushClientJs = `
(() => {
  const root = document.querySelector("[data-push-controls]");
  if (!root) return;

  const statusEl = root.querySelector("[data-push-status]");
  const enableBtn = root.querySelector("[data-push-enable]");
  const testBtn = root.querySelector("[data-push-test]");
  const disableBtn = root.querySelector("[data-push-disable]");

  const setStatus = (text, isError = false) => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.error = isError ? "true" : "false";
  };

  const setButtons = ({ canEnable, canManage, busy = false }) => {
    if (enableBtn) {
      enableBtn.hidden = !canEnable;
      enableBtn.disabled = busy;
    }
    if (testBtn) {
      testBtn.hidden = !canManage;
      testBtn.disabled = busy;
    }
    if (disableBtn) {
      disableBtn.hidden = !canManage;
      disableBtn.disabled = busy;
    }
  };

  const urlBase64ToUint8Array = (base64String) => {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base64);
    const output = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
    return output;
  };

  const bytesToBase64Url = (buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  };

  const serializeSubscription = (sub) => {
    const p256dhBuf = typeof sub.getKey === "function" ? sub.getKey("p256dh") : null;
    const authBuf = typeof sub.getKey === "function" ? sub.getKey("auth") : null;
    if (p256dhBuf && authBuf) {
      return {
        endpoint: sub.endpoint,
        keys: {
          p256dh: bytesToBase64Url(p256dhBuf),
          auth: bytesToBase64Url(authBuf),
        },
      };
    }
    return sub.toJSON();
  };

  const withTimeout = (promise, ms, message) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });

  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches
    || Boolean(window.navigator.standalone);

  if (isIos && !isStandalone) {
    setButtons({ canEnable: false, canManage: false });
    setStatus("On iPhone or iPad, tap Share -> Add to Home Screen, then open Julius from there to enable alerts.");
    return;
  }

  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    setButtons({ canEnable: false, canManage: false });
    setStatus("Push alerts are not supported in this browser.");
    return;
  }

  let registration = null;
  let vapidPublicKey = "";

  const saveSubscription = async (sub) => {
    const res = await fetch("/push/subscribe", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(serializeSubscription(sub)),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || ("Server returned HTTP " + res.status));
    }
  };

  const subscribeAndSave = async () => {
    setStatus("Connecting to browser push service…");
    const sub = await withTimeout(
      registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      }),
      12000,
      "Browser push service timed out. Check VPN/firewall or browser push settings.",
    );
    setStatus("Saving push subscription…");
    await saveSubscription(sub);
    setButtons({ canEnable: false, canManage: true });
    setStatus("Push alerts are on for this device.");
  };

  const refresh = async () => {
    const res = await fetch("/push/config", { credentials: "same-origin" });
    if (!res.ok) {
      setButtons({ canEnable: false, canManage: false });
      setStatus("Sign in again to manage alerts.", true);
      return;
    }
    const cfg = await res.json();
    if (!cfg.enabled || !cfg.publicKey) {
      setButtons({ canEnable: false, canManage: false });
      setStatus("Push alerts are off on this server.");
      return;
    }
    vapidPublicKey = cfg.publicKey;
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    registration = await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      try {
        await saveSubscription(existing);
        setButtons({ canEnable: false, canManage: true });
        setStatus("Push alerts are on for this device.");
      } catch (err) {
        setButtons({ canEnable: true, canManage: false });
        setStatus("Could not save push subscription: " + (err && err.message ? err.message : "unknown error"), true);
      }
    } else if (Notification.permission === "denied") {
      setButtons({ canEnable: false, canManage: false });
      setStatus("Notifications are blocked in your browser settings.", true);
    } else if (Notification.permission === "granted") {
      setButtons({ canEnable: true, canManage: false, busy: true });
      try {
        await subscribeAndSave();
      } catch (err) {
        setButtons({ canEnable: true, canManage: false });
        setStatus("Could not finish push setup: " + (err && err.message ? err.message : "unknown error"), true);
      }
    } else {
      setButtons({ canEnable: true, canManage: false });
      setStatus("Get notified when Julius has a check-in.");
    }
  };

  if (enableBtn) {
    enableBtn.addEventListener("click", async () => {
      setButtons({ canEnable: true, canManage: false, busy: true });
      setStatus("Waiting for notification permission…");
      try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setButtons({ canEnable: permission !== "denied", canManage: false });
          setStatus(permission === "denied"
            ? "Notifications are blocked in your browser settings."
            : "Notification permission was dismissed.", true);
          return;
        }
        await subscribeAndSave();
      } catch (err) {
        setButtons({ canEnable: true, canManage: false });
        setStatus("Could not turn on push alerts: " + (err && err.message ? err.message : "unknown error"), true);
      }
    });
  }

  if (testBtn) {
    testBtn.addEventListener("click", async () => {
      setButtons({ canEnable: false, canManage: true, busy: true });
      try {
        const res = await fetch("/push/test", { method: "POST", credentials: "same-origin" });
        const body = await res.json().catch(() => ({}));
        setButtons({ canEnable: false, canManage: true });
        if (res.ok && body.delivered > 0) {
          setStatus("Test alert sent. Tap it to open chat.");
        } else {
          setStatus("Could not deliver test alert.", true);
        }
      } catch {
        setButtons({ canEnable: false, canManage: true });
        setStatus("Could not deliver test alert.", true);
      }
    });
  }

  if (disableBtn) {
    disableBtn.addEventListener("click", async () => {
      setButtons({ canEnable: false, canManage: true, busy: true });
      try {
        const sub = await registration.pushManager.getSubscription();
        if (sub) {
          await fetch("/push/unsubscribe", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          });
          await sub.unsubscribe();
        }
        setButtons({ canEnable: true, canManage: false });
        setStatus("Push alerts turned off on this device.");
      } catch {
        setButtons({ canEnable: false, canManage: true });
        setStatus("Could not turn off push alerts.", true);
      }
    });
  }

  refresh().catch(() => {
    setButtons({ canEnable: false, canManage: false });
    setStatus("Could not check push alert status.", true);
  });
})();
`.trimStart();

export const devReloadJs = `
(() => {
  if (!("EventSource" in window)) return;
  let bootId = null;
  const events = new EventSource("/dev/reload");
  events.onmessage = (event) => {
    if (!event.data) return;
    if (bootId === null) {
      bootId = event.data;
    } else if (bootId !== event.data) {
      events.close();
      window.location.reload();
    }
  };
})();
`.trimStart();

export const chatUiJs = `
import "./rig/julius-face.js";

(() => {
  const root = document.querySelector("[data-chat-root]");
  if (!root) return;

  const faces = () => Array.from(document.querySelectorAll("julius-face"));
  const moodLabels = () => Array.from(document.querySelectorAll("[data-mood-label]"));
  const viewport = document.querySelector("[data-slot='message-scroller-viewport']");
  const scrollerContent = document.querySelector("[data-slot='message-scroller-content']");
  const form = root.querySelector("form[data-chat-form]");
  const textarea = form ? form.querySelector("textarea[name='message']") : null;
  const submitBtn = form ? form.querySelector("button[type='submit']") : null;
  const charCount = root.querySelector("[data-char-count]");

  const defaultMood = root.dataset.empty === "true" ? "welcome" : "skeptical";
  const defaultCopy = root.dataset.empty === "true"
    ? "Ready when you are"
    : "Keeping an eye on the ledger";
  let submitting = false;
  let idleTimer = 0;

  const setMood = (expression, label, duration = 360) => {
    root.dataset.mood = expression;
    for (const face of faces()) {
      if (typeof face.setExpression === "function") {
        face.setExpression(expression, { duration });
      } else {
        face.setAttribute("expression", expression);
      }
    }
    if (label) {
      for (const el of moodLabels()) el.textContent = label;
    }
  };

  const scrollToEnd = (smooth = false) => {
    if (!viewport) return;
    viewport.scrollTo({
      top: viewport.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
  };

  scrollToEnd(false);

  // Interactive click on Julius's face cycles expressions with a bounce.
  const cycleOrder = ["skeptical", "thinking", "pleased", "welcome"];
  const cycleLabels = {
    skeptical: "Skeptical of that receipt",
    thinking: "Running the numbers…",
    pleased: "Now that's under budget",
    welcome: "Ready when you are",
  };
  for (const face of faces()) {
    face.style.cursor = "pointer";
    face.title = "Click Julius to change expression";
    face.addEventListener("click", () => {
      if (submitting) return;
      clearTimeout(idleTimer);
      const current = face.getAttribute("expression") || defaultMood;
      const next = cycleOrder[(cycleOrder.indexOf(current) + 1) % cycleOrder.length];
      setMood(next, cycleLabels[next], 320);
      if (typeof face.blink === "function") face.blink();
      face.classList.remove("face-pop");
      void face.offsetWidth;
      face.classList.add("face-pop");
    });
  }

  // Auto-resize textarea cleanly without awkward manual resize boxes.
  const resizeTextarea = () => {
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 160) + "px";
    if (charCount) {
      const len = textarea.value.length;
      charCount.textContent = len > 700 ? len + " / 1000" : "";
    }
  };

  if (textarea) {
    resizeTextarea();

    textarea.addEventListener("focus", () => {
      if (submitting) return;
      root.dataset.focused = "true";
      if (!textarea.value.trim()) {
        setMood("welcome", "Ask away…", 340);
        for (const face of faces()) {
          if (typeof face.blink === "function") face.blink();
        }
      }
    });

    textarea.addEventListener("blur", () => {
      root.dataset.focused = "false";
      if (submitting) return;
      if (!textarea.value.trim()) {
        root.dataset.typing = "false";
        setMood(defaultMood, defaultCopy, 440);
      }
    });

    textarea.addEventListener("input", () => {
      resizeTextarea();
      if (submitting) return;
      clearTimeout(idleTimer);
      const hasText = textarea.value.trim().length > 0;
      root.dataset.typing = hasText ? "true" : "false";
      if (hasText) {
        setMood("thinking", "Thinking…", 260);
        idleTimer = window.setTimeout(() => {
          if (!submitting && textarea.value.trim().length > 0) {
            setMood("thinking", "Waiting for your question…", 360);
          }
        }, 2200);
      } else {
        setMood("welcome", "Ask away…", 320);
      }
    });

    // Enter sends, Shift+Enter inserts a newline.
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (textarea.value.trim() && form && !submitting) {
          form.requestSubmit();
        }
      }
    });
  }

  // Prompt starter chips populate the input and submit immediately.
  for (const chip of document.querySelectorAll("[data-prompt-chip]")) {
    chip.addEventListener("click", () => {
      if (!textarea || !form || submitting) return;
      const text = chip.getAttribute("data-prompt-chip") || "";
      if (!text.trim()) return;
      textarea.value = text;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      form.requestSubmit();
    });
  }

  // Effort slider behind the brain button. The choice is remembered on this browser.
  const effort = form ? form.querySelector("[data-effort]") : null;
  const effortRange = effort ? effort.querySelector("input") : null;
  if (effort && effortRange) {
    const stops = effort.querySelectorAll(".effort-stops i");
    const summary = effort.querySelector("summary");
    effortRange.addEventListener("input", () => {
      const { label, name } = stops[effortRange.valueAsNumber].dataset;
      effort.dataset.level = effortRange.value;
      effort.querySelector("[data-effort-label]").textContent = label;
      effort.querySelector("[data-effort-name]").textContent = name;
      effort.querySelector(".effort-track").style.setProperty("--at", String(effortRange.valueAsNumber / (stops.length - 1)));
      effortRange.setAttribute("aria-valuetext", label + ", " + name);
      summary.setAttribute("aria-label", "Effort: " + label);
      document.cookie = "julius_effort=" + effortRange.value + "; Path=/; Max-Age=2592000; SameSite=Strict"
        + (location.protocol === "https:" ? "; Secure" : "");
    });
    document.addEventListener("pointerdown", (event) => {
      if (!effort.contains(event.target)) effort.open = false;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && effort.open) {
        effort.open = false;
        summary.focus();
      }
    });
  }

  // Settings modal toggle.
  const settings = document.querySelector("[data-settings-modal]");
  const toggleSettings = (open) => {
    if (!settings) return;
    settings.dataset.open = open ? "true" : "false";
    settings.setAttribute("aria-hidden", open ? "false" : "true");
    for (const btn of document.querySelectorAll("[data-settings-toggle]")) {
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    }
  };
  for (const btn of document.querySelectorAll("[data-settings-toggle]")) {
    btn.addEventListener("click", () => toggleSettings(settings?.dataset.open !== "true"));
  }
  for (const btn of document.querySelectorAll("[data-settings-close]")) {
    btn.addEventListener("click", () => toggleSettings(false));
  }
  if (settings) {
    settings.addEventListener("click", (event) => {
      if (event.target === settings) toggleSettings(false);
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && settings?.dataset.open === "true") {
      toggleSettings(false);
    }
  });

  // Optimistic thinking state while waiting for Ollama + Clef to answer.
  if (form && textarea) {
    form.addEventListener("submit", (event) => {
      const text = textarea.value.trim();
      if (!text || submitting) {
        if (!text) event.preventDefault();
        return;
      }
      submitting = true;
      if (effort) effort.open = false;
      clearTimeout(idleTimer);
      root.dataset.submitting = "true";
      root.dataset.typing = "true";
      setMood("thinking", "Checking the register…", 220);

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.dataset.loading = "true";
      }

      if (scrollerContent) {
        const empty = scrollerContent.querySelector(".empty, [data-empty-state]");
        if (empty) empty.remove();

        const userRow = document.createElement("article");
        userRow.className = "msg-enter";
        userRow.dataset.slot = "message";
        userRow.dataset.align = "end";
        const userContent = document.createElement("div");
        userContent.dataset.slot = "message-content";
        const userBubble = document.createElement("div");
        userBubble.dataset.slot = "bubble";
        userBubble.dataset.variant = "muted";
        const userP = document.createElement("p");
        userP.dataset.slot = "bubble-content";
        userP.textContent = text;
        userBubble.appendChild(userP);
        userContent.appendChild(userBubble);
        userRow.appendChild(userContent);
        scrollerContent.appendChild(userRow);

        const thinkingRow = document.createElement("article");
        thinkingRow.className = "msg-enter thinking-row";
        thinkingRow.dataset.slot = "message";
        thinkingRow.dataset.align = "start";
        const whoMarkup = root.dataset.omitWho === "true" ? "" : '<p class="who">Julius</p>';
        thinkingRow.innerHTML =
          '<div data-slot="message-content">' +
          whoMarkup +
          '<div data-slot="bubble" class="thinking-bubble">' +
          '<span class="thinking-dots" aria-label="Julius is thinking"><i></i><i></i><i></i></span>' +
          '<span class="thinking-copy">' +
          (effortRange && effortRange.valueAsNumber > 0 ? "Thinking it through. This can take a minute…" : "Checking the ledger…") +
          '</span>' +
          '</div></div>';
        scrollerContent.appendChild(thinkingRow);
        scrollToEnd(true);
      }
    });
  }
})();
`.trimStart();
