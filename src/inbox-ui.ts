/** Small touches on the inbox: Julius reacts, an answer gets its stamp, and the page stays where you were. */
export const inboxUiJs = `
(() => {
  const root = document.querySelector("[data-view='inbox']");
  const desk = document.querySelector(".desk");
  if (!root || !desk) return;

  const key = "julius-inbox-answer";
  const face = document.querySelector("julius-face");
  const label = document.querySelector("[data-mood-label]");
  const rest = { face: root.dataset.mood, label: label ? label.textContent : "" };

  const setMood = (expression, text) => {
    root.dataset.mood = expression;
    if (face && typeof face.setExpression === "function") face.setExpression(expression, { duration: 320 });
    if (label) label.textContent = text;
  };
  const settle = () => setMood(rest.face, rest.label);

  let resting = 0;
  for (const button of document.querySelectorAll("[data-hint]")) {
    const react = () => { clearTimeout(resting); setMood(button.dataset.face, button.dataset.hint); };
    const leave = () => { clearTimeout(resting); resting = setTimeout(settle, 220); };
    button.addEventListener("pointerenter", react);
    button.addEventListener("focus", react);
    button.addEventListener("pointerleave", leave);
    button.addEventListener("blur", leave);
  }

  for (const form of desk.querySelectorAll("form[method='post']")) {
    form.addEventListener("submit", (event) => {
      if (form.dataset.sent) { event.preventDefault(); return; }
      form.dataset.sent = "true";
      const pressed = event.submitter;
      // A field named "action" hides form.action.
      const target = form.getAttribute("action");
      const text = (pressed && pressed.dataset.toast) || form.dataset.toast
        || (form.elements.category && form.elements.category.value) || "";
      const stamp = target.startsWith("/keep/") ? "Kept"
        : pressed && pressed.value === "acknowledge" ? "Seen"
        : form.classList.contains("budget-reply") ? "Answered" : "Approved";
      if (target.startsWith("/chat/")) return;
      try { sessionStorage.setItem(key, JSON.stringify({ text, stamp, top: desk.scrollTop })); } catch {}
    });
  }
  // Going back to a cached page must not leave its buttons dead.
  window.addEventListener("pageshow", () => {
    for (const form of desk.querySelectorAll("form[data-sent]")) delete form.dataset.sent;
  });

  let answer;
  try { answer = JSON.parse(sessionStorage.getItem(key) || "null"); sessionStorage.removeItem(key); } catch {}
  const toast = document.querySelector("[data-toast-box]");
  if (!answer || !toast || document.querySelector("[role='alert']")) return;
  if (location.hash.startsWith("#check-in-")) history.replaceState(null, "", location.pathname);
  desk.scrollTop = answer.top || 0;
  requestAnimationFrame(() => { desk.scrollTop = answer.top || 0; });
  toast.querySelector("[data-toast-stamp]").textContent = answer.stamp;
  toast.querySelector("[data-toast-text]").textContent = answer.text;
  toast.hidden = false;
  const greet = () => setMood("pleased", "Wrote it down.");
  if (window.customElements) customElements.whenDefined("julius-face").then(greet); else greet();
  resting = setTimeout(settle, 2600);
  setTimeout(() => { toast.hidden = true; }, 3800);
})();
`.trimStart();
