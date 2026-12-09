import { isSessionRevoked, revokeSession as revokeInMemorySession, revokeUserSessions as revokeInMemoryUserSessions } from "./session-revocation";
import {
  DbTarget,
  decodeOpaqueToken,
  encodeOpaqueToken,
  generateRandomHex,
  SessionData,
  sha256Hex,
  verifyEdgeSessionToken,
} from "./edge-session";

export type { SessionData };

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days absolute expiry
const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2 hours idle expiry
const CACHE_TTL_MS = 10 * 1000; // 10 seconds short-lived cache for rapid parallel RSC/API hits
const MAX_SESSION_CACHE_ENTRIES = 5000;

const sessionMemoryCache = new Map<string, { session: SessionData; cachedAt: number }>();

function cacheVerifiedSession(tokenHash: string, session: SessionData, now: number) {
  if (sessionMemoryCache.size >= MAX_SESSION_CACHE_ENTRIES) {
    const oldestKey = sessionMemoryCache.keys().next().value;
    if (oldestKey) sessionMemoryCache.delete(oldestKey);
  }
  sessionMemoryCache.set(tokenHash, { session, cachedAt: now });
}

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
    homeDb?: DbTarget;
    ipAddress?: string | null;
    userAgent?: string | null;
    customTtlMs?: number;
  }): Promise<string> {
    const now = Date.now();
    const expiresAt = now + (params.customTtlMs || SESSION_TTL_MS);
    const homeDb: DbTarget = params.homeDb === "naree" ? "naree" : "nfvs";
    const sessionId = sha256Hex(`${params.userId}:${now}:${generateRandomHex(8)}`).substring(0, 24);

    const rawToken = encodeOpaqueToken({
      sessionId,
      userId: params.userId,
      activeCompanyId: params.activeCompanyId || null,
      homeDb,
      createdAt: now,
      expiresAt,
    });
    const tokenHash = this.hashToken(rawToken);

    const sessionData: SessionData = {
      sessionId,
      userId: params.userId,
      activeCompanyId: params.activeCompanyId,
      homeDb,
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
      const { isDbCircuitOpen, runWithDbTarget } = await import("@/lib/db");
      if (!isDbCircuitOpen()) {
        const db = await getPrismaDb();
        if (db?.session) {
          const insertPromise = runWithDbTarget(homeDb, () =>
            db.session.create({
              data: {
                sessionTokenHash: tokenHash,
                userId: params.userId,
                activeCompanyId: params.activeCompanyId || null,
                ipAddress: params.ipAddress || null,
                userAgent: params.userAgent || null,
                expiresAt: new Date(expiresAt),
                lastActiveAt: new Date(now),
              },
            })
          );
          const dbTimeoutMs = process.env.NODE_ENV === "production" ? 15000 : 10000;
          await Promise.race([
            insertPromise,
            new Promise((_, reject) => setTimeout(() => reject(new Error("DB timeout")), dbTimeoutMs)),
          ]);
          persisted = true;
        }
      }
    } catch (err: unknown) {
      try {
        const { recordDbFailure } = await import("@/lib/db");
        recordDbFailure(err);
      } catch {}
    }

    if (!persisted && !isIsolatedDevAllowed) {
      const err = new Error("Unable to persist session in database") as Error & { code?: string };
      err.code = "DATABASE_UNAVAILABLE";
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
    return verifyEdgeSessionToken(rawToken);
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
      // 2. Query authoritative database session store (in the user's home DB)
      let dbQueried = false;
      let dbFailed = false;
      const homeDb: DbTarget = decoded.homeDb === "naree" ? "naree" : "nfvs";
      try {
        const { isDbCircuitOpen, runWithDbTarget } = await import("@/lib/db");
        if (!isDbCircuitOpen()) {
          const db = await getPrismaDb();
          if (db?.session) {
            dbQueried = true;
            const dbPromise = runWithDbTarget(homeDb, () =>
              db.session.findUnique({
                where: { sessionTokenHash: tokenHash },
              })
            );
            const dbTimeoutMs = process.env.NODE_ENV === "production" ? 15000 : 10000;
            const dbSession = await Promise.race([
              dbPromise,
              new Promise<never>((_, reject) => setTimeout(() => reject(new Error("DB timeout")), dbTimeoutMs)),
            ]);

            if (dbSession) {
              session = {
                sessionId: dbSession.id,
                userId: dbSession.userId,
                activeCompanyId: dbSession.activeCompanyId,
                homeDb,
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
      } catch (err: unknown) {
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
        const { runWithDbTarget } = await import("@/lib/db");
        const db = await getPrismaDb();
        if (db?.session) {
          const homeDb: DbTarget = session.homeDb === "naree" ? "naree" : "nfvs";
          await runWithDbTarget(homeDb, () =>
            db.session.update({
              where: { sessionTokenHash: tokenHash },
              data: { lastActiveAt: new Date(now) },
            })
          ).catch(() => {});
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
      const { runWithDbTarget } = await import("@/lib/db");
      const db = await getPrismaDb();
      if (db?.session) {
        const homeDb: DbTarget = decoded?.homeDb === "naree" ? "naree" : "nfvs";
        await runWithDbTarget(homeDb, () =>
          db.session.update({
            where: { sessionTokenHash: tokenHash },
            data: { revokedAt: new Date(now) },
          })
        ).catch(() => {});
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
    for (const entry of sessionMemoryCache.values()) {
      if (entry.session.userId === userId) {
        entry.session.revokedAt = now;
      }
    }

    try {
      const { isNareeMysqlConfigured, runWithDbTarget } = await import("@/lib/db");
      const db = await getPrismaDb();
      if (db?.session) {
        await runWithDbTarget("nfvs", () =>
          db.session.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: new Date(now) },
          })
        ).catch(() => {});
        if (isNareeMysqlConfigured()) {
          await runWithDbTarget("naree", () =>
            db.session.updateMany({
              where: { userId, revokedAt: null },
              data: { revokedAt: new Date(now) },
            })
          ).catch(() => {});
        }
      }
    } catch {}
  }

  /**
   * Updates the active company context on an existing server-managed session.
   */
  static async updateActiveCompany(rawToken: string | null | undefined, companyId: string): Promise<void> {
    if (!rawToken || !rawToken.startsWith("sess_")) return;
    const tokenHash = this.hashToken(rawToken);
    const decoded = decodeOpaqueToken(rawToken);
    const cached = sessionMemoryCache.get(tokenHash);
    if (cached) {
      cached.session.activeCompanyId = companyId;
    }
    try {
      const { runWithDbTarget } = await import("@/lib/db");
      const db = await getPrismaDb();
      if (db?.session) {
        const homeDb: DbTarget = decoded?.homeDb === "naree" ? "naree" : "nfvs";
        await runWithDbTarget(homeDb, () =>
          db.session.update({
            where: { sessionTokenHash: tokenHash },
            data: { activeCompanyId: companyId },
          })
        ).catch(() => {});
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

