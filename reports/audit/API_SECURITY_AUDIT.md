# API Security Audit (All `src/app/api/**/route.ts`)

**Report ID:** `AUD-API-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Complete inspection of all **224 `route.ts` files** under `src/app/api/**` and backing services  
**Final Status:** `FAIL` (Systemic missing RBAC, IDOR, validation, and cross-tenant defects identified)

---

## Files Inspected
All 224 `src/app/api/**/route.ts` files across 25 API namespaces:
- `accounts/**` (16), `ai/**` (8), `approvals/**` (2), `audit/**` (1), `auth/**` (6), `calendar/**` (3), `communications/**` (10), `crm/**` (16), `dashboard/**` (11), `employees/**` (8), `expenses/**` (1), `finance/**` (15), `health/**` (1), `hr/**` (17), `inventory/**` (23), `legal/**` (18), `notifications/**` (3), `on-duty/**` (2), `onboarding/**` (1), `operations/**` (18), `payroll/**` (10), `policies/**` (1), `profile/**` (1), `projects/**` (1), `reminders/**` (1), `requests/**` (2), `resources/**` (4), `roles/**` (1), `settings/**` (6), `smart-actions/**` (1), `super-admin/**` (1), `tasks/**` (4), `workflows/**` (5).
- Backing services under `src/services/**` and helpers under `src/lib/**`.

## Files Modified
- None during Stage 1 audit.

---

## Architectural Observation
`src/middleware.ts` enforces CSRF Origin checks on state-changing `/api/*` requests (when `Origin` header is present) and page redirects for `/app/*`, but **does not enforce authentication on `/api/*`**. Every API route relies on calling `getCurrentUser()` directly. None of the routes currently use the centralized `requireAuth()`, `requireRole()`, `requireCompanyAccess()`, or `enforceCompanyIsolation()` helpers consistently.

---

## Findings by Category

### 1. Missing Role / Permission Authorization (`RBAC-003`)
| Module | Unprotected / Under-Protected Endpoints | Impact |
|---|---|---|
| **Accounts** (11/16) | `banking`, `bills`, `chart-of-accounts`, `customers`, `invoices`, `journals`, `payments`, `reports`, `tax`, `vendors` (`GET`/`POST`) | Any `EMPLOYEE` can read/mutate GL accounts, bank accounts, invoices, bills, payments, taxes. |
| **CRM** (16/16) | All 16 routes under `src/app/api/crm/**` | `PERMISSIONS.CRM_*` never checked; any `EMPLOYEE` can create/edit/delete clients, leads, opportunities, documents, and approve proposals. |
| **Finance** (10/15) | `overview`, `payables`, `receivables`, `payroll`, `transactions`, `settings` (`GET`), `invoices` (`GET`/`POST`), `invoices/[id]` (`GET`/`DELETE`), `payments` (`GET`/`POST`), `invoices/[id]/transition` (`SUBMIT`/`SEND`/`CANCEL`), `expenses/[id]` (`GET`), `expenses/[id]/transition` (`REVIEW`) | Any `EMPLOYEE` can read company revenue/profit/payroll/ledger, create/delete/send/cancel invoices, and record payments. |
| **Inventory / Procurement** (23/23) | All 23 routes under `src/app/api/inventory/**` | None check `INVENTORY_*`, `VENDORS_*`, `PURCHASE_REQUESTS_*`, `PURCHASE_ORDERS_*`, or `GOODS_RECEIPTS_*`; `inventory/settings` `PATCH` lets any `EMPLOYEE` overwrite global `SystemSetting`. |
| **HR & Employees** | `hr/leaves/[id]/approve`, `hr/leaves/[id]/reject`, `hr/leaves` (`GET scope=all`), `hr/attendance` (`GET`), `hr/compliance` (`GET`), `hr/departments` (`GET`/`POST`), `hr/pre-onboarding` (`GET`/`POST`), `hr/pre-onboarding/[id]` (`PATCH`/`DELETE`), `employees` (`GET`), `employees/[id]/documents` (`GET`/`POST`), `employees/[id]/documents/[docId]` (`DELETE`), `employees/[id]/documents/[docId]/download` (`GET`) | Any `EMPLOYEE` can self-approve leaves, read/modify/delete pre-onboarding Aadhaar PII, read/upload/delete/download any employee's documents, and enumerate employee directories. |
| **Settings, Audit, Roles, AI, Operations, Legal, Workflows** | `settings` (`PATCH`/`POST`), `settings/users` (`GET`), `settings/security` (`GET`/`POST`), `settings/health` (`GET`), `roles` (`GET`), `ai/summarize` (invoices/contracts), `ai/advisor`, `ai/chat`/`search` (clients/leads/projects), `operations/[id]/{team,inventory,vendors,documents,approvals,tasks}`, `operations/issues*`, `legal/compliance/[id]/evidence` (`POST`), `legal/deadlines` (`PATCH`), `workflows` (`GET`), `workflows/executions`, `reminders/process`, `smart-actions`, `communications/announcements/[id]/read` (`GET`), `approvals` (`GET`) | Standard `EMPLOYEE` can overwrite `SystemSetting`, read user lists & `AuditLog.actor.passwordHash`, summarize financial/legal contracts, mutate operations/deadlines/compliance evidence, or trigger system reminders. |

### 2. Missing Input Validation, Mass Assignment & Injection (`API-002`, `RBAC-001`)
- **Mass Assignment to `SUPER_ADMIN`:** `PUT /api/profile` & `PUT /api/employees/[id]/profile` -> `EmployeeOnboardingService.updateEmployeeProfile()` reads `roleCode`, `newPassword`, `loginPassword`, `isUserActive`, `email`, `departmentId` from raw unvalidated JSON.
- **Unauthenticated Overwrite:** `POST /api/onboarding/candidate` (`src/app/api/onboarding/candidate/route.ts:127-163`) overwrites any `PENDING_REVIEW` pre-onboarding PII by matching email without auth, invite token, or rate limiting; uses standalone `new PrismaClient()`.
- **Missing Zod Validation:** `crm/clients/[id]` (`PATCH`), `crm/clients/[id]/tasks` (`PATCH`), `accounts/*` (all 16 routes), `finance/settings` (`PATCH`), `payroll/periods/[id]/{review,approve,process}`, `hr/leaves/management` (`PATCH`), `hr/departments` (`POST`), `hr/pre-onboarding/[id]` (`PATCH`), `employees/[id]` (`PATCH`), `super-admin/companies` (`POST`), `legal/{cases,contracts,compliance}/[id]` (`PATCH`).
- **CSV Formula Injection:** All 5 `/api/dashboard/{ceo,cfo,chairperson,cmo,cto}/export` routes interpolate untrusted strings (`=`, `+`, `-`, `@` prefixes) directly into CSV output.
- **Unvalidated URL Schemes (`javascript:` / `data:`):** `employees/[id]/documents`, `crm/clients/[id]/documents`, `operations/[id]/documents`, `legal/documents`, `legal/compliance/[id]/evidence`, `calendar` (`meetUrl`), `requests` (`attachmentUrl`), `finance/expenses` (`receiptUrl`), `communications/conversations/[id]/messages` (`attachments`).

### 3. Public Information Disclosure (`API-001`)
- `GET /api/health` (`src/app/api/health/route.ts:8-49`) discloses `organization.name`, `organization.code`, `users`/`employees`/`departments`/`roles`/`permissions`/`auditLogs` counts, `nodeVersion`, `uptimeSeconds`, and `error.message` without authentication.

### 4. Raw SQL & SSRF Audit
- **Raw SQL:** Only `db.$queryRaw\`SELECT 1\`` (`src/services/settings.service.ts:254`) — parameterized/static, safe.
- **SSRF:** No server-side `fetch()` calls driven by user URLs found in `src/app/api/**` or `src/services/**`.

---

## Baseline Test Results
- `npm test`: `PASS` on mocked subset (`20` auth + `11` RBAC checks), `NOT RUN` on the ~210 remaining API routes.
- `npx tsc --noEmit`: `PASS`.

## Remaining Risks
Extensive API endpoints remain vulnerable to unprivileged mutations, cross-tenant IDOR, and mass assignment until Stages 2–4 remediation is completed.
