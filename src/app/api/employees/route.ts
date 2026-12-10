import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser, hashPassword, generateSecureTemporaryPassword, isOfflineDevAuthEnabled } from "@/lib/auth";
import { resolvePublicAppUrl } from "@/lib/app-url";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { AuditService } from "@/services/audit.service";
import { RbacService } from "@/services/rbac.service";
import { EmailService } from "@/services/email.service";
import { CrossCompanyResourceService } from "@/services/cross-company-resource.service";
import { generateAndStoreEmployeeIdCard } from "@/lib/id-card-template-server";
import { DEFAULT_CORPORATE_OFFICE_ADDRESS } from "@/lib/id-card-template";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

function sanitizeEmployeeResponse(emp: any) {
  if (!emp) return emp;
  const clone = { ...emp };
  delete clone.loginPassword;
  delete clone.passwordHash;
  if (clone.user) {
    clone.user = { ...clone.user };
    delete clone.user.loginPassword;
    delete clone.user.passwordHash;
  }
  return clone;
}

const createEmployeeSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
  email: z.string().email("Valid corporate email required"),
  phone: z.string().optional(),
  dateOfBirth: z.string().optional().nullable(),
  aadhaarNumber: z.string().optional().nullable(),
  designation: z.string().min(1, "Designation is required"),
  departmentId: z.string().min(1, "Department is required"),
  managerId: z.string().optional().nullable(),
  employmentType: z.enum(["FULL_TIME", "CONTRACT", "PART_TIME", "INTERN"]).default("FULL_TIME"),
  workMode: z.enum(["ON_SITE", "REMOTE", "HYBRID"]).default("ON_SITE"),
  location: z.string().default("Headquarters (Mumbai)"),
  emergencyContact: z.string().optional(),
  hireDate: z.string().default(() => new Date().toISOString()),
  // CRM System Portal Credentials
  createSystemAccount: z.boolean().default(true),
  loginPassword: z.string().optional(),
  roleCode: z.string().default("EMPLOYEE"),
  immediateActive: z.boolean().default(false),
  // ID Card Template & Drive Auto-Generation
  salutation: z.string().optional().default(""),
  bloodGroup: z.string().optional().nullable(),
  validUpto: z.string().optional().nullable(),
  corporateOfficeAddress: z.string().optional().nullable(),
  idCardRefNo: z.string().optional().nullable(),
  idCardDepartment: z.string().optional().nullable(),
  autoGenerateIdCard: z.boolean().optional().default(true),
  idCardPngBase64: z.string().optional().nullable(),
  clientPreviewEmpId: z.string().optional().nullable(),
});

import { EmployeeStore } from "@/lib/employee-store";

function withDbTimeout<T>(promise: Promise<T>, ms = 10000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("Database operation timed out")), ms)
    ),
  ]);
}

