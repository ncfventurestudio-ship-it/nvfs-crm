# Multi-Tenant Isolation & IDOR Audit

**Report ID:** `AUD-TENANT-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Multi-company isolation (`Organization` boundary), `activeCompany` resolution, `src/lib/scope-guard.ts`, cross-tenant foreign-key linking, IDORs across all `[id]` routes, and data exports (including the 19 routes flagged in `plan.md`)  
**Final Status:** `FAIL` (Critical cross-company and intra-company IDOR vulnerabilities found)

---

## Files Inspected
- `src/lib/scope-guard.ts`, `src/lib/auth.ts`, `src/services/rbac.service.ts`, `src/app/api/auth/switch-company/route.ts`
- `src/app/api/settings/data/export/route.ts`, `src/app/api/audit/route.ts`, `src/app/api/settings/users/route.ts`, `src/app/api/settings/security/route.ts`
- `src/app/api/resources/cross-company/**`, `src/services/cross-company-resource.service.ts`
- `src/app/api/payroll/**`, `src/app/api/hr/**`, `src/app/api/employees/**`, `src/app/api/accounts/**`, `src/app/api/finance/**`, `src/app/api/crm/**`, `src/app/api/inventory/**`, `src/app/api/operations/**`, `src/app/api/communications/**`, `src/app/api/notifications/**`, `src/app/api/workflows/**`, `src/app/api/tasks/**`, `src/app/api/requests/**`, `src/app/api/smart-actions/**`, `src/app/api/on-duty/**`

## Files Modified
- None during Stage 1 audit.

---

## Critical Multi-Tenant & IDOR Findings

### `TENANT-001` (Critical): Unscoped Global Queries & Cross-Company Exfiltration
1. **`POST /api/settings/data/export`** (`src/app/api/settings/data/export/route.ts:22-49`): Queries 10 core tables (`client`, `lead`, `opportunity`, `task`, `invoice`, `employee`, `product`, `vendor`, `payment`, `expense`) with **no `organizationId` filter** — single-company `ADMIN`/`CEO`/`CFO`/`CHAIRPERSON` can export all organizations' data.
2. **`GET /api/audit`** (`src/app/api/audit/route.ts:22` -> `AuditService.getLogs` `src/services/audit.service.ts:73-124`): Returns audit logs across all companies to any company's `ADMIN`/`CEO`/`CHAIRPERSON`.
3. **`GET` & `POST /api/settings/users`** (`src/app/api/settings/users/route.ts:14-190`): `GET` lists all users/departments globally; `POST` (`TOGGLE_STATUS`, `UPDATE_ROLE`, `RESET_PASSWORD`) mutates any user in any organization.
4. **`GET /api/settings/security`** (`src/app/api/settings/security/route.ts:7-70`): Queries global `auditLog` with `include: { actor: true }`, exposing `actor.passwordHash` across all tenants.

### `TENANT-002` (Critical): Client-Controlled Tenant Parameters & Virtual Employee Org Snap
1. **Untrusted `organizationId` / `x-company-id` / `companyId` params without `requireCompanyAccess()`:**
   - `GET` & `POST /api/employees` (`src/app/api/employees/route.ts:65-83,335-359`)
   - `GET /api/hr/pre-onboarding` (`src/app/api/hr/pre-onboarding/route.ts:15-27`)
   - `GET /api/hr/departments` (`src/app/api/hr/departments/route.ts:30-38`; `POST` uses `db.organization.findFirst()` at line 103)
   - All 4 routes under `src/app/api/resources/cross-company/**` (`availability`, `request`, `requests`, `requests/[id]/decide`) — Company A's `CEO`/`HR`/`ADMIN` can pass `organizationId=<CompanyB>` to approve/reject Company B's incoming borrow requests (`src/services/cross-company-resource.service.ts:744-769`).
   - `GET /api/accounts/transactions` fallback (`route.ts:22`) trusts `?companyId=` without verifying `accessibleOrgs`.
2. **`CommunicationService.resolveRealEmployee`** (`src/services/communication.service.ts:82-134`): When `user.employee.id` starts with `virtual_` (multi-company user switched to another org), line 94 queries `db.employee.findFirst({ where: { OR: [{ userId: user.id }, { email: user.email }] } })` without `organizationId`, snapping operations back to the user's home organization.
3. **`enforceCompanyIsolation`** (`src/lib/scope-guard.ts:30-56`): Silently returns `true` if `activeCompanyId` is falsy or `user.dataScope === "GLOBAL"`.

### `TENANT-003` (Critical): Cross-Tenant Foreign Key & Balance Manipulation
- `POST /api/accounts/banking` (`route.ts:144-165,208-214`): `TRANSFER` (`fromAccountId`, `toAccountId`) and `RECONCILE` (`transactionId`) omit `organizationId` verification — allows draining or mutating another company's bank accounts.
- `POST /api/accounts/journals` (`accounts.service.ts:2234-2263`): `lines[].accountId` not verified for `orgId` — mutates GL account balances across companies.
- `POST /api/accounts/payments` (`accounts.service.ts:2100-2163`): `bankAccountId` not verified for `orgId`.
- `POST /api/accounts/bills` (`vendorId`) & `POST /api/accounts/invoices` (`clientId`), `POST /api/finance/invoices` (`contactId`/`opportunityId`/`productId`/`serviceId`): linked FKs not verified for `orgId`.
- `InventoryService.stockIn`, `stockOut`, `transferStock`, `createAdjustment` (`src/services/inventory.service.ts:281-618`): `productId` and `warehouseId` not checked for `orgId`; upserts on `productId_warehouseId` allow mutating Company B's stock.
- `ProductService.evaluateStockAlert` (`src/services/product.service.ts:408-433`): Sends low-stock notifications globally to all orgs' executives.
- `POST /api/workflows/[id]/run` -> `WorkflowEngineService.executeAction` (`src/services/workflow-engine.service.ts:306-318`): `CHANGE_STATUS` updates `lead`/`task`/`operation` by `id` without `organizationId`.
- `POST /api/communications/conversations` (`communication.service.ts:210-328`): `memberEmployeeIds`, `departmentId`, and `recordId` not verified for `orgId`.
- `POST /api/smart-actions`, `POST /api/on-duty`, `POST /api/tasks`, `PATCH /api/tasks/[id]`, `POST /api/calendar`, `POST /api/payroll/structures` (`componentId`): referenced FKs (`clientId`, `assigneeId`, `departmentId`, `componentId`) not verified for `orgId`.

### `IDOR-001` (Critical): Employee, Document, Pre-Onboarding & Password Reset IDORs
- `GET/PUT /api/employees/[id]/profile` & `GET /api/employees/[id]`: `RbacService.canAccessEmployee()` ignores `organizationId` and returns `true` (`rbac.service.ts:152`).
- `GET/POST /api/employees/[id]/documents`, `PATCH/DELETE /api/employees/[id]/documents/[docId]`, `GET .../download`: Missing org, employee ownership, and `doc.employeeId === id` checks.
- `POST /api/employees/[id]/approve` & `POST /api/employees/[id]/resend-credentials`: Missing `employee.organizationId === userOrgId` check (and `resend-credentials` lacks `SUPER_ADMIN` protection & session revocation).
- `POST /api/hr/password-resets`: Missing `employee.organizationId === userOrgId` check and `SUPER_ADMIN` protection.
- `PATCH/DELETE /api/hr/pre-onboarding/[id]`: Zero role or `organizationId` check.

### `IDOR-002` (Critical): Module-Level Cross-Tenant & Horizontal IDORs
- **Payroll:** `GET/POST /api/payroll/employee-salaries`, `GET /api/payroll/payslips?periodId=`, `GET /api/payroll/payslips/[id]`, `POST /api/payroll/periods/[id]/{calculate,review,approve,process}` — all miss `organizationId` checks.
- **HR Leaves:** `POST /api/hr/leaves/[id]/approve` & `reject` have zero role/manager/org checks (self-approval and cross-org approval possible); `PATCH /api/hr/leaves/management` misses `organizationId` checks on `policyId` and `balanceId`.
- **Operations:** `operations/[id]/documents`, `operations/[id]/timeline`, `operations/[id]/approvals` (`POST`), `operations/[id]/vendors` (`POST`), `operations/[id]/tasks` (`POST`) fail to verify `operation.organizationId === userOrgId`.
- **Communications:** `messages/[id]/convert-task` and `messages/[id]/react` fail to verify `conversation.organizationId === orgId` or membership; `communications/search` leaks private conversation titles; `announcements/[id]/read` (`POST`) misses org check.
- **Notifications:** `PATCH /api/notifications/[id]` (`NotificationService.markAsRead`) updates by `id` without `userId` check.
- **Finance & CRM Horizontal IDORs & Scope Escalation:**
  - `GET /api/finance/expenses?employeeId=` overwrites self-scope; `MANAGER` sees all org expenses; `GET /api/finance/expenses/[id]` lacks owner/role check; `expenses/[id]/transition` allows self/cross-dept approval.
  - `GET/PATCH /api/crm/leads/[id]`, `POST /api/crm/leads/[id]/convert`, `GET/PATCH /api/crm/opportunities/[id]`, `PATCH /api/crm/clients/[id]`, `GET/POST/DELETE /api/crm/clients/[id]/documents`, `GET/POST/PATCH /api/crm/clients/[id]/proposals`, `GET/POST/PATCH /api/crm/clients/[id]/tasks`, `GET /api/crm/cockpit?ownerId=`: lack owner/scope checks or ignore `[id]` binding.
  - `GET /api/requests?scope=ALL` (for `MANAGER`) and `GET /api/tasks/summary?scope=DEPARTMENT` (for `MANAGER`) bypass `TEAM` restrictions.

---

## Baseline Test Results
- `npx tsx scripts/verify-rbac-matrix.ts`: `PASS` (`11/11` mocked tests covering `switch-company`, `settings/users` role escalation, and 4 `DELETE` handlers).
- **Gaps:** All ~35+ cross-tenant/IDOR flaws enumerated above are untested and actively exploitable.
