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

    if (!ExecutiveDashboardService.isCmoAuthorized(user)) {
      return errorResponse("Forbidden: Insufficient permissions for CMO export", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const dateRange = (searchParams.get("dateRange") as ExecutiveDashboardFilters["dateRange"]) || "THIS_MONTH";
    const format = searchParams.get("format") || "json";

    const data = await ExecutiveDashboardService.getCmoDashboardData(user, { dateRange });

    if (format === "csv") {
      const rows: string[] = [];
      rows.push(csvCell(`CMO COMMERCIAL & GROWTH REPORT - ${data.organizationName}`));
      rows.push(csvCell(`As of: ${new Date(data.asOf).toLocaleString("en-IN")}`));
      rows.push("");
      rows.push('"--- COMMERCIAL KPIS ---"');
      rows.push('"Total Leads","New Leads","Qualified Leads","Converted","Conversion Rate","Pipeline Value (INR)","Won Revenue (INR)"');
      rows.push([
        csvCell(data.kpis.totalLeads),
        csvCell(data.kpis.newLeads),
        csvCell(data.kpis.qualifiedLeads),
        csvCell(data.kpis.convertedLeads),
        csvCell(`${data.kpis.conversionRate}%`),
        csvCell(data.kpis.openPipelineValue),
        csvCell(data.kpis.wonRevenue),
      ].join(","));
      rows.push("");
      rows.push('"--- TOP CLIENT ACCOUNTS ---"');
      rows.push('"Client","Tier","Paid Revenue (INR)","Open Pipeline (INR)"');
      data.topClients.forEach((c) => {
        rows.push([csvCell(c.name), csvCell(c.tier), csvCell(c.paidRevenue), csvCell(c.pipeline)].join(","));
      });

      const csvContent = rows.join("\n");
      const filename = `cmo_growth_report_${new Date().toISOString().split("T")[0]}.csv`;

      return new NextResponse(csvContent, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          ...CSV_SECURITY_HEADERS,
        },
      });
    }

    const filename = `cmo_growth_report_${new Date().toISOString().split("T")[0]}.json`;
    return new NextResponse(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${filename}"`,
        ...CSV_SECURITY_HEADERS,
      },
    });
  } catch (error: any) {
    console.error("[CMO Export API Error]:", error);
    return errorResponse(error.message || "Failed to generate report export", "INTERNAL_ERROR", 500);
  }
}
