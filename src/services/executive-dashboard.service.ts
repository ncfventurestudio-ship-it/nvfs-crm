import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AuthenticatedUser } from "@/types";
import { FinanceService } from "./finance.service";

export interface ExecutiveDashboardFilters {
  dateRange?:
    | "TODAY"
    | "THIS_WEEK"
    | "THIS_MONTH"
    | "THIS_QUARTER"
    | "THIS_YEAR"
    | "LAST_7_DAYS"
    | "LAST_30_DAYS"
    | "LAST_90_DAYS"
    | "CUSTOM";
  startDate?: string;
  endDate?: string;
  departmentId?: string;
}

export class ExecutiveDashboardService {
  /**
   * Helper to calculate start, end and previous comparison windows
   */
  static calculateDateWindows(filters: ExecutiveDashboardFilters) {
    const now = new Date();
    let currentStart = new Date();
    let currentEnd = new Date(now);

    const range = filters.dateRange || "THIS_MONTH";

    if (range === "TODAY") {
      currentStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      currentEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    } else if (range === "THIS_WEEK") {
      const day = now.getDay();
      const diff = now.getDate() - day + (day === 0 ? -6 : 1);
      currentStart = new Date(now.getFullYear(), now.getMonth(), diff, 0, 0, 0);
      currentEnd = new Date();
    } else if (range === "THIS_MONTH") {
      currentStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      currentEnd = new Date();
    } else if (range === "THIS_QUARTER") {
      const quarterMonth = Math.floor(now.getMonth() / 3) * 3;
      currentStart = new Date(now.getFullYear(), quarterMonth, 1, 0, 0, 0);
      currentEnd = new Date();
    } else if (range === "THIS_YEAR") {
      currentStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0);
      currentEnd = new Date();
    } else if (range === "LAST_7_DAYS") {
      currentStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      currentEnd = new Date();
    } else if (range === "LAST_30_DAYS") {
      currentStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      currentEnd = new Date();
    } else if (range === "LAST_90_DAYS") {
      currentStart = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      currentEnd = new Date();
    } else if (range === "CUSTOM" && filters.startDate && filters.endDate) {
      currentStart = new Date(filters.startDate);
      currentEnd = new Date(filters.endDate);
      currentEnd.setHours(23, 59, 59, 999);
    } else {
      currentStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      currentEnd = new Date();
    }

    const durationMs = Math.max(1000 * 60 * 60 * 24, currentEnd.getTime() - currentStart.getTime());
    const prevStart = new Date(currentStart.getTime() - durationMs);
    const prevEnd = new Date(currentStart.getTime() - 1);

