# TallyPrime Integration Progress — NFVS CRM (Native Accounts Panel Extension)

**Date:** 2026-12-19  
**Architectural Constraint:** Strictly integrated inside the **existing Accounts panels** (`/app/accounts/*`) for both companies (NFVS Studio & Naree Foundation). Zero new top-level CRM sidebar modules, zero separate Tally dashboards, zero duplicated Accounts panels.

## Completed Components

### 1. Existing Accounts Panel Inspection & Native UI Extension
- Inspected `src/app/app/accounts/layout.tsx`, `src/modules/accounts/components/accounts-sidebar.tsx`, `src/modules/accounts/components/accounts-header.tsx`, `src/modules/accounts/components/accounts-dashboard-view.tsx`, `src/components/layout/sidebar.tsx`, `src/services/accounts.service.ts`, `src/lib/auth.ts`, `src/lib/rbac.ts`, `src/lib/scope-guard.ts`, and `src/services/db-backup-sync.service.ts`.
- Verified main CRM sidebar (`src/components/layout/sidebar.tsx`) was **NOT modified** — no new top-level Accounting/Tally module added.
- Extended `src/modules/accounts/components/accounts-sidebar.tsx` with a native **Tally & Automation** accordion containing:
  - Tally Integration (`/app/accounts/tally`)
  - Invoice Automation (`/app/accounts/tally/invoices`)
  - Ledger & Master Sync (`/app/accounts/tally/ledgers`)
  - Voucher Management (`/app/accounts/tally/vouchers`)
  - Synchronization (`/app/accounts/tally/sync`)
  - GST & Reconciliation (`/app/accounts/tally/gst-reconciliation`)
  - Backup Manager (`/app/accounts/tally/backups`)
- Added `TallyOverviewStrip` inside the existing Accounts Overview (`src/modules/accounts/components/accounts-dashboard-view.tsx`) displaying Tally connection status, last successful sync, pending vouchers, invoice processing status, latest backup status, and failed sync alerts.
- Added shared internal navigation bar `TallySubnav` covering Overview, Transactions, Invoices, Ledgers, Vouchers, Tally Integration, Synchronization, GST & Reconciliation, Backup Manager, and Reports.
- Added `useAccountsCompanyScope` hook listening to existing `accounts-company-changed` header events.

### 2. Dual-Database Prisma Schema (MySQL Primary + Supabase PostgreSQL Backup)
Added 10 company-isolated (`organizationId`) models to `prisma/schema.prisma` and regenerated `prisma/schema.postgres.prisma` via `scripts/generate-postgres-schema.mjs`:
- `TallyConnection`
- `TallyCompanyMapping`
- `TallyLedger`
- `TallyMasterItem`
- `TallyInvoiceImport`
- `TallyVoucher`
- `TallySyncJob`
- `TallySyncQueueItem`
- `TallyBackup`
- `TallyBackupRestoreLog`

Both `npx prisma validate`, `npx prisma generate`, and `npx prisma generate --schema=prisma/schema.postgres.prisma` succeeded.

### 3. Granular RBAC Permissions & Strict Two-Company Isolation
Extended `src/lib/rbac.ts` with 10 granular permissions (not auto-granted to all Accounts employees):
- `tally:view`
- `tally:configure`
- `tally:invoices:upload`
- `tally:entries:edit`
- `tally:vouchers:approve`
- `tally:vouchers:post`
- `tally:backups:manage`
- `tally:backups:download`
- `tally:backups:restore`
- `tally:backups:delete`

