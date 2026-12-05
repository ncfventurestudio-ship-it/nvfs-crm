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
    const accountId = searchParams.get("accountId");

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getJournals(orgId, accountId || undefined));
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
    }

    try {
      const where: any = { organizationId: orgId };
      if (accountId) {
        where.lines = { some: { accountId } };
      }

      const journals = await db.journalEntry.findMany({
        where,
        include: {
          lines: {
            include: {
              account: { select: { id: true, code: true, name: true, type: true } },
            },
          },
        },
        orderBy: { date: "desc" },
      });

      return successResponse(journals);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getJournals(orgId, accountId || undefined));
      return errorResponse("Failed to fetch journals", "INTERNAL_ERROR", 500);
    }
  } catch (error: any) {
    console.error("[Accounts Journals GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch journals", "INTERNAL_ERROR", 500);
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
    const { date, reference, notes, lines } = body;

    if (!lines || !Array.isArray(lines) || lines.length < 2) {
      return errorResponse("Journal entry must contain at least one Debit and one Credit line", "BAD_REQUEST", 400);
    }

    let totalDebit = 0;
    let totalCredit = 0;
    for (const line of lines) {
      const amt = Number(line.amount) || 0;
      if (!Number.isFinite(amt) || amt <= 0) return errorResponse("Line amount must be positive", "BAD_REQUEST", 400);
      if (line.type === "DEBIT") totalDebit += amt;
      else if (line.type === "CREDIT") totalCredit += amt;
      else return errorResponse(`Invalid line type: ${line.type}`, "BAD_REQUEST", 400);
    }

    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      return errorResponse(
        `Unbalanced Journal Entry: Total Debit (₹${totalDebit.toFixed(2)}) must equal Total Credit (₹${totalCredit.toFixed(2)})`,
        "BAD_REQUEST",
        400
      );
    }

    if (isDbCircuitOpen()) {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
      }
      const entryNumber = `JRN-${Date.now().toString().slice(-6)}`;
      const allAccounts = AccountsStore.getAccounts(orgId);
      const newJournal = AccountsStore.addJournal({
        id: `jrn_${orgId}_${Date.now()}`,
        organizationId: orgId,
        entryNumber,
        date: date || new Date().toISOString().split("T")[0],
        reference: reference || null,
        notes: notes || null,
        status: "POSTED",
        totalAmount: totalDebit,
        lines: lines.map((l: any, idx: number) => {
          const acc = allAccounts.find((a) => a.id === l.accountId);
          return {
            id: `line_${Date.now()}_${idx}`,
            journalEntryId: `jrn_${orgId}_${Date.now()}`,
            accountId: l.accountId,
            account: acc ? { id: acc.id, code: acc.code, name: acc.name, type: acc.type } : undefined,
            type: l.type,
            amount: Number(l.amount),
            description: l.description || null,
          };
        }),
        createdAt: new Date().toISOString(),
      });
      return successResponse(newJournal, 201);
    }

    try {
      const journal = await AccountsService.createJournalEntry(user, body);
      return successResponse(journal, 201);
    } catch (dbErr: any) {
      if (dbErr?.message?.includes("Forbidden")) {
        return errorResponse(dbErr.message, "FORBIDDEN", 403);
      }
      recordDbFailure(dbErr);
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse(dbErr.message || "Failed to post journal entry", "BAD_REQUEST", 400);
      }
      const entryNumber = `JRN-${Date.now().toString().slice(-6)}`;
      const allAccounts = AccountsStore.getAccounts(orgId);
      const fallbackJournal = AccountsStore.addJournal({
        id: `jrn_${orgId}_${Date.now()}`,
        organizationId: orgId,
        entryNumber,
        date: date || new Date().toISOString().split("T")[0],
        reference: reference || null,
        notes: notes || null,
        status: "POSTED",
        totalAmount: totalDebit,
        lines: lines.map((l: any, idx: number) => {
          const acc = allAccounts.find((a) => a.id === l.accountId);
          return {
            id: `line_${Date.now()}_${idx}`,
            journalEntryId: `jrn_${orgId}_${Date.now()}`,
            accountId: l.accountId,
            account: acc ? { id: acc.id, code: acc.code, name: acc.name, type: acc.type } : undefined,
            type: l.type,
            amount: Number(l.amount),
            description: l.description || null,
          };
        }),
        createdAt: new Date().toISOString(),
      });
      return successResponse(fallbackJournal, 201);
    }
  } catch (error: any) {
    console.error("[Accounts Journals POST Error]:", error);
    return errorResponse(error.message || "Failed to post journal entry", "BAD_REQUEST", 400);
  }
}
