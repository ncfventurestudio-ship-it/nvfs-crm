# Database Migration, Reliability & Query Performance Test Report

**Report ID:** `TEST-DB-001`  
**Execution Date:** `2026-12-05`  
**Database Engine:** Hostinger MySQL / MariaDB `11.8.9-MariaDB-log` (`u100658700_Ncfvscrm` at `srv1825.hstgr.io:3306`)  
**Final Status:** `PASS`

---

## Checks Executed Against Hostinger MySQL & Prisma Layer
1. **`npx prisma db push` + `npx prisma generate`:**
   - Synced `RateLimitBucket` table and new composite indexes on `Session`, `LeaveRequest`, `Invoice`, `Expense` to Hostinger MySQL cleanly (`Done in 3.80s`, zero destructive data warnings).
   - Generated Prisma Client `v6.19.3` cleanly.
2. **`node scripts/diagnostics.mjs` (Run after final diagnostics alignment):**
   - Connection latency: **`145 ms`** (`Database Status: ONLINE`, `Email Service: ONLINE`).
   - Core record integrity preserved across migration & remediation: `2` organizations (`NFVS`: 25 employees/14 depts, `NAREE`: 18 employees/14 depts), `43` users, `43` employees, `14` roles, `28` departments, `56` permissions.
3. **`npx tsx scripts/verify-regression.ts`:**
   - Test 1 (`PASS`): `SettingsService.seedDefaults()` runs single-flight `createMany` once per process.
   - Test 2 (`PASS`): `AccountsSeedService.ensureDefaultAccounts()` memoizes seeded organizations.
   - Test 5 (`PASS`): Destructive script (`scripts/delete-all-employees.cjs`) fails closed without `ALLOW_DESTRUCTIVE_DB_SCRIPT=YES_DELETE_NON_PROD`.
   - Test 6 (`PASS`): Live `SELECT 1` and `db.rateLimitBucket.count()` succeed cleanly on Hostinger MySQL.
4. **`npx tsx scripts/benchmark-baseline.mjs`:**
   - Total accumulated DB query time dropped from **`8,800 ms`** baseline to **`1,883 ms`** post-optimization across 37 queries (`78.6%` faster).
