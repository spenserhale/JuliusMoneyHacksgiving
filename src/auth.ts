import { Database } from "bun:sqlite";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { isIP } from "node:net";
import { dirname } from "node:path";
import { escapeHtml } from "./page";
import { studioHead, studioStyles } from "./studio";

const sessionCookieName = "julius_session";
const sessionTtlSeconds = 30 * 24 * 60 * 60; // 30 days
const maxFailedAttempts = 10;
/** A ceiling on guessing from many addresses at once. One visitor alone cannot reach it. */
const maxFailedOverall = 500;
const lockoutWindowMs = 15 * 60 * 1000;

/**
 * Who is signing in. Sprites sets this header itself and replaces one a client sends, which was measured on
 * 2026-11-30. X-Forwarded-For is not safe here, because a client's own value is kept at the front of it.
 */
const visitorHeader = "Sprite-Client-IP";

/** One visitor's address, or one shared name when there is none. An IPv6 visitor is their whole /64. */
export function signInVisitor(request: Request, hosted: boolean): string {
  const address = hosted ? request.headers.get(visitorHeader)?.trim() ?? "" : "";
  const kind = isIP(address);
  if (kind === 4) return address;
  if (kind !== 6 || address.includes("%")) return "unknown";
  const [head = "", tail = ""] = new URL(`http://[${address}]/`).hostname.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  return [...left, ...Array.from({ length: 8 - left.length - right.length }, () => "0"), ...right].slice(0, 4).join(":");
}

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
  private failedAttempts: { visitor: string; at: number }[] = [];

  constructor(statePath: string, password: string) {
    this.passwordDigest = sha256(password);
    const dbSecret = loadOrCreateSecret(statePath);
    this.signingKey = createHmac("sha256", dbSecret).update(password).digest();
  }

  /** One visitor's wrong guesses lock out that visitor, so a stranger cannot keep the owner from signing in. */
  verifyPassword(candidate: string, visitor = "unknown", now = Date.now()): "ok" | "invalid" | "locked" {
    this.failedAttempts = this.failedAttempts.filter(({ at }) => now - at < lockoutWindowMs);
    const mine = this.failedAttempts.filter((attempt) => attempt.visitor === visitor).length;
    if (mine >= maxFailedAttempts || this.failedAttempts.length >= maxFailedOverall) return "locked";
    if (timingSafeEqual(sha256(candidate), this.passwordDigest)) {
      this.failedAttempts = this.failedAttempts.filter((attempt) => attempt.visitor !== visitor);
      return "ok";
    }
    this.failedAttempts.push({ visitor, at: now });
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

interface LoginOptions {
  next?: string;
  error?: string;
  devReload?: boolean;
  ownerName?: string;
}

/** The sign-in page, on the same stage as the app behind it. */
export function renderLogin({ next = "/chat", error, devReload = false, ownerName }: LoginOptions = {}): string {
  const safeNext = safeNextPath(next, "/chat");
  const greeting = ownerName ? `Welcome, ${escapeHtml(ownerName)}.` : "Sign in";
  const mood = error ? "skeptical" : "welcome";
  return `<!doctype html>
<html lang="en">
<head>
${studioHead("Sign in")}  <style>
${studioStyles}
    .door { flex: 1; min-height: 0; display: grid; place-items: center; overflow-y: auto; padding: 1.5rem; }
    .door-card { width: min(100%, 25rem); animation: msgRise .42s cubic-bezier(.22, 1, .36, 1) both; }
    .door h1 { margin: 0 0 .4rem; font: 500 clamp(2.3rem, 1.6rem + 2.4vw, 3.1rem)/1.08 var(--font-serif); color: var(--forest-deep); letter-spacing: -.015em; overflow-wrap: anywhere; }
    .door p { color: var(--muted); white-space: normal; }
    .door form { display: grid; gap: .9rem; margin-top: 1.6rem; }
    .door label { display: grid; gap: .35rem; color: var(--muted); font-size: .9rem; font-weight: 650; }
    .door input[type="password"] { width: 100%; min-height: 50px; padding: .6rem 1rem; border: 1.5px solid #cfc6b6; border-radius: 1.1rem; background: var(--surface); color: var(--ink); font: inherit; box-shadow: 0 10px 30px rgba(37, 37, 30, .07); }
    .door input:focus-visible { outline: none; border-color: var(--copper); box-shadow: 0 0 0 3px rgba(174, 92, 38, .16); }
    .door button { min-height: 50px; border: 0; border-radius: 999px; background: var(--forest); color: #fffdfa; font: inherit; font-weight: 650; cursor: pointer; transition: background .18s ease, transform .18s cubic-bezier(.22, 1, .36, 1), box-shadow .18s ease; }
    .door button:hover { background: var(--forest-deep); transform: translateY(-1px); box-shadow: 0 6px 14px rgba(36, 59, 44, .24); }
    .door .error { color: var(--danger); font-weight: 650; }
    .stage-rail--door { justify-content: center; }
    .stage-rail--door .rail-bar { position: absolute; top: 1.3rem; left: 1.3rem; }
    @media (max-width: 860px) { .stage-rail--door .brand { display: block; } .stage-rail--door .rail-bar { top: .9rem; left: 1rem; } .stage-rail--door .spotlight { margin: 1.4rem auto .3rem; } }
  </style>
</head>
<body data-chat-root data-empty="true" data-mood="${mood}" data-typing="false">
  <aside class="stage-rail stage-rail--door">
    <div class="rail-bar"><span class="brand">Julius Money</span></div>
    <div class="spotlight">
      <div class="arch" data-face-stage>
        <span class="arch-ring" aria-hidden="true"></span>
        <julius-face expression="${mood}" idle stylesheet="/rig/julius-face.css" style="--julius-size: 184px">
          <img src="/icon.png" alt="Julius Money" width="184" height="184">
        </julius-face>
      </div>
      <div class="caption">
        <span class="waves" aria-hidden="true"><i></i><i></i><i></i></span>
        <span data-mood-label>${error ? "Try that again" : "Ready when you are"}</span>
      </div>
    </div>
  </aside>
  <main class="canvas">
    <div class="door">
      <div class="door-card">
        <h1>${greeting}</h1>
        <p>Your inbox and chat are private to you.</p>
        <form method="post" action="/login">
          <input type="hidden" name="next" value="${escapeHtml(safeNext)}">
          <label>
            Password
            <input type="password" name="password" autocomplete="current-password" required autofocus>
          </label>
          ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
          <button type="submit">Sign in</button>
        </form>
      </div>
    </div>
  </main>
  <script type="module" src="/chat-ui.js"></script>
  ${devReload ? '<script src="/dev-reload.js" defer></script>' : ""}
</body>
</html>`;
}
