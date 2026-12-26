import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized, isOfflineDevAuthEnabled } from "@/lib/auth";
import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { AccountsStore } from "@/lib/accounts-store";
import { successResponse, errorResponse } from "@/lib/api-response";
import { getGroupById, getGroupBySubgroup } from "@/modules/accounts/constants/account-groups";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getAccounts(orgId));
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
    }

    try {
      const accounts = await db.account.findMany({
        where: { organizationId: orgId },
        include: {
          journalLines: {
            take: 10,
            orderBy: { journalEntry: { date: "desc" } },
            include: { journalEntry: { select: { entryNumber: true, date: true, reference: true } } },
          },
        },
        orderBy: { code: "asc" },
      });

      return successResponse(accounts);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getAccounts(orgId));
      return errorResponse("Failed to fetch chart of accounts", "INTERNAL_ERROR", 500);
    }
  } catch (error: any) {
    console.error("[Chart of Accounts GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch chart of accounts", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    const body = await req.json();
    const { code, name, groupId, description, balance } = body;
    const resolvedGroup =
      (groupId ? getGroupById(groupId) : undefined) ||
      getGroupBySubgroup(body.subcategory, body.type);
    const type = body.type || resolvedGroup?.type;
    const subcategory = body.subcategory || resolvedGroup?.defaultSubgroup;

    if (!code || !name || !type || !subcategory) {
      return errorResponse("Code, Name, Group, and Sub-Group are required", "BAD_REQUEST", 400);
    }

    if (isDbCircuitOpen()) {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
      }
      const newAcc = AccountsStore.addAccount({
        id: `acc_${orgId}_${code}`,
        organizationId: orgId,
        code,
        name,
        type,
        subcategory,
        description,
        balance: Number(balance) || 0,
        currency: "INR",
        isSystem: false,
      });
      return successResponse(newAcc, 201);
    }

    try {
      const existing = await db.account.findUnique({
        where: { organizationId_code: { organizationId: orgId, code } },
      });
      if (existing) {
        return errorResponse(`Account code ${code} already exists`, "CONFLICT", 409);
      }

      const account = await db.account.create({
        data: {
          organizationId: orgId,
          code,
          name,
          type,
          subcategory,
          description,
          balance: Number(balance) || 0.0,
          currency: "INR",
          isActive: true,
        },
      });

      return successResponse(account, 201);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Failed to create account", "INTERNAL_ERROR", 500);
      }
      const fallbackAcc = AccountsStore.addAccount({
        id: `acc_${orgId}_${code}`,
        organizationId: orgId,
        code,
        name,
        type,
        subcategory,
        description,
        balance: Number(balance) || 0,
        currency: "INR",
        isSystem: false,
      });
      return successResponse(fallbackAcc, 201);
    }
  } catch (error: any) {
    console.error("[Chart of Accounts POST Error]:", error);
    return errorResponse(error.message || "Failed to create account", "INTERNAL_ERROR", 500);
  }
}
