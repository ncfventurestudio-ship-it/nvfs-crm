import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { db } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    const estimates = await db.estimate.findMany({
      where: { organizationId: orgId },
      include: { client: { select: { id: true, name: true, code: true } } },
      orderBy: { date: "desc" },
    });
    return successResponse(estimates);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to fetch estimates", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);
    const body = await req.json();
    const { clientId, date, expiryDate, items, notes, terms, discountAmount } = body;

    if (!clientId) return errorResponse("Customer is required", "BAD_REQUEST", 400);
    if (!Array.isArray(items) || items.length === 0) {
      return errorResponse("At least one line item is required", "BAD_REQUEST", 400);
    }

    const client = await db.client.findFirst({ where: { id: clientId, organizationId: orgId } });
    if (!client) return errorResponse("Customer not found", "NOT_FOUND", 404);

    let subtotal = 0;
    let taxAmount = 0;
    for (const it of items) {
      const qty = Number(it.quantity ?? 1);
      const price = Number(it.unitPrice ?? 0);
      const rate = Number(it.taxRate ?? 0);
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(rate) || rate < 0) {
        return errorResponse("Invalid line item values", "BAD_REQUEST", 400);
      }
      const lineSub = qty * price;
      subtotal += lineSub;
      taxAmount += (lineSub * rate) / 100;
    }
    const disc = Math.max(0, Number(discountAmount) || 0);
    const total = Math.max(0, subtotal - disc + taxAmount);

    const estimate = await db.estimate.create({
      data: {
        organizationId: orgId,
        estimateNumber: `EST-${Date.now().toString().slice(-6)}`,
        clientId,
        date: date ? new Date(date) : new Date(),
        expiryDate: expiryDate ? new Date(expiryDate) : new Date(Date.now() + 30 * 86400000),
        subtotal,
        taxAmount,
        discountAmount: disc,
        total,
        status: "SENT",
        notes,
        terms,
        items: JSON.stringify(items),
      },
      include: { client: { select: { id: true, name: true, code: true } } },
    });

    return successResponse(estimate, 201);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to create estimate", "INTERNAL_ERROR", 500);
  }
}
