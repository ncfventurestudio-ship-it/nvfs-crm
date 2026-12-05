import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { ExecutiveDashboardService, ExecutiveDashboardFilters } from "@/services/executive-dashboard.service";
import { errorResponse } from "@/lib/api-response";
import { csvCell, CSV_SECURITY_HEADERS } from "@/lib/csv-safe";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthenticated", "UNAUTHORIZED", 401);

    if (!ExecutiveDashboardService.isChairpersonAuthorized(user)) {
      return errorResponse("Forbidden: Insufficient permissions for chairperson export", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const dateRange = (searchParams.get("dateRange") as ExecutiveDashboardFilters["dateRange"]) || "THIS_MONTH";
    const format = searchParams.get("format") || "json";

    const data = await ExecutiveDashboardService.getChairpersonDashboardData(user, { dateRange });

    if (format === "csv") {
      const rows: string[] = [];
      rows.push(csvCell(`CHAIRPERSON STRATEGIC REPORT - ${data.organizationName}`));
      rows.push(csvCell(`As of: ${new Date(data.asOf).toLocaleString("en-IN")}`));
      rows.push("");
      rows.push('"--- STRATEGIC KPIS ---"');
      rows.push('"Metric","Current (INR)","Previous (INR)","Growth (%)"');
      rows.push([csvCell("Revenue"), csvCell(data.kpis.revenue.current), csvCell(data.kpis.revenue.previous), csvCell(`${data.kpis.revenue.growthPercent}%`)].join(","));
      rows.push([csvCell("Operating Profit"), csvCell(data.kpis.profit.current), csvCell(data.kpis.profit.previous), csvCell(`${data.kpis.profit.growthPercent}%`)].join(","));
      rows.push([csvCell("Expenses"), csvCell(data.kpis.expenses.current), csvCell(data.kpis.expenses.previous), csvCell(`${data.kpis.expenses.changePercent}%`)].join(","));
      rows.push([csvCell("Strategic Capital Commitments"), csvCell(data.kpis.strategicCommitments), csvCell("N/A"), csvCell("N/A")].join(","));
      rows.push("");
      rows.push('"--- MAJOR STRATEGIC PROJECTS ---"');
      rows.push('"Project","Client","Sponsor","Status","Progress","Budget (INR)"');
      data.strategicProjects.forEach((p) => {
        rows.push([
          csvCell(p.name),
          csvCell(p.client),
          csvCell(p.sponsor),
          csvCell(p.status),
          csvCell(`${p.progress}%`),
          csvCell(p.budget),
        ].join(","));
      });

      const csvContent = rows.join("\n");
      const filename = `chairperson_strategic_report_${new Date().toISOString().split("T")[0]}.csv`;

      return new NextResponse(csvContent, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          ...CSV_SECURITY_HEADERS,
        },
      });
    }

    const filename = `chairperson_strategic_report_${new Date().toISOString().split("T")[0]}.json`;
    return new NextResponse(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${filename}"`,
        ...CSV_SECURITY_HEADERS,
      },
    });
  } catch (error: any) {
    console.error("[Chairperson Export API Error]:", error);
    return errorResponse(error.message || "Failed to generate report export", "INTERNAL_ERROR", 500);
  }
}
