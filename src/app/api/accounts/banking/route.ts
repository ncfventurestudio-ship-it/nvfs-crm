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

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getBankAccounts(orgId));
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
    }

    try {
      const accounts = await db.bankAccount.findMany({
        where: { organizationId: orgId },
        include: {
          transactions: {
            orderBy: { date: "desc" },
            take: 25,
          },
        },
        orderBy: { createdAt: "asc" },
      });

      return successResponse(accounts);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getBankAccounts(orgId));
      return errorResponse("Failed to fetch bank accounts", "INTERNAL_ERROR", 500);
    }
  } catch (error: any) {
    console.error("[Accounts Banking GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch bank accounts", "INTERNAL_ERROR", 500);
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
    const { action } = body;

    // Action 1: Create new Bank Account
    if (action === "CREATE_ACCOUNT") {
      const { accountName, bankName, accountNumber, accountType, ifscOrSwift, branchName, openingBalance } = body;
      if (!accountName || !bankName || !accountNumber) {
        return errorResponse("Account Name, Bank Name, and Account Number are required", "BAD_REQUEST", 400);
      }

      if (isDbCircuitOpen()) {
        if (!isOfflineDevAuthEnabled()) {
          return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
        }
        const newBank = AccountsStore.addBankAccount({
          id: `bank_${orgId}_${Date.now()}`,
          organizationId: orgId,
          accountName,
          bankName,
          accountNumber,
          accountType: accountType || "CURRENT",
          ifscOrSwift: ifscOrSwift || "N/A",
          branchName: branchName || "Main Branch",
          currency: "INR",
          openingBalance: Number(openingBalance) || 0,
          currentBalance: Number(openingBalance) || 0,
          isDefault: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          transactions: [],
        });
        return successResponse(newBank, 201);
      }

      try {
        // Create linked Account in Chart of Accounts
        const code = `10${Math.floor(50 + Math.random() * 40)}`;
        const glAccount = await db.account.create({
          data: {
            organizationId: orgId,
            code,
            name: `${bankName} - ${accountName}`,
            type: "ASSET",
            subcategory: accountType === "CASH" ? "CURRENT_ASSET" : "BANK",
            balance: Number(openingBalance) || 0.0,
            currency: "INR",
          },
        });

        const bank = await db.bankAccount.create({
          data: {
            organizationId: orgId,
            accountId: glAccount.id,
            accountName,
            bankName,
            accountNumber,
            accountType: accountType || "CURRENT",
            ifscOrSwift,
            branchName,
            currentBalance: Number(openingBalance) || 0.0,
            availableBalance: Number(openingBalance) || 0.0,
            currency: "INR",
          },
        });

        return successResponse(bank, 201);
      } catch (dbErr) {
        recordDbFailure(dbErr);
        if (!isOfflineDevAuthEnabled()) {
          return errorResponse("Failed to create bank account", "INTERNAL_ERROR", 500);
        }
        const fallbackBank = AccountsStore.addBankAccount({
          id: `bank_${orgId}_${Date.now()}`,
          organizationId: orgId,
          accountName,
          bankName,
          accountNumber,
          accountType: accountType || "CURRENT",
          ifscOrSwift: ifscOrSwift || "N/A",
          branchName: branchName || "Main Branch",
          currency: "INR",
          openingBalance: Number(openingBalance) || 0,
          currentBalance: Number(openingBalance) || 0,
          isDefault: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          transactions: [],
        });
        return successResponse(fallbackBank, 201);
      }
    }

    // Action 2: Bank Transfer between accounts
    if (action === "TRANSFER") {
      const { fromAccountId, toAccountId, amount, date, reference, notes } = body;
      const transferAmount = Number(amount);
      if (!fromAccountId || !toAccountId || !Number.isFinite(transferAmount) || transferAmount <= 0) {
        return errorResponse("Source, Destination, and positive Amount are required", "BAD_REQUEST", 400);
      }
      if (fromAccountId === toAccountId) {
        return errorResponse("Source and destination accounts must be different", "BAD_REQUEST", 400);
      }

      try {
        const fromBank = await db.bankAccount.findFirst({ where: { id: fromAccountId, organizationId: orgId } });
        const toBank = await db.bankAccount.findFirst({ where: { id: toAccountId, organizationId: orgId } });

        if (!fromBank || !toBank) {
          return errorResponse("Bank account not found in current organization", "NOT_FOUND", 404);
        }

        const txnRef = reference || `TRF-${Date.now().toString().slice(-6)}`;
        const txnDate = date ? new Date(date) : new Date();

        await db.$transaction([
          db.bankAccount.update({
            where: { id: fromAccountId },
            data: {
              currentBalance: { decrement: transferAmount },
              availableBalance: { decrement: transferAmount },
            },
          }),
          db.bankAccount.update({
            where: { id: toAccountId },
            data: {
              currentBalance: { increment: transferAmount },
              availableBalance: { increment: transferAmount },
            },
          }),
          db.bankTransaction.create({
            data: {
              bankAccountId: fromAccountId,
              date: txnDate,
              type: "TRANSFER",
              amount: transferAmount,
              payeeOrPayer: `Transfer to ${toBank.accountName}`,
              reference: txnRef,
              description: notes || "Internal fund transfer",
              status: "RECONCILED",
              reconciledAt: new Date(),
            },
          }),
          db.bankTransaction.create({
            data: {
              bankAccountId: toAccountId,
              date: txnDate,
              type: "DEPOSIT",
              amount: transferAmount,
              payeeOrPayer: `Transfer from ${fromBank.accountName}`,
              reference: txnRef,
              description: notes || "Internal fund transfer",
              status: "RECONCILED",
              reconciledAt: new Date(),
            },
          }),
        ]);

        return successResponse({ success: true, message: "Transfer completed successfully" });
      } catch (dbErr) {
        recordDbFailure(dbErr);
        if (!isOfflineDevAuthEnabled()) {
          return errorResponse("Failed to complete bank transfer", "INTERNAL_ERROR", 500);
        }
        return successResponse({ success: true, message: "Transfer recorded successfully (offline ledger mode)" });
      }
    }

    // Action 3: Reconcile transaction
    if (action === "RECONCILE") {
      const { transactionId, status } = body;
      if (!transactionId) return errorResponse("Transaction ID is required", "BAD_REQUEST", 400);

      try {
        const existingTxn = await db.bankTransaction.findFirst({
          where: { id: transactionId, bankAccount: { organizationId: orgId } },
        });
        if (!existingTxn) {
          return errorResponse("Bank transaction not found in current organization", "NOT_FOUND", 404);
        }

        const txn = await db.bankTransaction.update({
          where: { id: transactionId },
          data: {
            status: status || "RECONCILED",
            reconciledAt: status === "UNRECONCILED" ? null : new Date(),
          },
        });

        return successResponse(txn);
      } catch (dbErr) {
        recordDbFailure(dbErr);
        if (!isOfflineDevAuthEnabled()) {
          return errorResponse("Failed to reconcile transaction", "INTERNAL_ERROR", 500);
        }
        return successResponse({ id: transactionId, status: status || "RECONCILED" });
      }
    }

    return errorResponse("Unknown action", "BAD_REQUEST", 400);
  } catch (error: any) {
    console.error("[Accounts Banking POST Error]:", error);
    return errorResponse(error.message || "Failed to process banking request", "INTERNAL_ERROR", 500);
  }
}
