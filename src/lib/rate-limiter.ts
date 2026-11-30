/**
 * Enterprise Rate Limiter and Account Protection Service
 *
 * Implements sliding-window in-memory throttling for sensitive authentication
 * and password recovery endpoints to protect against brute-force attacks,
 * credential stuffing, and request flooding.
 *
 * Security Policies:
 * - IP-based limiting: Throttles aggressive bursts from single IP.
 * - Identifier-based limiting: Throttles consecutive failures for an account.
 * - Temporary Lockout: Maximum 15 minutes throttling window (NEVER permanent).
 * - Automatic Expiration: Garbage-collects stale rate-limit windows.
 */

interface RateLimitEntry {
  count: number;
  firstAttemptAt: number;
  lastAttemptAt: number;
  blockedUntil?: number;
}

// Separate buckets for isolated concern management
const loginIpBucket = new Map<string, RateLimitEntry>();
const loginIdentifierBucket = new Map<string, RateLimitEntry>();
const forgotPasswordBucket = new Map<string, RateLimitEntry>();

// Configuration constants
const LOGIN_MAX_FAILED_PER_IDENTIFIER = 5;
const LOGIN_IDENTIFIER_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes temporary lockout

const LOGIN_MAX_PER_IP = 20; // 20 requests per minute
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

export interface RateLimitResult {
  limited: boolean;
  retryAfterSeconds?: number;
  remainingAttempts?: number;
}

export class RateLimiter {
  /**
   * Check if a login attempt should be throttled (evaluates both IP and email).
   */
  static checkLoginRateLimit(ip: string, email: string): RateLimitResult {
    const now = Date.now();
    cleanExpiredEntries(loginIpBucket, LOGIN_IP_WINDOW_MS);
    cleanExpiredEntries(loginIdentifierBucket, LOGIN_IDENTIFIER_WINDOW_MS);

    // 1. Check IP bucket
    const ipKey = ip || "unknown_ip";
    const ipEntry = loginIpBucket.get(ipKey);
    if (ipEntry?.blockedUntil && ipEntry.blockedUntil > now) {
      const retryAfter = Math.ceil((ipEntry.blockedUntil - now) / 1000);
      return { limited: true, retryAfterSeconds: retryAfter };
    }

    // 2. Check Identifier (Email) bucket
    const emailKey = email.trim().toLowerCase();
    const emailEntry = loginIdentifierBucket.get(emailKey);
    if (emailEntry?.blockedUntil && emailEntry.blockedUntil > now) {
      const retryAfter = Math.ceil((emailEntry.blockedUntil - now) / 1000);
      return { limited: true, retryAfterSeconds: retryAfter };
    }

    const remaining = emailEntry
      ? Math.max(0, LOGIN_MAX_FAILED_PER_IDENTIFIER - emailEntry.count)
      : LOGIN_MAX_FAILED_PER_IDENTIFIER;

    return { limited: false, remainingAttempts: remaining };
  }

  /**
   * Record a failed login attempt for both the client IP and targeted email.
   */
  static recordFailedLogin(ip: string, email: string): void {
    const now = Date.now();
    const ipKey = ip || "unknown_ip";
    const emailKey = email.trim().toLowerCase();

    // 1. Track IP failures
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

    // 2. Track Identifier failures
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

  /**
   * Clear failed login history upon successful authentication.
   */
  static recordSuccessfulLogin(email: string): void {
    const emailKey = email.trim().toLowerCase();
    loginIdentifierBucket.delete(emailKey);
  }

  /**
   * Check and record password reset request rate limiting.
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
   * Utility for testing: reset all rate limit buckets.
   */
  static resetAll(): void {
    loginIpBucket.clear();
    loginIdentifierBucket.clear();
    forgotPasswordBucket.clear();
  }
}

