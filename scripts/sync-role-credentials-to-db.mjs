import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { ROLE_CREDENTIALS, DEVELOPER_CREDENTIALS } from "./generate-all-role-credentials.mjs";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DIRECT_URL || process.env.DATABASE_URL,
    },
  },
});

async function ensureUniqueEmployeeNumber(desiredNumber) {
  const existing = await prisma.employee.findUnique({
    where: { employeeNumber: desiredNumber },
    select: { id: true },
  });
  if (!existing) return desiredNumber;
  return `${desiredNumber}-${Math.floor(100 + Math.random() * 900)}`;
}

async function upsertAccount({
  email,
  passwordHash,
  roleId,
  organizationId,
  departmentId,
  employeeNumber,
  firstName,
  lastName,
  designation,
  location,
  preserveExistingNames = true,
}) {
  const normalizedEmail = email.toLowerCase().trim();

  let user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: { employee: true },
  });

  if (user) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        roleId,
        isActive: true,
      },
      include: { employee: true },
    });
  } else {
    user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        roleId,
        isActive: true,
      },
      include: { employee: true },
    });
  }

  let employee = user.employee;
  if (!employee) {
    employee = await prisma.employee.findUnique({
      where: { email: normalizedEmail },
    });
  }

  if (employee) {
    await prisma.employee.update({
      where: { id: employee.id },
      data: {
        userId: user.id,
        employmentStatus: "ACTIVE",
        ...(preserveExistingNames ? {} : { firstName, lastName }),
        designation: designation || employee.designation,
      },
    });
  } else {
    const safeEmpNum = await ensureUniqueEmployeeNumber(employeeNumber);
    await prisma.employee.create({
      data: {
        organizationId,
        departmentId: departmentId || null,
        userId: user.id,
        employeeNumber: safeEmpNum,
        firstName,
        lastName,
        email: normalizedEmail,
        phone: "+91 98200 45120",
        designation,
        employmentType: "FULL_TIME",
        employmentStatus: "ACTIVE",
        workMode: "HYBRID",
        location,
        hireDate: new Date("2024-01-01T00:00:00.000Z"),
        onboardingStatus: "COMPLETED",
        profileCompletion: 100,
      },
    });
  }

  await prisma.userCompanyMembership.upsert({
    where: {
      userId_organizationId: {
        userId: user.id,
        organizationId,
      },
    },
    update: {
      roleId,
      status: "ACTIVE",
    },
    create: {
      userId: user.id,
      organizationId,
      roleId,
      isPrimary: true,
      status: "ACTIVE",
    },
  });

  return user;
}

