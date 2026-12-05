import crypto from "crypto";
import { db } from "@/lib/db";

/**
 * Enterprise Rate Limiter and Account Protection Service
 *
 * Implements independent IP-based and account/identifier-based throttling
 * backed persistently in MySQL (`RateLimitBucket`) for multi-instance / serverless
 * deployments, with an automatic in-memory fallback for unit tests or offline recovery.
 *
 * Security Policies:
 * - IP-based limiting: Throttles aggressive bursts from a single IP.
 * - Identifier-based limiting: Throttles consecutive failures for an account.
 * - Temporary Lockout: Maximum 15 minutes throttling window (NEVER permanent).
 */

interface RateLimitEntry {
  count: number;
  firstAttemptAt: number;
  lastAttemptAt: number;
  blockedUntil?: number;
}

// In-memory buckets (used by synchronous unit-test API and transient DB-outage fallback)
const loginIpBucket = new Map<string, RateLimitEntry>();
const loginIdentifierBucket = new Map<string, RateLimitEntry>();
const forgotPasswordBucket = new Map<string, RateLimitEntry>();

// Configuration constants
const LOGIN_MAX_FAILED_PER_IDENTIFIER = 5;
const LOGIN_IDENTIFIER_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes temporary lockout

const LOGIN_MAX_PER_IP = 20; // 20 failed attempts per minute per IP
const LOGIN_IP_WINDOW_MS = 60 * 1000; // 1 minute

const FORGOT_PASSWORD_MAX_PER_IP = 5; // 5 per 15 minutes
const FORGOT_PASSWORD_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

function cleanExpiredEntries(bucket: Map<string, RateLimitEntry>, windowMs: number) {
  const now = Date.now();
  for (const [key, entry] of bucket.entries()) {
    if (entry.blockedUntil && entry.blockedUntil > now) continue;
    if (now - entry.lastAttemptAt > windowMs) {
      bucket.delete(key);
    }
  }
}

function makeBucketKey(prefix: string, rawValue: string): string {
  const normalized = (rawValue || "unknown").trim().toLowerCase();
  const digest = crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 48);
  return `${prefix}:${digest}`;
}

export interface RateLimitResult {
  limited: boolean;
  retryAfterSeconds?: number;
  remainingAttempts?: number;
}

export class RateLimiter {
  /**
   * Extract client IP safely from edge-verified proxy headers before X-Forwarded-For.
   */
  static extractClientIp(headers: Pick<Headers, "get">): string {
    const trustedCandidates = [
      headers.get("x-nf-client-connection-ip"),
      headers.get("cf-connecting-ip"),
      headers.get("x-real-ip"),
      headers.get("x-forwarded-for")?.split(",")[0],
    ];
    for (const candidate of trustedCandidates) {
      const cleaned = candidate?.trim();
      if (cleaned && /^[a-fA-F0-9.:-]+$/.test(cleaned)) {
        return cleaned.slice(0, 64);
      }
    }
    return "127.0.0.1";
  }

  /**
   * Synchronous check for login throttling (in-memory).
   */
  static checkLoginRateLimit(ip: string, email: string): RateLimitResult {
    const now = Date.now();
    cleanExpiredEntries(loginIpBucket, LOGIN_IP_WINDOW_MS);
    cleanExpiredEntries(loginIdentifierBucket, LOGIN_IDENTIFIER_WINDOW_MS);

    const ipKey = ip || "unknown_ip";
    const ipEntry = loginIpBucket.get(ipKey);
    if (ipEntry?.blockedUntil && ipEntry.blockedUntil > now) {
      return { limited: true, retryAfterSeconds: Math.ceil((ipEntry.blockedUntil - now) / 1000) };
    }

    const emailKey = email.trim().toLowerCase();
    const emailEntry = loginIdentifierBucket.get(emailKey);
    if (emailEntry?.blockedUntil && emailEntry.blockedUntil > now) {
      return { limited: true, retryAfterSeconds: Math.ceil((emailEntry.blockedUntil - now) / 1000) };
    }

    const remaining = emailEntry
      ? Math.max(0, LOGIN_MAX_FAILED_PER_IDENTIFIER - emailEntry.count)
      : LOGIN_MAX_FAILED_PER_IDENTIFIER;

    return { limited: false, remainingAttempts: remaining };
  }

