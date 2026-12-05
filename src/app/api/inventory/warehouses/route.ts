import { NextRequest } from "next/server";
import { getCurrentUser, isInventoryAuthorized } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { WarehouseService } from "@/services/warehouse.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isInventoryAuthorized(user, false)) {
      return errorResponse("Forbidden: Inventory access required", "FORBIDDEN", 403);
    }

    const data = await WarehouseService.getWarehouses(resolveAuthorizedOrgId(user));
    return successResponse(data);
  } catch (error: any) {
    console.error("[Warehouses GET Error]:", error);
    return errorResponse(error.message || "Failed to list warehouses", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isInventoryAuthorized(user, true)) {
      return errorResponse("Forbidden: Inventory write permission required", "FORBIDDEN", 403);
    }

    const body = await req.json();
    if (!body.code || !body.name) {
      return errorResponse("Code and Name are required", "VALIDATION_ERROR", 400);
    }

    const warehouse = await WarehouseService.createWarehouse(user, body);
    return successResponse(warehouse, 201);
  } catch (error: any) {
    console.error("[Warehouses POST Error]:", error);
    return errorResponse(error.message || "Failed to create warehouse", "INTERNAL_ERROR", 400);
  }
}
