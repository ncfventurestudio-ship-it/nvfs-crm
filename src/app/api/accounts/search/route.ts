import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { AccountsStore } from "@/lib/accounts-store";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q") || "";
    const companyId = searchParams.get("companyId") || undefined;

    const fallbackSearch = () => {
      const orgId = user.activeCompany?.id || user.employee?.organizationId || "org_nfvs_studio";
      const storeResults = AccountsStore.search(orgId, query);
      const formatted = storeResults.map((sr, idx) => ({
        id: `sr_${idx}`,
        category: sr.type === "INVOICE" || sr.type === "BILL" ? "Transactions" : "Contacts",
        type: sr.type,
        title: sr.title,
        subtitle: sr.subtitle,
        url: sr.href,
        companyId: orgId,
        companyName: "Naree Foundation Venture Studio (NFVS)",
        companyCode: "NFVS-STUDIO",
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
      return fallbackSearch();
    }

    try {
      const data = await AccountsService.globalSearch(user, query, companyId);
      return successResponse(data);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      return fallbackSearch();
    }
  } catch (error: any) {
    console.error("[Accounts Search Error]:", error);
    return errorResponse(error.message || "Failed to search accounts", "INTERNAL_ERROR", 500);
  }
}
