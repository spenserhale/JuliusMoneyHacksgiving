import { Database } from "bun:sqlite";
import {
  createCipheriv, createDecipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign,
} from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { WebPushConfig } from "./config";
import type { Fetch } from "./http";
import { catchUpNudge, nudge, type Reachout } from "./reachout";

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

const maxEndpointLength = 2048;
const defaultRecordSize = 4096;
const vapidLifetimeSeconds = 12 * 60 * 60;
const webPushInfoPrefix = Buffer.from("WebPush: info\0", "utf8");
const cekInfo = Buffer.from("Content-Encoding: aes128gcm\0", "utf8");
const nonceInfo = Buffer.from("Content-Encoding: nonce\0", "utf8");

function pad32(buf: Buffer): Buffer {
  if (buf.length === 32) return buf;
  if (buf.length > 32) return buf.subarray(buf.length - 32);
  const out = Buffer.alloc(32);
  buf.copy(out, 32 - buf.length);
  return out;
}

/** Generates an uncompressed 65-byte P-256 public key and 32-byte private key, both base64url. */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const publicKey = ecdh.getPublicKey(undefined, "uncompressed").toString("base64url");
  const privateKey = pad32(ecdh.getPrivateKey()).toString("base64url");
  return { publicKey, privateKey };
}

/** Builds a VAPID Authorization header (RFC 8292) for a push endpoint. */
export function vapidAuthorizationHeader(
  endpoint: string,
  keys: VapidKeys,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const url = new URL(endpoint);
  const aud = `${url.protocol}//${url.host}`;
  const header = Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({
    aud,
    exp: nowSeconds + vapidLifetimeSeconds,
    sub: keys.subject,
  })).toString("base64url");
  const signingInput = `${header}.${claims}`;

  const pub = Buffer.from(keys.publicKey, "base64url");
  const keyObj = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: pub.subarray(1, 33).toString("base64url"),
      y: pub.subarray(33, 65).toString("base64url"),
      d: pad32(Buffer.from(keys.privateKey, "base64url")).toString("base64url"),
    },
    format: "jwk",
  });
  const signature = sign("sha256", Buffer.from(signingInput, "utf8"), {
    key: keyObj,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `vapid t=${signingInput}.${signature}, k=${keys.publicKey}`;
}

/**
 * Encrypts a push message payload using RFC 8291 (aes128gcm content encoding).
 * Optional deterministic parameters are exposed for RFC 8291 test vector verification.
 */
export function encryptWebPushPayload(
  plaintext: Buffer | string,
  subscriptionKeys: { p256dh: string; auth: string },
  options?: { salt?: Buffer; ephemeralPrivateKey?: Buffer; recordSize?: number },
): Buffer {
  const payload = typeof plaintext === "string" ? Buffer.from(plaintext, "utf8") : plaintext;
  const uaPublic = Buffer.from(subscriptionKeys.p256dh, "base64url");
  const authSecret = Buffer.from(subscriptionKeys.auth, "base64url");
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error("Invalid subscription p256dh key.");
  if (authSecret.length !== 16) throw new Error("Invalid subscription auth secret.");

  const ecdh = createECDH("prime256v1");
  if (options?.ephemeralPrivateKey) {
    ecdh.setPrivateKey(options.ephemeralPrivateKey);
  } else {
    ecdh.generateKeys();
  }
  const asPublic = ecdh.getPublicKey(undefined, "uncompressed");
  const sharedSecret = ecdh.computeSecret(uaPublic);
  const salt = options?.salt ?? randomBytes(16);
  if (salt.length !== 16) throw new Error("Salt must be 16 bytes.");

  const keyInfo = Buffer.concat([webPushInfoPrefix, uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, cekInfo, 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, nonceInfo, 12));

  const record = Buffer.concat([payload, Buffer.from([0x02])]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([cipher.update(record), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(options?.recordSize ?? defaultRecordSize, 0);
  const header = Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic]);
  return Buffer.concat([header, encrypted, authTag]);
}

/** Decrypts an RFC 8291 aes128gcm payload (useful for round-trip verification in tests). */
export function decryptWebPushPayload(
  body: Buffer,
  uaPrivateKey: Buffer,
  authSecret: Buffer,
): Buffer {
  const salt = body.subarray(0, 16);
  const idLen = body[20]!;
  const asPublic = body.subarray(21, 21 + idLen);
  const ciphertextWithTag = body.subarray(21 + idLen);
  const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16);
  const authTag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16);

  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivateKey);
  const uaPublic = ecdh.getPublicKey(undefined, "uncompressed");
  const sharedSecret = ecdh.computeSecret(asPublic);

  const keyInfo = Buffer.concat([webPushInfoPrefix, uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, cekInfo, 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, nonceInfo, 12));

  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(authTag);
  const record = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  let end = record.length - 1;
  while (end >= 0 && record[end] === 0x00) end -= 1;
  if (end < 0 || record[end] !== 0x02) throw new Error("Invalid RFC 8291 padding delimiter.");
  return record.subarray(0, end);
}

