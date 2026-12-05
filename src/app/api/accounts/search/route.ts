import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized, isOfflineDevAuthEnabled } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { AccountsStore } from "@/lib/accounts-store";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q") || "";
    const companyId = searchParams.get("companyId") || undefined;

    const fallbackSearch = () => {
      const orgId = resolveAuthorizedOrgId(user, companyId === "ALL" ? undefined : companyId);
      const storeResults = AccountsStore.search(orgId, query);
      const formatted = storeResults.map((sr, idx) => ({
        id: `sr_${idx}`,
        category: sr.type === "INVOICE" || sr.type === "BILL" ? "Transactions" : "Contacts",
        type: sr.type,
        title: sr.title,
        subtitle: sr.subtitle,
        url: sr.href,
        companyId: orgId,
        companyName: user.activeCompany?.name || "Organization",
        companyCode: user.activeCompany?.code || "ORG",
      }));
      const byCategory: Record<string, any[]> = {};
      for (const item of formatted) {
        if (!byCategory[item.category]) byCategory[item.category] = [];
        byCategory[item.category].push(item);
      }
      return successResponse({
        results: formatted,
        byCategory,
        totalCount: formatted.length,
        accessibleCompanies: [],
      });
    };

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return fallbackSearch();
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
    }

    try {
      const data = await AccountsService.globalSearch(user, query, companyId);
      return successResponse(data);
    } catch (dbErr: any) {
      if (dbErr?.message?.includes("Forbidden")) {
        return errorResponse(dbErr.message, "FORBIDDEN", 403);
      }
      recordDbFailure(dbErr);
      if (isOfflineDevAuthEnabled()) return fallbackSearch();
      return errorResponse("Failed to search accounts", "INTERNAL_ERROR", 500);
    }
  } catch (error: any) {
    console.error("[Accounts Search Error]:", error);
    return errorResponse(error.message || "Failed to search accounts", "INTERNAL_ERROR", 500);
  }
}
