import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AuthenticatedUser } from "@/types";
import { AccountsService } from "./accounts.service";
import { AccountsStore } from "@/lib/accounts-store";

export class AccountsReportsService {
  /**
   * Profit & Loss Statement (Revenue - COGS = Gross Profit - Operating Expenses = Net Profit)
   */
  static async getProfitAndLoss(user: AuthenticatedUser, startDate?: string, endDate?: string) {
    const orgId = AccountsService.getOrgId(user);
    const start = startDate ? new Date(startDate) : new Date(new Date().getFullYear(), 0, 1);
    const end = endDate ? new Date(endDate) : new Date();

    let invoices: any[] = [];
    let expenses: any[] = [];
    let accounts: any[] = [];

    if (isDbCircuitOpen()) {
      invoices = AccountsStore.getInvoices(orgId);
      expenses = AccountsStore.getExpenses(orgId);
      accounts = AccountsStore.getAccounts(orgId).filter((a) => a.type === "INCOME" || a.type === "EXPENSE");
    } else {
      try {
        const results = await Promise.all([
          db.invoice.findMany({
            where: {
              organizationId: orgId,
              invoiceType: { not: "VENDOR_PURCHASE" },
              status: { not: "CANCELLED" },
              invoiceDate: { gte: start, lte: end },
            },
          }),
          db.expense.findMany({
            where: {
              organizationId: orgId,
              status: { in: ["APPROVED", "PAID"] },
              date: { gte: start, lte: end },
            },
          }),
          db.account.findMany({
            where: { organizationId: orgId, type: { in: ["INCOME", "EXPENSE"] } },
          }),
        ]);
        invoices = results[0];
        expenses = results[1];
        accounts = results[2];
      } catch (err) {
        recordDbFailure(err);
        invoices = AccountsStore.getInvoices(orgId);
        expenses = AccountsStore.getExpenses(orgId);
        accounts = AccountsStore.getAccounts(orgId).filter((a) => a.type === "INCOME" || a.type === "EXPENSE");
      }
    }

    // Operating Revenue
    const operatingRevenue = invoices.reduce((sum, inv) => sum + (inv.total - inv.taxAmount), 0);
    const otherIncome = accounts
      .filter((a) => a.type === "INCOME" && a.code !== "4010")
      .reduce((sum, a) => sum + a.balance, 0);
    const totalRevenue = operatingRevenue + otherIncome;

    // Cost of Goods Sold / Direct Costs
    const cogsAccounts = accounts.filter((a) => a.subcategory === "DIRECT_EXPENSE");
    const cogsAmount = cogsAccounts.reduce((sum, a) => sum + a.balance, 0);

    const grossProfit = totalRevenue - cogsAmount;

    // Operating Expenses
    const operatingExpenseAccounts = accounts.filter((a) => a.subcategory === "OPERATING_EXPENSE");
    const actualExpensesSum = expenses.reduce((sum, e) => sum + e.amount, 0);
    const totalOperatingExpenses = Math.max(
      actualExpensesSum,
      operatingExpenseAccounts.reduce((sum, a) => sum + a.balance, 0)
    );

    const netProfit = grossProfit - totalOperatingExpenses;

    return {
      period: { start: start.toISOString().split("T")[0], end: end.toISOString().split("T")[0] },
      revenue: {
        operatingRevenue,
        otherIncome,
        totalRevenue,
      },
      costOfGoodsSold: {
        directCosts: cogsAmount,
        totalCogs: cogsAmount,
      },
      grossProfit,
      operatingExpenses: {
        breakdown: expenses.slice(0, 10).map((e) => ({
          category: e.category.replace(/_/g, " "),
          amount: e.amount,
        })),
        totalOperatingExpenses,
      },
      netProfit,
      grossMargin: totalRevenue > 0 ? ((grossProfit / totalRevenue) * 100).toFixed(1) : "0.0",
      netMargin: totalRevenue > 0 ? ((netProfit / totalRevenue) * 100).toFixed(1) : "0.0",
    };
  }