function normalizeBase64Url(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) return;
  return trimmed.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function validatePushSubscription(
  input: unknown,
  options?: { allowLoopback?: boolean },
): PushSubscriptionRecord | undefined {
  if (!input || typeof input !== "object") return;
  const raw = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof raw.endpoint !== "string" || !raw.endpoint || raw.endpoint.length > maxEndpointLength) return;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(raw.endpoint);
  } catch {
    return;
  }
  const isHttps = parsedUrl.protocol === "https:";
  const isLoopback = Boolean(options?.allowLoopback)
    && parsedUrl.protocol === "http:"
    && (parsedUrl.hostname === "127.0.0.1" || parsedUrl.hostname === "localhost");
  if (!isHttps && !isLoopback) return;

  const rawP256dh = raw.keys?.p256dh;
  const rawAuth = raw.keys?.auth;
  if (typeof rawP256dh !== "string" || typeof rawAuth !== "string") return;
  const p256dh = normalizeBase64Url(rawP256dh);
  const auth = normalizeBase64Url(rawAuth);
  if (!p256dh || !auth) return;
  const pubBytes = Buffer.from(p256dh, "base64url");
  const authBytes = Buffer.from(auth, "base64url");
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04 || authBytes.length !== 16) return;
  return { endpoint: parsedUrl.toString(), keys: { p256dh, auth } };
}

/** Persists Web Push subscriptions and (when not set via env) VAPID keys in SQLite. */
export class PushStore {
  private readonly db: Database;
  readonly keys: VapidKeys;

  constructor(path: string, config: WebPushConfig) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path, { strict: true });
    this.db.run("PRAGMA busy_timeout = 5000");
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA synchronous = FULL");
    this.db.run(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint TEXT PRIMARY KEY NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    this.keys = this.resolveKeys(config);
  }

  private resolveKeys(config: WebPushConfig): VapidKeys {
    if (config.publicKey && config.privateKey) {
      return { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey };
    }
    const existingPub = this.db.query<{ value: string }, [string]>("SELECT value FROM app_meta WHERE key = ?").get("vapid_public_key")?.value;
    const existingPriv = this.db.query<{ value: string }, [string]>("SELECT value FROM app_meta WHERE key = ?").get("vapid_private_key")?.value;
    if (existingPub && existingPriv) {
      return { subject: config.subject, publicKey: existingPub, privateKey: existingPriv };
    }
    const generated = generateVapidKeys();
    this.db.transaction(() => {
      this.db.query("INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, ?)").run("vapid_public_key", generated.publicKey);
      this.db.query("INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, ?)").run("vapid_private_key", generated.privateKey);
    }).immediate();
    const publicKey = this.db.query<{ value: string }, [string]>("SELECT value FROM app_meta WHERE key = ?").get("vapid_public_key")!.value;
    const privateKey = this.db.query<{ value: string }, [string]>("SELECT value FROM app_meta WHERE key = ?").get("vapid_private_key")!.value;
    return { subject: config.subject, publicKey, privateKey };
  }

  save(subscription: PushSubscriptionRecord): void {
    this.db.query(`
      INSERT INTO push_subscriptions (endpoint, p256dh, auth)
      VALUES (?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth
    `).run(subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth);
  }

  remove(endpoint: string): boolean {
    const { changes } = this.db.query("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
    return changes > 0;
  }

  list(): PushSubscriptionRecord[] {
    return this.db.query<{ endpoint: string; p256dh: string; auth: string }, []>(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions ORDER BY rowid",
    ).all().map(({ endpoint, p256dh, auth }) => ({ endpoint, keys: { p256dh, auth } }));
  }

  count(): number {
    return this.db.query<{ count: number }, []>("SELECT count(*) AS count FROM push_subscriptions").get()!.count;
  }

  async sendOne(
    subscription: PushSubscriptionRecord,
    payload: PushNotificationPayload,
    send: Fetch = globalThis.fetch,
  ): Promise<"sent" | "gone"> {
    const body = encryptWebPushPayload(JSON.stringify(payload), subscription.keys);
    const response = await send(subscription.endpoint, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        TTL: "86400",
        Urgency: "high",
        Authorization: vapidAuthorizationHeader(subscription.endpoint, this.keys),
      },
      body: new Uint8Array(body),
    });
    void response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.status === 410) {
      this.remove(subscription.endpoint);
      return "gone";
    }
    if (!response.ok) {
      throw new Error(`Push service returned ${response.status}.`);
    }
    return "sent";
  }

  async sendAll(
    payload: PushNotificationPayload,
    send: Fetch = globalThis.fetch,
  ): Promise<{ delivered: number; removed: number; failed: number }> {
    const subscriptions = this.list();
    let delivered = 0;
    let removed = 0;
    let failed = 0;
    const results = await Promise.allSettled(
      subscriptions.map((sub) => this.sendOne(sub, payload, send)),
    );
    for (const result of results) {
      if (result.status === "fulfilled") {
        if (result.value === "sent") delivered += 1;
        else removed += 1;
      } else {
        failed += 1;
      }
    }
    return { delivered, removed, failed };
  }

  close(): void {
    this.db.close();
  }
}

export function createWebPushReachout(
  store: PushStore,
  send: Fetch = globalThis.fetch,
): Reachout {
  return async (count) => {
    const { delivered, failed } = await store.sendAll({
      title: "Julius Money",
      body: nudge(count),
      url: "/chat",
      tag: "julius-check-in",
    }, send);
    if (delivered === 0 && failed > 0) {
      throw new Error("Web Push delivery failed.");
    }
    return "sent";
  };
}

/** One lock-screen line. It names no payee and no amount. */
export async function pingCatchUp(store: PushStore, openCheckIns: number, send: Fetch = globalThis.fetch): Promise<boolean> {
  const { delivered } = await store.sendAll({
    title: "Julius Money",
    body: catchUpNudge(openCheckIns),
    url: "/catch-up",
    tag: "julius-check-in",
  }, send);
  return delivered > 0;
}
