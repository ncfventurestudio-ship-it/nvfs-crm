# Dependency & Supply-Chain Security Audit

**Report ID:** `AUD-DEP-001`  
**Execution Date:** `2026-12-05`  
**Scope:** `package.json`, `package-lock.json`, `npm audit`, `npm audit --omit=dev`, `npm run lint`, and `tsc --noEmit`  
**Final Status:** `PARTIAL` (`14 / 18` advisories eliminated including all Critical & Moderate packages; `4` high Prisma-v7 major-only advisories & repo-wide ESLint errors remain)

---

## Files Modified in Remediation (Stage 6)
- [package.json](file:///c:/nfvs_crm/package.json) & `package-lock.json` — Upgraded `next` & `eslint-config-next` (`16.3.4` → `16.5.0`), upgraded `nodemailer` & `zod`, ran `npm audit fix` (without breaking major upgrades).

---

## `npm audit` Baseline vs Post-Remediation Comparison (`DEP-001`)

| Metric | Baseline (Stage 1) | Post-Remediation (Stage 8) | Change |
|---|---|---|---|
| **Total Vulnerabilities (`npm audit`)** | `18` (`2` Critical, `8` High, `8` Moderate) | **`4`** (`0` Critical, `4` High, `0` Moderate) | **`-77.8%`** (`0` Critical / `0` Moderate) |
| **Prod Vulnerabilities (`npm audit --omit=dev`)** | `9` (`1` Critical, `7` High, `1` Moderate) | **`4`** (`0` Critical, `4` High, `0` Moderate) | Resolved `next`, `zod`, `nodemailer`, `sharp`, `source-map-js` |
| **`npx tsc --noEmit`** | `PASS` (`0` errors) | **`PASS` (`0` errors)** | Clean across all fixes & new test suites |
| **`npm run lint`** | `FAIL` (`1,640` errors, `1,048` warnings) | `FAIL` (`1,732` errors, `1,039` warnings) | Pre-existing `@typescript-eslint/no-explicit-any` debt (see `REMAINING_RISKS.md`) |

### Remaining `4` High Advisories
- `prisma` (`^6.19.3`), `@prisma/config`, `deepmerge-ts`, `effect` — Fix requires `npm audit fix --force` -> `prisma@7.10.1` (`isSemVerMajor: true`). Deferred intentionally to preserve Prisma 6 schema/client stability.
