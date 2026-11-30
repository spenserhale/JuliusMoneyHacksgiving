import { expect, test } from "bun:test";
import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppAuth, safeNextPath, signInVisitor } from "../src/auth";
import { readConfig } from "../src/config";
import {
  decryptWebPushPayload,
  encryptWebPushPayload,
  generateVapidKeys,
  PushStore,
  validatePushSubscription,
  vapidAuthorizationHeader,
} from "../src/push";
import { startServer } from "../src/server";

const testPassword = "correct-horse-battery-staple";

function makeClientSubscription(endpoint: string) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const uaPrivate = ecdh.getPrivateKey();
  const uaPublic = ecdh.getPublicKey(undefined, "uncompressed");
  const authSecret = randomBytes(16);
  return {
    uaPrivate,
    authSecret,
    subscription: {
      endpoint,
      keys: {
        p256dh: uaPublic.toString("base64url"),
        auth: authSecret.toString("base64url"),
      },
    },
  };
}

test("config validates APP_PASSWORD and Web Push settings", () => {
  expect(() => readConfig({ APP_PASSWORD: "too-short" })).toThrow("APP_PASSWORD");
  expect(readConfig({ APP_PASSWORD: testPassword })).toMatchObject({ appPassword: testPassword });

  expect(readConfig({ WEB_PUSH_ENABLED: "true" })).toMatchObject({
    webPush: { subject: "mailto:owner@julius.local" },
  });

  const keys = generateVapidKeys();
  expect(readConfig({
    WEB_PUSH_PUBLIC_KEY: keys.publicKey,
    WEB_PUSH_PRIVATE_KEY: keys.privateKey,
    WEB_PUSH_SUBJECT: "mailto:julius@example.com",
  })).toMatchObject({
    webPush: {
      subject: "mailto:julius@example.com",
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
    },
  });

  expect(() => readConfig({ WEB_PUSH_PUBLIC_KEY: keys.publicKey })).toThrow("WEB_PUSH_PRIVATE_KEY");
  expect(() => readConfig({
    WEB_PUSH_PUBLIC_KEY: "bad",
    WEB_PUSH_PRIVATE_KEY: keys.privateKey,
  })).toThrow("WEB_PUSH_PUBLIC_KEY");
  expect(() => readConfig({
    WEB_PUSH_ENABLED: "true",
    WEB_PUSH_SUBJECT: "ftp://invalid.example",
  })).toThrow("WEB_PUSH_SUBJECT");

  const sprite = readConfig({
    APP_MODE: "sprite",
    SPRITE_ORIGIN: "https://julius-public.sprites.app",
    WAKE_TOKEN: "example_testing_secret_only_00000000",
    BOX_CONNECTION_ID: "conn_demo",
    BOX_FILE_ID: "123456",
    APP_PASSWORD: testPassword,
    WEB_PUSH_ENABLED: "true",
  });
  expect(sprite).toMatchObject({
    appPassword: testPassword,
    webPush: { subject: "https://julius-public.sprites.app" },
  });
});

test("safeNextPath blocks open redirects", () => {
  expect(safeNextPath("/chat")).toBe("/chat");
  expect(safeNextPath("/chat?thread=123")).toBe("/chat?thread=123");
  expect(safeNextPath("https://evil.example/phish")).toBe("/chat");
  expect(safeNextPath("//evil.example")).toBe("/chat");
  expect(safeNextPath("/\\evil.example")).toBe("/chat");
  expect(safeNextPath("/login?next=/chat")).toBe("/chat");
});

test("RFC 8291 encryption matches Appendix A test vector and round-trips cleanly", () => {
  // Official RFC 8291 Appendix A test vector
  const plaintext = "When I grow up, I want to be a watermelon";
  const uaPublic = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
  const auth = "BTBZMqHH6r4Tts7J_aSIgg";
  const asPrivate = Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url");
  const salt = Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url");
  const expected = Buffer.from(
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    "base64url",
  );

  const encrypted = encryptWebPushPayload(plaintext, { p256dh: uaPublic, auth }, {
    salt,
    ephemeralPrivateKey: asPrivate,
    recordSize: 4096,
  });
  expect(encrypted.equals(expected)).toBeTrue();

  const client = makeClientSubscription("https://push.example/sub/1");
  const message = JSON.stringify({ title: "Julius Money", body: "Groceries is over budget.", url: "/chat" });
  const cipher = encryptWebPushPayload(message, client.subscription.keys);
  const decrypted = decryptWebPushPayload(cipher, client.uaPrivate, client.authSecret);
  expect(decrypted.toString("utf8")).toBe(message);
});

