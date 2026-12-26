import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AuthenticatedUser } from "@/types";
import { AccountsService } from "./accounts.service";
import { AccountsStore } from "@/lib/accounts-store";
import {
  isDirectExpenseSubgroup,
  isFixedAssetSubgroup,
} from "@/modules/accounts/constants/account-groups";
import {
  buildAvailableFiscalYears,
  formatFyValue,
  getFyDateRange,
  getFyStartYear,
} from "@/modules/accounts/lib/fiscal-year";

export class AccountsReportsService {
  /**
   * Profit & Loss Statement (Revenue - COGS = Gross Profit - Operating Expenses = Net Profit)
   */
  static async getProfitAndLoss(
    user: AuthenticatedUser,
    startDate?: string,
    endDate?: string,
    fy?: string
  ) {
    const orgId = AccountsService.getOrgId(user);
    const fyRange = getFyDateRange(fy);
    const start = startDate ? new Date(`${startDate}T00:00:00.000Z`) : fyRange.start;
    const end = endDate ? new Date(`${endDate}T23:59:59.999Z`) : fyRange.end;

    let allInvoices: any[] = [];
    let allExpenses: any[] = [];
    let accounts: any[] = [];
    let journals: any[] = [];

    if (isDbCircuitOpen()) {
      allInvoices = AccountsStore.getInvoices(orgId).filter((i) => i.status !== "CANCELLED");
      allExpenses = AccountsStore.getExpenses(orgId);
      accounts = AccountsStore.getAccounts(orgId).filter((a) => a.type === "INCOME" || a.type === "EXPENSE");
      journals = AccountsStore.getJournals(orgId);
    } else {
      try {
        const results = await Promise.all([
          db.invoice.findMany({
            where: {
              organizationId: orgId,
              invoiceType: { not: "VENDOR_PURCHASE" },
              status: { not: "CANCELLED" },
            },
          }),
          db.expense.findMany({
            where: {
              organizationId: orgId,
              status: { in: ["APPROVED", "PAID"] },
            },
          }),
          db.account.findMany({
            where: { organizationId: orgId, type: { in: ["INCOME", "EXPENSE"] } },
          }),
          db.journalEntry.findMany({
            where: { organizationId: orgId },
            include: { lines: true },
          }),
        ]);
        allInvoices = results[0];
        allExpenses = results[1];
        accounts = results[2];
        journals = results[3];
      } catch (err) {
        recordDbFailure(err);
        allInvoices = AccountsStore.getInvoices(orgId).filter((i) => i.status !== "CANCELLED");
        allExpenses = AccountsStore.getExpenses(orgId);
        accounts = AccountsStore.getAccounts(orgId).filter((a) => a.type === "INCOME" || a.type === "EXPENSE");
        journals = AccountsStore.getJournals(orgId);
      }
    }

    const availableYears = buildAvailableFiscalYears([
      ...allInvoices.map((i) => i.invoiceDate),
      ...allExpenses.map((e) => e.date),
      ...journals.map((j) => j.date),
    ]);

    const inRange = (raw: any) => {
      if (!raw) return false;
      const d = new Date(raw);
      return !Number.isNaN(d.getTime()) && d >= start && d <= end;
    };

    const invoices = allInvoices.filter((i) => inRange(i.invoiceDate));
    const expenses = allExpenses.filter((e) => inRange(e.date));

    // Sum journal movement inside [start, end] for income/expense accounts
    const accMap = new Map(accounts.map((a) => [a.id, a]));
    const periodNet = new Map<string, number>();
    for (const j of journals) {
      if (!inRange(j.date)) continue;
      for (const line of j.lines || []) {
        const acc = accMap.get(line.accountId);
        if (!acc) continue;
        const amt = Number(line.amount) || 0;
        const isDr = line.type === "DEBIT";
        const delta = acc.type === "EXPENSE" ? (isDr ? amt : -amt) : isDr ? -amt : amt;
        periodNet.set(acc.id, (periodNet.get(acc.id) || 0) + delta);
      }
    }

    // Operating Revenue
    const operatingRevenue = invoices.reduce((sum, inv) => sum + ((Number(inv.total) || 0) - (Number(inv.taxAmount) || 0)), 0);
    const otherIncome = accounts
      .filter((a) => a.type === "INCOME" && a.code !== "4010")
      .reduce((sum, a) => sum + (periodNet.get(a.id) || 0), 0);
    const totalRevenue = operatingRevenue + otherIncome;

    // Cost of Goods Sold / Direct Costs
    const cogsAccounts = accounts.filter((a) => a.type === "EXPENSE" && isDirectExpenseSubgroup(a.subcategory));
    const cogsAmount = cogsAccounts.reduce((sum, a) => sum + (periodNet.get(a.id) || 0), 0);

    const grossProfit = totalRevenue - cogsAmount;

    // Operating / Indirect Expenses
    const operatingExpenseAccounts = accounts.filter(
      (a) => a.type === "EXPENSE" && !isDirectExpenseSubgroup(a.subcategory)
    );
    const actualExpensesSum = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalOperatingExpenses = Math.max(
      actualExpensesSum,
      operatingExpenseAccounts.reduce((sum, a) => sum + (periodNet.get(a.id) || 0), 0)
    );

    const netProfit = grossProfit - totalOperatingExpenses;

    return {
      fiscalYear: fyRange.fiscalYear,
      availableYears,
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
          category: (e.category || "EXPENSE").replace(/_/g, " "),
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
  static async getBalanceSheet(user: AuthenticatedUser, asOfDate?: string, fy?: string) {
    const orgId = AccountsService.getOrgId(user);
    const fyRange = fy ? getFyDateRange(fy) : null;
    const cutoffDateStr = asOfDate || fyRange?.endDate || new Date().toISOString().split("T")[0];
    const cutoffEnd = new Date(`${cutoffDateStr}T23:59:59.999Z`);

    let accounts: any[] = [];
    let journals: any[] = [];

    if (isDbCircuitOpen()) {
      accounts = AccountsStore.getAccounts(orgId);
      journals = AccountsStore.getJournals(orgId);
    } else {
      try {
        [accounts, journals] = await Promise.all([
          db.account.findMany({
            where: { organizationId: orgId, isActive: true },
            include: { bankAccount: { select: { currentBalance: true } } },
            orderBy: { code: "asc" },
          }),
          db.journalEntry.findMany({
            where: { organizationId: orgId },
            include: { lines: true },
          }),
        ]);
      } catch (err) {
        recordDbFailure(err);
        accounts = AccountsStore.getAccounts(orgId);
        journals = AccountsStore.getJournals(orgId);
      }
    }

    const availableYears = buildAvailableFiscalYears(journals.map((j) => j.date));

    // Roll back any journal lines posted after the selected FY/date cutoff
    const accMap = new Map(accounts.map((a) => [a.id, a]));
    const netAfterCutoff = new Map<string, number>();
    for (const j of journals) {
      const d = new Date(j.date);
      if (Number.isNaN(d.getTime()) || d <= cutoffEnd) continue;
      for (const line of j.lines || []) {
        const acc = accMap.get(line.accountId);
        if (!acc) continue;
        const amt = Number(line.amount) || 0;
        const isDr = line.type === "DEBIT";
        const isDrNormal = acc.type === "ASSET" || acc.type === "EXPENSE";
        const delta = isDrNormal ? (isDr ? amt : -amt) : isDr ? -amt : amt;
        netAfterCutoff.set(acc.id, (netAfterCutoff.get(acc.id) || 0) + delta);
      }
    }

    const resolveAmount = (a: any) => {
      const after = netAfterCutoff.get(a.id) || 0;
      if (fyRange && after !== 0) {
        return (Number(a.balance) || 0) - after;
      }
      if (a.subcategory === "BANK" && typeof a.bankAccount?.currentBalance === "number" && !fyRange) {
        return a.bankAccount.currentBalance;
      }
      return (Number(a.balance) || 0) - after;
    };

    const fixedAssetsList = accounts.filter((a) => a.type === "ASSET" && isFixedAssetSubgroup(a.subcategory));
    const currentAssetsList = accounts.filter((a) => a.type === "ASSET" && !isFixedAssetSubgroup(a.subcategory));
    const currentLiabilitiesList = accounts.filter((a) => a.type === "LIABILITY");
    const equityList = accounts.filter((a) => a.type === "EQUITY");
    const incomeList = accounts.filter((a) => a.type === "INCOME");
    const expenseList = accounts.filter((a) => a.type === "EXPENSE");

    const totalCurrentAssets = currentAssetsList.reduce((sum, a) => sum + resolveAmount(a), 0);
    const totalFixedAssets = fixedAssetsList.reduce((sum, a) => sum + resolveAmount(a), 0);
    const totalAssets = totalCurrentAssets + totalFixedAssets;

    const totalLiabilities = currentLiabilitiesList.reduce((sum, a) => sum + resolveAmount(a), 0);
    const totalEquityRaw = equityList.reduce((sum, a) => sum + resolveAmount(a), 0);
    const totalIncome = incomeList.reduce((sum, a) => sum + resolveAmount(a), 0);
    const totalExpense = expenseList.reduce((sum, a) => sum + resolveAmount(a), 0);
    const currentPeriodEarnings = totalIncome - totalExpense;
    const totalEquity = totalEquityRaw + currentPeriodEarnings;
    const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;

    return {
      fiscalYear: fyRange?.fiscalYear || getFyDateRange().fiscalYear,
      availableYears,
      asOf: cutoffDateStr,
      assets: {
        currentAssets: currentAssetsList.map((a) => ({
          name: a.name,
          code: a.code,
          amount: resolveAmount(a),
        })),
        fixedAssets: fixedAssetsList.map((a) => ({
          name: a.name,
          code: a.code,
          amount: resolveAmount(a),
        })),
        totalAssets,
      },
      liabilities: {
        currentLiabilities: currentLiabilitiesList.map((a) => ({
          name: a.name,
          code: a.code,
          amount: resolveAmount(a),
        })),
        totalLiabilities,
      },
      equity: {
        items: equityList.map((a) => ({
          name: a.name,
          code: a.code,
          amount: resolveAmount(a),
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
  static async getCashFlow(user: AuthenticatedUser, fy?: string) {
    const orgId = AccountsService.getOrgId(user);
    const fyRange = getFyDateRange(fy);

    let allReceived: any[] = [];
    let allMade: any[] = [];
    let allExpenses: any[] = [];

    if (isDbCircuitOpen()) {
      allReceived = AccountsStore.getPayments(orgId, "RECEIVED");
      allMade = AccountsStore.getPayments(orgId, "MADE");
      allExpenses = AccountsStore.getExpenses(orgId);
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
            where: { organizationId: orgId, status: { in: ["APPROVED", "PAID"] } },
          }),
        ]);
        allReceived = results[0];
        allMade = results[1];
        allExpenses = results[2];
      } catch (err) {
        recordDbFailure(err);
        allReceived = AccountsStore.getPayments(orgId, "RECEIVED");
        allMade = AccountsStore.getPayments(orgId, "MADE");
        allExpenses = AccountsStore.getExpenses(orgId);
      }
    }

    const availableYears = buildAvailableFiscalYears([
      ...allReceived.map((p) => p.paymentDate || p.date),
      ...allMade.map((p) => p.paymentDate || p.date),
      ...allExpenses.map((e) => e.date),
    ]);

    const inRange = (raw: any) => {
      if (!raw) return false;
      const d = new Date(raw);
      return !Number.isNaN(d.getTime()) && d >= fyRange.start && d <= fyRange.end;
    };

    const paymentsReceived = allReceived.filter((p) => inRange(p.paymentDate || p.date));
    const paymentsMade = allMade.filter((p) => inRange(p.paymentDate || p.date));
    const expenses = allExpenses.filter((e) => inRange(e.date));

    const cashFromCustomers = paymentsReceived.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const cashPaidToVendors = paymentsMade.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const cashPaidForExpenses = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const netOperatingCashFlow = cashFromCustomers - (cashPaidToVendors + cashPaidForExpenses);

    return {
      fiscalYear: fyRange.fiscalYear,
      availableYears,
      period: { start: fyRange.startDate, end: fyRange.endDate },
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

  /**
   * Monthly Sales & Accounts Comparison Report (Indian FY: Apr–Mar)
   * Compares selected FY against a comparison FY across Sales, Collections, Purchases, Expenses, and Net Profit.
   */
  static async getMonthlySalesComparison(
    user: AuthenticatedUser,
    fyParam?: string,
    compareFyParam?: string
  ) {
    const orgId = AccountsService.getOrgId(user);
    const getFyStartYear = (d: Date) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
    const formatFy = (yr: number) => `${yr}-${String(yr + 1).slice(-2)}`;
    const parseFyStart = (param: string | undefined, fallback: number) => {
      if (param && /^\d{4}-\d{2}$/.test(param)) {
        const y = Number(param.slice(0, 4));
        if (Number.isFinite(y) && y >= 2000 && y <= 2100) return y;
      }
      return fallback;
    };

    const currentFyStart = getFyStartYear(new Date());
    const fyStart = parseFyStart(fyParam, currentFyStart);
    const compareFyStart =
      compareFyParam === "NONE" ? null : parseFyStart(compareFyParam, fyStart - 1);

    let salesInvoices: any[] = [];
    let vendorBills: any[] = [];
    let paymentsReceived: any[] = [];
    let expenses: any[] = [];

    const loadOffline = () => {
      salesInvoices = AccountsStore.getInvoices(orgId).filter((i) => i.status !== "CANCELLED");
      vendorBills = AccountsStore.getBills(orgId).filter((b) => b.status !== "CANCELLED");
      paymentsReceived = AccountsStore.getPayments(orgId, "RECEIVED");
      expenses = AccountsStore.getExpenses(orgId);
    };

    if (isDbCircuitOpen()) {
      loadOffline();
    } else {
      try {
        [salesInvoices, vendorBills, paymentsReceived, expenses] = await Promise.all([
          db.invoice.findMany({
            where: {
              organizationId: orgId,
              invoiceType: { not: "VENDOR_PURCHASE" },
              status: { not: "CANCELLED" },
            },
            select: {
              id: true,
              invoiceDate: true,
              subtotal: true,
              taxAmount: true,
              total: true,
            },
          }),
          db.invoice.findMany({
            where: {
              organizationId: orgId,
              invoiceType: "VENDOR_PURCHASE",
              status: { not: "CANCELLED" },
            },
            select: {
              id: true,
              invoiceDate: true,
              subtotal: true,
              taxAmount: true,
              total: true,
            },
          }),
          db.payment.findMany({
            where: {
              organizationId: orgId,
              status: "COMPLETED",
              clientId: { not: null },
            },
            select: {
              id: true,
              paymentDate: true,
              amount: true,
            },
          }),
          db.expense.findMany({
            where: {
              organizationId: orgId,
              status: { in: ["APPROVED", "PAID"] },
            },
            select: {
              id: true,
              date: true,
              amount: true,
            },
          }),
        ]);
      } catch (err) {
        recordDbFailure(err);
        loadOffline();
      }
    }

    const FY_MONTH_ORDER = [3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2]; // Apr..Mar
    const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const availableYearsSet = new Set<number>([currentFyStart, currentFyStart - 1, currentFyStart - 2]);
    const trackYear = (raw: any) => {
      const d = raw ? new Date(raw) : null;
      if (d && !Number.isNaN(d.getTime())) availableYearsSet.add(getFyStartYear(d));
    };
    for (const inv of salesInvoices) trackYear(inv.invoiceDate);
    for (const bill of vendorBills) trackYear(bill.invoiceDate);
    for (const pay of paymentsReceived) trackYear(pay.paymentDate);
    for (const exp of expenses) trackYear(exp.date);

    const availableYears = Array.from(availableYearsSet)
      .sort((a, b) => b - a)
      .map((yr) => ({
        value: formatFy(yr),
        label: `FY ${formatFy(yr)}`,
      }));

    const buildBuckets = (startYear: number) => {
      const buckets = FY_MONTH_ORDER.map((mIdx) => {
        const year = mIdx >= 3 ? startYear : startYear + 1;
        return {
          monthIndex: mIdx,
          year,
          label: MONTH_NAMES[mIdx],
          fullLabel: `${MONTH_NAMES[mIdx]} ${year}`,
          sales: 0,
          tax: 0,
          grossSales: 0,
          invoiceCount: 0,
          collections: 0,
          purchases: 0,
          expenses: 0,
          netProfit: 0,
        };
      });

      const indexOf = (raw: any) => {
        if (!raw) return -1;
        const d = new Date(raw);
        if (Number.isNaN(d.getTime())) return -1;
        if (getFyStartYear(d) !== startYear) return -1;
        return FY_MONTH_ORDER.indexOf(d.getMonth());
      };

      for (const inv of salesInvoices) {
        const idx = indexOf(inv.invoiceDate);
        if (idx === -1) continue;
        const total = Number(inv.total) || 0;
        const tax = Number(inv.taxAmount) || 0;
        const sub = Number(inv.subtotal ?? total - tax) || 0;
        buckets[idx].sales += sub;
        buckets[idx].tax += tax;
        buckets[idx].grossSales += total;
        buckets[idx].invoiceCount += 1;
      }

      for (const pay of paymentsReceived) {
        const idx = indexOf(pay.paymentDate);
        if (idx === -1) continue;
        buckets[idx].collections += Number(pay.amount) || 0;
      }

      for (const bill of vendorBills) {
        const idx = indexOf(bill.invoiceDate);
        if (idx === -1) continue;
        const total = Number(bill.total) || 0;
        const tax = Number(bill.taxAmount) || 0;
        buckets[idx].purchases += Number(bill.subtotal ?? total - tax) || 0;
      }

      for (const exp of expenses) {
        const idx = indexOf(exp.date);
        if (idx === -1) continue;
        buckets[idx].expenses += Number(exp.amount) || 0;
      }

      for (const b of buckets) {
        b.sales = Math.round(b.sales * 100) / 100;
        b.tax = Math.round(b.tax * 100) / 100;
        b.grossSales = Math.round(b.grossSales * 100) / 100;
        b.collections = Math.round(b.collections * 100) / 100;
        b.purchases = Math.round(b.purchases * 100) / 100;
        b.expenses = Math.round(b.expenses * 100) / 100;
        b.netProfit = Math.round((b.sales - b.purchases - b.expenses) * 100) / 100;
      }

      return buckets;
    };

    const currentBuckets = buildBuckets(fyStart);
    const compareBuckets = compareFyStart !== null ? buildBuckets(compareFyStart) : null;

    const pctChange = (curr: number, prev: number) => {
      if (Math.abs(prev) < 0.01) return curr > 0 ? null : 0;
      return Math.round(((curr - prev) / Math.abs(prev)) * 1000) / 10;
    };

    const months = currentBuckets.map((b, idx) => {
      const prevMonth = idx > 0 ? currentBuckets[idx - 1] : null;
      const cmp = compareBuckets ? compareBuckets[idx] : null;
      return {
        ...b,
        totalOutflow: Math.round((b.purchases + b.expenses) * 100) / 100,
        momGrowthPct: prevMonth ? pctChange(b.sales, prevMonth.sales) : null,
        compareSales: cmp ? cmp.sales : 0,
        compareGrossSales: cmp ? cmp.grossSales : 0,
        compareCollections: cmp ? cmp.collections : 0,
        compareOutflow: cmp ? Math.round((cmp.purchases + cmp.expenses) * 100) / 100 : 0,
        compareNetProfit: cmp ? cmp.netProfit : 0,
        yoyGrowthPct: cmp ? pctChange(b.sales, cmp.sales) : null,
      };
    });

    const sumKey = (arr: any[], key: string) =>
      Math.round(arr.reduce((s, x) => s + (Number(x[key]) || 0), 0) * 100) / 100;

    const totalSales = sumKey(months, "sales");
    const totalTax = sumKey(months, "tax");
    const totalGrossSales = sumKey(months, "grossSales");
    const totalInvoices = sumKey(months, "invoiceCount");
    const totalCollections = sumKey(months, "collections");
    const totalPurchases = sumKey(months, "purchases");
    const totalExpenses = sumKey(months, "expenses");
    const totalOutflow = Math.round((totalPurchases + totalExpenses) * 100) / 100;
    const totalNetProfit = Math.round((totalSales - totalOutflow) * 100) / 100;

    const compareTotalSales = compareBuckets ? sumKey(compareBuckets, "sales") : 0;
    const compareTotalCollections = compareBuckets ? sumKey(compareBuckets, "collections") : 0;
    const compareTotalOutflow = compareBuckets
      ? Math.round((sumKey(compareBuckets, "purchases") + sumKey(compareBuckets, "expenses")) * 100) / 100
      : 0;
    const compareTotalProfit = compareBuckets ? sumKey(compareBuckets, "netProfit") : 0;

    const activeMonths = months.filter((m) => m.sales > 0).length;
    const bestMonth = months.reduce(
      (best, m) => (m.sales > best.sales ? m : best),
      months[0]
    );

    return {
      fiscalYear: formatFy(fyStart),
      compareFiscalYear: compareFyStart !== null ? formatFy(compareFyStart) : "NONE",
      availableYears,
      months,
      summary: {
        totalSales,
        totalTax,
        totalGrossSales,
        totalInvoices,
        totalCollections,
        collectionRate:
          totalGrossSales > 0 ? Math.round((totalCollections / totalGrossSales) * 1000) / 10 : 0,
        totalPurchases,
        totalExpenses,
        totalOutflow,
        totalNetProfit,
        netMarginPct: totalSales > 0 ? Math.round((totalNetProfit / totalSales) * 1000) / 10 : 0,
        avgMonthlySales: activeMonths > 0 ? Math.round(totalSales / activeMonths) : 0,
        bestMonth:
          bestMonth && bestMonth.sales > 0
            ? { label: bestMonth.fullLabel, sales: bestMonth.sales }
            : null,
        compareTotalSales,
        compareTotalCollections,
        compareTotalOutflow,
        compareTotalProfit,
        yoySalesGrowthPct:
          compareFyStart !== null ? pctChange(totalSales, compareTotalSales) : null,
        yoyProfitGrowthPct:
          compareFyStart !== null ? pctChange(totalNetProfit, compareTotalProfit) : null,
      },
    };
  }

  /**
   * Year-by-Year Accounts Record & Progress Report across all Financial Years (Apr–Mar)
   */
  static async getYearlyProgressReport(user: AuthenticatedUser, selectedFyParam?: string) {
    const orgId = AccountsService.getOrgId(user);
    const currentFyStart = getFyStartYear();
    const selectedRange = getFyDateRange(selectedFyParam);

    let salesInvoices: any[] = [];
    let vendorBills: any[] = [];
    let paymentsReceived: any[] = [];
    let expenses: any[] = [];
    let accounts: any[] = [];
    let journals: any[] = [];

    const loadOffline = () => {
      salesInvoices = AccountsStore.getInvoices(orgId).filter((i) => i.status !== "CANCELLED");
      vendorBills = AccountsStore.getBills(orgId).filter((b) => b.status !== "CANCELLED");
      paymentsReceived = AccountsStore.getPayments(orgId, "RECEIVED");
      expenses = AccountsStore.getExpenses(orgId);
      accounts = AccountsStore.getAccounts(orgId);
      journals = AccountsStore.getJournals(orgId);
    };

    if (isDbCircuitOpen()) {
      loadOffline();
    } else {
      try {
        [salesInvoices, vendorBills, paymentsReceived, expenses, accounts, journals] =
          await Promise.all([
            db.invoice.findMany({
              where: {
                organizationId: orgId,
                invoiceType: { not: "VENDOR_PURCHASE" },
                status: { not: "CANCELLED" },
              },
              select: { invoiceDate: true, subtotal: true, taxAmount: true, total: true },
            }),
            db.invoice.findMany({
              where: {
                organizationId: orgId,
                invoiceType: "VENDOR_PURCHASE",
                status: { not: "CANCELLED" },
              },
              select: { invoiceDate: true, subtotal: true, taxAmount: true, total: true },
            }),
            db.payment.findMany({
              where: { organizationId: orgId, status: "COMPLETED", clientId: { not: null } },
              select: { paymentDate: true, amount: true },
            }),
            db.expense.findMany({
              where: { organizationId: orgId, status: { in: ["APPROVED", "PAID"] } },
              select: { date: true, amount: true },
            }),
            db.account.findMany({
              where: { organizationId: orgId, isActive: true },
              select: { id: true, type: true, balance: true },
            }),
            db.journalEntry.findMany({
              where: { organizationId: orgId },
              include: { lines: true },
            }),
          ]);
      } catch (err) {
        recordDbFailure(err);
        loadOffline();
      }
    }

    const availableYears = buildAvailableFiscalYears(
      [
        ...salesInvoices.map((i) => i.invoiceDate),
        ...vendorBills.map((b) => b.invoiceDate),
        ...paymentsReceived.map((p) => p.paymentDate || p.date),
        ...expenses.map((e) => e.date),
        ...journals.map((j) => j.date),
      ],
      4
    );

    const accMap = new Map(accounts.map((a) => [a.id, a]));
    const pctChange = (curr: number, prev: number) => {
      if (Math.abs(prev) < 0.01) return curr > 0 ? null : 0;
      return Math.round(((curr - prev) / Math.abs(prev)) * 1000) / 10;
    };

    // Build records chronologically oldest → newest so YoY growth is easy to compute
    const ascYears = [...availableYears].sort((a, b) => a.startDate.localeCompare(b.startDate));
    const records = ascYears.map((yr) => {
      const start = new Date(`${yr.startDate}T00:00:00.000Z`);
      const end = new Date(`${yr.endDate}T23:59:59.999Z`);
      const startYear = Number(yr.value.slice(0, 4));
      const inYr = (raw: any) => {
        if (!raw) return false;
        const d = new Date(raw);
        return !Number.isNaN(d.getTime()) && d >= start && d <= end;
      };

      const invs = salesInvoices.filter((i) => inYr(i.invoiceDate));
      const bills = vendorBills.filter((b) => inYr(b.invoiceDate));
      const pays = paymentsReceived.filter((p) => inYr(p.paymentDate || p.date));
      const exps = expenses.filter((e) => inYr(e.date));

      const sales = Math.round(
        invs.reduce((s, i) => s + (Number(i.subtotal ?? (Number(i.total) || 0) - (Number(i.taxAmount) || 0)) || 0), 0) * 100
      ) / 100;
      const tax = Math.round(invs.reduce((s, i) => s + (Number(i.taxAmount) || 0), 0) * 100) / 100;
      const grossSales = Math.round(invs.reduce((s, i) => s + (Number(i.total) || 0), 0) * 100) / 100;
      const collections = Math.round(pays.reduce((s, p) => s + (Number(p.amount) || 0), 0) * 100) / 100;
      const purchases = Math.round(
        bills.reduce((s, b) => s + (Number(b.subtotal ?? (Number(b.total) || 0) - (Number(b.taxAmount) || 0)) || 0), 0) * 100
      ) / 100;
      const expTotal = Math.round(exps.reduce((s, e) => s + (Number(e.amount) || 0), 0) * 100) / 100;
      const totalOutflow = Math.round((purchases + expTotal) * 100) / 100;
      const netProfit = Math.round((sales - totalOutflow) * 100) / 100;

      // Closing balance sheet position as of end of this FY
      const netAfter = new Map<string, number>();
      let journalCount = 0;
      for (const j of journals) {
        const d = new Date(j.date);
        if (Number.isNaN(d.getTime())) continue;
        if (d >= start && d <= end) journalCount += 1;
        if (d <= end) continue;
        for (const line of j.lines || []) {
          const acc = accMap.get(line.accountId);
          if (!acc) continue;
          const amt = Number(line.amount) || 0;
          const isDr = line.type === "DEBIT";
          const isDrNormal = acc.type === "ASSET" || acc.type === "EXPENSE";
          const delta = isDrNormal ? (isDr ? amt : -amt) : isDr ? -amt : amt;
          netAfter.set(acc.id, (netAfter.get(acc.id) || 0) + delta);
        }
      }

      let closingAssets = 0;
      let closingLiabilities = 0;
      let closingEquityBase = 0;
      let closingIncome = 0;
      let closingExpense = 0;
      for (const acc of accounts) {
        const bal = (Number(acc.balance) || 0) - (netAfter.get(acc.id) || 0);
        if (acc.type === "ASSET") closingAssets += bal;
        else if (acc.type === "LIABILITY") closingLiabilities += bal;
        else if (acc.type === "EQUITY") closingEquityBase += bal;
        else if (acc.type === "INCOME") closingIncome += bal;
        else if (acc.type === "EXPENSE") closingExpense += bal;
      }

      return {
        fiscalYear: yr.value,
        label: yr.label,
        startDate: yr.startDate,
        endDate: yr.endDate,
        status: startYear === currentFyStart ? ("CURRENT" as const) : ("ARCHIVED" as const),
        invoiceCount: invs.length,
        billCount: bills.length,
        expenseCount: exps.length,
        journalCount,
        sales,
        tax,
        grossSales,
        collections,
        collectionRate:
          grossSales > 0 ? Math.round((collections / grossSales) * 1000) / 10 : 0,
        purchases,
        expenses: expTotal,
        totalOutflow,
        netProfit,
        netMarginPct: sales > 0 ? Math.round((netProfit / sales) * 1000) / 10 : 0,
        closingAssets: Math.round(closingAssets * 100) / 100,
        closingLiabilities: Math.round(closingLiabilities * 100) / 100,
        closingEquity: Math.round((closingEquityBase + (closingIncome - closingExpense)) * 100) / 100,
        salesGrowthPct: null as number | null,
        profitGrowthPct: null as number | null,
      };
    });

    for (let i = 1; i < records.length; i++) {
      records[i].salesGrowthPct = pctChange(records[i].sales, records[i - 1].sales);
      records[i].profitGrowthPct = pctChange(records[i].netProfit, records[i - 1].netProfit);
    }

    const selectedRecord =
      records.find((r) => r.fiscalYear === selectedRange.fiscalYear) ||
      records[records.length - 1] ||
      null;

    return {
      selectedFiscalYear: selectedRecord?.fiscalYear || formatFyValue(currentFyStart),
      availableYears,
      years: records,
      selectedYear: selectedRecord,
    };
  }
}