  /**
   * Distributed DB-backed check for login throttling (independent IP & account buckets).
   */
  static async checkLoginRateLimitAsync(ip: string, email: string): Promise<RateLimitResult> {
    const memCheck = this.checkLoginRateLimit(ip, email);
    if (memCheck.limited) return memCheck;

    try {
      const now = new Date();
      const ipKey = makeBucketKey("login_ip", ip || "unknown_ip");
      const acctKey = makeBucketKey("login_acct", email);

      const buckets = await db.rateLimitBucket.findMany({
        where: { key: { in: [ipKey, acctKey] } },
      });

      const ipRow = buckets.find((b) => b.key === ipKey);
      const acctRow = buckets.find((b) => b.key === acctKey);

      if (ipRow?.blockedUntil && ipRow.blockedUntil > now) {
        return {
          limited: true,
          retryAfterSeconds: Math.max(1, Math.ceil((ipRow.blockedUntil.getTime() - now.getTime()) / 1000)),
        };
      }
      if (acctRow?.blockedUntil && acctRow.blockedUntil > now) {
        return {
          limited: true,
          retryAfterSeconds: Math.max(1, Math.ceil((acctRow.blockedUntil.getTime() - now.getTime()) / 1000)),
        };
      }

      const activeAcctCount =
        acctRow && now.getTime() - acctRow.windowStart.getTime() <= LOGIN_IDENTIFIER_WINDOW_MS
          ? acctRow.count
          : 0;

      return {
        limited: false,
        remainingAttempts: Math.max(0, LOGIN_MAX_FAILED_PER_IDENTIFIER - activeAcctCount),
      };
    } catch {
      return memCheck;
    }
  }

  /**
   * Synchronous failed login recording (in-memory).
   */
  static recordFailedLogin(ip: string, email: string): void {
    const now = Date.now();
    const ipKey = ip || "unknown_ip";
    const emailKey = email.trim().toLowerCase();

    let ipEntry = loginIpBucket.get(ipKey);
    if (!ipEntry || now - ipEntry.firstAttemptAt > LOGIN_IP_WINDOW_MS) {
      ipEntry = { count: 1, firstAttemptAt: now, lastAttemptAt: now };
    } else {
      ipEntry.count += 1;
      ipEntry.lastAttemptAt = now;
      if (ipEntry.count > LOGIN_MAX_PER_IP) {
        ipEntry.blockedUntil = now + LOGIN_IP_WINDOW_MS;
      }
    }
    loginIpBucket.set(ipKey, ipEntry);

    let emailEntry = loginIdentifierBucket.get(emailKey);
    if (!emailEntry || now - emailEntry.firstAttemptAt > LOGIN_IDENTIFIER_WINDOW_MS) {
      emailEntry = { count: 1, firstAttemptAt: now, lastAttemptAt: now };
    } else {
      emailEntry.count += 1;
      emailEntry.lastAttemptAt = now;
      if (emailEntry.count >= LOGIN_MAX_FAILED_PER_IDENTIFIER) {
        emailEntry.blockedUntil = now + LOGIN_LOCKOUT_MS;
      }
    }
    loginIdentifierBucket.set(emailKey, emailEntry);
  }

  private static async bumpBucket(
    key: string,
    windowMs: number,
    lockoutAtOrAbove: number,
    lockoutDurationMs: number,
    strictlyGreater = false
  ): Promise<Date | null> {
    const now = new Date();
    const nowMs = now.getTime();
    const existing = await db.rateLimitBucket.findUnique({ where: { key } });

    if (existing?.blockedUntil && existing.blockedUntil > now) {
      return existing.blockedUntil;
    }

    const windowExpired = !existing || nowMs - existing.windowStart.getTime() > windowMs;
    const nextCount = windowExpired ? 1 : existing.count + 1;
    const nextWindowStart = windowExpired ? now : existing.windowStart;
    const shouldBlock = strictlyGreater
      ? nextCount > lockoutAtOrAbove
      : nextCount >= lockoutAtOrAbove;
    const nextBlockedUntil = shouldBlock ? new Date(nowMs + lockoutDurationMs) : null;

    await db.rateLimitBucket.upsert({
      where: { key },
      create: {
        key,
        count: 1,
        windowStart: now,
        lastAttempt: now,
        blockedUntil: null,
      },
      update: {
        count: nextCount,
        windowStart: nextWindowStart,
        lastAttempt: now,
        blockedUntil: nextBlockedUntil,
      },
    });

    return nextBlockedUntil;
  }

