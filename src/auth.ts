import { Database } from "bun:sqlite";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { escapeHtml } from "./page";

const sessionCookieName = "julius_session";
const sessionTtlSeconds = 30 * 24 * 60 * 60; // 30 days
const maxFailedAttempts = 10;
const lockoutWindowMs = 15 * 60 * 1000;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return;
    }
  }
}

/** Keeps post-login redirects strictly on-origin. */
export function safeNextPath(raw: string | null | undefined, fallback = "/chat"): string {
  const value = raw?.trim();
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || /[\r\n]/.test(value)) {
    return fallback;
  }
  if (value === "/login" || value.startsWith("/login?")) return fallback;
  return value;
}

/**
 * Single-owner App Login for hosting Julius on a public Sprite URL.
 * Sessions are HMAC-signed with a SQLite-persisted key mixed with the configured password,
 * so sessions survive Sprite sleep/restart and changing APP_PASSWORD invalidates all sessions.
 */
export class AppAuth {
  private readonly signingKey: Buffer;
  private readonly passwordDigest: Buffer;
  private failedAttempts: number[] = [];

  constructor(statePath: string, password: string) {
    this.passwordDigest = sha256(password);
    const dbSecret = loadOrCreateSecret(statePath);
    this.signingKey = createHmac("sha256", dbSecret).update(password).digest();
  }

  verifyPassword(candidate: string, now = Date.now()): "ok" | "invalid" | "locked" {
    this.failedAttempts = this.failedAttempts.filter((at) => now - at < lockoutWindowMs);
    if (this.failedAttempts.length >= maxFailedAttempts) return "locked";
    const ok = timingSafeEqual(sha256(candidate), this.passwordDigest);
    if (ok) {
      this.failedAttempts = [];
      return "ok";
    }
    this.failedAttempts.push(now);
    return "invalid";
  }

  issueCookie(secure: boolean, nowSeconds = Math.floor(Date.now() / 1000)): string {
    const exp = nowSeconds + sessionTtlSeconds;
    const nonce = randomBytes(16).toString("base64url");
    const payload = `${exp}.${nonce}`;
    const sig = createHmac("sha256", this.signingKey).update(payload).digest("base64url");
    const base = `${sessionCookieName}=${payload}.${sig}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionTtlSeconds}`;
    return secure ? `${base}; Secure` : base;
  }

  clearCookie(secure: boolean): string {
    const base = `${sessionCookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
    return secure ? `${base}; Secure` : base;
  }

  isAuthenticated(request: Request, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
    const token = readCookie(request.headers.get("Cookie"), sessionCookieName);
    if (!token) return false;
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const [expRaw, nonce, sig] = parts as [string, string, string];
    if (!/^\d+$/.test(expRaw) || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || !/^[A-Za-z0-9_-]{32,64}$/.test(sig)) {
      return false;
    }
    const exp = Number(expRaw);
    if (!Number.isSafeInteger(exp) || exp <= nowSeconds) return false;
    const expected = createHmac("sha256", this.signingKey).update(`${expRaw}.${nonce}`).digest();
    const supplied = Buffer.from(sig, "base64url");
    if (supplied.length !== expected.length) return false;
    return timingSafeEqual(supplied, expected);
  }
}

function loadOrCreateSecret(path: string): Buffer {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path, { strict: true });
  try {
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = FULL");
    db.run(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      )
    `);
    const existing = db.query<{ value: string }, [string]>("SELECT value FROM app_meta WHERE key = ?").get("session_secret");
    if (existing?.value) return Buffer.from(existing.value, "base64url");
    const created = randomBytes(32);
    db.query("INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, ?)").run("session_secret", created.toString("base64url"));
    const stored = db.query<{ value: string }, [string]>("SELECT value FROM app_meta WHERE key = ?").get("session_secret");
    return Buffer.from(stored!.value, "base64url");
  } finally {
    db.close();
  }
}

export async function readLoginPost(request: Request): Promise<{ password: string; next: string } | { error: string; next: string }> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0];
  if (contentType !== "application/x-www-form-urlencoded") {
    return { error: "Sign in from the login form.", next: "/chat" };
  }
  const form = new URLSearchParams(await request.text());
  const password = form.get("password") ?? "";
  const next = safeNextPath(form.get("next"), "/chat");
  if (!password) return { error: "Enter your password.", next };
  return { password, next };
}

export function renderLogin({ next = "/chat", error, devReload = false }: { next?: string; error?: string; devReload?: boolean } = {}): string {
  const safeNext = safeNextPath(next, "/chat");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#35543f">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Julius">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="apple-touch-icon" href="/icon.png">
  <title>Sign in · Julius Money</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 1.5rem;
      color: #25251e; background: #f6f2e9; font: 1rem/1.55 system-ui, sans-serif;
    }
    main {
      width: min(100%, 25rem); padding: 1.75rem;
      background: #fffdfa; border: 1px solid #ded7ca; border-top: 3px solid #35543f; border-radius: .85rem;
    }
    .brand { margin: 0; color: #35543f; font-size: .95rem; font-weight: 700; }
    h1 { margin: .35rem 0 .45rem; font: 500 2rem/1.12 Georgia, serif; }
    p { margin: 0; color: #5c5b50; }
    form { display: grid; gap: .85rem; margin-top: 1.35rem; }
    label { display: grid; gap: .35rem; color: #25251e; font-size: .9rem; font-weight: 650; }
    input[type="password"] {
      width: 100%; min-height: 44px; padding: .55rem .7rem;
      background: #fff; border: 1px solid #82796a; border-radius: .45rem;
      color: #25251e; font: inherit;
    }
    input:focus-visible, button:focus-visible { outline: 3px solid #ae5c26; outline-offset: 3px; }
    button {
      min-height: 44px; padding: .6rem 1rem; border: 0; border-radius: .5rem;
      color: #fff; background: #35543f; font: inherit; font-weight: 650; cursor: pointer;
    }
    button:hover { background: #263f2e; }
    .error { color: #922d14; font-weight: 650; }
  </style>
</head>
<body>
  <main>
    <p class="brand">Julius Money</p>
    <h1>Sign in</h1>
    <p>This inbox and chat are private to the owner.</p>
    <form method="post" action="/login">
      <input type="hidden" name="next" value="${escapeHtml(safeNext)}">
      <label>
        Password
        <input type="password" name="password" autocomplete="current-password" required autofocus>
      </label>
      ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
      <button type="submit">Sign in</button>
    </form>
  </main>
  ${devReload ? '<script src="/dev-reload.js" defer></script>' : ""}
</body>
</html>`;
}
