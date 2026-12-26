import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { AccountsReportsService } from "@/services/accounts-reports.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const reportType = searchParams.get("type") || "PROFIT_LOSS";
    const startDate = searchParams.get("startDate") || undefined;
    const endDate = searchParams.get("endDate") || undefined;
    const fy = searchParams.get("fy") || undefined;
    const compareFy = searchParams.get("compareFy") || undefined;

    let reportData: any;

    switch (reportType) {
      case "PROFIT_LOSS":
        reportData = await AccountsReportsService.getProfitAndLoss(user, startDate, endDate, fy);
        break;
      case "BALANCE_SHEET":
        reportData = await AccountsReportsService.getBalanceSheet(user, endDate, fy);
        break;
      case "TRIAL_BALANCE":
        reportData = await AccountsReportsService.getTrialBalance(user);
        break;
      case "CASH_FLOW":
        reportData = await AccountsReportsService.getCashFlow(user, fy);
        break;
      case "TAX":
        reportData = await AccountsReportsService.getTaxReport(user);
        break;
      case "MONTHLY_SALES":
        reportData = await AccountsReportsService.getMonthlySalesComparison(user, fy, compareFy);
        break;
      case "YEARLY_PROGRESS":
        reportData = await AccountsReportsService.getYearlyProgressReport(user, fy);
        break;
      default:
        return errorResponse(`Unsupported report type: ${reportType}`, "BAD_REQUEST", 400);
    }

    return successResponse(reportData);
  } catch (error: any) {
    console.error("[Accounts Reports GET Error]:", error);
    return errorResponse(error.message || "Failed to generate report", "INTERNAL_ERROR", 500);
  }
}
