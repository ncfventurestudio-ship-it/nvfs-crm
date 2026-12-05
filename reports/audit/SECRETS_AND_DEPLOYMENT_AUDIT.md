# Secrets, Credentials & Deployment Security Audit

**Report ID:** `AUD-SEC-002`  
**Execution Date:** `2026-12-05`  
**Scope:** `.env*`, `netlify.toml`, `next.config.ts`, `src/**`, `prisma/**`, `scripts/**`, `src/data/*.json`  
**Final Status:** `FAIL` (Hardcoded fallback secrets, disabled Netlify secret scanning, exposed seed/script passwords, and unguarded destructive scripts)

*(Per audit rules, raw secret and password values are redacted; only locations and risk classifications are recorded.)*

---

## Files Inspected
- `.env`, `.env.example`, `.gitignore`, `netlify.toml`, `next.config.ts`
- `src/lib/session-manager.ts`, `src/lib/session-token.ts`, `src/lib/auth.ts`, `src/lib/offline-auth.ts`, `src/lib/employee-store.ts`, `src/services/email.service.ts`
- `src/data/*.json`
- `prisma/seed.ts`, `scripts/*.mjs`, `scripts/*.ts`, `scripts/*.cjs`

## Files Modified
- None during Stage 1 audit.

---

## Findings (`SEC-001`)

### 1. Deployment & Secret-Scanning Configuration
- **`netlify.toml:5`:** `SECRETS_SCAN_ENABLED = "false"` disables Netlify's automated secrets scanner across builds.
- **`.env.example:4`:** Contains a non-placeholder `SESSION_SECRET` literal value instead of a blank or placeholder string.
- **`.env` (verified untracked via `.gitignore:34`):** Contains active `DATABASE_URL` (Hostinger MySQL), `SESSION_SECRET`, `SMTP_USER`/`SMTP_PASS`, and `ALLOW_OFFLINE_DEV_AUTH="true"`.

### 2. Hardcoded Secrets & Weak Credential Handling in Application Code
- `src/lib/session-manager.ts:129,146`: Hardcoded fallback signing secret string used even when `NODE_ENV === "production"` if `SESSION_SECRET` is missing.
- `src/lib/session-token.ts:14,232`: Hardcoded dev fallback secret string.
- `src/app/api/hr/password-resets/route.ts:186` & `src/app/app/hr/password-resets/page.tsx:105`: Weak `Math.random()` 4-digit temporary password generation.
- `src/services/email.service.ts:340-347`: Logs temporary password in plaintext to stdout when SMTP is disabled; `line 684` contains a hardcoded fallback Gmail recipient address for `.internal` HR routing.
- `next.config.ts`: Lacks explicit HTTP security response headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`).

### 3. Hardcoded Credentials & Hashes in Repo Files (`prisma/`, `src/data/`, `scripts/`)
- `prisma/seed.ts:439`: Hardcoded seed password applied to seeded accounts.
- `src/lib/employee-store.ts:82-89,226-231,302-307` and `src/data/employees.json`: Precomputed bcrypt `passwordHash` and `previousPasswordHash` strings committed to source/JSON.
- **Hardcoded plaintext passwords in operational/seed/test scripts (30+ files):**
  - `scripts/generate-all-role-credentials.mjs` (19 lines), `scripts/update-role-credentials.mjs:20`, `scripts/create-hr-user.ts:6`, `scripts/seed-offline-accounts.mjs:5-6`, `scripts/seed-fresh-logins.mjs:17`, `scripts/reset-fresh-crm-personas.mjs:13`, `scripts/seed-multi-company.mjs:6`, `scripts/seed-role-accounts.mjs:6`, `scripts/separate-and-seed-two-companies.mjs:5`, `scripts/sync-crm-architecture.mjs:12`, `scripts/seed-simple-company-logins.mjs:27,132-133`, `scripts/setup-hr-logins.mjs:8,27,67`, `scripts/setup-naree-companies.mjs:9,188,242`, plus 16 `scripts/test-*` & `scripts/verify-*` files.
- **Rotation Advisory:** Because `SESSION_SECRET` in `.env.example`, historical Supabase credentials (previously in git/env), and hardcoded role/seed passwords exist in repository files/history, **all production `SESSION_SECRET`, database credentials, SMTP app passwords, and any accounts initialized from seed scripts must be rotated by the operator**.

### 4. Unguarded Destructive Scripts
- `prisma/seed.ts:10-54`: Wipes 45 tables via `deleteMany()` with no production guard.
- `scripts/delete-all-employees.cjs:10-52,77`: Wipes 16 employee/HR/task/audit tables with no `NODE_ENV` or confirmation guard.
- `scripts/clean-dummy-data.mjs:31-153`: Wipes 36 business tables with no `NODE_ENV` or confirmation guard.
- `scripts/reset-fresh-crm-personas.mjs:88-100`: Wipes 26 tables including all `Employee` and `User` rows with no `NODE_ENV` or confirmation guard.

---

## Baseline Verification
- `git ls-files .env`: `.env` is confirmed untracked.
- Security headers check: Not configured in `next.config.ts`.
