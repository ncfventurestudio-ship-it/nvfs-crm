# Database & Prisma Reliability Audit

**Report ID:** `AUD-DB-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Hostinger MySQL migration (`u100658700_Ncfvscrm`), `prisma/schema.prisma` (110 models), `src/lib/db.ts`, `src/lib/auth.ts`, `src/services/**`, connection management, N+1 queries, unbounded scans, and indexing  
**Final Status:** `FAIL` (Migration to Hostinger MySQL succeeded, but application query patterns, N+1 loops, unbounded scans, and missing indexes require remediation)

---

## Files Inspected
- `prisma/schema.prisma`, `.env`, `src/lib/db.ts`, `src/lib/auth.ts`, `src/lib/session-manager.ts`
- `src/app/api/onboarding/candidate/route.ts`
- `src/services/settings.service.ts`, `accounts-seed.service.ts`, `accounts.service.ts`, `accounts-reports.service.ts`, `ceo-dashboard.service.ts`, `executive-dashboard.service.ts`, `finance.service.ts`, `leave.service.ts`, `payroll.service.ts`, `goods-receipt.service.ts`, `inventory.service.ts`, `reminder-engine.service.ts`, `communication.service.ts`, `cross-company-resource.service.ts`, `legal-dashboard.service.ts`, `invoice.service.ts`, `expense.service.ts`, `operation.service.ts`, `attendance.service.ts`

## Files Modified
- Prior database cutover modified `prisma/schema.prisma`, `.env`, `.env.example`, `netlify.toml`, `src/lib/db.ts`, `scripts/diagnostics.mjs`, and removed `mode: "insensitive"` across 16 files (see `reports/remediation/DATABASE_MIGRATION_REPORT.md`).

---

## Findings (`DB-001`)

### 1. Connection & Timeout Reliability
- **Aggressive 200–600ms timeouts with `ALLOW_OFFLINE_DEV_AUTH="true"`:** `src/lib/auth.ts:187`, `src/lib/session-manager.ts:280,339`, `src/services/auth.service.ts:63`, `src/services/audit.service.ts:62`, `src/services/leave.service.ts:41,526`, and `src/app/api/employees/route.ts:47,129,191` race Prisma queries against `200–600ms` timers. Because remote Hostinger MySQL baseline `user.findFirst` + 6-table include measured **`591.27ms`**, these timeouts trigger `recordDbFailure()` and trip the circuit breaker during normal operation.
- **Standalone `new PrismaClient()` leak:** `src/app/api/onboarding/candidate/route.ts:7` instantiates its own `PrismaClient` instead of reusing the singleton `db` from `@/lib/db`, risking connection pool exhaustion on serverless/Hostinger MySQL.

### 2. N+1 Query Loops & Repeated Seeding Checks
- `SettingsService.seedDefaults()` (`src/services/settings.service.ts:123-134`) runs **60+ sequential `db.systemSetting.upsert()`** queries on every `getAllSettings()` call.
- `AccountsSeedService.ensureDefaultAccounts()` (`src/services/accounts-seed.service.ts:7-217`) runs 4 sequential count/lookup queries on every `calculateSingleCompanyDashboard(orgId)` call, and seeds via 38 sequential `create()` calls instead of `createMany()`.
- `LeaveService.resetOrganizationBalances` (`leave.service.ts:805-833`), `approveLeaveRequest` (`464-485`), and `updateLeavePolicy` (`724-733`) execute sequential `upsert`/`update` loops.
- `PayrollService.calculatePeriod` (`payroll.service.ts:127-183`), `AccountsService.createJournalEntry` (`2247-2263`), `GoodsReceiptService` (`268-336`), `InventoryService` (`675-714`), `ReminderEngineService` (`109-262`), `CommunicationService` (`375-400`), `CrossCompanyResourceService` (`496-516`), and `employees/route.ts` (`679-685`) run sequential DB queries inside `for` loops.

### 3. Heavy `getCurrentUser()` & Unbounded `findMany` Scans
- `getCurrentUser()` (`src/lib/auth.ts:153-183`) eagerly includes 6 nested relation levels (`role -> rolePermissions -> permission`, `memberships -> organization + role -> rolePermissions -> permission`, `employee -> department + team + organization`) plus unbounded `organization.findMany` for `SUPER_ADMIN` (`591.27ms` single query baseline; `1,443ms` RBAC resolution benchmark).
- `CeoDashboardService` (`ceo-dashboard.service.ts:170-328`), `AccountsService.calculateSingleCompanyDashboard` (`accounts.service.ts:377-421`), `ExecutiveDashboardService` (`141-600`), `FinanceService.getOverview` (`87-111`), `AccountsReportsService` (`26-362`), and `LegalDashboardService` (`53-270`) perform unbounded `findMany()` table scans and compute sums/counts in JS instead of `aggregate`/`groupBy` or `take` limits.
- `src/app/api/employees/route.ts:213` overwrites `totalCount = mergedEmployees.length`, breaking pagination totals.

### 4. Missing Composite Indexes in `prisma/schema.prisma`
Hot filter/sort paths missing targeted indexes include:
- `Invoice`: `[organizationId, status]`, `[organizationId, invoiceType, status]`
- `Payment`: `[organizationId, status, paymentDate]`
- `Expense`: `[organizationId, status]`, `[employeeId, organizationId]`
- `FinancialTransaction`: `[organizationId, date]`
- `Employee`: `[organizationId, createdAt]`
- `AttendanceRecord`: `[date, status]`
- `LeaveRequest`: `[employeeId, status]`, `[status, createdAt]`
- `Task`: `[organizationId, createdAt]`, `[organizationId, dueDate]`
- `Notification`: `[userId, createdAt]`
- `Operation`: `[organizationId, status]`, `[organizationId, updatedAt]`, `[organizationId, expectedCompletionDate]`
- `OperationIssue`: `[organizationId, status]`, `[organizationId, severity, status]`
- `ApprovalRequest`: `[organizationId, status, createdAt]`, `[organizationId, entityType, status]`
- `PurchaseOrder`: `[organizationId, status]`, `[organizationId, poDate]`
- `LegalContract`: `[organizationId, status]`, `[organizationId, status, expiryDate]`
- `LegalCase`: `[organizationId, status]`
- `LegalCompliance`: `[organizationId, status]`, `[organizationId, nextDueDate]`
- `LegalDeadline`: `[organizationId, status, dueDate]`
- `LegalActivity`: `[organizationId, createdAt]`
- `EmployeeRequest`: `[organizationId, category, status]`, `[organizationId, createdAt]`
- `OnDutyAssignment`: `[organizationId, employeeId, date]`, `[employeeId, status]`
- `Workflow`: `[organizationId, module, triggerType, status]`
- `WorkflowExecution`: `[workflowId, entityId, executedAt, status]`
- `Conversation`: `[organizationId, isArchived, lastMessageAt]`
- `Message`: `[conversationId, isDeleted, createdAt]`
- `PayrollPeriod`: `[organizationId, status]`, `[organizationId, startDate]`
- `Product`: `[organizationId, status]`
- `UserCompanyMembership`: `[userId, status]`

---

## Baseline Test Results
- `prisma db push --skip-generate`: `PASS` (MySQL `u100658700_Ncfvscrm` in sync).
- `npx tsx scripts/benchmark-baseline.mjs`: `37` DB queries, `8,800ms` total DB time (`Employee Profile Dossier`: `2,711ms`, `CEO Dashboard`: `898ms` / `3,643ms` DB time, `RBAC Resolution`: `1,443ms`).