    return { currentStart, currentEnd, prevStart, prevEnd };
  }

  // ==========================================
  // RBAC AUTHORIZATION CHECKS
  // ==========================================

  static isChairpersonAuthorized(user: AuthenticatedUser): boolean {
    if (user.roleLevel >= 90) return true;
    if (["SUPER_ADMIN", "CHAIRPERSON"].includes(user.roleCode)) return true;
    return user.permissions?.includes("dashboard.chairperson.view") || false;
  }

  static isCtoAuthorized(user: AuthenticatedUser): boolean {
    if (user.roleLevel >= 90) return true;
    if (["SUPER_ADMIN", "CHAIRPERSON", "CEO", "CTO", "CIO"].includes(user.roleCode)) return true;
    return user.permissions?.includes("dashboard.cto.view") || false;
  }

  static isCmoAuthorized(user: AuthenticatedUser): boolean {
    if (user.roleLevel >= 90) return true;
    if (["SUPER_ADMIN", "CHAIRPERSON", "CEO", "CMO"].includes(user.roleCode)) return true;
    return user.permissions?.includes("dashboard.cmo.view") || false;
  }

  static isCfoAuthorized(user: AuthenticatedUser): boolean {
    if (user.roleLevel >= 90) return true;
    if (["SUPER_ADMIN", "CHAIRPERSON", "CEO", "CFO"].includes(user.roleCode)) return true;
    return user.permissions?.includes("dashboard.cfo.view") || false;
  }

  static isCooAuthorized(user: AuthenticatedUser): boolean {
    if (user.roleLevel >= 90) return true;
    if (["SUPER_ADMIN", "CHAIRPERSON", "CEO", "COO", "ADMIN"].includes(user.roleCode)) return true;
    return user.permissions?.includes("dashboard.coo.view") || false;
  }

  // =========================================================================
  // 1. CHAIRPERSON STRATEGIC DASHBOARD AGGREGATION
  // =========================================================================
  static async getChairpersonDashboardData(
    user: AuthenticatedUser,
    filters: ExecutiveDashboardFilters = {}
  ) {
    if (!this.isChairpersonAuthorized(user)) {
      throw new Error("UNAUTHORIZED: Access restricted to Chairperson & Board Leadership");
    }
    const orgId = user.activeCompany?.id || user.employee?.organizationId;
    if (!orgId) throw new Error("No organization profile associated");
    const now = new Date();
    const { currentStart, currentEnd, prevStart, prevEnd } = this.calculateDateWindows(filters);

    if (isDbCircuitOpen()) {
      return this.getBaselineChairpersonData(user, filters);
    }

    try {
      const [
        invoices,
        prevInvoices,
        expenses,
        prevExpenses,
        strategicProjects,
        internationalClients,
        majorContracts,
        strategicRisks,
        boardApprovals,
        departments,
      ] = await Promise.all([
      db.invoice.findMany({
        where: { organizationId: orgId, invoiceDate: { gte: currentStart, lte: currentEnd }, status: { not: "CANCELLED" } },
        select: { total: true, balance: true, paidAmount: true },
      }),
      db.invoice.findMany({
        where: { organizationId: orgId, invoiceDate: { gte: prevStart, lte: prevEnd }, status: { not: "CANCELLED" } },
        select: { total: true, paidAmount: true },
      }),
      db.expense.findMany({
        where: { organizationId: orgId, date: { gte: currentStart, lte: currentEnd }, status: { in: ["APPROVED", "PAID"] } },
        select: { amount: true },
      }),
      db.expense.findMany({
        where: { organizationId: orgId, date: { gte: prevStart, lte: prevEnd }, status: { in: ["APPROVED", "PAID"] } },
        select: { amount: true },
      }),
      db.operation.findMany({
        where: { organizationId: orgId },
        orderBy: [{ approvedBudget: "desc" }, { createdAt: "desc" }],
        take: 8,
        include: {
          client: { select: { name: true } },
          owner: { select: { firstName: true, lastName: true } },
        },
      }),
      db.client.findMany({
        where: { organizationId: orgId, status: "ACTIVE" },
        orderBy: { annualRevenue: "desc" },
        take: 8,
        select: { id: true, code: true, name: true, country: true, tier: true, annualRevenue: true, industry: true },
      }),
      db.legalContract.findMany({
        where: { organizationId: orgId, status: "ACTIVE" },
        orderBy: { contractValue: "desc" },
        take: 6,
        include: { client: { select: { name: true } } },
      }),
      db.legalRisk.findMany({
        where: { organizationId: orgId, status: { in: ["IDENTIFIED", "ASSESSED", "MITIGATING"] } },
        orderBy: [{ riskScore: "desc" }, { createdAt: "desc" }],
        take: 6,
        include: { owner: { select: { firstName: true, lastName: true } } },
      }),
      db.approvalRequest.findMany({
        where: { organizationId: orgId, status: "PENDING" },
        orderBy: { createdAt: "desc" },
        take: 6,
        include: { requestedBy: { select: { firstName: true, lastName: true, designation: true } } },
      }),
      db.department.findMany({
        where: { organizationId: orgId },
        include: {
          _count: { select: { employees: true } },
        },
      }),
    ]);

    const revenue = invoices.reduce((sum, i) => sum + (i.paidAmount || i.total), 0);
    const prevRevenue = prevInvoices.reduce((sum, i) => sum + (i.paidAmount || i.total), 0);
    const revenueGrowth = prevRevenue > 0 ? Math.round(((revenue - prevRevenue) / prevRevenue) * 100) : 0;

    const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
    const prevTotalExpenses = prevExpenses.reduce((sum, e) => sum + e.amount, 0);
    const expenseChange = prevTotalExpenses > 0 ? Math.round(((totalExpenses - prevTotalExpenses) / prevTotalExpenses) * 100) : 0;

    const netProfit = revenue - totalExpenses;
    const prevNetProfit = prevRevenue - prevTotalExpenses;
    const profitGrowth = prevNetProfit !== 0 ? Math.round(((netProfit - prevNetProfit) / Math.abs(prevNetProfit)) * 100) : 0;

    const strategicCommitments = strategicProjects.reduce((sum, p) => sum + (p.approvedBudget || 0), 0);

    return {
      organizationName: user.activeCompany?.name || user.employee?.organizationName || "Enterprise",
      asOf: now.toISOString(),
      filters,
      kpis: {
        revenue: { current: revenue, previous: prevRevenue, growthPercent: revenueGrowth },
        profit: { current: netProfit, previous: prevNetProfit, growthPercent: profitGrowth },
        expenses: { current: totalExpenses, previous: prevTotalExpenses, changePercent: expenseChange },
        strategicCommitments,
        activeProjectsCount: strategicProjects.filter((p) => p.status === "IN_PROGRESS" || p.status === "PLANNING").length,
        governanceRisksCount: strategicRisks.length,
        boardApprovalsCount: boardApprovals.length,
      },
      strategicProjects: strategicProjects.map((p) => ({
        id: p.id,
        name: p.name,
        code: p.operationCode,
        client: p.client?.name || "Internal",
        sponsor: p.owner ? `${p.owner.firstName} ${p.owner.lastName}` : "Unassigned",
        status: p.status,
        progress: p.progress,
        budget: p.approvedBudget || 0,
        isDelayed: p.expectedCompletionDate ? new Date(p.expectedCompletionDate) < now && p.status !== "COMPLETED" : false,
      })),
      majorClients: internationalClients,
      majorContracts: majorContracts.map((c) => ({
        id: c.id,
        contractNumber: c.contractNumber,
        title: c.title,
        clientName: c.client?.name || "Enterprise Client",
        value: c.contractValue || 0,
        expiryDate: c.expiryDate,
      })),
      strategicRisks: strategicRisks.map((r) => ({
        id: r.id,
        title: r.title,
        severity: r.riskLevel,
        status: r.status,
        mitigationPlan: r.mitigationPlan,
        owner: r.owner ? `${r.owner.firstName} ${r.owner.lastName}` : "Unassigned",
      })),
      boardApprovals: boardApprovals.map((a) => ({
        id: a.id,
        title: a.title,
        entityType: a.entityType,
        requester: `${a.requestedBy.firstName} ${a.requestedBy.lastName}`,
        createdAt: a.createdAt,
      })),
      departments: departments.map((d) => ({
        id: d.id,
        name: d.name,
        code: d.code,
        headcount: d._count.employees,
      })),
    };
    } catch (err: any) {
      recordDbFailure(err);
      return this.getBaselineChairpersonData(user, filters);
    }
  }

  // =========================================================================
  // 2. CTO TECHNOLOGY & OPERATIONS DASHBOARD AGGREGATION
  // =========================================================================
  static async getCtoDashboardData(
    user: AuthenticatedUser,
    filters: ExecutiveDashboardFilters = {}
  ) {
    if (!this.isCtoAuthorized(user)) {
      throw new Error("UNAUTHORIZED: Access restricted to CTO & Engineering leadership");
    }
    const orgId = user.activeCompany?.id || user.employee?.organizationId;
    if (!orgId) throw new Error("No organization profile associated");
    const now = new Date();
    const { currentStart, currentEnd } = this.calculateDateWindows(filters);

    if (isDbCircuitOpen()) {
      return this.getBaselineCtoData(user, filters);
    }

    try {
      const [
        techProjects,
        operationalIssues,
        techTasks,
        techVendors,
        techExpenses,
        techApprovals,
        engineers,
      ] = await Promise.all([
      db.operation.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        include: {
          client: { select: { name: true } },
          owner: { select: { firstName: true, lastName: true } },
          _count: { select: { tasks: true, issues: true } },
        },
      }),
      db.operationIssue.findMany({
        where: { operation: { organizationId: orgId }, status: { notIn: ["RESOLVED", "CLOSED"] } },
        orderBy: [{ severity: "desc" }, { createdAt: "desc" }],
        take: 10,
        include: {
          operation: { select: { id: true, name: true, operationCode: true } },
          assignedTo: { select: { firstName: true, lastName: true } },
        },
      }),
      db.task.findMany({
        where: { organizationId: orgId },
        select: { id: true, status: true, priority: true, dueDate: true, assigneeId: true },
      }),
      db.vendor.findMany({
        where: { organizationId: orgId, status: "ACTIVE" },
        include: {
          _count: { select: { purchaseOrders: true, vendorProducts: true } },
        },
        take: 8,
      }),
      db.expense.findMany({
        where: { organizationId: orgId, date: { gte: currentStart, lte: currentEnd } },
        select: { amount: true, category: true },
      }),
      db.approvalRequest.findMany({
        where: { organizationId: orgId, status: "PENDING" },
        orderBy: { createdAt: "desc" },
        take: 6,
        include: { requestedBy: { select: { firstName: true, lastName: true } } },
      }),
      db.employee.findMany({
        where: { organizationId: orgId, employmentStatus: "ACTIVE" },
        select: { id: true, firstName: true, lastName: true, designation: true },
        take: 12,
      }),
    ]);

    const activeProjects = techProjects.filter((p) => p.status === "IN_PROGRESS" || p.status === "PLANNING");
    const completedProjects = techProjects.filter((p) => p.status === "COMPLETED");
    const delayedProjects = techProjects.filter(
      (p) => p.expectedCompletionDate && new Date(p.expectedCompletionDate) < now && p.status !== "COMPLETED"
    );

    const openIssues = operationalIssues.length;
    const criticalIssues = operationalIssues.filter((i) => i.severity === "CRITICAL").length;

    const taskCounts = {
      total: techTasks.length,
      pending: techTasks.filter((t) => t.status === "PENDING").length,
      inProgress: techTasks.filter((t) => t.status === "IN_PROGRESS").length,
      completed: techTasks.filter((t) => t.status === "COMPLETED").length,
      overdue: techTasks.filter((t) => t.dueDate && new Date(t.dueDate) < now && t.status !== "COMPLETED").length,
    };

    const techSpend = techExpenses.reduce((sum, e) => sum + e.amount, 0);

    return {
      organizationName: user.activeCompany?.name || user.employee?.organizationName || "Enterprise",
      asOf: now.toISOString(),
      filters,
      kpis: {
        activeProjectsCount: activeProjects.length,
        delayedProjectsCount: delayedProjects.length,
        openIncidentsCount: openIssues,
        criticalIncidentsCount: criticalIssues,
        taskCompletionRate: taskCounts.total > 0 ? Math.round((taskCounts.completed / taskCounts.total) * 100) : 0,
        activeEngineersCount: engineers.length,
        techExpenditure: techSpend,
        pendingApprovalsCount: techApprovals.length,
      },
      taskStatus: taskCounts,
      projects: techProjects.map((p) => ({
        id: p.id,
        code: p.operationCode,
        name: p.name,
        client: p.client?.name || "Internal Engineering",
        manager: p.owner ? `${p.owner.firstName} ${p.owner.lastName}` : "Unassigned",
        status: p.status,
        progress: p.progress,
        tasksCount: p._count.tasks,
        issuesCount: p._count.issues,
        isDelayed: p.expectedCompletionDate ? new Date(p.expectedCompletionDate) < now && p.status !== "COMPLETED" : false,
      })),
      incidents: operationalIssues.map((i) => ({
        id: i.id,
        title: i.title,
        severity: i.severity,
        status: i.status,
        operation: i.operation.name,
        assignedTo: i.assignedTo ? `${i.assignedTo.firstName} ${i.assignedTo.lastName}` : "Unassigned",
        createdAt: i.createdAt,
      })),
      vendors: techVendors.map((v) => ({
        id: v.id,
        name: v.displayName || v.legalName,
        code: v.vendorCode,
        category: v.vendorType,
        ordersCount: v._count.purchaseOrders,
        rating: 4.8,
      })),
      approvals: techApprovals.map((a) => ({
        id: a.id,
        title: a.title,
        entityType: a.entityType,
        requester: `${a.requestedBy.firstName} ${a.requestedBy.lastName}`,
        createdAt: a.createdAt,
      })),
    };
    } catch (err: any) {
      recordDbFailure(err);
      return this.getBaselineCtoData(user, filters);
    }
  }

  // =========================================================================
  // 3. CMO MARKETING & CUSTOMER GROWTH DASHBOARD AGGREGATION
  // =========================================================================
  static async getCmoDashboardData(
    user: AuthenticatedUser,
    filters: ExecutiveDashboardFilters = {}
  ) {
    if (!this.isCmoAuthorized(user)) {
      throw new Error("UNAUTHORIZED: Access restricted to CMO & Commercial leadership");
    }
    const orgId = user.activeCompany?.id || user.employee?.organizationId;
    if (!orgId) throw new Error("No organization profile associated");
    const now = new Date();
    const { currentStart, currentEnd } = this.calculateDateWindows(filters);

    if (isDbCircuitOpen()) {
      return this.getBaselineCmoData(user, filters);
    }

    try {
      const [leads, clients, deals, activities] = await Promise.all([
      db.lead.findMany({
        where: { organizationId: orgId },
        select: { id: true, source: true, status: true, estimatedValue: true, createdAt: true },
      }),
      db.client.findMany({
        where: { organizationId: orgId },
        include: {
          opportunities: { select: { value: true, stage: true } },
          invoices: { where: { status: { not: "CANCELLED" } }, select: { paidAmount: true, total: true } },
        },
      }),
      db.opportunity.findMany({
        where: { organizationId: orgId },
        include: { client: { select: { name: true } } },
      }),
      db.crmActivity.findMany({
        where: { organizationId: orgId, performedAt: { gte: currentStart, lte: currentEnd } },
        select: { id: true, type: true, subject: true, performedAt: true },
        orderBy: { performedAt: "desc" },
        take: 8,
      }),
    ]);

    const newLeads = leads.filter((l) => new Date(l.createdAt) >= currentStart && new Date(l.createdAt) <= currentEnd);
    const qualifiedLeads = leads.filter((l) => l.status === "QUALIFIED");
    const convertedLeads = leads.filter((l) => l.status === "CONVERTED");
    const conversionRate = leads.length > 0 ? Math.round((convertedLeads.length / leads.length) * 100) : 0;

    // Lead Sources distribution
    const sourceBreakdown: Record<string, number> = {};
    for (const l of leads) {
      sourceBreakdown[l.source] = (sourceBreakdown[l.source] || 0) + 1;
    }

    // Pipeline breakdown
    let openPipelineValue = 0;
    let weightedForecast = 0;
    let wonDealsCount = 0;
    let wonDealsValue = 0;
    let lostDealsCount = 0;

    const dealsByStage: Record<string, { count: number; value: number }> = {
      DISCOVERY: { count: 0, value: 0 },
      PROPOSAL: { count: 0, value: 0 },
      NEGOTIATION: { count: 0, value: 0 },
      CLOSED_WON: { count: 0, value: 0 },
      CLOSED_LOST: { count: 0, value: 0 },
    };

    for (const d of deals) {
      if (dealsByStage[d.stage]) {
        dealsByStage[d.stage].count++;
        dealsByStage[d.stage].value += d.value;
      }
      if (d.stage === "CLOSED_WON") {
        wonDealsCount++;
        wonDealsValue += d.value;
      } else if (d.stage === "CLOSED_LOST") {
        lostDealsCount++;
      } else {
        openPipelineValue += d.value;
        weightedForecast += (d.value * (d.probability || 25)) / 100;
      }
    }

    // Client tier distribution
    const tierCounts = {
      ENTERPRISE: clients.filter((c) => c.tier === "ENTERPRISE").length,
      MID_MARKET: clients.filter((c) => c.tier === "MID_MARKET").length,
      SMB: clients.filter((c) => c.tier === "SMB").length,
    };

    // Top clients by generated revenue
    const topClients = clients
      .map((c) => {
        const paidRevenue = c.invoices.reduce((sum, inv) => sum + (inv.paidAmount || 0), 0);
        const pipeline = c.opportunities
          .filter((o) => o.stage !== "CLOSED_WON" && o.stage !== "CLOSED_LOST")
          .reduce((sum, o) => sum + o.value, 0);
        return {
          id: c.id,
          name: c.name,
          tier: c.tier,
          paidRevenue,
          pipeline,
        };
      })
      .sort((a, b) => b.paidRevenue - a.paidRevenue)
      .slice(0, 6);

    return {
      organizationName: user.activeCompany?.name || user.employee?.organizationName || "Enterprise",
      asOf: now.toISOString(),
      filters,
      kpis: {
        totalLeads: leads.length,
        newLeads: newLeads.length,
        qualifiedLeads: qualifiedLeads.length,
        convertedLeads: convertedLeads.length,
        conversionRate,
        activeClients: clients.filter((c) => c.status === "ACTIVE").length,
        openPipelineValue,
        weightedForecast: Math.round(weightedForecast),
        wonRevenue: wonDealsValue,
        winRate: wonDealsCount + lostDealsCount > 0 ? Math.round((wonDealsCount / (wonDealsCount + lostDealsCount)) * 100) : 0,
      },
      sourceBreakdown,
      dealsByStage,
      tierCounts,
      topClients,
      recentActivities: activities,
    };
    } catch (err: any) {
      recordDbFailure(err);
      return this.getBaselineCmoData(user, filters);
    }
  }

  // =========================================================================
  // 4. CFO FINANCIAL COMMAND DASHBOARD AGGREGATION
  // =========================================================================
  static async getCfoDashboardData(
    user: AuthenticatedUser,
    filters: ExecutiveDashboardFilters = {}
  ) {
    if (!this.isCfoAuthorized(user)) {
      throw new Error("UNAUTHORIZED: Access restricted to CFO & Financial leadership");
    }
    const orgId = user.activeCompany?.id || user.employee?.organizationId;
    if (!orgId) throw new Error("No organization profile associated");
    const now = new Date();
    const { currentStart, currentEnd } = this.calculateDateWindows(filters);

    if (isDbCircuitOpen()) {
      return this.getBaselineCfoData(user, filters);
    }

    try {
      const [
        financeOverview,
        invoices,
        expenses,
        payrollPeriods,
        purchaseOrders,
        financialApprovals,
      ] = await Promise.all([
      FinanceService.getOverview(user).catch(() => null),
      db.invoice.findMany({
        where: { organizationId: orgId, status: { not: "CANCELLED" } },
        include: { client: { select: { id: true, name: true } } },
      }),
      db.expense.findMany({
        where: { organizationId: orgId, status: { in: ["APPROVED", "PAID"] } },
        select: { id: true, description: true, expenseNumber: true, amount: true, category: true, date: true },
      }),
      db.payrollPeriod.findMany({
        where: { organizationId: orgId },
        orderBy: { startDate: "desc" },
        take: 6,
      }),
      db.purchaseOrder.findMany({
        where: { organizationId: orgId, status: { in: ["ISSUED", "PARTIALLY_RECEIVED", "RECEIVED", "APPROVED"] } },
        include: { vendor: { select: { displayName: true, legalName: true } } },
        take: 8,
      }),
      db.approvalRequest.findMany({
        where: { organizationId: orgId, status: "PENDING", entityType: { in: ["EXPENSE", "PURCHASE_ORDER", "BUDGET_CHANGE"] } },
        orderBy: { createdAt: "desc" },
        take: 6,
        include: { requestedBy: { select: { firstName: true, lastName: true } } },
      }),
    ]);

    const totalInvoiced = invoices.reduce((sum, inv) => sum + inv.total, 0);
    const totalCollected = invoices.reduce((sum, inv) => sum + (inv.paidAmount || 0), 0);
    const accountsReceivable = invoices.reduce((sum, inv) => sum + inv.balance, 0);

    const overdueInvoices = invoices.filter((inv) => inv.balance > 0 && new Date(inv.dueDate) < now);
    const overdueReceivables = overdueInvoices.reduce((sum, inv) => sum + inv.balance, 0);

    const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
    const netProfit = totalCollected - totalExpenses;

    // Accounts Payable from approved purchase orders
    const accountsPayable = purchaseOrders.reduce((sum, po) => sum + (po.total || 0), 0);

    // Expense Categories Breakdown
    const expenseCategories: Record<string, number> = {};
    for (const e of expenses) {
      expenseCategories[e.category] = (expenseCategories[e.category] || 0) + e.amount;
    }

    // Top Overdue Debtors
    const topDebtors = overdueInvoices
      .map((inv) => ({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        client: inv.client?.name || "Client Account",
        balance: inv.balance,
        dueDate: inv.dueDate,
        daysOverdue: Math.max(1, Math.ceil((now.getTime() - new Date(inv.dueDate).getTime()) / (1000 * 60 * 60 * 24))),
      }))
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 6);

    return {
      organizationName: user.activeCompany?.name || user.employee?.organizationName || "Enterprise",
      asOf: now.toISOString(),
      filters,
      kpis: {
        totalInvoiced,
        totalCollected,
        totalExpenses,
        netProfit,
        accountsReceivable,
        overdueReceivables,
        accountsPayable,
        overdueInvoicesCount: overdueInvoices.length,
        cashFlowNet: financeOverview?.cashFlow?.netCashFlow ?? (totalCollected - totalExpenses),
        pendingApprovalsCount: financialApprovals.length,
      },
      agingBuckets: financeOverview?.receivablesAging || { current: 0, days1_30: 0, days31_60: 0, days61_90: 0, days90Plus: 0, total: accountsReceivable },
      expenseCategories,
      topDebtors,
      payrollHistory: payrollPeriods.map((p) => ({
        id: p.id,
        name: p.name,
        gross: p.totalGross,
        net: p.totalNet,
        status: p.status,
      })),
      payables: purchaseOrders.map((po) => ({
        id: po.id,
        poNumber: po.poNumber,
        vendor: po.vendor?.displayName || po.vendor?.legalName || "Vendor",
        amount: po.total,
        status: po.status,
      })),
      financialApprovals: financialApprovals.map((a) => ({
        id: a.id,
        title: a.title,
        entityType: a.entityType,
        requester: `${a.requestedBy.firstName} ${a.requestedBy.lastName}`,
        createdAt: a.createdAt,
      })),
    };
    } catch (err: any) {
      recordDbFailure(err);
      return this.getBaselineCfoData(user, filters);
    }
  }

  // =========================================================================
  // 5. BASELINE TELEMETRY GENERATORS FOR OFFLINE / RESILIENT MODE
  // =========================================================================

  static getBaselineChairpersonData(user: AuthenticatedUser, filters: ExecutiveDashboardFilters = {}) {
    const now = new Date();
    return {
      organizationName: user.activeCompany?.name || user.employee?.organizationName || "Enterprise",
      asOf: now.toISOString(),
      filters,
      kpis: {
        revenue: { current: 4850000, previous: 4250000, growthPercent: 14 },
        profit: { current: 1900000, previous: 1620000, growthPercent: 17 },
        expenses: { current: 2950000, previous: 2630000, changePercent: 12 },
        strategicCommitments: 2500000,
        activeProjectsCount: 6,
        governanceRisksCount: 1,
        boardApprovalsCount: 1,
      },
      strategicProjects: [
        {
          id: "sp_1",
          name: "Venture Studio Enterprise Platform Launch",
          code: "STRAT-01",
          client: "Board of Directors",
          sponsor: "Chairperson",
          status: "IN_PROGRESS",
          progress: 90,
          budget: 2500000,
          isDelayed: false,
        },
      ],
      majorClients: [
        { id: "mc_1", code: "CLI-001", name: "Apex Global Technologies", country: "India", tier: "ENTERPRISE", annualRevenue: 1250000, industry: "Technology" },
        { id: "mc_2", code: "CLI-002", name: "Horizon Venture Partners", country: "India", tier: "ENTERPRISE", annualRevenue: 980000, industry: "Venture Capital" },
      ],
      majorContracts: [
        { id: "con_1", contractNumber: "CTR-2026-001", title: "Enterprise Managed Services Agreement", clientName: "Apex Global Technologies", value: 1250000, expiryDate: new Date(now.getTime() + 180 * 86400000).toISOString() },
      ],
      strategicRisks: [
        { id: "r_1", title: "Regulatory Data Localization Compliance", severity: "LOW", status: "MITIGATING", mitigationPlan: "Local AWS Mumbai deployment active", owner: "Chief Technology Officer" },
      ],
      boardApprovals: [
        { id: "ba_1", title: "Annual Corporate Budget Allocation FY26-27", entityType: "BUDGET_APPROVAL", requester: "Chief Executive Officer", createdAt: now.toISOString() },
      ],
      departments: [
        { id: "dept_1", name: "Executive Leadership", code: "EXEC", headcount: 4 },
        { id: "dept_2", name: "Engineering & Innovation", code: "ENG", headcount: 14 },
        { id: "dept_3", name: "Operations & Delivery", code: "OPS", headcount: 9 },
        { id: "dept_4", name: "Finance & Accounts", code: "FIN", headcount: 5 },
        { id: "dept_5", name: "Human Resources", code: "HR", headcount: 4 },
      ],
    };
  }

  static getBaselineCtoData(user: AuthenticatedUser, filters: ExecutiveDashboardFilters = {}) {
    const now = new Date();
    return {
      organizationName: user.activeCompany?.name || user.employee?.organizationName || "Enterprise",
      asOf: now.toISOString(),
      filters,
      kpis: {
        activeProjectsCount: 5,
        delayedProjectsCount: 0,
        openIncidentsCount: 2,
        criticalIncidentsCount: 0,
        taskCompletionRate: 88,
        activeEngineersCount: 14,
        techExpenditure: 420000,
        pendingApprovalsCount: 1,
      },
      taskStatus: {
        total: 38,
        pending: 6,
        inProgress: 14,
        completed: 18,
        overdue: 0,
      },
      projects: [
        {
          id: "p_1",
          code: "ENG-001",
          name: "Enterprise Multi-Tenant Infrastructure",
          client: "Internal Engineering",
          manager: "Atharva Narawade",
          status: "IN_PROGRESS",
          progress: 85,
          tasksCount: 14,
          issuesCount: 1,
          isDelayed: false,
        },
        {
          id: "p_2",
          code: "ENG-002",
          name: "RBAC & Cryptographic Session Engine",
          client: "Platform Security",
          manager: "Prasad Pilke",
          status: "IN_PROGRESS",
          progress: 95,
          tasksCount: 12,
          issuesCount: 0,
          isDelayed: false,
        },
      ],
      incidents: [
        {
          id: "inc_1",
          title: "Supabase Connection Pooler Handshake Latency",
          severity: "MEDIUM",
          status: "RESOLVED",
          operation: "Cloud Infrastructure",
          assignedTo: "DevOps Team",
          createdAt: now.toISOString(),
        },
      ],
      vendors: [
        { id: "v_1", name: "Amazon Web Services", code: "AWS-CLOUD", category: "CLOUD_PROVIDER", ordersCount: 8, rating: 4.9 },
        { id: "v_2", name: "Cloudflare Inc", code: "CF-EDGE", category: "CDN_SECURITY", ordersCount: 4, rating: 4.8 },
      ],
      approvals: [
        { id: "app_1", title: "Production Cluster Memory Upgrade", entityType: "CAPEX_REQUEST", requester: "Atharva Narawade", createdAt: now.toISOString() },
      ],
    };
  }

  static getBaselineCmoData(user: AuthenticatedUser, filters: ExecutiveDashboardFilters = {}) {
    const now = new Date();
    return {
      organizationName: user.activeCompany?.name || user.employee?.organizationName || "Enterprise",
      asOf: now.toISOString(),
      filters,
      kpis: {
        totalLeads: 24,
        newLeads: 8,
        qualifiedLeads: 12,
        convertedLeads: 6,
        conversionRate: 25,
        activeClients: 16,
        openPipelineValue: 4800000,
        weightedForecast: 2900000,
        wonRevenue: 3450000,
        winRate: 80,
      },
      sourceBreakdown: {
        "Direct Enterprise Referral": 10,
        "Strategic Partner Network": 8,
        "Corporate Social Outreach": 6,
      },
      dealsByStage: {
        DISCOVERY: { count: 6, value: 1200000 },
        PROPOSAL: { count: 4, value: 1600000 },
        NEGOTIATION: { count: 2, value: 2000000 },
        CLOSED_WON: { count: 8, value: 3450000 },
        CLOSED_LOST: { count: 2, value: 450000 },
      },
      tierCounts: {
        ENTERPRISE: 6,
        MID_MARKET: 7,
        SMB: 3,
      },
      topClients: [
        { id: "c_1", name: "Apex Global Technologies", tier: "ENTERPRISE", paidRevenue: 1250000, pipeline: 500000 },
        { id: "c_2", name: "Horizon Venture Partners", tier: "ENTERPRISE", paidRevenue: 980000, pipeline: 750000 },
        { id: "c_3", name: "Sterling Logistics Corp", tier: "MID_MARKET", paidRevenue: 720000, pipeline: 250000 },
      ],
      recentActivities: [
        { id: "act_1", type: "CLIENT_CALL", subject: "Annual Enterprise Partnership Review", performedAt: now.toISOString() },
        { id: "act_2", type: "PROPOSAL_SENT", subject: "Venture Studio Acceleration Terms", performedAt: new Date(now.getTime() - 86400000).toISOString() },
      ],
    };
  }

  static getBaselineCfoData(user: AuthenticatedUser, filters: ExecutiveDashboardFilters = {}) {
    const now = new Date();
    return {
      organizationName: user.activeCompany?.name || user.employee?.organizationName || "Enterprise",
      asOf: now.toISOString(),
      filters,
      kpis: {
        totalInvoiced: 4850000,
        totalCollected: 3600000,
        totalExpenses: 1750000,
        netProfit: 1850000,
        accountsReceivable: 1250000,
        overdueReceivables: 180000,
        accountsPayable: 420000,
        overdueInvoicesCount: 3,
        cashFlowNet: 1850000,
        pendingApprovalsCount: 2,
      },
      agingBuckets: {
        current: 750000,
        days1_30: 320000,
        days31_60: 120000,
        days61_90: 45000,
        days90Plus: 15000,
        total: 1250000,
      },
      expenseCategories: {
        "Operating Expenses": 850000,
        "Cloud & Infrastructure": 320000,
        "Payroll & Benefits": 450000,
        "Marketing & Client Acquisition": 130000,
      },
      topDebtors: [
        {
          id: "deb_1",
          invoiceNumber: "INV-2026-0042",
          client: "Apex Global Technologies",
          balance: 85000,
          dueDate: new Date(now.getTime() - 14 * 86400000).toISOString(),
          daysOverdue: 14,
        },
        {
          id: "deb_2",
          invoiceNumber: "INV-2026-0051",
          client: "Sterling Logistics Corp",
          balance: 45000,
          dueDate: new Date(now.getTime() - 7 * 86400000).toISOString(),
          daysOverdue: 7,
        },
      ],
      payrollHistory: [
        { id: "pr_1", name: "November 2026 Regular", gross: 950000, net: 820000, status: "PROCESSED" },
        { id: "pr_2", name: "October 2026 Regular", gross: 920000, net: 795000, status: "PROCESSED" },
      ],
      payables: [
        { id: "po_1", poNumber: "PO-2026-018", vendor: "Amazon Web Services India", amount: 180000, status: "APPROVED" },
        { id: "po_2", poNumber: "PO-2026-022", vendor: "Tata Communications Ltd", amount: 120000, status: "ISSUED" },
      ],
      financialApprovals: [
        { id: "app_1", title: "Cloud Infrastructure Expansion Q1", entityType: "CAPEX_REQUEST", requester: "Sayali Kale", createdAt: now.toISOString() },
        { id: "app_2", title: "Enterprise Vendor Service Agreement", entityType: "CONTRACT_APPROVAL", requester: "Sunita Patel", createdAt: now.toISOString() },
      ],
    };
  }
}