  /**
   * Balance Sheet (Assets = Liabilities + Equity)
   */
  static async getBalanceSheet(user: AuthenticatedUser, asOfDate?: string) {
    const orgId = AccountsService.getOrgId(user);
    let accounts: any[] = [];

    if (isDbCircuitOpen()) {
      accounts = AccountsStore.getAccounts(orgId);
    } else {
      try {
        accounts = await db.account.findMany({
          where: { organizationId: orgId, isActive: true },
          include: { bankAccount: { select: { currentBalance: true } } },
          orderBy: { code: "asc" },
        });
      } catch (err) {
        recordDbFailure(err);
        accounts = AccountsStore.getAccounts(orgId);
      }
    }

    const resolveAmount = (a: any) =>
      a.subcategory === "BANK" && typeof a.bankAccount?.currentBalance === "number"
        ? a.bankAccount.currentBalance
        : a.balance;

    const currentAssetsList = accounts.filter(
      (a) => a.type === "ASSET" && (a.subcategory === "CURRENT_ASSET" || a.subcategory === "BANK" || a.subcategory === "TAX_PAYABLE")
    );
    const fixedAssetsList = accounts.filter((a) => a.type === "ASSET" && a.subcategory === "FIXED_ASSET");
    const currentLiabilitiesList = accounts.filter((a) => a.type === "LIABILITY");
    const equityList = accounts.filter((a) => a.type === "EQUITY");
    const incomeList = accounts.filter((a) => a.type === "INCOME");
    const expenseList = accounts.filter((a) => a.type === "EXPENSE");

    const totalCurrentAssets = currentAssetsList.reduce((sum, a) => sum + resolveAmount(a), 0);
    const totalFixedAssets = fixedAssetsList.reduce((sum, a) => sum + a.balance, 0);
    const totalAssets = totalCurrentAssets + totalFixedAssets;

    const totalLiabilities = currentLiabilitiesList.reduce((sum, a) => sum + a.balance, 0);
    const totalEquityRaw = equityList.reduce((sum, a) => sum + a.balance, 0);
    const totalIncome = incomeList.reduce((sum, a) => sum + a.balance, 0);
    const totalExpense = expenseList.reduce((sum, a) => sum + a.balance, 0);
    const currentPeriodEarnings = totalIncome - totalExpense;
    const totalEquity = totalEquityRaw + currentPeriodEarnings;
    const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;

    return {
      asOf: asOfDate || new Date().toISOString().split("T")[0],
      assets: {
        currentAssets: currentAssetsList.map((a) => ({
          name: a.name,
          code: a.code,
          amount: resolveAmount(a),
        })),
        fixedAssets: fixedAssetsList.map((a) => ({
          name: a.name,
          code: a.code,
          amount: a.balance,
        })),
        totalAssets,
      },
      liabilities: {
        currentLiabilities: currentLiabilitiesList.map((a) => ({
          name: a.name,
          code: a.code,
          amount: a.balance,
        })),
        totalLiabilities,
      },
      equity: {
        items: equityList.map((a) => ({
          name: a.name,
          code: a.code,
          amount: a.balance,
        })),
        retainedEarnings: currentPeriodEarnings,
        totalEquity,
      },
      totalLiabilitiesAndEquity,
      isBalanced: Math.abs(totalAssets - totalLiabilitiesAndEquity) < 1,
    };
  }

  /**
   * Trial Balance (Validates Total Debits = Total Credits across all Accounts)
   */
  static async getTrialBalance(user: AuthenticatedUser) {
    const orgId = AccountsService.getOrgId(user);
    let accounts: any[] = [];

    if (isDbCircuitOpen()) {
      accounts = AccountsStore.getAccounts(orgId);
    } else {
      try {
        accounts = await db.account.findMany({
          where: { organizationId: orgId, isActive: true },
          orderBy: { code: "asc" },
        });
      } catch (err) {
        recordDbFailure(err);
        accounts = AccountsStore.getAccounts(orgId);
      }
    }

    let grandTotalDebit = 0;
    let grandTotalCredit = 0;

    // Account.balance already accumulates all posted JournalLines with normal-balance sign:
    // ASSET / EXPENSE positive = Debit; LIABILITY / EQUITY / INCOME positive = Credit.
    const rows = accounts.map((acc) => {
      const bal = Number(acc.balance) || 0;
      const isDebitNormal = acc.type === "ASSET" || acc.type === "EXPENSE";
      let finalDebit = 0;
      let finalCredit = 0;

      if (isDebitNormal) {
        if (bal >= 0) finalDebit = bal;
        else finalCredit = Math.abs(bal);
      } else {
        if (bal >= 0) finalCredit = bal;
        else finalDebit = Math.abs(bal);
      }

      grandTotalDebit += finalDebit;
      grandTotalCredit += finalCredit;

      return {
        id: acc.id,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        subcategory: acc.subcategory,
        debit: finalDebit,
        credit: finalCredit,
      };
    });

    return {
      rows,
      totals: {
        debit: grandTotalDebit,
        credit: grandTotalCredit,
        difference: Math.abs(grandTotalDebit - grandTotalCredit),
        isBalanced: Math.abs(grandTotalDebit - grandTotalCredit) < 1,
      },
    };
  }

