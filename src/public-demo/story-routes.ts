/** Public URLs for the three use-case pages. The built file names stay flat. */
export const storyRoutes = [
  { id: "delivery", path: "/stories/delivery", file: "story-delivery.html" },
  { id: "coffee", path: "/stories/coffee", file: "story-coffee.html" },
  { id: "streaming", path: "/stories/streaming", file: "story-streaming.html" },
] as const;

export type StoryId = (typeof storyRoutes)[number]["id"];

/** Asset path for a story URL, including a trailing slash. Undefined for anything else. */
export function storyAssetPath(pathname: string): string | undefined {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const route = storyRoutes.find((item) => item.path === path);
  return route ? `/${route.file}` : undefined;
}
