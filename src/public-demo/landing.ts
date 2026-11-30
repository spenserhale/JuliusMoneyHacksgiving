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

/** The clip moves by CSS alone. This poses the face on cue, rests it off screen, and runs Pause. */
function mountClip(clip: HTMLElement): void {
  const face = clip.querySelector<JuliusFace>("julius-face")!;
  const clock = clip.querySelector(".clip-composer")!;
  const toggle = clip.querySelector<HTMLButtonElement>("[data-clip-toggle]")!;
  const cues = clip.dataset.cues!.split(",").map((cue) => {
    const [at, expression] = cue.split(" ");
    return { at: Number(at), expression: expression as JuliusFace["expression"] };
  });
  let visible = !canObserve;
  let paused = false;
  let timer = 0;

  function pose(): void {
    const timing = clock.getAnimations()[0]?.effect?.getComputedTiming();
    if (timing?.progress == null) return;
    const percent = timing.progress * 100;
    const cue = cues.filter(({ at }) => percent >= at).at(-1) ?? cues[0]!;
    if (face.expression !== cue.expression) face.setExpression(cue.expression, { duration: cue.expression === "pleased" ? 900 : 360 });
  }

  function update(): void {
    const still = paused || !visible;
    clip.toggleAttribute("data-still", still);
    clearInterval(timer);
    if (!still) timer = window.setInterval(pose, 120);
  }

  toggle.addEventListener("click", () => {
    paused = !paused;
    toggle.textContent = paused ? "Play" : "Pause";
    toggle.setAttribute("aria-label", paused ? "Play this clip" : "Pause this clip");
    update();
  });
  toggle.hidden = false;
  update();
  if (!canObserve) return;
  new IntersectionObserver(([entry]) => {
    const arrived = Boolean(entry?.isIntersecting) && !visible;
    visible = Boolean(entry?.isIntersecting);
    // Start the story over for someone who just scrolled to it.
    if (arrived && !paused) for (const animation of clip.getAnimations({ subtree: true })) animation.currentTime = 0;
    update();
  }, { threshold: .3 }).observe(clip.querySelector(".clip-view")!);
}

// With reduced motion the stylesheet holds each clip on its last frame, so there is nothing to run.
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  for (const clip of document.querySelectorAll<HTMLElement>("[data-clip]")) mountClip(clip);
}
