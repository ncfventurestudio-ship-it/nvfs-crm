# NVFS CRM — Master Remediation Tracker

**Report ID:** `REM-TRACKER-001`  
**Last Updated:** `2026-12-05` (All 8 Stages Complete)  
**Scope:** Tracking all security, isolation, reliability, dependency, and performance findings from audit through final post-edit verification  

---

| ID | Finding | Severity | Remediation Status | Verification Status | Report |
|---|---|---|---|---|---|
| `AUTH-001` | Session validation falls back to client token; legacy stateless tokens accepted | Critical | Fixed (Stage 2) | `PASS` | [AUTHENTICATION_TEST_REPORT.md](../testing/AUTHENTICATION_TEST_REPORT.md) |
| `AUTH-002` | Google/Gmail passwordless login backdoor & incomplete OAuth flow | Critical | Fixed (Stage 2) | `PASS` | [GOOGLE_LOGIN_REMOVAL_REPORT.md](./GOOGLE_LOGIN_REMOVAL_REPORT.md) |
| `AUTH-003` | Hardcoded secret fallback, weak cipher/RNG, logout cookie, 200ms dev timeout | Critical | Fixed (Stage 2) | `PASS` | [AUTHENTICATION_TEST_REPORT.md](../testing/AUTHENTICATION_TEST_REPORT.md) |
| `AUTH-004` | Password reset user enumeration, PII leak, global HR alert, weak temp pwd | High | Fixed (Stage 4) | `PASS` | [PASSWORD_RESET_TEST_REPORT.md](../testing/PASSWORD_RESET_TEST_REPORT.md) |
| `AUTH-005` | Production JSON fallback stores & process-local rate limiter | High | Fixed (Stage 3–5) | `PASS` | [AUTHENTICATION_TEST_REPORT.md](../testing/AUTHENTICATION_TEST_REPORT.md) |
| `RBAC-001` | Mass-assignment privilege escalation to `SUPER_ADMIN` | Critical | Fixed (Stage 3) | `PASS` | [RBAC_TEST_REPORT.md](../testing/RBAC_TEST_REPORT.md) |
| `RBAC-002` | `RbacService.canAccessEmployee()` omits org check & returns `true` | Critical | Fixed (Stage 3) | `PASS` | [RBAC_TEST_REPORT.md](../testing/RBAC_TEST_REPORT.md) |
| `RBAC-003` | Missing RBAC/permission checks across API routes & static `hasPermission()` | Critical | Fixed (Stage 3) | `PASS` | [API_SECURITY_TEST_REPORT.md](../testing/API_SECURITY_TEST_REPORT.md) |
| `TENANT-001` | Cross-company data export & global audit/user/security (`passwordHash`) leaks | Critical | Fixed (Stage 3) | `PASS` | [MULTI_TENANT_TEST_REPORT.md](../testing/MULTI_TENANT_TEST_REPORT.md) |
| `TENANT-002` | Untrusted `organizationId`/`x-company-id` params & virtual employee org snap | Critical | Fixed (Stage 3) | `PASS` | [MULTI_TENANT_TEST_REPORT.md](../testing/MULTI_TENANT_TEST_REPORT.md) |
| `TENANT-003` | Cross-tenant FK linking & bank/GL/stock/workflow mutations | Critical | Fixed (Stage 3) | `PASS` | [MULTI_TENANT_TEST_REPORT.md](../testing/MULTI_TENANT_TEST_REPORT.md) |
| `IDOR-001` | Employee dossier, approval, credential reset, pre-onboarding & document IDORs | Critical | Fixed (Stage 3–4) | `PASS` | [IDOR_TEST_REPORT.md](../testing/IDOR_TEST_REPORT.md) |
| `IDOR-002` | Payroll, Leaves, Finance, CRM, Operations, Communications & Notification IDORs | Critical | Fixed (Stage 3) | `PASS` | [IDOR_TEST_REPORT.md](../testing/IDOR_TEST_REPORT.md) |
| `FILE-001` | Public static PII exposure, path traversal, XSS uploads, open redirect, public cache | Critical | Fixed (Stage 4) | `PASS` | [FILE_SECURITY_TEST_REPORT.md](../testing/FILE_SECURITY_TEST_REPORT.md) |
| `API-001` | Public `/api/health` sensitive information disclosure | Medium | Fixed (Stage 4) | `PASS` | [AUTHENTICATION_TEST_REPORT.md](../testing/AUTHENTICATION_TEST_REPORT.md) |
| `API-002` | Unauthenticated onboarding overwrite, missing Zod, CSV injection, global settings | High | Fixed (Stage 3–4) | `PASS` | [API_SECURITY_TEST_REPORT.md](../testing/API_SECURITY_TEST_REPORT.md) |
| `CACHE-001` | Stale auth/session caches & non-distributed rate limiting | High | Fixed (Stage 2, 5) | `PASS` | [REGRESSION_TEST_REPORT.md](../testing/REGRESSION_TEST_REPORT.md) |
| `DB-001` | Supabase -> Hostinger MySQL cutover + N+1 loops, unbounded scans, missing indexes | High | Fixed (Stage 5) | `PASS` | [DATABASE_TEST_REPORT.md](../testing/DATABASE_TEST_REPORT.md) |
| `PERF-001` | Large bundles, duplicate fetches, sequential waterfalls, un-debounced search | High | Fixed (Stage 7) | `PARTIAL` (Code & DB benchmarks `PASS`; Browser CWV `NOT MEASURED`) | [FINAL_PERFORMANCE_COMPARISON.md](../performance/FINAL_PERFORMANCE_COMPARISON.md) |
| `SEC-001` | Hardcoded creds in scripts/seed, disabled Netlify secret scan, unguarded wipe scripts | High | Fixed (Stage 6) | `PASS` | [REGRESSION_TEST_REPORT.md](../testing/REGRESSION_TEST_REPORT.md) |
| `DEP-001` | `18` `npm audit` vulnerabilities (`9` prod) & ESLint errors | High | Patched non-breaking (`18` -> `4`, `0` critical/`0` mod) | `PARTIAL` (`prisma@7` major deferred; ESLint backlog remains) | [DEPENDENCY_TEST_REPORT.md](../testing/DEPENDENCY_TEST_REPORT.md) |
