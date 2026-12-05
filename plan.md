# NVFS CRM — Security, Reliability & Maintenance Plan

**Last Updated:** `2026-12-05`

## 1. Completed Milestones
- [x] **Block 0:** Full repository audit & Hostinger MySQL cutover completed ([FINAL_PROJECT_AUDIT_REPORT.md](reports/FINAL_PROJECT_AUDIT_REPORT.md)).
- [x] **Block 1 (Stage 2):** Google/Gmail login completely removed; opaque DB sessions, secret validation, CSRF middleware, and distributed DB rate limiting implemented.
- [x] **Block 2 (Stage 3–4):** Multi-tenant isolation, RBAC enforcement, horizontal IDOR protection, mass-assignment prevention, private document storage, CSV formula escaping, and password-reset privacy completed across all API namespaces.
- [x] **Block 3 (Stage 5–6):** N+1 query loops, memoized seeding, SQL aggregates, composite indexes, security headers, destructive script guards, and non-breaking dependency security updates (`next@16.5.0`, `zod`, `nodemailer`) completed.
- [x] **Block 4 (Stage 7–8):** Frontend `next/dynamic` lazy chunks, waterfall removal, debouncing, 5 automated security/IDOR/file/RBAC/regression suites (`60 / 60` passing), and full documentation completed.

## 2. Planned Follow-Up Engineering Backlog
- [ ] Evaluate major upgrade from `prisma@6.19.3` to `prisma@7.10.1+` in a dedicated QA cycle to clear the remaining 4 high CLI/config transitive advisories (`deepmerge-ts`, `effect`).
- [ ] Progressively eliminate legacy ESLint `@typescript-eslint/no-explicit-any` errors across older UI modules (`npm run lint`).
- [ ] Run an authenticated browser Lighthouse / Core Web Vitals pass against staging once deployed with `ALLOW_OFFLINE_DEV_AUTH` unset.
