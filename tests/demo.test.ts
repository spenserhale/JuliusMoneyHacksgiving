import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDemo } from "../src/demo";

async function withDirectory(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "julius-demo-test-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("the demo wakes once, keeps serving, and preserves an answer across a restart", () =>
  withDirectory(async (directory) => {
    const env = { PORT: "0", STATE_DB: join(directory, "inbox.sqlite") };
    let demo = await startDemo(env);
    try {
      expect(demo.created).toBe(5);
      const page = await (await fetch(demo.origin)).text();
      expect(page).toContain("Movie Club");
      const keepPath = page.match(/action="(\/keep\/[\w-]+)"/)?.[1];
      expect(keepPath).toBeDefined();
      const kept = await fetch(`${demo.origin}${keepPath}`, {
        method: "POST",
        headers: { Origin: demo.origin },
        redirect: "manual",
      });
      expect(kept.status).toBe(303);

      await demo.close();
      demo = await startDemo(env);
      expect(demo.created).toBe(0);
      expect(await (await fetch(demo.origin)).text()).toContain("Kept this month");
    } finally {
      await demo.close();
    }
  }));

test("the demo stays local when the environment is configured for a Sprite", () =>
  withDirectory(async (directory) => {
    const demo = await startDemo({
      APP_MODE: "sprite",
      SPRITE_ORIGIN: "https://julius-demo.sprites.app",
      BOX_CONNECTION_ID: "conn_demo",
      BOX_FILE_ID: "123456",
      PORT: "0",
      STATE_DB: join(directory, "inbox.sqlite"),
    });
    try {
      expect(demo.origin).toStartWith("http://127.0.0.1:");
      expect(demo.created).toBe(5);
    } finally {
      await demo.close();
    }
  }));

test("the demo moves off a busy default port but reports a busy explicit port", () =>
  withDirectory(async (directory) => {
    // Hold the default port unless another process already does.
    let holder: ReturnType<typeof Bun.serve> | undefined;
    try {
      holder = Bun.serve({ hostname: "127.0.0.1", port: 8080, fetch: () => new Response() });
    } catch {}
    try {
      await expect(startDemo({ PORT: "8080", STATE_DB: join(directory, "explicit.sqlite") }))
        .rejects.toThrow("Port 8080 is in use.");
      const demo = await startDemo({ STATE_DB: join(directory, "default.sqlite") });
      try {
        expect(new URL(demo.origin).port).not.toBe("8080");
        expect(demo.created).toBe(5);
      } finally {
        await demo.close();
      }
    } finally {
      await holder?.stop(true);
    }
  }));

test("a failed check-in stops the demo", () =>
  withDirectory(async (directory) => {
    await expect(startDemo({
      PORT: "0",
      STATE_DB: join(directory, "inbox.sqlite"),
      REGISTER_PATH: join(directory, "missing.json"),
    })).rejects.toThrow("The scheduled check-in failed.");
  }));