  /**
   * Cash Flow Statement (Operating, Investing, Financing activities)
   */
  static async getCashFlow(user: AuthenticatedUser) {
    const orgId = AccountsService.getOrgId(user);
    let paymentsReceived: any[] = [];
    let paymentsMade: any[] = [];
    let expenses: any[] = [];

    if (isDbCircuitOpen()) {
      paymentsReceived = AccountsStore.getPayments(orgId, "RECEIVED");
      paymentsMade = AccountsStore.getPayments(orgId, "MADE");
      expenses = AccountsStore.getExpenses(orgId);
    } else {
      try {
        const results = await Promise.all([
          db.payment.findMany({
            where: { organizationId: orgId, status: "COMPLETED", clientId: { not: null } },
          }),
          db.payment.findMany({
            where: { organizationId: orgId, status: "COMPLETED", vendorId: { not: null } },
          }),
          db.expense.findMany({
            where: { organizationId: orgId, status: "APPROVED" },
          }),
        ]);
        paymentsReceived = results[0];
        paymentsMade = results[1];
        expenses = results[2];
      } catch (err) {
        recordDbFailure(err);
        paymentsReceived = AccountsStore.getPayments(orgId, "RECEIVED");
        paymentsMade = AccountsStore.getPayments(orgId, "MADE");
        expenses = AccountsStore.getExpenses(orgId);
      }
    }

    const cashFromCustomers = paymentsReceived.reduce((sum, p) => sum + p.amount, 0);
    const cashPaidToVendors = paymentsMade.reduce((sum, p) => sum + p.amount, 0);
    const cashPaidForExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);

    const netOperatingCashFlow = cashFromCustomers - (cashPaidToVendors + cashPaidForExpenses);

    return {
      operatingActivities: {
        receiptsFromCustomers: cashFromCustomers,
        paymentsToVendors: cashPaidToVendors,
        paymentsForOperatingExpenses: cashPaidForExpenses,
        netCashFromOperations: netOperatingCashFlow,
      },
      investingActivities: {
        capitalExpenditures: 0,
        equipmentPurchases: 0,
        netCashFromInvesting: 0,
      },
      financingActivities: {
        equityInvestments: 0,
        loanRepayments: 0,
        netCashFromFinancing: 0,
      },
      netCashFlow: netOperatingCashFlow,
    };
  }

  /**
   * GST / Tax Summary Report (GSTR-1 Outward, GSTR-2 Inward, Net GSTR-3B Liability)
   */
  static async getTaxReport(user: AuthenticatedUser) {
    const orgId = AccountsService.getOrgId(user);
    let salesInvoices: any[] = [];
    let vendorBills: any[] = [];
    let taxRates: any[] = [];

    if (isDbCircuitOpen()) {
      salesInvoices = AccountsStore.getInvoices(orgId);
      vendorBills = AccountsStore.getBills(orgId);
      taxRates = AccountsStore.getTaxSummary(orgId).rates;
    } else {
      try {
        const results = await Promise.all([
          db.invoice.findMany({
            where: { organizationId: orgId, invoiceType: { not: "VENDOR_PURCHASE" }, status: { not: "CANCELLED" } },
            include: { client: { select: { name: true, taxId: true } } },
          }),
          db.invoice.findMany({
            where: { organizationId: orgId, invoiceType: "VENDOR_PURCHASE", status: { not: "CANCELLED" } },
            include: { vendor: { select: { displayName: true, taxId: true } } },
          }),
          db.taxRate.findMany({ where: { organizationId: orgId } }),
        ]);
        salesInvoices = results[0];
        vendorBills = results[1];
        taxRates = results[2];
      } catch (err) {
        recordDbFailure(err);
        salesInvoices = AccountsStore.getInvoices(orgId);
        vendorBills = AccountsStore.getBills(orgId);
        taxRates = AccountsStore.getTaxSummary(orgId).rates;
      }
    }

    let outwardTaxable = 0;
    let outwardCgst = 0;
    let outwardSgst = 0;
    let outwardIgst = 0;

    for (const inv of salesInvoices) {
      outwardTaxable += inv.subtotal;
      outwardCgst += inv.taxAmount / 2;
      outwardSgst += inv.taxAmount / 2;
    }

    let inwardTaxable = 0;
    let inwardCgst = 0;
    let inwardSgst = 0;
    let inwardIgst = 0;

    for (const bill of vendorBills) {
      inwardTaxable += bill.subtotal;
      inwardCgst += bill.taxAmount / 2;
      inwardSgst += bill.taxAmount / 2;
    }

    const netCgstPayable = Math.max(0, outwardCgst - inwardCgst);
    const netSgstPayable = Math.max(0, outwardSgst - inwardSgst);
    const netIgstPayable = Math.max(0, outwardIgst - inwardIgst);
    const totalNetPayable = netCgstPayable + netSgstPayable + netIgstPayable;

    return {
      gstr1Summary: {
        totalTaxableValue: outwardTaxable,
        cgst: outwardCgst,
        sgst: outwardSgst,
        igst: outwardIgst,
        totalTax: outwardCgst + outwardSgst + outwardIgst,
        invoicesCount: salesInvoices.length,
      },
      gstr2Summary: {
        totalTaxableValue: inwardTaxable,
        cgst: inwardCgst,
        sgst: inwardSgst,
        igst: inwardIgst,
        totalInputTaxCredit: inwardCgst + inwardSgst + inwardIgst,
        billsCount: vendorBills.length,
      },
      gstr3bLiability: {
        cgstPayable: netCgstPayable,
        sgstPayable: netSgstPayable,
        igstPayable: netIgstPayable,
        totalNetPayable,
      },
      ratesConfig: taxRates,
    };
  }
}
