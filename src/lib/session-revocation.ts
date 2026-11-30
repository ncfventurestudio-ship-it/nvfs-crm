/**
 * Session Revocation Registry
 *
 * Tracks explicitly revoked session IDs (e.g. on logout) and revoked user IDs
 * (e.g. when an administrator disables an account).
 *
 * Ensures revoked sessions cannot be used even if their cryptographic signature
 * is technically valid and expiration has not yet passed.
 */

// In-memory revocation registry with expiration tracking
const revokedSessions = new Map<string, number>(); // sessionId -> expiresAt
const revokedUsers = new Map<string, number>(); // userId -> revocationTimestamp (ms)

/**
 * Revoke an individual session ID (e.g. on logout)
 */
export function revokeSession(sessionId: string, expiresAt?: number): void {
  if (!sessionId) return;
  // Retain revocation until token expiration (default 7 days if omitted)
  const expiry = expiresAt || Date.now() + 7 * 24 * 60 * 60 * 1000;
  revokedSessions.set(sessionId, expiry);
}

/**
 * Revoke all sessions for a specific user (e.g. when account is disabled or password changed)
 */
export function revokeUserSessions(userId: string): void {
  if (!userId) return;
  revokedUsers.set(userId, Date.now());
}

/**
 * Check if a session or user is revoked
 */
export function isSessionRevoked(
  sessionId: string,
  userId: string,
  tokenIssuedAt?: number
): boolean {
  const now = Date.now();

  // 1. Check if specific sessionId is revoked
  if (sessionId && revokedSessions.has(sessionId)) {
    const expiresAt = revokedSessions.get(sessionId)!;
    if (expiresAt > now) {
      return true; // Still within revocation window
    } else {
      revokedSessions.delete(sessionId); // Clean up expired entry
    }
  }

  // 2. Check if user-wide revocation occurred after this token was issued
  if (userId && revokedUsers.has(userId)) {
    const userRevokedAt = revokedUsers.get(userId)!;
    if (!tokenIssuedAt || tokenIssuedAt <= userRevokedAt) {
      return true; // Token was issued before or at time of user revocation
    }
  }

  return false;
}

/**
 * Periodic cleanup of expired session revocations to prevent memory growth
 */
export function pruneExpiredRevocations(): void {
  const now = Date.now();
  for (const [sessionId, expiresAt] of revokedSessions.entries()) {
    if (expiresAt <= now) {
      revokedSessions.delete(sessionId);
    }
  }
}

/**
 * Reset revocation registry (useful for test isolation)
 */
export function clearRevocationRegistry(): void {
  revokedSessions.clear();
  revokedUsers.clear();
}

