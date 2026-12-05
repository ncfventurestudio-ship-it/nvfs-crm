import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AuditService } from "@/services/audit.service";

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const isAuthorized = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "CFO"].includes(user.roleCode);
    if (!isAuthorized) {
      return errorResponse("Forbidden: Insufficient privileges for data export", "FORBIDDEN", 403);
    }

    const body = await req.json().catch(() => ({}));
    const { module, format = "JSON", scope } = body;

    // Strict multi-company isolation: only SUPER_ADMIN can explicitly export GLOBAL scope
    const isGlobalExport = user.roleCode === "SUPER_ADMIN" && scope === "GLOBAL";
    const orgId = isGlobalExport ? null : resolveAuthorizedOrgId(user, body?.organizationId);
    const orgWhere = orgId ? { organizationId: orgId } : {};

    let payload: any = {};

    if (!module || module === "ALL") {
      const [clients, leads, opportunities, tasks, invoices, employees, products, vendors] = await Promise.all([
        db.client.findMany({ where: orgWhere, take: 100 }),
        db.lead.findMany({ where: orgWhere, take: 100 }),
        db.opportunity.findMany({ where: orgWhere, take: 100 }),
        db.task.findMany({ where: orgWhere, take: 100 }),
        db.invoice.findMany({ where: orgWhere, take: 100 }),
        db.employee.findMany({ where: orgWhere, take: 100 }),
        db.product.findMany({ where: orgWhere, take: 100 }),
        db.vendor.findMany({ where: orgWhere, take: 100 }),
      ]);

      payload = { clients, leads, opportunities, tasks, invoices, employees, products, vendors };
    } else if (module === "CRM") {
      const [clients, leads, opportunities] = await Promise.all([
        db.client.findMany({ where: orgWhere, take: 200 }),
        db.lead.findMany({ where: orgWhere, take: 200 }),
        db.opportunity.findMany({ where: orgWhere, take: 200 }),
      ]);
      payload = { clients, leads, opportunities };
    } else if (module === "FINANCE") {
      const [invoices, payments, expenses] = await Promise.all([
        db.invoice.findMany({ where: orgWhere, take: 200 }),
        db.payment.findMany({ where: orgWhere, take: 200 }),
        db.expense.findMany({ where: orgWhere, take: 200 }),
      ]);
      payload = { invoices, payments, expenses };
    } else {
      return errorResponse("Invalid export module", "VALIDATION_ERROR", 400);
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId || undefined,
      action: "DATA_EXPORT_GENERATED",
      entity: "DataManagement",
      entityId: module || "ALL",
      metadata: { format, scope: isGlobalExport ? "GLOBAL" : "ORGANIZATION", organizationId: orgId, exportedBy: user.email },
      ipAddress: ip,
      userAgent: req.headers.get("user-agent") || "Browser",
    });

    return successResponse({
      module: module || "ALL",
      organizationId: orgId,
      format,
      recordCount: Object.values(payload).reduce((acc: number, cur: any) => acc + (cur?.length || 0), 0),
      exportedAt: new Date().toISOString(),
      data: payload,
    });
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Settings Export Error]:", error);
    return errorResponse("Failed to generate data export", "INTERNAL_ERROR", 500);
  }
}
