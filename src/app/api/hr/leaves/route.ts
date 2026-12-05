import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { LeaveService } from "@/services/leave.service";
import { LeaveStore } from "@/lib/leave-store";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

const createLeaveSchema = z.object({
  leavePolicyCode: z.string().min(1, "Leave type is required"),
  startDate: z.string().min(1, "Start date is required"),
  endDate: z.string().min(1, "End date is required"),
  reason: z.string().min(3, "Please provide a valid reason (min 3 chars)"),
});

function withDbTimeout<T>(promise: Promise<T>, ms = 10000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("Database operation timed out")), ms)
    ),
  ]);
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const employeeId = user.employee?.id || user.id;
    const currentYear = new Date().getFullYear();
    const { searchParams } = new URL(req.url);
    const scope = searchParams.get("scope") || "my"; // "my" | "team" | "all"
    const isIsolatedDevAllowed =
      process.env.NODE_ENV === "development" &&
      process.env.ALLOW_OFFLINE_DEV_AUTH === "true";

    // 1. My Leaves scope
    if (scope === "my") {
      let balances: any[] = [];
      let myRequests: any[] = [];

      try {
        [balances, myRequests] = await withDbTimeout(
          Promise.all([
            db.leaveBalance.findMany({
              where: { employeeId, year: currentYear },
              include: { leavePolicy: true },
            }),
            db.leaveRequest.findMany({
              where: { employeeId },
              orderBy: { createdAt: "desc" },
              include: {
                leavePolicy: true,
                approvedBy: {
                  select: { firstName: true, lastName: true, designation: true },
                },
              },
            }),
          ]),
          10000
        );
      } catch {
        if (isIsolatedDevAllowed) {
          balances = LeaveStore.getBalances(employeeId, currentYear);
          myRequests = LeaveStore.getRequests({ employeeId });
        }
      }

      if (isIsolatedDevAllowed && (!balances || balances.length === 0)) {
        balances = LeaveStore.getBalances(employeeId, currentYear);
      }

      return successResponse({ balances, requests: myRequests });
    }

    // 2. Team Approvals scope (for Managers / Dept Heads)
    if (scope === "team") {
      if (
        !["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR", "COO", "CFO", "CTO", "CMO", "DEPARTMENT_HEAD", "MANAGER", "TEAM_LEAD"].includes(
          user.roleCode
        )
      ) {
        return errorResponse("Forbidden: Manager or Executive role required for team leaves", "FORBIDDEN", 403);
      }
      const companyId = resolveAuthorizedOrgId(user);
      let teamRequests: any[] = [];

      try {
        teamRequests = await withDbTimeout(
          db.leaveRequest.findMany({
            where: {
              employee: {
                organizationId: companyId,
                managerId: employeeId,
              },
            },
            orderBy: { createdAt: "desc" },
            include: {
              employee: {
                select: {
                  firstName: true,
                  lastName: true,
                  employeeNumber: true,
                  designation: true,
                  department: { select: { name: true } },
                },
              },
              leavePolicy: true,
            },
          }),
          10000
        );
      } catch {
        if (isIsolatedDevAllowed) {
          teamRequests = LeaveStore.getRequests({ managerId: employeeId, orgId: companyId });
        }
      }

      return successResponse({ requests: teamRequests });
    }

    // 3. All Organization scope (strictly restricted to HR / Executive / Admin)
    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR", "COO", "CFO"].includes(user.roleCode)) {
      return errorResponse("Forbidden: HR or Executive privileges required to view organization-wide leaves", "FORBIDDEN", 403);
    }

    const companyId = resolveAuthorizedOrgId(user);

    let allRequests: any[] = [];
    let policies: any[] = [];

    try {
      [allRequests, policies] = await withDbTimeout(
        Promise.all([
          db.leaveRequest.findMany({
            where: { employee: { organizationId: companyId } },
            take: 100,
            orderBy: { createdAt: "desc" },
            include: {
              employee: {
                select: {
                  firstName: true,
                  lastName: true,
                  employeeNumber: true,
                  designation: true,
                  department: { select: { name: true } },
                },
              },
              leavePolicy: true,
              approvedBy: {
                select: { firstName: true, lastName: true },
              },
            },
          }),
          db.leavePolicy.findMany({
            where: { organizationId: companyId },
            orderBy: { code: "asc" },
            include: {
              _count: { select: { leaveRequests: true } },
            },
          }),
        ]),
        10000
      );
    } catch {
      if (isIsolatedDevAllowed) {
        allRequests = LeaveStore.getRequests({ orgId: companyId });
        policies = LeaveStore.getPolicies(companyId);
      }
    }

    if (isIsolatedDevAllowed && (!policies || policies.length === 0)) {
      policies = LeaveStore.getPolicies(companyId);
    }

    return successResponse({ requests: allRequests, policies });
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Leaves GET Error]:", error);
    return errorResponse("Failed to retrieve leaves", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized: Active user session required to request leaves", "UNAUTHORIZED", 401);
    }

    const employeeId = user.employee?.id || user.id;

    const body = await req.json();
    const parse = createLeaveSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const request = await LeaveService.createLeaveRequest({
      employeeId,
      leavePolicyCode: parse.data.leavePolicyCode,
      startDate: parse.data.startDate,
      endDate: parse.data.endDate,
      reason: parse.data.reason,
    });

    return successResponse(request, 201);
  } catch (error: any) {
    console.error("[Leave Request Creation Error]:", error);
    return errorResponse(error.message || "Failed to create leave request", "BAD_REQUEST", 400);
  }
}
