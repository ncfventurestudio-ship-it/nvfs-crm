import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { LeaveService } from "@/services/leave.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

const updatePolicySchema = z.object({
  action: z.literal("UPDATE_POLICY"),
  policyId: z.string().min(1),
  annualAllowance: z.number().min(0).max(365).optional(),
  monthlyLimit: z.number().min(0).max(31).nullable().optional(),
  name: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  syncEmployeeBalances: z.boolean().optional(),
});

const adjustBalanceSchema = z.object({
  action: z.literal("ADJUST_BALANCE"),
  balanceId: z.string().min(1),
  adjustment: z.number().min(-365).max(365),
});

function isAuthorized(user: any): boolean {
  if (user.roleLevel >= 70) return true;
  if (["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode)) return true;
  return user.permissions?.some((p: string) => p.startsWith("leaves.") || p.startsWith("hr."));
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!isAuthorized(user)) {
      return errorResponse("Forbidden: Executive or HR privileges required", "FORBIDDEN", 403);
    }

    const orgId = resolveAuthorizedOrgId(user);
    const data = await LeaveService.getOrganizationManagementData(orgId);

    return successResponse(data);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Leave Management GET Error]:", error);
    return errorResponse("Failed to fetch leave management data", "INTERNAL_ERROR", 500);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!isAuthorized(user)) {
      return errorResponse("Forbidden: Executive or HR privileges required", "FORBIDDEN", 403);
    }

    const orgId = resolveAuthorizedOrgId(user);
    const body = await req.json();
    const { action } = body;

    // 1. Update Policy (strictly scoped to organizationId)
    if (action === "UPDATE_POLICY") {
      const parse = updatePolicySchema.safeParse(body);
      if (!parse.success) {
        return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
      }
      const policy = await db.leavePolicy.findUnique({ where: { id: parse.data.policyId }, select: { organizationId: true } });
      if (!policy) return errorResponse("Leave policy not found", "NOT_FOUND", 404);
      if (user.roleCode !== "SUPER_ADMIN" && policy.organizationId !== orgId) {
        return errorResponse("Forbidden: Leave policy belongs to another organization", "FORBIDDEN", 403);
      }

      const updated = await LeaveService.updateLeavePolicy(parse.data.policyId, {
        annualAllowance: parse.data.annualAllowance,
        monthlyLimit: parse.data.monthlyLimit,
        name: parse.data.name,
        description: parse.data.description,
        syncEmployeeBalances: !!parse.data.syncEmployeeBalances,
      });

      return successResponse(updated);
    }

    // 2. Adjust Individual Employee Balance (strictly scoped to organizationId)
    if (action === "ADJUST_BALANCE") {
      const parse = adjustBalanceSchema.safeParse(body);
      if (!parse.success) {
        return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
      }
      const balance = await db.leaveBalance.findUnique({
        where: { id: parse.data.balanceId },
        include: { employee: { select: { organizationId: true } } },
      });
      if (!balance) return errorResponse("Leave balance record not found", "NOT_FOUND", 404);
      if (user.roleCode !== "SUPER_ADMIN" && balance.employee.organizationId !== orgId) {
        return errorResponse("Forbidden: Employee leave balance belongs to another organization", "FORBIDDEN", 403);
      }

      const updated = await LeaveService.adjustEmployeeBalance(parse.data.balanceId, parse.data.adjustment);
      return successResponse(updated);
    }

    // 3. Reset All Organization Balances to Current Policy Defaults
    if (action === "RESET_ALL_BALANCES") {
      const result = await LeaveService.resetOrganizationBalances(orgId);
      return successResponse(result);
    }

    return errorResponse("Invalid action specified", "BAD_REQUEST", 400);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Leave Management PATCH Error]:", error);
    return errorResponse(error.message || "Failed to process leave adjustment", "BAD_REQUEST", 400);
  }
}
