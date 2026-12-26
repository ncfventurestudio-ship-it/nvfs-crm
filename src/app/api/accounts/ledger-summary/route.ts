import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized, isOfflineDevAuthEnabled } from "@/lib/auth";
import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { AccountsStore } from "@/lib/accounts-store";
import { successResponse, errorResponse } from "@/lib/api-response";
import {
  getGroupBySubgroup,
  getGroupLabel,
  getSubgroupLabel,
} from "@/modules/accounts/constants/account-groups";

function getCurrentFiscalStartYear(ref = new Date()): number {
  return ref.getMonth() >= 3 ? ref.getFullYear() : ref.getFullYear() - 1;
}

function formatFyLabel(startYear: number): string {
  const endShort = String(startYear + 1).slice(-2);
  return `${startYear}-${endShort}`;
}

function parseFyRange(fyParam?: string | null, startParam?: string | null, endParam?: string | null) {
  if (startParam && endParam) {
    const start = new Date(`${startParam}T00:00:00.000Z`);
    const end = new Date(`${endParam}T23:59:59.999Z`);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
      return {
        fiscalYear: "CUSTOM",
        startDate: startParam,
        endDate: endParam,
        start,
        end,
      };
    }
  }

  let startYear = getCurrentFiscalStartYear();
  if (fyParam && /^\d{4}-\d{2}$/.test(fyParam)) {
    const parsed = Number(fyParam.slice(0, 4));
    if (Number.isFinite(parsed) && parsed >= 2000 && parsed <= 2100) {
      startYear = parsed;
    }
  }

  const startDate = `${startYear}-04-01`;
  const endDate = `${startYear + 1}-03-31`;
  return {
    fiscalYear: formatFyLabel(startYear),
    startDate,
    endDate,
    start: new Date(`${startDate}T00:00:00.000Z`),
    end: new Date(`${endDate}T23:59:59.999Z`),
  };
}

function isDebitNormalType(type?: string | null): boolean {
  return type === "ASSET" || type === "EXPENSE";
}

