import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import bcrypt from "bcryptjs";

// Role-specific fresh passwords
export const ROLE_CREDENTIALS = {
  SUPER_ADMIN: {
    password: "SuperAdmin#2026!",
    emailPrefix: "superadmin",
    roleName: "Platform Super Administrator",
    designation: "Platform Super Administrator",
    deptCode: "EXEC",
    deptName: "Executive Leadership",
    roleLevel: 100,
    empNumSuffix: "001",
    firstName: "Enterprise",
    lastName: "Superadmin",
    permissions: ["*"],
  },
  ADMIN: {
    password: "PlatformAdmin#2026!",
    emailPrefix: "admin",
    roleName: "Platform Administrator",
    designation: "Platform Administrator",
    deptCode: "EXEC",
    deptName: "Executive Leadership",
    roleLevel: 95,
    empNumSuffix: "002",
    firstName: "System",
    lastName: "Admin",
    permissions: ["*"],
  },
  CHAIRPERSON: {
    password: "Chairperson#2026!",
    emailPrefix: "chairperson",
    roleName: "Chairperson",
    designation: "Chairperson & Board Executive",
    deptCode: "BOARD",
    deptName: "Executive Board",
    roleLevel: 98,
    empNumSuffix: "001",
    firstName: "Board",
    lastName: "Chairperson",
    permissions: ["*"],
  },
  CEO: {
    password: "ChiefExec#2026!",
    emailPrefix: "ceo",
    roleName: "Chief Executive Officer",
    designation: "Chief Executive Officer",
    deptCode: "EXEC",
    deptName: "Executive Leadership",
    roleLevel: 90,
    empNumSuffix: "003",
    firstName: "Chief",
    lastName: "Executive",
    permissions: ["*"],
  },
  COO: {
    password: "ChiefOps#2026!",
    emailPrefix: "coo",
    roleName: "Chief Operating Officer",
    designation: "Chief Operating Officer",
    deptCode: "OPS",
    deptName: "Operations & Logistics",
    roleLevel: 80,
    empNumSuffix: "001",
    firstName: "Operations",
    lastName: "Director",
    permissions: [
      "*",
      "operations:read",
      "operations:write",
      "inventory:read",
      "inventory:write",
      "hr:read",
      "company:switch",
    ],
  },
  CFO: {
    password: "ChiefFinance#2026!",
    emailPrefix: "cfo",
    roleName: "Chief Financial Officer",
    designation: "Chief Financial Officer",
    deptCode: "FIN",
    deptName: "Finance & Accounts",
    roleLevel: 80,
    empNumSuffix: "001",
    firstName: "Finance",
    lastName: "Director",
    permissions: [
      "*",
      "finance:read",
      "finance:write",
      "accounts:read",
      "accounts:write",
      "payroll:read",
      "payroll:write",
      "hr:read",
      "company:switch",
    ],
  },
  CTO: {
    password: "ChiefTech#2026!",
    emailPrefix: "cto",
    roleName: "Chief Technology Officer",
    designation: "Chief Technology Officer",
    deptCode: "ENG",
    deptName: "Engineering & Innovation Hub",
    roleLevel: 80,
    empNumSuffix: "001",
    firstName: "Technology",
    lastName: "Director",
    permissions: ["*", "tech:read", "tech:write", "engineering:read", "company:switch"],
  },
  CIO: {
    password: "ChiefInfo#2026!",
    emailPrefix: "cio",
    roleName: "Chief Information Officer",
    designation: "Chief Information Officer",
    deptCode: "INTL",
    deptName: "Information & Infrastructure",
    roleLevel: 80,
    empNumSuffix: "001",
    firstName: "Information",
    lastName: "Director",
    permissions: ["*", "tech:read", "cloud:read", "company:switch"],
  },
  CMO: {
    password: "ChiefMarket#2026!",
    emailPrefix: "cmo",
    roleName: "Chief Marketing Officer",
    designation: "Chief Marketing Officer",
    deptCode: "MKT",
    deptName: "Commercial & Marketing",
    roleLevel: 80,
    empNumSuffix: "001",
    firstName: "Marketing",
    lastName: "Director",
    permissions: [
      "*",
      "crm:read",
      "crm:write",
      "leads:read",
      "leads:write",
      "marketing:read",
      "company:switch",
    ],
  },
  HR: {
    password: "HrOperations#2026!",
    emailPrefix: "hr",
    roleName: "Human Resources Officer",
    designation: "HR Operations Lead",
    deptCode: "HR",
    deptName: "Human Resources",
    roleLevel: 50,
    empNumSuffix: "001",
    firstName: "Sayali",
    lastName: "Kale",
    permissions: [
      "*",
      "hr:read",
      "hr:write",
      "hr:payroll:view",
      "hr:payroll:manage",
      "hr:leave:approve",
      "employees.employee.create",
      "employees.employee.read",
      "employees.employee.write",
      "employees.employee.delete",
      "company:switch",
    ],
  },
  DEPARTMENT_HEAD: {
    password: "DeptHead#2026!",
    emailPrefix: "depthead",
    roleName: "Department Head",
    designation: "Department Head",
    deptCode: "OPS",
    deptName: "Operations & Department Management",
    roleLevel: 40,
    empNumSuffix: "010",
    firstName: "Department",
    lastName: "Head",
    permissions: ["hr:read", "team:manage", "tasks:read", "tasks:write", "company:switch"],
  },
  MANAGER: {
    password: "TeamManager#2026!",
    emailPrefix: "manager",
    roleName: "Team Manager",
    designation: "Team Manager",
    deptCode: "HR",
    deptName: "People & Team Operations",
    roleLevel: 30,
    empNumSuffix: "010",
    firstName: "Team",
    lastName: "Manager",
    permissions: ["hr:read", "team:manage", "tasks:read", "tasks:write", "company:switch"],
  },
  TEAM_LEAD: {
    password: "TeamLead#2026!",
    emailPrefix: "teamlead",
    roleName: "Team Lead",
    designation: "Team Lead",
    deptCode: "ENG",
    deptName: "Engineering & Innovation Hub",
    roleLevel: 20,
    empNumSuffix: "010",
    firstName: "Team",
    lastName: "Lead",
    permissions: ["tasks:read", "tasks:write", "hr:read", "company:switch"],
  },
  EMPLOYEE: {
    password: "Employee#2026!",
    emailPrefix: "employee",
    roleName: "Staff Contributor",
    designation: "Staff Contributor",
    deptCode: "GEN",
    deptName: "General Operations",
    roleLevel: 10,
    empNumSuffix: "001",
    firstName: "Staff",
    lastName: "Contributor",
    permissions: [
      "self:read",
      "self:write",
      "tasks:read",
      "attendance:mark",
      "leaves:request",
      "hr:read",
      "company:switch",
    ],
  },
  ACCOUNTANT: {
    password: "Accountant#2026!",
    emailPrefix: "accountant",
    roleName: "Senior Accountant",
    designation: "Senior Accountant & Ledger Specialist",
    deptCode: "FIN",
    deptName: "Finance & Accounts",
    roleLevel: 50,
    empNumSuffix: "099",
    firstName: "Chief",
    lastName: "Accountant",
    permissions: [
      "*",
      "finance:read",
      "finance:write",
      "accounts:read",
      "accounts:write",
      "payroll:read",
      "company:switch",
    ],
  },
};

