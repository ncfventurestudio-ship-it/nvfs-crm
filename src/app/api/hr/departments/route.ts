import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

const createDeptSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().min(2).max(20),
  description: z.string().trim().max(500).optional(),
  organizationId: z.string().optional(),
});

const DEFAULT_DEPARTMENTS = [
  { name: "Executive Leadership", code: "EXEC", description: "Governance, executive strategy, and corporate vision" },
  { name: "Software Department & IT", code: "SW", description: "Software development, web applications, and IT systems" },
  { name: "Technology & Engineering", code: "ENG", description: "Cloud infrastructure, systems architecture, and cybersecurity" },
  { name: "Product & UX Design", code: "PROD", description: "Product roadmap, user experience, and feature design" },
  { name: "Human Resources", code: "HR", description: "People operations, talent acquisition, leaves, and workplace culture" },
  { name: "Finance & Treasury", code: "FIN", description: "Financial reporting, treasury, tax compliance, and payroll" },
  { name: "Commercial & Sales", code: "CRM", description: "Enterprise client relations, deals, and market growth" },
  { name: "Operations & Logistics", code: "OPS", description: "Execution delivery, missions, and international relations" },
  { name: "Legal & Compliance", code: "LEG", description: "Corporate contracts, statutory governance, and regulatory filings" },
  { name: "Quality Assurance & Testing", code: "QA", description: "Software QA, automated testing, and release validation" },
  { name: "Customer Support & Success", code: "CS", description: "Client onboarding, technical support, and account management" },
  { name: "Marketing & Growth", code: "MKT", description: "Brand marketing, lead generation, and public relations" },
  { name: "Research & Development", code: "RND", description: "Innovation research, AI models, and technology prototypes" },
];

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    const { searchParams } = new URL(req.url);
    const requestedOrgId = searchParams.get("organizationId") || req.headers.get("x-company-id");
    const targetOrgId = resolveAuthorizedOrgId(user, requestedOrgId);

    const org = await db.organization.findUnique({ where: { id: targetOrgId } });
    if (!org) {
      return errorResponse("Organization not found", "NOT_FOUND", 404);
    }

    let departments = await db.department.findMany({
      where: { organizationId: org.id },
      orderBy: { name: "asc" },
      include: {
        _count: { select: { employees: true } },
      },
    });

    const missingDepts = DEFAULT_DEPARTMENTS.filter(
      (d) => !departments.some((dept) => dept.code === d.code || dept.name === d.name)
    );
    if (missingDepts.length > 0) {
      await db.department.createMany({
        data: missingDepts.map((d) => ({
          organizationId: org.id,
          name: d.name,
          code: d.code,
          description: d.description,
        })),
        skipDuplicates: true,
      });
      departments = await db.department.findMany({
        where: { organizationId: org.id },
        orderBy: { name: "asc" },
        include: {
          _count: { select: { employees: true } },
        },
      });
    }

    return successResponse(departments);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.warn("[Departments GET Warning]:", error.message);
    return errorResponse("Failed to retrieve departments", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode)) {
      return errorResponse("Forbidden: HR or Administrative privileges required to create departments", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const parse = createDeptSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const targetOrgId = resolveAuthorizedOrgId(user, parse.data.organizationId);
    const org = await db.organization.findUnique({ where: { id: targetOrgId } });
    if (!org) {
      return errorResponse("Target organization not found", "NOT_FOUND", 404);
    }

    const department = await db.department.create({
      data: {
        organizationId: org.id,
        name: parse.data.name,
        code: parse.data.code.toUpperCase(),
        description: parse.data.description || null,
      },
    });

    return successResponse(department, 201);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Departments POST Error]:", error);
    return errorResponse("Failed to create department", "INTERNAL_ERROR", 400);
  }
}
