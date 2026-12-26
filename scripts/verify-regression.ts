import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import { NextRequest } from "next/server";
import type { NextConfig } from "next";
import * as nextConfigModule from "../next.config";
const nextConfig: NextConfig =
  (nextConfigModule as { default?: NextConfig }).default ??
  (nextConfigModule as NextConfig);
import { db } from "../src/lib/db";
import { setMockCurrentUser } from "../src/lib/auth";
import { SettingsService } from "../src/services/settings.service";
import { AccountsSeedService } from "../src/services/accounts-seed.service";
import { POST as createEmployeePost, GET as getEmployeesGet } from "../src/app/api/employees/route";
import { TaskService } from "../src/services/task.service";
import { AuthenticatedUser } from "../src/types";

async function runRegressionTests() {
  console.log("================================================================================");
  console.log("   AUTOMATED PERFORMANCE, CONFIG, SCRIPT SAFETY & DB HEALTH REGRESSION SUITE    ");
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

  // ── TEST 1: SettingsService.seedDefaults memoizes single-flight bulk insert ─
  let createManyCalls = 0;
  const origSysCreateMany = db.systemSetting.createMany;
  (db.systemSetting as any).createMany = async () => {
    createManyCalls++;
    return { count: 0 };
  };
  try {
    await SettingsService.seedDefaults();
    await SettingsService.seedDefaults();
    await SettingsService.seedDefaults();
  } finally {
    (db.systemSetting as any).createMany = origSysCreateMany;
  }
  assert(
    createManyCalls === 1,
    "Test 1: SettingsService.seedDefaults runs createMany once and memoizes subsequent calls",
    `createManyCalls=${createManyCalls}`
  );

  // ── TEST 2: AccountsSeedService.ensureDefaultAccounts memoizes per org ─────
  let acctSettingLookups = 0;
  const origAccSettingFind = db.accountingSetting.findUnique;
  const origAccCount = db.account.count;
  const origBankCount = db.bankAccount.count;
  const origTaxCount = db.taxRate.count;
  (db.accountingSetting as any).findUnique = async () => {
    acctSettingLookups++;
    return { id: "existing" };
  };
  (db.account as any).count = async () => 10;
  (db.bankAccount as any).count = async () => 2;
  (db.taxRate as any).count = async () => 5;
  try {
    await AccountsSeedService.ensureDefaultAccounts("org_regression_mock_1");
    await AccountsSeedService.ensureDefaultAccounts("org_regression_mock_1");
  } finally {
    (db.accountingSetting as any).findUnique = origAccSettingFind;
    (db.account as any).count = origAccCount;
    (db.bankAccount as any).count = origBankCount;
    (db.taxRate as any).count = origTaxCount;
  }
  assert(
    acctSettingLookups === 1,
    "Test 2: AccountsSeedService.ensureDefaultAccounts skips repeat DB roundtrips for seeded orgs",
    `acctSettingLookups=${acctSettingLookups}`
  );

  // ── TEST 3: next.config.ts includes hardened HTTP security headers ──────────
  const headerRules = typeof nextConfig.headers === "function" ? await nextConfig.headers() : [];
  const headersMap = new Map<string, string>(
    (headerRules[0]?.headers || []).map((h: { key: string; value: string }) => [h.key, h.value])
  );
  assert(
    headersMap.get("X-Frame-Options") === "DENY" &&
      headersMap.get("X-Content-Type-Options") === "nosniff" &&
      Boolean(headersMap.get("Strict-Transport-Security")) &&
      Boolean(headersMap.get("Content-Security-Policy")?.includes("frame-ancestors 'none'")),
    "Test 3: next.config.ts configures X-Frame-Options, nosniff, HSTS, and CSP"
  );

  // ── TEST 4: netlify.toml enables secrets scanning & .env.example has no literal secret ─
  const netlifyToml = fs.readFileSync(path.join(process.cwd(), "netlify.toml"), "utf8");
  const envExample = fs.readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
  assert(
    netlifyToml.includes('SECRETS_SCAN_ENABLED = "true"') &&
      !envExample.includes("enterprise-crm-nfvs-super-secret-key"),
    "Test 4: netlify.toml enables secret scanning and .env.example uses non-secret placeholder"
  );

  // ── TEST 5: Destructive script delete-all-employees fails closed safely ────
  let blockedDestructive = false;
  try {
    execSync("node scripts/delete-all-employees.cjs", {
      stdio: "pipe",
      env: { ...process.env, ALLOW_DESTRUCTIVE_DB_SCRIPT: "" },
    });
  } catch (err: any) {
    const out = String(err.stderr || err.stdout || err.message || "");
    blockedDestructive = out.includes("ALLOW_DESTRUCTIVE_DB_SCRIPT");
  }
  assert(
    blockedDestructive,
    "Test 5: Destructive DB script fails closed without ALLOW_DESTRUCTIVE_DB_SCRIPT confirmation"
  );

  // ── TEST 6: Non-destructive Hostinger MySQL health & RateLimitBucket read ──
  let dbPingOk = false;
  let rateLimitTableOk = false;
  try {
    await db.$queryRaw`SELECT 1`;
    dbPingOk = true;
    await db.rateLimitBucket.count();
    rateLimitTableOk = true;
  } catch (e: any) {
    console.error("DB check failed:", e?.message || e);
  }
  assert(
    dbPingOk && rateLimitTableOk,
    "Test 6: Live Hostinger MySQL responds to SELECT 1 and has RateLimitBucket table synced",
    `ping=${dbPingOk}, table=${rateLimitTableOk}`
  );

  // ── TEST 7: Duplicate employee prevention returns HTTP 409 across all keys ──
  const hrActor: AuthenticatedUser = {
    id: "usr_hr_dup",
    email: "hr@nfvs.in",
    roleCode: "HR",
    roleName: "HR",
    roleLevel: 60,
    dataScope: "COMPANY",
    isActive: true,
    activeCompany: { id: "org_nfvs_studio", name: "NFVS Studio", code: "NFVS", primaryColor: "#2563eb" },
    memberships: [
      { id: "m1", companyId: "org_nfvs_studio", companyName: "NFVS Studio", companyCode: "NFVS", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "HR", roleName: "HR" },
    ],
    permissions: ["employees.employee.create"],
    employee: {
      id: "emp_hr_dup",
      employeeNumber: "NFVS-HR-1",
      firstName: "HR",
      lastName: "Lead",
      designation: "CHRO",
      organizationId: "org_nfvs_studio",
      organizationName: "NFVS Studio",
    },
  };
  const origOrgFind = db.organization.findUnique;
  const origEmpFindUnique = db.employee.findUnique;
  const origEmpFindMany = db.employee.findMany;
  const origUserFindUnique = db.user.findUnique;
  const origProfileFindMany = db.employeeProfile.findMany;

  (db.organization as any).findUnique = async () => ({ id: "org_nfvs_studio", name: "NFVS Studio", code: "NFVS" });
  (db.user as any).findUnique = async () => null;
  (db.employee as any).findMany = async () => [
    {
      id: "emp_existing_1",
      firstName: "Krish",
      lastName: "Narawde",
      employeeNumber: "NFVS-2026-29-1565",
      email: "krish@nfvs.in",
      phone: "+91 9876543210",
      profile: { dateOfBirth: new Date("1999-09-29") },
    },
  ];
  (db.employeeProfile as any).findMany = async () => [
    {
      aadhaarNumber: "1234 5678 1565",
      employee: { id: "emp_existing_1", firstName: "Krish", lastName: "Narawde", employeeNumber: "NFVS-2026-29-1565", email: "krish@nfvs.in" },
    },
  ];
  (db.employee as any).findUnique = async ({ where }: any) =>
    where?.email === "krish@nfvs.in"
      ? { id: "emp_existing_1", firstName: "Krish", lastName: "Narawde", employeeNumber: "NFVS-2026-29-1565", email: "krish@nfvs.in" }
      : null;

  const postEmp = (payload: Record<string, any>) =>
    createEmployeePost(
      new NextRequest("http://localhost:3000/api/employees", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstName: "Unique",
          lastName: "Person",
          email: "unique@nfvs.in",
          phone: "9999900000",
          dateOfBirth: "2000-01-15",
          aadhaarNumber: "9999 8888 7777",
          hireDate: "2026-12-05",
          designation: "Engineer",
          departmentId: "dept_eng",
          ...payload,
        }),
      })
    );

  try {
    setMockCurrentUser(hrActor);
    const dupEmailRes = await postEmp({ email: "krish@nfvs.in" });
    const dupAadhaarRes = await postEmp({ aadhaarNumber: "123456781565" });
    const dupPhoneRes = await postEmp({ phone: "9876543210" });
    const dupIdentityRes = await postEmp({ firstName: "Krish", lastName: "Narawde", dateOfBirth: "1999-09-29" });
    assert(
      dupEmailRes.status === 409 &&
        dupAadhaarRes.status === 409 &&
        dupPhoneRes.status === 409 &&
        dupIdentityRes.status === 409,
      "Test 7: Duplicate employee checks reject email, Aadhaar, phone, and identity with 409 Conflict",
      `statuses=[${dupEmailRes.status},${dupAadhaarRes.status},${dupPhoneRes.status},${dupIdentityRes.status}]`
    );
  } finally {
    setMockCurrentUser(null);
    (db.organization as any).findUnique = origOrgFind;
    (db.employee as any).findUnique = origEmpFindUnique;
    (db.employee as any).findMany = origEmpFindMany;
    (db.user as any).findUnique = origUserFindUnique;
    (db.employeeProfile as any).findMany = origProfileFindMany;
  }

  // ── TEST 8: Cross-company borrowed employee appears in Assign To & task assignment/visibility ──
  const ORG_BORROWER = "org_naree_foundation";
  const ORG_LENDER = "org_nfvs_studio";
  const nareeExec: AuthenticatedUser = {
    id: "usr_naree_ceo",
    email: "ceo@nf.in",
    roleCode: "CEO",
    roleName: "CEO",
    roleLevel: 90,
    dataScope: "COMPANY",
    isActive: true,
    activeCompany: { id: ORG_BORROWER, name: "Naree Foundation", code: "NAREE", primaryColor: "#10b981" },
    memberships: [
      { id: "m_naree", companyId: ORG_BORROWER, companyName: "Naree Foundation", companyCode: "NAREE", primaryColor: "#10b981", isPrimary: true, status: "ACTIVE", roleCode: "CEO", roleName: "CEO" },
    ],
    permissions: ["*"],
    employee: {
      id: "emp_naree_ceo",
      employeeNumber: "NF-CEO-1",
      firstName: "Naree",
      lastName: "CEO",
      designation: "CEO",
      organizationId: ORG_BORROWER,
      organizationName: "Naree Foundation",
    },
  };
  const borrowedEmpUser: AuthenticatedUser = {
    id: "usr_borrowed_nfvs",
    email: "borrowed@nfvs.in",
    roleCode: "EMPLOYEE",
    roleName: "Employee",
    roleLevel: 10,
    dataScope: "SELF",
    isActive: true,
    activeCompany: { id: ORG_LENDER, name: "Naree Foundation Venture Studio", code: "NFVS", primaryColor: "#2563eb" },
    memberships: [
      { id: "m_lend", companyId: ORG_LENDER, companyName: "Naree Foundation Venture Studio", companyCode: "NFVS", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "EMPLOYEE", roleName: "Employee" },
    ],
    permissions: [],
    employee: {
      id: "emp_borrowed_nfvs",
      employeeNumber: "NFVS-2026-10-9999",
      firstName: "Borrowed",
      lastName: "Engineer",
      designation: "Software Engineer",
      organizationId: ORG_LENDER,
      organizationName: "Naree Foundation Venture Studio",
    },
  };
  const peerLenderUser: AuthenticatedUser = {
    ...borrowedEmpUser,
    id: "usr_peer_nfvs",
    employee: {
      id: "emp_peer_nfvs",
      employeeNumber: "NFVS-2026-10-8888",
      firstName: "Peer",
      lastName: "Engineer",
      designation: "Software Engineer",
      organizationId: ORG_LENDER,
      organizationName: "Naree Foundation Venture Studio",
    },
  };

  const origApprovalFindMany2 = db.approvalRequest.findMany;
  const origEmpFindMany2 = db.employee.findMany;
  const origEmpFindUnique2 = db.employee.findUnique;
  const origTaskCreate = db.task.create;
  const origTaskFindMany = db.task.findMany;
  const origTaskCount = db.task.count;
  const origTaskFindUnique = db.task.findUnique;
  const origNotifCreate = db.notification.create;
  const origNotifCreateMany = db.notification.createMany;
  const origAuditCreate2 = db.auditLog.create;

  let createdCrossTask: any = null;
  let capturedGetTasksWhere: any = null;

  (db.approvalRequest as any).findMany = async () => [
    {
      organizationId: ORG_LENDER,
      metadata: JSON.stringify({
        requesterOrganizationId: ORG_BORROWER,
        targetEmployeeId: "emp_borrowed_nfvs",
        targetOrganizationName: "Naree Foundation Venture Studio",
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 7 * 86400000).toISOString(),
      }),
    },
  ];
  (db.employee as any).findMany = async ({ where }: any) => {
    if (where?.id?.in?.includes("emp_borrowed_nfvs")) {
      return [
        {
          id: "emp_borrowed_nfvs",
          firstName: "Borrowed",
          lastName: "Engineer",
          email: "borrowed@nfvs.in",
          designation: "Software Engineer",
          departmentId: "dept_eng",
          organizationId: ORG_LENDER,
          managerId: null,
          department: { id: "dept_eng", name: "Engineering", code: "ENG" },
          organization: { id: ORG_LENDER, name: "Naree Foundation Venture Studio", code: "NFVS" },
          user: { email: "borrowed@nfvs.in", role: { code: "EMPLOYEE", level: 10 } },
          assignedTasks: [],
        },
      ];
    }
    return [];
  };
  (db.employee as any).findUnique = async ({ where }: any) => {
    if (where?.id === "emp_borrowed_nfvs") {
      return {
        id: "emp_borrowed_nfvs",
        userId: "usr_borrowed_nfvs",
        organizationId: ORG_LENDER,
        managerId: null,
        department: { code: "ENG", name: "Engineering" },
        user: { role: { code: "EMPLOYEE", name: "Employee" } },
      };
    }
    if (where?.id === "emp_peer_nfvs") {
      return {
        id: "emp_peer_nfvs",
        userId: "usr_peer_nfvs",
        organizationId: ORG_LENDER,
        managerId: null,
        department: { code: "ENG", name: "Engineering" },
        user: { role: { code: "EMPLOYEE", name: "Employee" } },
      };
    }
    return null;
  };
  (db.notification as any).create = async () => ({ id: "notif_mock" });
  (db.notification as any).createMany = async () => ({ count: 0 });
  (db.auditLog as any).create = async () => ({ id: "aud_mock" });
  (db.task as any).create = async ({ data }: any) => {
    createdCrossTask = {
      id: "tsk_cross_01",
      ...data,
      organization: { id: ORG_BORROWER, name: "Naree Foundation", code: "NAREE", primaryColor: "#10b981" },
      creator: { id: "emp_naree_ceo", firstName: "Naree", lastName: "CEO", designation: "CEO" },
      assignee: { id: "emp_borrowed_nfvs", firstName: "Borrowed", lastName: "Engineer", designation: "Software Engineer", managerId: null },
      department: null,
      comments: [],
      _count: { comments: 0 },
    };
    return createdCrossTask;
  };
  (db.task as any).count = async () => (createdCrossTask ? 1 : 0);
  (db.task as any).findMany = async ({ where }: any) => {
    capturedGetTasksWhere = where;
    return createdCrossTask ? [createdCrossTask] : [];
  };
  (db.task as any).findUnique = async () => createdCrossTask;

  try {
    setMockCurrentUser(nareeExec);
    const liteRes = await getEmployeesGet(
      new NextRequest(`http://localhost:3000/api/employees?lite=true&organizationId=${ORG_BORROWER}`)
    );
    const liteJson = await liteRes.json();
    const borrowedInList = (liteJson?.data?.employees || []).find(
      (e: any) => e.id === "emp_borrowed_nfvs" && e.isCrossCompany === true && e.borrowedFromOrgName === "Naree Foundation Venture Studio"
    );

    const assignedTask = await TaskService.createTask(nareeExec, {
      title: "Cross-Company Deployment Deliverable",
      assigneeId: "emp_borrowed_nfvs",
      priority: "HIGH",
    });

    let unborrowedBlocked = false;
    try {
      await TaskService.createTask(nareeExec, {
        title: "Unauthorized Unborrowed Assignment",
        assigneeId: "emp_peer_nfvs",
      });
    } catch {
      unborrowedBlocked = true;
    }

    const empTasks = await TaskService.getTasks(borrowedEmpUser, { scope: "my" });
    const empCanReadDetail = await TaskService.getTaskById("tsk_cross_01", borrowedEmpUser);

    let peerBlockedFromDetail = false;
    try {
      await TaskService.getTaskById("tsk_cross_01", peerLenderUser);
    } catch {
      peerBlockedFromDetail = true;
    }

    assert(
      Boolean(borrowedInList) &&
        assignedTask?.assigneeId === "emp_borrowed_nfvs" &&
        unborrowedBlocked &&
        empTasks.tasks?.[0]?.organization?.name === "Naree Foundation" &&
        empCanReadDetail?.organization?.name === "Naree Foundation" &&
        peerBlockedFromDetail &&
        JSON.stringify(capturedGetTasksWhere).includes("emp_borrowed_nfvs"),
      "Test 8: Borrowed cross-company employee appears in Assign To, receives tasks, sees assigning company name, and unborrowed peers stay blocked",
      `inList=${Boolean(borrowedInList)}, unborrowedBlocked=${unborrowedBlocked}, org=${empTasks.tasks?.[0]?.organization?.name}, peerBlocked=${peerBlockedFromDetail}`
    );
  } finally {
    setMockCurrentUser(null);
    (db.approvalRequest as any).findMany = origApprovalFindMany2;
    (db.employee as any).findMany = origEmpFindMany2;
    (db.employee as any).findUnique = origEmpFindUnique2;
    (db.task as any).create = origTaskCreate;
    (db.task as any).findMany = origTaskFindMany;
    (db.task as any).count = origTaskCount;
    (db.task as any).findUnique = origTaskFindUnique;
    (db.notification as any).create = origNotifCreate;
    (db.notification as any).createMany = origNotifCreateMany;
    (db.auditLog as any).create = origAuditCreate2;
  }

  console.log("\n================================================================================");
  console.log(`REGRESSION & CONFIG SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");

  await db.$disconnect();
  if (failed > 0) process.exit(1);
}

runRegressionTests().catch(async (err) => {
  console.error("FATAL TEST ERROR:", err);
  await db.$disconnect().catch(() => {});
  process.exit(1);
});
