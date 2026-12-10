import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { db } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { AccountsSeedService } from "@/services/accounts-seed.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);
    await AccountsSeedService.ensureDefaultAccounts(orgId);

    const [org, settings, auditLogs] = await Promise.all([
      db.organization.findUnique({
        where: { id: orgId },
        select: {
          id: true,
          name: true,
          code: true,
          legalName: true,
          currency: true,
          fiscalYear: true,
          address: true,
        },
      }),
      db.accountingSetting.findUnique({ where: { organizationId: orgId } }),
      db.auditLog.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 15,
        select: { id: true, action: true, entity: true, entityId: true, createdAt: true },
      }),
    ]);

    return successResponse({ organization: org, settings, auditLogs });
  } catch (error: any) {
    return errorResponse(error.message || "Failed to fetch accounting settings", "INTERNAL_ERROR", 500);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);
    const body = await req.json();

    const result = await db.$transaction(async (tx) => {
      if (body.organization) {
        const o = body.organization;
        await tx.organization.update({
          where: { id: orgId },
          data: {
            ...(o.name ? { name: String(o.name).trim() } : {}),
            ...(o.legalName !== undefined ? { legalName: o.legalName } : {}),
            ...(o.address !== undefined ? { address: o.address } : {}),
            ...(o.fiscalYear !== undefined ? { fiscalYear: o.fiscalYear } : {}),
            ...(o.currency !== undefined ? { currency: o.currency } : {}),
          },
        });
      }

      const s = body.settings || {};
      const updatedSettings = await tx.accountingSetting.upsert({
        where: { organizationId: orgId },
        update: {
          ...(s.fiscalYearStart !== undefined ? { fiscalYearStart: s.fiscalYearStart } : {}),
          ...(s.accountingMethod !== undefined ? { accountingMethod: s.accountingMethod } : {}),
          ...(s.defaultCurrency !== undefined ? { defaultCurrency: s.defaultCurrency } : {}),
          ...(s.gstin !== undefined ? { gstin: s.gstin } : {}),
          ...(s.pan !== undefined ? { pan: s.pan } : {}),
          ...(s.legalTradeName !== undefined ? { legalTradeName: s.legalTradeName } : {}),
          ...(s.state !== undefined ? { state: s.state } : {}),
          ...(s.stateCode !== undefined ? { stateCode: s.stateCode } : {}),
          ...(s.invoicePrefix !== undefined ? { invoicePrefix: s.invoicePrefix } : {}),
          ...(s.billPrefix !== undefined ? { billPrefix: s.billPrefix } : {}),
          ...(s.estimatePrefix !== undefined ? { estimatePrefix: s.estimatePrefix } : {}),
          ...(s.journalPrefix !== undefined ? { journalPrefix: s.journalPrefix } : {}),
          ...(s.paymentTerms !== undefined ? { paymentTerms: s.paymentTerms } : {}),
          ...(s.autoLockPeriod !== undefined
            ? { autoLockPeriod: s.autoLockPeriod ? new Date(s.autoLockPeriod) : null }
            : {}),
        },
        create: {
          organizationId: orgId,
          fiscalYearStart: s.fiscalYearStart || "APR-MAR",
          accountingMethod: s.accountingMethod || "ACCRUAL",
          defaultCurrency: s.defaultCurrency || "INR",
          gstin: s.gstin,
          pan: s.pan,
          legalTradeName: s.legalTradeName,
          state: s.state,
          stateCode: s.stateCode,
          invoicePrefix: s.invoicePrefix || "INV-2026-",
          billPrefix: s.billPrefix || "BILL-2026-",
          estimatePrefix: s.estimatePrefix || "EST-2026-",
          journalPrefix: s.journalPrefix || "JRN-2026-",
          paymentTerms: s.paymentTerms || "NET_30",
          autoLockPeriod: s.autoLockPeriod ? new Date(s.autoLockPeriod) : null,
        },
      });

      return updatedSettings;
    });

    return successResponse(result);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to save accounting settings", "INTERNAL_ERROR", 500);
  }
}
