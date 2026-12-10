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
    const clientId = searchParams.get("clientId");

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getInvoices(orgId, status || undefined, clientId || undefined));
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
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
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getInvoices(orgId, status || undefined, clientId || undefined));
      return errorResponse("Failed to fetch invoices", "INTERNAL_ERROR", 500);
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
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    const body = await req.json();
    const { clientId, invoiceDate, dueDate, items, notes, terms } = body;

    if (!clientId) return errorResponse("Customer/Client is required", "BAD_REQUEST", 400);
    if (!items || !Array.isArray(items) || !items.length) {
      return errorResponse("At least one line item is required", "BAD_REQUEST", 400);
    }

    // Calculate subtotal, tax and total server-side
    let subtotal = 0;
    let taxAmount = 0;
    const computedItems: Array<{
      description: string;
      quantity: number;
      unitPrice: number;
      discount: number;
      taxRate: number;
      amount: number;
    }> = [];
    for (const it of items) {
      const qty = Number(it.quantity ?? 1);
      const price = Number(it.unitPrice ?? 0);
      const discount = Number(it.discount ?? 0);
      const rate = Number(it.taxRate ?? 0);
      if (
        !Number.isFinite(qty) || qty <= 0 ||
        !Number.isFinite(price) || price < 0 ||
        !Number.isFinite(discount) || discount < 0 ||
        !Number.isFinite(rate) || rate < 0
      ) {
        return errorResponse("Invalid line item quantities, price, discount, or tax rate", "BAD_REQUEST", 400);
      }
      const base = Math.max(0, qty * price - discount);
      const tax = (base * rate) / 100;
      const total = base + tax;

      subtotal += base;
      taxAmount += tax;

      computedItems.push({
        description: it.description || "Product/Service",
        quantity: qty,
        unitPrice: price,
        discount,
        taxRate: rate,
        amount: total,
      });
    }

    const total = subtotal + taxAmount;
    const invoiceNumber = `INV-${Date.now().toString().slice(-6)}`;

    if (isDbCircuitOpen()) {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
      }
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
      const clientExists = await db.client.findFirst({
        where: { id: clientId, organizationId: orgId },
        select: { id: true, name: true },
      });
      if (!clientExists) {
        return errorResponse("Customer/Client not found in current organization", "NOT_FOUND", 404);
      }

      const invDateObj = invoiceDate ? new Date(invoiceDate) : new Date();
      const dueDateObj = dueDate ? new Date(dueDate) : new Date(Date.now() + 30 * 24 * 3600 * 1000);

      const invoice = await db.$transaction(async (tx) => {
        const created = await tx.invoice.create({
          data: {
            organizationId: orgId,
            invoiceNumber,
            invoiceType: "SALES",
            clientId,
            invoiceDate: invDateObj,
            dueDate: dueDateObj,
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

        // Post accrual double-entry journal: Dr 1100 AR (total) / Cr 4010 Sales (subtotal) + Cr Output GST (taxAmount)
        const arAcc =
          (await tx.account.findFirst({ where: { organizationId: orgId, code: "1100" } })) ||
          (await tx.account.findFirst({ where: { organizationId: orgId, type: "ASSET", subcategory: "CURRENT_ASSET" } }));
        const salesAcc =
          (await tx.account.findFirst({ where: { organizationId: orgId, code: "4010" } })) ||
          (await tx.account.findFirst({ where: { organizationId: orgId, type: "INCOME" } }));
        const cgstAcc = await tx.account.findFirst({ where: { organizationId: orgId, code: "2100" } });
        const sgstAcc = await tx.account.findFirst({ where: { organizationId: orgId, code: "2110" } });

        if (arAcc && salesAcc && total > 0) {
          const jrnLines: Array<{
            accountId: string;
            type: "DEBIT" | "CREDIT";
            amount: number;
            description: string;
            entityType: string;
            entityId: string;
          }> = [
            {
              accountId: arAcc.id,
              type: "DEBIT",
              amount: total,
              description: `Invoice #${invoiceNumber} billed to ${clientExists.name}`,
              entityType: "CLIENT",
              entityId: clientId,
            },
          ];

          if (taxAmount > 0 && cgstAcc && sgstAcc) {
            const halfTax = Math.round((taxAmount / 2) * 100) / 100;
            const otherHalfTax = Math.round((taxAmount - halfTax) * 100) / 100;
            if (subtotal > 0) {
              jrnLines.push({
                accountId: salesAcc.id,
                type: "CREDIT",
                amount: subtotal,
                description: `Revenue from Invoice #${invoiceNumber}`,
                entityType: "CLIENT",
                entityId: clientId,
              });
            }
            jrnLines.push(
              {
                accountId: cgstAcc.id,
                type: "CREDIT",
                amount: halfTax,
                description: `Output CGST on Invoice #${invoiceNumber}`,
                entityType: "CLIENT",
                entityId: clientId,
              },
              {
                accountId: sgstAcc.id,
                type: "CREDIT",
                amount: otherHalfTax,
                description: `Output SGST on Invoice #${invoiceNumber}`,
                entityType: "CLIENT",
                entityId: clientId,
              }
            );

            await tx.account.update({ where: { id: salesAcc.id }, data: { balance: { increment: subtotal } } });
            await tx.account.update({ where: { id: cgstAcc.id }, data: { balance: { increment: halfTax } } });
            await tx.account.update({ where: { id: sgstAcc.id }, data: { balance: { increment: otherHalfTax } } });
          } else {
            jrnLines.push({
              accountId: salesAcc.id,
              type: "CREDIT",
              amount: total,
              description: `Revenue from Invoice #${invoiceNumber}`,
              entityType: "CLIENT",
              entityId: clientId,
            });
            await tx.account.update({ where: { id: salesAcc.id }, data: { balance: { increment: total } } });
          }

          await tx.account.update({ where: { id: arAcc.id }, data: { balance: { increment: total } } });

          await tx.journalEntry.create({
            data: {
              organizationId: orgId,
              entryNumber: `JRN-${Date.now().toString().slice(-6)}`,
              date: invDateObj,
              reference: `Sales Invoice ${invoiceNumber}`,
              sourceType: "INVOICE",
              sourceId: created.id,
              totalAmount: total,
              status: "POSTED",
              createdById: user.employee?.id || user.id,
              lines: { create: jrnLines },
            },
          });
        }

        return created;
      });

      return successResponse(invoice, 201);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Failed to create invoice", "INTERNAL_ERROR", 500);
      }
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
