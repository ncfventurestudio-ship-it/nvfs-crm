# Authentication & Session Security Audit

**Report ID:** `AUD-AUTH-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Login, logout, Google SSO, session token signing/validation, cookie security, rate limiting, password policy, and offline auth fallbacks  
**Final Status:** `FAIL` (Critical authentication & session defects found)

---

## Files Inspected
- `src/lib/session-manager.ts`
- `src/lib/session-token.ts`
- `src/lib/session-revocation.ts`
- `src/lib/auth.ts`
- `src/lib/rate-limiter.ts`
- `src/lib/offline-auth.ts`
- `src/lib/employee-directory.ts`
- `src/lib/password-resets-store.ts`
- `src/middleware.ts`
- `src/services/auth.service.ts`
- `src/app/api/auth/login/route.ts`
- `src/app/api/auth/logout/route.ts`
- `src/app/api/auth/google/route.ts`
- `src/app/api/auth/forgot-password/route.ts`
- `src/app/api/auth/me/route.ts`
- `src/app/api/auth/switch-company/route.ts`
- `src/app/login/page.tsx`

## Files Modified
- None during Stage 1 audit.

---

## Detailed Findings

### `AUTH-001` (Critical): Session Validation Falls Back to Client-Decoded Token & Legacy Stateless Tokens Accepted
- **Evidence:**
  - `src/lib/session-manager.ts:322-361`: `SessionManager.validateSession` sets `session = decodeOpaqueToken(rawToken)` *before* querying the database. If `isDbCircuitOpen()` is true, `getPrismaDb()` returns `null` (which always happens in Edge Runtime `src/middleware.ts:55` due to `NEXT_RUNTIME === "edge"`), or the DB query fails or returns no matching `Session` row, `validateSession` still returns the decoded `session`.
  - `src/lib/auth.ts:113-118` and `src/middleware.ts:59-64`: Non-`sess_` tokens still fall back to stateless `verifySessionToken(token)`.
- **Root Cause:** Dual-mode fallback intended for offline dev was left active on the primary validation path without checking `NODE_ENV` or DB row existence.
- **Impact:** Revoked sessions in the DB, sessions invalidated on other serverless instances, or tokens minted without a DB `Session` row can still be accepted; Edge middleware cannot check DB revocation.

### `AUTH-002` (Critical): Unverified Google Login Backdoor (`POST /api/auth/google`)
- **Evidence:**
  - `src/app/api/auth/google/route.ts:8-60`: Accepts `{ email, name, avatarUrl }` in JSON with zero Google ID token or OAuth code verification, calls `AuthService.loginWithGoogle()`, and sets a signed `nfvs_session` cookie via `createSessionToken()`.
  - `src/app/api/auth/google/route.ts:62-80`: `GET` redirects to Google OAuth without `state` and targets a missing `/api/auth/google/callback`.
  - `src/services/auth.service.ts:178-328`: `loginWithGoogle()` logs in any active account by email or auto-provisions new users/employees with `Math.random().toString(36)` password.
- **Root Cause:** Incomplete SSO endpoint left exposed without removing legacy direct-email login handler.

### `AUTH-003` (Critical): Hardcoded Fallback Secrets, Weak Cipher/RNG, Incomplete Cookie Clear, & 200ms Dev Timeout
- **Evidence:**
  - `src/lib/session-manager.ts:129,146`: `process.env.SESSION_SECRET || "nfvs-crm-cryptographic-session-signing-secret-key-32bytes-min!"` without production fail-closed check.
  - `src/lib/session-token.ts:14,225-232`: Allows short `SESSION_SECRET` (<32 chars) in production if non-empty, and keeps hardcoded `DEFAULT_DEV_SECRET`.
  - `src/lib/session-manager.ts:135-141,208-209`: Custom XOR encryption + truncated 128-bit SHA-256 signature; `generateRandomHex` falls back to `Math.random()`.
  - `src/app/api/auth/logout/route.ts:53-62`: Clears `nfvs_session` but leaves `nfvs_active_company` cookie intact.
  - `src/lib/auth.ts:187`, `src/services/auth.service.ts:63`, `src/lib/session-manager.ts:280,339`: When `ALLOW_OFFLINE_DEV_AUTH="true"` in `.env`, DB timeout drops to `200ms`, which fails against remote Hostinger MySQL (`~350–591ms` observed).
- **Root Cause:** Hardcoded secret strings and aggressive dev timeouts designed for offline mock mode.

### `AUTH-004` (High): Password Reset Enumeration, Cross-Org HR Notifications, Weak Temp Passwords
- **Evidence:**
  - `src/app/api/auth/forgot-password/route.ts:201-213`: Returns `requestNumber`, `employeeName`, `employeeNumber`, `companyName`, `companyCode`, `designatedHrEmail`, and masked `employeeEmail` when an account exists, vs generic text when missing (`lines 48-51`).
  - `src/app/api/auth/forgot-password/route.ts:130-138`: Queries `db.user.findMany` globally for `["SUPER_ADMIN", "ADMIN", "HR", "CEO"]` without filtering by `organizationId`.
  - `src/app/api/hr/password-resets/route.ts:186` & `src/app/app/hr/password-resets/page.tsx:105`: Generate temp passwords using `Math.random()`.
  - `src/app/api/auth/forgot-password/route.ts:66-95`: Persists requests to `src/data/password-resets.json`.

### `AUTH-005` (High): Production JSON Fallbacks & Process-Local Rate Limiting
- **Evidence:**
  - `src/lib/offline-auth.ts:584-777`: `getOfflinePersonaEmployee()` has no `NODE_ENV` guard and is called unconditionally in `profile/route.ts`, `employees/[id]/route.ts`, `employees/[id]/documents/route.ts`, `employee-onboarding.service.ts`, and `rbac.service.ts`.
  - `src/lib/rate-limiter.ts`: Uses process-local `Map`s (`loginIpBucket`, `loginIdentifierBucket`, `forgotPasswordBucket`) which do not persist across serverless functions; `forgot-password` combines IP+identifier in one key rather than independent limits; login trusts first `x-forwarded-for` IP unconditionally.

---

## Baseline Test Results
- **Command:** `npm test` (`scripts/verify-auth-security.ts`)
- **Result:** `PASS` (`20/20` existing mocked assertions pass).
- **Gaps / Failures:** Does not test `POST /api/auth/google` removal, `SessionManager` DB-backed validation failure modes, `SESSION_SECRET` enforcement in production, `forgot-password` PII leak on valid accounts, or distributed rate limiting.

## Remaining Risks
Until Stage 2–5 fixes are applied, any unauthenticated attacker can call `POST /api/auth/google` with a valid user's email to gain a session, enumerate valid employees via `POST /api/auth/forgot-password`, or bypass DB session revocation when DB/Edge checks are skipped.