Created `src/lib/tally-auth.ts`:
- Enforces granular permission checks via existing `hasPermission`.
- Enforces strict company isolation via `resolveAuthorizedOrgId` (non-`SUPER_ADMIN` users cannot access another company's Tally connection, invoices, ledgers, vouchers, sync logs, or backups).
- Provides SHA-256 hashed, timing-safe connector token auth (`tly_...`) routing cleanly across `nfvs` / `naree` DB targets via `runWithDbTarget`.

### 4. Backend Services, Protocol, Invoice Parser & Backup Vault
- `src/lib/tally-xml.ts`: Safe XXE-resistant TallyPrime XML/HTTP builders & parsers covering companies, ledgers, ledger groups, stock items, voucher types, and all 8 voucher types (`PURCHASE`, `SALES`, `PAYMENT`, `RECEIPT`, `CONTRA`, `JOURNAL`, `CREDIT_NOTE`, `DEBIT_NOTE`).
- `src/lib/tally-storage.ts`: Per-company sandboxed storage (`storage/tally-invoices/<orgId>/`, `storage/tally-backups/<orgId>/`), magic-byte & extension validation, path traversal prevention, SHA-256 integrity checks.
- `src/lib/invoice-extractor.ts`: Real CSV parser, built-in zero-dep XLSX ZIP/XML parser, PDF text stream extractor with FlateDecode inflation & Indian GSTIN/HSN/CGST/SGST/IGST/total extraction, plus optional `GEMINI_API_KEY` Vision OCR hook with safe `NEEDS_REVIEW` fallback (never invents financial figures).
- `src/services/tally/tally-connector-client.ts`: HTTP/XML direct probe client.
- `src/services/tally/tally.service.ts`: Connection lifecycle, test/detect companies, company mapping, ledger/master import & CRM Chart of Accounts staging, balanced double-entry voucher CRUD with SHA-256 idempotency duplicate detection, sync job engine, failed queue & retry mechanism.
- `src/services/tally/tally-invoice.service.ts`: Upload, extraction, duplicate detection, suggested ledger mapping, verification edit, and approval → draft voucher generation.
- `src/services/tally/tally-backup.service.ts`: Backup upload/storage, SHA-256 on-disk verification, monotonic version history, retention summary, protected last verified backup invariant (never overwritten/deleted), download path safety, and authorized restore workflow with pre-restore safety snapshot referencing.
- `src/services/tally/tally-reconciliation.service.ts`: GSTR-1/2B/3B comparison, sales reconciliation, purchase reconciliation, GST mismatch detection, missing invoices detection, and ledger balance reconciliation.

### 5. REST API Routes (Under `/api/accounts/tally/*`)
- `/api/accounts/tally/overview`
- `/api/accounts/tally/connection` & `/api/accounts/tally/connection/test`
- `/api/accounts/tally/companies`
- `/api/accounts/tally/invoices` & `/api/accounts/tally/invoices/[id]`
- `/api/accounts/tally/ledgers` & `/api/accounts/tally/ledgers/[id]`
- `/api/accounts/tally/masters`
- `/api/accounts/tally/vouchers` & `/api/accounts/tally/vouchers/[id]`
- `/api/accounts/tally/sync` & `/api/accounts/tally/sync/retry`
- `/api/accounts/tally/gst-reconciliation`
- `/api/accounts/tally/backups`, `/api/accounts/tally/backups/[id]`, `/api/accounts/tally/backups/[id]/verify`, `/api/accounts/tally/backups/restore`
- `/api/accounts/tally/connector` & `/api/accounts/tally/connector/backup`

### 6. Standalone Windows TallyPrime Connector
- `scripts/tally-connector/connector.mjs` (zero external dependencies; syntax verified via `node --check`).
- `scripts/tally-connector/config.example.json`
- `scripts/tally-connector/start-connector.bat`
- `scripts/tally-connector/README.md`

### 7. Verification Status
- `npx prisma validate` — PASSED
- `node scripts/generate-postgres-schema.mjs` — PASSED
- `npx prisma generate` (MySQL & PostgreSQL clients) — PASSED
- `npx tsc --noEmit` — PASSED (0 errors)
- `node --check scripts/tally-connector/connector.mjs` — PASSED
- `scripts/verify-tally-integration.ts` — PASSED (**36 / 36 checks passed**)
- `npm run build` (MySQL + Postgres Prisma generate + Next.js 16.5.0 production build across 145 pages) — PASSED (exit code 0)

### 8. Pending Live Environment Steps (Requires Production/LAN Credentials)
1. Push schema changes to Hostinger MySQL (both NFVS and Naree DBs) and Supabase PostgreSQL backup databases:
   - `npx prisma db push` (for `DATABASE_URL` and `NAREE_DATABASE_URL`)
   - `npm run db:push-supabase` (for Supabase backup mirrors)
2. Seed the 10 new `tally:*` permissions in the `Permission` / `RolePermission` tables for custom company roles if overriding role defaults.
3. Deploy `scripts/tally-connector/` onto the Windows PC(s) running TallyPrime for each company with its generated `tly_...` token and run a live TallyPrime XML sync & backup detection test.
4. Optionally configure `GEMINI_API_KEY` in `.env` for automatic Vision OCR on scanned image-only PDFs/JPGs/PNGs.
