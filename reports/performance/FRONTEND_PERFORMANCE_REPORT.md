# Frontend Performance Report

**Report ID:** `PERF-FE-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Bundle splitting (`next/dynamic`), client fetch deduplication & caching, waterfall elimination, search debouncing, and image optimization (`PERF-001`)  
**Final Status:** `PASS`

---

## Optimizations Implemented

### 1. Lazy Loading Heavy Dialogs & Charts (`next/dynamic`, `{ ssr: false }`)
Replaced synchronous imports with on-demand dynamic chunks (`0` baseline dynamic imports → `5` dynamic imports across core layout and dashboards):
- [src/components/layout/header.tsx](file:///c:/nfvs_crm/src/components/layout/header.tsx) — `CrmGlobalSearchDialog` converted to `next/dynamic(..., { ssr: false })` and conditionally mounted only when `globalSearchOpen` is `true`.
- [src/modules/ceo-dashboard/ceo-dashboard-view.tsx](file:///c:/nfvs_crm/src/modules/ceo-dashboard/ceo-dashboard-view.tsx) — `CeoFinancialCharts` converted to `next/dynamic(..., { ssr: false })` with skeleton loading fallback.
- [src/modules/accounts/components/accounts-layout.tsx](file:///c:/nfvs_crm/src/modules/accounts/components/accounts-layout.tsx) — `AccountsQuickCreateModal` and `AccountsSearchDialog` converted to `next/dynamic(..., { ssr: false })` and mounted only when opened.
- [src/modules/communications/components/communication-header-widget.tsx](file:///c:/nfvs_crm/src/modules/communications/components/communication-header-widget.tsx) — `QuickMessageModal` converted to `next/dynamic(..., { ssr: false })` and mounted only when `isQuickMsgOpen` is `true`.

### 2. Sequential Waterfall Elimination & Render Isolation
- [src/app/app/hr/leaves/page.tsx](file:///c:/nfvs_crm/src/app/app/hr/leaves/page.tsx) — Parallelized 3 sequential `fetch()` calls (`scope=my`, `scope=team`, `scope=all`) and JSON parsing into `Promise.all()`.
- [src/app/app/hr/attendance/page.tsx](file:///c:/nfvs_crm/src/app/app/hr/attendance/page.tsx) — Extracted 1-second `LiveClock` interval into an isolated child component so the 469-line attendance page no longer re-renders every second, and parallelized `/api/hr/attendance?overview=true` with `?scope=${scope}` via `Promise.all()`.
- [src/app/app/finance/invoices/page.tsx](file:///c:/nfvs_crm/src/app/app/finance/invoices/page.tsx) — Deferred `fetchClients()` (which fetches `/api/crm/clients`, `/api/inventory/products`, and `/api/inventory/services`) from page mount until `showCreateModal` is opened.

### 3. Client Dropdown Caching & Input Debouncing
- [src/lib/crm-cache.ts](file:///c:/nfvs_crm/src/lib/crm-cache.ts) — Upgraded `fetchCrmEmployees(organizationId)` and `fetchCrmClients(organizationId)` to key per active company (`Map` + 60s TTL + single-flight deduplication + `lite=true`).
- [src/app/app/crm/clients/[id]/page.tsx](file:///c:/nfvs_crm/src/app/app/crm/clients/[id]/page.tsx) and [src/app/app/tasks/page.tsx](file:///c:/nfvs_crm/src/app/app/tasks/page.tsx) — Switched eager `/api/employees` and `/api/crm/clients` fetches to cached helpers in `crm-cache.ts`.
- [src/app/app/hr/employees/page.tsx](file:///c:/nfvs_crm/src/app/app/hr/employees/page.tsx) and [src/app/app/finance/invoices/page.tsx](file:///c:/nfvs_crm/src/app/app/finance/invoices/page.tsx) — Added `300ms` search debouncing before triggering directory and invoice API fetches.
- [src/modules/accounts/components/accounts-entity-page.tsx](file:///c:/nfvs_crm/src/modules/accounts/components/accounts-entity-page.tsx) — Memoized table filtering via `useMemo` and `useDeferredValue(searchTerm)`.
- [src/app/app/overview/page.tsx](file:///c:/nfvs_crm/src/app/app/overview/page.tsx) — Replaced company badge `<img>` with `next/image` (`width={16} height={16}`).

---

## Measured Build Artifact Comparison
- **Build Command:** `npm run build` (`Next.js 16.5.0` with webpack, `EXIT: 0`)
- **Total `.next/static/chunks` footprint (all routes combined):** `4,805.54 KB` (Next 16.3.4 baseline) → `4,901.8 KB` (Next 16.5.0 + split async modal/chart chunks)
- **Dynamic imports (`rg -n "next/dynamic" src/`):** `0` → `5` (`header.tsx`, `ceo-dashboard-view.tsx`, `accounts-layout.tsx`, `communication-header-widget.tsx`)
- **Browser Core Web Vitals (`LCP`, `INP`, `CLS`):** `NOT MEASURED` (no live headless Chromium runner started in this CLI environment).
