# NVFS CRM — Security, Performance & Reliability Reports Index

**Report ID:** `REP-INDEX-001`  
**Execution Date:** `2026-12-05`  
**Repository:** `https://github.com/ncfventurestudio-ship-it/nvfs-crm.git`  
**Primary Database:** Hostinger MySQL / MariaDB `11.8.9-MariaDB-log` (`u100658700_Ncfvscrm` at `srv1825.hstgr.io:3306`, migrated from Supabase PostgreSQL)

---

## Directory Structure

### 1. Audit Reports (`reports/audit/`)
- [INITIAL_CODEBASE_AUDIT.md](./audit/INITIAL_CODEBASE_AUDIT.md) — Architecture, inventory of 224 API routes, 110 Prisma models, and Phase Zero baseline
- [SECURITY_AUDIT.md](./audit/SECURITY_AUDIT.md) — Master security vulnerability register across all finding IDs
- [API_SECURITY_AUDIT.md](./audit/API_SECURITY_AUDIT.md) — Route-by-route audit across all `src/app/api/**/route.ts` handlers
- [AUTHENTICATION_AUDIT.md](./audit/AUTHENTICATION_AUDIT.md) — Session management, cookies, signing secrets, Google login, and brute-force protection
- [MULTI_TENANT_AUDIT.md](./audit/MULTI_TENANT_AUDIT.md) — Multi-company isolation, `activeCompany`, IDOR, and cross-tenant FK & export audit
- [RBAC_AUDIT.md](./audit/RBAC_AUDIT.md) — Role hierarchy, `RbacService`, `PERMISSIONS`, and privilege escalation paths
- [FILE_SECURITY_AUDIT.md](./audit/FILE_SECURITY_AUDIT.md) — Employee documents, static `public/uploads/`, path traversal, MIME/XSS, and exports
- [DATABASE_AUDIT.md](./audit/DATABASE_AUDIT.md) — Supabase-to-Hostinger MySQL migration, Prisma queries, N+1 loops, and indexes
- [DEPENDENCY_AUDIT.md](./audit/DEPENDENCY_AUDIT.md) — `npm audit` comparison, TypeScript, and ESLint status
- [SECRETS_AND_DEPLOYMENT_AUDIT.md](./audit/SECRETS_AND_DEPLOYMENT_AUDIT.md) — `.env*`, `netlify.toml`, hardcoded credentials, and destructive scripts

### 2. Performance Reports (`reports/performance/`)
- [BASELINE_PERFORMANCE_REPORT.md](./performance/BASELINE_PERFORMANCE_REPORT.md) — Baseline bundle sizes, DB query counts, and latency measurements
- [FRONTEND_PERFORMANCE_REPORT.md](./performance/FRONTEND_PERFORMANCE_REPORT.md) — `next/dynamic` splits, waterfall removal, caching, debouncing, and chunk analysis
- [API_PERFORMANCE_REPORT.md](./performance/API_PERFORMANCE_REPORT.md) — API reliability, timeouts, cold-start seeding elimination, and distributed rate limits
- [DATABASE_PERFORMANCE_REPORT.md](./performance/DATABASE_PERFORMANCE_REPORT.md) — Schema indexes, `RateLimitBucket`, N+1 fixes, and Hostinger diagnostics
- [FINAL_PERFORMANCE_COMPARISON.md](./performance/FINAL_PERFORMANCE_COMPARISON.md) — Baseline vs post-optimization benchmark comparison (`8,800 ms` -> `1,883 ms`)

### 3. Remediation Reports (`reports/remediation/`)
- [REMEDIATION_TRACKER.md](./remediation/REMEDIATION_TRACKER.md) — Finding tracker linking audits, fixes, and final verification status
- [DATABASE_MIGRATION_REPORT.md](./remediation/DATABASE_MIGRATION_REPORT.md) — Supabase PostgreSQL to Hostinger MySQL schema/data migration & app cutover
- [GOOGLE_LOGIN_REMOVAL_REPORT.md](./remediation/GOOGLE_LOGIN_REMOVAL_REPORT.md) — Complete Google/Gmail login removal report (`PASS`)
- [SECURITY_FIXES_REPORT.md](./remediation/SECURITY_FIXES_REPORT.md) — Complete summary of implemented security remediations (`PASS`)
- [REMAINING_RISKS.md](./remediation/REMAINING_RISKS.md) — Prisma v7 major advisory, ESLint backlog, and live-browser scope notes

### 4. Testing & Final Sign-off (`reports/testing/` & `reports/`)
- [AUTHENTICATION_TEST_REPORT.md](./testing/AUTHENTICATION_TEST_REPORT.md) (`28 / 28 PASS`)
- [RBAC_TEST_REPORT.md](./testing/RBAC_TEST_REPORT.md) (`11 / 11 PASS`)
- [IDOR_TEST_REPORT.md](./testing/IDOR_TEST_REPORT.md) (`9 / 9 PASS`)
- [MULTI_TENANT_TEST_REPORT.md](./testing/MULTI_TENANT_TEST_REPORT.md) (`PASS`)
- [API_SECURITY_TEST_REPORT.md](./testing/API_SECURITY_TEST_REPORT.md) (`PASS`)
- [FILE_SECURITY_TEST_REPORT.md](./testing/FILE_SECURITY_TEST_REPORT.md) (`6 / 6 PASS`)
- [PASSWORD_RESET_TEST_REPORT.md](./testing/PASSWORD_RESET_TEST_REPORT.md) (`PASS`)
- [DATABASE_TEST_REPORT.md](./testing/DATABASE_TEST_REPORT.md) (`PASS`)
- [REGRESSION_TEST_REPORT.md](./testing/REGRESSION_TEST_REPORT.md) (`6 / 6 PASS`)
- [BUILD_AND_TYPECHECK_REPORT.md](./testing/BUILD_AND_TYPECHECK_REPORT.md) (`PASS`)
- [DEPENDENCY_TEST_REPORT.md](./testing/DEPENDENCY_TEST_REPORT.md) (`PARTIAL`)
- [FINAL_PROJECT_AUDIT_REPORT.md](./FINAL_PROJECT_AUDIT_REPORT.md) — Executive project-wide security, reliability & performance sign-off
