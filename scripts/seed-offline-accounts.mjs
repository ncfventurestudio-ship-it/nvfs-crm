import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";

const DEFAULT_PASSWORD = "Nfvs@2026!";
const ACCOUNT_PASSWORD = "Account@2026!";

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

const PERSONA_CONFIGS = [
  {
    roleCode: "SUPER_ADMIN",
    emailPrefix: "superadmin",
    designation: "Platform Super Administrator",
    deptCode: "EXEC",
    deptName: "Executive Leadership",
    roleLevel: 100,
    roleName: "Super Administrator",
    firstName: "Enterprise",
    lastName: "Superadmin",
    permissions: ["*"],
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "ADMIN",
    emailPrefix: "admin",
    designation: "Platform Administrator",
    deptCode: "EXEC",
    deptName: "Executive Leadership",
    roleLevel: 95,
    roleName: "Platform Administrator",
    firstName: "System",
    lastName: "Admin",
    permissions: ["*"],
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "CEO",
    emailPrefix: "ceo",
    designation: "Chief Executive Officer",
    deptCode: "EXEC",
    deptName: "Executive Leadership",
    roleLevel: 90,
    roleName: "Chief Executive Officer",
    firstName: "Chief",
    lastName: "Executive",
    permissions: ["*"],
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "HR",
    emailPrefix: "hr",
    designation: "Chief Human Resources Officer",
    deptCode: "HR",
    deptName: "Human Resources",
    roleLevel: 50,
    roleName: "Human Resources Officer",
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
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "COO",
    emailPrefix: "coo",
    designation: "Chief Operating Officer",
    deptCode: "OPS",
    deptName: "Operations & Logistics",
    roleLevel: 80,
    roleName: "Chief Operating Officer",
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
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "CFO",
    emailPrefix: "cfo",
    designation: "Chief Financial Officer",
    deptCode: "FIN",
    deptName: "Finance & Accounts",
    roleLevel: 80,
    roleName: "Chief Financial Officer",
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
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "CIO",
    emailPrefix: "cio",
    designation: "Chief Information Officer",
    deptCode: "INTL",
    deptName: "Information & Infrastructure",
    roleLevel: 80,
    roleName: "Chief Information Officer",
    firstName: "Information",
    lastName: "Director",
    permissions: ["*", "tech:read", "cloud:read", "company:switch"],
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "CMO",
    emailPrefix: "cmo",
    designation: "Chief Marketing Officer",
    deptCode: "MKT",
    deptName: "Commercial & Marketing",
    roleLevel: 80,
    roleName: "Chief Marketing Officer",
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
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "CTO",
    emailPrefix: "cto",
    designation: "Chief Technology Officer",
    deptCode: "ENG",
    deptName: "Engineering & Innovation Hub",
    roleLevel: 80,
    roleName: "Chief Technology Officer",
    firstName: "Technology",
    lastName: "Director",
    permissions: ["*", "tech:read", "tech:write", "engineering:read", "company:switch"],
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "DEPARTMENT_HEAD",
    emailPrefix: "depthead",
    designation: "Department Head",
    deptCode: "OPS",
    deptName: "Operations & Department Management",
    roleLevel: 40,
    roleName: "Department Head",
    firstName: "Department",
    lastName: "Head",
    permissions: ["hr:read", "team:manage", "tasks:read", "tasks:write", "company:switch"],
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "MANAGER",
    emailPrefix: "manager",
    designation: "Team Manager",
    deptCode: "HR",
    deptName: "People & Team Operations",
    roleLevel: 30,
    roleName: "Team Manager",
    firstName: "Team",
    lastName: "Manager",
    permissions: ["hr:read", "team:manage", "tasks:read", "tasks:write", "company:switch"],
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "TEAM_LEAD",
    emailPrefix: "teamlead",
    designation: "Team Lead",
    deptCode: "ENG",
    deptName: "Engineering & Innovation Hub",
    roleLevel: 20,
    roleName: "Team Lead",
    firstName: "Team",
    lastName: "Lead",
    permissions: ["tasks:read", "tasks:write", "hr:read", "company:switch"],
    password: DEFAULT_PASSWORD,
  },
  {
    roleCode: "EMPLOYEE",
    emailPrefix: "employee",
    designation: "Staff Contributor",
    deptCode: "GEN",
    deptName: "General Operations",
    roleLevel: 10,
    roleName: "Staff Contributor",
    firstName: "Staff",
    lastName: "Member",
    permissions: [
      "self:read",
      "self:write",
      "tasks:read",
      "attendance:mark",
      "leaves:request",
      "hr:read",
      "company:switch",
    ],
    password: DEFAULT_PASSWORD,
  },
  // Dedicated Account Panel Personas
  {
    roleCode: "EMPLOYEE",
    emailPrefix: "accountant",
    designation: "Senior Accountant & Ledger Specialist",
    deptCode: "FIN",
    deptName: "Finance & Accounts",
    roleLevel: 50,
    roleName: "Senior Accountant",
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
    password: ACCOUNT_PASSWORD,
    secondaryPassword: DEFAULT_PASSWORD,
  },
  {
    roleCode: "EMPLOYEE",
    emailPrefix: "accounts",
    designation: "Financial Controller & Accounts Lead",
    deptCode: "FIN",
    deptName: "Finance & Accounts",
    roleLevel: 50,
    roleName: "Financial Controller",
    firstName: "Accounts",
    lastName: "Controller",
    permissions: [
      "*",
      "finance:read",
      "finance:write",
      "accounts:read",
      "accounts:write",
      "payroll:read",
      "company:switch",
    ],
    password: ACCOUNT_PASSWORD,
    secondaryPassword: DEFAULT_PASSWORD,
  },
];

