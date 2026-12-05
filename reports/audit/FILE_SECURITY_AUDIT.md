# File, Document & Export Security Audit

**Report ID:** `AUD-FILE-001`  
**Execution Date:** `2026-12-05`  
**Scope:** Employee documents, CRM client documents, Legal documents & evidence, Operations documents, inventory images, attachment URLs, and CSV/data exports  
**Final Status:** `FAIL` (Critical unauthenticated PII storage, IDOR, path traversal, XSS, and open redirect findings)

---

## Files Inspected
- `src/app/api/employees/[id]/documents/route.ts`
- `src/app/api/employees/[id]/documents/[docId]/route.ts`
- `src/app/api/employees/[id]/documents/[docId]/download/route.ts`
- `src/services/employee-onboarding.service.ts`
- `src/app/api/crm/clients/[id]/documents/route.ts` & `src/services/crm-document.service.ts`
- `src/app/api/legal/documents/route.ts` & `src/services/legal-document.service.ts`
- `src/app/api/legal/compliance/[id]/evidence/route.ts`
- `src/app/api/operations/[id]/documents/route.ts`
- `src/app/api/settings/data/export/route.ts`
- `src/app/api/dashboard/{ceo,cfo,chairperson,cmo,cto}/export/route.ts`
- `src/app/app/legal/documents/page.tsx`, `src/modules/hr/employee-profile-dossier.tsx`
- `public/uploads/employee-documents/`

## Files Modified
- None during Stage 1 audit.

---

## Findings

### `FILE-001` (Critical): Employee Document Storage, IDOR, Traversal, XSS & Open Redirect
1. **Unauthenticated Public Exposure (`public/uploads/employee-documents/`):**
   - **Evidence:** `src/app/api/employees/[id]/documents/route.ts:113,121`; existing uploaded file observed under `public/uploads/employee-documents/cmuqv3540002xd820hdt9uujg/`.
   - **Root Cause:** Files are written inside `public/`, which Next.js/Netlify serves directly over HTTP without authentication.
2. **Broken Access Control & Cross-Tenant IDOR:**
   - **Evidence:** `documents/route.ts` (`GET`/`POST`), `[docId]/route.ts` (`DELETE`), `[docId]/download/route.ts` (`GET`) only call `getCurrentUser()`. `[docId]/route.ts` (`PATCH`) checks HR/Admin role but never verifies `doc.employeeId === id` or `employee.organizationId === userOrgId`.
3. **Path Traversal (Arbitrary File Read & Delete):**
   - **Evidence:** `documents/route.ts:18,137-150` accepts arbitrary `fileUrl` via JSON; `download/route.ts:27-31` runs `path.join(process.cwd(), "public", doc.fileUrl)` and `fs.readFile`; `[docId]/route.ts:72-75` runs `path.join(process.cwd(), "public", existingDoc.fileUrl)` and `fs.unlink` with **no `path.resolve` containment check**.
4. **Unrestricted File Upload / Stored XSS:**
   - **Evidence:** `documents/route.ts:107-122` checks `MAX_FILE_SIZE` (`10MB`) only, preserving arbitrary extensions (`.html`, `.svg`, `.js`) and client MIME types; `download/route.ts:37` serves `Content-Disposition: inline` without `X-Content-Type-Options: nosniff`.
5. **Public Caching & Open Redirect:**
   - **Evidence:** `download/route.ts:39` sets `"Cache-Control": "public, max-age=3600"` on private Aadhaar/PAN/passport PII; `download/route.ts:48` executes `NextResponse.redirect(doc.fileUrl)` unconditionally on non-`/uploads/` URLs.

### Related File & Export Findings (`IDOR-002`, `API-002`, `TENANT-001`)
- **Operations Documents (`src/app/api/operations/[id]/documents/route.ts`):** `GET`/`POST` lack `operation.organizationId` verification and permission check; `fileUrl` accepts `javascript:`/`data:`.
- **CRM & Legal Documents (`crm/clients/[id]/documents`, `legal/documents`, `legal/compliance/[id]/evidence`):** `fileUrl` lacks safe URL scheme validation (`http:`/`https:`/safe relative path) while UI renders `<a href={...}>` (`legal/documents/page.tsx:281-285`, `employee-profile-dossier.tsx:1842`).
- **Cross-Tenant Data Export (`POST /api/settings/data/export`):** Exports 10 tables globally without `organizationId` filtering.
- **Dashboard CSV Exports (`dashboard/*/export`):** Missing `Cache-Control: private, no-store` and vulnerable to CSV formula injection (`=`, `+`, `-`, `@`).

---

## Baseline Test Results
- `NOT RUN` (No automated file security tests exist yet).

## Remaining Risks
Confidential employee documents under `public/uploads/` remain publicly accessible by direct URL and vulnerable to arbitrary traversal/download until Stage 4 remediation.
