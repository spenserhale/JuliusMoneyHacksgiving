/** Public URLs for the use-case pages. The built file names stay flat. */
export const storyRoutes = [
  { id: "delivery", path: "/stories/delivery", file: "story-delivery.html" },
  { id: "streaming", path: "/stories/streaming", file: "story-streaming.html" },
  { id: "reallocation", path: "/stories/reallocation", file: "story-reallocation.html" },
  { id: "goals", path: "/stories/goals", file: "story-goals.html" },
  { id: "data", path: "/stories/data", file: "story-data.html" },
] as const;

export type StoryId = (typeof storyRoutes)[number]["id"];

/** Asset path for a story URL, including a trailing slash. Undefined for anything else. */
export function storyAssetPath(pathname: string): string | undefined {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const route = storyRoutes.find((item) => item.path === path);
  return route ? `/${route.file}` : undefined;
}