test("validatePushSubscription normalizes padded standard base64 keys from browsers", () => {
  const client = makeClientSubscription("https://fcm.googleapis.com/fcm/send/example");
  const standardP256dh = Buffer.from(client.subscription.keys.p256dh, "base64url").toString("base64");
  const standardAuth = Buffer.from(client.subscription.keys.auth, "base64url").toString("base64");
  expect(standardP256dh).toEndWith("=");
  expect(standardAuth).toEndWith("==");
  const normalized = validatePushSubscription({
    endpoint: client.subscription.endpoint,
    keys: { p256dh: standardP256dh, auth: standardAuth },
  });
  expect(normalized).toEqual(client.subscription);
});

test("VAPID Authorization header produces a valid ES256 JWT", () => {
  const keys = { ...generateVapidKeys(), subject: "https://julius-demo.sprites.app" };
  const header = vapidAuthorizationHeader("https://fcm.googleapis.com/fcm/send/abc", keys, 1_700_000_000);
  const match = header.match(/^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/);
  expect(match).not.toBeNull();
  const [, jwt, pubKey] = match!;
  expect(pubKey).toBe(keys.publicKey);

  const [h, p, sig] = jwt!.split(".");
  const claims = JSON.parse(Buffer.from(p!, "base64url").toString("utf8")) as { aud: string; exp: number; sub: string };
  expect(claims).toEqual({
    aud: "https://fcm.googleapis.com",
    exp: 1_700_000_000 + 12 * 3600,
    sub: "https://julius-demo.sprites.app",
  });

  const pubBytes = Buffer.from(keys.publicKey, "base64url");
  const publicKey = createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: pubBytes.subarray(1, 33).toString("base64url"),
      y: pubBytes.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
  expect(verify(
    "sha256",
    Buffer.from(`${h}.${p}`, "utf8"),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(sig!, "base64url"),
  )).toBeTrue();
});

