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
    const type = searchParams.get("type"); // RECEIVED or MADE

    if (isDbCircuitOpen()) {
      return successResponse(AccountsStore.getPayments(orgId, type as any));
    }

    try {
      const where: any = { organizationId: orgId };
      if (type === "RECEIVED") {
        where.clientId = { not: null };
      } else if (type === "MADE") {
        where.vendorId = { not: null };
      }

      const payments = await db.payment.findMany({
        where,
        include: {
          client: { select: { id: true, name: true } },
          vendor: { select: { id: true, displayName: true } },
          invoice: { select: { id: true, invoiceNumber: true, total: true, balance: true } },
        },
        orderBy: { paymentDate: "desc" },
      });

      return successResponse(payments);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      return successResponse(AccountsStore.getPayments(orgId, type as any));
    }
  } catch (error: any) {
    console.error("[Accounts Payments GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch payments", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    const orgId = AccountsService.getOrgId(user);

    const body = await req.json();
    const { invoiceId, amount, paymentDate, paymentMethod, reference, bankAccountId, notes, type } = body;

    if (!invoiceId) return errorResponse("Invoice/Bill reference is required", "BAD_REQUEST", 400);
    if (!amount || amount <= 0) return errorResponse("Valid payment amount is required", "BAD_REQUEST", 400);

    if (isDbCircuitOpen()) {
      const allInvoices = AccountsStore.getInvoices(orgId);
      const allBills = AccountsStore.getBills(orgId);
      const target = allInvoices.find((i) => i.id === invoiceId) || allBills.find((b) => b.id === invoiceId);

      const payment = AccountsStore.addPayment({
        id: `pay_${orgId}_${Date.now()}`,
        organizationId: orgId,
        invoiceId,
        clientId: target?.clientId || null,
        vendorId: target?.vendorId || null,
        client: target?.client ? { id: target.client.id, name: target.client.name } : null,
        vendor: target?.vendor ? { id: target.vendor.id, displayName: target.vendor.displayName } : null,
        invoice: target ? { id: target.id, invoiceNumber: target.invoiceNumber, total: target.total, balance: target.balance } : null,
        amount: Number(amount),
        paymentDate: paymentDate || new Date().toISOString().split("T")[0],
        paymentMethod: paymentMethod || "BANK_TRANSFER",
        reference: reference || `PAY-${Date.now().toString().slice(-6)}`,
        bankAccountId: bankAccountId || null,
        notes: notes || null,
        status: "COMPLETED",
        createdAt: new Date().toISOString(),
      });
      return successResponse(payment, 201);
    }

    try {
      const invoice = await db.invoice.findFirst({
        where: { id: invoiceId, organizationId: orgId },
        include: { client: true, vendor: true },
      });

      if (!invoice) {
        // Check fallback store
        const target = AccountsStore.getInvoices(orgId).find((i) => i.id === invoiceId);
        if (target) {
          const payment = AccountsStore.addPayment({
            id: `pay_${orgId}_${Date.now()}`,
            organizationId: orgId,
            invoiceId,
            clientId: target.clientId || null,
            amount: Number(amount),
            paymentDate: paymentDate || new Date().toISOString().split("T")[0],
            paymentMethod: paymentMethod || "BANK_TRANSFER",
            reference: reference || `PAY-${Date.now().toString().slice(-6)}`,
            status: "COMPLETED",
            createdAt: new Date().toISOString(),
          });
          return successResponse(payment, 201);
        }
        return errorResponse("Invoice/Bill record not found", "NOT_FOUND", 404);
      }

      const isCustomerPayment = invoice.invoiceType !== "VENDOR_PURCHASE";

      if (isCustomerPayment) {
        const payment = await AccountsService.recordCustomerPayment(user, {
          invoiceId,
          amount,
          paymentDate,
          paymentMethod: paymentMethod || "BANK_TRANSFER",
          reference,
          bankAccountId,
          notes,
        });
        return successResponse(payment, 201);
      } else {
        const newPaidAmount = invoice.paidAmount + amount;
        const newBalance = Math.max(0, invoice.total - newPaidAmount);
        const newStatus = newBalance === 0 ? "PAID" : "PARTIALLY_PAID";
        const paymentRef = reference || `PAY-VEN-${Date.now().toString().slice(-6)}`;

        const payment = await db.payment.create({
          data: {
            organizationId: orgId,
            paymentReference: paymentRef,
            invoiceId: invoice.id,
            vendorId: invoice.vendorId,
            amount,
            currency: invoice.currency,
            paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
            paymentMethod: paymentMethod || "BANK_TRANSFER",
            transactionRef: reference,
            notes,
            status: "COMPLETED",
            recordedById: user.employee?.id || "",
          },
        });

        await db.invoice.update({
          where: { id: invoice.id },
          data: {
            paidAmount: newPaidAmount,
            balance: newBalance,
            status: newStatus,
          },
        });

        return successResponse(payment, 201);
      }
    } catch (dbErr) {
      recordDbFailure(dbErr);
      const fallbackPay = AccountsStore.addPayment({
        id: `pay_${orgId}_${Date.now()}`,
        organizationId: orgId,
        invoiceId,
        amount: Number(amount),
        paymentDate: paymentDate || new Date().toISOString().split("T")[0],
        paymentMethod: paymentMethod || "BANK_TRANSFER",
        reference: reference || `PAY-${Date.now().toString().slice(-6)}`,
        status: "COMPLETED",
        createdAt: new Date().toISOString(),
      });
      return successResponse(fallbackPay, 201);
    }
  } catch (error: any) {
    console.error("[Accounts Payments POST Error]:", error);
    return errorResponse(error.message || "Failed to record payment", "INTERNAL_ERROR", 500);
  }
}
