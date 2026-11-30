/** Where the web demo lives. The Worker and the server behind it share this list, so neither passes on what the other would not. */
export const webBase = "/web";

const id = "[a-f\\d]{8}(?:-[a-f\\d]{4}){3}-[a-f\\d]{12}";
const pages = /^\/(?:chat|catch-up|demo-data|activity)?$/;
const assets = /^\/(?:chat-ui\.js|inbox-ui\.js|icon\.png|favicon\.png|rig\/(?:julius-face\.js|rig-core\.js|traced-base\.js|julius-face\.css))$/;
const forms = new RegExp(`^/(?:login|reset|chat|chat/new|catch-up|demo-data|(?:chat/about|budget|keep|approvals)/${id}|activity/retry/\\d{1,15})$`);
const query = new RegExp(`^\\?(?:thread=${id}|done=[a-z-]{1,20})$`);

export interface WebRoute {
  /** The app's own path, without /web. */
  path: string;
  methods: ("GET" | "POST")[];
  asset: boolean;
}

/** What a path under /web may be asked for. Undefined for anything else. */
export function webRoute(pathname: string): WebRoute | undefined {
  if (pathname !== webBase && !pathname.startsWith(`${webBase}/`)) return;
  const path = pathname.slice(webBase.length) || "/";
  const asset = assets.test(path);
  const methods: WebRoute["methods"] = [
    ...(asset || pages.test(path) ? ["GET" as const] : []),
    ...(forms.test(path) ? ["POST" as const] : []),
  ];
  if (methods.length) return { path, methods, asset };
}

/** The query a page uses. Anything else is dropped. */
export function webQuery(search: string): string {
  return query.test(search) ? search : "";
}

/** A redirect that stays inside the web demo. */
export function isWebLocation(location: string | null): location is string {
  return location !== null && /^\/web(?:[/?#][\w\-./?=#]*)?$/.test(location) && !location.includes("//") && !location.includes("..");
}