  /**
   * Distributed DB-backed failed login recording.
   */
  static async recordFailedLoginAsync(ip: string, email: string): Promise<void> {
    this.recordFailedLogin(ip, email);
    try {
      await Promise.all([
        this.bumpBucket(
          makeBucketKey("login_ip", ip || "unknown_ip"),
          LOGIN_IP_WINDOW_MS,
          LOGIN_MAX_PER_IP,
          LOGIN_IP_WINDOW_MS,
          true
        ),
        this.bumpBucket(
          makeBucketKey("login_acct", email),
          LOGIN_IDENTIFIER_WINDOW_MS,
          LOGIN_MAX_FAILED_PER_IDENTIFIER,
          LOGIN_LOCKOUT_MS,
          false
        ),
      ]);
    } catch {
      // Fall back silently to in-memory tracking already updated above
    }
  }

  /**
   * Clear failed login history upon successful authentication (sync).
   */
  static recordSuccessfulLogin(email: string): void {
    const emailKey = email.trim().toLowerCase();
    loginIdentifierBucket.delete(emailKey);
  }

  /**
   * Clear failed login history in both DB and memory upon successful authentication.
   */
  static async recordSuccessfulLoginAsync(email: string): Promise<void> {
    this.recordSuccessfulLogin(email);
    try {
      await db.rateLimitBucket.deleteMany({
        where: { key: makeBucketKey("login_acct", email) },
      });
    } catch {
      // Non-fatal cleanup
    }
  }

  /**
   * Synchronous check and record password reset request rate limiting.
   */
  static checkPasswordResetLimit(ip: string, identifier: string): RateLimitResult {
    const now = Date.now();
    cleanExpiredEntries(forgotPasswordBucket, FORGOT_PASSWORD_WINDOW_MS);

    const key = `${ip || "ip"}:${identifier.trim().toLowerCase()}`;
    let entry = forgotPasswordBucket.get(key);

    if (entry?.blockedUntil && entry.blockedUntil > now) {
      return { limited: true, retryAfterSeconds: Math.ceil((entry.blockedUntil - now) / 1000) };
    }

    if (!entry || now - entry.firstAttemptAt > FORGOT_PASSWORD_WINDOW_MS) {
      entry = { count: 1, firstAttemptAt: now, lastAttemptAt: now };
    } else {
      entry.count += 1;
      entry.lastAttemptAt = now;
      if (entry.count > FORGOT_PASSWORD_MAX_PER_IP) {
        entry.blockedUntil = now + FORGOT_PASSWORD_WINDOW_MS;
        forgotPasswordBucket.set(key, entry);
        return { limited: true, retryAfterSeconds: Math.ceil(FORGOT_PASSWORD_WINDOW_MS / 1000) };
      }
    }

    forgotPasswordBucket.set(key, entry);
    return { limited: false };
  }

  /**
   * Distributed DB-backed password reset / public onboarding rate limit
   * using independent IP and identifier buckets.
   */
  static async checkPasswordResetLimitAsync(ip: string, identifier: string): Promise<RateLimitResult> {
    const memCheck = this.checkPasswordResetLimit(ip, identifier);
    if (memCheck.limited) return memCheck;

    try {
      const now = Date.now();
      const [ipBlockedUntil, idBlockedUntil] = await Promise.all([
        this.bumpBucket(
          makeBucketKey("pwr_ip", ip || "unknown_ip"),
          FORGOT_PASSWORD_WINDOW_MS,
          FORGOT_PASSWORD_MAX_PER_IP,
          FORGOT_PASSWORD_WINDOW_MS,
          true
        ),
        this.bumpBucket(
          makeBucketKey("pwr_id", identifier),
          FORGOT_PASSWORD_WINDOW_MS,
          FORGOT_PASSWORD_MAX_PER_IP,
          FORGOT_PASSWORD_WINDOW_MS,
          true
        ),
      ]);

      const blockedUntil = ipBlockedUntil && idBlockedUntil
        ? (ipBlockedUntil > idBlockedUntil ? ipBlockedUntil : idBlockedUntil)
        : (ipBlockedUntil || idBlockedUntil);

      if (blockedUntil && blockedUntil.getTime() > now) {
        return {
          limited: true,
          retryAfterSeconds: Math.max(1, Math.ceil((blockedUntil.getTime() - now) / 1000)),
        };
      }
      return { limited: false };
    } catch {
      return memCheck;
    }
  }

  /**
   * Utility for testing: reset in-memory rate limit buckets.
   */
  static resetAll(): void {
    loginIpBucket.clear();
    loginIdentifierBucket.clear();
    forgotPasswordBucket.clear();
  }
}
