import { RbacService } from "../src/services/rbac.service";
import { POST as switchCompanyHandler } from "../src/app/api/auth/switch-company/route";
import { POST as userSettingsHandler } from "../src/app/api/settings/users/route";
import { DELETE as deleteClientHandler } from "../src/app/api/crm/clients/[id]/route";
import { DELETE as deleteCalendarHandler } from "../src/app/api/calendar/[id]/route";
import { DELETE as deleteEmployeeHandler } from "../src/app/api/employees/[id]/route";
import { DELETE as deleteTaskHandler } from "../src/app/api/tasks/[id]/route";
import { SessionManager } from "../src/lib/session-manager";
import { AuthenticatedUser } from "../src/types";
import { NextRequest } from "next/server";
import { db } from "../src/lib/db";

async function runRbacMatrixTests() {
  console.log("================================================================================");
  console.log("   AUTOMATED RBAC & MULTI-COMPANY AUTHORIZATION VERIFICATION MATRIX");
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

  // Define Company Constants
  const ORG_NFVS = "org_nfvs_studio";
  const ORG_NAREE = "org_naree_foundation";

  // Mock User Personas across hierarchy
  const superAdminUser: AuthenticatedUser = {
    id: "usr_superadmin_01",
    email: "superadmin@nfvs.internal",
    roleCode: "SUPER_ADMIN",
    roleName: "Super Administrator",
    roleLevel: 100,
    dataScope: "GLOBAL",
    isActive: true,
    activeCompany: { id: ORG_NFVS, name: "Naree Foundation Venture Studio (NFVS)", code: "NFVS-STUDIO", primaryColor: "#2563eb" },
    memberships: [
      { id: "mem_sa_1", companyId: ORG_NFVS, companyName: "NFVS", companyCode: "NFVS-STUDIO", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "SUPER_ADMIN", roleName: "Super Admin" },
      { id: "mem_sa_2", companyId: ORG_NAREE, companyName: "Naree", companyCode: "NAREE", primaryColor: "#10b981", isPrimary: false, status: "ACTIVE", roleCode: "SUPER_ADMIN", roleName: "Super Admin" },
    ],
    permissions: ["*"],
  };

  const companyA_Admin: AuthenticatedUser = {
    id: "usr_admin_company_a",
    email: "admin@nfvs.in",
    roleCode: "ADMIN",
    roleName: "Administrator",
    roleLevel: 75,
    dataScope: "COMPANY",
    isActive: true,
    activeCompany: { id: ORG_NFVS, name: "Naree Foundation Venture Studio (NFVS)", code: "NFVS-STUDIO", primaryColor: "#2563eb" },
    memberships: [
      { id: "mem_a_1", companyId: ORG_NFVS, companyName: "NFVS", companyCode: "NFVS-STUDIO", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "ADMIN", roleName: "Admin" },
    ],
    employee: {
      id: "emp_admin_a",
      employeeNumber: "NFVS-ADM-001",
      firstName: "Admin",
      lastName: "Studio",
      designation: "Operations Administrator",
      organizationId: ORG_NFVS,
      organizationName: "NFVS",
      companyId: ORG_NFVS,
      companyName: "NFVS",
      departmentName: "Operations",
    },
    permissions: ["employees.employee.delete", "employees.employee.update", "settings:manage"],
  };

  const companyB_Admin: AuthenticatedUser = {
    id: "usr_admin_company_b",
    email: "admin@nf.in",
    roleCode: "ADMIN",
    roleName: "Administrator",
    roleLevel: 75,
    dataScope: "COMPANY",
    isActive: true,
    activeCompany: { id: ORG_NAREE, name: "Naree Foundation", code: "NAREE", primaryColor: "#10b981" },
    memberships: [
      { id: "mem_b_1", companyId: ORG_NAREE, companyName: "Naree Foundation", companyCode: "NAREE", primaryColor: "#10b981", isPrimary: true, status: "ACTIVE", roleCode: "ADMIN", roleName: "Admin" },
    ],
    employee: {
      id: "emp_admin_b",
      employeeNumber: "NF-ADM-001",
      firstName: "Admin",
      lastName: "Foundation",
      designation: "Program Administrator",
      organizationId: ORG_NAREE,
      organizationName: "Naree Foundation",
      companyId: ORG_NAREE,
      companyName: "Naree Foundation",
      departmentName: "Programs",
    },
    permissions: ["employees.employee.delete", "employees.employee.update", "settings:manage"],
  };

  const companyA_Employee: AuthenticatedUser = {
    id: "usr_emp_company_a",
    email: "emp@nfvs.in",
    roleCode: "EMPLOYEE",
    roleName: "Software Engineer",
    roleLevel: 20,
    dataScope: "COMPANY",
    isActive: true,
    activeCompany: { id: ORG_NFVS, name: "Naree Foundation Venture Studio (NFVS)", code: "NFVS-STUDIO", primaryColor: "#2563eb" },
    memberships: [
      { id: "mem_e_1", companyId: ORG_NFVS, companyName: "NFVS", companyCode: "NFVS-STUDIO", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "EMPLOYEE", roleName: "Engineer" },
    ],
    employee: {
      id: "emp_a_001",
      employeeNumber: "NFVS-ENG-050",
      firstName: "Employee",
      lastName: "One",
      designation: "Engineer",
      organizationId: ORG_NFVS,
      organizationName: "NFVS",
      companyId: ORG_NFVS,
      companyName: "NFVS",
      departmentName: "Engineering",
    },
    permissions: ["self:read", "tasks:read"],
  };

  try {
    // Mock db.organization & db.session in-memory for isolated RBAC matrix tests
    const origOrgFindUnique = db.organization?.findUnique;
    const origSessCreate = (db as any).session?.create;
    const origSessFindUnique = (db as any).session?.findUnique;
    const origSessUpdate = (db as any).session?.update;
    const origSessUpdateMany = (db as any).session?.updateMany;
    const mockSessions = new Map<string, any>();

    if (db.organization) {
      db.organization.findUnique = (async (args: any) => {
        if (args?.where?.id === ORG_NAREE) {
          return { id: ORG_NAREE, name: "Naree Foundation", code: "NAREE", primaryColor: "#10b981", status: "ACTIVE" };
        }
        if (args?.where?.id === ORG_NFVS) {
          return { id: ORG_NFVS, name: "Naree Foundation Venture Studio (NFVS)", code: "NFVS-STUDIO", primaryColor: "#2563eb", status: "ACTIVE" };
        }
        return null;
      }) as any;
    }
    if ((db as any).session) {
      (db as any).session.create = async (args: any) => {
        const rec = { id: `rbac_sess_${mockSessions.size + 1}`, ...args.data, createdAt: new Date(), revokedAt: null };
        mockSessions.set(rec.sessionTokenHash, rec);
        return rec;
      };
      (db as any).session.findUnique = async (args: any) => mockSessions.get(args?.where?.sessionTokenHash) || null;
      (db as any).session.update = async (args: any) => {
        const rec = mockSessions.get(args?.where?.sessionTokenHash);
        if (rec && args?.data) Object.assign(rec, args.data);
        return rec;
      };
      (db as any).session.updateMany = async (args: any) => {
        for (const rec of mockSessions.values()) {
          if (rec.userId === args?.where?.userId && rec.revokedAt === null) Object.assign(rec, args.data);
        }
        return { count: 1 };
      };
    }

    // ── TEST 1: Super Admin blocked from modifying operational business data ─────
    let superAdminMutationBlocked = false;
    try {
      RbacService.assertCanModifyBusinessData(superAdminUser);
    } catch (err: any) {
      if (err.message.includes("Operational business records cannot be modified by Super Admin")) {
        superAdminMutationBlocked = true;
      }
    }
    assert(
      superAdminMutationBlocked,
      "Test 1: Super Admin is strictly barred from mutating operational business records",
      "Super Admin was allowed to mutate business data without exception!"
    );

    // ── TEST 2: Non-Super Admin allowed to modify operational records if permitted ─
    let standardUserAllowed = false;
    try {
      RbacService.assertCanModifyBusinessData(companyA_Admin);
      standardUserAllowed = true;
    } catch {}
    assert(
      standardUserAllowed,
      "Test 2: Company Admin is permitted to operate operational business records",
      "Valid business actor was unexpectedly blocked from operational records"
    );

    // ── TEST 3: Cross-Company Client IDOR Deletion Prevention ─────────────────────
    // Company A Admin attempts to delete a Company B client
    let crossCompanyClientBlocked = false;
    const mockClientCompanyB = {
      id: "client_b_999",
      organizationId: ORG_NAREE,
      companyName: "Naree Agro Partner",
    };

    const origClientFind = db.client?.findUnique;
    if (db.client) {
      db.client.findUnique = (async (args: any) => {
        if (args?.where?.id === mockClientCompanyB.id) return mockClientCompanyB;
        return null;
      }) as any;
    }

    // Call DELETE with Company A Admin active
    const deleteClientReq = new NextRequest("http://localhost/api/crm/clients/client_b_999", {
      method: "DELETE",
    });
    // Set mock user for request
    const { setMockCurrentUser } = await import("../src/lib/auth");
    setMockCurrentUser(companyA_Admin);

    const clientRes = await deleteClientHandler(deleteClientReq, {
      params: Promise.resolve({ id: mockClientCompanyB.id }),
    });
    const clientJson = await clientRes.json();
    if (clientRes.status === 403 || clientJson.error?.code === "FORBIDDEN") {
      crossCompanyClientBlocked = true;
    }

    assert(
      crossCompanyClientBlocked,
      "Test 3: Cross-company CRM client deletion is rejected with 403 Forbidden",
      `Expected 403 Forbidden, got status ${clientRes.status}: ${JSON.stringify(clientJson)}`
    );

    // ── TEST 4: Cross-Company Calendar Event IDOR Deletion Prevention ─────────────
    let crossCompanyCalendarBlocked = false;
    const mockEventCompanyB = {
      id: "evt_b_999",
      organizationId: ORG_NAREE,
      title: "Foundation Rural Outreach",
      creatorId: "emp_admin_b",
    };

    if (db.calendarEvent) {
      db.calendarEvent.findUnique = (async (args: any) => {
        if (args?.where?.id === mockEventCompanyB.id) return mockEventCompanyB;
        return null;
      }) as any;
    }

    const deleteCalReq = new NextRequest("http://localhost/api/calendar/evt_b_999", {
      method: "DELETE",
    });
    const calRes = await deleteCalendarHandler(deleteCalReq, {
      params: Promise.resolve({ id: mockEventCompanyB.id }),
    });
    const calJson = await calRes.json();
    if (calRes.status === 403 || calJson.error?.code === "FORBIDDEN") {
      crossCompanyCalendarBlocked = true;
    }

    assert(
      crossCompanyCalendarBlocked,
      "Test 4: Cross-company calendar event deletion is rejected with 403 Forbidden",
      `Expected 403 Forbidden, got status ${calRes.status}: ${JSON.stringify(calJson)}`
    );

    // ── TEST 5: Cross-Company Employee Record IDOR Deletion Prevention ───────────
    let crossCompanyEmployeeBlocked = false;
    const mockEmployeeCompanyB = {
      id: "emp_b_999",
      organizationId: ORG_NAREE,
      firstName: "Sunita",
      lastName: "Patel",
      userId: "usr_b_999",
      roleCode: "EMPLOYEE",
    };

    if (db.employee) {
      db.employee.findUnique = (async (args: any) => {
        if (args?.where?.id === mockEmployeeCompanyB.id) return mockEmployeeCompanyB;
        return null;
      }) as any;
    }

    const deleteEmpReq = new NextRequest("http://localhost/api/employees/emp_b_999", {
      method: "DELETE",
    });
    const empRes = await deleteEmployeeHandler(deleteEmpReq, {
      params: Promise.resolve({ id: mockEmployeeCompanyB.id }),
    });
    const empJson = await empRes.json();
    if (empRes.status === 403 || empJson.error?.code === "FORBIDDEN") {
      crossCompanyEmployeeBlocked = true;
    }

    assert(
      crossCompanyEmployeeBlocked,
      "Test 5: Cross-company employee deletion is rejected with 403 Forbidden",
      `Expected 403 Forbidden, got status ${empRes.status}: ${JSON.stringify(empJson)}`
    );

    // ── TEST 6: Cross-Company Task IDOR Deletion Prevention ──────────────────────
    let crossCompanyTaskBlocked = false;
    const mockTaskCompanyB = {
      id: "task_b_999",
      organizationId: ORG_NAREE,
      title: "Foundation Rural Field Survey",
      creatorId: "emp_admin_b",
    };

    if (db.task) {
      db.task.findUnique = (async (args: any) => {
        if (args?.where?.id === mockTaskCompanyB.id) return mockTaskCompanyB;
        return null;
      }) as any;
    }

    const deleteTaskReq = new NextRequest("http://localhost/api/tasks/task_b_999", {
      method: "DELETE",
    });
    const taskRes = await deleteTaskHandler(deleteTaskReq, {
      params: Promise.resolve({ id: mockTaskCompanyB.id }),
    });
    const taskJson = await taskRes.json();
    if (taskRes.status === 403 || taskJson.error?.code === "FORBIDDEN") {
      crossCompanyTaskBlocked = true;
    }

    assert(
      crossCompanyTaskBlocked,
      "Test 6: Cross-company task deletion is rejected with 403 Forbidden",
      `Expected 403 Forbidden, got status ${taskRes.status}: ${JSON.stringify(taskJson)}`
    );

    // ── TEST 7: Server-side Company Switching verifies membership ─────────────────
    // Company A Employee attempts to switch to Company B (has NO membership)
    setMockCurrentUser(companyA_Employee);

    const switchReqUnauthorized = new NextRequest("http://localhost/api/auth/switch-company", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: ORG_NAREE }),
    });

    const switchRes = await switchCompanyHandler(switchReqUnauthorized);
    const switchJson = await switchRes.json();

    assert(
      switchRes.status === 403 && switchJson.error?.code === "FORBIDDEN",
      "Test 7: Server-side company switch to unauthorized tenant is rejected with 403 Forbidden",
      `Expected 403 Forbidden, got ${switchRes.status}: ${JSON.stringify(switchJson)}`
    );

    // ── TEST 8: Super Admin can switch between all companies ──────────────────────
    setMockCurrentUser(superAdminUser);

    const switchReqSuperAdmin = new NextRequest("http://localhost/api/auth/switch-company", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: ORG_NAREE }),
    });

    const switchSARes = await switchCompanyHandler(switchReqSuperAdmin);
    const switchSAJson = await switchSARes.json();

    assert(
      switchSARes.status === 200 && switchSAJson.success === true,
      "Test 8: Super Admin is authorized to switch between all enterprise companies",
      `Expected 200 OK, got ${switchSARes.status}: ${JSON.stringify(switchSAJson)}`
    );

    // ── TEST 9: Privilege Escalation Attempt (Admin elevating user to Super Admin)
    setMockCurrentUser(companyA_Admin);

    if (db.user) {
      db.user.findUnique = (async (args: any) => ({
        id: args?.where?.id || "usr_target_123",
        role: { code: "EMPLOYEE", name: "Employee" },
      })) as any;
    }
    if (db.role) {
      db.role.findUnique = (async (args: any) => ({
        id: args?.where?.id || "role_super_admin",
        code: "SUPER_ADMIN",
        name: "Super Administrator",
      })) as any;
    }

    const elevateReq = new NextRequest("http://localhost/api/settings/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "UPDATE_ROLE",
        userId: "usr_target_123",
        roleId: "role_super_admin",
      }),
    });

    const elevateRes = await userSettingsHandler(elevateReq);
    const elevateJson = await elevateRes.json();

    assert(
      elevateRes.status === 403 && elevateJson.error?.code === "FORBIDDEN",
      "Test 9: Role escalation attempt (Admin elevating to Super Admin) is blocked with 403 Forbidden",
      `Expected 403 Forbidden, got ${elevateRes.status}: ${JSON.stringify(elevateJson)}`
    );

    // ── TEST 10: Role Change Revokes Active User Sessions Immediately ──────────────
    // Super Admin updates role of user -> user's active sessions must be invalidated
    setMockCurrentUser(superAdminUser);

    // Create an active session for the target user
    const targetSessionToken = await SessionManager.createSession({
      userId: "usr_target_123",
      activeCompanyId: ORG_NFVS,
    });

    // Verify session is active before role update
    const sessionBefore = await SessionManager.validateSession(targetSessionToken);
    assert(
      sessionBefore !== null,
      "Preparation for Test 10: Target user session is valid initially",
      "Failed to establish active target session"
    );

    if (db.role) {
      db.role.findUnique = (async (args: any) => ({
        id: args?.where?.id || "role_manager",
        code: "MANAGER",
        name: "Engineering Manager",
      })) as any;
    }
    if (db.user) {
      db.user.update = (async (args: any) => ({
        id: args?.where?.id,
        role: { code: "MANAGER", name: "Engineering Manager" },
      })) as any;
    }

    const roleChangeReq = new NextRequest("http://localhost/api/settings/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "UPDATE_ROLE",
        userId: "usr_target_123",
        roleId: "role_manager",
      }),
    });

    await userSettingsHandler(roleChangeReq);

    // Verify session is NOW revoked after role change
    const sessionAfter = await SessionManager.validateSession(targetSessionToken);
    assert(
      sessionAfter === null,
      "Test 10: Updating user role immediately revokes all active sessions across devices",
      `Expected session to be null after role update, got: ${JSON.stringify(sessionAfter)}`
    );

    // Restore original functions
    setMockCurrentUser(null);
    if (origClientFind && db.client) db.client.findUnique = origClientFind;
    if (origOrgFindUnique && db.organization) db.organization.findUnique = origOrgFindUnique;
    if ((db as any).session) {
      (db as any).session.create = origSessCreate;
      (db as any).session.findUnique = origSessFindUnique;
      (db as any).session.update = origSessUpdate;
      (db as any).session.updateMany = origSessUpdateMany;
    }
  } catch (err: any) {
    console.error("Test execution exception:", err);
  }

  console.log("\n================================================================================");
  console.log(`RBAC MATRIX SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runRbacMatrixTests().catch(console.error);
