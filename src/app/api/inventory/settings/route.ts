import { NextRequest } from "next/server";
import { getCurrentUser, isInventoryAuthorized } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AuditService } from "@/services/audit.service";

const DEFAULT_INVENTORY_CONFIG: Record<string, string> = {
  DEFAULT_REORDER_LEVEL: "10",
  DEFAULT_LEAD_TIME_DAYS: "7",
  SKU_PREFIX: "SKU",
  ENABLE_LOW_STOCK_NOTIFICATIONS: "true",
  AUTO_GENERATE_SKU: "true",
};

const ALLOWED_INVENTORY_KEYS = new Set(Object.keys(DEFAULT_INVENTORY_CONFIG));

function orgInvKey(orgId: string, key: string): string {
  return `${key}__${orgId}`;
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isInventoryAuthorized(user, false)) {
      return errorResponse("Forbidden: Inventory access required", "FORBIDDEN", 403);
    }
    const orgId = resolveAuthorizedOrgId(user);

    const baseKeys = Array.from(ALLOWED_INVENTORY_KEYS);
    const orgKeys = baseKeys.map((k) => orgInvKey(orgId, k));
    const settings = await db.systemSetting.findMany({
      where: {
        category: "INVENTORY",
        key: { in: [...baseKeys, ...orgKeys] },
      },
    });

    const config: Record<string, string> = { ...DEFAULT_INVENTORY_CONFIG };
    settings.forEach((s) => {
      if (ALLOWED_INVENTORY_KEYS.has(s.key)) {
        config[s.key] = s.value;
      }
    });
    settings.forEach((s) => {
      const matched = baseKeys.find((bk) => orgInvKey(orgId, bk) === s.key);
      if (matched) config[matched] = s.value;
    });

    return successResponse(config);
  } catch (error: any) {
    console.error("[Inventory Settings GET Error]:", error);
    return errorResponse(error.message || "Failed to retrieve inventory settings", "INTERNAL_ERROR", 500);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "COO", "CFO"].includes(user.roleCode)) {
      return errorResponse("Forbidden: Only executives or admins can update inventory settings", "FORBIDDEN", 403);
    }
    const orgId = resolveAuthorizedOrgId(user);

    const body = await req.json();
    const updatedKeys: Record<string, string> = {};

    for (const [key, value] of Object.entries(body || {})) {
      if (!ALLOWED_INVENTORY_KEYS.has(key)) {
        return errorResponse(`Unsupported inventory setting key: ${key}`, "BAD_REQUEST", 400);
      }
      const scopedKey = orgInvKey(orgId, key);
      const valStr = String(value).slice(0, 120);
      updatedKeys[key] = valStr;
      await db.systemSetting.upsert({
        where: { key: scopedKey },
        create: {
          key: scopedKey,
          value: valStr,
          category: "INVENTORY",
          description: `Inventory setting ${key} for ${orgId}`,
        },
        update: {
          value: valStr,
        },
      });
    }

    await AuditService.log({
      actorId: user.id,
      organizationId: orgId,
      action: "INVENTORY_SETTINGS_UPDATED",
      entity: "SystemSetting",
      entityId: orgId,
      newValue: updatedKeys,
    });

    return successResponse({ message: "Inventory settings updated successfully" });
  } catch (error: any) {
    console.error("[Inventory Settings PATCH Error]:", error);
    return errorResponse(error.message || "Failed to update inventory settings", "INTERNAL_ERROR", 400);
  }
}
