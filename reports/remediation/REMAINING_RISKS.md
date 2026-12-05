# Remaining Risks & Follow-Up Backlog

**Report ID:** `REM-RISK-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Documented residual operational, dependency, lint, and testing items requiring awareness or planned future work  

---

## 1. Dependency Advisories (`DEP-001`)
- **`prisma` `v6.19.3` / `@prisma/config` / `deepmerge-ts` / `effect` (`4` High Advisories):**
  - Resolving these requires upgrading Prisma from `v6.19.3` to `v7.10.1` (`isSemVerMajor: true`). Deferred deliberately to preserve Prisma 6 schema/client compatibility and prevent breaking production queries without a dedicated migration cycle.
  - All direct web/runtime advisories (`next@16.5.0`, `zod`, `nodemailer`, and non-breaking transitives via `npm audit fix`) are resolved (`0` Critical, `0` Moderate).

## 2. ESLint Legacy Debt
- `npm run lint` exits non-zero (`2,771 problems: 1,732 errors, 1,039 warnings`), overwhelmingly due to pre-existing `@typescript-eslint/no-explicit-any` and unescaped JSX entity warnings across untouched UI/service code. `tsc --noEmit` passes cleanly with `0` TypeScript compilation errors, and `npm run build` succeeds.

## 3. Operational Scripts Outside Request Runtime
- Core destructive scripts (`prisma/seed.ts`, `scripts/delete-all-employees.cjs`, `scripts/clean-dummy-data.mjs`, `scripts/reset-fresh-crm-personas.mjs`, `scripts/seed-fresh-logins.mjs`) now fail closed without `ALLOW_DESTRUCTIVE_DB_SCRIPT=YES_DELETE_NON_PROD` and reject `NODE_ENV=production`. Legacy convenience scripts in `scripts/` (e.g., `test-*.mjs`, `verify-*.mjs`) still retain local dev credential strings for manual sandbox testing and should remain excluded from deployed server bundles (`netlify.toml` secrets scan now active).

## 4. Environment & Live Browser Verification Notes
- **Local `.env` Development Setting:** Local `.env` keeps `ALLOW_OFFLINE_DEV_AUTH="true"` for offline workstation development. Production deployment environments (Netlify / Hostinger) **must NOT** set `ALLOW_OFFLINE_DEV_AUTH="true"` and must configure a cryptographically random `>=32`-char `SESSION_SECRET`.
- **Unmeasured Live Telemetry:** Browser Core Web Vitals (`LCP`, `INP`, `CLS`), headless browser end-to-end flows, and live HTTP multi-user concurrency load tests against a running Next server were `NOT MEASURED` inside this CLI remediation run (automated API handler security/IDOR tests ran in-process via TypeScript route invocation).
- **Historical DB Seed Records:** Any legacy `auth.allow_google_sso` row seeded prior to Stage 2 inside Hostinger `SystemSetting` is ignored by authentication code; optional cleanup of that key in DB may be performed during routine maintenance.
