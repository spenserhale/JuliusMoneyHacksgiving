import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { assistantProviders } from "../assistant";
import type { RegisterSource } from "../box";
import type { Config } from "../config";
import { demoName } from "../demo-person";
import { chatRefusedHeader, startServer } from "../server";
import type { StudioDemo } from "../studio";
import { formType } from "./proxy";
import { webBase } from "./web-routes";

interface VisitorsOptions {
  /** Holds one database per visitor, and nothing else. */
  directory: string;
  config: Pick<Config, "today" | "ollama" | "decision" | "agent">;
  source: Pick<RegisterSource, "readRegister">;
  providers: ReturnType<typeof assistantProviders>;
  demo: Omit<StudioDemo, "date">;
}

interface Copy {
  app: ReturnType<typeof startServer>;
  /** Requests it is answering now. */
  busy: number;
  /** Forms it took in the hour that started at `since`. */
  forms: number;
  since: number;
}

/** As long as a session cookie lasts. */
export const visitMs = 12 * 60 * 60 * 1000;
const hourMs = 60 * 60 * 1000;
const formsPerHour = 300;
const maxRunning = 16;
const maxKept = 300;
const pruneMs = 10 * 60 * 1000;
const file = /^([a-f\d-]{36})\.sqlite$/;
const rewritten = ["href", "src", "action", "stylesheet"];

/** An app path as the visitor's browser sees it. */
function outside(path: string): string {
  return path === "/" ? webBase : webBase + path;
}

/** Moves every link, form, and script in an app page under /web. */
function mount(page: Response): Response {
  return new HTMLRewriter()
    .on(rewritten.map((name) => `[${name}]`).join(","), {
      element(element) {
        for (const name of rewritten) {
          const value = element.getAttribute(name);
          if (value?.startsWith("/") && !value.startsWith("//")) element.setAttribute(name, outside(value));
        }
      },
    })
    // A visitor's copy is not an app to install.
    .on('link[rel="manifest"]', { element(element) { element.remove(); } })
    .transform(page);
}

/**
 * Runs the app for each visitor to the web demo, on its own loopback port and its own database.
 * A copy knows one fictional household. It never sees the owner's YNAB plan, phone, or saved answers.
 */
export function createVisitors({ directory, config, source, providers, demo }: VisitorsOptions) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Insertion order is how recently each copy was used.
  const running = new Map<string, Promise<Copy | undefined>>();
  let pruned = 0;

  const statePath = (visitor: string) => join(directory, `${visitor}.sqlite`);

  function forget(visitor: string): void {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(statePath(visitor) + suffix, { force: true });
  }

  function kept(): { visitor: string; used: number }[] {
    return readdirSync(directory).flatMap((name) => {
      const visitor = name.match(file)?.[1];
      if (!visitor || running.has(visitor)) return [];
      const used = Math.max(...["", "-wal"].map((suffix) => statSync(statePath(visitor) + suffix, { throwIfNoEntry: false })?.mtimeMs ?? 0));
      return [{ visitor, used }];
    }).sort((left, right) => right.used - left.used);
  }

  function prune(now = Date.now()): void {
    if (now - pruned < pruneMs) return;
    pruned = now;
    kept().forEach(({ visitor, used }, index) => {
      if (index >= maxKept || now - used > visitMs) forget(visitor);
    });
  }

  async function start(visitor: string): Promise<Copy | undefined> {
    const wakeToken = randomBytes(24).toString("base64url");
    const app = startServer({
      mode: "local", port: 0, statePath: statePath(visitor), wakeToken,
      today: config.today, hour: () => 12, pinned: true, ownerName: demoName,
      catchUp: { demo: true }, changes: true,
      ollama: config.ollama, decision: config.decision, agent: config.agent,
    }, {
      sourceId: "web-demo",
      readRegister: () => source.readRegister(),
      readUpcoming: async () => [...(await source.readRegister()).notices],
    }, async () => "simulated", undefined, { demo: { ...demo, date: config.today() }, providers });
    try {
      // What a scheduler would send. Repeating it on a copy that already ran adds nothing.
      const wake = await fetch(`${app.origin}/wake`, { method: "POST", headers: { "X-Wake-Token": wakeToken } });
      if (wake.ok) return { app, busy: 0, forms: 0, since: Date.now() };
    } catch {
      console.error("A visitor's copy did not wake.");
    }
    await app.close();
  }

  async function makeRoom(): Promise<void> {
    for (const [visitor, pending] of running) {
      if (running.size <= maxRunning) return;
      const copy = await pending;
      if (copy?.busy) continue;
      running.delete(visitor);
      await copy?.app.close();
    }
  }

  /** The visitor's copy, started if it is not running. Undefined when the register cannot be read. */
  async function take(visitor: string): Promise<Copy | undefined> {
    const pending = running.get(visitor) ?? start(visitor);
    running.delete(visitor);
    running.set(visitor, pending);
    prune();
    const copy = await pending;
    if (copy) copy.busy += 1;
    else if (running.get(visitor) === pending) running.delete(visitor);
    void makeRoom();
    return copy;
  }

  prune();

  return {
    has: (visitor: string) => running.has(visitor) || statSync(statePath(visitor), { throwIfNoEntry: false }) !== undefined,

    /** Sends one request to the visitor's copy. `refused` is why a question was turned away. */
    async request(visitor: string, request: Request, path: string, refused?: string): Promise<Response | undefined> {
      const copy = await take(visitor);
      if (!copy) return;
      try {
        const post = request.method === "POST";
        if (post) {
          if (Date.now() - copy.since > hourMs) Object.assign(copy, { forms: 0, since: Date.now() });
          copy.forms += 1;
          if (copy.forms > formsPerHour) return new Response("That is enough for one hour. Try again later.", { status: 429 });
        }
        const reply = await fetch(copy.app.origin + path, {
          method: request.method, redirect: "manual", signal: request.signal,
          headers: {
            Cookie: `julius_chat=${visitor}`,
            ...(post ? { Origin: copy.app.origin, "Content-Type": formType } : {}),
            ...(refused ? { [chatRefusedHeader]: refused } : {}),
          },
          ...(post ? { body: await request.arrayBuffer() } : {}),
        });
        const location = reply.headers.get("Location");
        const type = reply.headers.get("Content-Type");
        const headers = new Headers();
        if (type) headers.set("Content-Type", type);
        if (location?.startsWith("/")) headers.set("Location", outside(location));
        const page = new Response(reply.body, { status: reply.status, headers });
        return type?.startsWith("text/html") ? mount(page) : page;
      } finally {
        copy.busy -= 1;
      }
    },

    /** Deletes the visitor's copy and starts a fresh one. A request that arrives meanwhile waits for it. */
    async reset(visitor: string): Promise<void> {
      const old = running.get(visitor);
      const fresh = (async () => {
        await (await old)?.app.close();
        forget(visitor);
        return start(visitor);
      })();
      running.set(visitor, fresh);
      if (!await fresh && running.get(visitor) === fresh) running.delete(visitor);
    },

    async close(): Promise<void> {
      const copies = await Promise.all(running.values());
      running.clear();
      await Promise.all(copies.map((copy) => copy?.app.close()));
    },
  };
}
