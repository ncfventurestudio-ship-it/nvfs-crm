# Role-Based Access Control (RBAC) Audit

**Report ID:** `AUD-RBAC-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Role hierarchy (`SUPER_ADMIN`, `ADMIN`, `CEO`, `CHAIRPERSON`, `CFO`, `CTO`, `CMO`, `COO`, `HR`, `DEPARTMENT_HEAD`, `MANAGER`, `TEAM_LEAD`, `EMPLOYEE`), `src/lib/rbac.ts`, `src/services/rbac.service.ts`, `src/lib/auth.ts`, `src/app/api/roles/route.ts`, and API route authorization  
**Final Status:** `FAIL` (Critical privilege escalation & missing RBAC enforcement across modules)

---

## Files Inspected
- `src/lib/rbac.ts`
- `src/services/rbac.service.ts`
- `src/lib/scope-guard.ts`
- `src/lib/auth.ts`
- `src/app/api/roles/route.ts`
- `src/app/api/profile/route.ts`
- `src/app/api/employees/**`
- `src/app/api/settings/users/route.ts`
- `src/services/employee-onboarding.service.ts`
- All 224 `src/app/api/**/route.ts` handlers

## Files Modified
- None during Stage 1 audit.

---

## Findings

### `RBAC-001` (Critical): Privilege Escalation to `SUPER_ADMIN` via Profile, Employee Creation, & Settings
1. **Self-Promotion via `PUT /api/profile` & `PUT /api/employees/[id]/profile`:**
   - **Evidence:** `src/app/api/profile/route.ts:174`, `src/app/api/employees/[id]/profile/route.ts:66`, `src/services/employee-onboarding.service.ts:409-562`.
   - **Root Cause:** `EmployeeOnboardingService.updateEmployeeProfile()` parses raw `body` and updates `db.user.roleId` (`roleCode` at lines 501–509), `passwordHash` (`newPassword`/`loginPassword`), `isActive` (`isUserActive`), and `email`. Any authenticated `EMPLOYEE` can submit `{"roleCode": "SUPER_ADMIN"}` on `/api/profile` (or any employee's `/profile`) to escalate to `SUPER_ADMIN`.
2. **Unrestricted `SUPER_ADMIN` Creation in `POST /api/employees`:**
   - **Evidence:** `src/app/api/employees/route.ts:395-451`.
   - **Root Cause:** Allows HR/Admin to supply arbitrary `roleCode` (including `"SUPER_ADMIN"`) without checking actor role level.
3. **Unrestricted `SUPER_ADMIN` Creation in `POST /api/settings/users` (`CREATE_USER`):**
   - **Evidence:** `src/app/api/settings/users/route.ts:137-183`.
   - **Root Cause:** `UPDATE_ROLE` blocks elevating to `SUPER_ADMIN`, but `CREATE_USER` accepts any `roleId` without checking `targetRole.code === "SUPER_ADMIN"`, allowing `ADMIN`/`CEO`/`CHAIRPERSON` to create a `SUPER_ADMIN` account.
4. **Password Reset Against `SUPER_ADMIN` / Higher Roles:**
   - **Evidence:** `src/app/api/hr/password-resets/route.ts:19,124,141-216`, `src/app/api/employees/[id]/resend-credentials/route.ts:24-78`, `src/app/api/settings/users/route.ts:121-135`.
   - **Root Cause:** `hr/password-resets` treats `roleLevel >= 30` (even `MANAGER`!) as HR/Admin and resets any target user's password without protecting `SUPER_ADMIN` or checking `organizationId`.

### `RBAC-002` (Critical): `RbacService.canAccessEmployee()` Always Returns `true`
- **Evidence:** `src/services/rbac.service.ts:80-153` (line 152: `return true;`).
- **Root Cause:** Never checks `organizationId` and ends with default-allow `return true;`, allowing any authenticated user to read/update any employee dossier across all organizations via `/api/employees/[id]` and `/api/employees/[id]/profile`.

### `RBAC-003` (Critical): Missing Role/Permission Checks Across API Handlers & Stale Permission Helper
- **Evidence:**
  - **Accounts (`11/16` routes):** `banking`, `bills`, `chart-of-accounts`, `customers`, `invoices`, `journals`, `payments`, `reports`, `tax`, `vendors` allow any `EMPLOYEE` to read/mutate financial ledgers and bank transfers.
  - **CRM (`16/16` routes):** Never check `PERMISSIONS.CRM_READ`/`CRM_WRITE`/`CRM_DELETE`.
  - **Finance (`10/15` routes):** Allow any `EMPLOYEE` to view financial overview/payables/receivables/payroll/ledger, create/delete/send/cancel invoices, and record payments.
  - **Inventory & Procurement (`23/23` routes):** Never check `INVENTORY_*`, `VENDORS_*`, `PURCHASE_REQUESTS_*`, `PURCHASE_ORDERS_*`, or `GOODS_RECEIPTS_*`.
  - **HR:** `leaves/[id]/approve`, `leaves/[id]/reject`, `leaves` (`scope=all`), `attendance` (`GET`), `compliance` (`GET`), `departments` (`GET`/`POST`), `pre-onboarding` (`GET`/`POST`), `pre-onboarding/[id]` (`PATCH`/`DELETE`) lack role authorization.
  - **Settings & Roles:** `settings` (`PATCH`/`POST`), `settings/users` (`GET`), `settings/security` (`GET`/`POST`), `inventory/settings` (`PATCH`), `roles` (`GET`) lack admin checks.
  - **AI, Legal, Operations, Workflows, Reminders, Smart Actions:** `ai/summarize`, `ai/advisor`, `legal/compliance/[id]/evidence`, `legal/deadlines` (`PATCH`), `operations/[id]/{team,inventory,vendors,documents,approvals,tasks}`, `workflows` (`GET`, `executions`), `reminders/process`, `smart-actions`, `communications/announcements/[id]/read` (`GET`) lack appropriate role/permission checks.
  - **`src/lib/rbac.ts:335-339`:** `hasPermission(role, permission)` only inspects static `ROLE_DEFAULT_PERMISSIONS`, ignoring DB `RolePermission` assignments managed by `/api/roles`. Also `ROLE_DEFAULT_PERMISSIONS.EMPLOYEE` (`line 331`) grants `LEGAL_READ` globally across all legal cases/contracts/risks.

---

## Baseline Test Results
- `npx tsx scripts/verify-rbac-matrix.ts`: `PASS` (`11/11` mocked tests: Super Admin operational mutation block, Company Admin block on cross-org deletes, `switch-company`, `UPDATE_ROLE` escalation block).
- **Gaps:** Fails to cover `PUT /api/profile`, `PUT /api/employees/[id]/profile`, `POST /api/employees`, `CREATE_USER`, `canAccessEmployee()`, Accounts, CRM, Finance, Inventory, HR leaves, and Pre-Onboarding.

## Remaining Risks
Severe privilege escalation and unauthorized horizontal/vertical access across nearly all business modules until Stage 3 fixes are applied.
