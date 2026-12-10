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
    const type = searchParams.get("type"); // RECEIVED or MADE

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getPayments(orgId, type as any));
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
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
          invoice: { select: { id: true, invoiceNumber: true, invoiceType: true, total: true, balance: true } },
        },
        orderBy: { paymentDate: "desc" },
      });

      return successResponse(payments);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getPayments(orgId, type as any));
      return errorResponse("Failed to fetch payments", "INTERNAL_ERROR", 500);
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
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    const body = await req.json();
    const { invoiceId, amount, paymentDate, paymentMethod, reference, bankAccountId, notes } = body;
    const numericAmount = Number(amount);

    if (!invoiceId) return errorResponse("Invoice/Bill reference is required", "BAD_REQUEST", 400);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return errorResponse("Valid positive payment amount is required", "BAD_REQUEST", 400);
    }

    if (isDbCircuitOpen()) {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
      }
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
        if (isOfflineDevAuthEnabled()) {
          const target = AccountsStore.getInvoices(orgId).find((i) => i.id === invoiceId);
          if (target) {
            const payment = AccountsStore.addPayment({
              id: `pay_${orgId}_${Date.now()}`,
              organizationId: orgId,
              invoiceId,
              clientId: target.clientId || null,
              amount: numericAmount,
              paymentDate: paymentDate || new Date().toISOString().split("T")[0],
              paymentMethod: paymentMethod || "BANK_TRANSFER",
              reference: reference || `PAY-${Date.now().toString().slice(-6)}`,
              status: "COMPLETED",
              createdAt: new Date().toISOString(),
            });
            return successResponse(payment, 201);
          }
        }
        return errorResponse("Invoice/Bill record not found", "NOT_FOUND", 404);
      }

      const isCustomerPayment = invoice.invoiceType !== "VENDOR_PURCHASE";

      if (isCustomerPayment) {
        const payment = await AccountsService.recordCustomerPayment(user, {
          invoiceId,
          amount: numericAmount,
          paymentDate,
          paymentMethod: paymentMethod || "BANK_TRANSFER",
          reference,
          bankAccountId,
          notes,
        });
        return successResponse(payment, 201);
      } else {
        if (numericAmount > invoice.balance + 0.01) {
          return errorResponse(`Payment amount cannot exceed remaining balance (${invoice.balance})`, "BAD_REQUEST", 400);
        }
        const newPaidAmount = invoice.paidAmount + numericAmount;
        const newBalance = Math.max(0, invoice.total - newPaidAmount);
        const newStatus = newBalance <= 0.01 ? "PAID" : "PARTIALLY_PAID";
        const paymentRef = reference || `PAY-VEN-${Date.now().toString().slice(-6)}`;
        const payDateObj = paymentDate ? new Date(paymentDate) : new Date();

        const payment = await db.$transaction(async (tx) => {
          let bankAccountRecord: { id: string; accountId: string | null; accountName: string } | null = null;
          if (bankAccountId) {
            bankAccountRecord = await tx.bankAccount.findFirst({
              where: { id: bankAccountId, organizationId: orgId },
              select: { id: true, accountId: true, accountName: true },
            });
            if (!bankAccountRecord) {
              throw new Error("Forbidden: Bank account does not belong to current organization");
            }
          } else {
            bankAccountRecord =
              (await tx.bankAccount.findFirst({
                where: { organizationId: orgId, isDefault: true },
                select: { id: true, accountId: true, accountName: true },
              })) ||
              (await tx.bankAccount.findFirst({
                where: { organizationId: orgId },
                select: { id: true, accountId: true, accountName: true },
              }));
          }

          const createdPayment = await tx.payment.create({
            data: {
              organizationId: orgId,
              paymentReference: paymentRef,
              invoiceId: invoice.id,
              vendorId: invoice.vendorId,
              amount: numericAmount,
              currency: invoice.currency,
              paymentDate: payDateObj,
              paymentMethod: paymentMethod || "BANK_TRANSFER",
              transactionRef: reference,
              notes,
              status: "COMPLETED",
              recordedById: user.employee?.id || "",
            },
          });

          await tx.invoice.update({
            where: { id: invoice.id },
            data: {
              paidAmount: newPaidAmount,
              balance: newBalance <= 0.01 ? 0 : newBalance,
              status: newStatus,
            },
          });

          const bankGlAcc =
            (bankAccountRecord?.accountId
              ? await tx.account.findFirst({ where: { id: bankAccountRecord.accountId, organizationId: orgId } })
              : null) ||
            (await tx.account.findFirst({ where: { organizationId: orgId, code: "1030" } })) ||
            (await tx.account.findFirst({ where: { organizationId: orgId, subcategory: "BANK" } }));

          const apAcc =
            (await tx.account.findFirst({ where: { organizationId: orgId, code: "2010" } })) ||
            (await tx.account.findFirst({ where: { organizationId: orgId, type: "LIABILITY" } }));

          if (bankGlAcc && apAcc) {
            await tx.journalEntry.create({
              data: {
                organizationId: orgId,
                entryNumber: `JRN-${Date.now().toString().slice(-6)}`,
                date: payDateObj,
                reference: `Bill Payment ${invoice.invoiceNumber}`,
                sourceType: "PAYMENT",
                sourceId: createdPayment.id,
                totalAmount: numericAmount,
                status: "POSTED",
                createdById: user.employee?.id || user.id,
                lines: {
                  create: [
                    {
                      accountId: apAcc.id,
                      type: "DEBIT",
                      amount: numericAmount,
                      description: `Settlement for Vendor Bill #${invoice.invoiceNumber}`,
                      entityType: "VENDOR",
                      entityId: invoice.vendorId || undefined,
                    },
                    {
                      accountId: bankGlAcc.id,
                      type: "CREDIT",
                      amount: numericAmount,
                      description: `Disbursement to ${invoice.vendor?.displayName || "Vendor"}`,
                      entityType: "VENDOR",
                      entityId: invoice.vendorId || undefined,
                    },
                  ],
                },
              },
            });

            // Debit Liability (AP) -> decreases balance; Credit Asset (Bank) -> decreases balance
            await tx.account.update({
              where: { id: apAcc.id },
              data: { balance: { decrement: numericAmount } },
            });
            await tx.account.update({
              where: { id: bankGlAcc.id },
              data: { balance: { decrement: numericAmount } },
            });
          }

          if (bankAccountRecord) {
            await tx.bankAccount.update({
              where: { id: bankAccountRecord.id },
              data: {
                currentBalance: { decrement: numericAmount },
                availableBalance: { decrement: numericAmount },
              },
            });
            await tx.bankTransaction.create({
              data: {
                bankAccountId: bankAccountRecord.id,
                date: payDateObj,
                type: "WITHDRAWAL",
                amount: numericAmount,
                payeeOrPayer: invoice.vendor?.displayName || "Vendor Payment",
                reference: paymentRef,
                description: `Disbursement for Bill #${invoice.invoiceNumber}`,
                status: "UNRECONCILED",
              },
            });
          }

          return createdPayment;
        });

        return successResponse(payment, 201);
      }
    } catch (dbErr: any) {
      if (dbErr?.message?.includes("Forbidden") || dbErr?.message?.includes("exceed") || dbErr?.message?.includes("not found")) {
        const status = dbErr.message.includes("Forbidden") ? 403 : 400;
        return errorResponse(dbErr.message, status === 403 ? "FORBIDDEN" : "BAD_REQUEST", status);
      }
      recordDbFailure(dbErr);
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Failed to record payment", "INTERNAL_ERROR", 500);
      }
      const fallbackPay = AccountsStore.addPayment({
        id: `pay_${orgId}_${Date.now()}`,
        organizationId: orgId,
        invoiceId,
        amount: numericAmount,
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
