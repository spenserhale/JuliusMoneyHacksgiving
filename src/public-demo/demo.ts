/// <reference lib="dom" />

type Answer = "keep" | "acknowledge" | `category:${string}`;
type DemoStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const prefix = "julius-money:hacksgiving:v1:";

export function createDemoAnswers(storage?: DemoStorage) {
  const fallback = new Map<string, string | null>();
  function get(card: string): string | null {
    if (fallback.has(card)) return fallback.get(card) ?? null;
    try {
      return storage?.getItem(prefix + card) ?? null;
    } catch {
      return null;
    }
  }

  return {
    get,
    save(card: string, answer: Answer): string {
      const existing = get(card);
      if (existing !== null) return existing;
      try {
        if (storage) {
          storage.setItem(prefix + card, answer);
          fallback.delete(card);
          return answer;
        }
      } catch {
        // The current page still works when the browser blocks persistent storage.
      }
      fallback.set(card, answer);
      return answer;
    },
    reset(cards: string[]): void {
      for (const card of cards) {
        try {
          storage?.removeItem(prefix + card);
          fallback.delete(card);
        } catch {
          fallback.set(card, null);
        }
      }
    },
  };
}

function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function mountPublicDemo(): void {
  const answers = createDemoAnswers(browserStorage());
  const progress = document.querySelector<HTMLElement>("#demo-progress")!;
  const reset = document.querySelector<HTMLButtonElement>("#demo-reset")!;
  const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-card]"), (card) => {
    const key = card.dataset.card!;
    const controls = card.querySelector<HTMLElement>(".answer-actions")!;
    const result = card.querySelector<HTMLElement>(".answer-result")!;
    const select = card.querySelector<HTMLSelectElement>("select");
    const saveCategory = card.querySelector<HTMLButtonElement>('[data-answer="category"]');
    select?.addEventListener("change", () => {
      saveCategory!.disabled = !select.value;
    });

    function update(answer: string | null): void {
      const category = answer?.startsWith("category:") && select
        ? Array.from(select.options).find(({ value }) => value && value === answer.slice(9))?.text
        : undefined;
      const label = category ? `Suggested category · ${category}`
        : answer === "keep" ? "Kept this month"
        : answer === "acknowledge" ? "Acknowledged" : "";
      result.textContent = label;
      result.hidden = !label;
      controls.hidden = Boolean(label);
      if (!label && select) {
        select.value = "";
        saveCategory!.disabled = true;
      }
    }

    for (const button of card.querySelectorAll<HTMLButtonElement>("[data-answer]")) {
      button.addEventListener("click", () => {
        const action = button.dataset.answer;
        if (action === "keep" || action === "acknowledge") {
          update(answers.save(key, action));
        } else if (action === "category" && select?.value) {
          update(answers.save(key, `category:${select.value}`));
        } else {
          return;
        }
        result.focus();
        refreshProgress();
      });
    }
    update(answers.get(key));
    return { key, result, update };
  });

  function refreshProgress(): void {
    const remaining = cards.filter(({ result }) => result.hidden).length;
    progress.textContent = remaining
      ? `${remaining} ${remaining === 1 ? "check-in" : "check-ins"} to review`
      : "All check-ins reviewed";
  }

  reset.addEventListener("click", () => {
    answers.reset(cards.map(({ key }) => key));
    for (const card of cards) card.update(null);
    refreshProgress();
  });
  reset.hidden = false;
  refreshProgress();

  const questionForm = document.querySelector<HTMLFormElement>('form[action="/web/chat#conversation"]');
  const ask = questionForm?.querySelector<HTMLButtonElement>('button[type="submit"]');
  const face = document.querySelector<HTMLElement>("#chat-face");
  const faceStatus = document.querySelector<HTMLElement>("#chat-face-status");
  if (questionForm && ask) {
    const readyLabel = ask.textContent;
    questionForm.addEventListener("submit", (event) => {
      if (questionForm.getAttribute("aria-busy") === "true") { event.preventDefault(); return; }
      face?.setAttribute("expression", "thinking");
      if (faceStatus) faceStatus.textContent = "Thinking…";
      ask.disabled = true;
      ask.textContent = "Asking Julius…";
      questionForm.setAttribute("aria-busy", "true");
    });
    window.addEventListener("pageshow", () => {
      ask.disabled = false;
      ask.textContent = readyLabel;
      questionForm.removeAttribute("aria-busy");
      face?.setAttribute("expression", "skeptical");
      if (faceStatus) faceStatus.textContent = "";
    });
  }
}

if (typeof document !== "undefined") {
  void import("./brand/rig/julius-face.js");
  mountPublicDemo();
}
