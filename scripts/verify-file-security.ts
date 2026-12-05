import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { db } from "../src/lib/db";
import { setMockCurrentUser } from "../src/lib/auth";
import {
  EMPLOYEE_DOC_STORAGE_ROOT,
  isSafeHttpUrl,
  resolveSafeEmployeeDocPath,
  validateUploadFile,
} from "../src/lib/file-security";
import { GET as docDownloadGet } from "../src/app/api/employees/[id]/documents/[docId]/download/route";
import { DELETE as docDelete } from "../src/app/api/employees/[id]/documents/[docId]/route";
import { POST as hrPasswordResetPost } from "../src/app/api/hr/password-resets/route";
import { AuthenticatedUser } from "../src/types";

function listRealFilesRecursive(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".gitkeep") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listRealFilesRecursive(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

async function runFileSecurityTests() {
  console.log("================================================================================");
  console.log("   AUTOMATED FILE STORAGE, UPLOAD SIGNATURE & RESET PRIVACY VERIFICATION SUITE  ");
  console.log("================================================================================\n");

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, details = "") {
    if (condition) {
      console.log(` ✅ [PASS] ${testName}`);
      passed++;
    } else {
      console.error(` ❌ [FAIL] ${testName}: ${details}`);
      failed++;
    }
  }

  const ORG_A = "org_nfvs_studio";
  const ORG_B = "org_naree_foundation";

  const peerUser: AuthenticatedUser = {
    id: "usr_peer",
    email: "peer@nfvs.in",
    roleCode: "EMPLOYEE",
    roleName: "Employee",
    roleLevel: 10,
    dataScope: "SELF",
    isActive: true,
    activeCompany: { id: ORG_A, name: "NFVS Studio", code: "NFVS", primaryColor: "#2563eb" },
    memberships: [{ id: "m1", companyId: ORG_A, companyName: "NFVS Studio", companyCode: "NFVS", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "EMPLOYEE", roleName: "Employee" }],
    permissions: [],
    employee: {
      id: "emp_peer",
      employeeNumber: "NFVS-1",
      firstName: "Peer",
      lastName: "U",
      designation: "Staff",
      organizationId: ORG_A,
      organizationName: "NFVS Studio",
    },
  };

  const hrOrgA: AuthenticatedUser = {
    ...peerUser,
    id: "usr_hr_a",
    roleCode: "HR",
    roleName: "HR",
    roleLevel: 60,
    employee: {
      id: "emp_hr_a",
      employeeNumber: "NFVS-2",
      firstName: "HR",
      lastName: "Admin",
      designation: "HR",
      organizationId: ORG_A,
      organizationName: "NFVS Studio",
    },
  };

  // ── TEST 1: Employee documents are NOT exposed inside public/uploads/ ──────
  const publicUploadDir = path.join(process.cwd(), "public", "uploads", "employee-documents");
  const publicFiles = listRealFilesRecursive(publicUploadDir);
  assert(
    publicFiles.length === 0,
    "Test 1: No uploaded employee documents remain publicly exposed under public/uploads/employee-documents",
    `found=${JSON.stringify(publicFiles)}`
  );

  // ── TEST 2: Magic-byte & extension validation blocks spoofed/dangerous files ──
  const validPdf = validateUploadFile("contract.pdf", "application/pdf", Buffer.from("%PDF-1.7\n1 0 obj"));
  const spoofedPdf = validateUploadFile("evil.pdf", "application/pdf", Buffer.from("<script>alert(1)</script>"));
  const htmlUpload = validateUploadFile("xss.html", "text/html", Buffer.from("<html><script>alert(1)</script></html>"));
  const svgUpload = validateUploadFile("logo.svg", "image/svg+xml", Buffer.from("<svg onload=alert(1)/>"));
  const validPng = validateUploadFile("id.png", "image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));
  assert(
    validPdf.ok === true &&
      !spoofedPdf.ok &&
      !htmlUpload.ok &&
      !svgUpload.ok &&
      validPng.ok === true,
    "Test 2: Magic-byte upload filter accepts valid PDF/PNG and blocks spoofed PDF, HTML, and SVG"
  );

  // ── TEST 3: Canonical path containment rejects directory traversal & null bytes ─
  const empId = "emp_12345";
  const goodPath = resolveSafeEmployeeDocPath(`storage/employee-documents/${empId}/doc.pdf`, empId);
  const legacyPath = resolveSafeEmployeeDocPath(`/uploads/employee-documents/${empId}/doc.pdf`, empId);
  const traversal1 = resolveSafeEmployeeDocPath(`storage/employee-documents/${empId}/../../.env`, empId);
  const crossEmp = resolveSafeEmployeeDocPath(`storage/employee-documents/emp_other/secret.pdf`, empId);
  const nullByte = resolveSafeEmployeeDocPath(`storage/employee-documents/${empId}/doc.pdf\0.png`, empId);
  const externalHttp = resolveSafeEmployeeDocPath("https://evil.example/payload.pdf", empId);
  assert(
    goodPath !== null &&
      goodPath.startsWith(EMPLOYEE_DOC_STORAGE_ROOT) &&
      legacyPath !== null &&
      legacyPath.startsWith(EMPLOYEE_DOC_STORAGE_ROOT) &&
      traversal1 === null &&
      crossEmp === null &&
      nullByte === null &&
      externalHttp === null,
    "Test 3: Canonical path resolver enforces EMPLOYEE_DOC_STORAGE_ROOT containment & blocks traversal"
  );

  // ── TEST 4: URL scheme sanitizer rejects javascript:, data:, file: URIs ─────
  assert(
    isSafeHttpUrl("https://docs.example.com/file.pdf") &&
      isSafeHttpUrl("http://localhost:3000/doc") &&
      !isSafeHttpUrl("javascript:alert(document.cookie)") &&
      !isSafeHttpUrl("data:text/html,<script>alert(1)</script>") &&
      !isSafeHttpUrl("file:///etc/passwd"),
    "Test 4: Safe URL helper permits only http/https and rejects javascript/data/file schemes"
  );

  // ── TEST 5 & 6: Unauthorized peer cannot download or delete employee docs ───
  const origDocFindUnique = db.employeeDocument.findUnique;
  const origEmpFindUnique = db.employee.findUnique;

  (db.employee as any).findUnique = async () => ({
    id: "emp_target",
    organizationId: ORG_A,
    departmentId: "dept_1",
    managerId: "emp_mgr",
  });
  (db.employeeDocument as any).findUnique = async () => ({
    id: "doc_1",
    employeeId: "emp_target",
    fileName: "passport.pdf",
    mimeType: "application/pdf",
    fileUrl: "storage/employee-documents/emp_target/passport.pdf",
  });

  try {
    setMockCurrentUser(peerUser);
    const dlReq = new NextRequest("http://localhost:3000/api/employees/emp_target/documents/doc_1/download");
    const dlRes = await docDownloadGet(dlReq, { params: Promise.resolve({ id: "emp_target", docId: "doc_1" }) });
    const delReq = new NextRequest("http://localhost:3000/api/employees/emp_target/documents/doc_1", {
      method: "DELETE",
    });
    const delRes = await docDelete(delReq, { params: Promise.resolve({ id: "emp_target", docId: "doc_1" }) });
    assert(
      dlRes.status === 403 && delRes.status === 403,
      "Test 5: Peer employee receives 403 downloading or deleting another employee's confidential document",
      `dl=${dlRes.status}, del=${delRes.status}`
    );

    // ── TEST 6: Password resets POST rejects non-HR manager & cross-org HR ─────
    setMockCurrentUser({ ...peerUser, roleCode: "MANAGER", roleLevel: 30 });
    const mgrResetReq = new NextRequest("http://localhost:3000/api/hr/password-resets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "req_1", employeeId: "emp_target" }),
    });
    const mgrResetRes = await hrPasswordResetPost(mgrResetReq);

    setMockCurrentUser(hrOrgA);
    (db.employee as any).findUnique = async () => ({
      id: "emp_org_b",
      organizationId: ORG_B,
      email: "target@nf.in",
      firstName: "Naree",
      lastName: "User",
      userId: "usr_org_b",
      user: { id: "usr_org_b", role: { code: "EMPLOYEE" } },
      organization: { name: "Naree Foundation" },
    });
    const crossOrgHrReq = new NextRequest("http://localhost:3000/api/hr/password-resets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "req_2", employeeId: "emp_org_b", newPassword: "StrongTempPassword@9" }),
    });
    const crossOrgHrRes = await hrPasswordResetPost(crossOrgHrReq);
    assert(
      mgrResetRes.status === 403 && crossOrgHrRes.status === 403,
      "Test 6: Non-HR role (level 30) and cross-company HR are blocked from resetting passwords",
      `mgr=${mgrResetRes.status}, crossOrgHr=${crossOrgHrRes.status}`
    );
  } finally {
    setMockCurrentUser(null);
    (db.employeeDocument as any).findUnique = origDocFindUnique;
    (db.employee as any).findUnique = origEmpFindUnique;
  }

  console.log("\n================================================================================");
  console.log(`FILE & RESET PRIVACY SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");

  if (failed > 0) process.exit(1);
}

runFileSecurityTests().catch((err) => {
  console.error("FATAL TEST ERROR:", err);
  process.exit(1);
});
