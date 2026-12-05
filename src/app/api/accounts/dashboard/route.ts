import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { AccountsService } from "@/services/accounts.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || undefined;
    const period = searchParams.get("period") || undefined;

    const data = await AccountsService.getDashboard(user, companyId, period);
    return successResponse(data);
  } catch (error: any) {
    console.error("[Accounts Dashboard GET Error]:", error);
    const status = error.message?.includes("Forbidden") ? 403 : 500;
    return errorResponse(error.message || "Failed to retrieve accounts dashboard", status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR", status);
  }
}
