import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { AccountsStore } from "@/lib/accounts-store";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    const orgId = AccountsService.getOrgId(user);

    if (isDbCircuitOpen()) {
      return successResponse(AccountsStore.getTaxSummary(orgId));
    }

    try {
      const [rates, settings] = await Promise.all([
        db.taxRate.findMany({
          where: { organizationId: orgId },
          orderBy: { rate: "asc" },
        }),
        db.accountingSetting.findUnique({
          where: { organizationId: orgId },
        }),
      ]);

      return successResponse({ rates, settings });
    } catch (dbErr) {
      recordDbFailure(dbErr);
      return successResponse(AccountsStore.getTaxSummary(orgId));
    }
  } catch (error: any) {
    console.error("[Accounts Tax GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch tax configuration", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    const orgId = AccountsService.getOrgId(user);

    const body = await req.json();
    const { name, code, rate, type, cgst, sgst, igst, isDefault } = body;

    if (!name || !code || rate === undefined) {
      return errorResponse("Tax Name, Code, and Rate are required", "BAD_REQUEST", 400);
    }

    if (isDbCircuitOpen()) {
      return successResponse(
        {
          id: `tax_${orgId}_${Date.now()}`,
          organizationId: orgId,
          name,
          code,
          rate: Number(rate),
          type: type || "GST",
          isActive: true,
        },
        201
      );
    }

    try {
      const taxRate = await db.taxRate.create({
        data: {
          organizationId: orgId,
          name,
          code,
          rate: Number(rate),
          type: type || "GST",
          cgst: Number(cgst) || 0,
          sgst: Number(sgst) || 0,
          igst: Number(igst) || 0,
          isDefault: Boolean(isDefault),
          isActive: true,
        },
      });

      return successResponse(taxRate, 201);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      return successResponse(
        {
          id: `tax_${orgId}_${Date.now()}`,
          organizationId: orgId,
          name,
          code,
          rate: Number(rate),
          type: type || "GST",
          isActive: true,
        },
        201
      );
    }
  } catch (error: any) {
    console.error("[Accounts Tax POST Error]:", error);
    return errorResponse(error.message || "Failed to configure tax rate", "INTERNAL_ERROR", 500);
  }
}
