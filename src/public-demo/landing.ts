/// <reference lib="dom" />
import "./brand/rig/julius-face.js";
import type { JuliusFace } from "./brand/rig/julius-face.js";

// Every scene is readable without JavaScript; this marks the current chapter and tends the clips.
const stories = document.querySelectorAll<HTMLElement>("[data-story]");
const links = document.querySelectorAll<HTMLAnchorElement>("[data-story-link]");
const canObserve = "IntersectionObserver" in window;

if (canObserve) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const link of links) {
        if (link.dataset.storyLink === entry.target.id) {
          link.setAttribute("aria-current", "location");
          // On a phone the links scroll sideways. Keep the current one in sight without moving the page.
          const rail = link.parentElement!;
          rail.scrollLeft = link.offsetLeft - (rail.clientWidth - link.offsetWidth) / 2;
        } else link.removeAttribute("aria-current");
      }
    }
  }, { rootMargin: "-20% 0px -45% 0px" });
  for (const story of stories) observer.observe(story);
}

interface Cue {
  at: number;
  expression: JuliusFace["expression"];
}

function readCues(text: string): Cue[] {
  return text.split(",").map((cue) => {
    const [at, expression] = cue.split(" ");
    return { at: Number(at), expression: expression as Cue["expression"] };
  });
}

/** Surprise is quick, worry settles in, and a smile takes its time. */
const pace: Partial<Record<Cue["expression"], number>> = { surprised: 240, concerned: 620, pleased: 900 };

function pose(face: JuliusFace, expression: Cue["expression"]): void {
  if (face.expression === expression) return;
  face.setExpression(expression, { duration: pace[expression] ?? 420 });
  // People blink when they change their look. Not into wide or closed eyes, which have their own move.
  if (expression !== "surprised" && expression !== "pleased") face.blink();
}

/** Runs `step` while the stage is on screen and not paused, and holds everything still otherwise. */
function play(stage: HTMLElement, view: Element, every: number, step: () => void, arrive?: () => void): void {
  const face = stage.querySelector<JuliusFace>("julius-face")!;
  const toggle = stage.querySelector<HTMLButtonElement>("[data-motion-toggle]")!;
  let visible = !canObserve;
  let paused = false;
  let timer = 0;

  function update(): void {
    const still = paused || !visible;
    stage.toggleAttribute("data-still", still);
    face.toggleAttribute("paused", still);
    clearInterval(timer);
    if (!still) timer = window.setInterval(step, every);
  }

  toggle.addEventListener("click", () => {
    paused = !paused;
    toggle.textContent = paused ? "Play" : "Pause";
    toggle.setAttribute("aria-label", `${toggle.textContent} ${toggle.dataset.motionToggle}`);
    update();
  });
  toggle.hidden = false;
  update();
  if (!canObserve) return;
  new IntersectionObserver(([entry]) => {
    const arrived = Boolean(entry?.isIntersecting) && !visible;
    visible = Boolean(entry?.isIntersecting);
    if (arrived && !paused) arrive?.();
    update();
  }, { threshold: .3 }).observe(view);
}

/** The clip moves by CSS alone. This plays the face against the same clock. */
function mountClip(clip: HTMLElement): void {
  const face = clip.querySelector<JuliusFace>("julius-face")!;
  const clock = clip.querySelector(".clip-composer")!;
  const cues = readCues(clip.dataset.cues!);

  play(clip, clip.querySelector(".clip-view")!, 120, () => {
    const progress = clock.getAnimations()[0]?.effect?.getComputedTiming().progress;
    if (progress == null) return;
    pose(face, (cues.filter(({ at }) => progress * 100 >= at).at(-1) ?? cues[0]!).expression);
  }, () => {
    // Start the story over for someone who just scrolled to it.
    for (const animation of clip.getAnimations({ subtree: true })) animation.currentTime = 0;
  });
}

/** The hero steps through his lines, each with its own change of face. */
function mountHero(hero: HTMLElement): void {
  const face = hero.querySelector<JuliusFace>("julius-face")!;
  const lines = Array.from(hero.querySelectorAll<HTMLElement>("[data-cues]"));
  const lineMs = 5200;
  const every = 100;
  const cues = lines.flatMap((line, index) =>
    readCues(line.dataset.cues!).map(({ at, expression }) => ({ line, at: at + index * lineMs, expression })));
  let elapsed = 0;

  play(hero, hero, every, () => {
    const cue = cues.filter(({ at }) => elapsed >= at).at(-1)!;
    pose(face, cue.expression);
    for (const line of lines) line.toggleAttribute("data-current", line === cue.line);
    elapsed = (elapsed + every) % (lines.length * lineMs);
  });
}

// With reduced motion the hero keeps its first line and the stylesheet holds each clip on its last frame.
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  mountHero(document.querySelector<HTMLElement>("[data-hero]")!);
  for (const clip of document.querySelectorAll<HTMLElement>("[data-clip]")) mountClip(clip);
}
