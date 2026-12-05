# IDOR & Horizontal Privilege Test Report

**Report ID:** `TEST-IDOR-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Horizontal and cross-tenant identifier checks (`IDOR-001`, `IDOR-002`, `API-002`)  
**Final Status:** `PASS` (`9 / 9` assertions passed in `verify-idor-isolation.ts`)

---

## Test Suite Executed
- **Command:** `npx tsx scripts/verify-idor-isolation.ts`
- **File:** [scripts/verify-idor-isolation.ts](file:///c:/nfvs_crm/scripts/verify-idor-isolation.ts)

## Executed Assertions (`9 PASSED / 0 FAILED`)
| # | Verification Assertion | Result |
|---|---|---|
| 1 | `resolveAuthorizedOrgId()` rejects unowned `requestedOrgId` with `TenantIsolationError` while permitting `SUPER_ADMIN` | `PASS` |
| 2 | `enforceCompanyIsolation()` blocks Org B resource access for Org A CEO | `PASS` |
| 3 | `canAccessCrmRecord()` restricts standard sales/CRM staff to own records & blocks peer/unassigned records | `PASS` |
| 4 | `GET /api/finance/expenses/[id]` returns `403 Forbidden` on peer's expense IDOR lookup | `PASS` |
| 5 | `GET /api/approvals?mine=false` ignores `?mine=false` for standard staff and locks `requestedById` + `organizationId` | `PASS` |
| 6 | `POST /api/approvals/[id]/decide` rejects employee attempt to decide CEO-level workflow step (`403 Forbidden`) | `PASS` |
| 7 | `POST /api/smart-actions` blocks standard employee from `NOTIFY_EXECUTIVE` AND rejects cross-org `Client` ID (`403 Forbidden`) | `PASS` |
| 8 | `csvCell()` neutralizes CWE-1236 payloads (`=`, `+`, `-`, `@`) & exports apply `nosniff` + `no-store` | `PASS` |
| 9 | `GET /api/dashboard/ceo/export` rejects non-executive employee (`403 Forbidden`) | `PASS` |
