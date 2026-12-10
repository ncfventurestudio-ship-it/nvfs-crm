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

    const credits = await db.vendorCredit.findMany({
      where: { organizationId: orgId },
      include: { vendor: { select: { id: true, displayName: true, vendorCode: true } } },
      orderBy: { date: "desc" },
    });
    return successResponse(credits);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to fetch vendor credits", "INTERNAL_ERROR", 500);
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
    const { vendorId, date, amount, reason } = body;

    const amt = Number(amount);
    if (!vendorId || !Number.isFinite(amt) || amt <= 0) {
      return errorResponse("Vendor and positive amount are required", "BAD_REQUEST", 400);
    }

    const vendor = await db.vendor.findFirst({ where: { id: vendorId, organizationId: orgId } });
    if (!vendor) return errorResponse("Vendor not found", "NOT_FOUND", 404);

    const vc = await db.vendorCredit.create({
      data: {
        organizationId: orgId,
        creditNumber: `VC-${Date.now().toString().slice(-6)}`,
        vendorId,
        date: date ? new Date(date) : new Date(),
        amount: amt,
        balance: amt,
        status: "OPEN",
        reason: reason || null,
      },
      include: { vendor: { select: { id: true, displayName: true, vendorCode: true } } },
    });
    return successResponse(vc, 201);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to create vendor credit", "INTERNAL_ERROR", 500);
  }
}
