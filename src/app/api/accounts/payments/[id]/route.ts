import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { db } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { reverseJournalEntriesForSource } from "@/lib/accounts-gl";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);
    const { id } = await params;

    const payment = await db.payment.findFirst({
      where: { id, organizationId: orgId },
      include: { invoice: true },
    });
    if (!payment) return errorResponse("Payment record not found", "NOT_FOUND", 404);

    await db.$transaction(async (tx) => {
      // 1. Reverse double-entry journal lines if present
      await reverseJournalEntriesForSource(tx, orgId, "PAYMENT", payment.id);

      // 2. Restore invoice/bill paidAmount, balance, and status
      if (payment.invoice) {
        const nextPaid = Math.max(0, payment.invoice.paidAmount - payment.amount);
        const nextBalance = Math.min(payment.invoice.total, payment.invoice.total - nextPaid);
        const isBill = payment.invoice.invoiceType === "VENDOR_PURCHASE";
        const nextStatus =
          nextPaid <= 0.01 ? (isBill ? "APPROVED" : "SENT") : "PARTIALLY_PAID";

        await tx.invoice.update({
          where: { id: payment.invoice.id },
          data: {
            paidAmount: nextPaid <= 0.01 ? 0 : nextPaid,
            balance: nextBalance,
            status: nextStatus,
          },
        });
      }

      // 3. Reverse matching BankTransaction & BankAccount balance if found
      const bankTxn = await tx.bankTransaction.findFirst({
        where: {
          reference: payment.paymentReference,
          bankAccount: { organizationId: orgId },
        },
      });
      if (bankTxn) {
        const balanceDelta = bankTxn.type === "DEPOSIT" ? -bankTxn.amount : bankTxn.amount;
        await tx.bankAccount.update({
          where: { id: bankTxn.bankAccountId },
          data: {
            currentBalance: { increment: balanceDelta },
            availableBalance: { increment: balanceDelta },
          },
        });
        await tx.bankTransaction.delete({ where: { id: bankTxn.id } });
      }

      // 4. Delete payment
      await tx.payment.delete({ where: { id: payment.id } });
    });

    return successResponse({ reversed: true, id });
  } catch (error: any) {
    return errorResponse(error.message || "Failed to reverse payment", "INTERNAL_ERROR", 500);
  }
}
