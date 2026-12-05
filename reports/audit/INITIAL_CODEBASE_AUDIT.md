# Initial Codebase & Architecture Audit

**Report ID:** `AUD-INIT-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Full Phase Zero repository inspection (`src/`, `prisma/`, `scripts/`, `.env*`, `netlify.toml`, `package.json`, `audit.md`, `done.md`, `plan.md`)  
**Final Status:** `FAIL` (Baseline inspection completed; critical security, multi-tenant, reliability, and performance gaps identified)

---

## Files Inspected
- Root & config: `package.json`, `next.config.ts`, `netlify.toml`, `.env`, `.env.example`, `README.md`, `audit.md`, `done.md`, `plan.md`
- Database & auth core: `prisma/schema.prisma`, `src/lib/db.ts`, `src/lib/auth.ts`, `src/lib/session-manager.ts`, `src/lib/session-token.ts`, `src/lib/session-revocation.ts`, `src/lib/rate-limiter.ts`, `src/lib/rbac.ts`, `src/lib/scope-guard.ts`, `src/lib/offline-auth.ts`, `src/middleware.ts`, `src/services/auth.service.ts`, `src/services/rbac.service.ts`
- All `src/app/api/**/route.ts` handlers across 25 API namespaces
- Core frontend layouts/components (`src/app/layout.tsx`, `src/app/app/**`, `src/components/layout/**`, `src/modules/**`)
- Operational & test scripts (`scripts/**`, `prisma/seed.ts`)

## Files Modified
- None during initial inspection (prior database cutover modified `prisma/schema.prisma`, `.env`, `.env.example`, `netlify.toml`, `src/lib/db.ts`, `scripts/diagnostics.mjs`, and removed `mode: "insensitive"` across 16 files; documented in `reports/remediation/DATABASE_MIGRATION_REPORT.md`).

---

## Architecture Summary
- **Framework:** Next.js `16.3.4` (App Router, webpack production build), React `19.2.8`, TypeScript `5.x`, Tailwind CSS `4.x`.
- **Database & ORM:** Prisma `6.19.3` (`@prisma/client` `6.4.1`) with **110 models** in `prisma/schema.prisma`, now targeting Hostinger MySQL / MariaDB `11.8.9` (`u100658700_Ncfvscrm`).
- **Tenancy Model:** Multi-company (`Organization`) with `UserCompanyMembership`, `activeCompany` cookie (`nfvs_active_company`), and `SUPER_ADMIN` cross-organization switching. Live DB holds `2` active organizations (`NFVS` — 25 employees, `NAREE` — 18 employees), `43` users, `43` employees, `14` roles, `56` permissions, `300` role-permission mappings, `779` total rows.
- **API Surface:** Comprehensive `src/app/api/**/route.ts` surface spanning Auth, Accounts, AI, Approvals, Audit, Calendar, Communications, CRM, Dashboards, Employees, Expenses, Finance, Health, HR, Inventory/Procurement, Legal, Notifications, Onboarding, On-Duty, Operations, Payroll, Policies, Profile, Projects, Reminders, Requests, Cross-Company Resources, Roles, Settings, Smart Actions, Super Admin, Tasks, and Workflows.

---

## Key Phase Zero Findings (Summary)
| ID | Area | Severity | Summary |
|---|---|---|---|
| `AUTH-001` | Session Validation | Critical | `SessionManager.validateSession()` accepts client-decoded opaque tokens when DB is unavailable/Edge runtime; `auth.ts` still accepts legacy stateless tokens. |
| `AUTH-002` | Google Login | Critical | `POST /api/auth/google` allows passwordless/tokenless login by email alone via `AuthService.loginWithGoogle()`; incomplete OAuth `GET` flow without `state`. |
| `AUTH-003` | Secrets & Timeouts | Critical | Hardcoded fallback secret in `src/lib/session-manager.ts`; XOR cipher + `Math.random()`; 200ms dev DB timeout trips circuit breaker against remote MySQL (`350-591ms`). |
| `AUTH-004` | Password Reset | High | `POST /api/auth/forgot-password` returns PII on valid accounts (user enumeration), notifies HR across all orgs, uses weak `Math.random()` 4-digit temp passwords, and relies on `password-resets.json`. |
| `AUTH-005` | Offline Stores & Rate Limit | High | `EmployeeStore`, `getOfflinePersonaEmployee`, and JSON stores execute in production without `NODE_ENV` guard; `RateLimiter` is process-local only. |
| `RBAC-001` | Privilege Escalation | Critical | `PUT /api/profile` & `PUT /api/employees/[id]/profile` accept `roleCode: "SUPER_ADMIN"` via `EmployeeOnboardingService.updateEmployeeProfile`; `POST /api/employees` & `POST /api/settings/users` allow `SUPER_ADMIN` creation. |
| `RBAC-002` | Broken Guard | Critical | `RbacService.canAccessEmployee()` omits `organizationId` and ends with `return true;`. |
| `RBAC-003` | Missing RBAC | Critical | Most Accounts, CRM, Finance, Inventory, HR sub-routes, Settings, Workflows, and AI routes lack role/permission enforcement; `hasPermission()` ignores DB `RolePermission`. |
| `TENANT-001` | Cross-Tenant Leaks | Critical | `POST /api/settings/data/export`, `GET /api/audit`, `GET /api/settings/users`, `GET /api/settings/security` (also leaks `actor.passwordHash`) operate across all orgs. |
| `TENANT-002` | Untrusted Tenant Params | Critical | Multiple routes trust `organizationId`/`x-company-id` without `requireCompanyAccess`; `CommunicationService.resolveRealEmployee` snaps virtual users back to primary org. |
| `TENANT-003` | Cross-Tenant FKs | Critical | Bank transfers, reconciliations, journals, payments, inventory movements/transfers, workflows, and stock alerts mutate/notify across org boundaries. |
| `IDOR-001` | Employee & Doc IDOR | Critical | Employee profiles, approvals, credential resets, password resets, pre-onboarding, and employee documents lack org/ownership checks. |
| `IDOR-002` | Module IDORs | Critical | Payroll (`periods/*`, `payslips/*`, `employee-salaries`), HR leaves (`approve`/`reject`/`management`), Finance (`expenses/[id]`, `invoices/[id]`), Operations (`documents`/`timeline`/`approvals`/`vendors`/`tasks`), Communications (`messages/[id]/*`), and Notifications (`[id]` `PATCH`) lack ownership/org checks. |
| `FILE-001` | File Security | Critical | Confidential documents stored unauthenticated under `public/uploads/`; path traversal in `POST`/`DELETE`/`download`; no MIME/extension validation (XSS); open redirect; `Cache-Control: public`. |
| `API-001` | Health Disclosure | Medium | `GET /api/health` publicly exposes org name/code, counts, Node version, uptime, and error strings. |
| `API-002` | Validation & Mass Assign | High | Public `POST /api/onboarding/candidate` overwrites `PENDING_REVIEW` PII; missing Zod validation on several PATCH/POST routes; CSV formula injection in dashboard exports; global `SystemSetting` overwrite. |
| `CACHE-001` | Cache Consistency | High | `userSessionMemoryCache` (120s) & `sessionMemoryCache` (30s) delay revocation/role changes and diverge across serverless instances. |
| `DB-001` | DB Reliability | High | N+1 loops (`settings.service.ts`, `accounts-seed.service.ts`, `leave.service.ts`, `payroll.service.ts`, `goods-receipt.service.ts`), unbounded `findMany` in dashboards/reports, missing composite indexes, standalone `new PrismaClient()` in `onboarding/candidate`. |
| `PERF-001` | Frontend Performance | High | Zero `next/dynamic` usage, monolithic 50–119KB client pages, eager global modals, duplicate Overview fetches, sequential `fetch` waterfalls, 1s full-page re-render in Attendance, un-debounced searches, raw `<img>`. |
| `SEC-001` | Secrets & Scripts | High | `netlify.toml` disables secret scanning (`SECRETS_SCAN_ENABLED = "false"`); hardcoded credentials in `scripts/`/`prisma/seed.ts`/`employees.json`; unguarded `deleteMany()` scripts. |
| `DEP-001` | Dependencies & Lint | High | `npm audit`: 18 total (9 prod) vulnerabilities; `npm run lint`: 1,640 errors, 1,048 warnings. |

---

## Baseline Test & Verification Commands
- `npm test`: `PASS` on mocked DB (`20/20` auth security assertions, `11/11` RBAC matrix assertions — does **not** cover Google login, file security, IDOR routes against real handlers, etc.).
- `npm run lint`: `FAIL` (`1,640` errors, `1,048` warnings).
- `npx tsc --noEmit`: `PASS` (`0` errors).
- `npm run build`: `PASS` (`138` routes built).
- `npm audit --json`: `18` vulnerabilities (`2` critical, `8` high, `8` moderate); `npm audit --omit=dev --json`: `9` vulnerabilities (`1` critical, `7` high, `1` moderate).

## Remaining Risks
All findings above remain active until remediated in Stages 2–7.
