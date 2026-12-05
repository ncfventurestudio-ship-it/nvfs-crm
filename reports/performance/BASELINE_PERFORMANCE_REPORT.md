# Baseline Performance Report

**Report ID:** `PERF-BASE-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Measured baseline JS bundle size, Hostinger MySQL query latencies, Prisma query counts, and frontend/backend bottleneck inventory prior to Stage 7 optimization  
**Final Status:** `PASS` (Baseline measurements recorded accurately; metrics requiring live browser session are marked `NOT MEASURED`)

---

## 1. Measured Frontend Bundle Baseline
**Command:** `Get-ChildItem -Recurse .next\static\chunks -File | ...` (from `npm run build` output on `2026-12-05`)

- **Total static JS chunks (`.next/static/chunks`):** **`4,805.54 KB`**
- **Largest chunks:**
  - `3794-a6cbe3f16d804637.js`: `235.73 KB`
  - `4bd1b696-8a4ab4fdf0ae305a.js`: `196.35 KB`
  - `framework-666c53740fc261c8.js`: `185.24 KB`
  - `main-c878fbcd7db9c1e9.js`: `131.22 KB`
  - `polyfills-42372ed130431b0a.js`: `109.96 KB`
  - Largest page chunks: `89.84 KB`, `70.62 KB`, `69.50 KB`, `63.93 KB`, `56.79 KB`, `54.75 KB`, `54.61 KB`, `51.96 KB`, `51.28 KB`.
- **Dynamic imports (`next/dynamic` / `React.lazy`):** **`0` occurrences** across `src/app`, `src/components`, `src/modules`.
- **Browser Core Web Vitals (`Initial Load`, `LCP`, `INP`, `CLS`, `TTFB`):** **`NOT MEASURED`** — no headless Lighthouse / live browser telemetry runner with authenticated session is running in this terminal baseline environment; will be captured or noted in `FINAL_PERFORMANCE_COMPARISON.md` if a dev/prod server + browser check is executed.

---

## 2. Measured Database & Query Baseline (Hostinger MySQL `u100658700_Ncfvscrm`)

### A. Direct Prisma Query Micro-Benchmark (`node` against `srv1825.hstgr.io:3306`)
| Operation | Measured Latency (ms) | Rows |
|---|---|---|
| `SELECT 1` (cold connection warm-up) | `471.40 ms` | `1` |
| `SELECT 1` (warm ping) | `30.06 ms` | `1` |
| `user.findFirst` + 6-table include (`getCurrentUser` pattern) | `591.27 ms` | `1` |
| `organization.findMany` | `32.94 ms` | `2` |
| `auditLog.findMany (take 100)` | `100.33 ms` | `100` |
| `employee.findMany` (with dept/org) | `265.82 ms` | `43` |

### B. `npx tsx scripts/benchmark-baseline.mjs` (Read-Only Baseline)
| Benchmark Section | Execution Time | DB Queries | Accumulated DB Time |
|---|---|---|---|
| Employee Directory (`50` items with joins) | `702 ms` | `9` | `523 ms` |
| Employee Complete Profile Dossier Fetch | `2,711 ms` | `12` | `2,625 ms` |
| CEO Dashboard Core Datasets Aggregation | `898 ms` | `8` | `3,643 ms` |
| System & Company Settings Fetch | `150 ms` | `2` | `294 ms` |
| RBAC Permissions Resolution for User | `1,443 ms` | `4` | `1,431 ms` |
| **Total** | — | **`37` queries** | **`8,800 ms`** |

*(Live HTTP API response time per endpoint under running Next server: `NOT MEASURED` at baseline because no Next server was started during Stage 1 inspection.)*

---

## 3. Identified Bottlenecks Driving Slow Load & Render (`PERF-001`, `DB-001`)
1. **Auth timeout mismatch (`200ms` dev timeout vs `591ms` `getCurrentUser` query):** Trips circuit breaker / delays auth.
2. **Duplicate client fetches on Overview (`src/app/app/overview/page.tsx`):** `ProfileCompletionWidget`, `TaskSummaryWidget`, and `AnnouncementWidget` re-fetch `/api/profile`, `/api/tasks/summary`, `/api/policies` after SSR telemetry already ran.
3. **Sequential `await fetch()` waterfalls:** `hr/leaves/page.tsx` (3 sequential scopes), `hr/attendance/page.tsx` (2 sequential fetches + `1s` full-page timer re-render), `finance/invoices/page.tsx` (modal dropdowns fetched eagerly on page mount).
4. **Eager monolithic client chunks & global modals:** `Header` eagerly bundles `CrmGlobalSearchDialog` (494 lines); `CommunicationHeaderWidget` eagerly bundles `QuickMessageModal`; `AccountsLayout` eagerly bundles `AccountsQuickCreateModal` (46 KB) & `AccountsSearchDialog`; `CeoDashboardView` eagerly bundles all 15 widgets/charts; `employee-profile-dossier.tsx` (119 KB), `crm/clients/[id]/page.tsx` (95 KB), `operations/[id]/page.tsx` (85 KB).
5. **Un-debounced search inputs & unpaginated tables:** `hr/employees/page.tsx` (`limit=500`, zero debounce), `finance/invoices/page.tsx` (zero debounce, no pagination), `accounts-entity-page.tsx`.
6. **Backend N+1 & full-table JS aggregations:** `settings.service.ts` (`60+` upserts per call), `accounts-seed.service.ts` (4 queries per dashboard call), `ceo-dashboard.service.ts`, `accounts.service.ts`, `executive-dashboard.service.ts`, `finance.service.ts`, `leave.service.ts`, `payroll.service.ts`.
7. **Missing composite indexes** across `Invoice`, `Expense`, `Operation`, `Task`, `ApprovalRequest`, `LegalContract`, `Workflow`, `Message`, etc.
