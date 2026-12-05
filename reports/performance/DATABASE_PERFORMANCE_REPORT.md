# Database Performance & Schema Optimization Report

**Report ID:** `PERF-DB-001`  
**Execution Date:** `2026-12-05`  
**Database Engine:** Hostinger MySQL / MariaDB `11.8.9-MariaDB-log` (`u100658700_Ncfvscrm` at `srv1825.hstgr.io:3306`)  
**Final Status:** `PASS`

---

## Schema & Index Additions (`prisma/schema.prisma`)
Pushed cleanly via `npx prisma db push` (`3.80s`, zero destructive changes) and `npx prisma generate` (`v6.19.3`):
- **Added `model RateLimitBucket`:** Persistent rate-limit state (`key String @id @db.VarChar(191)`, `count Int`, `windowStart DateTime`, `lastAttempt DateTime`, `blockedUntil DateTime?`, `updatedAt DateTime`, `@@index([blockedUntil])`, `@@index([lastAttempt])`).
- **Added composite hot-path indexes:**
  - `Session`: `@@index([userId, revokedAt])`
  - `LeaveRequest`: `@@index([employeeId, status])`, `@@index([startDate, endDate])`
  - `Invoice`: `@@index([organizationId, status])`, `@@index([organizationId, invoiceType, status])`
  - `Expense`: `@@index([organizationId, status])`

---

## N+1 Loops & Unbounded Queries Remediated
| Service | Pattern Before | Optimization Applied |
|---|---|---|
| [src/services/settings.service.ts](file:///c:/nfvs_crm/src/services/settings.service.ts) | `60+` sequential `upsert` calls per request | Single-flight memoized `createMany({ skipDuplicates: true })` |
| [src/services/accounts-seed.service.ts](file:///c:/nfvs_crm/src/services/accounts-seed.service.ts) | `32` account creates + `7` tax creates + 4 count queries per load | Per-org memoization + `createMany({ skipDuplicates: true })` |
| [src/services/leave.service.ts](file:///c:/nfvs_crm/src/services/leave.service.ts) | Nested sequential `leaveBalance.upsert` + `350ms` timeout | Concurrent batched upserts (chunk size `20`) + `10000ms` timeout |
| [src/services/payroll.service.ts](file:///c:/nfvs_crm/src/services/payroll.service.ts) | Sequential per-employee `payrollEntry.upsert` calls | Single atomic `db.$transaction(upsertOps)` batch |
| [src/services/goods-receipt.service.ts](file:///c:/nfvs_crm/src/services/goods-receipt.service.ts) | Inside-loop `findUnique` + `stockMovement.count` (`2N` queries) | Single pre-loop `inventoryItem.findMany` + single `stockMovement.count` |
| [src/services/reminder-engine.service.ts](file:///c:/nfvs_crm/src/services/reminder-engine.service.ts) | Inside-loop `employee.findMany` per meeting | Pre-loop unique attendee `Set` single `findMany` + `Map` lookup |
| [src/services/cross-company-resource.service.ts](file:///c:/nfvs_crm/src/services/cross-company-resource.service.ts) | Sequential `notification.create` loop for approvers | Single `db.notification.createMany()` bulk insert |
| [src/services/ceo-dashboard.service.ts](file:///c:/nfvs_crm/src/services/ceo-dashboard.service.ts) & [executive-dashboard.service.ts](file:///c:/nfvs_crm/src/services/executive-dashboard.service.ts) | Unbounded invoice/expense `findMany` + JS reduction | SQL `aggregate` via `sumOrgInvoiceRevenue()` & `db.expense.aggregate()` |

---

## Live Hostinger MySQL Diagnostics & Verification
- `node scripts/diagnostics.mjs` (`2026-12-05`):
  - Connection latency: **`145 ms`** (`Database Status: ONLINE`, Engine: `11.8.9-MariaDB-log`)
  - Record counts preserved: `2` organizations (`NFVS` 25 employees / 14 depts, `NAREE` 18 employees / 14 depts), `43` users, `43` employees, `14` roles, `28` departments, `56` permissions.
- `npx tsx scripts/verify-regression.ts` (`Test 6`): Verified live `SELECT 1` and `db.rateLimitBucket.count()` on Hostinger MySQL — **`PASS`**.