export const DEVELOPER_CREDENTIALS = {
  "atharvnarawade@gmail.com": {
    password: "Atharva#2026!",
    designation: "Lead Systems Architect & Core Developer",
    roleCode: "SUPER_ADMIN",
    roleName: "Super Administrator",
    roleLevel: 100,
  },
  "prasadpilke23@gmail.com": {
    password: "DevOps#2026!",
    designation: "Senior DevOps & Infrastructure Engineer",
    roleCode: "ADMIN",
    roleName: "Platform Administrator",
    roleLevel: 95,
  },
  "gourisjadhav2006@gmail.com": {
    password: "Engineer#2026!",
    designation: "Software Development Engineer",
    roleCode: "EMPLOYEE",
    roleName: "Staff Contributor",
    roleLevel: 20,
  },
};

const ORG_NFVS_STUDIO = {
  id: "org_nfvs_studio",
  name: "Naree Foundation Venture Studio (NFVS)",
  code: "NFVS-STUDIO",
  primaryColor: "#2563eb",
  secondaryColor: "#1e40af",
  industry: "Technology & Venture Studio",
  currency: "INR",
  status: "ACTIVE",
};

const ORG_NAREE_FOUNDATION = {
  id: "org_naree_foundation",
  name: "Naree Foundation",
  code: "NAREE",
  primaryColor: "#10b981",
  secondaryColor: "#059669",
  industry: "Social Impact & Community Empowerment",
  currency: "INR",
  status: "ACTIVE",
};

