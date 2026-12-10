import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { db } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    const creditNotes = await db.creditNote.findMany({
      where: { organizationId: orgId },
      include: { client: { select: { id: true, name: true, code: true } } },
      orderBy: { date: "desc" },
    });
    return successResponse(creditNotes);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to fetch credit notes", "INTERNAL_ERROR", 500);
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
    const { clientId, invoiceId, date, amount, reason } = body;

    const amt = Number(amount);
    if (!clientId || !Number.isFinite(amt) || amt <= 0) {
      return errorResponse("Customer and positive amount are required", "BAD_REQUEST", 400);
    }

    const client = await db.client.findFirst({ where: { id: clientId, organizationId: orgId } });
    if (!client) return errorResponse("Customer not found", "NOT_FOUND", 404);

    const cn = await db.creditNote.create({
      data: {
        organizationId: orgId,
        creditNoteNumber: `CN-${Date.now().toString().slice(-6)}`,
        clientId,
        invoiceId: invoiceId || null,
        date: date ? new Date(date) : new Date(),
        amount: amt,
        balance: amt,
        status: "OPEN",
        reason: reason || null,
      },
      include: { client: { select: { id: true, name: true, code: true } } },
    });
    return successResponse(cn, 201);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to create credit note", "INTERNAL_ERROR", 500);
  }
}
