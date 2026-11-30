import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBoxSource, createFixtureSource } from "../src/box";

const fixture = new URL("../fixtures/accounts.json", import.meta.url);
const options = { connectionId: "conn_demo", fileId: "123456" };
const gatewayURL = "https://api.sprites.dev/v1/gateway/box/conn_demo/2.0/files/123456/content";
const downloadURL = "https://dl.boxcloud.com/d/1/fake-signed-value/download";
const movieClub = {
  id: "movie-club-2026-11",
  service: "Movie Club",
  amountMinor: 1499,
  currency: "USD",
  renewalDate: "2026-11-29",
};
const account = { id: "fictional-household", name: "Fictional Household", renewals: [movieClub] };
const register = { accounts: [account] };

describe("fixture source", () => {
  test("reads the bundled file from disk", async () => {
    const source = createFixtureSource();
    expect(source.sourceId).toBe(createFixtureSource({ path: fixture }).sourceId);

    expect(await source.readUpcoming()).toEqual([{
      occurrenceId: "fictional-household:movie-club-2026-11",
      service: "Movie Club",
      amountMinor: 1499,
      currency: "USD",
      renewalDate: "2026-11-29",
      evidenceRef: "fixtures/accounts.json#fictional-household:movie-club-2026-11",
    }]);
  });

  test("reads updates from the configured path and keeps IDs through edits and reordering", async () => {
    const directory = await mkdtemp(join(tmpdir(), "julius-box-test-"));
    const path = join(directory, "accounts.json");
    const anotherCharge = { ...movieClub, id: "second-charge" };
    const anotherAccount = { ...account, id: "another-household" };
    const original = { ...account, renewals: [movieClub, anotherCharge] };
    try {
      await writeFile(path, JSON.stringify({ accounts: [original, anotherAccount] }));
      const source = createFixtureSource({ path });
      const first = await source.readUpcoming();

      await writeFile(path, JSON.stringify({ accounts: [
        anotherAccount,
        {
          ...original,
          name: "Renamed Household",
          renewals: [
            anotherCharge,
            { ...movieClub, service: "Renamed Movie Club", cancellationCutoffDate: "2026-11-28" },
          ],
        },
      ] }));
      const revised = await source.readUpcoming();
      expect(first.map(({ occurrenceId }) => occurrenceId)).toEqual([
        "fictional-household:movie-club-2026-11",
        "fictional-household:second-charge",
        "another-household:movie-club-2026-11",
      ]);
      expect(revised.map(({ occurrenceId }) => occurrenceId).sort())
        .toEqual(first.map(({ occurrenceId }) => occurrenceId).sort());
      expect(revised[2]).toMatchObject({
        service: "Renamed Movie Club",
        cancellationCutoffDate: "2026-11-28",
        evidenceRef: first[0]?.evidenceRef,
      });

      await writeFile(path, "invalid");
      await expect(source.readUpcoming()).rejects.toThrow("Renewal register contains invalid JSON");
      await rm(path);
      await expect(source.readUpcoming()).rejects.toThrow("Could not read renewal fixture");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("Box Sprites source", () => {
  test("downloads a full response by file ID and parses it like the fixture", async () => {
    const payload = await readFile(fixture, "utf8");
    const calls: string[] = [];
    const source = createBoxSource({
      ...options,
      fetch: async (url, init) => {
        calls.push(url);
        expect(init).toEqual({ method: "GET", credentials: "omit", redirect: "manual" });
        return new Response(payload);
      },
    });

    const notices = await source.readUpcoming();
    expect(calls).toEqual([gatewayURL]);
    expect(source.sourceId).toBe("box:conn_demo:123456");
    expect(createBoxSource({ ...options, fileId: "123457" }).sourceId).not.toBe(source.sourceId);
    expect(notices).toEqual((await createFixtureSource().readUpcoming()).map((notice) => ({
      ...notice,
      evidenceRef: `https://app.box.com/file/123456#${notice.occurrenceId}`,
    })));
  });

  test("downloads a signed redirect in a separate request without credentials", async () => {
    const calls: string[] = [];
    const source = createBoxSource({
      ...options,
      fetch: async (url, init) => {
        calls.push(url);
        expect(init).toEqual({ method: "GET", credentials: "omit", redirect: "manual" });
        return url === gatewayURL
          ? new Response(null, { status: 302, headers: { location: downloadURL } })
          : Response.json(register);
      },
    });

    expect(await source.readUpcoming()).toHaveLength(1);
    expect(calls).toEqual([gatewayURL, downloadURL]);
  });

  test.each([
    "",
    "/relative",
    "http://dl.boxcloud.com/d/1/download",
    "https://boxcloud.com.invalid/d/1/download",
    "https://dl.boxcloud.com:8443/d/1/download",
    "https://name:password@dl.boxcloud.com/d/1/download",
  ])("rejects an invalid redirect target (%s)", async (location) => {
    const calls: string[] = [];
    const source = createBoxSource({
      ...options,
      fetch: async (url) => {
        calls.push(url);
        return new Response(null, { status: 302, headers: location ? { location } : {} });
      },
    });
    await expect(source.readUpcoming()).rejects.toThrow("Box download redirect");
    expect(calls).toEqual([gatewayURL]);
  });

  test("rejects a downstream redirect without requesting its target", async () => {
    const calls: string[] = [];
    const source = createBoxSource({
      ...options,
      fetch: async (url) => {
        calls.push(url);
        const location = url === gatewayURL ? downloadURL : "https://dl2.boxcloud.com/another";
        return new Response(null, { status: 302, headers: { location } });
      },
    });
    await expect(source.readUpcoming()).rejects.toThrow("Box download returned HTTP 302");
    expect(calls).toEqual([gatewayURL, downloadURL]);
  });

  test("surfaces gateway failure and can read again later", async () => {
    let calls = 0;
    const source = createBoxSource({
      ...options,
      fetch: async () => {
        calls += 1;
        return calls === 1 ? new Response(null, { status: 403 }) : Response.json(register);
      },
    });
    await expect(source.readUpcoming()).rejects.toThrow("Box gateway returned HTTP 403");
    expect(await source.readUpcoming()).toHaveLength(1);
    expect(calls).toBe(2);
  });

  test("redacts signed download URLs from request errors", async () => {
    const source = createBoxSource({
      ...options,
      fetch: async (url) => {
        if (url === gatewayURL) {
          return new Response(null, { status: 302, headers: { location: downloadURL } });
        }
        throw new Error(url);
      },
    });
    try {
      await source.readUpcoming();
      throw new Error("Expected a download failure");
    } catch (error) {
      expect(error).toEqual(new Error("Box download request failed"));
      expect((error as Error).cause).toBeUndefined();
    }
  });

  test.each([
    [JSON.stringify({ accounts: [account, account] }), "Duplicate account ID"],
    [JSON.stringify({ accounts: [{ ...account, renewals: [movieClub, movieClub] }] }), "Duplicate renewal ID"],
    [JSON.stringify({ accounts: [{ ...account, renewals: [{ ...movieClub, amountMinor: 14.99 }] }] }), "amountMinor"],
    [JSON.stringify({ accounts: [{ ...account, renewals: [{ ...movieClub, renewalDate: "2026-02-29" }] }] }), "renewalDate"],
    [JSON.stringify({ accounts: [{ ...account, renewals: [{ ...movieClub, currency: "ZZZ" }] }] }), "currency"],
    ["not JSON", "invalid JSON"],
  ])("rejects invalid registers without substituting the fixture", async (payload, error) => {
    const source = createBoxSource({ ...options, fetch: async () => new Response(payload) });
    await expect(source.readUpcoming()).rejects.toThrow(error);
  });

  test("rejects invalid connection and file IDs", () => {
    expect(() => createBoxSource({ ...options, connectionId: ".." })).toThrow("Invalid Sprites connection ID");
    expect(() => createBoxSource({ ...options, fileId: "accounts.json" })).toThrow("Invalid Box file ID");
  });
});