async function main() {
  const defaultHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);
  const accountHash = await bcrypt.hash(ACCOUNT_PASSWORD, 10);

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

  // 1. First add/update existing employees with valid defaultHash
  for (const emp of existingEmployees) {
    const isAccountant =
      (emp.designation || "").toLowerCase().includes("account") ||
      emp.email.startsWith("account");

    const pwHash = isAccountant ? accountHash : defaultHash;
    const prevPwHash = defaultHash;

    const updated = {
      ...emp,
      passwordHash: pwHash,
      previousPasswordHash: prevPwHash,
      user: emp.user
        ? {
            ...emp.user,
            passwordHash: pwHash,
            previousPasswordHash: prevPwHash,
            isActive: true,
          }
        : {
            id: `usr_${emp.id}`,
            email: emp.email,
            isActive: true,
            passwordHash: pwHash,
            previousPasswordHash: prevPwHash,
            role: { code: emp.designation ? "EMPLOYEE" : "EMPLOYEE", name: emp.designation || "Staff" },
          },
    };
    employeeMap.set(emp.email.toLowerCase(), updated);
  }

  // Also ensure superadmin@nfvs.internal has defaultHash
  if (employeeMap.has("superadmin@nfvs.internal")) {
    const sa = employeeMap.get("superadmin@nfvs.internal");
    sa.passwordHash = defaultHash;
    sa.previousPasswordHash = defaultHash;
    if (sa.user) {
      sa.user.passwordHash = defaultHash;
      sa.user.previousPasswordHash = defaultHash;
    }
  }

  // 2. Generate per-company personas for NFVS and NAREE
  for (const [companyType, company, domain] of [
    ["NFVS", ORG_NFVS_STUDIO, "nfvs.in"],
    ["NAREE", ORG_NAREE_FOUNDATION, "nf.in"],
  ]) {
    for (const persona of PERSONA_CONFIGS) {
      const email = `${persona.emailPrefix}@${domain}`;
      if (employeeMap.has(email)) continue; // keep existing if customized

      const isAccount = persona.emailPrefix === "accountant" || persona.emailPrefix === "accounts";
      const pwHash = isAccount ? accountHash : defaultHash;
      const prevPwHash = defaultHash;

      const empId = `emp_${companyType.toLowerCase()}_${persona.emailPrefix}`;
      const userId = `usr_${companyType.toLowerCase()}_${persona.emailPrefix}`;
      const empNumber = `${companyType}-${persona.deptCode}-${isAccount ? "099" : "001"}`;

      const newEmp = {
        id: empId,
        organizationId: company.id,
        employeeNumber: empNumber,
        firstName: persona.firstName,
        lastName: persona.lastName,
        email,
        phone: "+91 98200 45120",
        designation: persona.designation,
        departmentId: `dept_${persona.deptCode.toLowerCase()}`,
        department: {
          id: `dept_${persona.deptCode.toLowerCase()}`,
          name: persona.deptName,
          code: persona.deptCode,
        },
        organization: company,
        employmentType: "FULL_TIME",
        employmentStatus: "ACTIVE",
        workMode: "HYBRID",
        location: companyType === "NFVS" ? "Headquarters (Mumbai)" : "Headquarters (Pune)",
        hireDate: "2024-01-01T00:00:00.000Z",
        emergencyContact: `${persona.firstName} Next of Kin (+91 98200 99887)`,
        onboardingStatus: "COMPLETED",
        profileCompletion: 100,
        passwordHash: pwHash,
        previousPasswordHash: prevPwHash,
        user: {
          id: userId,
          email,
          isActive: true,
          passwordHash: pwHash,
          previousPasswordHash: prevPwHash,
          role: {
            code: persona.roleCode,
            name: persona.roleName,
            level: persona.roleLevel,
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
      };

      employeeMap.set(email, newEmp);
    }
  }

  const finalEmployees = Array.from(employeeMap.values());
  fs.writeFileSync(existingFile, JSON.stringify(finalEmployees, null, 2), "utf8");

  console.log(`✅ Successfully seeded ${finalEmployees.length} accounts in ${existingFile}`);
  console.log(`\nDefault CRM Password: ${DEFAULT_PASSWORD}`);
  console.log(`Dedicated Account Panel Password: ${ACCOUNT_PASSWORD}\n`);
}

main().catch(console.error);