function toBalanceView(signedNormal: number, type?: string | null) {
  const rounded = Math.round((Number(signedNormal) || 0) * 100) / 100;
  const isDrNormal = isDebitNormalType(type);
  const isDrSide = isDrNormal ? rounded >= 0 : rounded < 0;
  const abs = Math.abs(rounded);
  return {
    signed: rounded,
    amount: abs,
    side: isDrSide ? ("Dr" as const) : ("Cr" as const),
    debit: isDrSide ? abs : 0,
    credit: !isDrSide ? abs : 0,
  };
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }

    const orgId = AccountsService.getOrgId(user);
    const { searchParams } = new URL(req.url);
    const { fiscalYear, startDate, endDate, start, end } = parseFyRange(
      searchParams.get("fy"),
      searchParams.get("startDate"),
      searchParams.get("endDate")
    );

    let accounts: any[] = [];
    let journals: any[] = [];

    const loadOffline = () => {
      accounts = AccountsStore.getAccounts(orgId);
      journals = AccountsStore.getJournals(orgId);
    };

    if (isDbCircuitOpen()) {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
      }
      loadOffline();
    } else {
      try {
        [accounts, journals] = await Promise.all([
          db.account.findMany({
            where: { organizationId: orgId },
            orderBy: { code: "asc" },
          }),
          db.journalEntry.findMany({
            where: { organizationId: orgId },
            include: {
              lines: {
                include: {
                  account: { select: { id: true, code: true, name: true, type: true, subcategory: true } },
                },
              },
            },
            orderBy: { date: "asc" },
          }),
        ]);
      } catch (dbErr) {
        recordDbFailure(dbErr);
        if (!isOfflineDevAuthEnabled()) {
          return errorResponse("Failed to fetch ledger summary", "INTERNAL_ERROR", 500);
        }
        loadOffline();
      }
    }

    // Collect available fiscal years
    const currentFyStart = getCurrentFiscalStartYear();
    const fySet = new Set<number>([currentFyStart, currentFyStart - 1, currentFyStart - 2]);
    for (const j of journals) {
      const d = new Date(j.date);
      if (!Number.isNaN(d.getTime())) {
        fySet.add(getCurrentFiscalStartYear(d));
      }
    }
    const availableYears = Array.from(fySet)
      .sort((a, b) => b - a)
      .map((yr) => ({
        value: formatFyLabel(yr),
        label: `FY ${formatFyLabel(yr)}`,
        startDate: `${yr}-04-01`,
        endDate: `${yr + 1}-03-31`,
      }));

    const accountMap = new Map<string, any>();
    for (const acc of accounts) accountMap.set(acc.id, acc);

    // Aggregate journal lines per account relative to [start, end]
    const stats = new Map<
      string,
      {
        txDebit: number;
        txCredit: number;
        netInPeriod: number;
        netAfterEnd: number;
        count: number;
      }
    >();

    const entries: any[] = [];
    let grandTxDebit = 0;
    let grandTxCredit = 0;

    const sortedJournals = [...journals].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );

    for (const j of sortedJournals) {
      const jDate = new Date(j.date);
      if (Number.isNaN(jDate.getTime())) continue;
      const inPeriod = jDate >= start && jDate <= end;
      const isAfterEnd = jDate > end;
      const dateStr = jDate.toISOString().split("T")[0];

      for (const line of j.lines || []) {
        const acc = accountMap.get(line.accountId) || line.account;
        if (!acc) continue;

        const amt = Number(line.amount) || 0;
        const isDr = line.type === "DEBIT";
        const isDrNormal = isDebitNormalType(acc.type);
        const signedDelta = isDrNormal ? (isDr ? amt : -amt) : isDr ? -amt : amt;

        if (!stats.has(acc.id)) {
          stats.set(acc.id, {
            txDebit: 0,
            txCredit: 0,
            netInPeriod: 0,
            netAfterEnd: 0,
            count: 0,
          });
        }
        const st = stats.get(acc.id)!;

        if (isAfterEnd) {
          st.netAfterEnd += signedDelta;
        } else if (inPeriod) {
          if (isDr) {
            st.txDebit += amt;
            grandTxDebit += amt;
          } else {
            st.txCredit += amt;
            grandTxCredit += amt;
          }
          st.netInPeriod += signedDelta;
          st.count += 1;

          const group = getGroupBySubgroup(acc.subcategory, acc.type);
          entries.push({
            id: line.id || `${j.id}_${acc.id}_${entries.length}`,
            journalId: j.id,
            entryNumber: j.entryNumber,
            date: dateStr,
            sourceType: j.sourceType || "MANUAL",
            reference: j.reference || "",
            notes: j.notes || "",
            description: line.description || j.notes || j.reference || j.sourceType || "—",
            accountId: acc.id,
            accountCode: acc.code,
            accountName: acc.name,
            accountType: acc.type,
            subcategory: acc.subcategory,
            groupId: group?.id || acc.type,
            groupLabel: getGroupLabel(acc.type, acc.subcategory),
            debit: isDr ? amt : 0,
            credit: !isDr ? amt : 0,
            signedDelta,
          });
        }
      }
    }

    let openingDebitTotal = 0;
    let openingCreditTotal = 0;
    let closingDebitTotal = 0;
    let closingCreditTotal = 0;

    const rows = accounts.map((acc) => {
      const st = stats.get(acc.id) || {
        txDebit: 0,
        txCredit: 0,
        netInPeriod: 0,
        netAfterEnd: 0,
        count: 0,
      };
      const currentBal = Number(acc.balance) || 0;
      const closingSigned = currentBal - st.netAfterEnd;
      const openingSigned = closingSigned - st.netInPeriod;

      const opening = toBalanceView(openingSigned, acc.type);
      const closing = toBalanceView(closingSigned, acc.type);

      openingDebitTotal += opening.debit;
      openingCreditTotal += opening.credit;
      closingDebitTotal += closing.debit;
      closingCreditTotal += closing.credit;

      const group = getGroupBySubgroup(acc.subcategory, acc.type);

      return {
        id: acc.id,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        subcategory: acc.subcategory,
        groupId: group?.id || acc.type,
        groupLabel: getGroupLabel(acc.type, acc.subcategory),
        subgroupLabel: getSubgroupLabel(acc.subcategory, acc.type),
        isSystem: Boolean(acc.isSystem),
        isActive: acc.isActive !== false,
        currentBalance: currentBal,
        netInPeriod: Math.round(st.netInPeriod * 100) / 100,
        netAfterEnd: Math.round(st.netAfterEnd * 100) / 100,
        opening,
        transactions: {
          debit: Math.round(st.txDebit * 100) / 100,
          credit: Math.round(st.txCredit * 100) / 100,
          net: Math.round(st.netInPeriod * 100) / 100,
          count: st.count,
        },
        closing,
      };
    });

    const openingDiff = Math.abs(openingDebitTotal - openingCreditTotal);
    const txDiff = Math.abs(grandTxDebit - grandTxCredit);
    const closingDiff = Math.abs(closingDebitTotal - closingCreditTotal);

    return successResponse({
      fiscalYear,
      startDate,
      endDate,
      availableYears,
      rows,
      entries,
      totals: {
        openingDebit: Math.round(openingDebitTotal * 100) / 100,
        openingCredit: Math.round(openingCreditTotal * 100) / 100,
        openingDiff: Math.round(openingDiff * 100) / 100,
        openingBalanced: openingDiff < 1,
        txDebit: Math.round(grandTxDebit * 100) / 100,
        txCredit: Math.round(grandTxCredit * 100) / 100,
        txDiff: Math.round(txDiff * 100) / 100,
        txBalanced: txDiff < 1,
        txCount: entries.length,
        closingDebit: Math.round(closingDebitTotal * 100) / 100,
        closingCredit: Math.round(closingCreditTotal * 100) / 100,
        closingDiff: Math.round(closingDiff * 100) / 100,
        closingBalanced: closingDiff < 1,
      },
    });
  } catch (error: any) {
    console.error("[Ledger Summary GET Error]:", error);
    return errorResponse(error.message || "Failed to load ledger summary", "INTERNAL_ERROR", 500);
  }
}
