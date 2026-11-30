/// <reference lib="dom" />
import "./brand/rig/julius-face.js";

// Every scene is readable without JavaScript; this only marks the current chapter.
const stories = document.querySelectorAll<HTMLElement>("[data-story]");
const links = document.querySelectorAll<HTMLAnchorElement>("[data-story-link]");

if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const link of links) {
        if (link.dataset.storyLink === entry.target.id) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
    }
  }, { rootMargin: "-20% 0px -45% 0px" });
  for (const story of stories) observer.observe(story);
}