async function main() {
  console.log("================================================================================");
  console.log("   SYNCHRONIZING ROLE & DEVELOPER CREDENTIALS TO POSTGRESQL DATABASE");
  console.log("================================================================================\n");

  const orgs = await prisma.organization.findMany();
  const orgByCode = Object.fromEntries(orgs.map((o) => [o.code, o]));
  const nfvsOrg = orgByCode["NFVS"];
  const nareeOrg = orgByCode["NAREE"];

  if (!nfvsOrg || !nareeOrg) {
    throw new Error(`Missing required organizations NFVS/NAREE in database. Found: ${orgs.map((o) => o.code).join(", ")}`);
  }

  const roles = await prisma.role.findMany();
  const roleByCode = Object.fromEntries(roles.map((r) => [r.code, r]));

  const depts = await prisma.department.findMany();
  const findDeptId = (orgId, code) =>
    depts.find((d) => d.organizationId === orgId && d.code === code)?.id ||
    depts.find((d) => d.organizationId === orgId)?.id ||
    null;

  // Pre-hash role passwords
  const roleHashes = {};
  for (const [roleKey, spec] of Object.entries(ROLE_CREDENTIALS)) {
    roleHashes[roleKey] = await bcrypt.hash(spec.password, 10);
  }

  let syncedCount = 0;

  // 1. Sync NFVS (@nfvs.in) and NAREE (@nf.in) role accounts
  for (const [companyType, org, domain, location] of [
    ["NFVS", nfvsOrg, "nfvs.in", "Headquarters (Mumbai)"],
    ["NAREE", nareeOrg, "nf.in", "Headquarters (Pune)"],
  ]) {
    for (const [roleKey, spec] of Object.entries(ROLE_CREDENTIALS)) {
      const email = `${spec.emailPrefix}@${domain}`;
      const effectiveRoleCode = roleKey === "ACCOUNTANT" ? "EMPLOYEE" : roleKey;
      const role = roleByCode[effectiveRoleCode];
      if (!role) {
        console.warn(`⚠️ Skipping ${email}: role ${effectiveRoleCode} not found in DB`);
        continue;
      }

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

      const empNum = `${companyType}-${spec.emailPrefix.toUpperCase()}-001`;
      await upsertAccount({
        email,
        passwordHash: roleHashes[roleKey],
        roleId: role.id,
        organizationId: org.id,
        departmentId: findDeptId(org.id, spec.deptCode),
        employeeNumber: empNum,
        firstName,
        lastName,
        designation,
        location,
      });
      syncedCount++;
      console.log(`  ✓ Synced ${email.padEnd(28)} [${effectiveRoleCode}]`);

      if (roleKey === "ACCOUNTANT") {
        const altEmail = `accounts@${domain}`;
        await upsertAccount({
          email: altEmail,
          passwordHash: roleHashes[roleKey],
          roleId: role.id,
          organizationId: org.id,
          departmentId: findDeptId(org.id, spec.deptCode),
          employeeNumber: `${companyType}-ACCOUNTS-001`,
          firstName,
          lastName,
          designation: "Financial Controller & Accounts Lead",
          location,
        });
        syncedCount++;
        console.log(`  ✓ Synced ${altEmail.padEnd(28)} [${effectiveRoleCode}]`);
      }
    }
  }

  // 2. Sync Global Super Admin (superadmin@nfvs.internal)
  if (roleByCode["SUPER_ADMIN"]) {
    await upsertAccount({
      email: "superadmin@nfvs.internal",
      passwordHash: roleHashes["SUPER_ADMIN"],
      roleId: roleByCode["SUPER_ADMIN"].id,
      organizationId: nfvsOrg.id,
      departmentId: findDeptId(nfvsOrg.id, "EXEC"),
      employeeNumber: "NFVS-SA-001",
      firstName: "Chief",
      lastName: "Superadmin",
      designation: "Chief Executive Superadmin",
      location: "Headquarters (Mumbai)",
    });
    syncedCount++;
    console.log(`  ✓ Synced ${"superadmin@nfvs.internal".padEnd(28)} [SUPER_ADMIN]`);
  }

  // 3. Sync Developer / Personal Accounts
  for (const [devEmail, devSpec] of Object.entries(DEVELOPER_CREDENTIALS)) {
    const role = roleByCode[devSpec.roleCode];
    if (!role) {
      console.warn(`⚠️ Skipping ${devEmail}: role ${devSpec.roleCode} not found in DB`);
      continue;
    }
    const devHash = await bcrypt.hash(devSpec.password, 10);
    const localPart = devEmail.split("@")[0].replace(/[^a-zA-Z0-9]/g, "").slice(0, 10).toUpperCase();
    await upsertAccount({
      email: devEmail,
      passwordHash: devHash,
      roleId: role.id,
      organizationId: nfvsOrg.id,
      departmentId: findDeptId(nfvsOrg.id, "ENG"),
      employeeNumber: `NFVS-DEV-${localPart}`,
      firstName: devEmail.split("@")[0],
      lastName: "Developer",
      designation: devSpec.designation,
      location: "Headquarters (Mumbai)",
    });
    syncedCount++;
    console.log(`  ✓ Synced ${devEmail.padEnd(28)} [${devSpec.roleCode}]`);
  }

  console.log(`\n✅ Successfully synchronized ${syncedCount} accounts into PostgreSQL!`);
}

main()
  .catch((err) => {
    console.error("FATAL ERROR SYNCING DB CREDENTIALS:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
