import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig } from "../src/config";
import { startServer } from "../src/server";

const register = {
  accounts: [{ id: "home", name: "Fictional Household", renewals: [] }],
  budget: {
    currency: "USD", month: "2026-11",
    transactions: [
      { id: "books-1", date: "2026-11-24", payee: "Juniper Books", outflowMinor: 1899, categoryId: null },
      { id: "toys-1", date: "2026-11-20", payee: "Corner Toys", outflowMinor: 2500, categoryId: null },
      { id: "gas-1", date: "2026-11-24", payee: "Route 9 Gas", outflowMinor: 5200, categoryId: "gas" },
    ],
    categories: [
      { id: "books", name: "Books", availableMinor: 2500 },
      { id: "gas", name: "Gas", availableMinor: 1000 },
      { id: "gifts", name: "Gifts & \"extras\"", availableMinor: 4000 },
    ],
  },
};

interface Asked { charge: string; owner_reply?: string; categories: string[] }

/** A decision model that files bookshops under Books, anything called a present under Gifts, and is unsure otherwise. */
function fakeModel() {
  const asked: Asked[] = [];
  const questions: Record<string, unknown>[] = [];
  let down = false;
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/api/chat") return Response.json({ message: { content: path && "Say what it was for." } });
      if (path !== "/v1/systemone") return new Response("", { status: 404 });
      if (down) return new Response("", { status: 503 });
      const { state, questions: sent } = await request.json() as { state: Asked; questions: Record<string, any> };
      if (!sent.category) return Response.json({ answers: { invents: { noul: 0.1 } } });
      asked.push(state);
      questions.push(sent);
      const wanted = state.owner_reply?.includes("present") ? 'Gifts & "extras"' : state.charge.includes("Books") ? "Books" : undefined;
      const probabilities = Object.fromEntries(Object.entries(sent.category.criteria as Record<string, string>)
        .map(([key, name]) => [key, name === wanted ? 0.92 : 0.04]));
      return Response.json({ answers: { category: { probabilities }, fits: { noul: wanted ? 0.95 : 0.2 } } });
    },
  });
  return { server, asked, setDown(value: boolean) { down = value; }, origin: `http://127.0.0.1:${server.port}` };
}

async function withInbox(
  run: (app: { origin: string; wake(): Promise<Response>; page(): Promise<string>; post(path: string, body?: Record<string, string>, cookie?: string): Promise<Response> }, model: ReturnType<typeof fakeModel>) => Promise<void>,
  { decides = true }: { decides?: boolean } = {},
) {
  const folder = await mkdtemp(join(tmpdir(), "julius-tasks-"));
  const model = fakeModel();
  const path = join(folder, "accounts.json");
  await writeFile(path, JSON.stringify(register));
  const config = readConfig({
    APP_MODE: "local", PORT: "0", AS_OF: "2026-11-25", REGISTER_PATH: path, STATE_DB: join(folder, "inbox.sqlite"),
    OLLAMA_URL: model.origin, OLLAMA_MODE: "local", OLLAMA_MODEL: "small:8b",
    ...(decides ? { DECISION_PROVIDER: "ollama-local", DECISION_MODEL: "nimble" } : {}),
  });
  const app = startServer(config);
  try {
    await run({
      origin: app.origin,
      wake: () => fetch(`${app.origin}/wake`, { method: "POST", headers: { "X-Wake-Token": config.wakeToken } }),
      page: () => fetch(app.origin).then((response) => response.text()),
      post: (path, body = {}, cookie) => fetch(app.origin + path, {
        method: "POST", redirect: "manual", body: new URLSearchParams(body),
        headers: { Origin: app.origin, ...(cookie ? { Cookie: cookie } : {}) },
      }),
    }, model);
  } finally {
    await app.close();
    await model.server.stop(true);
    await rm(folder, { recursive: true, force: true });
  }
}

const cardId = (html: string, payee: string) =>
  html.match(new RegExp(`id="check-in-([a-f\\d-]{36})" class="ticket task"[^>]*>(?:(?!</li>)[\\s\\S])*?${payee}`))![1]!;