export async function GET(req: NextRequest) {
  let targetOrgId: string | null | undefined = null;
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    const { searchParams } = new URL(req.url);
    const requestedOrgId = searchParams.get("organizationId") || req.headers.get("x-company-id");
    targetOrgId = resolveAuthorizedOrgId(user, requestedOrgId);

    const search = searchParams.get("search") || "";
    const departmentId = searchParams.get("departmentId") || undefined;
    const status = searchParams.get("status") || undefined;
    const designation = searchParams.get("designation") || undefined;
    const page = Math.max(Number(searchParams.get("page") || 1), 1);
    const limit = Math.min(Number(searchParams.get("limit") || 50), 1000);
    const skip = (page - 1) * limit;

    const where: any = {};

    if (targetOrgId) {
      where.organizationId = targetOrgId;
    }

    if (search) {
      where.OR = [
        { firstName: { contains: search } },
        { lastName: { contains: search } },
        { email: { contains: search } },
        { employeeNumber: { contains: search } },
        { designation: { contains: search } },
      ];
    }

    if (departmentId && departmentId !== "ALL") {
      where.departmentId = departmentId;
    }

    if (status && status !== "ALL") {
      where.employmentStatus = status;
    }

    if (designation && designation !== "ALL") {
      where.designation = designation;
    }

    const isLite = searchParams.get("lite") === "true" || searchParams.get("select") === "dropdown";

    let rawEmployees: any[] = [];
    let totalCount = 0;
    let dbSuccess = false;

    try {
      if (isLite) {
        const [liteEmployees, activeSecondments] = await withDbTimeout(
          Promise.all([
            db.employee.findMany({
              where,
              take: limit,
              orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                designation: true,
                departmentId: true,
                organizationId: true,
                managerId: true,
                department: { select: { id: true, name: true, code: true } },
                organization: { select: { id: true, name: true, code: true } },
                user: { select: { email: true, role: { select: { code: true, level: true } } } },
                assignedTasks: {
                  where: { status: { in: ["TODO", "IN_PROGRESS"] } },
                  select: { id: true },
                },
              },
            }),
            targetOrgId && !departmentId
              ? CrossCompanyResourceService.getActiveSecondmentsForBorrowingOrg(targetOrgId)
              : Promise.resolve([]),
          ]),
          10000
        );

        const existingIds = new Set(liteEmployees.map((e) => e.id));
        const missingBorrowedIds = activeSecondments
          .map((s) => s.employeeId)
          .filter((id) => !existingIds.has(id));

        const borrowedEmployees =
          missingBorrowedIds.length > 0
            ? await withDbTimeout(
                db.employee.findMany({
                  where: {
                    id: { in: missingBorrowedIds },
                    employmentStatus: "ACTIVE",
                    ...(search
                      ? {
                          OR: [
                            { firstName: { contains: search } },
                            { lastName: { contains: search } },
                            { designation: { contains: search } },
                          ],
                        }
                      : {}),
                  },
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    designation: true,
                    departmentId: true,
                    organizationId: true,
                    managerId: true,
                    department: { select: { id: true, name: true, code: true } },
                    organization: { select: { id: true, name: true, code: true } },
                    user: { select: { email: true, role: { select: { code: true, level: true } } } },
                    assignedTasks: {
                      where: { status: { in: ["TODO", "IN_PROGRESS"] } },
                      select: { id: true },
                    },
                  },
                }),
                10000
              )
            : [];

        const secondmentByEmpId = new Map(activeSecondments.map((s) => [s.employeeId, s]));
        const formattedLite = [
          ...liteEmployees.map((emp) => ({
            ...emp,
            isFree: emp.assignedTasks.length === 0,
            isCrossCompany: false,
          })),
          ...borrowedEmployees.map((emp) => {
            const sec = secondmentByEmpId.get(emp.id);
            return {
              ...emp,
              isFree: emp.assignedTasks.length === 0,
              isCrossCompany: true,
              borrowedFromOrgName: emp.organization?.name || sec?.sourceOrgName || "Partner Company",
              borrowedUntil: sec?.endDate || null,
            };
          }),
        ];

        return successResponse({
          employees: formattedLite,
          total: formattedLite.length,
          page: 1,
          limit,
          totalPages: 1,
        });
      }

      const isHrAdminViewer = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(
        (user.roleCode || "").toUpperCase()
      );

      const [dbTotal, dbEmployees] = await withDbTimeout(
        Promise.all([
          db.employee.count({ where }),
          db.employee.findMany({
            where,
            skip,
            take: limit,
            orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
            include: {
              department: true,
              ...(isHrAdminViewer
                ? {
                    profile: true,
                    documents: {
                      select: {
                        id: true,
                        title: true,
                        type: true,
                        verificationStatus: true,
                        uploadedAt: true,
                      },
                      orderBy: { uploadedAt: "desc" },
                    },
                  }
                : {}),
              assignedTasks: {
                where: { status: { in: ["TODO", "IN_PROGRESS"] } },
                select: { id: true, title: true, status: true, priority: true },
              },
              operationAssignments: {
                where: {
                  operation: { status: { in: ["ACTIVE", "SCHEDULED", "IN_PROGRESS"] } },
                },
                select: {
                  id: true,
                  operation: { select: { id: true, status: true } },
                },
              },
              onDutyAssignments: {
                where: { status: { in: ["ASSIGNED", "IN_PROGRESS"] } },
                select: { id: true },
              },
              manager: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  designation: true,
                },
              },
              user: {
                select: {
                  id: true,
                  email: true,
                  role: {
                    select: {
                      code: true,
                      name: true,
                    },
                  },
                },
              },
            },
          }),
        ]),
        10000
      );

      rawEmployees = dbEmployees;
      totalCount = dbTotal;
      dbSuccess = true;
    } catch (dbErr: any) {
      console.warn("[Employees GET Warning] Database query failed (cloud database may be paused), using local persistent store:", dbErr.message);
    }

    const isIsolatedDevAllowed =
      process.env.NODE_ENV === "development" &&
      process.env.ALLOW_OFFLINE_DEV_AUTH === "true";

    // Load from persistent EmployeeStore ONLY in isolated offline dev mode
    const storedList = isIsolatedDevAllowed ? EmployeeStore.getByOrganization(targetOrgId) : [];

    // If DB succeeded, use authoritative DB rows
    let mergedEmployees: any[] = [];
    if (dbSuccess) {
      mergedEmployees = rawEmployees;
      if (isIsolatedDevAllowed && storedList.length > 0 && rawEmployees.length > 0) {
        const existingIds = new Set(rawEmployees.map((e) => e.id));
        const existingEmails = new Set(rawEmployees.map((e) => (e.email || "").toLowerCase()));
        const additionalStored = storedList.filter(
          (s) => !existingIds.has(s.id) && !existingEmails.has(s.email.toLowerCase())
        );
        mergedEmployees = [...rawEmployees, ...additionalStored];
      }
    } else if (isIsolatedDevAllowed) {
      // DB was offline or empty: filter stored list according to parameters
      let filtered = storedList;

      if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter(
          (e) =>
            e.firstName.toLowerCase().includes(q) ||
            e.lastName.toLowerCase().includes(q) ||
            e.email.toLowerCase().includes(q) ||
            e.employeeNumber.toLowerCase().includes(q) ||
            e.designation.toLowerCase().includes(q)
        );
      }

      if (departmentId && departmentId !== "ALL") {
        filtered = filtered.filter(
          (e) =>
            e.departmentId === departmentId ||
            e.department?.id === departmentId ||
            e.department?.code === departmentId ||
            e.department?.name === departmentId
        );
      }

      if (status && status !== "ALL") {
        filtered = filtered.filter((e) => e.employmentStatus === status);
      }

      if (designation && designation !== "ALL") {
        filtered = filtered.filter((e) => e.designation === designation);
      }

      totalCount = filtered.length;
      mergedEmployees = filtered.slice(skip, skip + limit);
    }

    // Calculate live availability (free vs busy)
    const employees = mergedEmployees.map((emp) => {
      const activeTasksCount = emp.assignedTasks?.length || emp.activeTasksCount || 0;
      const activeOpsCount = emp.operationAssignments
        ? emp.operationAssignments.filter((oa: any) =>
            ["ACTIVE", "SCHEDULED", "IN_PROGRESS"].includes(oa.operation?.status)
          ).length
        : emp.activeOpsCount || 0;
      const activeOnDutyCount = emp.onDutyAssignments?.length || 0;

      const isFree =
        emp.employmentStatus === "ACTIVE" &&
        activeTasksCount === 0 &&
        activeOpsCount === 0 &&
        activeOnDutyCount === 0;

      let busyReason: string | null = null;
      if (emp.employmentStatus !== "ACTIVE") {
        busyReason = `Status: ${emp.employmentStatus}`;
      } else if (activeTasksCount > 0) {
        busyReason = `${activeTasksCount} active task(s)`;
      } else if (activeOpsCount > 0) {
        busyReason = `${activeOpsCount} active operation(s)`;
      } else if (activeOnDutyCount > 0) {
        busyReason = "On-duty assignment";
      }

      return {
        ...emp,
        isFree,
        busyReason,
        activeTasksCount,
        activeOpsCount,
      };
    });

    const sanitizedEmployees = employees.map(sanitizeEmployeeResponse);
    const responsePayload: any = sanitizedEmployees;
    responsePayload.employees = sanitizedEmployees; // Dual compatibility for both json.data and json.data.employees

    return successResponse(responsePayload, 200, {
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / limit)),
      currentPage: page,
    } as any);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Employees GET Fatal Error]:", error);
    return errorResponse("Failed to retrieve employees", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    // RBAC Check: requires "employees.employee.create" or executive persona (SUPER_ADMIN, ADMIN, CEO, HR)
    const isExecutiveCreator = ["SUPER_ADMIN", "ADMIN", "CEO", "HR"].includes((user.roleCode || "").toUpperCase());
    let hasPermission = isExecutiveCreator;
    if (!hasPermission) {
      hasPermission = await RbacService.hasPermission(user.id, "employees.employee.create").catch(() => false);
    }
    if (!hasPermission) {
      return errorResponse("Forbidden: Missing employees.employee.create permission", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const parse = createEmployeeSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    // Resolve and authorize target organization
    const requestedOrgId = req.headers.get("x-company-id") || req.nextUrl.searchParams.get("organizationId");
    const companyId = resolveAuthorizedOrgId(user, requestedOrgId);

    const requestedRoleCode = parse.data.roleCode || "EMPLOYEE";
    if (requestedRoleCode === "SUPER_ADMIN" && user.roleCode !== "SUPER_ADMIN") {
      return errorResponse(
        "Forbidden: Only Super Administrators can assign the Super Administrator role",
        "FORBIDDEN",
        403
      );
    }

    let org: any = null;
    try {
      org = await withDbTimeout(
        db.organization.findUnique({ where: { id: companyId } }),
        10000
      );
    } catch {
      // DB connection issue
    }

    if (!org) {
      return errorResponse("Target organization not found", "NOT_FOUND", 404);
    }

    const corporateEmail = parse.data.email.trim().toLowerCase();
    const normalizedFirst = parse.data.firstName.trim();
    const normalizedLast = parse.data.lastName.trim();
    const normalizedPhoneDigits = (parse.data.phone || "").replace(/\D/g, "");
    const normalizedAadhaarDigits = (parse.data.aadhaarNumber || "").replace(/\D/g, "");
    const submittedDobStr = parse.data.dateOfBirth ? String(parse.data.dateOfBirth).trim() : "";

    const offlineDevAllowed = isOfflineDevAuthEnabled();

    // Check duplicate employee email in offline dev store
    if (offlineDevAllowed) {
      const existingInStore = EmployeeStore.findByEmailOrNumber(corporateEmail);
      if (existingInStore) {
        return errorResponse(
          `Duplicate employee blocked: An employee with email [${corporateEmail}] already exists.`,
          "DUPLICATE_EMAIL",
          409
        );
      }
    }

    // Strict Multi-Field Duplicate Prevention against Authoritative DB (Email, Aadhaar, Phone, Identity)
    const [existingEmpByEmail, existingUserByEmail, orgEmployees, existingAadhaarProfiles] = await withDbTimeout(
      Promise.all([
        db.employee.findUnique({
          where: { email: corporateEmail },
          select: { id: true, firstName: true, lastName: true, employeeNumber: true, email: true },
        }),
        db.user.findUnique({
          where: { email: corporateEmail },
          select: { id: true, email: true },
        }),
        db.employee.findMany({
          where: { organizationId: org.id },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeNumber: true,
            email: true,
            phone: true,
            profile: { select: { dateOfBirth: true } },
          },
        }),
        normalizedAadhaarDigits.length >= 8
          ? db.employeeProfile.findMany({
              where: { aadhaarNumber: { not: null } },
              select: {
                aadhaarNumber: true,
                employee: { select: { id: true, firstName: true, lastName: true, employeeNumber: true, email: true } },
              },
            })
          : Promise.resolve([]),
      ]),
      10000
    );

    if (existingEmpByEmail) {
      return errorResponse(
        `Duplicate employee blocked: Email '${corporateEmail}' is already registered to ${existingEmpByEmail.firstName} ${existingEmpByEmail.lastName} (${existingEmpByEmail.employeeNumber}).`,
        "DUPLICATE_EMAIL",
        409
      );
    }

    if (existingUserByEmail) {
      return errorResponse(
        `Duplicate employee blocked: A CRM login account for '${corporateEmail}' already exists.`,
        "DUPLICATE_USER",
        409
      );
    }

    if (normalizedAadhaarDigits.length >= 8) {
      const aadhaarMatch = existingAadhaarProfiles.find(
        (p) => (p.aadhaarNumber || "").replace(/\D/g, "") === normalizedAadhaarDigits
      );
      if (aadhaarMatch?.employee) {
        return errorResponse(
          `Duplicate employee blocked: Aadhaar number is already registered to ${aadhaarMatch.employee.firstName} ${aadhaarMatch.employee.lastName} (${aadhaarMatch.employee.employeeNumber}).`,
          "DUPLICATE_AADHAAR",
          409
        );
      }
    }

    if (normalizedPhoneDigits.length >= 7) {
      const targetPhoneTail = normalizedPhoneDigits.slice(-10);
      const phoneMatch = orgEmployees.find((e) => {
        const digits = (e.phone || "").replace(/\D/g, "");
        return digits.length >= 7 && digits.slice(-10) === targetPhoneTail;
      });
      if (phoneMatch) {
        return errorResponse(
          `Duplicate employee blocked: Phone number is already assigned to ${phoneMatch.firstName} ${phoneMatch.lastName} (${phoneMatch.employeeNumber}).`,
          "DUPLICATE_PHONE",
          409
        );
      }
    }

    // Prevent creating the exact same employee name + DOB (or name without differing DOB) in the same organization
    const submittedDobIso = submittedDobStr && !isNaN(new Date(submittedDobStr).getTime())
      ? new Date(submittedDobStr).toISOString().slice(0, 10)
      : null;
    const samePersonMatch = orgEmployees.find((e) => {
      const sameName =
        e.firstName.trim().toLowerCase() === normalizedFirst.toLowerCase() &&
        e.lastName.trim().toLowerCase() === normalizedLast.toLowerCase();
      if (!sameName) return false;
      const existingDobIso = e.profile?.dateOfBirth
        ? new Date(e.profile.dateOfBirth).toISOString().slice(0, 10)
        : null;
      return !submittedDobIso || !existingDobIso || submittedDobIso === existingDobIso;
    });
    if (samePersonMatch) {
      return errorResponse(
        `Duplicate employee blocked: '${samePersonMatch.firstName} ${samePersonMatch.lastName}' already exists in this organization (${samePersonMatch.employeeNumber} · ${samePersonMatch.email}).`,
        "DUPLICATE_EMPLOYEE",
        409
      );
    }

    let createdUserId: string | null = null;
    let dbUserCreated = false;
    let assignedPassword: string | null = null;
    let assignedRoleName: string | null = null;

    // Handle CRM Login System Account Creation
    if (parse.data.createSystemAccount) {

      const roleCode = parse.data.roleCode || "EMPLOYEE";
      let role: any = null;
      try {
        role = await withDbTimeout(
          db.role.findUnique({ where: { code: roleCode } }),
          10000
        );
        if (!role) {
          role = await withDbTimeout(
            db.role.findUnique({ where: { code: "EMPLOYEE" } }),
            10000
          );
        }
      } catch {}

      const rawPassword = parse.data.loginPassword && parse.data.loginPassword.trim().length >= 8
        ? parse.data.loginPassword.trim()
        : generateSecureTemporaryPassword();

      assignedPassword = rawPassword;
      assignedRoleName = role?.name || role?.code || (roleCode === "HR" ? "Human Resources Officer" : "Staff Employee");

      try {
        const passwordHash = await hashPassword(rawPassword);
        const createdUser = await withDbTimeout(
          db.user.create({
            data: {
              email: corporateEmail,
              passwordHash,
              roleId: role?.id || "role_employee",
              isActive: true,
            },
          }),
          10000
        );
        createdUserId = createdUser.id;
        dbUserCreated = true;

        // Ensure membership in this specific company
        await withDbTimeout(
          db.userCompanyMembership.upsert({
            where: {
              userId_organizationId: {
                userId: createdUserId,
                organizationId: org.id,
              },
            },
            create: {
              userId: createdUserId,
              organizationId: org.id,
              roleId: role?.id || "role_employee",
              status: "ACTIVE",
              isPrimary: true,
            },
            update: {
              status: "ACTIVE",
              roleId: role?.id || "role_employee",
            },
          }),
          10000
        ).catch(() => {});
      } catch (userCreateErr) {
        console.warn("[CRM User Create Warning]:", userCreateErr);
        if (!offlineDevAllowed) {
          return errorResponse(
            "Database temporarily unavailable while creating employee login account. Please retry.",
            "SERVICE_UNAVAILABLE",
            503
          );
        }
        createdUserId = `usr_${Date.now().toString(36)}`;
      }
    }

    // Validate and scope Department strictly to this organization
    let validDepartmentId = parse.data.departmentId;
    try {
      const deptInOrg = await withDbTimeout(
        db.department.findFirst({
          where: { id: validDepartmentId, organizationId: org.id },
        }),
        10000
      );
      if (!deptInOrg) {
        const submittedDept = await withDbTimeout(
          db.department.findUnique({ where: { id: parse.data.departmentId } }),
          10000
        );
        const matchingDept = submittedDept
          ? await withDbTimeout(
              db.department.findFirst({
                where: {
                  organizationId: org.id,
                  OR: [{ code: submittedDept.code }, { name: submittedDept.name }],
                },
              }),
              10000
            )
          : null;
        const fallbackDept =
          matchingDept ||
          (await withDbTimeout(
            db.department.findFirst({ where: { organizationId: org.id } }),
            10000
          ));
        if (fallbackDept) {
          validDepartmentId = fallbackDept.id;
        }
      }
    } catch {}

    // Validate and scope Manager strictly to this organization
    let validManagerId = parse.data.managerId || null;
    if (validManagerId) {
      try {
        const managerInOrg = await withDbTimeout(
          db.employee.findFirst({
            where: { id: validManagerId, organizationId: org.id },
          }),
          10000
        );
        if (!managerInOrg) {
          validManagerId = null;
        }
      } catch {}
    }

    // Auto-generate structured employee number according to corporate standard:
    // Format: [COMPANY]-[JOINING_YEAR]-[BIRTH_DAY]-[AADHAAR_LAST_4]
    // 1. Company short form:
    //    "NFVS" if created under Naree Foundation Venture Studio
    //    "NF" if created under Naree Foundation
    const orgCode = (org.code || "").toUpperCase();
    const orgName = (org.name || "").toLowerCase();
    const isVentureStudio =
      orgCode === "NFVS" ||
      orgName.includes("venture studio") ||
      orgName.includes("studio");
    const companyPrefix = isVentureStudio ? "NFVS" : "NF";

    // 2. Joining year (e.g. 2026)
    const joiningDate = parse.data.hireDate ? new Date(parse.data.hireDate) : new Date();
    const joiningYear = !isNaN(joiningDate.getTime()) ? joiningDate.getFullYear() : new Date().getFullYear();

    // 3. Birth day of employee (e.g. 29 from 29-sept-2026 or 1998-09-29)
    let birthDay = "01";
    if (parse.data.dateOfBirth) {
      const dobStr = String(parse.data.dateOfBirth).trim();
      const isoMatch = dobStr.match(/^\d{4}-\d{2}-(\d{1,2})/);
      const indMatch = dobStr.match(/^(\d{1,2})[-\/]/);
      if (isoMatch) {
        birthDay = isoMatch[1];
      } else if (indMatch) {
        birthDay = indMatch[1];
      } else {
        const d = new Date(dobStr);
        if (!isNaN(d.getTime())) {
          birthDay = String(d.getDate()).padStart(2, "0");
        }
      }
    }

    // 4. Last 4 digits of Aadhaar card (optional) or sequential employee suffix
    let aadhaarLast4 = "0001";
    const cleanedAadhaarDigits = parse.data.aadhaarNumber
      ? String(parse.data.aadhaarNumber).replace(/\D/g, "")
      : "";
    if (cleanedAadhaarDigits.length >= 4) {
      aadhaarLast4 = cleanedAadhaarDigits.slice(-4);
    } else if (cleanedAadhaarDigits.length > 0) {
      aadhaarLast4 = cleanedAadhaarDigits.padStart(4, "0");
    } else {
      const existingCount = await db.employee
        .count({ where: { organizationId: org.id } })
        .catch(() => 0);
      aadhaarLast4 = String(existingCount + 1).padStart(4, "0");
    }

    const baseEmployeeNumber = `${companyPrefix}-${joiningYear}-${birthDay}-${aadhaarLast4}`;

    // Ensure database and store uniqueness for generated employeeNumber
    let employeeNumber = baseEmployeeNumber;
    let collisionCount = 1;
    while (
      (offlineDevAllowed && EmployeeStore.findByEmailOrNumber(employeeNumber)) ||
      (await db.employee.findUnique({ where: { employeeNumber }, select: { id: true } }).catch(() => null))
    ) {
      employeeNumber = `${baseEmployeeNumber}-${collisionCount}`;
      collisionCount++;
    }

    const isImmediate = parse.data.immediateActive === true;
    const initialEmploymentStatus = isImmediate ? "ACTIVE" : "PROBATION";
    const initialOnboardingStatus = isImmediate ? "COMPLETED" : "PENDING_PROFILE";
    const initialProfileCompletion = isImmediate ? 100 : 20;

    let newEmployee: any = null;

    try {
      newEmployee = await withDbTimeout(
        db.employee.create({
          data: {
            organizationId: org.id,
            departmentId: validDepartmentId,
            userId: createdUserId,
            managerId: validManagerId,
            employeeNumber,
            firstName: parse.data.firstName.trim(),
            lastName: parse.data.lastName.trim(),
            email: corporateEmail,
            phone: parse.data.phone?.trim() || null,
            designation: parse.data.designation.trim(),
            employmentType: parse.data.employmentType,
            employmentStatus: initialEmploymentStatus,
            onboardingStatus: initialOnboardingStatus,
            profileCompletion: initialProfileCompletion,
            workMode: parse.data.workMode,
            location: parse.data.location,
            emergencyContact: parse.data.emergencyContact?.trim() || null,
            hireDate: new Date(parse.data.hireDate),
          },
          include: {
            department: true,
            manager: true,
            user: { select: { id: true, email: true, role: true } },
          },
        }),
        10000
      );
    } catch (createErr: any) {
      console.warn("[Employee DB Create Warning]:", createErr.message);
      if (!offlineDevAllowed) {
        if (dbUserCreated && createdUserId) {
          await db.user.delete({ where: { id: createdUserId } }).catch(() => {});
        }
        return errorResponse(
          "Database temporarily unavailable while saving employee record. Please retry.",
          "SERVICE_UNAVAILABLE",
          503
        );
      }
    }

    // Persist to local EmployeeStore ONLY in isolated offline development mode
    const storedEmployee = offlineDevAllowed
      ? EmployeeStore.create({
          id: newEmployee?.id,
          organizationId: org.id,
          departmentId: validDepartmentId,
          employeeNumber,
          firstName: parse.data.firstName.trim(),
          lastName: parse.data.lastName.trim(),
          email: corporateEmail,
          phone: parse.data.phone?.trim() || null,
          designation: parse.data.designation.trim(),
          department: newEmployee?.department || {
            id: validDepartmentId,
            name: parse.data.designation.includes("Engineer") ? "Engineering & Innovation Hub" : "General Operations",
            code: "GEN",
          },
          organization: {
            id: org.id,
            name: org.name || "Naree Foundation Venture Studio",
            code: org.code || companyPrefix,
          },
          employmentType: parse.data.employmentType,
          employmentStatus: initialEmploymentStatus,
          onboardingStatus: initialOnboardingStatus,
          profileCompletion: initialProfileCompletion,
          workMode: parse.data.workMode,
          location: parse.data.location,
          emergencyContact: parse.data.emergencyContact?.trim() || null,
          hireDate: new Date(parse.data.hireDate).toISOString(),
          passwordHash: assignedPassword ? await hashPassword(assignedPassword) : null,
          user: createdUserId
            ? {
                id: createdUserId,
                email: corporateEmail,
                isActive: true,
                role: { code: parse.data.roleCode || "EMPLOYEE", name: assignedRoleName || "Staff Employee" },
                passwordHash: assignedPassword ? await hashPassword(assignedPassword) : null,
              }
            : null,
        })
      : null;

    const effectiveEmployee = newEmployee || storedEmployee;

    // Auto-create initial prefilled EmployeeProfile with DOB and Aadhaar Number
    let parsedDob: Date | undefined = undefined;
    if (parse.data.dateOfBirth) {
      const d = new Date(parse.data.dateOfBirth);
      if (!isNaN(d.getTime())) {
        parsedDob = d;
      }
    }

    await db.employeeProfile.create({
      data: {
        employeeId: effectiveEmployee.id,
        dateOfBirth: parsedDob,
        bloodGroup: parse.data.bloodGroup?.trim() || undefined,
        aadhaarNumber: parse.data.aadhaarNumber?.trim() || undefined,
        personalEmail: corporateEmail,
        currentAddress: parse.data.location,
        country: "India",
        primaryContactPhone: parse.data.phone?.trim() || undefined,
        primaryContactName: parse.data.emergencyContact?.trim() || undefined,
      },
    }).catch(() => {});

    // Auto-generate and store filled ID Card in ID Card Drive
    let generatedIdCard: {
      id: string;
      shareToken: string;
      title: string;
      fileName: string;
      fileKind: string;
    } | null = null;

    if (parse.data.autoGenerateIdCard !== false) {
      try {
        const hireDt = parse.data.hireDate ? new Date(parse.data.hireDate) : new Date();
        const defaultValidDt = new Date(hireDt);
        defaultValidDt.setFullYear(defaultValidDt.getFullYear() + 2);
        const computedValidUpto =
          parse.data.validUpto?.trim() ||
          (!isNaN(defaultValidDt.getTime()) ? defaultValidDt.toISOString().split("T")[0] : "");

        const dobStr = parse.data.dateOfBirth
          ? String(parse.data.dateOfBirth).trim().split("T")[0]
          : "";

        const deptLabel =
          parse.data.idCardDepartment?.trim() ||
          effectiveEmployee.department?.name ||
          (isVentureStudio ? "NF Venture Studio" : org.name || "General");

        const actorName =
          `${user.employee?.firstName || ""} ${user.employee?.lastName || ""}`.trim() || user.email;

        // Only reuse browser-rendered PNG if the previewed Emp Id matches the final authoritative Emp Id
        const canReuseClientPng =
          Boolean(parse.data.idCardPngBase64) &&
          Boolean(parse.data.clientPreviewEmpId) &&
          parse.data.clientPreviewEmpId === effectiveEmployee.employeeNumber;

        const storedCard = await generateAndStoreEmployeeIdCard({
          organizationId: org.id,
          actor: { id: user.id, name: actorName },
          employee: {
            id: effectiveEmployee.id,
            employeeNumber: effectiveEmployee.employeeNumber,
            firstName: effectiveEmployee.firstName,
            lastName: effectiveEmployee.lastName,
            designation: effectiveEmployee.designation,
            departmentName: effectiveEmployee.department?.name || deptLabel,
          },
          templateData: {
            refNo: parse.data.idCardRefNo?.trim() || "",
            salutation: parse.data.salutation || "",
            name: `${effectiveEmployee.firstName} ${effectiveEmployee.lastName}`.trim(),
            designation: effectiveEmployee.designation,
            dob: dobStr,
            bloodGroup: parse.data.bloodGroup?.trim() || "",
            empId: effectiveEmployee.employeeNumber,
            validUpto: computedValidUpto,
            corporateOfficeAddress:
              parse.data.corporateOfficeAddress?.trim() || DEFAULT_CORPORATE_OFFICE_ADDRESS,
            contactNo: (parse.data.phone || "").trim(),
            department: deptLabel,
            companyName: org.name,
            companyCode: org.code,
          },
          clientPngBase64: canReuseClientPng ? parse.data.idCardPngBase64 : null,
        });

        generatedIdCard = {
          id: storedCard.id,
          shareToken: storedCard.shareToken,
          title: storedCard.title,
          fileName: storedCard.fileName,
          fileKind: storedCard.fileKind,
        };
      } catch (idCardErr) {
        console.warn("[Employee Auto ID Card Warning]:", idCardErr);
      }
    }

    // Auto-allocate 2026 leave balances
    const leavePolicies = await db.leavePolicy.findMany({ where: { organizationId: org.id } }).catch(() => []);
    for (const policy of leavePolicies) {
      if (policy.annualAllowance > 0) {
        await db.leaveBalance.create({
          data: {
            employeeId: effectiveEmployee.id,
            leavePolicyId: policy.id,
            year: new Date().getFullYear(),
            allocated: policy.annualAllowance,
            used: 0,
            pending: 0,
            remaining: policy.annualAllowance,
          },
        }).catch(() => {});
      }
    }

    // Dispatch Welcome & CRM Login Credentials Email to Employee
    let emailResult: any = null;
    if (createdUserId && assignedPassword) {
      try {
        emailResult = await EmailService.sendEmployeeWelcomeCredentials({
          employeeName: `${effectiveEmployee.firstName} ${effectiveEmployee.lastName}`.trim(),
          employeeEmail: corporateEmail,
          password: assignedPassword,
          companyName: org.name || "Naree Foundation & NFVS",
          designation: effectiveEmployee.designation,
          roleName: assignedRoleName || "Staff Employee",
          employeeNumber: effectiveEmployee.employeeNumber,
          loginUrl: `${resolvePublicAppUrl(req)}/login`,
        });
      } catch (mailErr) {
        console.error("[Employee Creation Email Dispatch Error]:", mailErr);
      }
    }

    // Record mutation in AuditLog
    await AuditService.logMutation({
      actorId: user.id,
      action: "EMPLOYEE_CREATED",
      entity: "Employee",
      entityId: effectiveEmployee.id,
      newValue: {
        employeeNumber: effectiveEmployee.employeeNumber,
        name: `${effectiveEmployee.firstName} ${effectiveEmployee.lastName}`,
        email: effectiveEmployee.email,
        department: effectiveEmployee.department?.name,
        designation: effectiveEmployee.designation,
        hasCrmLogin: !!createdUserId,
        emailDispatched: emailResult?.success ?? false,
      },
      metadata: { source: "employees_api" },
    }).catch(() => {});

    return successResponse({
      ...sanitizeEmployeeResponse(effectiveEmployee),
      assignedPassword: assignedPassword || undefined,
      emailDispatched: emailResult?.success ?? false,
      emailSimulated: emailResult?.simulated ?? false,
      generatedIdCard,
    }, 201);
  } catch (error: any) {
    if (error?.code === "P2002") {
      return errorResponse(
        "Duplicate employee blocked: An employee or user with these unique details already exists.",
        "DUPLICATE_EMPLOYEE",
        409
      );
    }
    console.error("[Employees POST Error]:", error);
    return errorResponse(error.message || "Failed to create employee profile", "INTERNAL_ERROR", 500);
  }
}