test("App Login protects inbox, chat, and push APIs while keeping PWA assets and /wake working", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-auth-test-"));
  const statePath = join(directory, "inbox.sqlite");
  let config = readConfig({
    PORT: "0",
    STATE_DB: statePath,
    APP_PASSWORD: testPassword,
    WEB_PUSH_ENABLED: "true",
  });
  let app = startServer(config);
  try {
    // Public PWA assets work without a session cookie.
    const manifestRes = await fetch(`${app.origin}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    const manifest = await manifestRes.json() as { start_url: string; display: string };
    expect(manifest.start_url).toBe("/chat");
    expect(manifest.display).toBe("standalone");
    expect((await fetch(`${app.origin}/sw.js`)).status).toBe(200);
    expect((await fetch(`${app.origin}/push-client.js`)).status).toBe(200);
    expect((await fetch(`${app.origin}/icon.png`)).status).toBe(200);
    expect((await fetch(`${app.origin}/favicon.png`)).status).toBe(200);

    // Unauthenticated users are redirected to /login or rejected with 401.
    const anonHome = await fetch(app.origin, { redirect: "manual" });
    expect(anonHome.status).toBe(303);
    expect(anonHome.headers.get("Location")).toBe("/login?next=%2F");

    const anonChat = await fetch(`${app.origin}/chat`, { redirect: "manual" });
    expect(anonChat.status).toBe(303);
    expect(anonChat.headers.get("Location")).toBe("/login?next=%2Fchat");

    expect((await fetch(`${app.origin}/push/config`)).status).toBe(401);
    expect((await fetch(`${app.origin}/chat`, {
      method: "POST",
      headers: { Origin: app.origin, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ message: "hi" }),
    })).status).toBe(401);

    // /wake still works via X-Wake-Token without a browser session.
    const wakeRes = await fetch(`${app.origin}/wake`, {
      method: "POST",
      headers: { "X-Wake-Token": config.wakeToken },
    });
    expect(wakeRes.status).toBe(200);

    // Login page renders cleanly with Referrer-Policy: same-origin (so browsers send Origin on form POSTs).
    const loginRes = await fetch(`${app.origin}/login?next=%2Fchat`);
    expect(loginRes.headers.get("Referrer-Policy")).toBe("same-origin");
    const loginPage = await loginRes.text();
    expect(loginPage).toContain("Sign in");
    expect(loginPage).toContain('name="password"');

    // Privacy-masked Origin: null is accepted only with Sec-Fetch-Site: same-origin, never cross-site.
    const maskedCrossSite = await fetch(`${app.origin}/login`, {
      method: "POST",
      headers: { Origin: "null", "Sec-Fetch-Site": "cross-site", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: testPassword, next: "/chat" }),
    });
    expect(maskedCrossSite.status).toBe(403);

    const maskedSameOrigin = await fetch(`${app.origin}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: "null", "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: testPassword, next: "/chat" }),
    });
    expect(maskedSameOrigin.status).toBe(303);

    const badOrigin = await fetch(`${app.origin}/login`, {
      method: "POST",
      headers: { Origin: "https://evil.example", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: testPassword, next: "/chat" }),
    });
    expect(badOrigin.status).toBe(403);

    const wrongPass = await fetch(`${app.origin}/login`, {
      method: "POST",
      headers: { Origin: app.origin, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "wrong-password-1234", next: "/chat" }),
    });
    expect(wrongPass.status).toBe(401);
    expect(await wrongPass.text()).toContain("That password did not match.");

    // Valid password issues HttpOnly cookie and redirects to safe next path.
    const signedIn = await fetch(`${app.origin}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: testPassword, next: "/chat" }),
    });
    expect(signedIn.status).toBe(303);
    expect(signedIn.headers.get("Location")).toBe("/chat");
    const sessionCookie = signedIn.headers.get("Set-Cookie")!.split(";")[0]!;
    expect(sessionCookie).toStartWith("julius_session=");

    const authedChat = await fetch(`${app.origin}/chat`, { headers: { Cookie: sessionCookie } });
    expect(authedChat.status).toBe(200);
    const chatHtml = await authedChat.text();
    expect(chatHtml).toContain("Sign out");
    expect(chatHtml).toContain("data-push-controls");
    expect(chatHtml).toContain('src="/push-client.js"');

    // Session survives a server restart with the same APP_PASSWORD.
    await app.close();
    app = startServer(config);
    expect((await fetch(`${app.origin}/`, { headers: { Cookie: sessionCookie } })).status).toBe(200);

    // Changing APP_PASSWORD immediately invalidates existing sessions.
    await app.close();
    config = readConfig({
      PORT: "0",
      STATE_DB: statePath,
      APP_PASSWORD: "a-brand-new-owner-password",
      WEB_PUSH_ENABLED: "true",
    });
    app = startServer(config);
    const afterRotate = await fetch(`${app.origin}/`, {
      headers: { Cookie: sessionCookie },
      redirect: "manual",
    });
    expect(afterRotate.status).toBe(303);
    expect(afterRotate.headers.get("Location")).toBe("/login?next=%2F");

    // Sign in with rotated password, then sign out.
    const reSigned = await fetch(`${app.origin}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "a-brand-new-owner-password", next: "/" }),
    });
    const newCookie = reSigned.headers.get("Set-Cookie")!.split(";")[0]!;
    const logout = await fetch(`${app.origin}/logout`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, Cookie: newCookie },
    });
    expect(logout.status).toBe(303);
    expect(logout.headers.get("Location")).toBe("/login");
    expect(logout.headers.get("Set-Cookie")).toContain("Max-Age=0");
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("Web Push subscribes, delivers encrypted wake reachouts to /chat, and prunes 410 subscriptions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-push-test-"));
  const statePath = join(directory, "inbox.sqlite");
  const deliveries: { url: string; headers: Headers; body: Buffer }[] = [];
  let pushStatus = 201;

  const fakePushFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const rawBody = init?.body instanceof Uint8Array
      ? Buffer.from(init.body)
      : Buffer.from(String(init?.body ?? ""));
    deliveries.push({ url, headers: new Headers(init?.headers), body: rawBody });
    return new Response("", { status: pushStatus });
  };

  const config = readConfig({
    PORT: "0",
    STATE_DB: statePath,
    APP_PASSWORD: testPassword,
    WEB_PUSH_ENABLED: "true",
  });
  const app = startServer(config, undefined, undefined, fakePushFetch);
  try {
    // Sign in first.
    const login = await fetch(`${app.origin}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: app.origin, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: testPassword, next: "/chat" }),
    });
    const cookie = login.headers.get("Set-Cookie")!.split(";")[0]!;

    // Fetch public VAPID key (auto-generated and persisted in SQLite).
    const cfg = await (await fetch(`${app.origin}/push/config`, { headers: { Cookie: cookie } })).json() as {
      enabled: boolean;
      publicKey: string;
      subscriptionCount: number;
    };
    expect(cfg.enabled).toBeTrue();
    expect(Buffer.from(cfg.publicKey, "base64url").length).toBe(65);
    expect(cfg.subscriptionCount).toBe(0);

    // Register a browser push subscription.
    const client = makeClientSubscription("https://push.example/device/phone-1");
    const subRes = await fetch(`${app.origin}/push/subscribe`, {
      method: "POST",
      headers: { Origin: app.origin, Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(client.subscription),
    });
    expect(subRes.status).toBe(200);
    expect(await subRes.json()).toEqual({ ok: true, subscriptionCount: 1 });

    // Trigger proactive /wake -> Julius sends an encrypted Web Push pointing to /chat.
    const wakeRes = await fetch(`${app.origin}/wake`, {
      method: "POST",
      headers: { "X-Wake-Token": config.wakeToken },
    });
    expect(wakeRes.status).toBe(200);
    expect(await wakeRes.json()).toEqual({ created: 5, reachout: "sent" });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]!.url).toBe("https://push.example/device/phone-1");
    expect(deliveries[0]!.headers.get("Content-Encoding")).toBe("aes128gcm");
    expect(deliveries[0]!.headers.get("Authorization")).toStartWith("vapid t=");

    const decrypted = JSON.parse(
      decryptWebPushPayload(deliveries[0]!.body, client.uaPrivate, client.authSecret).toString("utf8"),
    ) as { title: string; body: string; url: string; tag: string };
    expect(decrypted).toEqual({
      title: "Julius Money",
      body: "Julius here. I've got 5 check-ins, and none of this gets cheaper sitting here",
      url: "/chat",
      tag: "julius-check-in",
    });

    // Test alert endpoint works too.
    const testPush = await fetch(`${app.origin}/push/test`, {
      method: "POST",
      headers: { Origin: app.origin, Cookie: cookie },
    });
    expect(testPush.status).toBe(200);
    expect(await testPush.json()).toEqual({ ok: true, delivered: 1, removed: 0, failed: 0 });
    expect(deliveries).toHaveLength(2);

    // If the push service returns 410 Gone, the stale subscription is pruned automatically.
    pushStatus = 410;
    const pruned = await fetch(`${app.origin}/push/test`, {
      method: "POST",
      headers: { Origin: app.origin, Cookie: cookie },
    });
    expect(await pruned.json()).toEqual({ ok: true, delivered: 0, removed: 1, failed: 0 });
    const afterPrune = await (await fetch(`${app.origin}/push/config`, { headers: { Cookie: cookie } })).json() as {
      subscriptionCount: number;
    };
    expect(afterPrune.subscriptionCount).toBe(0);

    // Auto-generated VAPID key stays stable when reopening PushStore.
    const reopened = new PushStore(statePath, config.webPush!);
    try {
      expect(reopened.keys.publicKey).toBe(cfg.publicKey);
    } finally {
      reopened.close();
    }
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("wrong passwords lock out the visitor who sent them and nobody else", async () => {
  const directory = await mkdtemp(join(tmpdir(), "julius-lockout-"));
  try {
    const auth = new AppAuth(join(directory, "state.sqlite"), "correct-horse-battery");
    for (let attempt = 0; attempt < 10; attempt += 1) expect(auth.verifyPassword("wrong", "stranger", 1_000)).toBe("invalid");
    expect(auth.verifyPassword("correct-horse-battery", "stranger", 1_000)).toBe("locked");
    expect(auth.verifyPassword("correct-horse-battery", "owner", 1_000)).toBe("ok");
    // The owner's success does not clear a stranger's count, and time does.
    expect(auth.verifyPassword("correct-horse-battery", "stranger", 1_000)).toBe("locked");
    expect(auth.verifyPassword("correct-horse-battery", "stranger", 1_000 + 15 * 60_000)).toBe("ok");
    const crowd = new AppAuth(join(directory, "state.sqlite"), "correct-horse-battery");
    for (let visitor = 0; visitor < 50; visitor += 1) for (let attempt = 0; attempt < 10; attempt += 1) crowd.verifyPassword("wrong", `v${visitor}`, 1_000);
    expect(crowd.verifyPassword("correct-horse-battery", "owner", 1_000)).toBe("locked");
    expect(crowd.verifyPassword("correct-horse-battery", "owner", 1_000 + 15 * 60_000)).toBe("ok");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a visitor is the address Sprites reports, never one a client claims", () => {
  const visitor = (headers: Record<string, string>, hosted = true) => signInVisitor(new Request("https://julius.example/login", { headers }), hosted);
  expect(visitor({ "Sprite-Client-IP": "203.0.113.9", "X-Forwarded-For": "6.6.6.6" })).toBe("203.0.113.9");
  expect(visitor({ "X-Forwarded-For": "6.6.6.6", "X-Real-IP": "6.6.6.6", "Fly-Client-IP": "6.6.6.6" })).toBe("unknown");
  expect(visitor({ "Sprite-Client-IP": "203.0.113.9" }, false)).toBe("unknown");
  expect(visitor({ "Sprite-Client-IP": "nonsense" })).toBe("unknown");
  // One IPv6 household can use any address in its /64.
  expect(visitor({ "Sprite-Client-IP": "2001:db8:1:2:aaaa::1" })).toBe("2001:db8:1:2");
  expect(visitor({ "Sprite-Client-IP": "2001:db8:1:2:bbbb:0:0:9" })).toBe("2001:db8:1:2");
  expect(visitor({ "Sprite-Client-IP": "2001:db8::1" })).toBe("2001:db8:0:0");
  expect(visitor({ "Sprite-Client-IP": "::1" })).toBe("0:0:0:0");
});
