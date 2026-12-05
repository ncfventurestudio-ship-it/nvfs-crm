# Backend & API Performance Report

**Report ID:** `PERF-API-001`  
**Execution Date:** `2026-12-05`  
**Scope:** API timeout reliability, cold-start seeding elimination, dashboard SQL aggregation, and auth/rate-limit stability (`DB-001`, `CACHE-001`)  
**Final Status:** `PASS`

---

## API & Service Bottlenecks Fixed

1. **Cold-Start Seeding Loops Replaced with Memoized Bulk Inserts:**
   - [src/services/settings.service.ts](file:///c:/nfvs_crm/src/services/settings.service.ts) — Replaced 60+ sequential `db.systemSetting.upsert()` calls running on every `getAllSettings()` invocation with single-flight memoized `db.systemSetting.createMany({ skipDuplicates: true })`.
   - [src/services/accounts-seed.service.ts](file:///c:/nfvs_crm/src/services/accounts-seed.service.ts) — Added per-organization `seededOrgs` memoization + `seedingPromises` deduplication and converted 32 `db.account.create()` calls + 7 `db.taxRate.create()` calls into `createMany({ skipDuplicates: true })`.
2. **Hostinger Remote MySQL Timeout Calibration (`200–600ms` → `5s–15s`):**
   - Remote MariaDB baseline query latency is `145ms–591ms`, causing earlier `200ms–600ms` timers to trip `recordDbFailure()` and reject valid traffic. Raised `withDbTimeout` thresholds across [src/lib/auth.ts](file:///c:/nfvs_crm/src/lib/auth.ts), [src/lib/session-manager.ts](file:///c:/nfvs_crm/src/lib/session-manager.ts), [src/services/auth.service.ts](file:///c:/nfvs_crm/src/services/auth.service.ts), [src/services/audit.service.ts](file:///c:/nfvs_crm/src/services/audit.service.ts), [src/services/calendar.service.ts](file:///c:/nfvs_crm/src/services/calendar.service.ts), [src/services/leave.service.ts](file:///c:/nfvs_crm/src/services/leave.service.ts), and [src/app/api/employees/route.ts](file:///c:/nfvs_crm/src/app/api/employees/route.ts) to `5000ms–15000ms`.
3. **Database-Side Scalar Revenue & Expense Aggregation:**
   - [src/lib/finance-aggregate.ts](file:///c:/nfvs_crm/src/lib/finance-aggregate.ts) — Shared helper `sumOrgInvoiceRevenue()` computing paid/unpaid invoice totals via `db.invoice.aggregate()`.
   - [src/services/ceo-dashboard.service.ts](file:///c:/nfvs_crm/src/services/ceo-dashboard.service.ts) and [src/services/executive-dashboard.service.ts](file:///c:/nfvs_crm/src/services/executive-dashboard.service.ts) — Replaced full-table invoice/expense row fetching + JS `.reduce()` loops with `sumOrgInvoiceRevenue()` and `db.expense.aggregate({ _sum: { amount: true } })`.
4. **Shared Singleton DB & Distributed Rate Limiting:**
   - [src/app/api/onboarding/candidate/route.ts](file:///c:/nfvs_crm/src/app/api/onboarding/candidate/route.ts) — Eliminated per-module `new PrismaClient()` pool leak; reused `@/lib/db` singleton.
   - [src/lib/rate-limiter.ts](file:///c:/nfvs_crm/src/lib/rate-limiter.ts) — Added distributed MySQL `RateLimitBucket` persistence (`checkLoginRateLimitAsync`, `recordFailedLoginAsync`, `recordSuccessfulLoginAsync`, `checkPasswordResetLimitAsync`) + edge-header-aware `extractClientIp()`.

---

## Verification Results
- `npx tsx scripts/verify-regression.ts` (`Test 1`, `Test 2`): Verified `SettingsService.seedDefaults` invokes `createMany` once per process and `AccountsSeedService.ensureDefaultAccounts` skips repeat DB queries for seeded organizations — **`PASS`**.
- `npx tsx scripts/benchmark-baseline.mjs`: Total DB accumulation dropped from **`8,800 ms`** baseline to **`1,883 ms`** post-optimization (`78.6%` reduction).
- Live HTTP per-endpoint load tests under a running Next server: `NOT MEASURED` (benchmarked via direct Prisma service/query timing in `benchmark-baseline.mjs`).
