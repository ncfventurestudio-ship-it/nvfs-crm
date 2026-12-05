import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AuditService } from "@/services/audit.service";
import { z } from "zod";

const DEFAULT_SETTINGS: Record<string, string> = {
  FINANCE_BASE_CURRENCY: "INR",
  FINANCE_SUPPORTED_CURRENCIES: "INR,USD,EUR,GBP",
  FINANCE_DEFAULT_PAYMENT_TERMS: "Net 30. Standard commercial terms apply.",
  FINANCE_DEFAULT_TAX_RATE: "10",
  FINANCE_INVOICE_PREFIX: "INV",
};

const updateFinanceSettingsSchema = z.object({
  baseCurrency: z.string().trim().min(3).max(5).optional(),
  supportedCurrencies: z.union([z.array(z.string().trim().min(3).max(5)), z.string().min(3).max(50)]).optional(),
  defaultPaymentTerms: z.string().trim().min(1).max(500).optional(),
  defaultTaxRate: z.coerce.number().min(0).max(100).optional(),
  invoicePrefix: z.string().trim().min(1).max(16).optional(),
});

function orgSettingKey(orgId: string, baseKey: string): string {
  return `${baseKey}__${orgId}`;
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }
    const orgId = resolveAuthorizedOrgId(user);

    const baseKeys = Object.keys(DEFAULT_SETTINGS);
    const orgKeys = baseKeys.map((k) => orgSettingKey(orgId, k));
    const existing = await db.systemSetting.findMany({
      where: { key: { in: [...orgKeys, ...baseKeys] } },
    });

    const settingsMap: Record<string, string> = { ...DEFAULT_SETTINGS };
    for (const s of existing) {
      if (baseKeys.includes(s.key)) settingsMap[s.key] = s.value;
    }
    for (const s of existing) {
      const matched = baseKeys.find((bk) => orgSettingKey(orgId, bk) === s.key);
      if (matched) settingsMap[matched] = s.value;
    }

    return successResponse({
      baseCurrency: settingsMap.FINANCE_BASE_CURRENCY,
      supportedCurrencies: settingsMap.FINANCE_SUPPORTED_CURRENCIES.split(",").map((c) => c.trim()),
      defaultPaymentTerms: settingsMap.FINANCE_DEFAULT_PAYMENT_TERMS,
      defaultTaxRate: parseFloat(settingsMap.FINANCE_DEFAULT_TAX_RATE) || 0,
      invoicePrefix: settingsMap.FINANCE_INVOICE_PREFIX,
    });
  } catch (error: any) {
    console.error("[Finance Settings GET Error]:", error);
    return errorResponse(error.message || "Failed to retrieve finance settings", "INTERNAL_ERROR", 500);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    const orgId = resolveAuthorizedOrgId(user);

    const execRoles = ["SUPER_ADMIN", "CHAIRPERSON", "CEO", "CFO", "ADMIN"];
    if (!execRoles.includes(user.roleCode) && !user.permissions.includes("finance.manage")) {
      return errorResponse("Forbidden: Only CFO or executive administrators can update financial settings", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const parse = updateFinanceSettingsSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const data = parse.data;
    const updates: Record<string, string> = {};

    if (data.baseCurrency) updates[orgSettingKey(orgId, "FINANCE_BASE_CURRENCY")] = data.baseCurrency.toUpperCase();
    if (data.supportedCurrencies) {
      updates[orgSettingKey(orgId, "FINANCE_SUPPORTED_CURRENCIES")] = Array.isArray(data.supportedCurrencies)
        ? data.supportedCurrencies.map((c) => c.toUpperCase()).join(",")
        : data.supportedCurrencies;
    }
    if (data.defaultPaymentTerms) updates[orgSettingKey(orgId, "FINANCE_DEFAULT_PAYMENT_TERMS")] = data.defaultPaymentTerms;
    if (data.defaultTaxRate !== undefined) updates[orgSettingKey(orgId, "FINANCE_DEFAULT_TAX_RATE")] = String(data.defaultTaxRate);
    if (data.invoicePrefix) updates[orgSettingKey(orgId, "FINANCE_INVOICE_PREFIX")] = data.invoicePrefix;

    for (const [key, value] of Object.entries(updates)) {
      await db.systemSetting.upsert({
        where: { key },
        update: { value, category: "FINANCE" },
        create: { key, value, category: "FINANCE", description: `Finance setting for ${orgId}` },
      });
    }

    await AuditService.log({
      actorId: user.id,
      organizationId: orgId,
      action: "FINANCE_SETTINGS_UPDATED",
      entity: "SystemSetting",
      entityId: orgId,
      newValue: updates,
    });

    return successResponse({ updated: true, settings: updates });
  } catch (error: any) {
    console.error("[Finance Settings PATCH Error]:", error);
    return errorResponse(error.message || "Failed to update financial settings", "INTERNAL_ERROR", 500);
  }
}
