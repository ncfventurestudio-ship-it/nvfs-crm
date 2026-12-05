import { NextRequest } from "next/server";
import { getCurrentUser, isInventoryAuthorized } from "@/lib/auth";
import { PurchaseOrderService } from "@/services/purchase-order.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isInventoryAuthorized(user, false)) {
      return errorResponse("Forbidden: Inventory access required", "FORBIDDEN", 403);
    }

    const { id } = await params;
    const po = await PurchaseOrderService.getPurchaseOrderById(user, id);
    return successResponse(po);
  } catch (error: any) {
    console.error("[Purchase Order GET Error]:", error);
    return errorResponse(error.message || "Failed to get purchase order", "INTERNAL_ERROR", 404);
  }
}
