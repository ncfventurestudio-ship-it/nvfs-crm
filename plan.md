# Authentication Security & Maintenance Plan

## 1. Completed Security Milestones
- [x] **Block 0**: Comprehensive repository discovery and baseline audit completed ([`baseline_audit_report.md`](baseline_audit_report.md)).
- [x] **Block 1.1**: Excised all production offline authentication fallbacks, master passwords, and synthetic persona reconstruction. Fixed Google SSO auto-privilege escalation.
- [x] **Block 1.2**: Enforced bcrypt verification, policy complexity checks, and session invalidation on password change.
- [x] **Block 1.3**: Implemented server-managed opaque sessions with SHA-256 token hashing, Prisma `Session` model, and SQL migration.
- [x] **Block 1.4**: Edge-safe Next.js middleware, CSRF origin verification, and centralized authorization helpers (`requireAuth`, `requireRole`, `requireCompanyAccess`). Protected `/api/audit`.
- [x] **Block 1.5**: Sliding-window rate limiting on login and password reset endpoints, HTTP 429 throttling with `Retry-After`, and user enumeration protection.
- [x] **Block 1.6**: 20 automated security tests implemented and verified (100% pass rate).

---

## 2. Upcoming Milestones
- [ ] **Block 2**: Multi-tenant data isolation & IDOR remediation across all 19 identified entity API routes.
- [ ] **Block 3**: Background scheduler runner implementation for `ReminderEngineService` and `EscalationEngineService`.
- [ ] **Block 4**: Employee store consolidation: retire file-based `EmployeeStore` fallbacks in `employee-onboarding.service.ts`.
