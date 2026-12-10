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

    const orders = await db.salesOrder.findMany({
      where: { organizationId: orgId },
      include: { client: { select: { id: true, name: true, code: true } } },
      orderBy: { date: "desc" },
    });
    return successResponse(orders);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to fetch sales orders", "INTERNAL_ERROR", 500);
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
    const { clientId, date, deliveryDate, items, notes } = body;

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

    const order = await db.salesOrder.create({
      data: {
        organizationId: orgId,
        orderNumber: `SO-${Date.now().toString().slice(-6)}`,
        clientId,
        date: date ? new Date(date) : new Date(),
        deliveryDate: deliveryDate ? new Date(deliveryDate) : null,
        subtotal,
        taxAmount,
        total: subtotal + taxAmount,
        status: "CONFIRMED",
        notes,
        items: JSON.stringify(items),
      },
      include: { client: { select: { id: true, name: true, code: true } } },
    });

    return successResponse(order, 201);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to create sales order", "INTERNAL_ERROR", 500);
  }
}