test("the inbox suggests a category from the budget's own list and saves the one approved", () => withInbox(async (app, model) => {
  expect((await app.wake()).status).toBe(200);
  expect(model.asked).toHaveLength(2);
  expect(model.asked[0]!.categories).toEqual(["Books", "Gas", 'Gifts & "extras"']);

  const html = await app.page();
  expect(html).toContain("Categories to approve");
  expect(html).toContain("2 charges are waiting");
  expect(html).toContain("Julius suggests <strong>Books</strong> · 92% sure");
  expect(html).toContain("No category clearly fits. Pick one, or talk it over.");
  expect(html).toContain('name="category" value="Gifts &amp; &quot;extras&quot;"');
  // A categorized purchase is not a task.
  expect(html.indexOf("Route 9 Gas")).toBeGreaterThan(html.indexOf("<h2>Budget</h2>"));

  const books = cardId(html, "Juniper Books");
  expect((await app.post(`/budget/${books}`, { action: "answer", category: "Books" })).headers.get("Location")).toBe(`/#check-in-${books}`);
  const after = await app.page();
  expect(after).toContain("1 charge is waiting, 1 done");
  expect(after).toContain("<strong>Approved category</strong> · Books");
  expect(after).not.toContain("Approve Books");

  // A second wake asks only about charges that are still unranked.
  await app.wake();
  expect(model.asked).toHaveLength(2);
}));

test("a check-in opens one chat, and what the owner says there can change the suggestion", () => withInbox(async (app, model) => {
  await app.wake();
  const toys = cardId(await app.page(), "Corner Toys");
  const opened = await app.post(`/chat/about/${toys}`);
  expect(opened.status).toBe(303);
  const cookie = opened.headers.get("Set-Cookie")!.split(";")[0]!;
  const thread = opened.headers.get("Location")!.split("#")[0]!;
  expect((await app.post(`/chat/about/${toys}`, {}, cookie)).headers.get("Location")).toBe(thread + "#end");
  const start = await fetch(app.origin + thread, { headers: { Cookie: cookie } }).then((response) => response.text());
  expect(start).toContain("Corner Toys");
  expect(start).toContain(`href="/#check-in-${toys}"`);
  expect(start).not.toContain("I would file it under");

  await app.post(thread, { message: "It was a birthday present." }, cookie);
  expect(model.asked.at(-1)).toMatchObject({ owner_reply: "It was a birthday present." });
  const answered = await fetch(app.origin + thread, { headers: { Cookie: cookie } }).then((response) => response.text());
  expect(answered).toContain("That sounds like Gifts &amp; \"extras\".");
  expect(answered).toContain('name="category" value="Gifts &amp; &quot;extras&quot;">Approve Gifts');
  expect(await app.page()).toContain("Julius suggests <strong>Gifts &amp; \"extras\"</strong> · 92% sure");

  await app.post(thread, { message: "Yes, a present for my niece." }, cookie);
  const again = await fetch(app.origin + thread, { headers: { Cookie: cookie } }).then((response) => response.text());
  expect(again.match(/That sounds like/g)).toHaveLength(1);

  // Nothing is written down until the owner approves it.
  expect(await app.page()).not.toContain("Approved category");
  await app.post(`/budget/${toys}`, { action: "answer", category: 'Gifts & "extras"' });
  expect(await app.page()).toContain('<strong>Approved category</strong> · Gifts &amp; "extras"');
  // An answered card stops asking the decision model.
  const count = model.asked.length;
  await app.post(thread, { message: "Was that a present?" }, cookie);
  expect(model.asked).toHaveLength(count);
}));

test("the task list works without a decision model and catches up when one answers", () => withInbox(async (app, model) => {
  model.setDown(true);
  await app.wake();
  const unranked = await app.page();
  expect(unranked).not.toContain("Julius suggests");
  expect(unranked).toContain('<button class="chip" name="category" value="Books"');
  model.setDown(false);
  await app.wake();
  expect(await app.page()).toContain("Julius suggests <strong>Books</strong>");
}));

test("categories are offered when decisions are off", () => withInbox(async (app, model) => {
  await app.wake();
  expect(model.asked).toHaveLength(0);
  const html = await app.page();
  expect(html).toContain("Categories to approve");
  expect(html).toContain('<button class="chip" name="category" value="Books"');
}, { decides: false }));

test("a chat about a check-in needs the same origin and a known check-in", () => withInbox(async (app) => {
  await app.wake();
  const id = cardId(await app.page(), "Corner Toys");
  expect((await fetch(`${app.origin}/chat/about/${id}`, { method: "POST", headers: { Origin: "https://elsewhere.example" } })).status).toBe(403);
  expect((await app.post("/chat/about/00000000-0000-4000-8000-000000000000")).status).toBe(404);
  expect((await fetch(`${app.origin}/chat/about/${id}`)).status).toBe(405);
}));
