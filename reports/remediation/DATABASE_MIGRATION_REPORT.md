# Database Migration & Cutover Report (Supabase PostgreSQL → Hostinger MySQL)

**Report ID:** `REM-DB-001`  
**Execution Date:** `2026-12-04` / Verified `2026-12-05`  
**Scope:** Schema conversion, full data migration (`110` tables, `779` rows), and application primary database cutover from Supabase PostgreSQL to Hostinger MySQL (`u100658700_Ncfvscrm` at `srv1825.hstgr.io:3306`, `11.8.9-MariaDB-log`)  
**Final Status:** `PASS`

---

## Files Modified
- [prisma/schema.prisma](file:///c:/nfvs_crm/prisma/schema.prisma) — Switched `provider` from `"postgresql"` to `"mysql"`, removed `directUrl`, annotated non-indexed/non-key/non-default `String` fields with `@db.LongText`.
- `.env` (untracked) — Updated `DATABASE_URL` to Hostinger MySQL and removed Supabase `DIRECT_URL`.
- [.env.example](file:///c:/nfvs_crm/.env.example) — Updated template to MySQL connection format.
- [netlify.toml](file:///c:/nfvs_crm/netlify.toml) — Updated `SECRETS_SCAN_OMIT_KEYS = "DATABASE_URL"`.
- [src/lib/db.ts](file:///c:/nfvs_crm/src/lib/db.ts) — Removed stale `kzuwrnkheydxunlilhcy` Supabase offline-tenant flag.
- [scripts/diagnostics.mjs](file:///c:/nfvs_crm/scripts/diagnostics.mjs) — Updated SQL health query from PostgreSQL (`current_database()`, `current_user`, `version()`) to MySQL (`DATABASE()`, `USER()`, `VERSION()`).
- Removed PostgreSQL-only `mode: "insensitive"` (`123` replacements across 16 files; Hostinger MySQL uses `utf8mb4_unicode_ci` case-insensitive collation natively).

---

## Migration & Verification Results
1. **Schema Push (`prisma db push --skip-generate`):** `PASS` — All `110` tables created and verified in sync with `u100658700_Ncfvscrm`.
2. **Data Migration (UTC `TO_CHAR` export + `mysql.exe` UTF-8 `SOURCE` import):** `PASS` — **779 / 779 rows** migrated across **30 non-empty tables** (plus `80` empty tables), **0 mismatches**.
3. **Data Integrity Spot Checks:**
   - `AuditLog.newValue` max byte length preserved at `222` bytes (matching Supabase).
   - `Employee` ↔ `Organization` ↔ `User` inner join returned `43` rows.
   - Transactional write + rollback via `@prisma/client` on `u100658700_Ncfvscrm` passed.
4. **Typecheck & Build:** `tsc --noEmit` (`0` errors) and `npm run build` (`EXIT_CODE: 0`, `138` routes) passed after cutover.

## Manual Deployment Requirement
- Update `DATABASE_URL` in Netlify / production hosting environment variables to the Hostinger MySQL connection string and remove `DIRECT_URL`, then redeploy.
