import { NextRequest } from "next/server";
import { db } from "../src/lib/db";
import { setMockCurrentUser } from "../src/lib/auth";
import { enforceCompanyIsolation, resolveAuthorizedOrgId, TenantIsolationError } from "../src/lib/scope-guard";
import { canAccessCrmRecord } from "../src/lib/crm-query";
import { csvCell, CSV_SECURITY_HEADERS } from "../src/lib/csv-safe";
import { GET as expenseDetailGet } from "../src/app/api/finance/expenses/[id]/route";
import { GET as ceoExportGet } from "../src/app/api/dashboard/ceo/export/route";
import { GET as approvalGet } from "../src/app/api/approvals/route";
import { POST as approvalDecidePost } from "../src/app/api/approvals/[id]/decide/route";
import { POST as smartActionsPost } from "../src/app/api/smart-actions/route";
import { AuthenticatedUser } from "../src/types";

async function runIdorIsolationTests() {
  console.log("================================================================================");
  console.log("   AUTOMATED IDOR, MULTI-COMPANY ISOLATION & CSV INJECTION VERIFICATION SUITE   ");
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

  const makeUser = (overrides: Partial<AuthenticatedUser>): AuthenticatedUser => ({
    id: "usr_default",
    email: "user@nfvs.in",
    roleCode: "EMPLOYEE",
    roleName: "Employee",
    roleLevel: 10,
    dataScope: "SELF",
    isActive: true,
    activeCompany: { id: ORG_A, name: "NFVS Studio", code: "NFVS", primaryColor: "#2563eb" },
    memberships: [
      { id: "m1", companyId: ORG_A, companyName: "NFVS Studio", companyCode: "NFVS", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "EMPLOYEE", roleName: "Employee" },
    ],
    permissions: [],
    employee: {
      id: "emp_a1",
      employeeNumber: "NFVS-2026-01-0001",
      firstName: "Alice",
      lastName: "A",
      designation: "Associate",
      organizationId: ORG_A,
      organizationName: "NFVS Studio",
      departmentId: "dept_a1",
    },
    ...overrides,
  });

  const userA = makeUser({ id: "usr_a1", roleCode: "EMPLOYEE", permissions: ["finance.expense.read"] });
  const userA2 = makeUser({
    id: "usr_a2",
    employee: {
      id: "emp_a2",
      employeeNumber: "NFVS-2026-01-0002",
      firstName: "Bob",
      lastName: "A",
      designation: "Associate",
      organizationId: ORG_A,
      organizationName: "NFVS Studio",
      departmentId: "dept_a2",
    },
    permissions: ["finance.expense.read"],
  });
  const ceoA = makeUser({ id: "usr_ceo_a", roleCode: "CEO", roleLevel: 90, dataScope: "COMPANY", permissions: ["dashboard.ceo.view"] });
  const superAdmin = makeUser({ id: "usr_sa", roleCode: "SUPER_ADMIN", roleLevel: 100, dataScope: "GLOBAL", permissions: ["*"] });

  const origExpenseFindUnique = db.expense.findUnique;
  const origClientFindFirst = db.client.findFirst;
  const origApprovalFindMany = db.approvalRequest.findMany;
  const origApprovalFindUnique = db.approvalRequest.findUnique;
  const origAuditCreate = db.auditLog.create;

  (db.auditLog as any).create = async () => ({ id: "aud_mock" });

  try {
    // ── TEST 1: resolveAuthorizedOrgId blocks forged companyId overrides ────────
    let threwOnCrossOrgReq = false;
    try {
      resolveAuthorizedOrgId(userA, ORG_B);
    } catch (e) {
      threwOnCrossOrgReq = e instanceof TenantIsolationError;
    }
    const resolvedOwn = resolveAuthorizedOrgId(userA, ORG_A);
    const resolvedSaCross = resolveAuthorizedOrgId(superAdmin, ORG_B);
    assert(
      threwOnCrossOrgReq && resolvedOwn === ORG_A && resolvedSaCross === ORG_B,
      "Test 1: resolveAuthorizedOrgId blocks unowned requestedOrgId while allowing SUPER_ADMIN",
      `threw=${threwOnCrossOrgReq}, own=${resolvedOwn}, sa=${resolvedSaCross}`
    );

    // ── TEST 2: enforceCompanyIsolation rejects cross-tenant resources ──────────
    let threwCrossCompany = false;
    try {
      enforceCompanyIsolation(ceoA, ORG_B);
    } catch (e) {
      threwCrossCompany = e instanceof TenantIsolationError;
    }
    assert(
      threwCrossCompany && enforceCompanyIsolation(ceoA, ORG_A) === true,
      "Test 2: enforceCompanyIsolation rejects Org B resource access for Org A CEO"
    );

    // ── TEST 3: CRM record horizontal IDOR guard (canAccessCrmRecord) ──────────
    const crmStaffAllowed = await canAccessCrmRecord(userA, "emp_a1");
    const crmStaffBlocked = await canAccessCrmRecord(userA, "emp_a2");
    const crmUnassignedBlocked = await canAccessCrmRecord(userA, null);
    const crmExecAllowed = await canAccessCrmRecord(ceoA, "emp_a2");
    assert(
      crmStaffAllowed && !crmStaffBlocked && !crmUnassignedBlocked && crmExecAllowed,
      "Test 3: CRM standard staff blocked from other reps' records & unassigned records"
    );

    // ── TEST 4: Expense [id] horizontal IDOR route enforcement ─────────────────
    (db.expense as any).findUnique = async () => ({
      id: "exp_other_01",
      organizationId: ORG_A,
      employeeId: "emp_a2",
      departmentId: "dept_a2",
      employee: { id: "emp_a2", managerId: "emp_mgr_other", departmentId: "dept_a2" },
    });
    setMockCurrentUser(userA);
    const expReq = new NextRequest("http://localhost:3000/api/finance/expenses/exp_other_01");
    const expRes = await expenseDetailGet(expReq, { params: Promise.resolve({ id: "exp_other_01" }) });
    assert(
      expRes.status === 403,
      "Test 4: Standard employee receives 403 on peer's expense IDOR lookup",
      `status=${expRes.status}`
    );

    // ── TEST 5: Approvals GET forces mineOnly for standard staff ───────────────
    let capturedWhere: any = null;
    (db.approvalRequest as any).findMany = async ({ where }: any) => {
      capturedWhere = where;
      return [];
    };
    setMockCurrentUser(userA2);
    const appReq = new NextRequest("http://localhost:3000/api/approvals?mine=false");
    await approvalGet(appReq);
    assert(
      capturedWhere?.organizationId === ORG_A && capturedWhere?.requestedById === "emp_a2",
      "Test 5: Approvals GET ignores ?mine=false for standard staff and locks requestedById + org",
      `capturedWhere=${JSON.stringify(capturedWhere)}`
    );

    // ── TEST 6: Approvals decide rejects self-approval & unauthorized role ────
    (db.approvalRequest as any).findUnique = async () => ({
      id: "apr_01",
      organizationId: ORG_A,
      status: "PENDING",
      entityType: "EXPENSE",
      requestedById: "emp_a2",
      metadata: JSON.stringify({ workflowType: "EXPENSE", currentStepIndex: 0, currentRequiredRole: "CEO" }),
    });
    setMockCurrentUser(userA);
    const appDecideReq = new NextRequest("http://localhost:3000/api/approvals/apr_01/decide", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "APPROVED" }),
    });
    const appDecideRes = await approvalDecidePost(appDecideReq, {
      params: Promise.resolve({ id: "apr_01" }),
    });
    assert(
      appDecideRes.status === 403,
      "Test 6: Standard employee cannot approve requests requiring CEO authority via POST /api/approvals/[id]/decide",
      `status=${appDecideRes.status}`
    );

    // ── TEST 7: Smart Actions blocks staff from NOTIFY_EXECUTIVE & cross-org FKs ─
    (db.client as any).findFirst = async ({ where }: any) =>
      where?.id === "cli_1" && where?.organizationId === ORG_A ? { id: "cli_1" } : null;
    setMockCurrentUser(userA);
    const smartReq = new NextRequest("http://localhost:3000/api/smart-actions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ actionType: "NOTIFY_EXECUTIVE", entityType: "Client", entityId: "cli_1", title: "Spam Execs" }),
    });
    const smartRes = await smartActionsPost(smartReq);

    setMockCurrentUser(ceoA);
    const crossSmartReq = new NextRequest("http://localhost:3000/api/smart-actions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ actionType: "NOTIFY_EXECUTIVE", entityType: "Client", entityId: "cli_org_b", title: "Cross Org" }),
    });
    const crossSmartRes = await smartActionsPost(crossSmartReq);
    assert(
      smartRes.status === 403 && crossSmartRes.status === 403,
      "Test 7: Standard employee blocked from NOTIFY_EXECUTIVE & cross-org Client ID returns 403",
      `staffStatus=${smartRes.status}, crossOrgStatus=${crossSmartRes.status}`
    );

    // ── TEST 8: CSV Formula Injection (CWE-1236) neutralization & headers ───────
    const eqEscaped = csvCell("=cmd|'/C calc'!A0");
    const plusEscaped = csvCell("+SUM(A1:A2)");
    const minusEscaped = csvCell("-1+1");
    const atEscaped = csvCell("@HYPERLINK(\"http://evil\",\"click\")");
    const quoteEscaped = csvCell('Normal "Text"');
    assert(
      eqEscaped === `"'=cmd|'/C calc'!A0"` &&
        plusEscaped === `"'+SUM(A1:A2)"` &&
        minusEscaped === `"'-1+1"` &&
        atEscaped === `"'@HYPERLINK(""http://evil"",""click"")"` &&
        quoteEscaped === `"Normal ""Text"""` &&
        CSV_SECURITY_HEADERS["X-Content-Type-Options"] === "nosniff" &&
        CSV_SECURITY_HEADERS["Cache-Control"].includes("no-store"),
      "Test 8: CSV formula injection payloads (=, +, -, @) neutralized & no-store headers set"
    );

    // ── TEST 9: CEO Export rejects unauthorized employee with 403 ──────────────
    setMockCurrentUser(userA);
    const exportReq = new NextRequest("http://localhost:3000/api/dashboard/ceo/export");
    const exportRes = await ceoExportGet(exportReq);
    assert(
      exportRes.status === 403,
      "Test 9: Non-executive staff blocked from /api/dashboard/ceo/export",
      `status=${exportRes.status}`
    );
  } finally {
    setMockCurrentUser(null);
    (db.expense as any).findUnique = origExpenseFindUnique;
    (db.client as any).findFirst = origClientFindFirst;
    (db.approvalRequest as any).findMany = origApprovalFindMany;
    (db.approvalRequest as any).findUnique = origApprovalFindUnique;
    (db.auditLog as any).create = origAuditCreate;
  }

  console.log("\n================================================================================");
  console.log(`IDOR & TENANT ISOLATION SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");

  if (failed > 0) process.exit(1);
}

runIdorIsolationTests().catch((err) => {
  console.error("FATAL TEST ERROR:", err);
  process.exit(1);
});
