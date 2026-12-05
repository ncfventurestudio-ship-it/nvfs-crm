import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized, isOfflineDevAuthEnabled } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { isDbCircuitOpen, recordDbFailure } from "@/lib/db";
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

    const { searchParams } = new URL(req.url);
    const companyId = searchParams.get("companyId") || undefined;
    const type = searchParams.get("type") || undefined;
    const status = searchParams.get("status") || undefined;
    const search = searchParams.get("q") || undefined;
    const page = parseInt(searchParams.get("page") || "1", 10);
    const limit = parseInt(searchParams.get("limit") || "25", 10);

    const fallbackTransactions = () => {
      const orgId =
        AccountsService.isGlobalAccountsAuthorized(user) && companyId && companyId !== "ALL"
          ? companyId
          : resolveAuthorizedOrgId(user, companyId === "ALL" ? undefined : companyId);
      const allTxns: any[] = [];
      const invoices = AccountsStore.getInvoices(orgId);
      const bills = AccountsStore.getBills(orgId);
      const payments = AccountsStore.getPayments(orgId);
      const expenses = AccountsStore.getExpenses(orgId);

      for (const inv of invoices) {
        allTxns.push({
          id: inv.id,
          date: inv.invoiceDate,
          transactionId: inv.invoiceNumber,
          type: "INVOICE",
          companyId: orgId,
          companyName: "Naree Foundation Venture Studio (NFVS)",
          companyCode: "NFVS-STUDIO",
          partyName: inv.client?.name || "Customer",
          account: "Accounts Receivable",
          amount: inv.total,
          paymentMethod: "Credit",
          status: inv.status,
          direction: "INFLOW",
          notes: inv.notes,
        });
      }

      for (const b of bills) {
        allTxns.push({
          id: b.id,
          date: b.invoiceDate,
          transactionId: b.invoiceNumber,
          type: "BILL",
          companyId: orgId,
          companyName: "Naree Foundation Venture Studio (NFVS)",
          companyCode: "NFVS-STUDIO",
          partyName: b.vendor?.displayName || "Vendor",
          account: "Accounts Payable",
          amount: b.total,
          paymentMethod: "Credit",
          status: b.status,
          direction: "OUTFLOW",
          notes: b.notes,
        });
      }

      for (const p of payments) {
        allTxns.push({
          id: p.id,
          date: p.paymentDate,
          transactionId: p.reference,
          type: "PAYMENT",
          companyId: orgId,
          companyName: "Naree Foundation Venture Studio (NFVS)",
          companyCode: "NFVS-STUDIO",
          partyName: p.client?.name || p.vendor?.displayName || "Third Party",
          account: "Bank & Cash",
          amount: p.amount,
          paymentMethod: p.paymentMethod,
          status: p.status,
          direction: p.clientId ? "INFLOW" : "OUTFLOW",
          notes: p.notes,
        });
      }

      for (const e of expenses) {
        allTxns.push({
          id: e.id,
          date: e.date,
          transactionId: e.expenseNumber,
          type: "EXPENSE",
          companyId: orgId,
          companyName: "Naree Foundation Venture Studio (NFVS)",
          companyCode: "NFVS-STUDIO",
          partyName: e.employee ? `${e.employee.firstName} ${e.employee.lastName}` : "Expense",
          account: `Expense: ${e.category}`,
          amount: e.amount,
          paymentMethod: e.paymentMethod,
          status: e.status,
          direction: "OUTFLOW",
          notes: e.description,
        });
      }

      let filtered = allTxns;
      if (type && type !== "ALL") filtered = filtered.filter((t) => t.type === type);
      if (status && status !== "ALL") filtered = filtered.filter((t) => t.status === status);
      if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter((t) => t.transactionId.toLowerCase().includes(q) || t.partyName.toLowerCase().includes(q));
      }

      const totalCount = filtered.length;
      const paginated = filtered.slice((page - 1) * limit, page * limit);

      return successResponse({
        transactions: paginated,
        totalCount,
        page,
        limit,
        totalPages: Math.ceil(totalCount / limit) || 1,
        accessibleCompanies: [],
      });
    };

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return fallbackTransactions();
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
    }

    try {
      const data = await AccountsService.getGlobalTransactions(user, {
        companyId,
        type,
        status,
        search,
        page,
        limit,
      });

      return successResponse(data);
    } catch (dbErr: any) {
      if (dbErr instanceof TenantIsolationError || dbErr?.message?.includes("Forbidden")) {
        return errorResponse(dbErr.message, "FORBIDDEN", 403);
      }
      recordDbFailure(dbErr);
      if (isOfflineDevAuthEnabled()) return fallbackTransactions();
      return errorResponse("Failed to retrieve transactions", "INTERNAL_ERROR", 500);
    }
  } catch (error: any) {
    console.error("[Accounts Global Transactions Error]:", error);
    const status = error instanceof TenantIsolationError || error.message?.includes("Forbidden") ? 403 : 500;
    return errorResponse(error.message || "Failed to retrieve transactions", status === 403 ? "FORBIDDEN" : "ERROR", status);
  }
}