const FALLBACK_BACKUP_PASSWORD = "Nfvs@2026!";

async function run() {
  console.log("================================================================================");
  console.log("   GENERATING FRESH SECURE CREDENTIALS FOR EVERY ROLE & ENTERPRISE TENANT");
  console.log("================================================================================\n");

  const backupHash = await bcrypt.hash(FALLBACK_BACKUP_PASSWORD, 10);
  const existingFile = path.join(process.cwd(), "src", "data", "employees.json");

  let existingEmployees = [];
  if (fs.existsSync(existingFile)) {
    try {
      existingEmployees = JSON.parse(fs.readFileSync(existingFile, "utf8"));
    } catch {
      existingEmployees = [];
    }
  }

  const employeeMap = new Map();
  for (const emp of existingEmployees) {
    employeeMap.set(emp.email.toLowerCase(), emp);
  }

  // Pre-calculate hashes for each role
  const roleHashes = {};
  for (const [key, spec] of Object.entries(ROLE_CREDENTIALS)) {
    roleHashes[key] = await bcrypt.hash(spec.password, 10);
  }

  // 1. Generate/Update records for NFVS and NAREE
  for (const [companyType, company, domain, location] of [
    ["NFVS", ORG_NFVS_STUDIO, "nfvs.in", "Headquarters (Mumbai)"],
    ["NAREE", ORG_NAREE_FOUNDATION, "nf.in", "Headquarters (Pune)"],
  ]) {
    for (const [roleKey, spec] of Object.entries(ROLE_CREDENTIALS)) {
      const email = `${spec.emailPrefix}@${domain}`;
      const pwHash = roleHashes[roleKey];
      const empId = `emp_${companyType.toLowerCase()}_${spec.emailPrefix}`;
      const userId = `usr_${companyType.toLowerCase()}_${spec.emailPrefix}`;
      const empNumber = `${companyType}-${spec.deptCode}-${spec.empNumSuffix}`;

      let firstName = spec.firstName;
      let lastName = spec.lastName;
      let designation = spec.designation;

      if (roleKey === "HR" && companyType === "NAREE") {
        firstName = "Pooja";
        lastName = "Sharma";
        designation = "HR Operations Officer";
      } else if (roleKey === "CEO" && companyType === "NAREE") {
        firstName = "Sunita";
        lastName = "Patel";
        designation = "Executive Director";
      }

      const existing = employeeMap.get(email) || {};

      const employeeRecord = {
        ...existing,
        id: existing.id || empId,
        organizationId: company.id,
        employeeNumber: existing.employeeNumber || empNumber,
        firstName: existing.firstName || firstName,
        lastName: existing.lastName || lastName,
        email,
        phone: existing.phone || "+91 98200 45120",
        designation,
        departmentId: `dept_${spec.deptCode.toLowerCase()}`,
        department: {
          id: `dept_${spec.deptCode.toLowerCase()}`,
          name: spec.deptName,
          code: spec.deptCode,
        },
        organization: company,
        employmentType: "FULL_TIME",
        employmentStatus: "ACTIVE",
        workMode: "HYBRID",
        location,
        hireDate: existing.hireDate || "2024-01-01T00:00:00.000Z",
        emergencyContact: `${firstName} Next of Kin (+91 98200 99887)`,
        onboardingStatus: "COMPLETED",
        profileCompletion: 100,
        passwordHash: pwHash,
        previousPasswordHash: backupHash,
        user: {
          id: existing.user?.id || userId,
          email,
          isActive: true,
          passwordHash: pwHash,
          previousPasswordHash: backupHash,
          role: {
            code: roleKey === "ACCOUNTANT" ? "EMPLOYEE" : roleKey,
            name: spec.roleName,
            level: spec.roleLevel,
          },
        },
        assignedTasks: existing.assignedTasks || [],
        operationAssignments: existing.operationAssignments || [],
        onDutyAssignments: existing.onDutyAssignments || [],
        isFree: true,
        activeTasksCount: 0,
        activeOpsCount: 0,
        createdAt: existing.createdAt || "2024-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      };

      employeeMap.set(email, employeeRecord);

      // If accountant, also register accounts@domain as an alias
      if (roleKey === "ACCOUNTANT") {
        const altEmail = `accounts@${domain}`;
        const altEmpId = `emp_${companyType.toLowerCase()}_accounts`;
        const altUserId = `usr_${companyType.toLowerCase()}_accounts`;
        employeeMap.set(altEmail, {
          ...employeeRecord,
          id: altEmpId,
          email: altEmail,
          employeeNumber: `${companyType}-${spec.deptCode}-100`,
          designation: "Financial Controller & Accounts Lead",
          user: {
            ...employeeRecord.user,
            id: altUserId,
            email: altEmail,
          },
        });
      }
    }
  }

  // 2. Global Core Super Admin (internal)
  const saHash = roleHashes["SUPER_ADMIN"];
  const saEmail = "superadmin@nfvs.internal";
  const existingSa = employeeMap.get(saEmail) || {};
  employeeMap.set(saEmail, {
    ...existingSa,
    id: existingSa.id || "emp_superadmin_internal",
    organizationId: ORG_NFVS_STUDIO.id,
    employeeNumber: "NFVS-SA-001",
    firstName: "Chief",
    lastName: "Superadmin",
    email: saEmail,
    designation: "Chief Executive Superadmin",
    departmentId: "dept_exec",
    department: { id: "dept_exec", name: "Executive Leadership", code: "EXEC" },
    organization: ORG_NFVS_STUDIO,
    employmentType: "FULL_TIME",
    employmentStatus: "ACTIVE",
    workMode: "HYBRID",
    location: "Headquarters (Mumbai)",
    passwordHash: saHash,
    previousPasswordHash: backupHash,
    user: {
      id: existingSa.user?.id || "usr_superadmin_internal",
      email: saEmail,
      isActive: true,
      passwordHash: saHash,
      previousPasswordHash: backupHash,
      role: {
        code: "SUPER_ADMIN",
        name: "Platform Super Administrator",
        level: 100,
      },
    },
    assignedTasks: [],
    operationAssignments: [],
    onDutyAssignments: [],
    isFree: true,
    activeTasksCount: 0,
    activeOpsCount: 0,
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: new Date().toISOString(),
  });

  // 3. Developer / Personal Accounts
  for (const [devEmail, devSpec] of Object.entries(DEVELOPER_CREDENTIALS)) {
    const devHash = await bcrypt.hash(devSpec.password, 10);
    const existingDev = employeeMap.get(devEmail.toLowerCase());
    if (existingDev) {
      existingDev.passwordHash = devHash;
      existingDev.previousPasswordHash = backupHash;
      existingDev.designation = devSpec.designation;
      if (existingDev.user) {
        existingDev.user.passwordHash = devHash;
        existingDev.user.previousPasswordHash = backupHash;
        existingDev.user.isActive = true;
        existingDev.user.role = {
          code: devSpec.roleCode,
          name: devSpec.roleName,
          level: devSpec.roleLevel,
        };
      }
      employeeMap.set(devEmail.toLowerCase(), existingDev);
    }
  }

  // Write updated employees.json
  const finalEmployees = Array.from(employeeMap.values());
  fs.writeFileSync(existingFile, JSON.stringify(finalEmployees, null, 2), "utf8");

  console.log(`✅ Successfully provisioned ${finalEmployees.length} total active accounts in ${existingFile}!\n`);

  console.log("================================================================================");
  console.log("   CREDENTIALS MATRIX SUMMARY");
  console.log("================================================================================");
  for (const [roleKey, spec] of Object.entries(ROLE_CREDENTIALS)) {
    console.log(`[${roleKey.padEnd(16)}] NFVS: ${spec.emailPrefix}@nfvs.in | NAREE: ${spec.emailPrefix}@nf.in | Password: ${spec.password}`);
  }
  for (const [devEmail, devSpec] of Object.entries(DEVELOPER_CREDENTIALS)) {
    console.log(`[DEV ACCOUNT    ] Email: ${devEmail} | Password: ${devSpec.password}`);
  }
}

const isMainModule =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  run().catch((err) => {
    console.error("FATAL ERROR IN SCRIPT:", err);
    process.exit(1);
  });
}
