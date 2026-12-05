import { NextRequest } from "next/server";
import { getCurrentUser, isInventoryAuthorized } from "@/lib/auth";
import { PurchaseOrderService } from "@/services/purchase-order.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isInventoryAuthorized(user, true)) {
      return errorResponse("Forbidden: Inventory write permission required", "FORBIDDEN", 403);
    }

    const { id } = await params;
    const body = await req.json();

    if (!body.transition) {
      return errorResponse("Transition action is required (SUBMIT, APPROVE, REJECT, SEND, CLOSE, CANCEL)", "VALIDATION_ERROR", 400);
    }

    const updated = await PurchaseOrderService.transitionStatus(
      user,
      id,
      body.transition,
      body.reasonOrNotes
    );

    return successResponse(updated);
  } catch (error: any) {
    console.error("[Purchase Order Transition Error]:", error);
    return errorResponse(error.message || "Failed to transition purchase order", "INTERNAL_ERROR", 400);
  }
}
