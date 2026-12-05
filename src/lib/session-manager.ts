import { isSessionRevoked, revokeSession as revokeInMemorySession, revokeUserSessions as revokeInMemoryUserSessions } from "./session-revocation";
import { getSessionSecret } from "./session-token";

async function getPrismaDb() {
  if (typeof process !== "undefined" && process.env.NEXT_RUNTIME === "edge") {
    return null;
  }
  try {
    const { db, isDbCircuitOpen } = await import("@/lib/db");
    if (isDbCircuitOpen && isDbCircuitOpen()) {
      return null;
    }
    return db;
  } catch {
    return null;
  }
}

export interface SessionData {
  sessionId: string;
  userId: string;
  activeCompanyId?: string | null;
  createdAt: number;
  expiresAt: number;
  lastActiveAt: number;
  revokedAt?: number | null;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days absolute expiry
const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2 hours idle expiry
const CACHE_TTL_MS = 10 * 1000; // 10 seconds short-lived cache for rapid parallel RSC/API hits
const MAX_SESSION_CACHE_ENTRIES = 5000;

// Short-lived cache for DB-verified sessions
const sessionMemoryCache = new Map<string, { session: SessionData; cachedAt: number }>();

function cacheVerifiedSession(tokenHash: string, session: SessionData, now: number) {
  if (sessionMemoryCache.size >= MAX_SESSION_CACHE_ENTRIES) {
    const oldestKey = sessionMemoryCache.keys().next().value;
    if (oldestKey) sessionMemoryCache.delete(oldestKey);
  }
  sessionMemoryCache.set(tokenHash, { session, cachedAt: now });
}

// Pure JS SHA-256 for token hashing (zero Node-crypto dependency for Edge safety)
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256Hex(data: string): string {
  const bytes = new TextEncoder().encode(data);
  const bitLength = bytes.length * 8;
  const newByteLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const buffer = new Uint8Array(newByteLen);
  buffer.set(bytes);
  buffer[bytes.length] = 0x80;

  const view = new DataView(buffer.buffer);
  view.setUint32(newByteLen - 4, bitLength >>> 0, false);
  view.setUint32(newByteLen - 8, Math.floor(bitLength / 0x100000000), false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let i = 0; i < newByteLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = ((w[j - 15] >>> 7) | (w[j - 15] << 25)) ^ ((w[j - 15] >>> 18) | (w[j - 15] << 14)) ^ (w[j - 15] >>> 3);
      const s1 = ((w[j - 2] >>> 17) | (w[j - 2] << 15)) ^ ((w[j - 2] >>> 19) | (w[j - 2] << 13)) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = [h0, h1, h2, h3, h4, h5, h6, h7];
  return out.map(n => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64url");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(str: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(str, "base64url"));
  }
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) base64 += "=";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function encodeOpaqueToken(payload: {
  sessionId: string;
  userId: string;
  activeCompanyId?: string | null;
  createdAt: number;
  expiresAt: number;
}): string {
  const secret = getSessionSecret();
  const jsonStr = JSON.stringify(payload);
  const salt = generateRandomHex(16);
  const encKey = sha256Hex(`${secret}:${salt}`);
  const payloadBytes = new TextEncoder().encode(jsonStr);
  const cipherBytes = new Uint8Array(payloadBytes.length);
  for (let i = 0; i < payloadBytes.length; i++) {
    cipherBytes[i] = payloadBytes[i] ^ encKey.charCodeAt(i % encKey.length);
  }
  const payloadB64 = bytesToBase64Url(cipherBytes);
  const dataToSign = `sess_${salt}.${payloadB64}`;
  const sig = sha256Hex(`${secret}:${dataToSign}`).substring(0, 32);
  return `${dataToSign}.${sig}`;
}

function decodeOpaqueToken(rawToken: string): SessionData | null {
  if (!rawToken || !rawToken.startsWith("sess_")) return null;
  let secret: string;
  try {
    secret = getSessionSecret();
  } catch {
    return null;
  }

  let salt: string;
  let payloadB64: string;
  let sig: string;
  let dataToSign: string;

  if (rawToken.includes(".")) {
    const afterPrefix = rawToken.slice(5); // strip "sess_"
    const dotParts = afterPrefix.split(".");
    if (dotParts.length !== 3) return null;
    [salt, payloadB64, sig] = dotParts;
    dataToSign = `sess_${salt}.${payloadB64}`;
  } else {
    return null;
  }

  if (!salt || !payloadB64 || !sig) return null;

  const expectedSig = sha256Hex(`${secret}:${dataToSign}`).substring(0, 32);
  if (!timingSafeEqual(sig, expectedSig)) return null;

  try {
    const encKey = sha256Hex(`${secret}:${salt}`);
    const cipherBytes = base64UrlToBytes(payloadB64);
    const payloadBytes = new Uint8Array(cipherBytes.length);
    for (let i = 0; i < cipherBytes.length; i++) {
      payloadBytes[i] = cipherBytes[i] ^ encKey.charCodeAt(i % encKey.length);
    }
    const jsonStr = new TextDecoder().decode(payloadBytes);
    const data = JSON.parse(jsonStr);
    if (!data.sessionId || !data.userId || !data.createdAt || !data.expiresAt) {
      return null;
    }
    return {
      sessionId: data.sessionId,
      userId: data.userId,
      activeCompanyId: data.activeCompanyId || null,
      createdAt: data.createdAt,
      expiresAt: data.expiresAt,
      lastActiveAt: data.createdAt,
      revokedAt: null,
    };
  } catch {
    return null;
  }
}

function generateRandomHex(byteCount = 16): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error("[SECURITY CRITICAL] Cryptographically secure RNG (crypto.getRandomValues) is unavailable.");
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export class SessionManager {
  /**
   * Hashes an opaque session token with SHA-256 before database lookup or persistence.
   */
  static hashToken(rawToken: string): string {
    return sha256Hex(rawToken);
  }

  /**
   * Creates a cryptographically random, server-managed opaque session.
   * Stores the SHA-256 hash in the database and returns the raw opaque token.
   */
  static async createSession(params: {
    userId: string;
    activeCompanyId?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    customTtlMs?: number;
  }): Promise<string> {
    const now = Date.now();
    const expiresAt = now + (params.customTtlMs || SESSION_TTL_MS);
    const sessionId = sha256Hex(`${params.userId}:${now}:${generateRandomHex(8)}`).substring(0, 24);

    const rawToken = encodeOpaqueToken({
      sessionId,
      userId: params.userId,
      activeCompanyId: params.activeCompanyId || null,
      createdAt: now,
      expiresAt,
    });
    const tokenHash = this.hashToken(rawToken);

    const sessionData: SessionData = {
      sessionId,
      userId: params.userId,
      activeCompanyId: params.activeCompanyId,
      createdAt: now,
      expiresAt,
      lastActiveAt: now,
      revokedAt: null,
    };

    // Persist to authoritative database session store
    const isIsolatedDevAllowed =
      process.env.NODE_ENV === "development" &&
      process.env.ALLOW_OFFLINE_DEV_AUTH === "true";

    let persisted = false;
    try {
      const { isDbCircuitOpen, recordDbFailure } = await import("@/lib/db");
      if (!isDbCircuitOpen()) {
        const db = await getPrismaDb();
        if (db && (db as any).session) {
          const insertPromise = (db as any).session.create({
            data: {
              sessionTokenHash: tokenHash,
              userId: params.userId,
              activeCompanyId: params.activeCompanyId || null,
              ipAddress: params.ipAddress || null,
              userAgent: params.userAgent || null,
              expiresAt: new Date(expiresAt),
              lastActiveAt: new Date(now),
            },
          });
          const dbTimeoutMs = process.env.NODE_ENV === "production" ? 15000 : 10000;
          await Promise.race([
            insertPromise,
            new Promise((_, reject) => setTimeout(() => reject(new Error("DB timeout")), dbTimeoutMs)),
          ]);
          persisted = true;
        }
      }
    } catch (err: any) {
      try {
        const { recordDbFailure } = await import("@/lib/db");
        recordDbFailure(err);
      } catch {}
    }

    if (!persisted && !isIsolatedDevAllowed) {
      const err = new Error("Unable to persist session in database");
      (err as any).code = "DATABASE_UNAVAILABLE";
      throw err;
    }

    cacheVerifiedSession(tokenHash, sessionData, now);
    return rawToken;
  }

  /**
   * Edge-safe cryptographic format/signature verification for Middleware pre-screening.
   * Authoritative DB lookup always occurs in Node.js routes and Server Components.
   */
  static verifyEdgeToken(rawToken: string | null | undefined): SessionData | null {
    if (!rawToken || typeof rawToken !== "string" || !rawToken.startsWith("sess_")) {
      return null;
    }
    const decoded = decodeOpaqueToken(rawToken);
    if (!decoded) return null;
    const now = Date.now();
    if (now > decoded.expiresAt) return null;
    if (isSessionRevoked(decoded.sessionId, decoded.userId, decoded.createdAt)) return null;
    return decoded;
  }

  /**
   * Validates a raw opaque session token against the authoritative database and revocation registry.
   * Enforces:
   * 1. Cryptographic token format & HMAC signature check.
   * 2. Authoritative database session lookup (never accepts unbacked client tokens in prod/test).
   * 3. Revocation status check.
   * 4. Absolute expiration check (7 days).
   * 5. Idle expiration check (2 hours inactivity).
   */
  static async validateSession(rawToken: string | null | undefined): Promise<SessionData | null> {
    if (!rawToken || typeof rawToken !== "string" || !rawToken.startsWith("sess_")) {
      return null;
    }

    const decoded = decodeOpaqueToken(rawToken);
    if (!decoded) {
      return null;
    }

    if (typeof process !== "undefined" && process.env.NEXT_RUNTIME === "edge") {
      return this.verifyEdgeToken(rawToken);
    }

    const tokenHash = this.hashToken(rawToken);
    const now = Date.now();
    const isIsolatedDevAllowed =
      process.env.NODE_ENV === "development" &&
      process.env.ALLOW_OFFLINE_DEV_AUTH === "true";

    // 1. Check short-lived cache (only holds DB-verified sessions)
    const cached = sessionMemoryCache.get(tokenHash);
    let session: SessionData | null = null;

    if (cached && now - cached.cachedAt < CACHE_TTL_MS) {
      session = cached.session;
    } else {
      // 2. Query authoritative database session store
      let dbQueried = false;
      let dbFailed = false;
      try {
        const { isDbCircuitOpen, recordDbFailure } = await import("@/lib/db");
        if (!isDbCircuitOpen()) {
          const db = await getPrismaDb();
          if (db && (db as any).session) {
            dbQueried = true;
            const dbPromise = (db as any).session.findUnique({
              where: { sessionTokenHash: tokenHash },
            });
            const dbTimeoutMs = process.env.NODE_ENV === "production" ? 15000 : 10000;
            const dbSession = await Promise.race([
              dbPromise,
              new Promise((_, reject) => setTimeout(() => reject(new Error("DB timeout")), dbTimeoutMs)),
            ]);

            if (dbSession) {
              session = {
                sessionId: dbSession.id,
                userId: dbSession.userId,
                activeCompanyId: dbSession.activeCompanyId,
                createdAt: new Date(dbSession.createdAt).getTime(),
                expiresAt: new Date(dbSession.expiresAt).getTime(),
                lastActiveAt: new Date(dbSession.lastActiveAt).getTime(),
                revokedAt: dbSession.revokedAt ? new Date(dbSession.revokedAt).getTime() : null,
              };
              cacheVerifiedSession(tokenHash, session, now);
            } else {
              // Session not found in authoritative DB -> strictly reject
              sessionMemoryCache.delete(tokenHash);
              return null;
            }
          }
        } else {
          dbFailed = true;
        }
      } catch (err: any) {
        dbFailed = true;
        try {
          const { recordDbFailure } = await import("@/lib/db");
          recordDbFailure(err);
        } catch {}
      }

      if (!session && (!dbQueried || dbFailed) && isIsolatedDevAllowed) {
        session = decoded;
        cacheVerifiedSession(tokenHash, session, now);
      }
    }

    if (!session) {
      return null;
    }

    // Check revocation (also check decoded.sessionId in case in-memory revocation used it)
    if (session.revokedAt !== null) {
      return null;
    }
    if (
      isSessionRevoked(session.sessionId, session.userId, session.createdAt) ||
      isSessionRevoked(decoded.sessionId, decoded.userId, decoded.createdAt)
    ) {
      return null;
    }

    // Check absolute expiry
    if (now > session.expiresAt) {
      return null;
    }

    // Check idle expiry (inactivity timeout)
    if (now - session.lastActiveAt > IDLE_TIMEOUT_MS) {
      await this.revokeSession(rawToken);
      return null;
    }

    // Refresh lastActiveAt (debounced to avoid excessive DB writes)
    if (now - session.lastActiveAt > 5 * 60 * 1000) {
      session.lastActiveAt = now;
      try {
        const db = await getPrismaDb();
        if (db && (db as any).session) {
          await (db as any).session.update({
            where: { sessionTokenHash: tokenHash },
            data: { lastActiveAt: new Date(now) },
          }).catch(() => {});
        }
      } catch {}
    }

    return session;
  }

  /**
   * Revokes an active session on logout.
   */
  static async revokeSession(rawToken: string): Promise<void> {
    if (!rawToken || !rawToken.startsWith("sess_")) return;
    const tokenHash = this.hashToken(rawToken);
    const now = Date.now();

    const decoded = decodeOpaqueToken(rawToken);
    const cached = sessionMemoryCache.get(tokenHash);
    const sessionId = cached?.session?.sessionId || decoded?.sessionId || tokenHash.substring(0, 24);
    const expiresAt = cached?.session?.expiresAt || decoded?.expiresAt || (now + SESSION_TTL_MS);

    if (cached) {
      cached.session.revokedAt = now;
    }
    revokeInMemorySession(sessionId, expiresAt);

    try {
      const db = await getPrismaDb();
      if (db && (db as any).session) {
        await (db as any).session.update({
          where: { sessionTokenHash: tokenHash },
          data: { revokedAt: new Date(now) },
        }).catch(() => {});
      }
    } catch {}
  }

  /**
   * Revokes all active sessions for a user (on password reset or account deactivation).
   */
  static async revokeAllUserSessions(userId: string): Promise<void> {
    const now = Date.now();
    revokeInMemoryUserSessions(userId);

    // Evict user sessions from cache
    for (const [hash, entry] of sessionMemoryCache.entries()) {
      if (entry.session.userId === userId) {
        entry.session.revokedAt = now;
      }
    }

    try {
      const db = await getPrismaDb();
      if (db && (db as any).session) {
        await (db as any).session.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date(now) },
        }).catch(() => {});
      }
    } catch {}
  }

  /**
   * Updates the active company context on an existing server-managed session.
   */
  static async updateActiveCompany(rawToken: string | null | undefined, companyId: string): Promise<void> {
    if (!rawToken || !rawToken.startsWith("sess_")) return;
    const tokenHash = this.hashToken(rawToken);
    const cached = sessionMemoryCache.get(tokenHash);
    if (cached) {
      cached.session.activeCompanyId = companyId;
    }
    try {
      const db = await getPrismaDb();
      if (db && (db as any).session) {
        await (db as any).session.update({
          where: { sessionTokenHash: tokenHash },
          data: { activeCompanyId: companyId },
        }).catch(() => {});
      }
    } catch {}
  }

  /**
   * Clear session cache (test utility)
   */
  static clearMemoryCache(): void {
    sessionMemoryCache.clear();
  }
}

