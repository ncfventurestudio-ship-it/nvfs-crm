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

    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status");
    const clientId = searchParams.get("clientId");

    if (isDbCircuitOpen()) {
      return successResponse(AccountsStore.getInvoices(orgId, status || undefined, clientId || undefined));
    }

    try {
      const where: any = {
        organizationId: orgId,
        invoiceType: { not: "VENDOR_PURCHASE" },
      };

      if (status && status !== "ALL") {
        where.status = status;
      }
      if (clientId) {
        where.clientId = clientId;
      }

      const invoices = await db.invoice.findMany({
        where,
        include: {
          client: { select: { id: true, name: true, email: true, code: true } },
          items: true,
          payments: true,
        },
        orderBy: { invoiceDate: "desc" },
      });

      return successResponse(invoices);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      return successResponse(AccountsStore.getInvoices(orgId, status || undefined, clientId || undefined));
    }
  } catch (error: any) {
    console.error("[Accounts Invoices GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch invoices", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    const orgId = AccountsService.getOrgId(user);

    const body = await req.json();
    const { clientId, invoiceDate, dueDate, items, notes, terms } = body;

    if (!clientId) return errorResponse("Customer/Client is required", "BAD_REQUEST", 400);
    if (!items || !items.length) return errorResponse("At least one line item is required", "BAD_REQUEST", 400);

    // Calculate subtotal, tax and total server-side
    let subtotal = 0;
    let taxAmount = 0;
    const computedItems = items.map((it: any) => {
      const qty = Number(it.quantity) || 1;
      const price = Number(it.unitPrice) || 0;
      const discount = Number(it.discount) || 0;
      const rate = Number(it.taxRate) || 0;
      const base = qty * price - discount;
      const tax = (base * rate) / 100;
      const total = base + tax;

      subtotal += base;
      taxAmount += tax;

      return {
        description: it.description || "Product/Service",
        quantity: qty,
        unitPrice: price,
        discount,
        taxRate: rate,
        amount: total,
      };
    });

    const total = subtotal + taxAmount;
    const invoiceNumber = `INV-${Date.now().toString().slice(-6)}`;

    if (isDbCircuitOpen()) {
      const client = AccountsStore.getCustomers(orgId).find((c) => c.id === clientId);
      const newInvoice = AccountsStore.addInvoice({
        id: `inv_${orgId}_${Date.now()}`,
        organizationId: orgId,
        invoiceNumber,
        invoiceType: "SALES",
        clientId,
        client: client ? { id: client.id, name: client.name, email: client.email, code: client.code } : null,
        invoiceDate: invoiceDate || new Date().toISOString().split("T")[0],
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
        status: "SENT",
        notes,
        terms,
        items: computedItems.map((ci: any, idx: number) => ({
          id: `item_${Date.now()}_${idx}`,
          invoiceId: `inv_${orgId}_${Date.now()}`,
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
      return successResponse(newInvoice, 201);
    }

    try {
      const invoice = await db.invoice.create({
        data: {
          organizationId: orgId,
          invoiceNumber,
          invoiceType: "SALES",
          clientId,
          invoiceDate: invoiceDate ? new Date(invoiceDate) : new Date(),
          dueDate: dueDate ? new Date(dueDate) : new Date(Date.now() + 30 * 24 * 3600 * 1000),
          currency: "INR",
          subtotal,
          taxRate: subtotal > 0 ? (taxAmount / subtotal) * 100 : 0,
          taxAmount,
          total,
          balance: total,
          paidAmount: 0,
          status: "SENT",
          notes,
          terms,
          createdById: user.employee?.id || "",
          items: {
            create: computedItems,
          },
        },
        include: { client: true, items: true },
      });

      return successResponse(invoice, 201);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      const client = AccountsStore.getCustomers(orgId).find((c) => c.id === clientId);
      const fallbackInvoice = AccountsStore.addInvoice({
        id: `inv_${orgId}_${Date.now()}`,
        organizationId: orgId,
        invoiceNumber,
        invoiceType: "SALES",
        clientId,
        client: client ? { id: client.id, name: client.name, email: client.email, code: client.code } : null,
        invoiceDate: invoiceDate || new Date().toISOString().split("T")[0],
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
        status: "SENT",
        notes,
        terms,
        items: computedItems.map((ci: any, idx: number) => ({
          id: `item_${Date.now()}_${idx}`,
          invoiceId: `inv_${orgId}_${Date.now()}`,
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
      return successResponse(fallbackInvoice, 201);
    }
  } catch (error: any) {
    console.error("[Accounts Invoices POST Error]:", error);
    return errorResponse(error.message || "Failed to create invoice", "INTERNAL_ERROR", 500);
  }
}
