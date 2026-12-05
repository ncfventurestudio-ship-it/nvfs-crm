import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized, isOfflineDevAuthEnabled } from "@/lib/auth";
import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { AccountsStore } from "@/lib/accounts-store";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status");
    const vendorId = searchParams.get("vendorId");

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getBills(orgId, status || undefined, vendorId || undefined));
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
    }

    try {
      const where: any = {
        organizationId: orgId,
        invoiceType: "VENDOR_PURCHASE",
      };

      if (status && status !== "ALL") {
        where.status = status;
      }
      if (vendorId) {
        where.vendorId = vendorId;
      }

      const bills = await db.invoice.findMany({
        where,
        include: {
          vendor: { select: { id: true, displayName: true, legalName: true, vendorCode: true } },
          items: true,
          payments: true,
        },
        orderBy: { invoiceDate: "desc" },
      });

      return successResponse(bills);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getBills(orgId, status || undefined, vendorId || undefined));
      return errorResponse("Failed to fetch bills", "INTERNAL_ERROR", 500);
    }
  } catch (error: any) {
    console.error("[Accounts Bills GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch bills", "INTERNAL_ERROR", 500);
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
    const { vendorId, billDate, dueDate, items, notes, terms } = body;

    if (!vendorId) return errorResponse("Vendor is required", "BAD_REQUEST", 400);
    if (!items || !Array.isArray(items) || !items.length) {
      return errorResponse("At least one line item is required", "BAD_REQUEST", 400);
    }

    let subtotal = 0;
    let taxAmount = 0;
    const computedItems = [];
    for (const it of items) {
      const qty = Number(it.quantity ?? 1);
      const price = Number(it.unitPrice ?? 0);
      const rate = Number(it.taxRate ?? 0);
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(rate) || rate < 0) {
        return errorResponse("Invalid line item quantities, unit price, or tax rate", "BAD_REQUEST", 400);
      }
      const base = qty * price;
      const tax = (base * rate) / 100;
      const total = base + tax;

      subtotal += base;
      taxAmount += tax;

      computedItems.push({
        description: it.description || "Vendor Purchase",
        quantity: qty,
        unitPrice: price,
        discount: 0,
        taxRate: rate,
        amount: total,
      });
    }

    const total = subtotal + taxAmount;
    const billNumber = `BILL-${Date.now().toString().slice(-6)}`;

    if (isDbCircuitOpen()) {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
      }
      const vendor = AccountsStore.getVendors(orgId).find((v) => v.id === vendorId);
      const newBill = AccountsStore.addInvoice({
        id: `bill_${orgId}_${Date.now()}`,
        organizationId: orgId,
        invoiceNumber: billNumber,
        invoiceType: "VENDOR_PURCHASE",
        vendorId,
        vendor: vendor ? { id: vendor.id, displayName: vendor.displayName, legalName: vendor.legalName, vendorCode: vendor.vendorCode } : null,
        invoiceDate: billDate || new Date().toISOString().split("T")[0],
        dueDate: dueDate || new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().split("T")[0],
        currency: "INR",
        subtotal,
        taxRate: subtotal > 0 ? (taxAmount / subtotal) * 100 : 0,
        taxAmount,
        discountRate: 0,
        discountAmount: 0,
        total,
        paidAmount: 0,
        balance: total,
        status: "APPROVED",
        notes,
        terms,
        items: computedItems.map((ci: any, idx: number) => ({
          id: `item_${Date.now()}_${idx}`,
          invoiceId: `bill_${orgId}_${Date.now()}`,
          description: ci.description,
          quantity: ci.quantity,
          unitPrice: ci.unitPrice,
          taxRate: ci.taxRate,
          taxAmount: (ci.amount * ci.taxRate) / (100 + ci.taxRate),
          total: ci.amount,
        })),
        payments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      return successResponse(newBill, 201);
    }

    try {
      const vendorExists = await db.vendor.findFirst({
        where: { id: vendorId, organizationId: orgId },
        select: { id: true },
      });
      if (!vendorExists) {
        return errorResponse("Vendor not found in current organization", "NOT_FOUND", 404);
      }

      const bill = await db.invoice.create({
        data: {
          organizationId: orgId,
          invoiceNumber: billNumber,
          invoiceType: "VENDOR_PURCHASE",
          vendorId,
          invoiceDate: billDate ? new Date(billDate) : new Date(),
          dueDate: dueDate ? new Date(dueDate) : new Date(Date.now() + 30 * 24 * 3600 * 1000),
          currency: "INR",
          subtotal,
          taxRate: subtotal > 0 ? (taxAmount / subtotal) * 100 : 0,
          taxAmount,
          total,
          balance: total,
          paidAmount: 0,
          status: "APPROVED",
          notes,
          terms,
          createdById: user.employee?.id || "",
          items: {
            create: computedItems,
          },
        },
        include: { vendor: true, items: true },
      });

      return successResponse(bill, 201);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Failed to create bill", "INTERNAL_ERROR", 500);
      }
      const vendor = AccountsStore.getVendors(orgId).find((v) => v.id === vendorId);
      const fallbackBill = AccountsStore.addInvoice({
        id: `bill_${orgId}_${Date.now()}`,
        organizationId: orgId,
        invoiceNumber: billNumber,
        invoiceType: "VENDOR_PURCHASE",
        vendorId,
        vendor: vendor ? { id: vendor.id, displayName: vendor.displayName, legalName: vendor.legalName, vendorCode: vendor.vendorCode } : null,
        invoiceDate: billDate || new Date().toISOString().split("T")[0],
        dueDate: dueDate || new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().split("T")[0],
        currency: "INR",
        subtotal,
        taxRate: subtotal > 0 ? (taxAmount / subtotal) * 100 : 0,
        taxAmount,
        discountRate: 0,
        discountAmount: 0,
        total,
        paidAmount: 0,
        balance: total,
        status: "APPROVED",
        notes,
        terms,
        items: computedItems.map((ci: any, idx: number) => ({
          id: `item_${Date.now()}_${idx}`,
          invoiceId: `bill_${orgId}_${Date.now()}`,
          description: ci.description,
          quantity: ci.quantity,
          unitPrice: ci.unitPrice,
          taxRate: ci.taxRate,
          taxAmount: (ci.amount * ci.taxRate) / (100 + ci.taxRate),
          total: ci.amount,
        })),
        payments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      return successResponse(fallbackBill, 201);
    }
  } catch (error: any) {
    console.error("[Accounts Bills POST Error]:", error);
    return errorResponse(error.message || "Failed to create bill", "INTERNAL_ERROR", 500);
  }
}
