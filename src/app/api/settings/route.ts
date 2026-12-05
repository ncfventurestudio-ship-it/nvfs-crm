import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { SettingsService } from "@/services/settings.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { db } from "@/lib/db";

const SETTINGS_ADMIN_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "CEO",
  "CHAIRPERSON",
  "CTO",
  "CFO",
  "CMO",
];

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    if (!SETTINGS_ADMIN_ROLES.includes(user.roleCode) && user.roleCode !== "HR") {
      return errorResponse("Forbidden: Insufficient privileges to access system settings", "FORBIDDEN", 403);
    }

    const orgId = user.roleCode === "SUPER_ADMIN"
      ? (user.activeCompany?.id || user.employee?.organizationId)
      : resolveAuthorizedOrgId(user);
    const data = await SettingsService.getAllSettings(orgId);
    return successResponse(data);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Settings GET Error]:", error);
    return errorResponse("Failed to fetch settings", "INTERNAL_ERROR", 500);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    if (!SETTINGS_ADMIN_ROLES.includes(user.roleCode)) {
      return errorResponse("Forbidden: Administrative privileges required to modify settings", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const { updates, category, organization } = body;

    if (organization) {
      const targetOrgId = resolveAuthorizedOrgId(user);
      const currentOrg = await db.organization.findUnique({ where: { id: targetOrgId } });
      if (currentOrg) {
        await db.organization.update({
          where: { id: currentOrg.id },
          data: {
            name: typeof organization.name === "string" && organization.name.trim() ? organization.name.trim() : currentOrg.name,
            currency: typeof organization.currency === "string" ? organization.currency : currentOrg.currency,
            timezone: typeof organization.timezone === "string" ? organization.timezone : currentOrg.timezone,
            fiscalYear: organization.fiscalYearStart || organization.fiscalYear || currentOrg.fiscalYear,
          },
        });
      }
    }

    if (updates && typeof updates === "object") {
      if (user.roleCode !== "SUPER_ADMIN" && !["ADMIN", "CEO", "CHAIRPERSON", "CTO"].includes(user.roleCode)) {
        return errorResponse("Forbidden: Insufficient privileges to modify global system settings", "FORBIDDEN", 403);
      }
      const result = await SettingsService.updateSettings(user, updates, category || "GENERAL");
      return successResponse(result);
    }

    return successResponse({ success: true });
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Settings PATCH Error]:", error);
    return errorResponse("Failed to update settings", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "CTO"].includes(user.roleCode)) {
      return errorResponse("Forbidden: Administrative privileges required to modify settings", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const { key, value, category } = body;

    if (!key || typeof key !== "string" || typeof value === "undefined") {
      return errorResponse("Key and value are required", "INVALID_INPUT", 400);
    }

    const result = await SettingsService.updateSettings(user, { [key]: value }, category || "GENERAL");
    return successResponse(result);
  } catch (error: any) {
    console.error("[Settings POST Error]:", error);
    return errorResponse("Failed to update setting", "INTERNAL_ERROR", 500);
  }
}
